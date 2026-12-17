#!/usr/bin/env python3
"""improver.py - Phase F4: .agent_logs metrics, safe improvement proposals, and source read-only lock."""
import difflib
import json
import os
import re
import time

ALLOWED_IMPROVER_FILES = {"agents.md", ".aiignore"}


def resolve_extension_root(self_dir, env=None):
    """Identify the FondPeace extension root directory to keep extension/sidecar code read-only."""
    src_env = env if env is not None else os.environ
    explicit = str(src_env.get("FONDPEACE_EXTENSION_ROOT") or src_env.get("HELLOGEMINI_EXTENSION_ROOT") or "").strip()
    if explicit and os.path.isdir(explicit):
        return os.path.realpath(explicit)
    sd = os.path.realpath(self_dir)
    # Candidate parents: sidecar/ -> extRoot OR dist/sidecar/ -> extRoot
    for cand in (os.path.dirname(sd), os.path.dirname(os.path.dirname(sd))):
        pkg = os.path.join(cand, "package.json")
        if os.path.isfile(pkg):
            try:
                with open(pkg, encoding="utf-8", errors="replace") as pf:
                    data = json.loads(pf.read())
                pkg_name = str(data.get("name") or "").lower()
                if "fondpeace" in pkg_name or "hellogemini" in pkg_name:
                    return os.path.realpath(cand)
            except Exception:
                pass
    return None


def _is_under_dir(target_path, base_dir):
    if not base_dir:
        return False
    t = os.path.normcase(os.path.realpath(target_path))
    b = os.path.normcase(os.path.realpath(base_dir))
    return t == b or t.startswith(b + os.sep)


def is_protected_source_path(full_path, self_dir, ext_root=None):
    """Return True if full_path points inside sidecar or extension installation/source directories."""
    if _is_under_dir(full_path, self_dir):
        return True
    if ext_root and _is_under_dir(full_path, ext_root):
        return True
    return False


def is_protected_source_command(cmd, self_dir, ext_root=None):
    """Best-effort check preventing shell commands from mutating sidecar/extension source paths."""
    raw = str(cmd or "").strip()
    if not raw:
        return False
    low = raw.lower().replace("\\", "/")
    protected_dirs = [os.path.realpath(self_dir).lower().replace("\\", "/")]
    if ext_root:
        ext_norm = os.path.realpath(ext_root).lower().replace("\\", "/")
        for sub in ("src", "sidecar", "dist", "scripts"):
            protected_dirs.append(f"{ext_norm}/{sub}")
        protected_dirs.append(f"{ext_norm}/package.json")
    for p in protected_dirs:
        if p and p in low:
            return True
    return False


def is_allowed_improver_target(rel_path):
    """Restrict Self-Improver writes strictly to .fondpeace/*.md|txt|json, legacy .hellogemini/*, or AGENTS.md config files."""
    norm = re.sub(r"^(?:\./)+", "", str(rel_path or "").replace("\\", "/")).lstrip("/").lower()
    if norm in ALLOWED_IMPROVER_FILES:
        return True
    return bool(re.match(r"^\.(fondpeace|hellogemini)/[a-z0-9._-]+\.(md|txt|json)$", norm))


def _load_session_files(log_dir):
    if not log_dir or not os.path.isdir(log_dir):
        return []
    files = sorted(f for f in os.listdir(log_dir) if f.endswith(".jsonl"))
    sessions = []
    for fn in files:
        p = os.path.join(log_dir, fn)
        rows = []
        try:
            with open(p, encoding="utf-8", errors="replace") as f:
                for ln in f:
                    ln = ln.strip()
                    if not ln:
                        continue
                    try:
                        rows.append(json.loads(ln))
                    except Exception:
                        pass
        except OSError:
            continue
        if rows:
            sessions.append((fn, rows))
    return sessions


def _summarize_session(fn, rows):
    start_row = next((r for r in rows if r.get("event") == "task_start"), {})
    end_row = next((r for r in reversed(rows) if r.get("event") == "task_end"), None)
    step_rows = [r for r in rows if r.get("step")]
    err_rows = [r for r in step_rows if r.get("error")]
    loop_hits = sum(1 for r in rows if r.get("loop_guard") or "infinite-loop guard" in str(r.get("note") or "").lower() or "infinite retry loop" in str(r.get("note") or "").lower())
    dup_hits = sum(1 for r in rows if r.get("duplicate_block"))

    last_usage = {}
    for r in reversed(step_rows):
        u = r.get("usage")
        if isinstance(u, dict) and (u.get("model") or u.get("provider")):
            last_usage = u
            break

    provider = str((end_row or {}).get("provider") or last_usage.get("provider") or "auto")
    model = str((end_row or {}).get("model") or last_usage.get("model") or "")
    role = str((end_row or {}).get("role") or start_row.get("role") or "coder")
    ts = float((end_row or {}).get("ts") or start_row.get("ts") or (rows[0].get("ts") if rows else 0.0) or 0.0)

    if end_row and end_row.get("status"):
        status = str(end_row["status"])
        loop_hits = max(loop_hits, int(end_row.get("loop_hits") or 0))
    else:
        has_done = any((r.get("action") or {}).get("action") == "done" for r in step_rows)
        if loop_hits > 0:
            status = "loop_abort"
        elif has_done:
            status = "done"
        elif len(err_rows) > 0 and len(err_rows) == len(step_rows):
            status = "error"
        else:
            status = "done" if step_rows and not err_rows[-1:] else "incomplete"

    return {
        "id": fn,
        "ts": ts,
        "task": str(start_row.get("task") or "")[:100],
        "status": status,
        "role": role,
        "provider": provider,
        "model": model or "(auto)",
        "steps": len(step_rows),
        "errors": len(err_rows),
        "dup_blocks": dup_hits,
        "loop_hits": loop_hits + (1 if status == "loop_abort" and loop_hits == 0 else 0),
        "err_actions": [str((r.get("action") or {}).get("action") or "?") for r in err_rows],
    }


def _agg_slice(items):
    n = len(items)
    if n == 0:
        return {"tasks": 0, "done": 0, "success_rate": 0.0, "steps": 0, "errors": 0, "retry_rate": 0.0, "loop_hits": 0}
    done = sum(1 for x in items if x["status"] == "done")
    steps = sum(x["steps"] for x in items)
    errs = sum(x["errors"] for x in items)
    loops = sum(x["loop_hits"] for x in items)
    return {
        "tasks": n,
        "done": done,
        "success_rate": round((done * 100.0) / n, 1),
        "steps": steps,
        "errors": errs,
        "retry_rate": round((errs * 100.0) / steps, 1) if steps else 0.0,
        "loop_hits": loops,
    }


def compute_metrics(log_dir, history_entries=None):
    """Parse .agent_logs/*.jsonl telemetry into success/retry/loop metrics and before/after deltas."""
    raw_sessions = _load_session_files(log_dir)
    parsed = [_summarize_session(fn, rows) for fn, rows in raw_sessions]
    overall = _agg_slice(parsed)

    fail_counts = {}
    model_buckets = {}
    for s in parsed:
        for act_name in s["err_actions"]:
            fail_counts[act_name] = fail_counts.get(act_name, 0) + 1
        mkey = f"{s['provider']}::{s['model']}"
        b = model_buckets.setdefault(mkey, {"provider": s["provider"], "model": s["model"], "items": []})
        b["items"].append(s)

    top_failures = [
        {"action": k, "count": v}
        for k, v in sorted(fail_counts.items(), key=lambda kv: -kv[1])[:6]
    ]
    per_model = []
    for b in sorted(model_buckets.values(), key=lambda x: -len(x["items"])):
        st = _agg_slice(b["items"])
        per_model.append({"provider": b["provider"], "model": b["model"], **st})

    applied_ts = sorted(
        float(h.get("ts") or 0.0)
        for h in (history_entries or [])
        if isinstance(h, dict) and h.get("status") == "applied" and h.get("ts")
    )
    if applied_ts and parsed:
        pivot = applied_ts[0]
        before_s = [s for s in parsed if s["ts"] < pivot]
        after_s = [s for s in parsed if s["ts"] >= pivot]
        before_m = _agg_slice(before_s)
        after_m = _agg_slice(after_s)
        comparison = {
            "mode": "applied_pivot",
            "pivot_ts": pivot,
            "before": before_m,
            "after": after_m,
            "success_delta": round(after_m["success_rate"] - before_m["success_rate"], 1) if before_m["tasks"] and after_m["tasks"] else None,
            "retry_delta": round(after_m["retry_rate"] - before_m["retry_rate"], 1) if before_m["tasks"] and after_m["tasks"] else None,
            "loop_delta": (after_m["loop_hits"] - before_m["loop_hits"]) if before_m["tasks"] and after_m["tasks"] else None,
        }
    elif len(parsed) >= 4:
        mid = len(parsed) // 2
        early_m = _agg_slice(parsed[:mid])
        recent_m = _agg_slice(parsed[mid:])
        comparison = {
            "mode": "trend",
            "before": early_m,
            "after": recent_m,
            "success_delta": round(recent_m["success_rate"] - early_m["success_rate"], 1),
            "retry_delta": round(recent_m["retry_rate"] - early_m["retry_rate"], 1),
            "loop_delta": recent_m["loop_hits"] - early_m["loop_hits"],
        }
    else:
        comparison = {
            "mode": "baseline",
            "before": overall,
            "after": overall,
            "success_delta": None,
            "retry_delta": None,
            "loop_delta": None,
        }

    return {
        **overall,
        "top_failures": top_failures,
        "per_model": per_model[:8],
        "recent_sessions": list(reversed(parsed[-10:])),
        "comparison": comparison,
    }


def _read_ws_file(root, rel_path):
    if not root:
        return ""
    p = os.path.join(os.path.realpath(root), rel_path)
    if os.path.isfile(p):
        try:
            return open(p, encoding="utf-8", errors="replace").read().replace("\r\n", "\n")
        except OSError:
            pass
    return ""


def _build_suggestion(sid, category, title, reason, target_path, new_body, ws_root):
    cur = _read_ws_file(ws_root, target_path)
    new_norm = new_body.replace("\r\n", "\n").rstrip() + "\n"
    if cur.strip() == new_norm.strip():
        return None
    diff_lines = list(difflib.unified_diff(cur.splitlines(), new_norm.splitlines(), f"a/{target_path}", f"b/{target_path}", lineterm=""))
    return {
        "id": sid,
        "category": category,
        "title": title,
        "reason": reason,
        "targetPath": target_path,
        "proposedContent": new_norm,
        "diffText": "\n".join(diff_lines[:140]),
    }


def _strip_managed_rules_sections(text):
    """Remove all repeated managed workspace rules blocks while preserving custom user sections."""
    lines = str(text or "").replace("\r\n", "\n").splitlines()
    kept = []
    skipping = False
    for ln in lines:
        s = ln.strip()
        if s in ("# HelloGemini Workspace Agent Rules", "# FondPeace Workspace Agent Rules"):
            skipping = True
            continue
        if skipping and ln.startswith("# ") and not ln.startswith("##"):
            skipping = False
        if not skipping:
            kept.append(ln)
    return "\n".join(kept).strip()


def generate_suggestions(log_dir, workspace_root=None, history_entries=None):
    """Synthesize concrete, approval-gated .fondpeace/* improvement suggestions from audit logs."""
    m = compute_metrics(log_dir, history_entries=history_entries)
    out = []

    rules_bullets = [
        "- Always read or outline the target file before proposing edits or writes.",
        "- Never pass placeholder file names; use exact workspace-relative paths.",
        "- Verify syntax or run diagnostics before returning action='done'.",
    ]
    if m["loop_hits"] > 0:
        rules_bullets.append(f"- Loop-guard triggered {m['loop_hits']} time(s): after any identical tool error, switch strategy immediately instead of retrying the same arguments.")
    if m["top_failures"]:
        top_act = ", ".join(f"{f['action']} ({f['count']}x)" for f in m["top_failures"][:3])
        rules_bullets.append(f"- Watch frequent error actions ({top_act}): inspect parameters and paths carefully first.")

    cur_rules = _read_ws_file(workspace_root, ".fondpeace/rules.md") or _read_ws_file(workspace_root, ".hellogemini/rules.md")
    custom_prefix = _strip_managed_rules_sections(cur_rules)
    rules_block = "# FondPeace Workspace Agent Rules\n\n" + "\n".join(rules_bullets)
    merged_rules = f"{custom_prefix}\n\n{rules_block}" if custom_prefix else rules_block

    s1 = _build_suggestion(
        "sug-rules-md",
        "rules.md",
        "Update .fondpeace/rules.md from audit telemetry",
        f"Observed {m['tasks']} task(s), {m['errors']} step error(s), {m['loop_hits']} loop-guard hit(s).",
        ".fondpeace/rules.md",
        merged_rules,
        workspace_root,
    )
    if s1:
        out.append(s1)

    prompt_lines = [
        "# FondPeace Prompt & Retry Guidance",
        "",
        "Use these prompt patterns to maximize first-pass task success:",
        "- Include exact target paths with `@file` mentions and `@problems` / `@git` context chips.",
        "- Break multi-module refactors into Plan mode first, then execute in Agent mode.",
    ]
    if m["retry_rate"] > 10.0 or m["errors"] > 0:
        prompt_lines.append(f"- Current error/retry rate is {m['retry_rate']}% ({m['errors']} error(s) across {m['steps']} steps): state expected verification command in your prompt.")
    s2 = _build_suggestion(
        "sug-prompts-md",
        "prompt_tweak",
        "Save high-signal prompt tweaks in .fondpeace/prompts.md",
        f"Current retry/error rate: {m['retry_rate']}% across {m['steps']} recorded tool steps.",
        ".fondpeace/prompts.md",
        "\n".join(prompt_lines),
        workspace_root,
    )
    if s2:
        out.append(s2)

    tips_lines = ["# Per-Model Reliability Tips", ""]
    if m["per_model"]:
        for pm in m["per_model"]:
            note = "Safe for Ask & simple single-file edits" if pm["success_rate"] < 80 or pm["errors"] > 1 else "Reliable in observed tasks"
            tips_lines.append(f"- **{pm['provider']} / {pm['model']}**: {pm['tasks']} task(s), {pm['success_rate']}% success, {pm['errors']} error(s) — {note}.")
    else:
        tips_lines.append("- Use <=4B local models (e.g. Qwen2.5 3B) in Ask mode by default; prefer Gemini/OpenRouter or >=7B models for multi-step Agent edits.")
    s3 = _build_suggestion(
        "sug-model-tips-md",
        "model_tip",
        "Record per-model performance tips in .fondpeace/model-tips.md",
        f"Tracked {len(m['per_model'])} provider/model configuration(s) in audit logs.",
        ".fondpeace/model-tips.md",
        "\n".join(tips_lines),
        workspace_root,
    )
    if s3:
        out.append(s3)

    try:
        import github_scout
        discs = [d for d in (github_scout.load_state().get("discoveries") or []) if d.get("status") != "dismissed"][:6]
        if discs:
            scout_lines = [
                "# GitHub Scout Ecosystem Insights & Adoption Candidates",
                "",
                "Non-duplicate findings from public repos (`AGENTS.md`, configs, `.env.example` schemas, MCP & workflows):",
                "",
            ]
            for d in discs:
                scout_lines.append(f"## {d.get('repo')} (★{d.get('stars', 0)})")
                if d.get("key_files"):
                    scout_lines.append(f"- Key files: `{', '.join(d['key_files'])}`")
                if d.get("env_vars"):
                    scout_lines.append(f"- Config schema keys: `{', '.join(d['env_vars'][:10])}`")
                for w in (d.get("where_to_use") or []):
                    scout_lines.append(f"- Fit: {w}")
                scout_lines.append("")
            s4 = _build_suggestion(
                "sug-scout-insights",
                "scout_insights",
                "Sync GitHub Scout insights into .fondpeace/scout-insights.md",
                f"Synthesized {len(discs)} non-duplicate GitHub Scout repository insight(s) for workspace adoption.",
                ".fondpeace/scout-insights.md",
                "\n".join(scout_lines),
                workspace_root,
            )
            if s4:
                out.append(s4)
    except Exception:
        pass

    return {"metrics": m, "suggestions": out}
