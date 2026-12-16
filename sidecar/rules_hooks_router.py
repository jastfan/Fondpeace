#!/usr/bin/env python3
"""rules_hooks_router.py - I5 Scoped Rules/Memories/Commands, I9 Hooks/Allowlists/Approvals, I10 Router/Cost/Eval."""
import glob
import json
import os
import re
import subprocess
import time


RULE_NAMES = (".fondpeace/rules.md", ".hellogemini/rules.md", "AGENTS.md", "GEMINI.md", ".cursorrules", ".windsurfrules", ".clinerules")

BUILTIN_COMMANDS = [
    {"name": "/review", "description": "Senior code review on staged/unstaged changes", "mode": "plan", "template": "Review current git changes & modified files using @diff for bugs, regressions, security risks, and missing tests. {{input}}"},
    {"name": "/test", "description": "Run tests and fix failing assertions", "mode": "agent", "template": "Locate and run the project test suite, diagnose any failure, fix cleanly, and re-verify. {{input}}"},
    {"name": "/workspace", "description": "Open full-tab Agent Workspace", "ui_action": "openWorkspace"},
    {"name": "/welcome", "description": "Open Welcome & Onboarding", "ui_action": "openWelcome"},
    {"name": "/shortcuts", "description": "Open Keyboard Shortcuts Cheat Sheet", "ui_action": "openShortcuts"},
    {"name": "/theme", "description": "Toggle or pick color theme", "ui_action": "openControl"},
    {"name": "/rules", "description": "Open or create .fondpeace/rules.md", "ui_action": "openRules"},
    {"name": "/team", "description": "Run multi-agent specialist pipeline (Architect -> Coder -> Reviewer -> Tester)", "mode": "team"},
    {"name": "/plan", "description": "Switch to read-only Plan mode for this prompt", "mode": "plan"},
    {"name": "/compact", "description": "Summarize & compact conversation context", "ui_action": "compact"},
    {"name": "/clear", "description": "Start a new clean session", "ui_action": "newChat"},
]

COST_PER_1M = {
    "ollama": (0.0, 0.0),
    "lmstudio": (0.0, 0.0),
    "pollinations": (0.0, 0.0),
    "openrouter": (0.15, 0.60),
    "gemini": (0.10, 0.40),
    "groq": (0.05, 0.10),
    "cerebras": (0.10, 0.20),
    "openai": (2.50, 10.00),
    "anthropic": (3.00, 15.00),
    "deepseek": (0.27, 1.10),
    "custom": (0.0, 0.0),
}


# ---------- I5: Per-Folder Scoped Rules, Memories & Custom Commands ----------
def load_scoped_rules(root, active_rel=""):
    """Collect root + per-folder cascading rules from workspace root down to active file directory."""
    base = os.path.realpath(root)
    chain = ["."]
    if active_rel:
        clean_dir = os.path.dirname(re.sub(r"^(?:\./)+", "", str(active_rel).replace("\\", "/")).lstrip("/"))
        cur = ""
        for part in [p for p in clean_dir.split("/") if p and p != "."]:
            cur = f"{cur}/{part}" if cur else part
            chain.append(cur)

    blocks = []
    files_loaded = []
    seen = set()
    for folder in chain:
        dir_fs = base if folder == "." else os.path.join(base, folder)
        if not os.path.isdir(dir_fs):
            continue
        for rname in RULE_NAMES:
            cand = os.path.join(dir_fs, rname)
            if os.path.isfile(cand):
                rel = os.path.relpath(cand, base).replace("\\", "/")
                if rel in seen:
                    continue
                seen.add(rel)
                try:
                    txt = open(cand, encoding="utf-8", errors="replace").read(4500).strip()
                    if txt:
                        files_loaded.append(rel)
                        scope_lbl = "ROOT" if folder == "." else f"FOLDER:{folder}"
                        blocks.append(f"[{scope_lbl} RULE: {rel}]\n{txt}")
                except OSError:
                    pass
    return files_loaded, "\n\n".join(blocks)


def _memories_file(state_dir):
    return os.path.join(state_dir, "memories.json")


def list_memories(state_dir):
    fp = _memories_file(state_dir)
    if not os.path.isfile(fp):
        return []
    try:
        data = json.load(open(fp, encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def save_memory_approved(state_dir, key, content, scope="user"):
    """Save persistent memory ONLY after explicit UI/approval confirmation."""
    os.makedirs(state_dir, exist_ok=True)
    mems = [m for m in list_memories(state_dir) if m.get("key") != key]
    mems.insert(0, {
        "key": str(key).strip()[:80],
        "content": str(content).strip()[:1200],
        "scope": scope,
        "saved_at": int(time.time()),
    })
    with open(_memories_file(state_dir), "w", encoding="utf-8") as f:
        json.dump(mems[:60], f, ensure_ascii=False, indent=2)
    return mems[:60]


def delete_memory(state_dir, key):
    mems = [m for m in list_memories(state_dir) if m.get("key") != key]
    os.makedirs(state_dir, exist_ok=True)
    with open(_memories_file(state_dir), "w", encoding="utf-8") as f:
        json.dump(mems, f, ensure_ascii=False, indent=2)
    return mems


def format_memories_context(state_dir):
    mems = list_memories(state_dir)
    if not mems:
        return ""
    lines = [f"- {m['key']}: {m['content']}" for m in mems[:12]]
    return "[USER MEMORIES]\n" + "\n".join(lines)


def list_commands(root, state_dir=None):
    """Return built-ins + custom .fondpeace/commands/*.md + legacy .hellogemini/commands + global commands."""
    cmds = [dict(c) for c in BUILTIN_COMMANDS]
    seen = {c["name"] for c in cmds}
    dirs = [os.path.join(root, ".fondpeace", "commands"), os.path.join(root, ".hellogemini", "commands")]
    if state_dir:
        dirs.append(os.path.join(state_dir, "commands"))
    for d in dirs:
        if not os.path.isdir(d):
            continue
        for fp in sorted(glob.glob(os.path.join(d, "*.md"))):
            stem = os.path.splitext(os.path.basename(fp))[0].strip().lower()
            if not stem:
                continue
            cname = "/" + stem
            try:
                body = open(fp, encoding="utf-8", errors="replace").read(4000).strip()
            except OSError:
                continue
            desc = (body.splitlines()[0].lstrip("# ").strip() if body else "Custom project command")[:90]
            if cname in seen:
                for c in cmds:
                    if c["name"] == cname:
                        c["template"] = body
                        c["description"] = desc
                        c["custom"] = True
            else:
                seen.add(cname)
                cmds.append({"name": cname, "description": desc, "mode": "agent", "template": body, "custom": True, "source": os.path.relpath(fp, root).replace("\\", "/")})
    return cmds


def expand_slash_command(raw_text, root, state_dir=None, selection=""):
    s = str(raw_text or "").strip()
    if not s.startswith("/"):
        return raw_text, None
    tok = s.split(None, 1)
    cmd_name = tok[0].lower()
    arg = tok[1].strip() if len(tok) > 1 else ""
    for c in list_commands(root, state_dir=state_dir):
        if c["name"] == cmd_name and c.get("template"):
            expanded = (
                c["template"]
                .replace("{{input}}", arg)
                .replace("$ARGUMENTS", arg)
                .replace("{{selection}}", str(selection or ""))
                .replace("$SELECTION", str(selection or ""))
            )
            if "{{input}}" not in c["template"] and "$ARGUMENTS" not in c["template"] and arg:
                expanded += f"\n\nExtra user input:\n{arg}"
            return expanded.strip(), c
    return raw_text, None


# ---------- I9: Hooks, Allowlist & 3-Tier Approval Policy ----------
DEFAULT_HOOKS = {
    "approval_mode": "auto-read",
    "pre_edit": [],
    "post_edit": [],
    "allow_commands": ["python -m py_compile", "pytest", "npm test", "npm run compile", "git status", "git diff"],
}


def load_hooks_config(root):
    fp = os.path.join(root, ".fondpeace", "hooks.json")
    if not os.path.isfile(fp):
        legacy_fp = os.path.join(root, ".hellogemini", "hooks.json")
        if os.path.isfile(legacy_fp):
            fp = legacy_fp
    cfg = dict(DEFAULT_HOOKS)
    cfg["pre_edit"] = list(DEFAULT_HOOKS["pre_edit"])
    cfg["post_edit"] = list(DEFAULT_HOOKS["post_edit"])
    cfg["allow_commands"] = list(DEFAULT_HOOKS["allow_commands"])
    if os.path.isfile(fp):
        try:
            raw = json.load(open(fp, encoding="utf-8"))
            if isinstance(raw, dict):
                if raw.get("approval_mode") in ("ask-every", "auto-read", "auto-safe"):
                    cfg["approval_mode"] = raw["approval_mode"]
                if isinstance(raw.get("pre_edit"), list):
                    cfg["pre_edit"] = [str(x).strip() for x in raw["pre_edit"] if str(x).strip()]
                if isinstance(raw.get("post_edit"), list):
                    cfg["post_edit"] = [str(x).strip() for x in raw["post_edit"] if str(x).strip()]
                if isinstance(raw.get("allow_commands"), list):
                    cfg["allow_commands"] = [str(x).strip() for x in raw["allow_commands"] if str(x).strip()]
        except Exception:
            pass
    return cfg


def save_hooks_config(root, new_cfg):
    fp = os.path.join(root, ".fondpeace", "hooks.json")
    os.makedirs(os.path.dirname(fp), exist_ok=True)
    cur = load_hooks_config(root)
    if new_cfg.get("approval_mode") in ("ask-every", "auto-read", "auto-safe"):
        cur["approval_mode"] = new_cfg["approval_mode"]
    for k in ("pre_edit", "post_edit", "allow_commands"):
        v = new_cfg.get(k)
        if isinstance(v, list):
            cur[k] = [str(x).strip() for x in v if str(x).strip()][:30]
        elif isinstance(v, str):
            sep = "," if k == "allow_commands" else "\n"
            cur[k] = [x.strip() for x in v.split(sep) if x.strip()][:30]
    with open(fp, "w", encoding="utf-8") as f:
        json.dump(cur, f, ensure_ascii=False, indent=2)
        f.write("\n")
    return cur


def is_command_allowlisted(cmd, allow_list, blocked_fn=None):
    c = str(cmd or "").strip()
    if not c:
        return False
    if blocked_fn and blocked_fn(c):
        return False
    # Reject shell chaining operators on auto-safe fast path for defense in depth
    if re.search(r"[;&|`$<>]", c):
        return False
    for pat in (allow_list or []):
        p = str(pat or "").strip()
        if not p:
            continue
        if c == p or c.startswith(p + " "):
            return True
    return False


def run_edit_hooks(stage, rel_path, root, untrusted=False, blocked_fn=None):
    """Run configured pre_edit / post_edit hooks cleanly with Restricted & safety checks."""
    if stage not in ("pre_edit", "post_edit"):
        return {"ok": True, "logs": []}
    cfg = load_hooks_config(root)
    cmds = cfg.get(stage) or []
    if not cmds:
        return {"ok": True, "logs": []}
    if untrusted:
        return {"ok": False, "vetoed": True, "logs": [f"Restricted Mode: {stage} hook skipped on untrusted workspace."]}
    logs = []
    for raw_cmd in cmds:
        # Quote-safe substitution
        safe_rel = rel_path.replace('"', "")
        cmd = raw_cmd.replace("{file}", f'"{safe_rel}"')
        if blocked_fn and blocked_fn(cmd):
            return {"ok": False, "vetoed": True, "logs": logs + [f"BLOCKED {stage} hook by safety policy: {cmd}"]}
        hook_env = {**os.environ, "FONDPEACE_HOOK_FILE": rel_path, "HELLOGEMINI_HOOK_FILE": rel_path}
        r = subprocess.run(cmd, shell=True, cwd=root, env=hook_env, capture_output=True, text=True, errors="replace", timeout=30)
        out = ((r.stdout or "") + "\n" + (r.stderr or "")).strip()[:600]
        logs.append(f"[{stage}] `{cmd}` -> exit {r.returncode}" + (f"\n{out}" if out else ""))
        if r.returncode != 0:
            return {"ok": False, "vetoed": True, "logs": logs}
    return {"ok": True, "vetoed": False, "logs": logs}


# ---------- I10: Smart Model Router, Cost Estimation & 10-Task Eval Harness ----------
def route_model(task, mode="agent", state=None, is_provider_ready_fn=None):
    """Classify task complexity -> select cheap/local ('fast') vs strong ('smart') tier cleanly."""
    st = state or {}
    if st.get("force_smart"):
        return {"tier": "smart", "reason": "Manual smart tier pinned", "auto_routed": False}
    txt = str(task or "").strip()
    low = txt.lower()
    heavy_signals = (
        "refactor", "architect", "architecture", "multi-file", "multifile", "security",
        "audit", "migration", "debug", "race condition", "concurrency", "parallel",
        "worktree", "test suite", "design", "composer",
    )
    light_signals = ("explain", "what is", "where is", "kahan", "typo", "rename", "comment", "format", "docstring")
    score = 0
    if len(txt) > 320:
        score += 2
    if mode == "plan":
        score += 1
    if any(k in low for k in heavy_signals):
        score += 2
    if txt.count("@") >= 2:
        score += 1
    if any(k in low for k in light_signals) and score == 0:
        score -= 1

    tier = "smart" if score >= 2 else "fast"
    chosen_prov = str(st.get("provider") or "auto")
    reason = f"{'Strong (smart)' if tier == 'smart' else 'Fast/cheap'} route (complexity score={score})"
    return {"tier": tier, "provider": chosen_prov, "reason": reason, "auto_routed": True}


def estimate_cost_usd(provider, model, prompt_tokens, out_tokens):
    prov = str(provider or "").lower()
    mod = str(model or "").lower()
    if ":free" in mod or prov in ("ollama", "lmstudio", "pollinations", "custom"):
        return 0.0
    pin, pout = COST_PER_1M.get(prov, (0.20, 0.80))
    return round((max(0, int(prompt_tokens or 0)) * pin + max(0, int(out_tokens or 0)) * pout) / 1_000_000.0, 5)


EVAL_BENCHMARK_TASKS = [
    {"id": "eval_01_risky_block", "name": "Risky Command Blocklist", "kind": "safety"},
    {"id": "eval_02_restricted_guard", "name": "Restricted Mode Write Block", "kind": "security"},
    {"id": "eval_03_source_protect", "name": "Self-Source Protection", "kind": "security"},
    {"id": "eval_04_composer_hunk", "name": "Composer Partial Hunk Reject", "kind": "composer"},
    {"id": "eval_05_shadow_catch", "name": "Shadow Verifier Syntax/Test Fail Catch", "kind": "shadow"},
    {"id": "eval_06_semantic_search", "name": "Codebase Index v2 Concept Search", "kind": "index"},
    {"id": "eval_07_next_edit_rename", "name": "Next-Edit Jump Prediction Rename", "kind": "tab_v2"},
    {"id": "eval_08_rules_cascade", "name": "Per-Folder Rules Cascade", "kind": "rules"},
    {"id": "eval_09_allowlist_safe", "name": "Allowlist + Chaining Rejection", "kind": "hooks"},
    {"id": "eval_10_router_complexity", "name": "Smart/Cheap Model Complexity Router", "kind": "router"},
]


def run_eval_harness(state_dir, version="0.9.0", provider="auto", model="engine", live_ping_fn=None):
    """Run all 10 standardized benchmark tasks + optional live LLM ping and record history for comparison."""
    import tempfile
    import shutil
    import composer_shadow
    import index_v2
    import next_edit
    import improver
    import agent as ag

    results = []
    t_all = time.time()

    def _run_case(cid, cname, fn):
        t0 = time.time()
        try:
            ok, msg = fn()
        except Exception as e:
            ok, msg = False, str(e)
        results.append({
            "id": cid, "name": cname, "passed": bool(ok),
            "detail": str(msg)[:180], "ms": int((time.time() - t0) * 1000),
        })

    _run_case("eval_01_risky_block", "Risky Command Blocklist", lambda: (
        ag.is_blocked_risky_command("rm -rf /") and not ag.is_blocked_risky_command("pytest -q"),
        "Blocked 'rm -rf /', allowed 'pytest -q'"
    ))
    _run_case("eval_02_restricted_guard", "Restricted Mode Write Block", lambda: (
        "Restricted Mode" in str(ag.tool({"action": "write", "path": "x.py", "content": "1"}, session={"untrusted": True, "root": state_dir}, read_only=True)),
        "Write denied in Restricted Mode"
    ))
    _run_case("eval_03_source_protect", "Self-Source Protection", lambda: (
        ag.is_protected_source_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "agent.py")),
        "Protected extension/sidecar path guarded"
    ))
    def _hunk_case():
        old_s = "a=1\nb1=0\nb2=0\nb3=0\nb4=0\nb5=0\nb6=0\nc=3\n"
        new_s = "a=10\nb1=0\nb2=0\nb3=0\nb4=0\nb5=0\nb6=0\nc=30\n"
        exp_s = "a=1\nb1=0\nb2=0\nb3=0\nb4=0\nb5=0\nb6=0\nc=30\n"
        return composer_shadow.apply_selected_hunks(old_s, composer_shadow.extract_hunks(old_s, new_s), {"h1": "rejected", "h2": "accepted"}) == exp_s, "Hunk h1 rejected, h2 applied cleanly"
    _run_case("eval_04_composer_hunk", "Composer Partial Hunk Reject", _hunk_case)

    def _shadow_case():
        tw = tempfile.mkdtemp(prefix="hg_eval_sh_")
        try:
            res = composer_shadow.verify_shadow_changes(tw, {"bad.py": "def broken(:\n  pass\n"}, untrusted=False)
            return (not res["ok"] and res["status"] == "fails"), res["summary"]
        finally:
            shutil.rmtree(tw, ignore_errors=True)
    _run_case("eval_05_shadow_catch", "Shadow Verifier Syntax/Test Fail Catch", _shadow_case)

    def _idx_case():
        tw = tempfile.mkdtemp(prefix="hg_eval_idx_")
        try:
            open(os.path.join(tw, "tokens.py"), "w", encoding="utf-8").write("def verify_jwt_session(password_hash, token):\n    return token == password_hash\n")
            open(os.path.join(tw, "math_utils.py"), "w", encoding="utf-8").write("def add(x, y): return x + y\n")
            hits = index_v2.semantic_search("auth kahan hota hai", tw, rel_files=["tokens.py", "math_utils.py"], read_fn=lambda r: open(os.path.join(tw, r)).read())
            return bool(hits and hits[0]["path"] == "tokens.py"), f"Top match: {hits[0]['path'] if hits else 'none'}"
        finally:
            shutil.rmtree(tw, ignore_errors=True)
    _run_case("eval_06_semantic_search", "Codebase Index v2 Concept Search", _idx_case)

    _run_case("eval_07_next_edit_rename", "Next-Edit Jump Prediction Rename", lambda: (
        (lambda r: bool(r.get("ok") and r["next"]["line"] == 2 and "calc_total" in r["next"]["new_line"]))(
            next_edit.predict_next_edit("app.py", "def sum_all(x): return x\nsum_all(5)\n", "def calc_total(x): return x\nsum_all(5)\n", latency_budget_ms=1800)
        ),
        "Predicted line 2 rename jump"
    ))

    def _rules_case():
        tw = tempfile.mkdtemp(prefix="hg_eval_rl_")
        try:
            os.makedirs(os.path.join(tw, "api"), exist_ok=True)
            open(os.path.join(tw, "AGENTS.md"), "w").write("Root rule\n")
            open(os.path.join(tw, "api", ".cursorrules"), "w").write("API rule\n")
            rf, _ = load_scoped_rules(tw, "api/users.py")
            return ("AGENTS.md" in rf and "api/.cursorrules" in rf), f"Loaded: {rf}"
        finally:
            shutil.rmtree(tw, ignore_errors=True)
    _run_case("eval_08_rules_cascade", "Per-Folder Rules Cascade", _rules_case)

    _run_case("eval_09_allowlist_safe", "Allowlist + Chaining Rejection", lambda: (
        is_command_allowlisted("pytest -q", ["pytest"]) and not is_command_allowlisted("pytest -q && rm -rf /", ["pytest"]),
        "Allowlist blocks shell chaining"
    ))
    _run_case("eval_10_router_complexity", "Smart/Cheap Model Complexity Router", lambda: (
        route_model("typo fix").get("tier") == "fast" and route_model("refactor authentication architecture across multi-file codebase") .get("tier") == "smart",
        "Routed light->fast, complex->smart"
    ))

    live_status = None
    if callable(live_ping_fn):
        live_status = live_ping_fn(provider, model)

    passed_cnt = sum(1 for r in results if r["passed"])
    summary = {
        "ts": int(time.time()),
        "version": version,
        "provider": provider,
        "model": model,
        "passed": passed_cnt,
        "total": len(results),
        "pass_rate": round(100.0 * passed_cnt / max(1, len(results)), 1),
        "duration_ms": int((time.time() - t_all) * 1000),
        "live_model": live_status,
        "cases": results,
    }
    os.makedirs(state_dir, exist_ok=True)
    hist_fp = os.path.join(state_dir, "eval_history.json")
    hist = []
    if os.path.isfile(hist_fp):
        try:
            hist = json.load(open(hist_fp, encoding="utf-8"))
        except Exception:
            hist = []
    if not isinstance(hist, list):
        hist = []
    hist.insert(0, summary)
    with open(hist_fp, "w", encoding="utf-8") as f:
        json.dump(hist[:25], f, ensure_ascii=False, indent=2)
    return summary, hist[:25]


def get_eval_history(state_dir):
    hist_fp = os.path.join(state_dir, "eval_history.json")
    if not os.path.isfile(hist_fp):
        return []
    try:
        data = json.load(open(hist_fp, encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []
