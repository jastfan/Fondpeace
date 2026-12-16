#!/usr/bin/env python3
"""worktree_manager.py - I6 Parallel Git Worktree Agents, Agent Manager & Saved Task Artifacts."""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import uuid

import resource_guard


_WT_LOCK = threading.Lock()
_JOBS = {}


def save_task_artifacts(state_dir, task_id, task_prompt, result, plan=None, diffs=None, screenshots=None, test_output=""):
    """Save Antigravity-style task artifacts (plan.md, walkthrough.md, test_report.md, meta.json) to state_dir."""
    art_dir = os.path.join(state_dir, "artifacts", str(task_id))
    os.makedirs(art_dir, exist_ok=True)

    plan_md = "# Task Plan\n\n"
    if isinstance(plan, dict) and plan.get("goal"):
        plan_md += f"**Goal:** {plan['goal']}\n\n"
        for i, st in enumerate(plan.get("steps") or [], 1):
            plan_md += f"{i}. {st}\n"
    else:
        plan_md += f"Goal: {task_prompt}\n"
    with open(os.path.join(art_dir, "plan.md"), "w", encoding="utf-8") as f:
        f.write(plan_md)

    edited = sorted(result.get("edited") or []) if isinstance(result, dict) else []
    walk_md = (
        f"# Walkthrough ({task_id})\n\n"
        f"**Task:** {task_prompt}\n"
        f"**Status:** {(result or {}).get('status', 'done')}\n"
        f"**Duration:** {(result or {}).get('secs', 0)}s\n\n"
        f"## Modified Files ({len(edited)})\n"
        + ("\n".join(f"- `{p}`" for p in edited) or "- None (read-only/Q&A)")
        + f"\n\n## Summary\n{(result or {}).get('message', '')}\n"
    )
    if screenshots:
        walk_md += "\n## Screenshots\n" + "\n".join(f"- `{s}`" for s in screenshots) + "\n"
    with open(os.path.join(art_dir, "walkthrough.md"), "w", encoding="utf-8") as f:
        f.write(walk_md)

    test_md = "# Verification & Test Report\n\n" + (str(test_output or "").strip() or "No test command output captured.") + "\n"
    with open(os.path.join(art_dir, "test_report.md"), "w", encoding="utf-8") as f:
        f.write(test_md)

    meta = {
        "id": str(task_id),
        "task": str(task_prompt or "")[:160],
        "status": (result or {}).get("status", "done"),
        "edited": edited,
        "screenshots": list(screenshots or []),
        "created_at": int(time.time()),
        "dir": art_dir,
    }
    with open(os.path.join(art_dir, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    return meta


def list_artifacts(state_dir):
    base = os.path.join(state_dir, "artifacts")
    if not os.path.isdir(base):
        return []
    out = []
    for name in os.listdir(base):
        mp = os.path.join(base, name, "meta.json")
        if os.path.isfile(mp):
            try:
                m = json.load(open(mp, encoding="utf-8"))
                m.setdefault("task_id", m.get("id") or name)
                m.setdefault("files", ["plan.md", "walkthrough.md", "test_report.md"])
                out.append(m)
            except Exception:
                pass
    out.sort(key=lambda x: -int(x.get("created_at") or 0))
    return out[:20]


def read_artifact_file(state_dir, task_id, filename):
    clean_id = re_safe(task_id)
    clean_fn = os.path.basename(str(filename or ""))
    if clean_fn not in ("plan.md", "walkthrough.md", "test_report.md", "meta.json"):
        return {"ok": False, "error": "invalid artifact filename"}
    fp = os.path.join(state_dir, "artifacts", clean_id, clean_fn)
    if not os.path.isfile(fp):
        return {"ok": False, "error": "artifact not found"}
    return {"ok": True, "task_id": clean_id, "file": clean_fn, "content": open(fp, encoding="utf-8", errors="replace").read()}


def re_safe(val):
    return "".join(ch for ch in str(val or "") if ch.isalnum() or ch in ("-", "_"))


_WT_SEM = threading.Semaphore(2)
_LOW_RAM_LOCK = threading.Lock()


def spawn_worktree_job(goal, root, state, run_task_fn, load_ctx_fn, hooks=None, state_dir=None, provider=None):
    """Launch an autonomous agent asynchronously inside an isolated git worktree (RAM-guarded)."""
    base_root = os.path.realpath(root)
    if state.get("untrusted"):
        return False, {"error": "Restricted Mode: Background worktree agents are disabled on untrusted folders."}
    if not shutil.which("git") or not os.path.isdir(os.path.join(base_root, ".git")):
        return False, {"error": "Git worktree agents require an initialized git repository."}

    ram = resource_guard.get_memory_status()
    with _WT_LOCK:
        active = sum(1 for j in _JOBS.values() if j["status"] in ("queued", "running"))
        if active >= 4:
            return False, {
                "error": f"Worktree queue limit (4 active) reached ({ram['avail_ram_gb']} GB / {ram['total_ram_gb']} GB RAM free)."
            }

        jid = f"wt-{uuid.uuid4().hex[:6]}"
        branch = f"hg-agent-{jid}"
        wt_dir = tempfile.mkdtemp(prefix=f"hg_{jid}_")
        shutil.rmtree(wt_dir, ignore_errors=True)
        r = subprocess.run(["git", "worktree", "add", "-b", branch, wt_dir, "HEAD"], cwd=base_root, capture_output=True, text=True)
        if r.returncode != 0:
            return False, {"error": f"git worktree add failed: {(r.stderr or r.stdout)[:240]}"}

        warn_msg = ram["warning"]
        if ram["low_ram"] and active >= 1:
            warn_msg = f"Low free RAM ({ram['avail_ram_gb']} GB / {ram['total_ram_gb']} GB): queueing worktree safely."
        job = {
            "id": jid,
            "goal": str(goal or "").strip(),
            "root": base_root,
            "wt_dir": wt_dir,
            "branch": branch,
            "status": "queued" if (ram["low_ram"] and active >= 1) else "running",
            "logs": ([warn_msg] if warn_msg else []) + [f"Prepared worktree {branch} in {wt_dir}"],
            "diff": "",
            "files": [],
            "error": "",
            "created_at": int(time.time()),
            "finished_at": 0,
            "ram_warning": warn_msg,
        }
        _JOBS[jid] = job

    def _worker():
        acquired = False
        low_locked = False
        try:
            _WT_SEM.acquire()
            acquired = True
            if ram["low_ram"]:
                _LOW_RAM_LOCK.acquire()
                low_locked = True
            with _WT_LOCK:
                job["status"] = "running"
                job["logs"].append(f"Started worktree execution on {branch}")
            if hooks:
                hooks.emit("worktree_update", {"id": jid, "status": "running"})
            class _WtHooks:
                has_vscode_tools = False
                stream_tokens = False
                def emit(self, ev, data=None):
                    if ev in ("step", "info", "error", "done", "run_output") and isinstance(data, dict):
                        line = data.get("message") or f"{data.get('action', ev)} {data.get('target', '')}".strip()
                        if line:
                            with _WT_LOCK:
                                job["logs"].append(f"[{ev}] {str(line)[:240]}")
                    if hooks:
                        hooks.emit("worktree_update", {"id": jid, "status": job["status"]})
                def confirm(self, *a, **kw):
                    # Auto-write isolated inside the dedicated sandbox worktree only; risky shell commands still blocked in agent.tool()
                    return a[0] in ("write", "edit", "file_write", "git_write", "git")
                def is_cancelled(self):
                    return False

            wt_state = dict(state or {})
            wt_state["auto_writes"] = True
            wt_state["max_steps"] = min(int(wt_state.get("max_steps") or 12), 14)
            if provider:
                wt_state["provider"] = provider
            ctx = load_ctx_fn(wt_dir)
            res = run_task_fn(goal, [], ctx, wt_state, hooks=_WtHooks(), root=wt_dir)
            subprocess.run(["git", "add", "-N", "."], cwd=wt_dir, capture_output=True)
            diff_txt = subprocess.run(["git", "diff"], cwd=wt_dir, capture_output=True, text=True, errors="replace").stdout
            st_txt = subprocess.run(["git", "status", "--short"], cwd=wt_dir, capture_output=True, text=True, errors="replace").stdout
            files_changed = [ln[3:].strip() for ln in st_txt.splitlines() if len(ln) > 3]
            with _WT_LOCK:
                job["diff"] = diff_txt[:30000]
                job["files"] = files_changed
                job["status"] = "completed" if res.get("status") != "api_error" else "failed"
                job["error"] = res.get("message", "") if job["status"] == "failed" else ""
                job["finished_at"] = int(time.time())
                job["logs"].append(f"Finished ({res.get('status')}) with {len(files_changed)} changed file(s)")
            if state_dir:
                save_task_artifacts(state_dir, jid, goal, res, diffs=[diff_txt[:10000]], test_output="\n".join(job["logs"][-20:]))
            if hooks:
                hooks.emit("worktree_update", {"id": jid, "status": job["status"]})
        except Exception as e:
            with _WT_LOCK:
                job["status"] = "failed"
                job["error"] = str(e)
                job["finished_at"] = int(time.time())
                job["logs"].append(f"[error] {e}")
            if hooks:
                hooks.emit("worktree_update", {"id": jid, "status": "failed"})
        finally:
            if low_locked:
                _LOW_RAM_LOCK.release()
            if acquired:
                _WT_SEM.release()

    threading.Thread(target=_worker, daemon=True).start()
    return True, _public_job(job)


def _public_job(job):
    return {
        "id": job["id"],
        "goal": job["goal"],
        "branch": job["branch"],
        "status": job["status"],
        "files": list(job["files"]),
        "diff": job["diff"][:12000],
        "logs": list(job["logs"][-30:]),
        "error": job["error"],
        "created_at": job["created_at"],
        "finished_at": job["finished_at"],
        "ram_warning": job.get("ram_warning", ""),
    }


def list_worktree_jobs():
    with _WT_LOCK:
        return [_public_job(j) for j in sorted(_JOBS.values(), key=lambda x: -x["created_at"])[:15]]


def merge_worktree_job(jid, untrusted=False):
    if untrusted:
        return False, "Restricted Mode: Merging worktree patches is disabled in untrusted workspaces."
    with _WT_LOCK:
        job = _JOBS.get(jid)
        if not job:
            return False, "Worktree job not found."
        if job["status"] == "running":
            return False, "Worktree agent is still running."
        wt_dir = job["wt_dir"]
        base_root = job["root"]
        diff_txt = job["diff"]
        branch = job["branch"]

    if diff_txt.strip():
        chk = subprocess.run(["git", "apply", "--check", "--whitespace=nowarn"], input=diff_txt.encode("utf-8"), cwd=base_root, capture_output=True)
        if chk.returncode != 0:
            err = (chk.stderr or chk.stdout or b"").decode("utf-8", errors="replace")
            return False, f"Merge conflict applying patch from {jid}: {err[:240]}"
        ap = subprocess.run(["git", "apply", "--whitespace=nowarn"], input=diff_txt.encode("utf-8"), cwd=base_root, capture_output=True)
        if ap.returncode != 0:
            err = (ap.stderr or ap.stdout or b"").decode("utf-8", errors="replace")
            return False, f"git apply failed: {err[:240]}"

    _cleanup_worktree(base_root, wt_dir, branch)
    with _WT_LOCK:
        job["status"] = "merged"
        job["logs"].append("Merged patch cleanly into main workspace and removed worktree.")
    return True, f"Merged worktree {jid} cleanly."


def discard_worktree_job(jid):
    with _WT_LOCK:
        job = _JOBS.get(jid)
        if not job:
            return False, "Worktree job not found."
        wt_dir = job["wt_dir"]
        base_root = job["root"]
        branch = job["branch"]
    _cleanup_worktree(base_root, wt_dir, branch)
    with _WT_LOCK:
        job["status"] = "discarded"
        job["logs"].append("Discarded worktree changes cleanly.")
    return True, f"Discarded worktree {jid}."


def _cleanup_worktree(base_root, wt_dir, branch):
    try:
        subprocess.run(["git", "worktree", "remove", "--force", wt_dir], cwd=base_root, capture_output=True)
        subprocess.run(["git", "branch", "-D", branch], cwd=base_root, capture_output=True)
        shutil.rmtree(wt_dir, ignore_errors=True)
    except Exception:
        pass
