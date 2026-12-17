#!/usr/bin/env python3
"""desktop_agent_runner.py - Standalone launcher for FondPeace Desktop Python agents.

Works directly from C:\\Users\\<you>\\Desktop\\FondPeace\\<agent>.py via CLI or Python import:
    python coder.py --info
    python coder.py --list
    python coder.py "Inspect architecture" --workspace C:\\path\\to\\project
    python github_scout.py --scout "AGENTS.md mcp server"
"""
import argparse
import ast
import glob
import json
import os
import sys

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

DESKTOP_DIR = os.path.dirname(os.path.abspath(__file__))


def _candidate_sidecar_dirs():
    env_dir = os.environ.get("FONDPEACE_SIDECAR_DIR", "").strip()
    if env_dir:
        yield env_dir

    home = os.path.expanduser("~")
    local_app = os.environ.get("LOCALAPPDATA") or os.path.join(home, "AppData", "Local")

    # Check user-installed updated extensions first (overrides older bundled Studio version),
    # then FondPeace Studio installed resources, then local source checkouts.
    for root in (
        os.path.join(home, ".fondpeace-studio", "extensions"),
        os.path.join(home, ".vscode", "extensions"),
        os.path.join(home, ".vscode-oss", "extensions"),
    ):
        for pat in ("fondpeace.fondpeace-agent-*", "*fondpeace-agent*"):
            for match in sorted(glob.glob(os.path.join(root, pat)), reverse=True):
                yield os.path.join(match, "dist", "sidecar")
                yield os.path.join(match, "sidecar")

    yield os.path.join(
        local_app,
        "Programs",
        "FondPeace Studio",
        "resources",
        "app",
        "extensions",
        "fondpeace-agent",
        "dist",
        "sidecar",
    )
    yield os.path.join(
        local_app,
        "Programs",
        "FondPeace Studio",
        "resources",
        "app",
        "extensions",
        "fondpeace-agent",
        "sidecar",
    )

    for dev_dir in (
        r"C:\dev\hellogemini-agent\sidecar",
        os.path.join(home, "hellogemini-agent", "sidecar"),
        os.path.join(home, "fondpeace", "sidecar"),
        os.path.abspath(os.path.join(DESKTOP_DIR, "..", "..", "sidecar")),
    ):
        yield dev_dir


def resolve_sidecar_dir():
    """Locate the newest bundled FondPeace sidecar runtime containing agent.py (+ agents_registry.py if available)."""
    cands = [os.path.abspath(c) for c in _candidate_sidecar_dirs() if c and os.path.isfile(os.path.join(c, "agent.py"))]
    for cand in cands:
        if os.path.isfile(os.path.join(cand, "agents_registry.py")):
            return cand
    return cands[0] if cands else None


def _ensure_state_dir():
    home = os.path.expanduser("~")
    if os.environ.get("FONDPEACE_STATE_DIR"):
        return os.environ["FONDPEACE_STATE_DIR"]
    appdata = os.environ.get("APPDATA") or os.path.join(home, ".config")
    for app_dir in ("FondPeace Studio", "Code", "VSCodium"):
        gs = os.path.join(appdata, app_dir, "User", "globalStorage", "fondpeace.fondpeace-agent")
        if os.path.isdir(gs):
            return gs
    fb = os.path.join(home, ".fondpeace")
    os.makedirs(fb, exist_ok=True)
    return fb


def _load_dotenv_if_present(paths):
    for env_fp in paths:
        if not env_fp or not os.path.isfile(env_fp):
            continue
        try:
            with open(env_fp, encoding="utf-8", errors="replace") as f:
                for raw in f:
                    line = raw.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    k = k.strip()
                    v = v.strip().strip('"').strip("'")
                    if k and k not in os.environ and v:
                        os.environ[k] = v
        except OSError:
            pass


def _load_sidecar_modules(workspace, role_id):
    sidecar_dir = resolve_sidecar_dir()
    if not sidecar_dir:
        return None, None, None, "Could not locate FondPeace sidecar (`agent.py`). Set FONDPEACE_SIDECAR_DIR or install FondPeace Studio / fondpeace-agent extension."

    state_dir = _ensure_state_dir()
    os.environ.setdefault("FONDPEACE_STATE_DIR", state_dir)
    os.environ.setdefault("HELLOGEMINI_STATE_DIR", state_dir)
    _load_dotenv_if_present([
        os.path.join(os.path.abspath(workspace), ".env"),
        os.path.join(DESKTOP_DIR, ".env"),
        os.path.join(state_dir, ".env"),
        os.path.join(sidecar_dir, ".env"),
    ])

    if sidecar_dir not in sys.path:
        sys.path.insert(0, sidecar_dir)

    saved_argv = sys.argv[:]
    try:
        sys.argv = [os.path.join(sidecar_dir, "agent.py"), os.path.abspath(workspace), "--role", role_id]
        import agent  # type: ignore
        import providers  # type: ignore
        import gemini as g  # type: ignore
    finally:
        sys.argv = saved_argv

    agent.ROOT = os.path.abspath(workspace)
    return agent, providers, g, sidecar_dir


def print_agent_info(spec):
    sidecar_dir = resolve_sidecar_dir()
    print(f"=== FondPeace Specialist: {spec.get('name')} ({spec.get('id')}) ===")
    print(f"Category     : {spec.get('category', 'Custom')}")
    print(f"Access       : {spec.get('access', 'Write + Tools')} | Read-Only={bool(spec.get('read_only'))} | Cross-Folder={bool(spec.get('cross_folder', True))}")
    print(f"Custom       : {bool(spec.get('custom', False))}")
    print(f"Starter      : {spec.get('starter', '')}")
    print(f"Summary      : {spec.get('summary', '')}")
    print(f"Desktop Dir  : {DESKTOP_DIR}")
    print(f"Sidecar Dir  : {sidecar_dir or '(not detected — set FONDPEACE_SIDECAR_DIR)'}")
    print("\nInstruction:")
    print(spec.get("instruction", ""))
    if sidecar_dir:
        try:
            _, providers, g, _ = _load_sidecar_modules(os.getcwd(), spec["id"])
            g.setup()
            ready = [p["id"] for p in providers.list_providers_status() if p.get("ready")]
            print(f"\nReady Providers: {', '.join(ready) if ready else '(none configured — set GEMINI_API_KEY / local Ollama / LM Studio / 9Router)'}")
        except Exception as e:
            print(f"\nProvider probe skipped: {e}")


def _read_py_spec_safe(fp):
    try:
        with open(fp, encoding="utf-8", errors="replace") as pf:
            tree = ast.parse(pf.read(), filename=fp)
        for node in tree.body:
            if isinstance(node, ast.Assign):
                for tgt in node.targets:
                    if isinstance(tgt, ast.Name) and tgt.id == "AGENT_SPEC":
                        val = ast.literal_eval(node.value)
                        if isinstance(val, dict):
                            return val
    except Exception:
        pass
    return None


def list_desktop_agents():
    sidecar_dir = resolve_sidecar_dir()
    if sidecar_dir and sidecar_dir not in sys.path:
        sys.path.insert(0, sidecar_dir)
    specs = None
    if sidecar_dir:
        try:
            import agents_registry  # type: ignore
            specs = agents_registry.list_all_specs(DESKTOP_DIR, sync=False)
        except Exception:
            specs = None
    if specs is None:
        by_id = {}
        files = sorted(os.listdir(DESKTOP_DIR))
        for fn in files:
            if fn.endswith(".json"):
                try:
                    with open(os.path.join(DESKTOP_DIR, fn), encoding="utf-8") as jf:
                        raw = json.load(jf)
                    if isinstance(raw, dict) and raw.get("id"):
                        by_id[raw["id"]] = raw
                except Exception:
                    pass
        for fn in files:
            if fn.endswith(".py") and fn not in ("desktop_agent_runner.py", "__init__.py"):
                raw = _read_py_spec_safe(os.path.join(DESKTOP_DIR, fn))
                if raw and raw.get("id") and (raw.get("custom") or raw["id"] not in by_id):
                    by_id[raw["id"]] = raw
        specs = list(by_id.values())
    print(f"FondPeace Agents in {DESKTOP_DIR} ({len(specs)} total):")
    for sp in specs:
        ro = "RO" if sp.get("read_only") else "RW"
        cust = " [custom]" if sp.get("custom") else ""
        print(f"  - {sp.get('id', '?'):15s} | {ro} | {sp.get('category', ''):14s} | {sp.get('name', '')}{cust}")
    return 0


def _run_scout_cli(spec, args):
    sidecar_dir = resolve_sidecar_dir()
    if not sidecar_dir:
        print("Error: sidecar not found for GitHub Scout.", file=sys.stderr)
        return 1
    if sidecar_dir not in sys.path:
        sys.path.insert(0, sidecar_dir)
    os.environ.setdefault("FONDPEACE_STATE_DIR", _ensure_state_dir())
    import github_scout  # type: ignore

    ws = os.path.abspath(args.workspace or ".")
    if args.discoveries:
        st = github_scout.load_state()
        out = {
            "seen_count": len(st.get("seen_repos") or {}),
            "discoveries": st.get("discoveries") or [],
            "config": st.get("config") or {},
        }
        print(json.dumps(out, indent=2, ensure_ascii=False))
        return 0
    res = github_scout.run_scout_cycle(
        query=args.scout or None,
        repo=args.repo or None,
        workspace_root=ws,
        limit=args.limit,
    )
    print(json.dumps(res, indent=2, ensure_ascii=False))
    return 0 if res.get("ok") else 1


def execute_agent(
    spec,
    task="",
    workspace=".",
    provider="auto",
    auto_writes=False,
    smart=False,
    steps=25,
    mode="agent",
    info_only=False,
):
    """Run this specialist agent programmatically via bundled FondPeace sidecar."""
    if info_only:
        print_agent_info(spec)
        return {"ok": True, "role": spec["id"], "info": True}

    role_id = str(spec.get("id") or "coder").strip().lower()
    ws = os.path.abspath(workspace or ".")
    if not os.path.isdir(ws):
        raise FileNotFoundError(f"Workspace directory not found: {ws}")

    agent_mod, providers_mod, g_mod, sidecar_or_err = _load_sidecar_modules(ws, role_id)
    if not agent_mod:
        raise RuntimeError(sidecar_or_err)

    g_mod.setup()
    agent_mod.AGENT_ROLES[role_id] = {
        "id": role_id,
        "name": str(spec.get("name") or role_id.replace("_", " ").title()),
        "category": str(spec.get("category") or "Custom"),
        "access": str(spec.get("access") or ("Read-Only" if spec.get("read_only") else "Write + Tools")),
        "read_only": bool(spec.get("read_only", False)),
        "cross_folder": bool(spec.get("cross_folder", True)),
        "starter": str(spec.get("starter") or ""),
        "summary": str(spec.get("summary") or ""),
        "instruction": str(spec.get("instruction") or spec.get("summary") or ""),
    }

    state = {
        "auto_writes": bool(auto_writes) and not bool(spec.get("read_only", False)),
        "force_smart": bool(smart),
        "verify_enabled": True,
        "max_steps": max(3, int(steps or 25)),
        "provider": str(provider or "auto"),
        "native_tools": False,
        "role": role_id,
        "mode": "plan" if spec.get("read_only") and mode == "agent" else mode,
        "temperature": 0.2,
        "max_out": 8192,
        "pin_model": None,
        "last_session": None,
    }
    history = []
    proj_ctx = agent_mod.load_project_context(ws)
    hooks = agent_mod.CliHooks()

    if task:
        return agent_mod.run_task(task, history, proj_ctx, state, hooks=hooks, root=ws)

    print(f"FondPeace [{spec.get('name')}] interactive session in: {ws}")
    print("Type a prompt (or 'status', 'files', 'help', 'exit').")
    while True:
        try:
            raw = input(f"\n[{role_id}] > ").strip()
        except (KeyboardInterrupt, EOFError):
            break
        if not raw:
            continue
        cmd = raw.lower().lstrip("/")
        if cmd in ("exit", "quit"):
            break
        if cmd == "help":
            agent_mod.print_help()
        elif cmd == "status":
            agent_mod.print_status(ws)
        elif cmd == "files":
            print("\n".join(agent_mod.iter_files(".", root=ws)) or "(empty folder)")
        elif cmd == "providers":
            for p in providers_mod.list_providers_status():
                tag = "OK" if p["ready"] else "--"
                print(f"  {tag} {p['id']:13s} ({p['name']})")
        else:
            res = agent_mod.run_task(raw, history, proj_ctx, state, hooks=hooks, root=ws)
            print(f"\nDone ({res.get('status')}) in {res.get('secs')}s | Edited: {len(res.get('edited') or [])}")
            proj_ctx = agent_mod.load_project_context(ws)
    return {"ok": True, "role": role_id, "interactive": True}


def main_cli(spec, argv=None):
    parser = argparse.ArgumentParser(
        prog=f"{spec.get('id', 'agent')}.py",
        description=f"FondPeace Specialist — {spec.get('name')}: {spec.get('summary', '')}",
    )
    parser.add_argument("task", nargs="*", help="Task prompt to run (omit for interactive REPL)")
    parser.add_argument("-w", "--workspace", default=".", help="Target project workspace directory (default: current dir)")
    parser.add_argument("-p", "--provider", default="auto", help="LLM provider id or 'auto'")
    parser.add_argument("-m", "--mode", default="agent", choices=["agent", "plan", "ask"], help="Execution mode")
    parser.add_argument("--auto", action="store_true", help="Auto-approve non-destructive file edits")
    parser.add_argument("--smart", action="store_true", help="Prefer deeper reasoning model tier")
    parser.add_argument("--steps", type=int, default=25, help="Max autonomous steps (default: 25)")
    parser.add_argument("--info", action="store_true", help="Print agent profile, instructions, and ready providers")
    parser.add_argument("--json", action="store_true", help="Print AGENT_SPEC as JSON")
    parser.add_argument("--list", action="store_true", help="List all FondPeace Desktop agents")
    parser.add_argument("--scout", default="", help="Run GitHub & AGENTS.md non-duplicate search query directly")
    parser.add_argument("--repo", default="", help="Inspect specific GitHub repo owner/name directly")
    parser.add_argument("--discoveries", action="store_true", help="Show saved GitHub Scout discoveries")
    parser.add_argument("--limit", type=int, default=5, help="Max GitHub Scout repos per run")

    args = parser.parse_args(argv)
    if args.json:
        print(json.dumps(spec, indent=2, ensure_ascii=False))
        return 0
    if args.list:
        return list_desktop_agents()
    if args.info:
        print_agent_info(spec)
        return 0
    if args.scout or args.repo or args.discoveries:
        return _run_scout_cli(spec, args)

    prompt = " ".join(args.task).strip()
    try:
        res = execute_agent(
            spec,
            task=prompt,
            workspace=args.workspace,
            provider=args.provider,
            auto_writes=args.auto,
            smart=args.smart,
            steps=args.steps,
            mode=args.mode,
        )
    except Exception as exc:
        print(f"Error running {spec.get('id')}: {exc}", file=sys.stderr)
        return 1
    if isinstance(res, dict) and prompt:
        status = res.get("status", "done")
        print(f"\nFinished ({status}) in {res.get('secs', 0)}s | Edited: {len(res.get('edited') or [])} file(s)")
        return 0 if status in ("done", "ok", "partial") else 1
    return 0
