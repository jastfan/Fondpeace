#!/usr/bin/env python3
"""next_edit.py - I4 Next-Edit Jump Prediction (Tab v2) with strict latency budget."""
import difflib
import os
import re
import threading
import time

import providers


_LOCK = threading.Lock()
_PERF = {
    "latency_budget_ms": 1800,
    "auto_disabled": False,
    "disabled_reason": "",
    "last_latency_ms": 0,
    "slow_streak": 0,
}


def get_perf_state():
    with _LOCK:
        return dict(_PERF)


def set_latency_budget(budget_ms=1800, reset_disabled=False):
    with _LOCK:
        val = 1800 if budget_ms is None else int(budget_ms)
        _PERF["latency_budget_ms"] = max(1, val)
        if reset_disabled:
            _PERF["auto_disabled"] = False
            _PERF["disabled_reason"] = ""
            _PERF["slow_streak"] = 0
        return dict(_PERF)


def _record_latency(elapsed_ms):
    with _LOCK:
        _PERF["last_latency_ms"] = elapsed_ms
        budget = _PERF["latency_budget_ms"]
        if elapsed_ms > budget:
            _PERF["slow_streak"] += 1
            if _PERF["slow_streak"] >= 1:
                _PERF["auto_disabled"] = True
                _PERF["disabled_reason"] = (
                    f"Auto-disabled: prediction latency {elapsed_ms}ms exceeded {budget}ms budget."
                )
        else:
            _PERF["slow_streak"] = 0
        return dict(_PERF)


def _detect_rename_pair(old_text, new_text):
    """Detect clean identifier rename (old_ident -> new_ident) from recent buffer delta."""
    o_lines = str(old_text or "").replace("\r\n", "\n").splitlines()
    n_lines = str(new_text or "").replace("\r\n", "\n").splitlines()
    sm = difflib.SequenceMatcher(None, o_lines, n_lines, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag != "replace":
            continue
        old_chunk = "\n".join(o_lines[i1:i2])
        new_chunk = "\n".join(n_lines[j1:j2])
        o_ids = re.findall(r"\b([A-Za-z_][A-Za-z0-9_]{2,})\b", old_chunk)
        n_ids = re.findall(r"\b([A-Za-z_][A-Za-z0-9_]{2,})\b", new_chunk)
        if not o_ids or not n_ids:
            continue
        # Find removed token and introduced token in matching line change
        o_set, n_set = set(o_ids), set(n_ids)
        removed = [x for x in o_ids if x not in n_set]
        added = [x for x in n_ids if x not in o_set]
        if len(removed) == 1 and len(added) == 1 and removed[0] != added[0]:
            return removed[0], added[0], j1 + 1
    return "", "", 1


def predict_next_edit(
    active_rel,
    old_text,
    new_text,
    cursor_line=1,
    root=None,
    rel_files=None,
    read_fn=None,
    provider="auto",
    pin_model=None,
    latency_budget_ms=None,
    allow_llm=False,
):
    """Find next edit location across current/workspace files within latency_budget_ms."""
    if latency_budget_ms is not None:
        set_latency_budget(latency_budget_ms, reset_disabled=False)
    perf = get_perf_state()
    if perf["auto_disabled"]:
        return {
            "ok": False,
            "auto_disabled": True,
            "reason": perf["disabled_reason"],
            "latency_ms": perf["last_latency_ms"],
        }

    t0 = time.time()
    old_sym, new_sym, changed_ln = _detect_rename_pair(old_text, new_text)
    suggestions = []

    if old_sym and new_sym:
        rx = re.compile(rf"\b{re.escape(old_sym)}\b")
        # 1. Check remaining occurrences in active file first (skip already changed line)
        act_norm = str(new_text or "").replace("\r\n", "\n")
        for ln_no, ln in enumerate(act_norm.splitlines(), 1):
            if ln_no == changed_ln:
                continue
            m = rx.search(ln)
            if m:
                updated_ln = rx.sub(new_sym, ln)
                suggestions.append({
                    "path": active_rel,
                    "line": ln_no,
                    "col": m.start() + 1,
                    "old_symbol": old_sym,
                    "new_symbol": new_sym,
                    "old_line": ln,
                    "new_line": updated_ln,
                    "original_line": ln,
                    "updated_line": updated_ln,
                    "old_line": ln,
                    "new_line": updated_ln,
                    "reason": f"Rename remaining usage '{old_sym}' -> '{new_sym}' in {os.path.basename(active_rel)}:{ln_no}",
                })

        # 2. Scan sibling workspace files (bounded <= 120 files for low-RAM speed)
        for rel in (rel_files or [])[:120]:
            rel_norm = str(rel).replace("\\", "/")
            if rel_norm == str(active_rel).replace("\\", "/"):
                continue
            if not rel_norm.endswith((".py", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs", ".java", ".html")):
                continue
            try:
                txt = read_fn(rel_norm) if read_fn else open(os.path.join(root, rel_norm), encoding="utf-8", errors="replace").read()
            except Exception:
                continue
            if old_sym not in txt:
                continue
            for ln_no, ln in enumerate(txt.replace("\r\n", "\n").splitlines(), 1):
                m = rx.search(ln)
                if m:
                    suggestions.append({
                        "path": rel_norm,
                        "line": ln_no,
                        "col": m.start() + 1,
                        "old_symbol": old_sym,
                        "new_symbol": new_sym,
                        "old_line": ln,
                        "new_line": rx.sub(new_sym, ln),
                        "reason": f"Cross-file rename usage '{old_sym}' -> '{new_sym}' in {rel_norm}:{ln_no}",
                    })

    # Optional LLM pattern prediction ONLY when deterministic rename found nothing & budget allows
    if not suggestions and allow_llm:
        lines = str(new_text or "").replace("\r\n", "\n").splitlines()
        lo = max(0, int(cursor_line or 1) - 15)
        hi = min(len(lines), lo + 40)
        snippet = "\n".join(f"{lo + i + 1}: {ln}" for i, ln in enumerate(lines[lo:hi]))
        prompt = (
            f"FILE: {active_rel}\nCURSOR LINE: {cursor_line}\nSNIPPET:\n{snippet}\n\n"
            'Suggest ONLY the next line needing a follow-up edit in JSON {"line":N,"old_line":"...","new_line":"...","reason":"..."} or {"none":true}.'
        )
        ans = providers.call_llm(prompt, "Reply strictly JSON.", provider=provider, tier="fast", prefer_model=pin_model, max_out=180)
        if ans and '"line"' in ans:
            try:
                import gemini as g
                obj = g.parse_json(ans)
                if isinstance(obj, dict) and obj.get("line") and obj.get("new_line"):
                    suggestions.append({
                        "path": active_rel,
                        "line": int(obj["line"]),
                        "col": 1,
                        "old_symbol": "",
                        "new_symbol": "",
                        "old_line": str(obj.get("old_line") or ""),
                        "new_line": str(obj["new_line"]),
                        "reason": str(obj.get("reason") or "Predicted follow-up edit"),
                    })
            except Exception:
                pass

    elapsed_ms = int((time.time() - t0) * 1000)
    perf_after = _record_latency(elapsed_ms)
    if perf_after["auto_disabled"]:
        return {
            "ok": False,
            "auto_disabled": True,
            "reason": perf_after["disabled_reason"],
            "latency_ms": elapsed_ms,
        }

    if not suggestions:
        return {
            "ok": False,
            "auto_disabled": False,
            "suggestions": [],
            "latency_ms": elapsed_ms,
            "reason": "No next-edit jump predicted.",
        }

    return {
        "ok": True,
        "auto_disabled": False,
        "latency_ms": elapsed_ms,
        "next": suggestions[0],
        "remaining_count": len(suggestions),
        "suggestions": suggestions[:25],
    }
