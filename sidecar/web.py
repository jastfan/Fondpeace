#!/usr/bin/env python3
"""web.py - Localhost REST + SSE Web API & IDE UI server for agent.py.
Usage:
    python web.py workspace [--port 8765] [--open]
    python agent.py workspace --web [--port 8765] [--open]
"""
import json, mimetypes, os, queue, re, shutil, socket, subprocess, sys, threading, time, urllib.parse, uuid, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import gemini as g
import providers
import agent
import improver
import model_hub
import orchestrator
import smart_apply

SELF_DIR = os.path.dirname(os.path.abspath(__file__))
STATE_DIR = os.environ.get("HELLOGEMINI_STATE_DIR") or SELF_DIR
os.makedirs(STATE_DIR, exist_ok=True)
UI_HTML = os.path.join(SELF_DIR, "web_ui.html")
WORKSPACES_FILE = os.path.join(STATE_DIR, ".workspaces.json")


class WebHooks(agent.AgentHooks):
    stream_tokens = True

    def __init__(self, runtime):
        self.rt = runtime

    @property
    def has_vscode_tools(self):
        return bool(self.rt.vscode_tools)

    def vscode_tool_call(self, kind, args=None):
        if not self.rt.vscode_tools:
            return None
        if self.rt.stop_event.is_set():
            return "Cancelled: task stopped by user."
        cid = uuid.uuid4().hex[:12]
        ev = threading.Event()
        entry = {"id": cid, "kind": kind, "args": args or {}, "event": ev, "ok": False, "result": None, "error": None}
        with self.rt.lock:
            self.rt.pending_tools[cid] = entry
        self.rt.broadcast("vscode_tool_request", {"id": cid, "kind": kind, "args": args or {}})
        while not ev.wait(timeout=0.35):
            if self.rt.stop_event.is_set():
                break
        with self.rt.lock:
            self.rt.pending_tools.pop(cid, None)
            if self.rt.stop_event.is_set():
                return "Cancelled: task stopped by user."
            if entry["ok"]:
                return entry["result"]
            return entry["error"] or "ERROR: VS Code tool failed without details."

    def ask_question(self, question, options, allow_custom=True):
        if self.rt.stop_event.is_set():
            return "Cancelled: task stopped."
        qid = f"q-{uuid.uuid4().hex[:8]}"
        ev = threading.Event()
        entry = {"id": qid, "question": question, "options": options, "allow_custom": bool(allow_custom), "event": ev, "answer": "(cancelled)"}
        with self.rt.lock:
            self.rt.pending_questions[qid] = entry
        self.rt.broadcast("question_needed", {"id": qid, "question": question, "options": options, "allow_custom": bool(allow_custom)})
        while not ev.wait(timeout=0.35):
            if self.rt.stop_event.is_set():
                break
        with self.rt.lock:
            self.rt.pending_questions.pop(qid, None)
            ans = entry["answer"]
        self.rt.broadcast("question_resolved", {"id": qid, "answer": ans})
        return ans

    def emit(self, event, data=None):
        d = data or {}
        if event == "task_finished":
            with self.rt.lock:
                self.rt.running = False
        elif event == "usage":
            with self.rt.lock:
                self.rt.token_usage["prompt"] += int(d.get("prompt") or 0)
                self.rt.token_usage["output"] += int(d.get("output") or 0)
                self.rt.token_usage["cached"] += int(d.get("cached") or 0)
                self.rt.token_usage["thoughts"] += int(d.get("thoughts") or 0)
                self.rt.token_usage["total"] = self.rt.token_usage["prompt"] + self.rt.token_usage["output"] + self.rt.token_usage["thoughts"]
                d = {**d, "session_totals": dict(self.rt.token_usage)}
        self.rt.broadcast(event, d)

    def confirm(self, kind, title, details="", allow_all=True, force_manual=False, session=None):
        if not force_manual and session and session.get("auto_writes") and allow_all:
            return True
        if self.rt.stop_event.is_set():
            return False

        aid = uuid.uuid4().hex[:10]
        ev = threading.Event()
        entry = {
            "id": aid, "kind": kind, "title": title, "details": details,
            "allow_all": bool(allow_all and not force_manual),
            "force_manual": bool(force_manual),
            "event": ev, "decision": "no", "session": session,
        }
        with self.rt.lock:
            self.rt.pending[aid] = entry

        self.rt.broadcast("approval_needed", {
            "id": aid, "kind": kind, "title": title, "details": details,
            "allow_all": entry["allow_all"], "force_manual": entry["force_manual"],
        })

        while not ev.wait(timeout=0.4):
            if self.rt.stop_event.is_set():
                break

        with self.rt.lock:
            self.rt.pending.pop(aid, None)
            dec = entry["decision"]

        self.rt.broadcast("approval_resolved", {"id": aid, "decision": dec})
        if dec == "all" and allow_all and not force_manual:
            if session is not None:
                session["auto_writes"] = True
            self.rt.state["auto_writes"] = True
            return True
        return dec == "yes"

    def is_cancelled(self):
        return self.rt.stop_event.is_set()


class WebRuntime:
    def __init__(self, root):
        self.root = os.path.abspath(root)
        self.term_cwd = self.root
        os.makedirs(self.root, exist_ok=True)
        self._remember_workspace(self.root)
        self.lock = threading.Lock()
        self.running = False
        self.stop_event = threading.Event()
        self.history = []
        self.proj_ctx = agent.load_project_context(self.root)
        self.state = {
            "auto_writes": False,
            "force_smart": False,
            "verify_enabled": True,
            "native_tools": False,
            "mode": "agent",
            "role": "coder",
            "temperature": 0.2,
            "max_out": 8192,
            "max_steps": agent.MAX_STEPS,
            "provider": "auto",
            "pin_model": None,
            "active_context": None,
            "last_session": None,
        }
        self.token_usage = {"prompt": 0, "output": 0, "cached": 0, "thoughts": 0, "total": 0}
        self.subscribers = []
        self.events = []
        self.seq = 0
        self.pending = {}
        self.pending_tools = {}
        self.pending_questions = {}
        self.vscode_tools = os.environ.get("HELLOGEMINI_VSCODE_TOOLS") == "1"
        self.hooks = WebHooks(self)
        if g.ENV_KEYS and not g.STATE["models"]:
            g.STATE["models"] = list(g.PREFERRED_MODELS)
        providers.refresh_providers(check_local=True)
        threading.Thread(target=self._bg_init, daemon=True).start()

    def _bg_init(self):
        try:
            g.setup()
            providers.refresh_providers(check_local=False)
            self.broadcast("providers_updated", {"providers": providers.list_providers_status()})
        except Exception:
            pass
        self._sync_openrouter_bg()

    def _sync_openrouter_bg(self):
        try:
            synced = providers.sync_provider_models("openrouter", timeout=4.0)
            if synced.get("openrouter"):
                self.broadcast("providers_updated", {"providers": providers.list_providers_status()})
        except Exception:
            pass

    def _remember_workspace(self, path):
        try:
            items = []
            if os.path.isfile(WORKSPACES_FILE):
                items = json.loads(open(WORKSPACES_FILE, encoding="utf-8").read())
            if not isinstance(items, list):
                items = []
            ap = os.path.abspath(path)
            items = [ap] + [x for x in items if x != ap]
            with open(WORKSPACES_FILE, "w", encoding="utf-8") as f:
                json.dump(items[:10], f, indent=2)
        except Exception:
            pass

    def list_workspaces(self):
        try:
            if os.path.isfile(WORKSPACES_FILE):
                items = json.loads(open(WORKSPACES_FILE, encoding="utf-8").read())
                if isinstance(items, list):
                    return [x for x in items if os.path.isdir(x)]
        except Exception:
            pass
        return [self.root]

    def switch_workspace(self, new_root):
        ap = os.path.abspath(str(new_root or "").strip())
        if not ap or not os.path.isdir(ap):
            return False, f"Directory nahi mili: {new_root}"
        with self.lock:
            if self.running:
                return False, "Task chal raha hai — pehle Stop karo"
            self.root = ap
            self.term_cwd = ap
            self.history = []
            self.proj_ctx = agent.load_project_context(ap)
            self.state["last_session"] = None
        self._remember_workspace(ap)
        self.broadcast("info", {"message": f"📂 Switched workspace to: {ap}"})
        return True, ap

    def broadcast(self, ev_type, data):
        with self.lock:
            self.seq += 1
            msg = {"id": self.seq, "ts": round(time.time(), 2), "type": ev_type, "data": data}
            self.events.append(msg)
            if len(self.events) > 250:
                self.events = self.events[-200:]
            dead = []
            for q in self.subscribers:
                try:
                    q.put_nowait(msg)
                except Exception:
                    dead.append(q)
            for q in dead:
                if q in self.subscribers:
                    self.subscribers.remove(q)

    def start_task(self, task_text, opts=None):
        opts = opts or {}
        with self.lock:
            if self.running:
                return False, "Ek task pehle se chal raha hai — pehle Stop karo ya complete hone do."
            self.running = True
            self.stop_event.clear()
            if "auto_writes" in opts:
                self.state["auto_writes"] = bool(opts["auto_writes"])
            if "tier" in opts:
                self.state["force_smart"] = (opts["tier"] == "smart")
            if "verify_enabled" in opts:
                self.state["verify_enabled"] = bool(opts["verify_enabled"])
            if "native_tools" in opts:
                self.state["native_tools"] = bool(opts["native_tools"])
            if "mode" in opts and opts["mode"] in ("agent", "plan", "ask"):
                self.state["mode"] = opts["mode"]
            if "role" in opts:
                r = str(opts["role"] or "coder").strip().lower()
                self.state["role"] = r if r in agent.AGENT_ROLES else "coder"
            if "temperature" in opts:
                self.state["temperature"] = max(0.0, min(1.5, float(opts["temperature"])))
            if "max_out" in opts:
                self.state["max_out"] = max(256, min(65536, int(opts["max_out"])))
            if "provider" in opts:
                pv = str(opts["provider"] or "auto").strip().lower()
                self.state["provider"] = pv if (pv == "auto" or pv in providers.PROVIDER_SPECS) else "auto"
            if "pin_model" in opts:
                pm = str(opts["pin_model"] or "").strip()
                self.state["pin_model"] = None if pm in ("", "auto", "fast", "smart") else pm
            self.state["untrusted"] = bool(opts.get("untrusted"))
            self.state["active_context"] = opts.get("active_context") if isinstance(opts.get("active_context"), dict) else None
            self.state["extra_mentions"] = opts.get("extra_mentions") if isinstance(opts.get("extra_mentions"), dict) else None

        self.broadcast("task_started", {"task": task_text, "root": self.root})
        images = opts.get("images") if isinstance(opts.get("images"), list) else None

        def _worker():
            try:
                self.proj_ctx = agent.load_project_context(self.root)
                agent.run_task(task_text, self.history, self.proj_ctx, self.state, hooks=self.hooks, root=self.root, images=images)
                self.proj_ctx = agent.load_project_context(self.root)
            except Exception as e:
                self.broadcast("error", {"message": f"Agent error: {e}"})
            finally:
                with self.lock:
                    self.running = False
                    for aid, entry in list(self.pending.items()):
                        entry["decision"] = "no"
                        entry["event"].set()
                    for cid, t_entry in list(self.pending_tools.items()):
                        t_entry["ok"] = False
                        t_entry["error"] = "Cancelled: task stopped."
                        t_entry["event"].set()
                    for q_entry in list(self.pending_questions.values()):
                        q_entry["answer"] = "(cancelled)"
                        q_entry["event"].set()

        threading.Thread(target=_worker, daemon=True).start()
        return True, "started"

    def resolve_approval(self, aid, decision):
        with self.lock:
            entry = self.pending.get(aid)
            if not entry:
                return False
            dec = decision if decision in ("yes", "no", "all") else "no"
            if dec == "all" and not entry["allow_all"]:
                dec = "yes"
            entry["decision"] = dec
            entry["event"].set()
            return True

    def resolve_tool_result(self, cid, ok, result=None, error=None):
        with self.lock:
            entry = self.pending_tools.get(cid)
            if not entry:
                return False
            entry["ok"] = bool(ok)
            entry["result"] = result
            entry["error"] = error
            entry["event"].set()
            return True

    def stop_task(self):
        self.stop_event.set()
        with self.lock:
            for entry in self.pending.values():
                entry["decision"] = "no"
                entry["event"].set()
            for t_entry in self.pending_tools.values():
                t_entry["ok"] = False
                t_entry["error"] = "Cancelled: task stopped by user."
                t_entry["event"].set()
            for q_entry in self.pending_questions.values():
                q_entry["answer"] = "(cancelled)"
                q_entry["event"].set()
        self.broadcast("info", {"message": "Stop signal bhej diya gaya hai..."})

    def resolve_question(self, qid, answer):
        with self.lock:
            entry = self.pending_questions.get(qid)
            if not entry:
                return False
            entry["answer"] = str(answer or "").strip() or "(skipped)"
            entry["event"].set()
            return True

    def start_team(self, goal_text, opts=None):
        opts = opts or {}
        with self.lock:
            if self.running:
                return False, "Ek task pehle se chal raha hai — pehle Stop karo ya complete hone do."
            self.running = True
            self.stop_event.clear()
            self.state["untrusted"] = bool(opts.get("untrusted"))
            if "provider" in opts:
                pv = str(opts["provider"] or "auto").strip().lower()
                self.state["provider"] = pv if (pv == "auto" or pv in providers.PROVIDER_SPECS) else "auto"
            if "pin_model" in opts:
                pm = str(opts["pin_model"] or "").strip()
                self.state["pin_model"] = None if pm in ("", "auto", "fast", "smart") else pm
        self.broadcast("task_started", {"task": f"/team {goal_text}", "root": self.root})

        def _team_worker():
            try:
                self.proj_ctx = agent.load_project_context(self.root)
                orchestrator.run_team_pipeline(
                    goal_text, self.history, self.proj_ctx, self.state, self.hooks, self.root,
                    agent.AGENT_ROLES, agent.tool, agent.load_project_context, agent.run_worktree_coder, agent.run_task,
                )
            except Exception as e:
                self.broadcast("error", {"message": f"Team error: {e}"})
                self.broadcast("task_finished", {"status": "error", "secs": 0, "edited": [], "tokens": 0})
            finally:
                with self.lock:
                    self.running = False
                    for q_entry in list(self.pending_questions.values()):
                        q_entry["answer"] = "(cancelled)"
                        q_entry["event"].set()

        threading.Thread(target=_team_worker, daemon=True).start()
        return True, "started"

    def health_payload(self):
        with self.lock:
            pending_list = [
                {"id": e["id"], "kind": e["kind"], "title": e["title"], "details": e["details"],
                 "allow_all": e["allow_all"], "force_manual": e["force_manual"]}
                for e in self.pending.values()
            ]
            running = self.running
            st_copy = dict(self.state)
            st_copy.pop("last_session", None)
            hist_len = len(self.history)
        keys_safe = [{"label": k["label"], "ok": k["ok"], "status": k["status"], "models": len(k.get("models") or [])}
                     for k in g.STATE["keys"]]
        mcp_count = len(agent.McpManager(self.root).load_servers())
        return {
            "ok": True,
            "pid": os.getpid(),
            "sidecar_dir": SELF_DIR,
            "state_dir": STATE_DIR,
            "root": self.root,
            "running": running,
            "keys": keys_safe,
            "active_keys": len(g.usable_keys()),
            "models": list(g.STATE["models"]),
            "smart_models": list(g.SMART_MODELS),
            "providers": providers.list_providers_status(),
            "roles": agent.list_agent_roles(),
            "usage": g.usage_summary(),
            "token_usage": dict(self.token_usage),
            "settings": st_copy,
            "history_turns": hist_len,
            "pending_approvals": pending_list,
            "bg_jobs": agent.list_bg_processes(),
            "mcp_servers": mcp_count,
            "rules_files": agent.list_project_rules_files(self.root),
        }


def make_handler(rt):
    class ApiHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            return

        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _send_json(self, code, obj):
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self):
            ln = int(self.headers.get("Content-Length") or "0")
            if ln <= 0 or ln > 12_000_000:
                return {}
            raw = self.rfile.read(ln).decode("utf-8", errors="replace")
            try:
                return json.loads(raw)
            except Exception:
                return {}

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self._cors()
            self.end_headers()

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)

            if path in ("/", "/index.html"):
                if not os.path.isfile(UI_HTML):
                    self._send_json(404, {"error": "web_ui.html not found"})
                    return
                with open(UI_HTML, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)
                return

            if path == "/api/health":
                self._send_json(200, rt.health_payload())
                return

            if path == "/api/events":
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                self._cors()
                self.end_headers()
                q = queue.Queue(maxsize=2000)
                after_raw = (qs.get("after") or [self.headers.get("Last-Event-ID") or ""])[0]
                after_id = int(after_raw) if str(after_raw).isdigit() else None
                with rt.lock:
                    replay = [e for e in rt.events if e["id"] > after_id] if after_id is not None else list(rt.events[-80:])
                    rt.subscribers.append(q)
                try:
                    for item in replay:
                        self.wfile.write(f"id: {item['id']}\ndata: {json.dumps(item, ensure_ascii=False)}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    while True:
                        try:
                            msg = q.get(timeout=15)
                            self.wfile.write(f"id: {msg['id']}\ndata: {json.dumps(msg, ensure_ascii=False)}\n\n".encode("utf-8"))
                            self.wfile.flush()
                        except queue.Empty:
                            self.wfile.write(b": ping\n\n")
                            self.wfile.flush()
                except Exception:
                    pass
                finally:
                    with rt.lock:
                        if q in rt.subscribers:
                            rt.subscribers.remove(q)
                return

            if path == "/api/files":
                rows = []
                for rel in agent.iter_files(".", root=rt.root):
                    full = os.path.join(rt.root, rel)
                    try:
                        sz = os.path.getsize(full)
                        with open(full, "rb") as f:
                            lines = f.read().count(b"\n") + (1 if sz > 0 else 0)
                        rows.append({"path": rel, "lines": lines, "bytes": sz})
                    except OSError:
                        rows.append({"path": rel, "lines": 0, "bytes": 0})
                    if len(rows) >= 500:
                        break
                git_st = []
                git_branch = ""
                if os.path.isdir(os.path.join(rt.root, ".git")) and shutil.which("git"):
                    r = subprocess.run(["git", "status", "--short"], cwd=rt.root, capture_output=True, text=True, errors="replace", timeout=10)
                    git_st = [ln for ln in r.stdout.splitlines() if ln.strip()]
                    rb = subprocess.run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=rt.root, capture_output=True, text=True, errors="replace", timeout=5)
                    if rb.returncode == 0:
                        git_branch = rb.stdout.strip()
                self._send_json(200, {"root": rt.root, "files": rows, "git_status": git_st, "git_branch": git_branch})
                return

            if path == "/api/file_raw":
                rel = (qs.get("path") or [""])[0]
                try:
                    full = agent.safe(rel, root=rt.root)
                    if not os.path.isfile(full):
                        self._send_json(404, {"error": "not found"})
                        return
                    with open(full, "rb") as f:
                        data = f.read(15_000_000)
                    mime = mimetypes.guess_type(full)[0] or "application/octet-stream"
                    self.send_response(200)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "no-store")
                    self._cors()
                    self.end_headers()
                    self.wfile.write(data)
                except Exception as e:
                    self._send_json(400, {"error": str(e)})
                return

            if path == "/api/problems":
                check_rels = [r for r in agent.iter_files(".", root=rt.root) if r.endswith((".py", ".json", ".js", ".mjs", ".cjs"))][:120]
                raw_probs = g.check_syntax(check_rels, root=rt.root)
                probs = []
                for p in raw_probs:
                    probs.append({"message": p})
                self._send_json(200, {"problems": probs})
                return

            if path == "/api/file":
                rel = (qs.get("path") or [""])[0]
                start = int((qs.get("start") or ["1"])[0] or 1)
                end = int((qs.get("end") or ["400"])[0] or 400)
                try:
                    txt = agent.read_raw(rel, root=rt.root).replace("\r\n", "\n")
                except Exception as e:
                    self._send_json(400, {"error": str(e)})
                    return
                all_lines = txt.splitlines()
                total = len(all_lines)
                s = max(1, start)
                e_ln = min(total, max(s, end)) if total else 0
                slice_txt = "\n".join(all_lines[s - 1:e_ln]) if total else ""
                try:
                    outline = agent.outline_file(rel, root=rt.root)
                except Exception:
                    outline = ""
                self._send_json(200, {"path": rel, "start": s, "end": e_ln, "total": total, "content": slice_txt, "outline": outline})
                return

            if path == "/api/diff":
                diff = agent.tool({"action": "git", "args": "diff"}, session={"root": rt.root}, hooks=agent.AgentHooks())
                status = agent.tool({"action": "git", "args": "status --short"}, session={"root": rt.root}, hooks=agent.AgentHooks())
                self._send_json(200, {"diff": diff, "status": status})
                return

            if path == "/api/bg":
                self._send_json(200, {"jobs": agent.list_bg_processes()})
                return

            if path == "/api/providers":
                providers.refresh_providers(check_local=True)
                self._send_json(200, {"providers": providers.list_providers_status()})
                return

            if path == "/api/mcp":
                self._send_json(200, {"output": agent.McpManager(rt.root).list_all()})
                return

            if path == "/api/workspaces":
                self._send_json(200, {"current": rt.root, "recent": rt.list_workspaces()})
                return

            if path == "/api/search":
                q = str((qs.get("q") or [""])[0]).strip()
                if not q:
                    self._send_json(200, {"matches": []})
                    return
                raw = agent.tool({"action": "search", "text": q}, session={"root": rt.root}, hooks=agent.AgentHooks())
                matches = []
                for ln in raw.splitlines():
                    m = re.match(r"^([^:]+):(\d+):\s*(.*)$", ln)
                    if m:
                        matches.append({"path": m.group(1), "line": int(m.group(2)), "text": m.group(3)})
                self._send_json(200, {"matches": matches})
                return

            if path == "/api/symbols":
                q = str((qs.get("q") or [""])[0]).strip()
                syms = agent.index_workspace_symbols(rt.root, query=q)
                self._send_json(200, {"symbols": syms})
                return

            if path == "/api/codebase_search":
                q = str((qs.get("q") or [""])[0]).strip()
                if not q:
                    self._send_json(200, {"matches": []})
                    return
                rels = list(agent.iter_files(".", root=rt.root))
                hits = smart_apply.bm25_codebase_search(
                    q, rels, lambda r: agent.read_raw(r, root=rt.root),
                    db_path=os.path.join(rt.root, ".agent_index.db"), limit=15,
                )
                self._send_json(200, {"matches": hits})
                return

            if path == "/api/checkpoints":
                cps = []
                if os.path.isdir(os.path.join(rt.root, ".git")) and shutil.which("git"):
                    r = subprocess.run(
                        ["git", "log", "-n", "20", "--pretty=format:%h|%ad|%s", "--date=short"],
                        cwd=rt.root, capture_output=True, text=True, errors="replace", timeout=10
                    )
                    for ln in r.stdout.splitlines():
                        parts = ln.split("|", 2)
                        if len(parts) == 3:
                            cps.append({"sha": parts[0], "date": parts[1], "message": parts[2]})
                self._send_json(200, {"checkpoints": cps})
                return

            if path == "/api/bg/logs":
                bid = (qs.get("id") or [""])[0]
                tail = int((qs.get("tail") or ["100"])[0] or 100)
                info = agent.logs_bg_process(bid, tail=tail)
                if not info:
                    self._send_json(404, {"error": "job not found"})
                    return
                self._send_json(200, info)
                return

            if path == "/api/logs":
                os.makedirs(agent.LOG_DIR, exist_ok=True)
                files = sorted((f for f in os.listdir(agent.LOG_DIR) if f.endswith(".jsonl")), reverse=True)[:25]
                self._send_json(200, {"sessions": files})
                return

            if path == "/api/improve/metrics":
                self._send_json(200, {"ok": True, "metrics": improver.compute_metrics(agent.LOG_DIR)})
                return

            if path == "/api/log":
                name = os.path.basename((qs.get("name") or [""])[0])
                p = os.path.join(agent.LOG_DIR, name)
                if not name.endswith(".jsonl") or not os.path.isfile(p):
                    self._send_json(404, {"error": "session log not found"})
                    return
                entries = []
                with open(p, encoding="utf-8", errors="replace") as f:
                    for ln in f:
                        try:
                            entries.append(json.loads(ln))
                        except Exception:
                            pass
                self._send_json(200, {"name": name, "entries": entries})
                return

            if path == "/api/hub/status":
                self._send_json(200, model_hub.get_hub_status())
                return

            if path == "/api/hub/search":
                q = str((qs.get("q") or [""])[0]).strip()
                fit_only = str((qs.get("fit") or ["0"])[0]).strip().lower() in ("1", "true", "yes")
                lim = int((qs.get("limit") or ["18"])[0] or 18)
                self._send_json(200, model_hub.search_hf_gguf(q, limit=lim, fit_only=fit_only))
                return

            if path == "/api/hub/files":
                repo = str((qs.get("repo") or [""])[0]).strip()
                self._send_json(200, model_hub.list_repo_gguf_files(repo))
                return

            if path == "/api/hub/downloads":
                self._send_json(200, {"ok": True, "downloads": model_hub.list_downloads()})
                return

            self._send_json(404, {"error": "not found"})

        def do_POST(self):
            path = urllib.parse.urlparse(self.path).path
            body = self._read_json()

            if path == "/api/task":
                task_txt = str(body.get("task") or "").strip()
                if not task_txt:
                    self._send_json(400, {"error": "task text required"})
                    return
                ok, msg = rt.start_task(task_txt, body)
                self._send_json(200 if ok else 409, {"ok": ok, "message": msg})
                return

            if path == "/api/team":
                goal_txt = str(body.get("goal") or "").strip()
                if not goal_txt:
                    self._send_json(400, {"error": "team goal required"})
                    return
                ok, msg = rt.start_team(goal_txt, body)
                self._send_json(200 if ok else 409, {"ok": ok, "message": msg})
                return

            if path == "/api/question/answer":
                qid = str(body.get("id") or "").strip()
                ans = str(body.get("answer") or "").strip()
                ok = rt.resolve_question(qid, ans)
                self._send_json(200 if ok else 404, {"ok": ok})
                return

            if path == "/api/smart_apply":
                if rt.state.get("untrusted") or body.get("untrusted"):
                    self._send_json(403, {"ok": False, "error": "Restricted Mode: Smart Apply disabled in untrusted workspace."})
                    return
                snippet = str(body.get("snippet") or "")
                hint = str(body.get("hint") or "")
                lang = str(body.get("lang") or "")
                open_rel = str(body.get("path") or "").strip()
                rels = list(agent.iter_files(".", root=rt.root))
                target_rel = open_rel or smart_apply.infer_target_file(hint, lang, open_rel, rels)
                if not target_rel:
                    self._send_json(400, {"ok": False, "error": "Open a file or include filename in snippet header before clicking Smart Apply."})
                    return
                try:
                    full = agent.safe(target_rel, root=rt.root)
                    rel = agent.rel_path(full, root=rt.root)
                except Exception as e:
                    self._send_json(400, {"ok": False, "error": str(e)})
                    return
                if agent.is_protected_source_path(full):
                    self._send_json(403, {"ok": False, "error": "Protected source guard: cannot modify extension/sidecar files."})
                    return
                old_txt = agent.read_raw(rel, root=rt.root) if os.path.isfile(full) else ""
                prov = str(body.get("provider") or rt.state.get("provider") or "auto")
                pm = body.get("pin_model") or rt.state.get("pin_model")
                res_sa = smart_apply.smart_merge_snippet(rel, old_txt, snippet, provider=prov, prefer_model=pm)
                self._send_json(200 if res_sa.get("ok") else 400, {**res_sa, "path": rel, "old_content": old_txt, "is_new": not os.path.isfile(full)})
                return

            if path == "/api/approve":
                aid = str(body.get("id") or "")
                dec = str(body.get("decision") or "no")
                ok = rt.resolve_approval(aid, dec)
                self._send_json(200 if ok else 404, {"ok": ok})
                return

            if path == "/api/tool_result":
                cid = str(body.get("id") or "")
                ok = bool(body.get("ok", True))
                res = body.get("result")
                err = body.get("error")
                found = rt.resolve_tool_result(cid, ok, result=res, error=err)
                self._send_json(200 if found else 404, {"ok": found})
                return

            if path == "/api/stop":
                rt.stop_task()
                self._send_json(200, {"ok": True})
                return

            if path == "/api/undo":
                with rt.lock:
                    if rt.running:
                        self._send_json(409, {"error": "task running — stop first"})
                        return
                msgs = agent.undo_last(rt.state, root=rt.root)
                rt.proj_ctx = agent.load_project_context(rt.root)
                rt.broadcast("info", {"message": " | ".join(msgs)})
                self._send_json(200, {"ok": True, "messages": msgs})
                return

            if path == "/api/compact":
                with rt.lock:
                    if rt.running:
                        self._send_json(409, {"error": "task running — wait before compacting"})
                        return
                before_n = len(rt.history)
                if before_n < 2:
                    self._send_json(200, {"ok": True, "compacted": False, "history_turns": before_n, "message": "Nothing to compact yet (need at least 2 turns)."})
                    return
                rt.history[:] = agent.compact_history(rt.history, hooks=rt.hooks, provider=rt.state.get("provider", "auto"), force=True)
                rt.proj_ctx = agent.load_project_context(rt.root)
                self._send_json(200, {
                    "ok": True,
                    "compacted": len(rt.history) < before_n,
                    "before_turns": before_n,
                    "history_turns": len(rt.history),
                })
                return

            if path == "/api/chat/new":
                with rt.lock:
                    if rt.running:
                        self._send_json(409, {"error": "task running — stop first"})
                        return
                    rt.history.clear()
                    rt.token_usage = {"prompt": 0, "output": 0, "cached": 0, "thoughts": 0, "total": 0}
                self._send_json(200, {"ok": True, "token_usage": dict(rt.token_usage)})
                return

            if path == "/api/history/restore":
                with rt.lock:
                    if rt.running:
                        self._send_json(409, {"error": "cannot restore history while task is running"})
                        return
                    items = body.get("history")
                    if not isinstance(items, list):
                        self._send_json(400, {"error": "history list required"})
                        return
                    clean_hist = [str(x)[:16000] for x in items if isinstance(x, str) and x.strip()][-60:]
                    rt.history[:] = clean_hist
                self._send_json(200, {"ok": True, "history_turns": len(rt.history)})
                return

            if path == "/api/settings":
                with rt.lock:
                    if "auto_writes" in body:
                        rt.state["auto_writes"] = bool(body["auto_writes"])
                    if "tier" in body:
                        rt.state["force_smart"] = (body["tier"] == "smart")
                    if "verify_enabled" in body:
                        rt.state["verify_enabled"] = bool(body["verify_enabled"])
                    if "native_tools" in body:
                        rt.state["native_tools"] = bool(body["native_tools"])
                    if "mode" in body and body["mode"] in ("agent", "plan", "ask"):
                        rt.state["mode"] = body["mode"]
                    if "role" in body:
                        r = str(body["role"] or "coder").strip().lower()
                        rt.state["role"] = r if r in agent.AGENT_ROLES else "coder"
                    if "temperature" in body:
                        rt.state["temperature"] = max(0.0, min(1.5, float(body["temperature"])))
                    if "max_out" in body:
                        rt.state["max_out"] = max(256, min(65536, int(body["max_out"])))
                    if "provider" in body:
                        pv = str(body["provider"] or "auto").strip().lower()
                        rt.state["provider"] = pv if (pv == "auto" or pv in providers.PROVIDER_SPECS) else "auto"
                    if "pin_model" in body:
                        pm = str(body["pin_model"] or "").strip()
                        rt.state["pin_model"] = None if pm in ("", "auto", "fast", "smart") else pm
                self._send_json(200, rt.health_payload())
                return

            if path == "/api/bg/stop":
                ok, msg = agent.stop_bg_process(body.get("id"))
                rt.broadcast("bg_update", {"jobs": agent.list_bg_processes()})
                self._send_json(200 if ok else 404, {"ok": ok, "message": msg})
                return

            if path == "/api/terminal":
                cmd = str(body.get("command") or "").strip()
                if not cmd:
                    self._send_json(400, {"error": "command required"})
                    return
                if agent.is_risky_command(cmd) and not body.get("force"):
                    self._send_json(400, {"error": "HIGH RISK command — confirm with force=true", "risky": True})
                    return
                if cmd == "cd" or cmd.startswith("cd "):
                    target_dir = cmd[2:].strip().strip('"').strip("'") or "."
                    cand = os.path.realpath(rt.root if target_dir in ("~", "/") else os.path.join(rt.term_cwd, target_dir))
                    base = os.path.realpath(rt.root)
                    if (cand == base or cand.startswith(base + os.sep)) and os.path.isdir(cand):
                        rt.term_cwd = cand
                        rel_c = os.path.relpath(rt.term_cwd, base).replace("\\", "/")
                        self._send_json(200, {"exit_code": 0, "output": f"cwd -> {rel_c}", "cwd": rel_c})
                    else:
                        self._send_json(400, {"error": "invalid or outside-workspace directory"})
                    return
                try:
                    r = subprocess.run(cmd, shell=True, cwd=rt.term_cwd, capture_output=True, text=True, errors="replace", timeout=45)
                    rel_c = os.path.relpath(rt.term_cwd, os.path.realpath(rt.root)).replace("\\", "/")
                    self._send_json(200, {"exit_code": r.returncode, "output": agent._clip_text(r.stdout + r.stderr, 16000), "cwd": rel_c})
                except subprocess.TimeoutExpired:
                    self._send_json(408, {"error": "command timed out (45s)"})
                return

            if path == "/api/mcp/save":
                name = str(body.get("name") or "").strip()
                cmd = str(body.get("command") or "").strip()
                args = body.get("args") or []
                if isinstance(args, str):
                    args = [a for a in args.split() if a]
                if not name or not cmd:
                    self._send_json(400, {"error": "name and command required"})
                    return
                agent.McpManager(rt.root).save_server(name, cmd, args=args, env=body.get("env") or {})
                self._send_json(200, {"ok": True, "output": agent.McpManager(rt.root).list_all(probe_timeout=2)})
                return

            if path == "/api/improve/analyze":
                hist = body.get("history") if isinstance(body.get("history"), list) else []
                res_imp = improver.generate_suggestions(agent.LOG_DIR, workspace_root=rt.root, history_entries=hist)
                self._send_json(200, {"ok": True, **res_imp})
                return

            if path == "/api/screenshot":
                url = str(body.get("url") or "").strip()
                out_rel = str(body.get("path") or "ui_shot.png").strip()
                if not url:
                    self._send_json(400, {"error": "url required"})
                    return
                msg = agent.capture_screenshot(url, out_rel, root=rt.root)
                self._send_json(200 if not msg.startswith("ERROR:") else 400, {"ok": not msg.startswith("ERROR:"), "message": msg})
                return

            if path == "/api/file/save":
                rel = str(body.get("path") or "").strip()
                content = body.get("content")
                if not rel or content is None:
                    self._send_json(400, {"error": "path and content required"})
                    return
                sess = {"root": rt.root, "stamp": time.strftime("%Y%m%d-%H%M%S"),
                        "orig": {}, "created": set(), "edited": set(), "auto_writes": True}
                class _AutoHooks(agent.AgentHooks):
                    def confirm(self, *a, **kw):
                        return True
                res = agent.save_file(rel, str(content), session=sess, hooks=_AutoHooks(), root=rt.root)
                ok_save = not res.startswith("ERROR:")
                self._send_json(200 if ok_save else 400, {"ok": ok_save, "message": res})
                return

            if path == "/api/file/create":
                rel = str(body.get("path") or "").strip()
                if not rel:
                    self._send_json(400, {"error": "path required"})
                    return
                try:
                    full = agent.safe(rel, root=rt.root)
                    if agent.is_protected_source_path(full):
                        self._send_json(403, {"error": "Protected source guard: extension/sidecar files are read-only."})
                        return
                    if os.path.exists(full):
                        self._send_json(409, {"error": "file already exists"})
                        return
                    os.makedirs(os.path.dirname(full), exist_ok=True)
                    with open(full, "w", encoding="utf-8") as f:
                        f.write(str(body.get("content") or ""))
                    self._send_json(200, {"ok": True, "path": agent.rel_path(full, root=rt.root)})
                except Exception as e:
                    self._send_json(400, {"error": str(e)})
                return

            if path == "/api/file/delete":
                rel = str(body.get("path") or "").strip()
                try:
                    full = agent.safe(rel, root=rt.root)
                    if agent.is_protected_source_path(full):
                        self._send_json(403, {"error": "Protected source guard: extension/sidecar files are read-only."})
                        return
                    if not os.path.isfile(full):
                        self._send_json(404, {"error": "file not found"})
                        return
                    os.remove(full)
                    self._send_json(200, {"ok": True, "path": rel})
                except Exception as e:
                    self._send_json(400, {"error": str(e)})
                return

            if path == "/api/inline_edit":
                rel = str(body.get("path") or "").strip()
                inst = str(body.get("instruction") or "").strip()
                if not rel or not inst:
                    self._send_json(400, {"error": "path and instruction required"})
                    return
                st_inline = dict(rt.state)
                if body.get("provider"):
                    pv = str(body["provider"]).strip().lower()
                    st_inline["provider"] = pv if (pv == "auto" or pv in providers.PROVIDER_SPECS) else "auto"
                if body.get("pin_model"):
                    pm = str(body["pin_model"]).strip()
                    st_inline["pin_model"] = None if pm in ("", "auto", "fast", "smart") else pm
                res = agent.inline_edit(
                    rel, inst,
                    selected_text=str(body.get("selected_text") or ""),
                    start_line=body.get("start_line"),
                    end_line=body.get("end_line"),
                    cursor_line=body.get("cursor_line"),
                    file_content=body.get("file_content"),
                    apply_change=bool(body.get("apply")),
                    root=rt.root, state=st_inline, hooks=rt.hooks,
                )
                self._send_json(200 if res.get("ok") else 400, res)
                return

            if path == "/api/workspace":
                ok, msg = rt.switch_workspace(body.get("root"))
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "health": rt.health_payload() if ok else None})
                return

            if path == "/api/providers/key":
                var_name = str(body.get("env_var") or "").strip()
                val = str(body.get("value") or "").strip()
                ok, msg = providers.save_env_key(var_name, val)
                self._send_json(200 if ok else 400, {"ok": ok, "message": msg, "providers": providers.list_providers_status()})
                return

            if path == "/api/runtime_env":
                env_map = body.get("env") or {}
                unset_list = body.get("unset") or []
                if isinstance(unset_list, list):
                    for k in unset_list:
                        ks = str(k or "").strip()
                        if ks:
                            os.environ.pop(ks, None)
                if isinstance(env_map, dict):
                    for k, v in env_map.items():
                        ks = str(k or "").strip()
                        vs = str(v or "").strip()
                        if not ks:
                            continue
                        if vs:
                            os.environ[ks] = vs
                        else:
                            os.environ.pop(ks, None)
                g.reload_env_keys()
                g.setup()
                providers.refresh_providers(check_local=True)
                rt.broadcast("providers_updated", {"providers": providers.list_providers_status()})
                self._send_json(200, rt.health_payload())
                return

            if path == "/api/providers/sync":
                pid = body.get("provider") or None
                synced = providers.sync_provider_models(pid=pid)
                self._send_json(200, {"ok": True, "synced": synced, "providers": providers.list_providers_status()})
                return

            if path == "/api/providers/test":
                pid = str(body.get("provider") or "auto").strip().lower()
                model = body.get("model") or None
                res = providers.test_provider(pid, model=model)
                self._send_json(200 if res.get("ok") else 400, res)
                return

            if path == "/api/checkpoints/restore":
                sha = re.sub(r"[^a-fA-F0-9]", "", str(body.get("sha") or ""))
                if len(sha) < 4 or not os.path.isdir(os.path.join(rt.root, ".git")):
                    self._send_json(400, {"error": "valid git checkpoint sha required"})
                    return
                r = subprocess.run(["git", "restore", f"--source={sha}", "."], cwd=rt.root, capture_output=True, text=True, timeout=15)
                if r.returncode != 0:
                    self._send_json(400, {"error": (r.stderr or r.stdout or "restore failed")[:300]})
                    return
                rt.broadcast("info", {"message": f"↩ Restored workspace to checkpoint {sha}"})
                self._send_json(200, {"ok": True, "sha": sha})
                return

            if path == "/api/check":
                with g._LOCK:
                    g.STATE["ready"] = False
                g.setup()
                providers.refresh_providers(check_local=True)
                self._send_json(200, rt.health_payload())
                return

            if path == "/api/hub/download":
                ok, res = model_hub.start_download(body or {}, hooks=rt.hooks)
                self._send_json(200, {"ok": bool(ok), **res})
                return

            if path == "/api/hub/cancel":
                ok, msg = model_hub.cancel_download(body.get("id"))
                self._send_json(200, {"ok": ok, "message": msg})
                return

            if path == "/api/hub/load":
                ok, msg = model_hub.load_or_unload_model(body.get("backend"), body.get("id"), load=True)
                self._send_json(200, {"ok": ok, "message": msg})
                return

            if path == "/api/hub/unload":
                ok, msg = model_hub.load_or_unload_model(body.get("backend"), body.get("id"), load=False)
                self._send_json(200, {"ok": ok, "message": msg})
                return

            if path == "/api/complete":
                with rt.lock:
                    if rt.running:
                        self._send_json(200, {"ok": False, "completion": ""})
                        return
                prefix = str(body.get("prefix") or "")[-1200:]
                suffix = str(body.get("suffix") or "")[:400]
                lang = str(body.get("languageId") or "")
                fpath = str(body.get("path") or "")
                if not prefix.strip():
                    self._send_json(200, {"ok": True, "completion": ""})
                    return
                comp_sys = (
                    "You are an inline code autocomplete engine (Fill-In-The-Middle). "
                    "Output ONLY the raw continuation code to insert directly at <CURSOR>. "
                    "No markdown fences, no commentary, no repeating text already in prefix."
                )
                comp_prompt = f"FILE: {fpath} ({lang})\n<PREFIX>\n{prefix}<CURSOR>{suffix}\n</SUFFIX>"
                pv = str(body.get("provider") or rt.state.get("provider") or "auto").strip().lower()
                pm = str(body.get("pin_model") or "").strip()
                pm_eff = None if pm in ("", "auto", "fast", "smart") else pm
                txt = providers.call_llm(
                    comp_prompt, comp_sys,
                    provider=pv, tier="fast", prefer_model=pm_eff,
                    response_mime=None, temperature=0.1, max_out=96,
                )
                clean = str(txt or "")
                m_f = re.match(r"^```[A-Za-z0-9_-]*\n([\s\S]*?)\n?```$", clean.strip())
                if m_f:
                    clean = m_f.group(1)
                self._send_json(200, {"ok": bool(clean.strip()), "completion": clean})
                return

            if path == "/api/hub/delete":
                ok, msg = model_hub.delete_installed_model(body.get("backend"), body.get("id"))
                self._send_json(200, {"ok": ok, "message": msg})
                return

            self._send_json(404, {"error": "not found"})

    return ApiHandler


class QuietHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            try:
                self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            except Exception:
                pass
        super().server_bind()

    def handle_error(self, request, client_address):
        err = sys.exc_info()[1]
        if isinstance(err, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


def serve(root="workspace", port=8765, open_browser=False):
    rt = WebRuntime(root)
    server = None
    chosen_port = port
    for candidate in range(port, port + 10):
        try:
            server = QuietHTTPServer(("127.0.0.1", candidate), make_handler(rt))
            chosen_port = candidate
            break
        except OSError:
            continue
    if server is None:
        raise RuntimeError(f"Ports {port}-{port + 9} par server bind nahi ho paaya")

    url = f"http://127.0.0.1:{chosen_port}/"
    print(f"🌐 HelloGemini Pro Web Studio running at: {url}", flush=True)
    print(f"📂 Workspace: {rt.root}", flush=True)
    print(f"🔑 API Pool : {len(g.usable_keys())}/{len(g.STATE['keys'])} keys active | Top model: {g.STATE['models'][0] if g.STATE['models'] else 'auto'}", flush=True)
    print("Band karne ke liye Ctrl+C dabayein.", flush=True)
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n👋 Web Studio band ho raha hai...")
    finally:
        agent.stop_all_bg()
        server.server_close()


if __name__ == "__main__":
    opts = agent.parse_cli(sys.argv[1:])
    serve(opts["root"], port=opts["port"], open_browser=opts["open"])
