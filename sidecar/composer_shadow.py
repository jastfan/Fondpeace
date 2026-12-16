#!/usr/bin/env python3
"""composer_shadow.py - I1 Multi-file Composer hunk review + I2 Shadow Verification."""
import ast
import difflib
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import uuid

import improver


_CS_LOCK = threading.Lock()
_CHANGESETS = {}


def extract_hunks(old_text, new_text):
    """Return structured, individually selectable hunks comparing old_text -> new_text."""
    old_norm = str(old_text or "").replace("\r\n", "\n")
    new_norm = str(new_text or "").replace("\r\n", "\n")
    old_lines = old_norm.splitlines(keepends=True)
    new_lines = new_norm.splitlines(keepends=True)
    sm = difflib.SequenceMatcher(None, old_lines, new_lines, autojunk=False)
    hunks = []
    idx = 0
    for group in sm.get_grouped_opcodes(n=2):
        idx += 1
        i1 = group[0][1]
        i2 = group[-1][2]
        j1 = group[0][3]
        j2 = group[-1][4]
        preview_lines = []
        adds = 0
        rems = 0
        for tag, a0, a1, b0, b1 in group:
            if tag == "equal":
                for ln in old_lines[a0:a1]:
                    preview_lines.append(" " + ln.rstrip("\n"))
            if tag in ("replace", "delete"):
                for ln in old_lines[a0:a1]:
                    preview_lines.append("-" + ln.rstrip("\n"))
                    rems += 1
            if tag in ("replace", "insert"):
                for ln in new_lines[b0:b1]:
                    preview_lines.append("+" + ln.rstrip("\n"))
                    adds += 1
        hunks.append({
            "hunk_id": f"h{idx}",
            "old_start": i1,
            "old_end": i2,
            "new_start": j1,
            "new_end": j2,
            "header": f"@@ -{i1 + 1},{max(0, i2 - i1)} +{j1 + 1},{max(0, j2 - j1)} @@",
            "lines": preview_lines,
            "diff": "\n".join(preview_lines[:160]),
            "new_slice": "".join(new_lines[j1:j2]),
            "old_slice": "".join(old_lines[i1:i2]),
            "adds": adds,
            "rems": rems,
            "status": "pending",
        })
    return hunks


def apply_selected_hunks(old_text, hunks, decisions=None):
    """Deterministically apply ONLY accepted hunks (skip rejected hunks without line drift)."""
    old_norm = str(old_text or "").replace("\r\n", "\n")
    old_lines = old_norm.splitlines(keepends=True)
    dec = decisions if isinstance(decisions, dict) else {}
    out = []
    cursor = 0
    for h in hunks:
        i1 = int(h["old_start"])
        i2 = int(h["old_end"])
        if i1 > cursor:
            out.append("".join(old_lines[cursor:i1]))
        status = dec.get(h["hunk_id"], h.get("status", "accepted"))
        if status == "rejected":
            out.append("".join(old_lines[i1:i2]))
        else:
            out.append(h["new_slice"])
        cursor = i2
    if cursor < len(old_lines):
        out.append("".join(old_lines[cursor:]))
    return "".join(out)


def create_changeset(goal, file_edits, root, read_fn=None):
    """Create a tracked multi-file changeset with hunk breakdown & shadow state."""
    cid = f"cs-{uuid.uuid4().hex[:8]}"
    files_out = []
    tot_hunks = 0
    tot_adds = 0
    tot_rems = 0
    for item in (file_edits or []):
        rel = re.sub(r"^(?:\./)+", "", str(item.get("path") or "").replace("\\", "/")).lstrip("/")
        if not rel:
            continue
        new_text = str(item.get("new_content") or item.get("content") or "").replace("\r\n", "\n")
        if "old_content" in item and item["old_content"] is not None:
            old_text = str(item["old_content"]).replace("\r\n", "\n")
            is_new = bool(item.get("is_new"))
        else:
            full = os.path.realpath(os.path.join(root, rel))
            if os.path.isfile(full):
                old_text = (read_fn(rel) if read_fn else open(full, encoding="utf-8", errors="replace").read()).replace("\r\n", "\n")
                is_new = False
            else:
                old_text = ""
                is_new = True
        hunks = extract_hunks(old_text, new_text)
        if not hunks and old_text == new_text:
            continue
        adds = sum(h["adds"] for h in hunks)
        rems = sum(h["rems"] for h in hunks)
        tot_hunks += len(hunks)
        tot_adds += adds
        tot_rems += rems
        files_out.append({
            "path": rel,
            "is_new": is_new,
            "old_content": old_text,
            "new_content": new_text,
            "hunks": hunks,
            "adds": adds,
            "rems": rems,
            "status": "pending",
        })
    cs = {
        "id": cid,
        "goal": str(goal or "Composer task").strip(),
        "root": os.path.realpath(root),
        "created_at": time.time(),
        "status": "pending",
        "shadow": None,
        "files": files_out,
        "stats": {"files": len(files_out), "hunks": tot_hunks, "adds": tot_adds, "rems": tot_rems},
    }
    with _CS_LOCK:
        _CHANGESETS[cid] = cs
    return cs


def get_changeset(cid):
    with _CS_LOCK:
        return _CHANGESETS.get(cid)


def list_changesets():
    with _CS_LOCK:
        return sorted(_CHANGESETS.values(), key=lambda x: -x["created_at"])[:15]


def update_hunk_decision(cid, rel_path, hunk_id, status):
    if status not in ("accepted", "rejected", "pending"):
        return None
    with _CS_LOCK:
        cs = _CHANGESETS.get(cid)
        if not cs:
            return None
        for fe in cs["files"]:
            if fe["path"] == rel_path:
                if hunk_id == "__all__":
                    for h in fe["hunks"]:
                        h["status"] = status
                    fe["status"] = status
                else:
                    for h in fe["hunks"]:
                        if h["hunk_id"] == hunk_id:
                            h["status"] = status
                    statuses = {h["status"] for h in fe["hunks"]}
                    fe["status"] = "rejected" if statuses == {"rejected"} else ("accepted" if "accepted" in statuses else "pending")
        return cs


def resolve_candidate_files(cs, default_accept=True):
    """Build {rel_path: merged_text} honoring each hunk's current status (rejected hunks excluded)."""
    out = {}
    for fe in cs["files"]:
        decs = {}
        for h in fe["hunks"]:
            st = h["status"]
            if st == "pending":
                st = "accepted" if default_accept else "rejected"
            decs[h["hunk_id"]] = st
        merged = apply_selected_hunks(fe["old_content"], fe["hunks"], decs)
        if merged != fe["old_content"] or (fe["is_new"] and any(v == "accepted" for v in decs.values())):
            out[fe["path"]] = merged
    return out


def verify_shadow_changes(root, candidate_files, check_command="", untrusted=False, blocked_cmd_fn=None):
    """I2: Apply candidate_files inside isolated shadow workspace copy and run lint/compile/tests BEFORE touching real files."""
    base_root = os.path.realpath(root)
    t0 = time.time()
    shadow_dir = tempfile.mkdtemp(prefix="hg_shadow_")
    skip_dirs = {".git", "node_modules", ".venv", "venv", "__pycache__", ".agent_logs", ".ai_backup", "dist", "build"}
    checks = []
    try:
        # Copy workspace safely (size-bounded for 5.9GB hosts)
        for dp, dns, fns in os.walk(base_root):
            dns[:] = [d for d in dns if d not in skip_dirs and not d.startswith(".hg_")]
            rel_d = os.path.relpath(dp, base_root)
            dst_d = shadow_dir if rel_d == "." else os.path.join(shadow_dir, rel_d)
            os.makedirs(dst_d, exist_ok=True)
            for fn in fns:
                src_f = os.path.join(dp, fn)
                try:
                    if os.path.getsize(src_f) <= 2_000_000:
                        shutil.copy2(src_f, os.path.join(dst_d, fn))
                except OSError:
                    pass

        for rel, content in (candidate_files or {}).items():
            clean_rel = re.sub(r"^(?:\./)+", "", str(rel).replace("\\", "/")).lstrip("/")
            dst_f = os.path.realpath(os.path.join(shadow_dir, clean_rel))
            if not (dst_f == os.path.realpath(shadow_dir) or dst_f.startswith(os.path.realpath(shadow_dir) + os.sep)):
                return {"ok": False, "verified": False, "status": "fails", "summary": f"fails: Invalid shadow path {rel}", "checks": [], "duration_ms": 0}
            os.makedirs(os.path.dirname(dst_f), exist_ok=True)
            with open(dst_f, "w", encoding="utf-8", newline="\n") as f:
                f.write(str(content))

        # 1. Python AST syntax check on modified Python files
        py_errs = []
        for rel, content in (candidate_files or {}).items():
            if rel.lower().endswith(".py"):
                try:
                    ast.parse(content, filename=rel)
                except SyntaxError as e:
                    py_errs.append(f"{rel}:{e.lineno}: {e.msg}")
        if any(rel.lower().endswith(".py") for rel in (candidate_files or {})):
            checks.append({
                "name": "python-syntax",
                "passed": not py_errs,
                "code": 0 if not py_errs else 1,
                "output": "OK" if not py_errs else "\n".join(py_errs),
            })

        # 2. JSON validation
        json_errs = []
        for rel, content in (candidate_files or {}).items():
            if rel.lower().endswith(".json"):
                try:
                    json.loads(content)
                except Exception as e:
                    json_errs.append(f"{rel}: {e}")
        if any(rel.lower().endswith(".json") for rel in (candidate_files or {})):
            checks.append({
                "name": "json-syntax",
                "passed": not json_errs,
                "code": 0 if not json_errs else 1,
                "output": "OK" if not json_errs else "\n".join(json_errs),
            })

        # 3. Node.js syntax check if .js modified and node installed
        js_files = [r for r in (candidate_files or {}) if r.lower().endswith((".js", ".mjs", ".cjs"))]
        if js_files and shutil.which("node"):
            js_errs = []
            for jf in js_files[:12]:
                r = subprocess.run(["node", "--check", jf], cwd=shadow_dir, capture_output=True, text=True, timeout=15)
                if r.returncode != 0:
                    js_errs.append((r.stderr or r.stdout or "node check error").strip()[:300])
            checks.append({
                "name": "node-check",
                "passed": not js_errs,
                "code": 0 if not js_errs else 1,
                "output": "OK" if not js_errs else "\n".join(js_errs),
            })

        # 4. Run project tests / lint command in shadow workspace (blocked cleanly in Restricted Mode)
        cmd_to_run = str(check_command or "").strip()
        if not cmd_to_run and not untrusted:
            # Auto-detect safe fast project check
            if any(os.path.isfile(os.path.join(shadow_dir, f)) for f in os.listdir(shadow_dir) if f.startswith("test_") and f.endswith(".py")) or os.path.isdir(os.path.join(shadow_dir, "tests")):
                cmd_to_run = "python -m unittest discover -s . -p \"test_*.py\""
            elif os.path.isfile(os.path.join(shadow_dir, "tsconfig.json")) and shutil.which("npx"):
                cmd_to_run = "npx --no-install tsc --noEmit"

        if cmd_to_run:
            if untrusted:
                checks.append({"name": f"shadow-cmd ({cmd_to_run})", "passed": False, "code": 403, "output": "Skipped in Restricted Mode (untrusted workspace)."})
            elif blocked_cmd_fn and blocked_cmd_fn(cmd_to_run):
                checks.append({"name": f"shadow-cmd ({cmd_to_run})", "passed": False, "code": 403, "output": "Blocked risky command in shadow verifier."})
            else:
                r = subprocess.run(cmd_to_run, shell=True, cwd=shadow_dir, capture_output=True, text=True, errors="replace", timeout=45)
                out_txt = ((r.stdout or "") + "\n" + (r.stderr or "")).strip()[:1200]
                checks.append({
                    "name": cmd_to_run,
                    "passed": r.returncode == 0,
                    "code": r.returncode,
                    "output": out_txt or ("OK" if r.returncode == 0 else f"exit {r.returncode}"),
                })

        all_ok = bool(checks) and all(c["passed"] for c in checks)
        if not checks:
            all_ok = True
            checks.append({"name": "baseline", "passed": True, "code": 0, "output": "No syntax errors or test failures detected."})
        fail_msgs = [f"{c['name']}: {c['output'][:160]}" for c in checks if not c["passed"]]
        summary = "verified" if all_ok else ("fails: " + "; ".join(fail_msgs))
        return {
            "ok": all_ok,
            "verified": all_ok,
            "status": "verified" if all_ok else "fails",
            "summary": summary,
            "checks": checks,
            "duration_ms": int((time.time() - t0) * 1000),
        }
    finally:
        shutil.rmtree(shadow_dir, ignore_errors=True)
