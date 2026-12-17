#!/usr/bin/env python3
"""orchestrator.py - Real parallel multi-agent coordinator & team pipeline."""
import concurrent.futures
import json
import time
import uuid

import gemini as g
import providers


class _ScopedReadOnlyHooks:
    """Forwards read-only Studio queries and emits scoped subagent telemetry without mutating UI."""

    def __init__(self, parent_hooks):
        self._p = parent_hooks
        self.has_vscode_tools = bool(parent_hooks and getattr(parent_hooks, "has_vscode_tools", False))

    def emit(self, event, data=None):
        return None

    def confirm(self, *args, **kwargs):
        return False

    def is_cancelled(self):
        return bool(self._p and self._p.is_cancelled())

    def vscode_tool_call(self, kind, args=None):
        if kind in ("list", "search", "outline", "diagnostics", "symbols", "read", "read_raw"):
            if self._p and hasattr(self._p, "vscode_tool_call"):
                return self._p.vscode_tool_call(kind, args)
        return None


def run_specialist_subagent(
    role,
    goal,
    root,
    hooks,
    tool_fn,
    load_ctx_fn,
    agent_roles,
    provider="auto",
    prefer_model=None,
    agent_id=None,
):
    """Execute one specialist read-only subagent with its real AGENT_ROLES persona."""
    aid = agent_id or f"sa-{uuid.uuid4().hex[:6]}"
    role_key = str(role or "researcher").strip().lower()
    if role_key not in agent_roles:
        role_key = "researcher"
    spec = agent_roles[role_key]
    max_steps = 8

    def _emit(status, step=0, detail=""):
        if hooks:
            hooks.emit("subagent_card", {
                "id": aid,
                "role": role_key,
                "name": spec["name"],
                "goal": str(goal or "")[:140],
                "status": status,
                "step": step,
                "max_steps": max_steps,
                "detail": str(detail or "")[:300],
            })

    _emit("running", 0, f"{spec['name']} started")
    proxy = _ScopedReadOnlyHooks(hooks)
    ctx = load_ctx_fn(root)
    sys_prompt = (
        f"You are specialist subagent '{spec['name']}' working in folder '{root}'.\n"
        f"Role instruction: {spec['instruction']}\n"
        "You CANNOT modify workspace files or run mutating shell commands here. Use list, search, codebase_search, outline, symbols, diagnostics, read, scrape, web_search, fetch_url, git (status/diff/log), or inspect_logs.\n"
        "You may pass optional 'folder': 'C:/...' in list/search/outline/read when inspecting external project directories.\n"
        "Reply ONLY with ONE JSON object per turn: either {\"actions\":[...]} (up to 4 inspections), {\"action\":\"...\"}, or {\"action\":\"done\",\"message\":\"concise Rich Markdown findings with exact file:line citations and zero dummy data\"}."
    )
    hist = [f"TASK ({spec['name']}): {goal}"]
    findings = ""
    t0 = time.time()

    try:
        for step in range(1, max_steps + 1):
            if hooks and hooks.is_cancelled():
                _emit("cancelled", step, "Cancelled by user")
                return {"id": aid, "role": role_key, "name": spec["name"], "status": "cancelled", "summary": "Cancelled"}
            prompt = f"PROJECT CONTEXT:\n{ctx}\n\n" + "\n\n".join(hist)[-60_000:]
            txt = providers.call_llm(prompt, sys_prompt, provider=provider, tier="fast", prefer_model=prefer_model)
            if not txt:
                break
            obj = g.parse_json(txt)
            if isinstance(obj, list) and obj and isinstance(obj[0], dict):
                obj = obj[0]
            if not isinstance(obj, dict):
                hist.append("RESULT: invalid JSON, return JSON object only")
                continue

            batch = obj.get("actions") if isinstance(obj.get("actions"), list) else [obj]
            out_parts, done_msg = [], None
            sess = {
                "root": root,
                "read_files": set(),
                "edited": set(),
                "orig": {},
                "created": set(),
                "stamp": f"sub-{aid}",
                "provider": provider,
                "pin_model": prefer_model,
                "role": role_key,
            }
            for act in batch[:4]:
                if not isinstance(act, dict):
                    continue
                k = act.get("action")
                if k == "done":
                    done_msg = str(act.get("message") or "")
                    break
                tgt = act.get("path") or act.get("query") or act.get("text") or ""
                _emit("running", step, f"{k} {tgt}")
                out_parts.append(f"[{k} {tgt}]\n{tool_fn(act, session=sess, hooks=proxy, read_only=True)}")
            if done_msg is not None:
                findings = done_msg
                break
            hist.append("YOU: " + json.dumps(obj, ensure_ascii=False))
            hist.append("RESULT: " + "\n---\n".join(out_parts)[:16000])

        secs = round(time.time() - t0, 1)
        summary = findings or "Subagent finished inspection without an explicit final summary."
        _emit("done", max_steps, f"{summary[:180]} ({secs}s)")
        return {"id": aid, "role": role_key, "name": spec["name"], "status": "done", "secs": secs, "summary": summary}
    except Exception as e:
        _emit("error", 0, str(e))
        return {"id": aid, "role": role_key, "name": spec["name"], "status": "error", "summary": f"ERROR: {e}"}


def spawn_agents(
    specs,
    root,
    hooks,
    tool_fn,
    load_ctx_fn,
    run_worktree_fn,
    agent_roles,
    provider="auto",
    prefer_model=None,
    untrusted=False,
):
    """Run up to 4 specialist subagents concurrently via ThreadPoolExecutor and format unified report."""
    if not isinstance(specs, list) or not specs:
        return "ERROR: 'spawn_agents' requires a non-empty 'agents' array of {role, goal}."
    tasks = specs[:4]
    results = [None] * len(tasks)

    def _worker(idx, spec):
        if not isinstance(spec, dict):
            results[idx] = {"role": "unknown", "status": "error", "summary": "Invalid task object"}
            return
        role = str(spec.get("role") or "researcher").strip().lower()
        goal = str(spec.get("goal") or "").strip()
        wmode = str(spec.get("workspace_mode") or "readonly").strip().lower()
        if not goal:
            results[idx] = {"role": role, "status": "error", "summary": "Missing goal"}
            return
        if wmode == "worktree":
            if untrusted:
                results[idx] = {"role": role, "status": "error", "summary": "Restricted Mode: worktree coder disabled in untrusted workspace."}
                return
            out = run_worktree_fn(goal, apply_changes=False, root=root, hooks=hooks, provider=provider)
            results[idx] = {"role": "worktree-coder", "name": "Worktree Coder", "status": "done", "summary": str(out)}
            return
        sub_root = str(spec.get("root") or root or "").strip() or root
        results[idx] = run_specialist_subagent(
            role, goal, sub_root, hooks, tool_fn, load_ctx_fn, agent_roles,
            provider=provider, prefer_model=prefer_model, agent_id=f"sa-{idx+1}-{uuid.uuid4().hex[:4]}",
        )

    with concurrent.futures.ThreadPoolExecutor(max_workers=min(len(tasks), 4)) as ex:
        futs = [ex.submit(_worker, i, s) for i, s in enumerate(tasks)]
        for f in futs:
            f.result()

    blocks = []
    for r in results:
        if not r:
            continue
        blocks.append(f"### [{r.get('name', r.get('role'))}] ({r.get('status')})\n{r.get('summary')}")
    return "\n\n".join(blocks) or "(no subagent output)"


class _TeamCoderHooks:
    """Proxy hooks for Stage 2 Coder so tools/diffs stream live without premature 'done'/'task_finished'."""

    def __init__(self, parent_hooks):
        self._p = parent_hooks
        self.has_vscode_tools = bool(parent_hooks and getattr(parent_hooks, "has_vscode_tools", False))
        self.stream_tokens = False

    def emit(self, event, data=None):
        if event in ("done", "task_finished"):
            return
        if self._p:
            self._p.emit(event, data)

    def confirm(self, *args, **kwargs):
        return bool(self._p and self._p.confirm(*args, **kwargs))

    def is_cancelled(self):
        return bool(self._p and self._p.is_cancelled())

    def vscode_tool_call(self, kind, args=None):
        if self._p and hasattr(self._p, "vscode_tool_call"):
            return self._p.vscode_tool_call(kind, args)
        return None


def run_team_pipeline(
    goal,
    history,
    proj_ctx,
    state,
    hooks,
    root,
    agent_roles,
    tool_fn,
    load_ctx_fn,
    run_worktree_fn,
    run_task_fn,
):
    """Antigravity-style 3-stage Team Pipeline: Parallel Discovery -> Coder Execution -> Review Audit."""
    untrusted = bool(state.get("untrusted"))
    prov = state.get("provider", "auto")
    pm = state.get("pin_model")
    if hooks:
        hooks.emit("steps_update", {
            "steps": [
                {"title": "Stage 1: Architect & Researcher explore codebase", "status": "in_progress"},
                {"title": "Stage 2: Coder implements approved changes", "status": "pending" if not untrusted else "skipped"},
                {"title": "Stage 3: Reviewer audits result & diagnostics", "status": "pending"},
            ]
        })

    # Stage 1: Parallel Discovery (Manager + Architect + Researcher)
    disc_specs = [
        {"role": "manager", "goal": f"Identify scope, external folders needed, and execution sequence for: {goal}"},
        {"role": "architect", "goal": f"Map architecture, exact files, interfaces & risks for: {goal}"},
        {"role": "researcher", "goal": f"Find relevant code symbols, tests & call sites for: {goal}"},
    ]
    disc_report = spawn_agents(
        disc_specs, root, hooks, tool_fn, load_ctx_fn, run_worktree_fn, agent_roles,
        provider=prov, prefer_model=pm, untrusted=untrusted,
    )
    if hooks and hooks.is_cancelled():
        return {"status": "cancelled", "message": "Team pipeline cancelled.", "edited": []}

    # Stage 2: Execution (skipped cleanly in Restricted Mode)
    exec_res = {"status": "skipped", "edited": [], "message": "Skipped (Restricted Mode)"}
    if not untrusted:
        if hooks:
            hooks.emit("steps_update", {
                "steps": [
                    {"title": "Stage 1: Architect & Researcher explore codebase", "status": "done"},
                    {"title": "Stage 2: Coder implements approved changes", "status": "in_progress"},
                    {"title": "Stage 3: Reviewer audits result & diagnostics", "status": "pending"},
                ]
            })
        coder_state = dict(state)
        coder_state["mode"] = "agent"
        coder_state["role"] = "coder"
        team_task = (
            f"{goal}\n\n"
            "[TEAM DISCOVERY FINDINGS FROM ARCHITECT & RESEARCHER — USE THESE EXACT PATHS/CITATIONS]\n"
            f"{disc_report[:12000]}"
        )
        exec_res = run_task_fn(team_task, history, proj_ctx, coder_state, hooks=_TeamCoderHooks(hooks), root=root)

    if hooks and hooks.is_cancelled():
        return exec_res

    # Stage 3: Reviewer Audit
    if hooks:
        hooks.emit("steps_update", {
            "steps": [
                {"title": "Stage 1: Architect & Researcher explore codebase", "status": "done"},
                {"title": "Stage 2: Coder implements approved changes", "status": "done" if not untrusted else "skipped"},
                {"title": "Stage 3: Reviewer audits result & diagnostics", "status": "in_progress"},
            ]
        })
    edited_list = exec_res.get("edited") or []
    review_goal = (
        f"Audit workspace for goal '{goal}'. Edited files: {edited_list}. Check diagnostics, git diff, and bugs."
    )
    rev_report = spawn_agents(
        [{"role": "reviewer", "goal": review_goal}],
        root, hooks, tool_fn, load_ctx_fn, run_worktree_fn, agent_roles,
        provider=prov, prefer_model=pm, untrusted=untrusted,
    )
    if hooks:
        hooks.emit("steps_update", {
            "steps": [
                {"title": "Stage 1: Architect & Researcher explore codebase", "status": "done"},
                {"title": "Stage 2: Coder implements approved changes", "status": "done" if not untrusted else "skipped"},
                {"title": "Stage 3: Reviewer audits result & diagnostics", "status": "done"},
            ]
        })

    final_msg = (
        f"## Team Pipeline Summary\n\n"
        f"### Stage 1 — Parallel Discovery\n{disc_report}\n\n"
        f"### Stage 2 — Coder Execution ({exec_res.get('status')})\n{exec_res.get('message') or 'Complete'}\n\n"
        f"### Stage 3 — Reviewer Audit\n{rev_report}"
    )
    if hooks:
        hooks.emit("done", {
            "message": final_msg,
            "verified": ["team-pipeline"],
            "edited": edited_list,
            "provider": prov,
            "model": pm or "",
        })
        hooks.emit("task_finished", {"status": exec_res.get("status", "done"), "secs": 0, "edited": edited_list, "tokens": 0})
    return {"status": exec_res.get("status", "done"), "message": final_msg, "edited": edited_list}
