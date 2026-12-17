#!/usr/bin/env python3
"""agent.py - Pro coding agent (Level 5-8): CLI + Web API backend.
Usage:
    python agent.py workspace                    # interactive terminal agent
    python agent.py workspace --web              # localhost Web API + Browser UI
    python agent.py workspace --auto -q "task"   # one-shot automated run
"""
import ast, atexit, base64, collections, concurrent.futures, difflib, fnmatch, json, mimetypes, os, platform, re, shutil, sqlite3, subprocess, sys, tempfile, threading, time
import agents_registry
import browser_agent
import composer_shadow
import gemini as g
import github_scout
import improver
import index_v2
import next_edit
import orchestrator
import providers
import resource_guard
import rules_hooks_router
import smart_apply
import web_search
import worktree_manager

g.HEDGE_AFTER, g.MAX_PARALLEL = 8, 2           # normal fast reply = 1 req; >8s stall -> parallel diverse race
g.TIMEOUT = 25                                  # avoid 30-90s stalls on busy endpoints
MAX_STEPS = 25
MAX_BATCH = 6
READ_MAX_LINES = 250
SELF_DIR = os.path.dirname(os.path.abspath(__file__))
EXTENSION_ROOT = improver.resolve_extension_root(SELF_DIR)
STATE_DIR = os.environ.get("FONDPEACE_STATE_DIR") or os.environ.get("HELLOGEMINI_STATE_DIR") or SELF_DIR
BACKUP_ROOT = os.path.join(STATE_DIR, ".ai_backup")
LOG_DIR = os.path.join(STATE_DIR, ".agent_logs")


def is_protected_source_path(full_path):
    """Return True if full_path targets FondPeace extension or sidecar source code."""
    return improver.is_protected_source_path(full_path, SELF_DIR, EXTENSION_ROOT)

READ_ONLY_ACTIONS = {
    "plan", "list", "find_files", "search", "outline", "read", "diagnostics", "symbols", "sys_info",
    "list_bg", "logs_bg", "mcp_list", "inspect_image", "inspect_logs",
    "web_search", "fetch_url", "scrape", "github_scout", "codebase_search", "task_steps", "ask_user", "delegate",
}
GIT_READ_ONLY_SUBCMDS = {"status", "diff", "log", "show", "branch"}


def _is_read_only_action(act):
    if not isinstance(act, dict):
        return False
    kind = act.get("action")
    if kind == "git":
        op = str(act.get("op") or act.get("sub") or "").strip().lower()
        if not op:
            toks = str(act.get("args") or "status").strip().split()
            op = toks[0].lower() if toks else "status"
        return op in GIT_READ_ONLY_SUBCMDS
    if kind == "browser":
        return str(act.get("op") or act.get("sub") or "goto").strip().lower() in ("goto", "text", "console", "close")
    if kind == "spawn_agents":
        items = act.get("agents") or []
        return isinstance(items, list) and not any(
            isinstance(x, dict) and str(x.get("workspace_mode") or "").lower() == "worktree"
            for x in items
        )
    return kind in READ_ONLY_ACTIONS


def _action_sig(act):
    if not isinstance(act, dict):
        return ("?", "", None, None)
    kind = act.get("action")
    if kind == "git":
        target = f"{act.get('op') or act.get('sub') or ''}|{act.get('args') or ''}|{act.get('paths') or ''}|{act.get('message') or ''}"
    else:
        target = str(act.get("path") or act.get("text") or act.get("query") or "")
    return (kind, target, act.get("start"), act.get("end"))
MENTION_FILE_MAX_CHARS = 8000
MENTION_TOTAL_MAX_CHARS = 24000
ACTIVE_CONTEXT_MAX_CHARS = 10000

AGENT_ROLES = agents_registry.load_agent_roles_dict()


def get_agent_roles(sync=False):
    global AGENT_ROLES
    if sync:
        agents_registry.sync_desktop_agents()
    AGENT_ROLES = agents_registry.load_agent_roles_dict()
    return AGENT_ROLES


def list_agent_roles():
    get_agent_roles(sync=False)
    specs = agents_registry.list_all_specs(sync=False)
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "category": r.get("category", "General"),
            "access": r.get("access", "Read-Only" if r.get("read_only") else "Write + Tools"),
            "read_only": bool(r.get("read_only")),
            "cross_folder": bool(r.get("cross_folder")),
            "starter": r.get("starter", ""),
            "summary": r.get("summary", ""),
            "file": r.get("file", ""),
        }
        for r in specs
    ]
BLOCKED_RISKY_PATTERNS = (
    r"\brm\s+-[^\n]*r[^\n]*f|\brm\s+-[^\n]*f[^\n]*r",
    r"\bdel\s+[^\n]*(?:/[sqf]|-[sqf])",
    r"\b(?:rmdir|rd)\s+[^\n]*/s\b",
    r"\bRemove-Item\b[^\n]*-(?:Recurse|Force)",
    r"\bformat(?:\.com)?\s+[a-z]:",
    r"\bmkfs(?:\.[a-z0-9]+)?\b",
    r"\bdd\s+if=",
    r"\bdiskpart\b",
    r"\bshutdown\b",
    r"\breboot\b",
    r"\bbcdedit\b",
    r"\breg\s+delete\s+HK(?:LM|CR|CU)\\",
    r"\b(?:curl|wget|irm|iwr)\b[^|\n]*\|\s*(?:sh|bash|python|powershell|pwsh|cmd|iex)",
    r":\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;",
)
RISKY_PATTERNS = BLOCKED_RISKY_PATTERNS + (
    r"\bgit\s+(?:reset\s+--hard|clean\s+-[fd]|push\s+--force|push\s+-f|branch\s+-D)\b",
    r"(?:^|[;&|]\s*)(?:rm|del|erase|rmdir|rd|Remove-Item|Move-Item|taskkill|Stop-Process|reg\s+delete|chmod|chown)\b",
)

BG_LOCK = threading.Lock()
BG_PROCS = {}
BG_COUNTER = 0


def parse_cli(argv):
    opts = {
        "root": "workspace", "auto": False, "smart": False, "verify": True,
        "steps": MAX_STEPS, "task": None, "web": False, "port": 8765, "open": False,
        "provider": "auto", "native_tools": False, "role": "coder",
    }
    pos, i = [], 0
    while i < len(argv):
        a = argv[i]
        if a == "--auto":
            opts["auto"] = True
        elif a == "--smart":
            opts["smart"] = True
        elif a == "--no-verify":
            opts["verify"] = False
        elif a == "--web":
            opts["web"] = True
        elif a == "--open":
            opts["open"] = True
        elif a == "--native-tools":
            opts["native_tools"] = True
        elif a == "--role" and i + 1 < len(argv):
            opts["role"] = argv[i + 1].strip().lower(); i += 1
        elif a == "--provider" and i + 1 < len(argv):
            opts["provider"] = argv[i + 1].strip().lower(); i += 1
        elif a == "--port" and i + 1 < len(argv):
            opts["port"] = int(argv[i + 1]); i += 1
        elif a == "--steps" and i + 1 < len(argv):
            opts["steps"] = max(3, int(argv[i + 1])); i += 1
        elif a in ("-q", "--task") and i + 1 < len(argv):
            opts["task"] = argv[i + 1]; i += 1
        elif not a.startswith("-"):
            pos.append(a)
        i += 1
    if pos:
        opts["root"] = pos[0]
    if len(pos) > 1 and not opts["task"]:
        opts["task"] = " ".join(pos[1:])
    return opts


OPTS = parse_cli(sys.argv[1:])
ROOT = os.path.abspath(OPTS["root"])

SYSTEM = f"""You are a friendly and capable senior autonomous coding agent and assistant working inside one project folder on {sys.platform}.
You can handle both coding/technical tasks AND general conversation, greetings, appreciation, and questions in the user's language.

Reply with ONE JSON object per turn. You may return:
1. For casual chat, greetings, appreciation, or direct answers: {{"action":"done","message":"your friendly conversational reply in user's language"}}
2. For planning/coding actions, either single action or batch:
  {{"action":"...", ...}}
  {{"actions":[{{"action":"outline","path":"app.py"}},{{"action":"read","path":"app.py","start":1,"end":120}}]}}

Available actions:
- {{"action":"plan","goal":"...","steps":["1...","2..."],"files":["..."]}}
- {{"action":"list","dir":".","folder":""}}  (optional 'folder' accesses local directories)
- {{"action":"find_files","pattern":"*.py","folder":"","max_results":150}}  (fast file discovery across local workspace or folders)
- {{"action":"search","text":"...","regex":false,"path":".","folder":""}}
- {{"action":"outline","path":"...","folder":""}}
- {{"action":"symbols","query":"..."}}
- {{"action":"sys_info"}}  (OS, Python/Node runtimes, RAM, Desktop FondPeace folder & allowed folders)
- {{"action":"diagnostics","path":""}}  (workspace or single-file compiler/LSP errors & warnings)
- {{"action":"read","path":"...","start":1,"end":{READ_MAX_LINES},"folder":""}}
- {{"action":"edit","path":"...","edits":[{{"find":"exact text","replace":"new text"}}]}}  (also supports line-based {{"line":1,"insert":"..."}} or {{"start_line":1,"end_line":2,"replace":"..."}})
- {{"action":"write","path":"...","content":"full file"}}
- {{"action":"delete","path":"..."}}
- {{"action":"git","args":"status --short"}}  (read-only: status/diff/log/show/branch; write via approval card: stage/add/commit; push blocked)
- {{"action":"inspect_logs","limit":5}}  (audit recent agent session logs, errors & retries)
- {{"action":"run","command":"..."}}
- {{"action":"start_bg","command":"..."}}  (long-running servers/watchers)
- {{"action":"logs_bg","id":"bg-1","tail":60}}
- {{"action":"stop_bg","id":"bg-1"}}
- {{"action":"list_bg"}}
- {{"action":"codebase_search","query":"relevant keywords or symbol","folder":""}}  (BM25 + SQLite symbol ranked search)
- {{"action":"web_search","query":"...","domain":""}}  (live web docs/issues search)
- {{"action":"fetch_url","url":"https://..."}}  (read public webpage/docs cleanly)
- {{"action":"scrape","url":"https://...","max_pages":1,"link_filter":"","same_domain":true}}  (structured web scraper: extracts tables, links, headings, JSON-LD, meta, text)
- {{"action":"github_scout","op":"scan_query|scan_repo|list_discoveries|mark_reviewed","query":"","repo":""}}  (non-duplicate GitHub repo, AGENTS.md, config/.env.example schema scout)
- {{"action":"browser","op":"goto|click|fill|text|eval|console|screenshot|close","url":"...","selector":"...","value":"...","path":"shot.png"}}
- {{"action":"spawn_agents","agents":[{{"role":"architect|researcher|cross_folder|scraper|reviewer|security|tester","goal":"...","folder":""}}]}}  (parallel multi-agent team fan-out)
- {{"action":"task_steps","steps":[{{"title":"...","status":"pending|in_progress|done|failed"}}]}}  (update live progress checklist)
- {{"action":"ask_user","question":"...","options":["Option A","Option B"],"allow_custom":true}}  (ask clarification card)
- {{"action":"delegate","role":"researcher|cross_folder|scraper|reviewer","goal":"focused question","folder":""}}
- {{"action":"worktree","goal":"isolated coding/test experiment in git worktree","apply":false}}
- {{"action":"screenshot","url":"http://127.0.0.1:8765/","path":"shot.png"}}
- {{"action":"inspect_image","path":"shot.png","question":"check UI layout/errors"}}
- {{"action":"mcp_list"}}
- {{"action":"mcp_call","server":"...","tool":"...","args":{{}}}}
- {{"action":"done","message":"clear, structured Rich Markdown answer with real citations","verified":["checks run"]}}

Rules:
- If the user says hello, thanks, or chats casually, always reply using {{"action":"done","message":"..."}} with a warm, helpful response.
- NEVER invent, mock, or fabricate dummy data, placeholder files, fake test outputs, or unverified paths — report ONLY observed facts from real tool runs.
- Format final responses cleanly with Rich Markdown: clear ## headings, concise bullet points, **bold key points**, Markdown tables when comparing items, callouts (> [!IMPORTANT], > [!TIP], > [!WARNING]), and backticked file citations like `src/app.py:42`.
- Batch read-only calls ("outline", "read", "search", "git") via "actions" to explore fast with fewer turns.
- Local access: under 'local-read-auto' (default), read/find/list/search can seamlessly inspect non-secret folders on disk via `"folder":"C:/path/..."` or explicit paths. Hard deletes and risky commands ALWAYS require manual approval.
- Read before editing. "read" shows "  12 | code" line numbers for reference ONLY — NEVER put "12 | " prefixes in "find".
- Prefer multi-hunk "edit" over rewriting whole files with "write".
- Verify changes with "run" (or "start_bg" + test + "stop_bg" for servers) before replying "done".
- Never read secrets (.env, keys) and never repeat identical failed steps."""

SUBAGENT_SYSTEM = f"""You are a focused specialist subagent working on {sys.platform}.
Gather exact grounded facts (real file paths, line numbers, symbols, scraped records — ZERO fabricated or dummy content).
Reply ONLY with ONE JSON object per turn, choosing from:
{{"action":"list","dir":".","folder":""}}
{{"action":"find_files","pattern":"*","folder":""}}
{{"action":"search","text":"...","regex":false,"path":".","folder":""}}
{{"action":"outline","path":"...","folder":""}}
{{"action":"read","path":"...","start":1,"end":{READ_MAX_LINES},"folder":""}}
{{"action":"scrape","url":"https://...","max_pages":1}}
{{"action":"github_scout","op":"scan_query|scan_repo|list_discoveries","query":"","repo":""}}
{{"action":"web_search","query":"..."}}
{{"action":"fetch_url","url":"https://..."}}
{{"action":"git","args":"status --short"}}
{{"actions":[...]}}  (batch up to 4 read-only inspections)
{{"action":"done","message":"concise Rich Markdown findings with exact file:line citations"}}"""

AGENT_TOOLS = [
    {"name": "plan", "description": "Create a step-by-step plan", "parameters": {"type": "object", "properties": {"goal": {"type": "string"}, "steps": {"type": "array", "items": {"type": "string"}}, "files": {"type": "array", "items": {"type": "string"}}}, "required": ["goal", "steps"]}},
    {"name": "list", "description": "List files in workspace or local folder", "parameters": {"type": "object", "properties": {"dir": {"type": "string"}, "folder": {"type": "string"}}}},
    {"name": "find_files", "description": "Find files by glob pattern across local folders", "parameters": {"type": "object", "properties": {"pattern": {"type": "string"}, "folder": {"type": "string"}, "max_results": {"type": "integer"}}}},
    {"name": "sys_info", "description": "Inspect local OS, runtimes, RAM, FondPeace agents dir and allowed folders", "parameters": {"type": "object", "properties": {}}},
    {"name": "github_scout", "description": "Non-duplicate GitHub repo, AGENTS.md, config & .env.example schema scout", "parameters": {"type": "object", "properties": {"op": {"type": "string"}, "query": {"type": "string"}, "repo": {"type": "string"}, "limit": {"type": "integer"}, "force": {"type": "boolean"}}}},
    {"name": "search", "description": "Search text or regex", "parameters": {"type": "object", "properties": {"text": {"type": "string"}, "regex": {"type": "boolean"}, "path": {"type": "string"}}, "required": ["text"]}},
    {"name": "outline", "description": "List symbols in a file", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "symbols", "description": "Search workspace symbols via LSP", "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
    {"name": "diagnostics", "description": "Get IDE compiler/linter errors and warnings", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}}},
    {"name": "read", "description": "Read line range from a file", "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "start": {"type": "integer"}, "end": {"type": "integer"}}, "required": ["path"]}},
    {"name": "edit", "description": "Apply exact find/replace hunks", "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "edits": {"type": "array", "items": {"type": "object"}}}, "required": ["path", "edits"]}},
    {"name": "write", "description": "Write full file", "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}}, "required": ["path", "content"]}},
    {"name": "delete", "description": "Delete a file", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "git", "description": "Git status/diff/log (auto) or stage/commit (manual approval card; push disabled)", "parameters": {"type": "object", "properties": {"args": {"type": "string"}, "op": {"type": "string"}, "message": {"type": "string"}}}},
    {"name": "inspect_logs", "description": "Inspect recent agent session audit logs, errors and retry telemetry", "parameters": {"type": "object", "properties": {"limit": {"type": "integer"}}}},
    {"name": "run", "description": "Run a shell command", "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}},
    {"name": "start_bg", "description": "Start background server/process", "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}},
    {"name": "logs_bg", "description": "Read background job logs", "parameters": {"type": "object", "properties": {"id": {"type": "string"}, "tail": {"type": "integer"}}, "required": ["id"]}},
    {"name": "stop_bg", "description": "Stop background job", "parameters": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}},
    {"name": "list_bg", "description": "List background jobs", "parameters": {"type": "object", "properties": {}}},
    {"name": "codebase_search", "description": "Ranked BM25 + symbol codebase search", "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}},
    {"name": "web_search", "description": "Search public web docs and solutions", "parameters": {"type": "object", "properties": {"query": {"type": "string"}, "domain": {"type": "string"}}, "required": ["query"]}},
    {"name": "fetch_url", "description": "Fetch readable text from a public URL", "parameters": {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}},
    {"name": "scrape", "description": "Scrape structured data (headings, tables, links, meta, JSON-LD, text) from one or more public URLs", "parameters": {"type": "object", "properties": {"url": {"type": "string"}, "max_pages": {"type": "integer"}, "link_filter": {"type": "string"}, "same_domain": {"type": "boolean"}}, "required": ["url"]}},
    {"name": "browser", "description": "Interactive headless Chrome/Edge DevTools QA session (goto, click, fill, text, eval, console, screenshot, close)", "parameters": {"type": "object", "properties": {"op": {"type": "string"}, "url": {"type": "string"}, "selector": {"type": "string"}, "value": {"type": "string"}, "script": {"type": "string"}, "path": {"type": "string"}}, "required": ["op"]}},
    {"name": "spawn_agents", "description": "Run up to 4 specialist subagents in parallel", "parameters": {"type": "object", "properties": {"agents": {"type": "array", "items": {"type": "object"}}}, "required": ["agents"]}},
    {"name": "task_steps", "description": "Update visible checklist steps in chat UI", "parameters": {"type": "object", "properties": {"steps": {"type": "array", "items": {"type": "object"}}}, "required": ["steps"]}},
    {"name": "ask_user", "description": "Pause and ask user a multiple-choice clarification card", "parameters": {"type": "object", "properties": {"question": {"type": "string"}, "options": {"type": "array", "items": {"type": "string"}}, "allow_custom": {"type": "boolean"}}, "required": ["question", "options"]}},
    {"name": "delegate", "description": "Delegate read-only research to subagent", "parameters": {"type": "object", "properties": {"role": {"type": "string"}, "goal": {"type": "string"}}, "required": ["goal"]}},
    {"name": "worktree", "description": "Run coder subagent in an isolated git worktree", "parameters": {"type": "object", "properties": {"goal": {"type": "string"}, "apply": {"type": "boolean"}}, "required": ["goal"]}},
    {"name": "screenshot", "description": "Capture webpage screenshot via headless browser", "parameters": {"type": "object", "properties": {"url": {"type": "string"}, "path": {"type": "string"}}, "required": ["url"]}},
    {"name": "inspect_image", "description": "Inspect a screenshot or image with multimodal vision", "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "question": {"type": "string"}}, "required": ["path"]}},
    {"name": "mcp_list", "description": "List MCP servers and tools", "parameters": {"type": "object", "properties": {}}},
    {"name": "mcp_call", "description": "Call an MCP tool", "parameters": {"type": "object", "properties": {"server": {"type": "string"}, "tool": {"type": "string"}}, "required": ["server", "tool"]}},
    {"name": "done", "description": "Finish task and report answer", "parameters": {"type": "object", "properties": {"message": {"type": "string"}, "verified": {"type": "array", "items": {"type": "string"}}}, "required": ["message"]}},
]


# ---------- Hooks (shared engine for CLI & Web UI) ----------
class AgentHooks:
    has_vscode_tools = False

    def emit(self, event, data=None):
        pass

    def confirm(self, kind, title, details="", allow_all=True, force_manual=False, session=None):
        return False

    def vscode_tool_call(self, kind, args=None):
        return None

    def is_cancelled(self):
        return False


class _ReadOnlyProxyHooks(AgentHooks):
    def __init__(self, parent_hooks):
        self._parent = parent_hooks
        self.has_vscode_tools = bool(getattr(parent_hooks, "has_vscode_tools", False))

    def emit(self, event, data=None):
        if self._parent and event in ("subagent", "usage"):
            self._parent.emit(event, data)

    def confirm(self, kind, title, details="", allow_all=True, force_manual=False, session=None):
        return False

    def vscode_tool_call(self, kind, args=None):
        if not self._parent or kind not in {"list", "search", "outline", "read", "read_raw", "diagnostics", "symbols", "inspect_logs"}:
            return None
        return self._parent.vscode_tool_call(kind, args)

    def is_cancelled(self):
        return bool(self._parent and self._parent.is_cancelled())


class CliHooks(AgentHooks):
    def emit(self, event, data=None):
        d = data or {}
        if event == "plan":
            print(f"   📋 Plan: {d.get('goal', '')}")
            for i, s in enumerate(d.get("steps") or [], 1):
                print(f"      {i}. {s}")
        elif event == "diff":
            for line in (d.get("lines") or [])[:160]:
                color = "\033[32m" if line.startswith("+") else "\033[31m" if line.startswith("-") else "\033[36m" if line.startswith("@@") else ""
                print(f"{color}{line}\033[0m" if color else line)
            if d.get("truncated"):
                print(f"... ({d['truncated']} more diff lines)")
        elif event == "risk":
            print("\033[31m⚠ HIGH RISK COMMAND detected! Manual confirmation zaroori hai.\033[0m")
        elif event == "usage":
            th = f" think={d['thoughts']}" if d.get("thoughts") else ""
            pv = f"{d.get('provider')}/" if d.get("provider") else ""
            print(f"   📈 [{pv}{d.get('model')}] {d.get('secs')}s | tokens in={d.get('prompt')} out={d.get('output')}{th}")
        elif event == "escalate":
            print(f"   🧠 {d.get('message', 'Auto-escalating to smart model tier')}")
        elif event == "compact":
            print(f"   🗜 {d.get('message', 'Context compacted')}")
        elif event == "subagent":
            print(f"   🤖 [subagent:{d.get('role')}] {d.get('message', '')}")
        elif event == "verifier":
            tag = "✅" if d.get("pass") else "🔧"
            print(f"   {tag} [verifier] {d.get('feedback', '')}")
        elif event == "step":
            print(f"\n[step {d['step']}/{d['max_steps']}] {d['action']} {d.get('target', '')}")
        elif event == "run_output":
            out = d.get("output") or ""
            if out:
                print(_clip_text(out, 4000))
        elif event == "info":
            print(d.get("message", ""))

    def confirm(self, kind, title, details="", allow_all=True, force_manual=False, session=None):
        if not force_manual and session and session.get("auto_writes") and allow_all:
            return True
        suffix = " [y/N/a=sab writes approve] " if (allow_all and not force_manual) else " [y/N] "
        try:
            ans = input(f"{title}{suffix}").strip().lower()
        except EOFError:
            return False
        if allow_all and not force_manual and ans == "a":
            if session is not None:
                session["auto_writes"] = True
            return True
        return ans == "y"


# ---------- External Folder Authorization & Safe Path Utilities ----------
ALLOWED_FOLDERS_FILE = os.path.join(
    os.path.join(os.path.expanduser("~"), ".fondpeace") if os.path.isdir(os.path.expanduser("~")) else STATE_DIR,
    "allowed_folders.json",
)
_BLOCKED_ABS_PREFIXES = (
    r"c:\windows",
    r"c:\program files",
    r"c:\program files (x86)",
    r"c:\programdata\microsoft",
)
_BLOCKED_SEGMENTS = {".ssh", ".aws", ".gnupg", ".kube", "user data", "login data", "cookies"}
LOCAL_ACCESS_FILE = os.path.join(
    os.path.join(os.path.expanduser("~"), ".fondpeace") if os.path.isdir(os.path.expanduser("~")) else STATE_DIR,
    "local_access.json",
)


def load_local_access_mode():
    if os.path.isfile(LOCAL_ACCESS_FILE):
        try:
            raw = json.load(open(LOCAL_ACCESS_FILE, encoding="utf-8"))
            mode = str((raw or {}).get("mode") or "local-read-auto").strip().lower()
            if mode in ("local-read-auto", "workspace", "trusted-all"):
                return mode
        except Exception:
            pass
    return "local-read-auto"


def save_local_access_mode(mode):
    m = str(mode or "local-read-auto").strip().lower()
    if m not in ("local-read-auto", "workspace", "trusted-all"):
        m = "local-read-auto"
    os.makedirs(os.path.dirname(LOCAL_ACCESS_FILE), exist_ok=True)
    with open(LOCAL_ACCESS_FILE, "w", encoding="utf-8") as f:
        json.dump({"mode": m}, f, indent=2)
        f.write("\n")
    return m


def _is_blocked_external_target(full_path):
    fp = os.path.realpath(full_path)
    low = fp.lower().replace("/", "\\")
    for pfx in _BLOCKED_ABS_PREFIXES:
        if low == pfx or low.startswith(pfx + "\\"):
            return True
    parts = [p.lower() for p in re.split(r"[\\/]+", low) if p]
    if any(seg in _BLOCKED_SEGMENTS for seg in parts):
        return True
    return False


def load_allowed_folders():
    out = [agents_registry.DESKTOP_AGENTS_DIR] if os.path.isdir(agents_registry.DESKTOP_AGENTS_DIR) else []
    if os.path.isfile(ALLOWED_FOLDERS_FILE):
        try:
            with open(ALLOWED_FOLDERS_FILE, encoding="utf-8") as af:
                raw = json.load(af)
            if isinstance(raw, list):
                for item in raw:
                    ap = os.path.realpath(str(item or "").strip())
                    if ap and os.path.isdir(ap) and not _is_blocked_external_target(ap) and ap not in out:
                        out.append(ap)
        except Exception:
            pass
    return out


def save_allowed_folder(folder_path):
    raw_str = os.path.expanduser(str(folder_path or "").strip())
    if not raw_str:
        return False, "Folder path is required."
    ap = os.path.realpath(raw_str)
    if not ap or not os.path.isdir(ap):
        return False, f"Folder not found: {folder_path}"
    if _is_blocked_external_target(ap):
        return False, "Blocked system or credential directory."
    cur = []
    if os.path.isfile(ALLOWED_FOLDERS_FILE):
        try:
            with open(ALLOWED_FOLDERS_FILE, encoding="utf-8") as af:
                raw = json.load(af)
            if isinstance(raw, list):
                cur = [os.path.realpath(str(x)) for x in raw if x]
        except Exception:
            pass
    if ap not in cur:
        cur.append(ap)
    os.makedirs(os.path.dirname(ALLOWED_FOLDERS_FILE), exist_ok=True)
    with open(ALLOWED_FOLDERS_FILE, "w", encoding="utf-8") as f:
        json.dump(cur[:30], f, indent=2, ensure_ascii=False)
    return True, ap


def remove_allowed_folder(folder_path):
    raw_str = os.path.expanduser(str(folder_path or "").strip())
    if not raw_str:
        return False
    ap = os.path.realpath(raw_str)
    if not os.path.isfile(ALLOWED_FOLDERS_FILE):
        return True
    try:
        raw = json.load(open(ALLOWED_FOLDERS_FILE, encoding="utf-8"))
        nxt = [x for x in (raw if isinstance(raw, list) else []) if os.path.realpath(str(x)) != ap]
        with open(ALLOWED_FOLDERS_FILE, "w", encoding="utf-8") as f:
            json.dump(nxt, f, indent=2, ensure_ascii=False)
    except Exception:
        pass
    return True


def resolve_action_root(folder_arg, base_root, path_arg="", session=None, hooks=None, action_label="read", allow_write=False):
    """Resolve active workspace or authorize an external folder cleanly when needed."""
    ws_real = os.path.realpath(base_root or ROOT)
    f_str = str(folder_arg or "").strip()
    p_str = str(path_arg or "").strip()

    cand_path = ""
    if f_str:
        cand_path = os.path.realpath(os.path.expanduser(f_str))
    elif p_str and (p_str.startswith("~") or os.path.isabs(p_str) or p_str.startswith("..")):
        exp = os.path.expanduser(p_str)
        joined = exp if os.path.isabs(exp) else os.path.join(ws_real, exp)
        full_p = os.path.realpath(joined)
        if full_p != ws_real and not full_p.startswith(ws_real + os.sep):
            cand_path = full_p if os.path.isdir(full_p) else os.path.dirname(full_p)

    if not cand_path or cand_path == ws_real or cand_path.startswith(ws_real + os.sep):
        return ws_real, False

    if _is_blocked_external_target(cand_path):
        raise ValueError(f"Blocked system or sensitive directory: {cand_path}")

    grant_dir = cand_path if os.path.isdir(cand_path) else os.path.dirname(cand_path)
    if not grant_dir or not os.path.isdir(grant_dir):
        raise ValueError(f"External folder does not exist: {cand_path}")

    allowed = load_allowed_folders()
    sess_allowed = list((session or {}).get("allowed_folders") or [])
    is_approved = any(
        grant_dir == a or grant_dir.startswith(a + os.sep)
        for a in (allowed + sess_allowed)
    )
    local_mode = (session or {}).get("local_access_mode") or load_local_access_mode()
    untrusted = bool((session or {}).get("untrusted"))
    if not is_approved and not allow_write and not untrusted and local_mode in ("local-read-auto", "trusted-all"):
        is_approved = True
    if not is_approved:
        if hooks is not None:
            ok_grant = hooks.confirm(
                "external_folder",
                f"Allow cross-folder access to '{grant_dir}'?",
                details=f"Requested {action_label} outside current workspace ({ws_real}). Approving remembers '{grant_dir}' for seamless multi-folder work.",
                allow_all=True,
                force_manual=True,
                session=session,
            )
            if not ok_grant:
                raise ValueError(f"External folder access denied for '{grant_dir}'.")
            if session is not None:
                session.setdefault("allowed_folders", []).append(grant_dir)
            save_allowed_folder(grant_dir)
        else:
            raise ValueError(f"External folder not yet authorized: {grant_dir}")
    return grant_dir, True


def safe(path, root=None):
    base_root = os.path.realpath(root or ROOT)
    rel = str(path or "").strip()
    if not rel:
        raise ValueError("Empty path is not allowed.")
    full = os.path.realpath(os.path.join(base_root, rel))
    if (full != base_root and not full.startswith(base_root + os.sep)) or g.is_secret(full, root=base_root) or _is_blocked_external_target(full):
        raise ValueError("Access denied: path must remain inside workspace and cannot access protected files (.env / keys).")
    return full


def rel_path(full, root=None):
    return os.path.relpath(full, os.path.realpath(root or ROOT)).replace("\\", "/")


def load_ignore_patterns(root=None):
    base_root = root or ROOT
    pats = []
    for name in (".gitignore", ".aiignore"):
        p = os.path.join(base_root, name)
        if os.path.isfile(p):
            with open(p, encoding="utf-8", errors="ignore") as f:
                for ln in f:
                    ln = ln.strip()
                    if ln and not ln.startswith("#"):
                        pats.append(ln)
    return pats


_SKIP_BINARY_EXTS = (".db", ".sqlite", ".sqlite3", ".pyc", ".pyo", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".exe", ".dll", ".zip", ".vsix", ".pdf", ".woff", ".woff2")


def iter_files(sub=".", root=None):
    base_root = os.path.realpath(root or ROOT)
    base = safe(sub, root=base_root) if sub not in ("", ".") else base_root
    if os.path.isfile(base):
        yield rel_path(base, root=base_root)
        return
    if not os.path.isdir(base):
        return
    pats = load_ignore_patterns(base_root)
    for folder, dirs, names in os.walk(base):
        rr = os.path.relpath(folder, base_root).replace("\\", "/")
        rr = "" if rr == "." else rr
        keep = []
        for d in sorted(dirs):
            if d in g.SKIP_DIRS:
                continue
            rdir = (rr + "/" + d).lstrip("/")
            if pats and g.ignored(rdir, True, pats):
                continue
            keep.append(d)
        dirs[:] = keep
        for n in sorted(names):
            rel = (rr + "/" + n).lstrip("/")
            full = os.path.join(folder, n)
            if n.startswith(".env") or n.endswith(".bak") or n.lower().endswith(_SKIP_BINARY_EXTS) or g.is_secret(full, root=base_root):
                continue
            if pats and g.ignored(rel, False, pats):
                continue
            yield rel


def read_raw(path, root=None):
    with open(safe(path, root=root), encoding="utf-8", errors="replace", newline="") as f:
        return f.read()


def is_blocked_risky_command(cmd):
    c = str(cmd or "")
    for pat in BLOCKED_RISKY_PATTERNS:
        if re.search(pat, c, flags=re.IGNORECASE):
            return pat
    return None


def is_risky_command(cmd):
    c = str(cmd or "")
    for pat in RISKY_PATTERNS:
        if re.search(pat, c, flags=re.IGNORECASE):
            return pat
    return None


def _clip_text(out, max_chars=14000):
    if len(out) <= max_chars:
        return out
    head = max_chars // 3
    tail = max_chars - head - 80
    return f"{out[:head]}\n\n... [{len(out) - head - tail} chars truncated] ...\n\n{out[-tail:]}"


def _backup_before_change(full, rel, session):
    if session is None:
        return None
    existed = os.path.exists(full)
    if rel not in session["orig"]:
        session["orig"][rel] = existed
        if existed:
            bk = os.path.join(BACKUP_ROOT, session["stamp"], rel)
            os.makedirs(os.path.dirname(bk), exist_ok=True)
            shutil.copy2(full, bk)
        else:
            session["created"].add(rel)
    return existed


def save_file(path, new_text, session=None, hooks=None, root=None):
    base_root = root or (session["root"] if session else ROOT)
    hooks = hooks or CliHooks()
    full = safe(path, root=base_root)
    rel = rel_path(full, root=base_root)
    if is_protected_source_path(full):
        return f"ERROR: Protected source guard: FondPeace cannot modify its own extension or sidecar source code ({rel})."
    if (session or {}).get("role") == "improver" and not improver.is_allowed_improver_target(rel):
        return f"ERROR: Self-Improver role can only propose changes to .fondpeace/*.md|txt|json or AGENTS.md config files (blocked: {rel})."
    existed = os.path.exists(full)
    old_text = read_raw(path, root=base_root) if existed else ""
    old_norm = old_text.replace("\r\n", "\n")
    new_norm = new_text.replace("\r\n", "\n")
    if existed and old_norm == new_norm:
        return "koi change nahi tha (file pehle se same hai)"
    diff = list(difflib.unified_diff(old_norm.splitlines(), new_norm.splitlines(), "pehle", "baad", lineterm=""))
    diff_text = "\n".join(diff[:160])
    hooks.emit("diff", {"path": rel, "lines": diff, "diff_text": diff_text, "truncated": max(0, len(diff) - 160)})
    if not hooks.confirm("file_write", f"{rel} likhun?", details=diff_text, allow_all=True, force_manual=False, session=session):
        return "user ne mana kiya"
    feat_map = (session or {}).get("features") or {}
    if feat_map.get("hooksAndAllowlist", True):
        pre = rules_hooks_router.run_edit_hooks("pre_edit", rel, base_root, untrusted=bool((session or {}).get("untrusted")), blocked_fn=is_blocked_risky_command)
        if pre.get("logs"):
            hooks.emit("info", {"message": "\n".join(pre["logs"])})
        if pre.get("vetoed"):
            return "ERROR: Pre-edit hook vetoed write:\n" + "\n".join(pre.get("logs") or [])
    _backup_before_change(full, rel, session)
    if existed:
        shutil.copy2(full, full + ".bak")
    os.makedirs(os.path.dirname(full), exist_ok=True)
    crlf = "\r\n" in old_text
    with open(full, "w", encoding="utf-8", newline="\r\n" if crlf else "\n") as f:
        f.write(new_norm)
    probs = g.check_syntax([rel], root=base_root)
    if probs:
        if existed and os.path.exists(full + ".bak"):
            shutil.copy2(full + ".bak", full)
        elif not existed and os.path.exists(full):
            os.remove(full)
        return "ERROR: edit ke baad syntax toot gaya, file rollback kar di:\n- " + "\n- ".join(probs)
    if feat_map.get("hooksAndAllowlist", True):
        post = rules_hooks_router.run_edit_hooks("post_edit", rel, base_root, untrusted=bool((session or {}).get("untrusted")), blocked_fn=is_blocked_risky_command)
        if post.get("logs"):
            hooks.emit("info", {"message": "\n".join(post["logs"])})
    if feat_map.get("semanticIndexV2", True):
        try:
            index_v2.reindex_file(rel, base_root, read_fn=lambda r: read_raw(r, root=base_root))
        except Exception:
            pass
    if session is not None:
        session["edited"].add(rel)
    add = sum(1 for d in diff if d.startswith("+") and not d.startswith("+++"))
    rem = sum(1 for d in diff if d.startswith("-") and not d.startswith("---"))
    return f"likh diya ({rel}: +{add} -{rem}, syntax OK)"


def _fuzzy_replace_once(content, find_str, replace_str):
    norm_doc = content.replace("\r\n", "\n")
    norm_find = str(find_str).replace("\r\n", "\n")
    norm_rep = str(replace_str).replace("\r\n", "\n")
    n = norm_doc.count(norm_find) if norm_find else 0
    if n == 1:
        return norm_doc.replace(norm_find, norm_rep, 1), None
    if n > 1:
        lines, idx = [], 0
        while True:
            pos = norm_doc.find(norm_find, idx)
            if pos == -1:
                break
            lines.append(norm_doc[:pos].count("\n") + 1)
            idx = pos + 1
        return None, f"Target text matched {n} places (lines {lines[:8]}). Include 2-3 surrounding lines so it is unique."
    doc_lines = norm_doc.splitlines(keepends=True)
    find_lines = [ln.rstrip() for ln in norm_find.splitlines()]
    if not find_lines:
        return None, "Empty 'find' text is not allowed."
    matches, span = [], len(find_lines)
    for i in range(0, max(0, len(doc_lines) - span + 1)):
        if [doc_lines[i + j].rstrip("\r\n").rstrip() for j in range(span)] == find_lines:
            matches.append(i)
    if len(matches) == 1:
        i = matches[0]
        rep_block = norm_rep + ("\n" if norm_rep and not norm_rep.endswith("\n") and doc_lines[i + span - 1].endswith("\n") else "")
        return "".join(doc_lines[:i]) + rep_block + "".join(doc_lines[i + span:]), None
    return None, "Target text not found in file. Run 'read' to verify exact lines, or use line-based edit: {\"line\":1,\"insert\":\"...\"} or {\"start_line\":1,\"end_line\":2,\"replace\":\"...\"}."


def _apply_line_edit(content, hunk):
    """Apply 1-based line insert (line/after_line + insert) or line-range replace (start_line + end_line + replace)."""
    norm_doc = content.replace("\r\n", "\n")
    lines = norm_doc.splitlines(keepends=True)
    total = len(lines)

    if "insert" in hunk and ("line" in hunk or "after_line" in hunk):
        ins_raw = str(hunk.get("insert") or "").replace("\r\n", "\n")
        if ins_raw and not ins_raw.endswith("\n"):
            ins_raw += "\n"
        if "after_line" in hunk:
            try:
                after_ln = max(0, int(hunk["after_line"]))
            except (TypeError, ValueError):
                return None, "'after_line' must be an integer."
            idx = min(after_ln, total)
        else:
            try:
                ln = max(1, int(hunk["line"]))
            except (TypeError, ValueError):
                return None, "'line' must be an integer."
            idx = min(ln - 1, total)
        if idx > 0 and idx == total and lines and not lines[-1].endswith("\n"):
            lines[-1] += "\n"
        lines.insert(idx, ins_raw)
        return "".join(lines), None

    if "start_line" in hunk and "replace" in hunk:
        try:
            s_ln = max(1, int(hunk["start_line"]))
            e_ln = int(hunk.get("end_line") or s_ln)
        except (TypeError, ValueError):
            return None, "'start_line' and 'end_line' must be integers."
        if e_ln < s_ln or s_ln > max(total, 1):
            return None, f"Invalid line range {s_ln}-{e_ln} for file with {total} lines."
        e_ln = min(e_ln, total)
        rep = str(hunk.get("replace") or "").replace("\r\n", "\n")
        if rep and not rep.endswith("\n") and (e_ln < total or (lines and lines[e_ln - 1].endswith("\n"))):
            rep += "\n"
        new_lines = lines[:s_ln - 1] + ([rep] if rep else []) + lines[e_ln:]
        return "".join(new_lines), None

    return None, None


def outline_file(path, root=None):
    full = safe(path, root=root)
    txt = read_raw(path, root=root).replace("\r\n", "\n")
    ext = os.path.splitext(full)[1].lower()
    out = []
    if ext == ".py":
        try:
            tree = ast.parse(txt)
            for node in ast.walk(tree):
                if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                    end = getattr(node, "end_lineno", "?")
                    kind = "class" if isinstance(node, ast.ClassDef) else "def"
                    out.append((node.lineno, f"L{node.lineno}-{end}: {kind} {node.name}"))
            out.sort()
            return "\n".join(line for _, line in out[:150]) or "(no Python classes/functions found)"
        except SyntaxError as e:
            return f"(SyntaxError line {e.lineno}: {e.msg}) — fallback:\n" + _regex_outline(txt)
    return _regex_outline(txt)


def _regex_outline(txt):
    pats = re.compile(r"^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|def|fn|struct|impl|interface|type)\s+[A-Za-z_]\w*|^\s*#{1,3}\s+.+", re.M)
    hits = [f"L{i}: {ln.strip()[:100]}" for i, ln in enumerate(txt.splitlines(), 1) if pats.match(ln)]
    return "\n".join(hits[:150]) or "(no major symbols/headers found — use 'read')"


# ---------- Background Process Registry ----------
def _kill_proc_tree(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
    else:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()


def stop_all_bg():
    with BG_LOCK:
        items = list(BG_PROCS.values())
    for item in items:
        try:
            _kill_proc_tree(item["proc"])
        except Exception:
            pass


atexit.register(stop_all_bg)


def start_bg_process(cmd, root=None):
    global BG_COUNTER
    base_root = root or ROOT
    proc = subprocess.Popen(
        cmd, shell=True, cwd=base_root,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, errors="replace", bufsize=1,
    )
    buf = collections.deque(maxlen=400)

    def _drain():
        try:
            for line in proc.stdout:
                buf.append(line.rstrip("\r\n"))
        except Exception:
            pass

    threading.Thread(target=_drain, daemon=True).start()
    with BG_LOCK:
        BG_COUNTER += 1
        bid = f"bg-{BG_COUNTER}"
        BG_PROCS[bid] = {"id": bid, "cmd": cmd, "pid": proc.pid, "proc": proc,
                         "logs": buf, "started": time.time(), "root": base_root}
    time.sleep(0.8)
    rc = proc.poll()
    status = "running" if rc is None else f"exited ({rc})"
    preview = "\n".join(list(buf)[-20:]) or "(no output yet)"
    return bid, f"started {bid} (pid={proc.pid}, {status}):\n{preview}"


def list_bg_processes():
    with BG_LOCK:
        items = list(BG_PROCS.values())
    if not items:
        return []
    out = []
    for it in items:
        rc = it["proc"].poll()
        out.append({
            "id": it["id"], "pid": it["pid"], "cmd": it["cmd"],
            "running": rc is None, "exit_code": rc,
            "uptime_s": round(time.time() - it["started"], 1),
            "log_lines": len(it["logs"]),
        })
    return out


def logs_bg_process(bid, tail=60):
    with BG_LOCK:
        it = BG_PROCS.get(str(bid or "").strip())
    if not it:
        return None
    rc = it["proc"].poll()
    st = "running" if rc is None else f"exited ({rc})"
    lines = list(it["logs"])[-max(1, min(int(tail or 60), 300)):]
    return {"id": it["id"], "status": st, "cmd": it["cmd"], "lines": lines}


def stop_bg_process(bid):
    with BG_LOCK:
        it = BG_PROCS.get(str(bid or "").strip())
    if not it:
        return False, f"ERROR: background job '{bid}' nahi mila"
    _kill_proc_tree(it["proc"])
    return True, f"stopped {bid} ({it['cmd']})"


# ---------- Stdio MCP Client Bridge (newline JSON-RPC 2.0) ----------
class McpManager:
    def __init__(self, root=None):
        self.root = root or ROOT
        self.cache_tools = {}

    def config_paths(self):
        return [
            os.path.join(self.root, ".agent_mcp.json"),
            os.path.join(self.root, ".mcp.json"),
            os.path.join(SELF_DIR, "mcp.json"),
        ]

    def save_server(self, name, command, args=None, env=None):
        p = os.path.join(self.root, ".agent_mcp.json")
        data = {"mcpServers": {}}
        if os.path.isfile(p):
            try:
                data = json.loads(open(p, encoding="utf-8").read())
                if not isinstance(data.get("mcpServers"), dict):
                    data["mcpServers"] = {}
            except Exception:
                data = {"mcpServers": {}}
        data["mcpServers"][str(name).strip()] = {
            "command": str(command).strip(),
            "args": list(args or []),
            "env": dict(env or {}),
        }
        with open(p, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        return p

    def load_servers(self):
        servers = {}
        for p in self.config_paths():
            if os.path.isfile(p):
                try:
                    data = json.loads(open(p, encoding="utf-8").read())
                    for name, cfg in (data.get("mcpServers") or {}).items():
                        if isinstance(cfg, dict) and cfg.get("command") and not cfg.get("disabled"):
                            servers[name] = cfg
                except Exception:
                    pass
        return servers

    def _rpc_once(self, cfg, method, params=None, timeout=12):
        env = os.environ.copy()
        for k, v in (cfg.get("env") or {}).items():
            env[str(k)] = str(v)
        cmd = [cfg["command"]] + [str(a) for a in (cfg.get("args") or [])]
        proc = subprocess.Popen(
            cmd, cwd=cfg.get("cwd") or self.root, env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", errors="replace",
        )
        try:
            reqs = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                 "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "hello-gemini-agent", "version": "1.0"}}},
                {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
                {"jsonrpc": "2.0", "id": 2, "method": method, "params": params or {}},
            ]
            payload = "\n".join(json.dumps(r) for r in reqs) + "\n"
            out, err = proc.communicate(payload, timeout=timeout)
            # Support both newline-delimited JSON-RPC and Content-Length LSP framing
            for chunk in re.split(r"Content-Length:\s*\d+\s*\r?\n\r?\n", out):
                for line in chunk.splitlines():
                    line = line.strip()
                    if not line or not line.startswith("{"):
                        continue
                    try:
                        msg = json.loads(line)
                        if msg.get("id") == 2:
                            if "error" in msg:
                                return None, str(msg["error"])
                            return msg.get("result"), None
                    except Exception:
                        continue
            return None, (err or "MCP server did not reply to JSON-RPC id=2")[:300]
        except subprocess.TimeoutExpired:
            _kill_proc_tree(proc)
            return None, f"MCP timeout ({timeout}s)"
        finally:
            if proc.poll() is None:
                _kill_proc_tree(proc)

    def list_all(self, probe_timeout=3):
        servers = self.load_servers()
        if not servers:
            return "(No MCP servers configured — add one below or create .agent_mcp.json)"
        rows = []
        for name, cfg in servers.items():
            res, err = self._rpc_once(cfg, "tools/list", timeout=probe_timeout)
            if err:
                cmd_str = " ".join([str(cfg.get("command") or "")] + [str(a) for a in (cfg.get("args") or [])]).strip()
                rows.append(f"[{name}] configured ({cmd_str}) — {err}")
                continue
            tools = (res or {}).get("tools") or []
            self.cache_tools[name] = [t.get("name") for t in tools]
            rows.append(f"[{name}] tools: " + ", ".join(t.get("name", "?") for t in tools[:30]))
        return "\n".join(rows)

    def call_tool(self, server, tool_name, args=None):
        servers = self.load_servers()
        cfg = servers.get(server)
        if not cfg:
            return f"ERROR: MCP server '{server}' configured nahi hai"
        res, err = self._rpc_once(cfg, "tools/call", {"name": tool_name, "arguments": args or {}}, timeout=25)
        if err:
            return f"ERROR: {err}"
        return _clip_text(json.dumps(res, ensure_ascii=False, indent=2), 12000)


# ---------- Tool Execution ----------
def tool(a, session=None, hooks=None, read_only=False):
    hooks = hooks or CliHooks()
    base_root = (session or {}).get("root") or ROOT
    kind = a.get("action")

    if read_only and kind != "done" and not _is_read_only_action(a):
        if (session or {}).get("untrusted"):
            return f"ERROR: Restricted Mode (untrusted workspace): '{kind}' is disabled. Only Ask, Plan, and read-only tools are allowed until you Trust this folder."
        return f"ERROR: Read-only role/mode cannot run '{kind}'. Switch to Coder/Agent mode to edit files or run commands."

    if (session or {}).get("role") == "improver" and kind not in (READ_ONLY_ACTIONS | {"done", "write", "edit"}):
        return f"ERROR: Self-Improver role cannot execute '{kind}'. Propose rules/prompts/tips under .fondpeace/ via Diff Approval Cards instead."

    feat_map = (session or {}).get("features") or {}
    hooks_cfg = rules_hooks_router.load_hooks_config(base_root) if feat_map.get("hooksAndAllowlist", True) else {"approval_mode": "auto-read", "allow_commands": []}
    if not read_only and hooks_cfg.get("approval_mode") == "ask-every" and _is_read_only_action(a) and kind not in ("plan", "task_steps", "ask_user") and not getattr(hooks, "has_vscode_tools", False):
        if not hooks.confirm("read_tool", f"Inspect via {kind}?", details=json.dumps(a, ensure_ascii=False)[:200], allow_all=False, force_manual=True, session=session):
            return "Cancelled: user declined read inspection under Ask-Every policy."

    if kind == "save_memory":
        mkey = str(a.get("key") or "preference").strip()
        mval = str(a.get("content") or a.get("value") or "").strip()
        if not mval:
            return "ERROR: 'save_memory' requires 'content'."
        if not hooks.confirm("memory", f"Save user memory '{mkey}'?", details=mval, allow_all=False, force_manual=True, session=session):
            return "Cancelled: user declined saving memory."
        rules_hooks_router.save_memory_approved(STATE_DIR, mkey, mval)
        return f"Saved persistent user memory '{mkey}'."

    if kind == "inspect_logs":
        try:
            lim = max(1, min(int(a.get("limit") or 6), 20))
        except Exception:
            lim = 6
        os.makedirs(LOG_DIR, exist_ok=True)
        m = improver.compute_metrics(LOG_DIR)
        files = sorted((f for f in os.listdir(LOG_DIR) if f.endswith(".jsonl")), reverse=True)[:lim]
        if not files:
            return "(No audit session logs recorded yet.)"
        out = [
            f"METRICS SUMMARY: tasks={m['tasks']} done={m['done']} success_rate={m['success_rate']}% "
            f"retry/error_rate={m['retry_rate']}% ({m['errors']}/{m['steps']}) loop_guard_hits={m['loop_hits']}"
        ]
        if m["top_failures"]:
            out.append("TOP FAILURES: " + ", ".join(f"{x['action']}={x['count']}x" for x in m["top_failures"]))
        if m["per_model"]:
            out.append("PER MODEL: " + " | ".join(f"{x['provider']}/{x['model']}: {x['success_rate']}% ({x['tasks']}t, {x['errors']}e)" for x in m["per_model"][:5]))
        for fn in files:
            p = os.path.join(LOG_DIR, fn)
            rows = []
            try:
                with open(p, encoding="utf-8", errors="replace") as f:
                    for ln in f:
                        try:
                            rows.append(json.loads(ln))
                        except Exception:
                            pass
            except OSError:
                continue
            errs = sum(1 for r in rows if r.get("error"))
            task_txt = next((str(r.get("task") or "")[:90] for r in rows if r.get("event") == "task_start"), "?")
            actions_seq = [f"{(r.get('action') or {}).get('action', '?')}{'[ERR]' if r.get('error') else ''}" for r in rows if r.get("step")]
            out.append(f"- {fn}: steps={len(actions_seq)} errors={errs} task={task_txt!r} seq=[{', '.join(actions_seq[-10:])}]")
        return "\n".join(out)

    if kind == "plan":
        goal = str(a.get("goal") or "").strip()
        steps = [str(s).strip() for s in (a.get("steps") or []) if str(s).strip()]
        files_hint = [str(f).strip() for f in (a.get("files") or []) if str(f).strip()]
        if session is not None:
            session["plan"] = {"goal": goal, "steps": steps, "files": files_hint}
        hooks.emit("plan", {"goal": goal, "steps": steps, "files": files_hint})
        return "Plan recorded. Continue inspecting files if needed or finish with 'done'."

    if kind == "find_files":
        pat = str(a.get("pattern") or "*").strip() or "*"
        try:
            lim = max(1, min(int(a.get("max_results") or 150), 400))
        except Exception:
            lim = 150
        sub = str(a.get("dir") or ".").strip() or "."
        eff_root, is_ext = resolve_action_root(a.get("folder"), base_root, path_arg=sub, session=session, hooks=hooks, action_label="find_files")
        eff_sub = "." if (is_ext and (os.path.isabs(sub) or sub.startswith("~") or sub.startswith(".."))) else sub
        hits = []
        low_pat = pat.lower()
        for rel in iter_files(eff_sub, root=eff_root):
            base_n = os.path.basename(rel).lower()
            if fnmatch.fnmatch(base_n, low_pat) or fnmatch.fnmatch(rel.lower(), low_pat) or (low_pat in rel.lower()):
                hits.append(rel)
                if len(hits) >= lim:
                    break
        hdr = f"[Find '{pat}' in {eff_root} — {len(hits)} match(es)]\n"
        return hdr + ("\n".join(hits) or "(no files matched)")

    if kind == "sys_info":
        st_scout = github_scout.load_state()
        info = {
            "os": platform.platform(),
            "python": sys.version.split()[0],
            "node": shutil.which("node") or "",
            "git": shutil.which("git") or "",
            "workspace_root": base_root,
            "local_access_mode": load_local_access_mode(),
            "desktop_agents_dir": agents_registry.DESKTOP_AGENTS_DIR,
            "allowed_folders": load_allowed_folders(),
            "scout_discoveries": len(st_scout.get("discoveries") or []),
            "scout_watch_enabled": bool((st_scout.get("config") or {}).get("watch_enabled")),
        }
        return json.dumps(info, indent=2, ensure_ascii=False)

    if kind == "github_scout":
        op = str(a.get("op") or "scan_query").strip().lower()
        if op == "list_discoveries":
            st_sc = github_scout.load_state()
            rows = []
            for d in (st_sc.get("discoveries") or [])[:15]:
                rows.append(
                    f"- **{d['repo']}** (★{d['stars']}, status={d.get('status', 'new')}) — {d.get('description', '')[:120]}\n"
                    f"  Files: {', '.join(d.get('key_files') or [])}\n"
                    f"  Where to use: {'; '.join(d.get('where_to_use') or [])}"
                )
            return "\n".join(rows) or "No GitHub Scout discoveries saved yet. Run scan_query or scan_repo first."
        if op == "mark_reviewed":
            target_id = str(a.get("id") or a.get("repo") or "").strip()
            github_scout.set_discovery_status(target_id, status="reviewed")
            return f"Marked '{target_id}' as reviewed in Scout registry."
        if op == "scan_repo":
            res_sc = github_scout.scan_github(repo=str(a.get("repo") or ""), workspace_root=base_root, force=bool(a.get("force")))
        else:
            res_sc = github_scout.scan_github(query=str(a.get("query") or ""), limit=int(a.get("limit") or 5), workspace_root=base_root, force=bool(a.get("force")))
        if not res_sc.get("ok") and not res_sc.get("new_items") and not res_sc.get("skipped_count"):
            return "ERROR: " + ("; ".join(res_sc.get("errors") or []) or "GitHub Scout failed.")
        lines = [
            f"GitHub Scout complete: new={res_sc.get('new_count', 0)}, skipped_duplicates={res_sc.get('skipped_count', 0)}, total_saved={len(res_sc.get('discoveries') or [])}"
        ]
        for d in res_sc.get("new_items") or []:
            lines.append(
                f"\n### {d['repo']} (★{d['stars']} | {d.get('language') or '?'})\n"
                f"{d.get('description', '')}\n"
                f"- **URL:** {d.get('url')}\n"
                f"- **Key Files:** {', '.join(d.get('key_files') or [])}\n"
                + (f"- **Env Schema Keys:** {', '.join(d.get('env_vars') or [])}\n" if d.get("env_vars") else "")
                + f"- **Where to Use Here:** " + " | ".join(d.get('where_to_use') or [])
            )
        return _clip_text("\n".join(lines), 14000)

    if kind == "list":
        sub = a.get("dir") or "."
        eff_root, is_ext = resolve_action_root(a.get("folder"), base_root, path_arg=sub, session=session, hooks=hooks, action_label="list")
        eff_sub = "." if (is_ext and (os.path.isabs(str(sub)) or str(sub).startswith("~") or str(sub).startswith(".."))) else sub
        if not is_ext and getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("list", {"dir": sub})
            if res_vc is not None:
                return res_vc
        rows = []
        for rel in iter_files(eff_sub, root=eff_root):
            full = os.path.join(eff_root, rel)
            try:
                sz = os.path.getsize(full)
                with open(full, "rb") as f:
                    lines = f.read().count(b"\n") + (1 if sz > 0 else 0)
                rows.append(f"{rel} ({lines}L, {sz}B)")
            except OSError:
                rows.append(rel)
            if len(rows) >= 300:
                rows.append("... (truncated at 300 files; pass 'dir' to narrow)")
                break
        hdr = f"[External Folder: {eff_root}]\n" if is_ext else ""
        return hdr + ("\n".join(rows) or "(khali folder)")

    if kind == "search":
        q = str(a.get("text") or "").strip()
        if not q:
            return "ERROR: 'search' requires a non-empty 'text' query."
        use_rx = bool(a.get("regex"))
        sub = a.get("path") or "."
        eff_root, is_ext = resolve_action_root(a.get("folder"), base_root, path_arg=sub, session=session, hooks=hooks, action_label="search")
        eff_sub = "." if (is_ext and (os.path.isabs(str(sub)) or str(sub).startswith("~") or str(sub).startswith(".."))) else sub
        if not is_ext and getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("search", {"text": q, "regex": use_rx, "path": sub})
            if res_vc is not None:
                return res_vc
        rx = None
        if use_rx:
            try:
                rx = re.compile(q, re.IGNORECASE)
            except re.error as e:
                return f"ERROR: invalid regex: {e}"
        hits = []
        for p in iter_files(eff_sub, root=eff_root):
            try:
                for i, line in enumerate(read_raw(p, root=eff_root).splitlines(), 1):
                    if (rx.search(line) if rx else (q.lower() in line.lower())):
                        hits.append(f"{p}:{i}: {line.strip()[:180]}")
                        if len(hits) >= 120:
                            return "\n".join(hits) + "\n... (120 matches cap)"
            except (UnicodeDecodeError, ValueError, OSError):
                pass
        hdr = f"[External Folder: {eff_root}]\n" if is_ext else ""
        return hdr + ("\n".join(hits) or "kuch nahi mila")

    if kind == "outline":
        if not a.get("path"):
            return "ERROR: 'outline' requires 'path'."
        eff_root, is_ext = resolve_action_root(a.get("folder"), base_root, path_arg=a["path"], session=session, hooks=hooks, action_label="outline")
        rel_arg = a["path"]
        if is_ext and (os.path.isabs(os.path.expanduser(str(rel_arg))) or str(rel_arg).startswith("..")):
            rel_arg = os.path.relpath(os.path.realpath(os.path.expanduser(str(rel_arg))), eff_root)
        if not is_ext and getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("outline", {"path": a["path"]})
            if res_vc is not None:
                return res_vc
        return outline_file(rel_arg, root=eff_root)

    if kind == "diagnostics":
        target = str(a.get("path") or "").strip()
        if getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("diagnostics", {"path": target})
            if res_vc is not None:
                return res_vc
        files_to_chk = [target] if target else list(iter_files(".", root=base_root))[:80]
        probs = g.check_syntax(files_to_chk, root=base_root)
        return "\n".join(probs) if probs else "No syntax diagnostics found."

    if kind == "symbols":
        q = str(a.get("query") or a.get("text") or "").strip()
        if not q:
            return "ERROR: 'symbols' requires a non-empty 'query'."
        if getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("symbols", {"query": q})
            if res_vc is not None:
                return res_vc
        return tool({"action": "search", "text": q, "path": "."}, session=session, hooks=hooks, read_only=True)

    if kind == "read":
        if not a.get("path"):
            return "ERROR: 'read' requires 'path'."
        eff_root, is_ext = resolve_action_root(a.get("folder"), base_root, path_arg=a["path"], session=session, hooks=hooks, action_label="read")
        read_target = a["path"]
        if is_ext and (os.path.isabs(os.path.expanduser(str(read_target))) or str(read_target).startswith("..")):
            read_target = os.path.relpath(os.path.realpath(os.path.expanduser(str(read_target))), eff_root)
        if not is_ext and getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("read", {
                "path": a["path"], "start": a.get("start"), "end": a.get("end"), "max_lines": READ_MAX_LINES
            })
            if res_vc is not None:
                if not str(res_vc).startswith("ERROR:") and session is not None:
                    try:
                        session["read_files"].add(rel_path(safe(a["path"], root=eff_root), root=eff_root))
                    except Exception:
                        session["read_files"].add(str(a["path"]))
                return res_vc
        txt = read_raw(read_target, root=eff_root).replace("\r\n", "\n")
        all_lines = txt.splitlines()
        total = len(all_lines)
        try:
            start = max(1, int(a.get("start") or 1))
            end = int(a.get("end") or min(total, start + READ_MAX_LINES - 1))
        except (TypeError, ValueError):
            start, end = 1, min(total, READ_MAX_LINES)
        if end - start + 1 > READ_MAX_LINES:
            end = start + READ_MAX_LINES - 1
        end = min(total, max(start, end)) if total else 0
        slice_lines = [f"{ln_no:>4} | {all_lines[ln_no - 1]}" for ln_no in range(start, end + 1)]
        if session is not None and not is_ext:
            session["read_files"].add(rel_path(safe(read_target, root=eff_root), root=eff_root))
        ext_tag = f" | folder={eff_root}" if is_ext else ""
        hdr = f"[{a['path']}: lines {start}-{end} of {total}{ext_tag}]"
        if end < total:
            hdr += f" (aur padhne ke liye start={end + 1} pass karo)"
        return hdr + "\n" + ("\n".join(slice_lines) if slice_lines else "(empty file)")

    if kind == "write":
        if not a.get("path") or "content" not in a:
            return "ERROR: 'write' requires both 'path' and 'content'."
        if getattr(hooks, "has_vscode_tools", False):
            return _vscode_propose_write(a["path"], str(a["content"]), session=session, hooks=hooks, root=base_root)
        return save_file(a["path"], str(a["content"]), session=session, hooks=hooks, root=base_root)

    if kind == "edit":
        path = a.get("path")
        if not path:
            return "ERROR: 'edit' requires 'path'."
        full_chk = safe(path, root=base_root)
        rel_chk = rel_path(full_chk, root=base_root)
        if is_protected_source_path(full_chk):
            return f"ERROR: Protected source guard: FondPeace cannot modify its own extension or sidecar source code ({rel_chk})."
        if (session or {}).get("role") == "improver" and not improver.is_allowed_improver_target(rel_chk):
            return f"ERROR: Self-Improver role can only propose changes to .fondpeace/*.md|txt|json or AGENTS.md config files (blocked: {rel_chk})."
        hunks = a.get("edits")
        if not hunks:
            if "find" in a and "replace" in a:
                hunks = [{"find": a["find"], "replace": a["replace"]}]
            elif ("line" in a or "after_line" in a) and "insert" in a:
                hunks = [{k: a[k] for k in ("line", "after_line", "insert") if k in a}]
            elif "start_line" in a and "replace" in a:
                hunks = [{k: a[k] for k in ("start_line", "end_line", "replace") if k in a}]
            else:
                return "ERROR: 'edit' requires 'edits', 'find'+'replace', or 'line'+'insert'."
        if not isinstance(hunks, list):
            return "ERROR: 'edits' must be a list."
        if getattr(hooks, "has_vscode_tools", False):
            work = hooks.vscode_tool_call("read_raw", {"path": path, "allow_missing": False})
            if isinstance(work, str) and work.startswith("ERROR:"):
                return work
        else:
            work = read_raw(path, root=base_root)
        for idx, h in enumerate(hunks, 1):
            if not isinstance(h, dict):
                return f"ERROR: Hunk #{idx} must be a JSON object."
            updated, err = _apply_line_edit(work, h)
            if updated is None and err is None:
                if "find" not in h or "replace" not in h:
                    return f"ERROR: Hunk #{idx} must include 'find'+'replace', 'line'+'insert', or 'start_line'+'replace'."
                updated, err = _fuzzy_replace_once(work, h["find"], h["replace"])
            if err:
                return f"ERROR: Hunk #{idx}: {err}"
            work = updated
        if getattr(hooks, "has_vscode_tools", False):
            return _vscode_propose_write(path, work, session=session, hooks=hooks, root=base_root)
        return save_file(path, work, session=session, hooks=hooks, root=base_root)

    if kind == "delete":
        if not a.get("path"):
            return "ERROR: 'delete' requires 'path'."
        full = safe(a["path"], root=base_root)
        rel = rel_path(full, root=base_root)
        if is_protected_source_path(full):
            return f"ERROR: Protected source guard: cannot delete FondPeace extension or sidecar source files ({rel})."
        if getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("delete", {"path": rel})
            if not str(res_vc).startswith(("ERROR:", "Cancelled:")) and res_vc != "user ne mana kiya" and session is not None:
                session["edited"].add(rel)
            return res_vc
        if not os.path.isfile(full):
            return f"ERROR: File not found: {rel}"
        if not hooks.confirm("delete", f"Delete {rel}?", details=rel, allow_all=False, force_manual=True, session=session):
            return f"Cancelled: user declined deleting {rel}."
        _backup_before_change(full, rel, session)
        os.remove(full)
        if session is not None:
            session["edited"].add(rel)
        return f"delete kar di ({rel})"

    if kind == "git":
        op = str(a.get("op") or a.get("sub") or "").strip().lower()
        args_str = str(a.get("args") or "").strip()
        if op == "stage":
            paths_arg = a.get("paths") or (args_str.split() if args_str else ["."])
            if isinstance(paths_arg, str):
                paths_arg = [paths_arg]
            parts = ["add", "--"] + [str(x) for x in paths_arg if str(x).strip()]
        elif op == "commit":
            msg_c = str(a.get("message") or args_str or "").strip()
            if not msg_c:
                return "ERROR: 'git commit' requires a non-empty commit message."
            parts = ["commit", "-m", msg_c]
        elif op in ("status", "diff", "log", "show", "branch", "push", "add"):
            extra = args_str.split() if args_str else ([] if op != "log" else ["-n", "10", "--oneline"])
            if op == "status" and not extra:
                extra = ["--short"]
            parts = [op] + extra
        elif args_str:
            parts = args_str.split()
        else:
            parts = ["status", "--short"]

        sub = parts[0].lower() if parts else "status"
        if sub == "push" or any(p.lower() == "push" for p in parts):
            return "ERROR: 'git push' is never executed automatically by FondPeace for safety. Push manually after reviewing your commits."

        allowed_ro = {"status", "diff", "log", "show", "branch"}
        if sub in allowed_ro:
            if not os.path.isdir(os.path.join(base_root, ".git")):
                return "(abhi git repo initialize nahi hai)"
            r = subprocess.run(["git"] + parts, cwd=base_root, capture_output=True, text=True, errors="replace", timeout=30)
            return _clip_text((r.stdout + r.stderr).strip() or "(no output)")

        if sub in ("add", "stage", "commit"):
            if read_only:
                return f"ERROR: Read-only role/mode cannot run git '{sub}'. Switch to Coder/Agent mode."
            if not os.path.isdir(os.path.join(base_root, ".git")):
                return "ERROR: No git repository found in workspace root."
            if sub == "stage":
                parts[0] = "add"
            st_r = subprocess.run(["git", "status", "--short"], cwd=base_root, capture_output=True, text=True, errors="replace", timeout=15)
            df_r = subprocess.run(["git", "diff", "--stat", "--cached" if sub == "commit" else "HEAD"], cwd=base_root, capture_output=True, text=True, errors="replace", timeout=15)
            preview = ((st_r.stdout or "").strip() + "\n" + (df_r.stdout or "").strip()).strip() or "(working tree clean)"
            cmd_preview = "git " + " ".join(parts)
            if getattr(hooks, "has_vscode_tools", False):
                return str(hooks.vscode_tool_call("git_write", {
                    "op": "stage" if parts[0] == "add" else "commit",
                    "args": parts,
                    "command": cmd_preview,
                    "preview": preview[:3000],
                }))
            if not hooks.confirm("git", f"Approve {cmd_preview}?", details=preview[:2000], allow_all=False, force_manual=True, session=session):
                return f"Cancelled: user declined '{cmd_preview}'."
            r = subprocess.run(["git"] + parts, cwd=base_root, capture_output=True, text=True, errors="replace", timeout=30)
            out = (r.stdout + r.stderr).strip() or f"exit code {r.returncode}"
            return out if r.returncode == 0 else f"ERROR: {out}"

        return f"ERROR: Unsupported git subcommand '{sub}'. Allowed read-only: {', '.join(sorted(allowed_ro))}; approval-gated: stage/add, commit (push is blocked)."

    if kind == "run":
        cmd = str(a.get("command") or "").strip()
        if not cmd:
            return "ERROR: 'run' requires 'command'."
        if improver.is_protected_source_command(cmd, SELF_DIR, EXTENSION_ROOT):
            return f"ERROR: Protected source guard: shell commands targeting FondPeace extension or sidecar source code are blocked: {cmd}"
        blocked_pat = is_blocked_risky_command(cmd)
        if blocked_pat:
            hooks.emit("risk", {"command": cmd, "blocked": True, "pattern": blocked_pat})
            return f"ERROR: Blocked destructive terminal command by safety policy ({blocked_pat}): {cmd}"
        risk = is_risky_command(cmd)
        if risk:
            hooks.emit("risk", {"command": cmd, "blocked": False})
        allowlisted = (
            feat_map.get("hooksAndAllowlist", True)
            and not (session or {}).get("untrusted")
            and not risk
            and hooks_cfg.get("approval_mode") == "auto-safe"
            and rules_hooks_router.is_command_allowlisted(cmd, hooks_cfg.get("allow_commands"), blocked_fn=is_blocked_risky_command)
        )
        if getattr(hooks, "has_vscode_tools", False):
            res_vc = hooks.vscode_tool_call("run", {"command": cmd, "risky": bool(risk), "allowlisted": bool(allowlisted)})
            if session is not None and not str(res_vc).startswith(("ERROR:", "Cancelled:")) and res_vc != "user ne mana kiya":
                session["last_run"] = f"`{cmd}` -> executed in Studio Terminal"
            return _clip_text(str(res_vc))
        if not allowlisted and not hooks.confirm("run", f"Command chalaun: {cmd}", details=cmd, allow_all=False, force_manual=bool(risk), session=session):
            return "user ne mana kiya"
        if allowlisted:
            hooks.emit("info", {"message": f"🛡 Auto-safe allowlisted command: `{cmd}`"})
        try:
            r = subprocess.run(cmd, shell=True, cwd=base_root, capture_output=True,
                               text=True, errors="replace", timeout=120)
            raw_out = r.stdout + r.stderr
            hooks.emit("run_output", {"command": cmd, "code": r.returncode, "output": raw_out})
            if session is not None:
                session["last_run"] = f"`{cmd}` -> exit {r.returncode}"
            return f"exit code {r.returncode}\n{_clip_text(raw_out)}"
        except subprocess.TimeoutExpired:
            return "ERROR: command 120s timeout par atak gaya (background server ke liye 'start_bg' use karo)"

    if kind == "start_bg":
        cmd = str(a.get("command") or "").strip()
        if not cmd:
            return "ERROR: 'start_bg' ke liye 'command' chahiye"
        if improver.is_protected_source_command(cmd, SELF_DIR, EXTENSION_ROOT):
            return f"ERROR: Protected source guard: commands targeting FondPeace extension or sidecar source code are blocked: {cmd}"
        blocked_pat = is_blocked_risky_command(cmd)
        if blocked_pat:
            hooks.emit("risk", {"command": cmd, "blocked": True, "pattern": blocked_pat})
            return f"ERROR: Blocked destructive background command by safety policy ({blocked_pat}): {cmd}"
        risk = is_risky_command(cmd)
        if risk:
            hooks.emit("risk", {"command": cmd, "blocked": False})
        if not hooks.confirm("start_bg", f"Background command chalaun: {cmd}", details=cmd, allow_all=False, force_manual=bool(risk), session=session):
            return "user ne mana kiya"
        bid, msg = start_bg_process(cmd, root=base_root)
        hooks.emit("bg_update", {"jobs": list_bg_processes()})
        return msg

    if kind == "logs_bg":
        info = logs_bg_process(a.get("id"), tail=a.get("tail", 60))
        if not info:
            return f"ERROR: background job '{a.get('id')}' nahi mila"
        return f"[{info['id']} ({info['status']}) {info['cmd']}]\n" + ("\n".join(info["lines"]) or "(no logs)")

    if kind == "stop_bg":
        ok, msg = stop_bg_process(a.get("id"))
        hooks.emit("bg_update", {"jobs": list_bg_processes()})
        return msg

    if kind == "list_bg":
        jobs = list_bg_processes()
        return json.dumps(jobs, indent=2) if jobs else "(koi background job nahi chal raha)"

    if kind == "delegate":
        role = str(a.get("role") or "researcher").strip()
        goal = str(a.get("goal") or "").strip()
        if not goal:
            return "ERROR: 'delegate' ke liye 'goal' chahiye"
        sub_root, _ = resolve_action_root(a.get("folder"), base_root, path_arg=a.get("folder") or "", session=session, hooks=hooks, action_label="delegate")
        return run_subagent(
            role, goal, root=sub_root, hooks=hooks,
            provider=(session or {}).get("provider", "auto"),
            prefer_model=(session or {}).get("pin_model"),
        )

    if kind == "worktree":
        goal = str(a.get("goal") or "").strip()
        if not goal:
            return "ERROR: 'worktree' ke liye 'goal' chahiye"
        return run_worktree_coder(goal, apply_changes=bool(a.get("apply")), root=base_root, hooks=hooks)

    if kind == "screenshot":
        url = str(a.get("url") or "").strip()
        out_rel = str(a.get("path") or "screenshot.png").strip()
        if not url:
            return "ERROR: 'screenshot' ke liye 'url' chahiye"
        return capture_screenshot(url, out_rel, root=base_root, session=session, hooks=hooks)

    if kind == "inspect_image":
        if not a.get("path"):
            return "ERROR: 'inspect_image' ke liye 'path' chahiye"
        return inspect_image_file(a["path"], a.get("question") or "Describe this image/UI and any visual issues.", root=base_root)

    if kind == "web_search":
        res_ws = web_search.search_web(a.get("query") or a.get("text") or "", domain=a.get("domain") or "")
        if not res_ws.get("ok"):
            return f"ERROR: {res_ws.get('error')}"
        lines = [f"{i+1}. {r['title']}\n   {r['url']}\n   {r['snippet']}" for i, r in enumerate(res_ws["results"])]
        return "\n".join(lines) or "(no results)"

    if kind == "fetch_url":
        res_fu = web_search.fetch_url(a.get("url") or "")
        if not res_fu.get("ok"):
            return f"ERROR: {res_fu.get('error')}"
        return f"[{res_fu['title']} | {res_fu['url']}]\n{res_fu['text']}"

    if kind == "scrape":
        res_sc = web_search.scrape_url(
            a.get("url") or "",
            link_filter=a.get("link_filter") or "",
            max_pages=int(a.get("max_pages") or 1),
            same_domain=bool(a.get("same_domain", True)),
        )
        if not res_sc.get("ok"):
            return f"ERROR: {res_sc.get('error')}"
        out_blocks = []
        for pg in res_sc.get("pages") or []:
            sec = [f"### Page: {pg.get('title')} ({pg.get('url')})"]
            if pg.get("meta"):
                sec.append("Meta: " + json.dumps(pg["meta"], ensure_ascii=False)[:600])
            if pg.get("headings"):
                sec.append("Headings: " + " | ".join(f"{h['level']}:{h['text']}" for h in pg["headings"][:20]))
            if pg.get("tables"):
                for ti, tbl in enumerate(pg["tables"][:4], 1):
                    t_lines = [" | ".join(r) for r in tbl[:20]]
                    sec.append(f"Table #{ti}:\n" + "\n".join(t_lines))
            if pg.get("json_ld"):
                sec.append("JSON-LD: " + json.dumps(pg["json_ld"], ensure_ascii=False)[:1200])
            if pg.get("links"):
                sec.append("Links (" + str(len(pg["links"])) + "):\n" + "\n".join(f"- [{l['text']}]({l['url']})" for l in pg["links"][:30]))
            if pg.get("text"):
                sec.append("Text:\n" + pg["text"])
            out_blocks.append("\n".join(sec))
        return _clip_text("\n\n---\n\n".join(out_blocks), 16000)

    if kind == "codebase_search":
        q = str(a.get("query") or a.get("text") or "").strip()
        if not q:
            return "ERROR: 'codebase_search' requires 'query'."
        eff_root, _ = resolve_action_root(a.get("folder"), base_root, path_arg=a.get("folder") or "", session=session, hooks=hooks, action_label="codebase_search")
        rel_list = list(iter_files(".", root=eff_root))
        if feat_map.get("semanticIndexV2", True):
            hits = index_v2.semantic_search(q, eff_root, rel_files=rel_list, read_fn=lambda r: read_raw(r, root=eff_root), limit=12)
        else:
            db_p = os.path.join(eff_root, ".agent_index.db")
            hits = smart_apply.bm25_codebase_search(q, rel_list, lambda r: read_raw(r, root=eff_root), db_path=db_p, limit=12)
        if not hits:
            return "No matching codebase files/symbols found."
        rows = [f"- {h['path']}:{h['line']} (score={h['score']} {'vec' if h.get('semantic') else 'bm25'} syms={h['symbols']})\n{h['snippet']}" for h in hits]
        return "\n\n".join(rows)

    if kind == "browser":
        def _save_bshot(out_rel, raw_png):
            full_s = safe(out_rel, root=base_root)
            rel_s = rel_path(full_s, root=base_root)
            if is_protected_source_path(full_s):
                return f"ERROR: Protected source guard: cannot save screenshot inside {rel_s}"
            os.makedirs(os.path.dirname(full_s), exist_ok=True)
            with open(full_s, "wb") as f:
                f.write(raw_png)
            if session is not None:
                session["edited"].add(rel_s)
            return f"Saved browser screenshot: {rel_s} ({len(raw_png)} bytes)"
        return browser_agent.SESSION.run_action(a, save_screenshot_fn=_save_bshot)

    if kind == "spawn_agents":
        raw_specs = a.get("agents")
        resolved_specs = []
        if isinstance(raw_specs, list):
            for sp in raw_specs:
                if isinstance(sp, dict):
                    sp_copy = dict(sp)
                    if sp_copy.get("folder"):
                        sub_r, _ = resolve_action_root(sp_copy.get("folder"), base_root, path_arg=sp_copy.get("folder"), session=session, hooks=hooks, action_label="spawn_agents")
                        sp_copy["root"] = sub_r
                    resolved_specs.append(sp_copy)
        return orchestrator.spawn_agents(
            resolved_specs or raw_specs,
            base_root,
            hooks,
            tool,
            load_project_context,
            run_worktree_coder,
            get_agent_roles(),
            provider=(session or {}).get("provider", "auto"),
            prefer_model=(session or {}).get("pin_model"),
            untrusted=bool((session or {}).get("untrusted")),
        )

    if kind == "task_steps":
        raw_steps = a.get("steps")
        if not isinstance(raw_steps, list):
            return "ERROR: 'task_steps' requires a 'steps' array."
        clean = [
            {"title": str(s.get("title") or "").strip()[:120], "status": str(s.get("status") or "pending").lower()}
            for s in raw_steps[:12] if isinstance(s, dict) and str(s.get("title") or "").strip()
        ]
        hooks.emit("steps_update", {"steps": clean})
        return f"Updated {len(clean)} task steps."

    if kind == "ask_user":
        q_txt = str(a.get("question") or "").strip()
        opts = [str(o).strip() for o in (a.get("options") or []) if str(o).strip()][:6]
        if not q_txt:
            return "ERROR: 'ask_user' requires 'question'."
        ask_fn = getattr(hooks, "ask_question", None)
        if callable(ask_fn):
            return f"User answered: {ask_fn(q_txt, opts, allow_custom=bool(a.get('allow_custom', True)))}"
        return f"Ask user question (no interactive UI attached): {q_txt} Options: {opts}"

    if kind == "mcp_list":
        return McpManager(base_root).list_all()

    if kind == "mcp_call":
        srv, tname = str(a.get("server") or "").strip(), str(a.get("tool") or "").strip()
        if not srv or not tname:
            return "ERROR: 'mcp_call' ke liye 'server' aur 'tool' chahiye"
        args_json = json.dumps(a.get("args") or {}, ensure_ascii=False)
        if not hooks.confirm("mcp", f"MCP call: {srv}.{tname}({args_json[:120]})", details=args_json, allow_all=True, session=session):
            return "user ne mana kiya"
        return McpManager(base_root).call_tool(srv, tname, a.get("args") or {})

    return "unknown action"


def _vscode_propose_write(path, new_text, session=None, hooks=None, root=None):
    """Validate proposed write/edit in memory and delegate diff approval + WorkspaceEdit to Studio."""
    base_root = root or (session["root"] if session else ROOT)
    full = safe(path, root=base_root)
    rel = rel_path(full, root=base_root)
    if is_protected_source_path(full):
        return f"ERROR: Protected source guard: FondPeace cannot modify its own extension or sidecar source code ({rel})."
    if (session or {}).get("role") == "improver" and not improver.is_allowed_improver_target(rel):
        return f"ERROR: Self-Improver role can only propose changes to .fondpeace/*.md|txt|json or AGENTS.md config files (blocked: {rel})."
    old_raw = hooks.vscode_tool_call("read_raw", {"path": rel, "allow_missing": True})
    if isinstance(old_raw, str) and old_raw.startswith("ERROR:"):
        return old_raw
    existed = old_raw is not None and old_raw != "__FONDPEACE_FILE_NOT_FOUND__" and old_raw != "__HELLOGEMINI_FILE_NOT_FOUND__"
    old_norm = (old_raw or "").replace("\r\n", "\n") if existed else ""
    new_norm = str(new_text).replace("\r\n", "\n")
    if existed and old_norm == new_norm:
        return "No changes detected (file already matches proposed content)."
    probs = g.check_syntax_text(rel, new_norm)
    if probs:
        return "ERROR: Proposed edit failed syntax check (fix before proposing diff):\n- " + "\n- ".join(probs)
    diff = list(difflib.unified_diff(old_norm.splitlines(), new_norm.splitlines(), f"a/{rel}", f"b/{rel}", lineterm=""))
    diff_text = "\n".join(diff[:160])
    add = sum(1 for d in diff if d.startswith("+") and not d.startswith("+++"))
    rem = sum(1 for d in diff if d.startswith("-") and not d.startswith("---"))
    feat_map = (session or {}).get("features") or {}
    if feat_map.get("hooksAndAllowlist", True):
        pre = rules_hooks_router.run_edit_hooks("pre_edit", rel, base_root, untrusted=bool((session or {}).get("untrusted")), blocked_fn=is_blocked_risky_command)
        if pre.get("logs"):
            hooks.emit("info", {"message": "\n".join(pre["logs"])})
        if pre.get("vetoed"):
            return "ERROR: Pre-edit hook vetoed write:\n" + "\n".join(pre.get("logs") or [])
    res_vc = hooks.vscode_tool_call("write_with_diff", {
        "path": rel,
        "old_content": old_norm,
        "new_content": new_norm,
        "diff_text": diff_text,
        "add": add,
        "rem": rem,
        "is_new": not existed,
    })
    if isinstance(res_vc, str) and not res_vc.startswith(("ERROR:", "Cancelled:")) and res_vc != "user ne mana kiya":
        if session is not None:
            session["edited"].add(rel)
            session.setdefault("task_diffs", []).append(diff_text)
        if feat_map.get("hooksAndAllowlist", True):
            post = rules_hooks_router.run_edit_hooks("post_edit", rel, base_root, untrusted=bool((session or {}).get("untrusted")), blocked_fn=is_blocked_risky_command)
            if post.get("logs"):
                hooks.emit("info", {"message": "\n".join(post["logs"])})
        if feat_map.get("semanticIndexV2", True):
            try:
                index_v2.reindex_file(rel, base_root, read_fn=lambda r: read_raw(r, root=base_root))
            except Exception:
                pass
    return str(res_vc)


# ---------- Git Checkpoints & Undo ----------
def ensure_gitignore(root=None):
    base_root = root or ROOT
    ignore = os.path.join(base_root, ".gitignore")
    needed = [".env*", "*.bak", "__pycache__/", ".agent_logs/", ".ai_backup/", ".agent_index.db", ".provider_models_cache.json"]
    existing = ""
    if os.path.exists(ignore):
        with open(ignore, encoding="utf-8", errors="ignore") as f:
            existing = f.read()
    lines = {ln.strip() for ln in existing.splitlines()}
    missing = [n for n in needed if n not in lines]
    if missing:
        prefix = "\n" if existing and not existing.endswith("\n") else ""
        with open(ignore, "a", encoding="utf-8") as f:
            f.write(prefix + "\n".join(missing) + "\n")


def checkpoint(task, root=None, hooks=None):
    base_root = root or ROOT
    if not shutil.which("git"):
        if hooks:
            hooks.emit("info", {"message": "Git nahi mila, checkpoint nahi bana"})
        return None
    ensure_gitignore(base_root)
    git = ["git", "-c", "user.name=agent", "-c", "user.email=agent@local"]
    if not os.path.isdir(os.path.join(base_root, ".git")):
        subprocess.run(git + ["init", "-q"], cwd=base_root)
    subprocess.run(git + ["add", "-A"], cwd=base_root)
    r = subprocess.run(git + ["commit", "-q", "--allow-empty", "-m", f"pehle: {task[:60]}"], cwd=base_root)
    if r.returncode == 0:
        head = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=base_root, capture_output=True, text=True)
        sha = head.stdout.strip()
        if hooks:
            hooks.emit("info", {"message": f"checkpoint ban gaya ({sha})"})
        else:
            print(f"checkpoint ban gaya ({sha})")
        return sha
    return None


def undo_last(state, root=None):
    base_root = root or ROOT
    last = state.get("last_session")
    restored = 0
    msgs = []
    if last:
        for rel, existed in last["orig"].items():
            full = os.path.join(base_root, rel)
            bk = os.path.join(BACKUP_ROOT, last["stamp"], rel)
            if existed and os.path.exists(bk):
                os.makedirs(os.path.dirname(full), exist_ok=True)
                shutil.copy2(bk, full)
                msgs.append(f"↩ restored {rel}")
                restored += 1
            elif not existed and os.path.exists(full):
                os.remove(full)
                msgs.append(f"↩ removed created file {rel}")
                restored += 1
        state["last_session"] = None
    elif os.path.isdir(os.path.join(base_root, ".git")) and shutil.which("git"):
        r = subprocess.run(["git", "restore", "."], cwd=base_root, capture_output=True, text=True)
        if r.returncode == 0:
            return ["↩ git restore . complete"]
    return msgs or ["Undo ke liye koi session change nahi mila."]


def index_workspace_symbols(root=None, query=""):
    """Incremental SQLite AST/regex symbol index (.agent_index.db) for fast symbol lookup."""
    base_root = os.path.realpath(root or ROOT)
    db_path = os.path.join(base_root, ".agent_index.db")
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, mtime REAL)")
        conn.execute("CREATE TABLE IF NOT EXISTS symbols (path TEXT, name TEXT, kind TEXT, line INTEGER, end_line INTEGER)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sym_name ON symbols(name)")
        existing = dict(conn.execute("SELECT path, mtime FROM files").fetchall())
        current_paths = set()
        for rel in iter_files(".", root=base_root):
            current_paths.add(rel)
            full = os.path.join(base_root, rel)
            try:
                mt = os.path.getmtime(full)
            except OSError:
                continue
            if existing.get(rel) == mt:
                continue
            conn.execute("DELETE FROM symbols WHERE path=?", (rel,))
            rows = []
            try:
                txt = read_raw(rel, root=base_root).replace("\r\n", "\n")
                if rel.endswith(".py"):
                    try:
                        tree = ast.parse(txt)
                        for node in ast.walk(tree):
                            if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                                kind = "class" if isinstance(node, ast.ClassDef) else "def"
                                rows.append((rel, node.name, kind, node.lineno, getattr(node, "end_lineno", node.lineno)))
                    except SyntaxError:
                        pass
                if not rows:
                    rx = re.compile(r"^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(function|class|def|fn|struct|impl|interface|type)\s+([A-Za-z_]\w*)", re.M)
                    for ln_no, ln in enumerate(txt.splitlines(), 1):
                        m = rx.match(ln)
                        if m:
                            rows.append((rel, m.group(2), m.group(1), ln_no, ln_no))
            except Exception:
                pass
            if rows:
                conn.executemany("INSERT INTO symbols VALUES (?,?,?,?,?)", rows)
            conn.execute("INSERT OR REPLACE INTO files VALUES (?,?)", (rel, mt))
        for old_p in set(existing) - current_paths:
            conn.execute("DELETE FROM files WHERE path=?", (old_p,))
            conn.execute("DELETE FROM symbols WHERE path=?", (old_p,))
        conn.commit()
        q = str(query or "").strip()
        if q:
            cur = conn.execute("SELECT path, name, kind, line, end_line FROM symbols WHERE name LIKE ? ORDER BY name, path LIMIT 100", (f"%{q}%",))
        else:
            cur = conn.execute("SELECT path, name, kind, line, end_line FROM symbols ORDER BY path, line LIMIT 150")
        return [{"path": r[0], "name": r[1], "kind": r[2], "line": r[3], "end_line": r[4]} for r in cur.fetchall()]
    finally:
        conn.close()


# ---------- Context, Compaction, Subagent & Verifier ----------
RULE_CANDIDATE_FILES = (
    ".fondpeace/rules.md",
    ".hellogemini/rules.md",
    "AGENTS.md",
    "GEMINI.md",
    ".cursorrules",
    ".windsurfrules",
    ".clinerules",
    ".ai_rules",
)


def list_project_rules_files(root=None):
    base_root = root or ROOT
    found = []
    for name in RULE_CANDIDATE_FILES:
        p = os.path.join(base_root, name)
        if os.path.isfile(p):
            found.append(name.replace("\\", "/"))
    rules_dir = os.path.join(base_root, ".cursor", "rules")
    if os.path.isdir(rules_dir):
        try:
            for fn in sorted(os.listdir(rules_dir)):
                if fn.lower().endswith((".md", ".mdc")):
                    found.append(f".cursor/rules/{fn}")
        except OSError:
            pass
    return found


def load_project_context(root=None, active_rel=""):
    base_root = root or ROOT
    notes = []
    _, scoped_rules = rules_hooks_router.load_scoped_rules(base_root, active_rel=active_rel)
    if scoped_rules:
        notes.append(scoped_rules)
    mem_txt = rules_hooks_router.format_memories_context(STATE_DIR)
    if mem_txt:
        notes.append(mem_txt)
    file_list = list(iter_files(".", root=base_root))
    summary = f"Workspace files ({len(file_list)}): " + ", ".join(file_list[:50])
    if len(file_list) > 50:
        summary += f" ... +{len(file_list) - 50} more"
    notes.append(summary)
    return "\n\n".join(notes)


def format_memory_banner(session):
    parts = []
    if session["plan"]:
        pl = session["plan"]
        steps_txt = " | ".join(f"{i}.{s}" for i, s in enumerate(pl["steps"][:8], 1))
        parts.append(f"ACTIVE PLAN: {pl['goal']} -> {steps_txt}")
    if session["edited"]:
        parts.append("FILES MODIFIED SO FAR: " + ", ".join(sorted(session["edited"])))
    if session["last_run"]:
        parts.append("LAST COMMAND: " + session["last_run"])
    return "\n".join(parts)


def compact_history(history, session=None, hooks=None, provider="auto", force=False):
    keep_recent = (1 if len(history) == 2 else 2) if force else 6
    if len(history) <= keep_recent:
        return history
    older, recent = history[:-keep_recent], history[-keep_recent:]
    blob = "\n\n".join(older)[-60_000:]
    sys_c = "Summarize older agent conversation concisely for continuing coding work. Output plain bullet points: GOAL, FILES_CHECKED, FILES_EDITED, ROOT_CAUSE_OR_FINDINGS, PENDING_WORK."
    summary = providers.call_llm(blob, sys_c, provider=provider, tier="fast", response_mime=None, temperature=0.1, max_out=1200)
    if not summary:
        edited = ", ".join(sorted(session["edited"])) if session and session["edited"] else "none"
        summary = f"Older {len(older)} turns compressed. Edited files: {edited}."
    if hooks:
        hooks.emit("compact", {"message": f"{len(older)} purane turns compact kiye", "summary": summary.strip()[:350]})
    return [f"[COMPACTED MEMORY]\n{summary.strip()}"] + recent


def run_subagent(role, goal, root=None, hooks=None, provider="auto", prefer_model=None):
    base_root = root or ROOT
    if hooks:
        hooks.emit("subagent", {"role": role, "message": f"Started: {goal[:100]}"})
    proxy_hooks = _ReadOnlyProxyHooks(hooks)
    ctx = load_project_context(base_root)
    sub_hist = [f"USER ({role} task): {goal}"]
    findings = ""
    for _ in range(6):
        if hooks and hooks.is_cancelled():
            return "subagent cancelled"
        prompt = f"PROJECT CONTEXT:\n{ctx}\n\n" + "\n\n".join(sub_hist)[-60_000:]
        txt = providers.call_llm(prompt, SUBAGENT_SYSTEM, provider=provider, tier="fast", prefer_model=prefer_model)
        if not txt:
            break
        obj = g.parse_json(txt)
        if isinstance(obj, list) and obj and isinstance(obj[0], dict):
            obj = obj[0]
        if not isinstance(obj, dict):
            sub_hist.append("RESULT: invalid JSON, return JSON object only")
            continue
        batch = obj.get("actions") if isinstance(obj.get("actions"), list) else [obj]
        out_parts = []
        done_msg = None
        for act in batch[:4]:
            if not isinstance(act, dict):
                continue
            if act.get("action") == "done":
                done_msg = str(act.get("message") or "")
                break
            out_parts.append(f"[{act.get('action')} {act.get('path') or act.get('text') or act.get('query') or ''}]\n{tool(act, session={'root': base_root, 'read_files': set(), 'edited': set(), 'orig': {}, 'created': set(), 'stamp': 'sub', 'provider': provider, 'pin_model': prefer_model}, hooks=proxy_hooks, read_only=True)}")
        if done_msg is not None:
            findings = done_msg
            break
        res_blob = "\n---\n".join(out_parts)[:16000]
        sub_hist.append("YOU: " + json.dumps(obj, ensure_ascii=False))
        sub_hist.append(f"RESULT: {res_blob}")
    res = findings or "Subagent finished without explicit summary; check inspected files directly."
    if hooks:
        hooks.emit("subagent", {"role": role, "message": res[:160]})
    return f"[Subagent:{role} report]\n{res}"


def _find_browser():
    for name in ("msedge", "chrome", "google-chrome", "chromium", "chromium-browser"):
        p = shutil.which(name)
        if p:
            return p
    win_candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ]
    for p in win_candidates:
        if os.path.isfile(p):
            return p
    return None


def capture_screenshot(url, out_rel, root=None, session=None, hooks=None):
    base_root = os.path.realpath(root or ROOT)
    full = safe(out_rel, root=base_root)
    rel = rel_path(full, root=base_root)
    browser = _find_browser()
    if not browser:
        return "ERROR: headless browser (Edge/Chrome) nahi mila screenshot lene ke liye"
    os.makedirs(os.path.dirname(full), exist_ok=True)
    cmd = [browser, "--headless", "--disable-gpu", "--no-sandbox", "--window-size=1280,800", f"--screenshot={full}", url]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
    if not os.path.isfile(full):
        return f"ERROR: screenshot nahi bana ({r.stderr[:200]})"
    if session is not None:
        session["edited"].add(rel)
    if hooks:
        hooks.emit("info", {"message": f"📸 Screenshot saved: {rel}"})
    return f"screenshot saved: {rel} ({os.path.getsize(full)} bytes)"


def inspect_image_file(path, question, root=None, provider="auto"):
    base_root = os.path.realpath(root or ROOT)
    full = safe(path, root=base_root)
    if not os.path.isfile(full):
        return f"ERROR: image nahi mili: {path}"
    mime = mimetypes.guess_type(full)[0] or "image/png"
    with open(full, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    ans = providers.call_llm(
        str(question),
        "Inspect the attached image/UI screenshot carefully and report layout, text, errors, or visual details concisely.",
        provider=provider, tier="fast", response_mime=None, max_out=1200,
        images=[{"mime": mime, "data_b64": b64}],
    )
    return ans or "ERROR: vision model se reply nahi mila"


def run_worktree_coder(goal, apply_changes=False, root=None, hooks=None, provider="auto"):
    """Level 7: Isolated Git worktree coder subagent in a separate directory & context window."""
    base_root = os.path.realpath(root or ROOT)
    if not shutil.which("git") or not os.path.isdir(os.path.join(base_root, ".git")):
        return "ERROR: worktree mode ke liye workspace Git repo hona zaroori hai"
    wt_dir = tempfile.mkdtemp(prefix="ag_wt_")
    shutil.rmtree(wt_dir, ignore_errors=True)
    branch = f"agent-wt-{int(time.time())}"
    r = subprocess.run(["git", "worktree", "add", "-b", branch, wt_dir, "HEAD"], cwd=base_root, capture_output=True, text=True)
    if r.returncode != 0:
        return f"ERROR: git worktree add failed: {r.stderr[:250]}"
    if hooks:
        hooks.emit("subagent", {"role": "worktree-coder", "message": f"Isolated worktree {branch} started"})
    try:
        wt_state = {"auto_writes": True, "force_smart": False, "verify_enabled": False, "max_steps": 10, "provider": provider, "pin_model": None}
        wt_ctx = load_project_context(wt_dir)
        res = run_task(goal, [], wt_ctx, wt_state, hooks=AgentHooks(), root=wt_dir)
        subprocess.run(["git", "add", "-N", "."], cwd=wt_dir, capture_output=True)
        diff = subprocess.run(["git", "diff"], cwd=wt_dir, capture_output=True, text=True, errors="replace").stdout.strip()
        if apply_changes and diff:
            subprocess.run(["git", "apply", "--whitespace=nowarn"], input=diff, cwd=base_root, text=True, capture_output=True)
        if hooks:
            hooks.emit("subagent", {"role": "worktree-coder", "message": f"Done ({res['status']}), applied={apply_changes}"})
        return f"[Worktree:{branch} | status={res['status']} | applied={apply_changes}]\n{_clip_text(diff or '(no diff)', 10000)}"
    finally:
        subprocess.run(["git", "worktree", "remove", "--force", wt_dir], cwd=base_root, capture_output=True)
        subprocess.run(["git", "branch", "-D", branch], cwd=base_root, capture_output=True)


def verify_before_done(task, done_msg, session, root=None, hooks=None, provider="auto"):
    base_root = root or ROOT
    git_diff = ""
    if session.get("task_diffs"):
        git_diff = _clip_text("\n\n".join(session["task_diffs"]), 7000)
    elif os.path.isdir(os.path.join(base_root, ".git")) and shutil.which("git"):
        r = subprocess.run(["git", "diff"], cwd=base_root, capture_output=True, text=True, errors="replace", timeout=15)
        git_diff = _clip_text(r.stdout.strip(), 7000)
    new_previews = []
    for rel in sorted(session.get("created") or []):
        try:
            new_previews.append(f"[NEW FILE: {rel}]\n{read_raw(rel, root=base_root)[:1500]}")
        except Exception:
            pass
    diff_blob = git_diff + ("\n\n" + "\n\n".join(new_previews) if new_previews else "")
    verify_prompt = (
        f"USER GOAL:\n{task}\n\n"
        f"EDITED FILES: {', '.join(sorted(session['edited']))}\n"
        f"LAST RUN: {session['last_run'] or '(no test/command run yet)'}\n"
        f"AGENT SUMMARY: {done_msg}\n\n"
        f"GIT DIFF:\n{diff_blob or '(no git diff available)'}\n\n"
        "Act as a strict senior code reviewer. Check if the edits satisfy the goal, have no obvious bugs, "
        "and were verified if runnable code changed. Reply ONLY JSON: {\"pass\": true|false, \"feedback\": \"short actionable review\"}"
    )
    txt = providers.call_llm(verify_prompt, "Reply strictly with JSON {\"pass\": bool, \"feedback\": str}.", provider=provider, tier="smart", max_out=1024)
    obj = g.parse_json(txt) if txt else None
    if not isinstance(obj, dict):
        return True, "verifier skipped"
    passed = bool(obj.get("pass", True))
    fb = str(obj.get("feedback") or "looks good")
    if hooks:
        hooks.emit("verifier", {"pass": passed, "feedback": fb})
    return passed, fb


def write_audit_log(session, entries):
    try:
        os.makedirs(LOG_DIR, exist_ok=True)
        p = os.path.join(LOG_DIR, f"session-{session['stamp']}.jsonl")
        with open(p, "w", encoding="utf-8") as f:
            for row in entries:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
    except Exception:
        pass


def _is_small_local_model(provider, pin_model=None, tier="fast"):
    prov = str(provider or "auto").strip().lower()
    if prov not in ("ollama", "lmstudio"):
        return False
    chosen = str(pin_model or "").strip()
    if not chosen or chosen in ("auto", "fast", "smart"):
        ms = providers.provider_models(prov, tier=tier)
        chosen = ms[0] if ms else ""
    if not chosen:
        return True
    return bool(re.search(r"(?:^|[-_/:])(?:0\.5|1|1\.5|1\.7|2|3|4)b(?:[-_/:]|$)", chosen, re.I))


_PLACEHOLDER_PATHS = {
    "TARGET_FILE", "NEW_FILE", "QUERY", "YOUR_FILE", "FILE_PATH",
    "<file>", "<file_path>", "<exact_file_path>", "<path>", "path/to/file", "...",
}


def _infer_task_file(task: str) -> str:
    m = re.search(r"(?<![A-Za-z0-9_])([A-Za-z0-9_.\-/\\]+\.[A-Za-z0-9]{1,8})(?![A-Za-z0-9_])", str(task or ""))
    if m:
        cand = m.group(1).strip("./\\")
        if cand and "." in cand and not cand.startswith("http"):
            return cand
    return "<exact_file_path>"


def _build_system_prompt(mode, role_id, small_local=False, sample_file="<exact_file_path>"):
    roles_map = get_agent_roles()
    role_spec = roles_map.get(role_id) or roles_map.get("coder") or AGENT_ROLES["coder"]
    read_only = (mode == "plan") or bool(role_spec.get("read_only"))
    eg_file = sample_file or "<exact_file_path>"
    ext_list = load_allowed_folders()
    ext_note = (
        "\nAuthorized Cross-Folder Paths: " + ", ".join(ext_list[:8])
        + "\nAvailable Agents (for Manager/spawn_agents): " + ", ".join(f"{r['id']} ({r['name']})" for r in roles_map.values())
    )
    if small_local and mode != "plan":
        if read_only:
            return (
                f"You are {role_spec['name']} (READ-ONLY) working in this project on {sys.platform}.\n"
                f"{role_spec['instruction']}\n"
                "Reply ONLY with ONE valid JSON object:\n"
                '{"action":"list","dir":"."}\n'
                f'{{"action":"read","path":{json.dumps(eg_file)},"start":1,"end":120}}\n'
                '{"action":"search","text":"<keyword>","path":"."}\n'
                '{"action":"diagnostics","path":""}\n'
                '{"action":"git","args":"status --short"}\n'
                '{"action":"done","message":"concrete findings"}\n'
                "Inspect the requested files/diagnostics first (never repeat the same read), then reply done with real facts (never fake/dummy text)."
            )
        return (
            f"You are {role_spec['name']}, a coding agent editing files in this project on {sys.platform}.\n"
            f"{role_spec['instruction']}\n"
            "Reply ONLY with ONE valid JSON object:\n"
            f'{{"action":"read","path":{json.dumps(eg_file)},"start":1,"end":120}}\n'
            f'{{"action":"edit","path":{json.dumps(eg_file)},"line":1,"insert":"# comment"}}\n'
            f'{{"action":"edit","path":{json.dumps(eg_file)},"start_line":5,"end_line":7,"replace":"def new_fn():\\n    pass"}}\n'
            '{"action":"write","path":"<new_file_path>","content":"print(\\"ok\\")\\n"}\n'
            f'{{"action":"run","command":"python -m py_compile {eg_file}"}}\n'
            '{"action":"diagnostics","path":""}\n'
            '{"action":"done","message":"<brief summary>"}\n'
            "RULES:\n"
            "1. Always operate ONLY on the real file path named in the user prompt (NEVER pass literal placeholders).\n"
            "2. To modify an existing file, prefer {\"action\":\"edit\",\"path\":\"...\",\"line\":N,\"insert\":\"...\"} or start_line/end_line/replace.\n"
            "3. Use \"write\" ONLY for brand new files (NEVER call \"write\" after \"edit\" succeeds).\n"
            "4. NEVER send action='done' claiming edits succeeded until 'edit' or 'write' actually succeeded.\n"
            "5. Once your requested edit succeeds, immediately reply {\"action\":\"done\",\"message\":\"Completed edit.\"}."
        )
    if mode == "plan" or role_spec.get("id") == "planner":
        return PLAN_SYSTEM + f"\nRole focus: {role_spec['instruction']}" + ext_note
    if role_spec.get("read_only"):
        return (
            f"You are acting as {role_spec['name']} (READ-ONLY) on {sys.platform}.\n"
            f"{role_spec['instruction']}\n"
            "Use list, search, outline, symbols, read, codebase_search, scrape, web_search, fetch_url, diagnostics, and git, then reply:\n"
            '{"action":"done","message":"well-structured Rich Markdown findings with exact file:line citations (no dummy data)"}'
            + ext_note
        )
    if role_spec.get("id") != "coder":
        return SYSTEM + f"\n\nActive Specialist Role — {role_spec['name']}:\n{role_spec['instruction']}" + ext_note
    return SYSTEM + ext_note


ASK_SYSTEM = """You are a senior software architect & coding assistant.
Answer the user's question clearly, concisely, and accurately using the provided project context and @referenced files.
NEVER fabricate dummy data or fake file paths — cite ONLY observed files/facts.
Reply in Rich Markdown (do NOT wrap answers in JSON tool calls):
- Use `##` headings, crisp bullet lists, **bold key highlights**, and Markdown tables (`| Col | ... |`) when comparing items.
- Use callouts like `> [!IMPORTANT] ...`, `> [!TIP] ...`, or `> [!WARNING] ...` for key takeaways, and cite code as `` `path/file.ext:line` ``."""

PLAN_SYSTEM = f"""You are a senior architect in READ-ONLY Planning Mode inside one project folder on {sys.platform}.
You CANNOT edit files or run commands. Inspect relevant files fast (you can batch up to 4 read-only actions), then emit:
{{"action":"plan","goal":"...","steps":["1...","2..."],"files":["..."]}}
followed by {{"action":"done","message":"Clear structured implementation plan in Markdown"}}.
Available read-only actions: list, search, outline, read, git, plan, done."""


def expand_at_mentions_detailed(task, root=None, extra_mentions=None):
    base_root = root or ROOT
    extra = extra_mentions if isinstance(extra_mentions, dict) else {}
    refs = []
    warnings = []
    seen = set()
    used_chars = 0

    def _add_virtual(tag, title, raw_body):
        nonlocal used_chars
        if not raw_body or tag in seen:
            return
        if used_chars >= MENTION_TOTAL_MAX_CHARS:
            warnings.append(f"@{tag} skipped (total @{MENTION_TOTAL_MAX_CHARS:,} char context limit reached)")
            return
        seen.add(tag)
        body = str(raw_body).replace("\r\n", "\n")
        orig_len = len(body)
        budget = min(MENTION_FILE_MAX_CHARS, MENTION_TOTAL_MAX_CHARS - used_chars)
        if orig_len > budget:
            clipped = _clip_text(body, max(800, budget))
            block = f"[{title} — TRUNCATED: showed {len(clipped):,} of {orig_len:,} chars]\n{clipped}"
            warnings.append(f"@{tag} truncated ({len(clipped):,} / {orig_len:,} chars)")
        else:
            block = f"[{title}]\n{body}"
        refs.append(block)
        used_chars += len(block)

    for m in re.finditer(r"@([A-Za-z0-9_./\\\-]+)", str(task or "")):
        raw_tok = m.group(1)
        low_tok = raw_tok.lower().strip("/")
        if low_tok == "problems":
            prob_txt = extra.get("problems")
            if prob_txt is None:
                check_rels = [r for r in iter_files(".", root=base_root) if r.endswith((".py", ".json", ".js", ".mjs", ".cjs"))][:80]
                probs = g.check_syntax(check_rels, root=base_root)
                prob_txt = "\n".join(probs) if probs else "No workspace diagnostics/problems found."
            _add_virtual("problems", "IDE PROBLEMS / DIAGNOSTICS", prob_txt)
            continue
        if low_tok in ("git", "diff"):
            git_txt = extra.get(low_tok) or extra.get("git")
            if git_txt is None:
                if os.path.isdir(os.path.join(base_root, ".git")) and shutil.which("git"):
                    st_r = subprocess.run(["git", "status", "--short"], cwd=base_root, capture_output=True, text=True, errors="replace", timeout=10)
                    df_r = subprocess.run(["git", "diff"], cwd=base_root, capture_output=True, text=True, errors="replace", timeout=10)
                    df_c = subprocess.run(["git", "diff", "--cached"], cwd=base_root, capture_output=True, text=True, errors="replace", timeout=10)
                    lg_r = subprocess.run(["git", "log", "-n", "5", "--oneline"], cwd=base_root, capture_output=True, text=True, errors="replace", timeout=10)
                    git_txt = f"STATUS:\n{(st_r.stdout or '').strip() or '(clean)'}\n\nRECENT COMMITS:\n{(lg_r.stdout or '').strip()}\n\nSTAGED DIFF:\n{(df_c.stdout or '').strip() or '(none)'}\n\nUNSTAGED DIFF:\n{(df_r.stdout or '').strip() or '(no unstaged diff)'}"
                else:
                    git_txt = "(no git repository in workspace)"
            _add_virtual(low_tok, "GIT DIFF & STATUS CONTEXT" if low_tok == "diff" else "GIT STATUS & DIFF CONTEXT", git_txt)
            continue
        if low_tok == "terminal":
            term_txt = extra.get("terminal") or "(no recent agent terminal output captured yet)"
            _add_virtual("terminal", "RECENT TERMINAL OUTPUT", term_txt)
            continue
        if low_tok == "codebase":
            q_cb = re.sub(r"@[A-Za-z0-9_./\\\-]+", " ", str(task or "")).strip() or "main"
            rel_list = list(iter_files(".", root=base_root))
            hits = index_v2.semantic_search(q_cb, base_root, rel_files=rel_list, read_fn=lambda r: read_raw(r, root=base_root), limit=6, include_docs=False)
            cb_txt = "\n\n".join(f"[{h['path']}:{h['line']} score={h['score']} {'vec' if h.get('semantic') else 'bm25'}]\n{h['snippet']}" for h in hits) or "No indexed codebase matches found."
            _add_virtual("codebase", "SEMANTIC CODEBASE CONTEXT (@codebase)", cb_txt)
            continue
        if low_tok == "docs":
            url_m = re.search(r"@docs:(https?://[^\s]+)", str(task or ""))
            if url_m:
                index_v2.index_docs_url(url_m.group(1).strip(), base_root)
            q_docs = re.sub(r"@docs(?::https?://[^\s]+)?", " ", str(task or "")).strip() or "api guide"
            dhits = [h for h in index_v2.semantic_search(q_docs, base_root, limit=6, include_docs=True) if str(h.get("path", "")).startswith("docs://")]
            if not dhits:
                # Try listing indexed doc URLs
                st_docs = index_v2.get_index_status(base_root).get("docs_urls") or []
                d_txt = "Indexed Docs: " + (", ".join(d["url"] for d in st_docs) or "None yet. Pass @docs:https://... or add URL in Explore tab.")
            else:
                d_txt = "\n\n".join(f"[{h['path']}:{h['line']}]\n{h['snippet']}" for h in dhits)
            _add_virtual("docs", "INDEXED DOCS CONTEXT (@docs)", d_txt)
            continue
        if low_tok == "web":
            q_web = re.sub(r"@web[:\s]*", " ", str(task or "")).strip() or "documentation"
            wres = web_search.search_web(q_web, max_results=5)
            if wres.get("ok") and wres.get("results"):
                w_txt = "\n".join(f"- {r['title']} ({r['url']}): {r['snippet']}" for r in wres["results"])
            else:
                w_txt = f"Web lookup returned no results: {wres.get('error', '')}"
            _add_virtual("web", "LIVE WEB CONTEXT (@web)", w_txt)
            continue
        rel = raw_tok.replace("\\", "/").strip("/")
        if rel.startswith("./"):
            rel = rel[2:]
        if not rel or rel in seen:
            continue
        if used_chars >= MENTION_TOTAL_MAX_CHARS:
            warnings.append(f"@{rel} skipped (total @{MENTION_TOTAL_MAX_CHARS:,} char context limit reached)")
            continue
        try:
            full = safe(rel, root=base_root)
            if os.path.isfile(full):
                seen.add(rel)
                raw_txt = read_raw(rel, root=base_root).replace("\r\n", "\n")
                orig_len = len(raw_txt)
                budget = min(MENTION_FILE_MAX_CHARS, MENTION_TOTAL_MAX_CHARS - used_chars)
                if orig_len > budget:
                    clipped = _clip_text(raw_txt, max(800, budget))
                    block = f"[REFERENCED FILE: {rel} — TRUNCATED: showed {len(clipped):,} of {orig_len:,} chars]\n{clipped}"
                    warnings.append(f"@{rel} truncated ({len(clipped):,} / {orig_len:,} chars)")
                else:
                    block = f"[REFERENCED FILE: {rel}]\n{raw_txt}"
                refs.append(block)
                used_chars += len(block)
            elif os.path.isdir(full):
                seen.add(rel)
                items = list(iter_files(rel, root=base_root))
                listing = "\n".join(items[:120])
                if len(items) > 120:
                    listing += f"\n... (+{len(items) - 120} more files)"
                    warnings.append(f"@{rel}/ listing truncated (120 / {len(items)} files)")
                budget = min(MENTION_FILE_MAX_CHARS, MENTION_TOTAL_MAX_CHARS - used_chars)
                if len(listing) > budget:
                    listing = _clip_text(listing, max(800, budget))
                    warnings.append(f"@{rel}/ truncated to {budget:,} chars")
                block = f"[REFERENCED FOLDER: {rel}/ ({len(items)} files)]\n{listing}"
                refs.append(block)
                used_chars += len(block)
        except Exception:
            pass
    return "\n\n".join(refs), warnings


def expand_at_mentions(task, root=None):
    txt, _ = expand_at_mentions_detailed(task, root=root)
    return txt


def format_active_context(active_ctx):
    if not isinstance(active_ctx, dict):
        return "", []
    rel = str(active_ctx.get("relPath") or "").strip()
    if not rel:
        return "", []
    lang = str(active_ctx.get("languageId") or "").strip()
    cur_line = int(active_ctx.get("cursorLine") or 1)
    total_lines = int(active_ctx.get("lineCount") or 0)
    sel_s = int(active_ctx.get("selectionStartLine") or cur_line)
    sel_e = int(active_ctx.get("selectionEndLine") or cur_line)
    sel_txt = str(active_ctx.get("selectedText") or "").replace("\r\n", "\n")
    snippet = str(active_ctx.get("fileSnippet") or "").replace("\r\n", "\n")
    warnings = []
    if active_ctx.get("truncated"):
        warnings.append(f"Active editor context for {rel} was truncated at {ACTIVE_CONTEXT_MAX_CHARS:,} chars")
    body_lbl = f"SELECTED LINES {sel_s}-{sel_e}" if sel_txt.strip() else "ACTIVE FILE EXCERPT"
    content = sel_txt if sel_txt.strip() else snippet
    if len(content) > ACTIVE_CONTEXT_MAX_CHARS:
        orig_len = len(content)
        content = _clip_text(content, ACTIVE_CONTEXT_MAX_CHARS)
        warnings.append(f"Active editor {rel} truncated ({len(content):,} / {orig_len:,} chars)")
    if not content:
        return f"[ACTIVE EDITOR: {rel} ({lang}, cursor line {cur_line}/{total_lines})]", warnings
    return (
        f"[ACTIVE EDITOR: {rel} ({lang}, cursor L{cur_line}/{total_lines}) — {body_lbl}]\n{content}",
        warnings,
    )


def inline_edit(path, instruction, selected_text="", start_line=None, end_line=None, cursor_line=None, file_content=None, apply_change=False, root=None, state=None, hooks=None):
    """Cursor Cmd+K style inline AI code edit for a file or selected lines."""
    base_root = root or ROOT
    st = state or {}
    full = safe(path, root=base_root)
    if file_content is not None:
        raw = str(file_content).replace("\r\n", "\n")
    else:
        if not os.path.isfile(full):
            return {"ok": False, "error": f"file not found: {path}"}
        raw = read_raw(path, root=base_root).replace("\r\n", "\n")
    lines = raw.splitlines()
    sel_norm = str(selected_text or "").replace("\r\n", "\n")
    if sel_norm and sel_norm in raw:
        target_block = sel_norm
    elif start_line and end_line and lines:
        s = max(1, int(start_line))
        e = min(len(lines), max(s, int(end_line)))
        target_block = "\n".join(lines[s - 1:e])
    elif cursor_line and lines:
        c = max(1, min(len(lines), int(cursor_line)))
        s = max(1, c - 2)
        e = min(len(lines), c + 2)
        target_block = "\n".join(lines[s - 1:e])
    else:
        target_block = raw
    numbered = "\n".join(f"{i:>4} | {ln}" for i, ln in enumerate(lines[:350], 1))
    cursor_hint = f"\nCURSOR LINE: {cursor_line}" if cursor_line else ""
    prompt = (
        f"FILE: {path}{cursor_hint}\nINSTRUCTION: {instruction}\n\n"
        f"TARGET BLOCK TO REPLACE:\n```\n{target_block}\n```\n\n"
        f"FILE CONTEXT:\n{numbered}\n\n"
        'Reply ONLY JSON: {"replace": "exact new code replacing TARGET BLOCK", "explanation": "short summary"}'
    )
    txt = providers.call_llm(
        prompt,
        'You are an inline code editor. Reply ONLY with JSON {"replace": str, "explanation": str}. Keep indentation exact.',
        provider=st.get("provider", "auto"),
        tier="smart" if st.get("force_smart") else "fast",
        prefer_model=st.get("pin_model"),
        temperature=float(st.get("temperature", 0.2)),
        max_out=int(st.get("max_out") or 8192),
    )
    obj = g.parse_json(txt) if txt else None
    if not isinstance(obj, dict) or "replace" not in obj:
        return {"ok": False, "error": providers.last_error() or "Model did not return valid replacement JSON"}
    rep = str(obj["replace"]).replace("\r\n", "\n")
    if target_block == raw:
        new_raw = rep
    else:
        new_raw, err = _fuzzy_replace_once(raw, target_block, rep)
        if err:
            return {"ok": False, "error": err}
    diff = "\n".join(difflib.unified_diff(raw.splitlines(), new_raw.splitlines(), f"a/{path}", f"b/{path}", lineterm=""))
    rel = rel_path(full, root=base_root)
    syntax_probs = g.check_syntax_text(rel, new_raw)
    applied_msg = None
    if apply_change:
        if syntax_probs:
            return {"ok": False, "error": "Syntax error in generated edit: " + "; ".join(syntax_probs), "diff": diff}
        class _Auto(AgentHooks):
            def confirm(self, *a, **kw):
                return True
        applied_msg = save_file(path, new_raw, hooks=_Auto(), root=base_root)
        if applied_msg.startswith("ERROR:"):
            return {"ok": False, "error": applied_msg, "diff": diff}
    return {
        "ok": True, "path": rel, "explanation": obj.get("explanation", ""),
        "diff": diff, "new_content": new_raw, "applied": bool(apply_change),
        "message": applied_msg, "syntax_errors": syntax_probs,
    }


# ---------- Main Agent Task Loop (CLI + Web UI) ----------
def run_task(task, history, proj_ctx, state, hooks=None, root=None, images=None):
    base_root = root or ROOT
    hooks = hooks or CliHooks()
    sel_txt = ""
    if isinstance(state.get("active_context"), dict):
        sel_txt = str(state["active_context"].get("selectedText") or "")
        act_rel = str(state["active_context"].get("relPath") or "")
        if act_rel:
            proj_ctx = load_project_context(base_root, active_rel=act_rel)
    if (state.get("features") or {}).get("memoriesAndCustomCommands", True) and str(task or "").strip().startswith("/"):
        exp_t, cmd_meta = rules_hooks_router.expand_slash_command(task, base_root, state_dir=STATE_DIR, selection=sel_txt)
        if cmd_meta:
            task = exp_t
            if cmd_meta.get("mode") in ("plan", "agent", "ask"):
                state = dict(state)
                state["mode"] = cmd_meta["mode"]
            hooks.emit("info", {"message": f"Expanded custom/slash command {cmd_meta['name']}"})
    mode = str(state.get("mode") or "agent").strip().lower()
    if mode not in ("agent", "plan", "ask"):
        mode = "agent"
    roles_map = get_agent_roles()
    role_id = str(state.get("role") or "coder").strip().lower()
    if role_id not in roles_map:
        role_id = "coder"
    role_spec = roles_map[role_id]
    effective_ro = (mode == "plan") or bool(role_spec.get("read_only")) or bool(state.get("untrusted"))
    untrusted_ws = bool(state.get("untrusted"))
    if mode == "agent" and not effective_ro and not getattr(hooks, "has_vscode_tools", False):
        checkpoint(task, root=base_root, hooks=hooks)
    t0 = time.time()
    at_context, at_warns = expand_at_mentions_detailed(task, root=base_root, extra_mentions=state.get("extra_mentions"))
    active_ctx_txt, act_warns = format_active_context(state.get("active_context"))
    ctx_warns = at_warns + act_warns
    if ctx_warns:
        hooks.emit("info", {"message": "Context truncated: " + "; ".join(ctx_warns)})
    temp = float(state.get("temperature", 0.2))
    max_out = int(state.get("max_out") or 8192)
    chunk_cb = (lambda ch: hooks.emit("token_chunk", {"text": ch})) if (mode == "ask" and getattr(hooks, "stream_tokens", False)) else None

    if mode == "ask":
        history.append(f"USER: {task}")
        recent = [h if i >= len(history) - 8 or h.startswith(("USER:", "[COMPACTED")) else h[:500] for i, h in enumerate(history)]
        parts = [f"PROJECT CONTEXT:\n{proj_ctx}"]
        if active_ctx_txt:
            parts.append(active_ctx_txt)
        if at_context:
            parts.append(at_context)
        parts.append("CONVERSATION:\n" + "\n\n".join(recent))
        ask_prompt = "\n\n".join(parts)[-120_000:]
        use_prov = state.get("provider", "auto")
        route_info = rules_hooks_router.route_model(task, mode="ask", state=state) if (state.get("features") or {}).get("modelRouterAndEval", True) else {"tier": ("smart" if state.get("force_smart") else "fast"), "reason": ""}
        use_tier = route_info["tier"]
        if route_info.get("reason"):
            hooks.emit("info", {"message": f"Model Router: {route_info['reason']}"})
        ask_sys = ASK_SYSTEM if role_id == "coder" else f"{ASK_SYSTEM}\nActive Specialist Role ({role_spec['name']}): {role_spec['instruction']}"
        hooks.emit("thinking", {"step": 1, "max_steps": 1, "tier": use_tier, "provider": use_prov, "mode": "ask", "role": role_id})
        ans = providers.call_llm(ask_prompt, ask_sys, provider=use_prov, tier=use_tier, prefer_model=state.get("pin_model"),
                                 response_mime=None, temperature=temp, max_out=max_out, on_chunk=chunk_cb, images=images)
        u = g.last_usage()
        if u:
            hooks.emit("usage", u)
        if ans:
            history.append(f"ASSISTANT: {ans[:4000]}")
            hooks.emit("done", {
                "message": ans, "verified": ["ask-mode"], "edited": [],
                "provider": (u or {}).get("provider", use_prov),
                "model": (u or {}).get("model", ""),
            })
        else:
            err_detail = providers.last_error() or "LLM reply nahi mila"
            history.pop()
            hooks.emit("error", {"message": err_detail})
        secs = round(time.time() - t0, 1)
        tot_u = g.usage_summary()
        ask_prov = (u or {}).get("provider", use_prov)
        ask_mod = (u or {}).get("model", state.get("pin_model") or "")
        write_audit_log({"stamp": time.strftime("%Y%m%d-%H%M%S") + f"-{int((time.time() % 1) * 1000):03d}"}, [
            {"ts": t0, "event": "task_start", "task": task, "role": role_id, "provider": ask_prov, "pin_model": ask_mod},
            {"ts": time.time(), "event": "task_end", "status": "done" if ans else "api_error", "role": role_id, "provider": ask_prov, "model": ask_mod, "edited": [], "loop_hits": 0},
        ])
        hooks.emit("task_finished", {"status": "done" if ans else "api_error", "secs": secs, "edited": [], "tokens": tot_u["prompt"] + tot_u["output"]})
        return {"status": "done" if ans else "api_error", "message": ans or err_detail, "edited": [], "secs": secs}
    session = {
        "stamp": time.strftime("%Y%m%d-%H%M%S"),
        "root": base_root,
        "orig": {},
        "created": set(),
        "edited": set(),
        "read_files": set(),
        "plan": None,
        "last_run": "",
        "auto_writes": False if role_id == "improver" else bool(state.get("auto_writes")),
        "verified_once": False,
        "task_diffs": [],
        "provider": state.get("provider", "auto"),
        "pin_model": state.get("pin_model"),
        "role": role_id,
        "untrusted": untrusted_ws,
        "features": dict(state.get("features") or {}),
        "nudge_no_edit": 0,
    }
    sample_file = _infer_task_file(task)
    audit = [{"ts": time.time(), "event": "task_start", "task": task, "role": role_id, "provider": state.get("provider", "auto"), "pin_model": state.get("pin_model") or ""}]
    history.append(f"USER: {task}")
    last_ro_sig, seen_ro_sigs, last_err_sig, fail_streak = None, set(), None, 0
    loop_hits = 0
    last_prov = state.get("provider", "auto")
    last_model = state.get("pin_model") or ""
    action_counts = {}
    max_steps = int(state.get("max_steps") or MAX_STEPS)
    result_summary = {"status": "max_steps", "message": "", "edited": [], "secs": 0.0}

    for step in range(1, max_steps + 1):
        if hooks.is_cancelled():
            result_summary["status"] = "cancelled"
            hooks.emit("info", {"message": "⛔ Task cancel kiya gaya."})
            break

        # Auto context compaction when conversation gets large
        if sum(len(h) for h in history) > 75_000 or len(history) > 28:
            history[:] = compact_history(history, session=session, hooks=hooks)

        route_info = rules_hooks_router.route_model(task, mode=mode, state=state) if (state.get("features") or {}).get("modelRouterAndEval", True) else {"tier": ("smart" if state.get("force_smart") else "fast"), "reason": ""}
        use_tier = "smart" if (route_info["tier"] == "smart" or fail_streak >= 2) else "fast"
        if step == 1 and route_info.get("reason"):
            hooks.emit("info", {"message": f"Model Router: {route_info['reason']}"})
        if fail_streak >= 2 and not state.get("force_smart"):
            hooks.emit("escalate", {"message": "Complex/failing step detect -> smart model tier par auto-escalate"})

        if fail_streak >= 4:
            err_loop = "Stopped cleanly after 4 consecutive tool errors to prevent an infinite retry loop."
            loop_hits += 1
            audit.append({"ts": time.time(), "event": "loop_guard", "loop_guard": True, "note": err_loop})
            hooks.emit("error", {"message": err_loop})
            result_summary["status"] = "loop_abort"
            result_summary["message"] = err_loop
            break

        mem = format_memory_banner(session)
        recent = [h if i >= len(history) - 8 or h.startswith(("USER:", "[COMPACTED")) else h[:400]
                  for i, h in enumerate(history)]
        full_prompt = f"PROJECT CONTEXT:\n{proj_ctx}\n"
        if active_ctx_txt:
            full_prompt += f"\n{active_ctx_txt}\n"
        if at_context:
            full_prompt += f"\n{at_context}\n"
        if mem:
            full_prompt += f"\nWORKING MEMORY:\n{mem}\n"
        full_prompt += "\nCONVERSATION:\n" + "\n\n".join(recent)[-160_000:]

        use_prov = state.get("provider", "auto")
        use_tools = AGENT_TOOLS if state.get("native_tools") else None
        small_local = _is_small_local_model(use_prov, state.get("pin_model"), tier=use_tier)
        sys_prompt = _build_system_prompt("plan" if untrusted_ws else mode, role_id, small_local=small_local, sample_file=sample_file)
        if untrusted_ws:
            sys_prompt += "\n[RESTRICTED MODE: Workspace is untrusted. File edits, writes, deletes, git write, and terminal run commands are blocked — respond using read-only inspection only.]"
        hooks.emit("thinking", {"step": step, "max_steps": max_steps, "tier": use_tier, "provider": use_prov, "mode": mode, "role": role_id})
        text = providers.call_llm(full_prompt, sys_prompt, provider=use_prov, tier=use_tier, prefer_model=state.get("pin_model"), tools=use_tools, on_chunk=chunk_cb, temperature=temp, max_out=max_out, images=(images if step == 1 else None))
        if not text:
            err_detail = providers.last_error() or "LLM reply nahi mila"
            hooks.emit("error", {"message": err_detail})
            result_summary["status"] = "api_error"
            result_summary["message"] = err_detail
            break

        u = g.last_usage()
        if u:
            last_prov = u.get("provider") or last_prov
            last_model = u.get("model") or last_model
            hooks.emit("usage", u)

        parsed = g.parse_json(text)
        if isinstance(parsed, list):
            # Support list of actions directly if returned as [...]
            if parsed and isinstance(parsed[0], dict):
                batch = parsed[:MAX_BATCH]
            else:
                batch = None
        elif isinstance(parsed, dict):
            batch = parsed.get("actions")[:MAX_BATCH] if isinstance(parsed.get("actions"), list) else [parsed]
        else:
            batch = None

        if not batch:
            fail_streak += 1
            history.append("RESULT: invalid JSON, sirf valid JSON object ya {\"actions\":[...]} bhejo")
            continue

        history.append("YOU: " + json.dumps(parsed, ensure_ascii=False))
        batch_outputs, done_hit, step_err = [], None, False

        # Level 6: Run pure read-only batches concurrently in parallel!
        all_ro = len(batch) > 1 and all(_is_read_only_action(a) for a in batch)
        if all_ro:
            for b_idx, act in enumerate(batch):
                kind = act.get("action")
                target_lbl = act.get("path") or act.get("text") or act.get("args") or ""
                hooks.emit("step", {"step": step, "max_steps": max_steps, "action": kind, "target": target_lbl, "batch": f"{b_idx + 1}/{len(batch)} (parallel)"})

            def _run_ro(act):
                try:
                    return str(tool(act, session=session, hooks=hooks, read_only=True))
                except Exception as e:
                    return f"ERROR: {e}"

            with concurrent.futures.ThreadPoolExecutor(max_workers=min(len(batch), MAX_BATCH)) as ex:
                results = list(ex.map(_run_ro, batch))
            for act, res in zip(batch, results):
                kind = act.get("action")
                target_lbl = act.get("path") or act.get("text") or act.get("args") or ""
                hooks.emit("tool_result", {"step": step, "action": kind, "target": target_lbl, "result": res[:4000]})
                batch_outputs.append(f"[{kind} {target_lbl}]\n{res}")
                audit.append({"ts": time.time(), "step": step, "action": act, "error": res.startswith("ERROR:"), "usage": u})
                if res.startswith("ERROR:"):
                    step_err = True
            fail_streak = (fail_streak + 1) if step_err else 0
            sep_ro = "\n---\n"
            history.append(f"RESULT: {sep_ro.join(batch_outputs)[:22000]}")
            continue

        for b_idx, act in enumerate(batch):
            if hooks.is_cancelled():
                break
            if not isinstance(act, dict):
                continue
            kind = act.get("action")
            target_lbl = act.get("path") or act.get("command") or act.get("text") or act.get("args") or act.get("goal") or act.get("id") or ""
            hooks.emit("step", {"step": step, "max_steps": max_steps, "action": kind, "target": target_lbl, "batch": f"{b_idx + 1}/{len(batch)}" if len(batch) > 1 else ""})

            if kind == "done":
                done_msg = str(act.get("message") or "")
                verified = act.get("verified") or []
                if (not effective_ro and mode == "agent" and not session["edited"] and int(session.get("nudge_no_edit") or 0) < 2
                        and re.search(r"\b(add|edit|update|create|write|modify|fix|change|comment|rename|delete|refactor|insert|append|replace)\b", task, re.I)
                        and not re.search(r"\b(cannot|can't|impossible|not found|failed|no change|already present|already exists)\b", done_msg, re.I)):
                    session["nudge_no_edit"] = int(session.get("nudge_no_edit") or 0) + 1
                    hint_p = sample_file if sample_file != "<exact_file_path>" else "..."
                    batch_outputs.append(
                        f'VERIFIER: No file was edited yet because neither "edit" nor "write" succeeded. '
                        f'Execute {{"action":"edit","path":{json.dumps(hint_p)},"line":1,"insert":"..."}} or {{"action":"write","path":{json.dumps(hint_p)},"content":"..."}} now.'
                    )
                    step_err = True
                    break
                if state.get("verify_enabled", True) and session["edited"] and not session["verified_once"] and not small_local:
                    session["verified_once"] = True
                    passed, fb = verify_before_done(task, done_msg, session, root=base_root, hooks=hooks, provider=state.get("provider", "auto"))
                    if not passed:
                        batch_outputs.append(f"VERIFIER BLOCKED DONE: {fb}\nFix this before replying done.")
                        step_err = True
                        break
                done_hit = {"message": done_msg, "verified": verified}
                break

            raw_p = str(act.get("path") or "").strip()
            if raw_p in _PLACEHOLDER_PATHS:
                step_err = True
                hint_p = sample_file if sample_file != "<exact_file_path>" else "the real filename from the prompt"
                bad_msg = f"ERROR: Do NOT pass placeholder '{raw_p}'. Use '{hint_p}' instead."
                hooks.emit("tool_result", {"step": step, "action": kind, "target": target_lbl, "result": bad_msg})
                batch_outputs.append(bad_msg)
                break

            is_ro_act = _is_read_only_action(act)
            sig = _action_sig(act)
            act_key = json.dumps(act, sort_keys=True, ensure_ascii=False)
            already_read_full = (
                small_local
                and kind == "read"
                and raw_p
                and raw_p.strip("./\\") in session.get("read_files", set())
                and not session.get("edited")
            )
            if len(batch) == 1 and is_ro_act and (sig == last_ro_sig or sig in seen_ro_sigs or already_read_full):
                step_err = True
                batch_outputs.append("RESULT: Already read/inspected this unchanged target. Use the result above and call the next action (edit/write/diagnostics/done).")
                break
            if act_key == last_err_sig:
                step_err = True
                dup_msg = (
                    "ERROR: Duplicate failed action blocked. Earlier edit succeeded — reply {\"action\":\"done\",\"message\":\"Completed edits.\"} now."
                    if session["edited"]
                    else "ERROR: Duplicate failed action blocked — fix the action/arguments or choose a different step."
                )
                audit.append({"ts": time.time(), "step": step, "action": act, "error": True, "duplicate_block": True, "note": dup_msg, "usage": u})
                hooks.emit("tool_result", {"step": step, "action": kind, "target": target_lbl, "result": dup_msg})
                batch_outputs.append(dup_msg)
                break

            if kind != "edit":
                loop_key = (kind, str(target_lbl or "")[:120])
                action_counts[loop_key] = action_counts.get(loop_key, 0) + 1
                if action_counts[loop_key] > 3:
                    step_err = True
                    loop_hits += 1
                    loop_msg = f"ERROR: Infinite-loop guard: '{kind}' on '{target_lbl}' exceeded 3 identical attempts. Choose a different approach or reply 'done'."
                    audit.append({"ts": time.time(), "step": step, "action": act, "error": True, "loop_guard": True, "note": loop_msg, "usage": u})
                    hooks.emit("tool_result", {"step": step, "action": kind, "target": target_lbl, "result": loop_msg})
                    batch_outputs.append(loop_msg)
                    break

            try:
                res = str(tool(act, session=session, hooks=hooks, read_only=effective_ro))
            except Exception as e:
                res = f"ERROR: {e}"

            hooks.emit("tool_result", {"step": step, "action": kind, "target": target_lbl, "result": res[:4000]})
            last_ro_sig = sig if (len(batch) == 1 and is_ro_act) else None

            bad = res.startswith("ERROR:") or "syntax toot gaya" in res
            if kind == "run" and res.startswith("exit code ") and not res.startswith("exit code 0\n"):
                bad = True
            last_err_sig = act_key if bad else None
            hist_res = res
            if not bad and not is_ro_act and not res.startswith("Cancelled:") and res != "user ne mana kiya":
                seen_ro_sigs.clear()
            elif not bad and is_ro_act:
                seen_ro_sigs.add(sig)
            if not bad and small_local and kind in ("edit", "write") and not res.startswith("Cancelled:") and res != "user ne mana kiya":
                hist_res += "\n[Edit applied cleanly. If no more edits remain, reply {\"action\":\"done\",\"message\":\"Completed edit.\"}]"
            elif not bad and small_local and effective_ro and step >= 2 and (kind == "diagnostics" or (kind == "read" and session.get("read_files"))):
                hist_res += "\n[Inspection complete. Reply {\"action\":\"done\",\"message\":\"<concise findings>\"} now.]"
            batch_outputs.append(f"[{kind} {target_lbl}]\n{hist_res}" if len(batch) > 1 else hist_res)
            audit.append({"ts": time.time(), "step": step, "action": act, "error": bad, "usage": u})

            if bad or res == "user ne mana kiya" or res.startswith("Cancelled:"):
                step_err = True
                if not is_ro_act:
                    break

        if done_hit is not None:
            hooks.emit("done", {
                "message": done_hit["message"],
                "verified": done_hit["verified"],
                "edited": sorted(session["edited"]),
                "provider": (u or {}).get("provider", state.get("provider", "auto")),
                "model": (u or {}).get("model", ""),
            })
            print(f"\n🤖 {done_hit['message']}")
            result_summary["status"] = "done"
            result_summary["message"] = done_hit["message"]
            break

        fail_streak = (fail_streak + 1) if step_err else 0
        sep = "\n---\n"
        history.append(f"RESULT: {sep.join(batch_outputs)[:22000]}")
    else:
        hooks.emit("info", {"message": f"{max_steps} step ho gaye, ruk raha hu"})

    if session["orig"]:
        state["last_session"] = session
    audit.append({
        "ts": time.time(),
        "event": "task_end",
        "status": result_summary["status"],
        "role": role_id,
        "provider": last_prov,
        "model": last_model,
        "edited": sorted(session["edited"]),
        "loop_hits": loop_hits,
    })
    write_audit_log(session, audit)
    tot_u = g.usage_summary()
    result_summary["edited"] = sorted(session["edited"])
    result_summary["secs"] = round(time.time() - t0, 1)
    cost_usd = rules_hooks_router.estimate_cost_usd(last_prov, last_model, tot_u.get("prompt", 0), tot_u.get("output", 0))
    if (state.get("features") or {}).get("backgroundAgentsAndArtifacts", True):
        try:
            art = worktree_manager.save_task_artifacts(
                STATE_DIR, f"task-{session['stamp']}", task, result_summary,
                plan=session.get("plan"), diffs=session.get("task_diffs"),
                test_output=session.get("last_run") or "",
            )
            hooks.emit("artifacts_updated", {"artifact": art})
        except Exception:
            pass
    hooks.emit("task_finished", {
        "status": result_summary["status"],
        "secs": result_summary["secs"],
        "edited": result_summary["edited"],
        "tokens": tot_u["prompt"] + tot_u["output"],
        "cost_usd": cost_usd,
    })
    return result_summary


# ---------- CLI Entrypoint ----------
def print_status(root=None):
    base_root = root or ROOT
    ok = len(g.usable_keys())
    u = g.usage_summary()
    print(f"\n📊 Status:")
    print(f"   Workspace : {base_root}")
    print(f"   API Keys  : {ok}/{len(g.STATE['keys'])} active")
    print(f"   Models    : {', '.join(g.STATE['models'][:4])}")
    print(f"   Tokens    : {u['calls']} calls | in={u['prompt']:,} out={u['output']:,} think={u['thoughts']:,}")
    print(f"   BG Tasks  : {len(list_bg_processes())}")
    if os.path.isdir(os.path.join(base_root, ".git")) and shutil.which("git"):
        r = subprocess.run(["git", "status", "--short"], cwd=base_root, capture_output=True, text=True)
        print("   Git status:\n" + (r.stdout.strip() or "(clean)"))


def print_help():
    print("\nCommands:")
    print("  help     -> commands list")
    print("  status   -> keys, models, tokens, bg jobs & git status")
    print("  diff     -> workspace git diff")
    print("  files    -> project files list")
    print("  bg       -> background processes list")
    print("  undo     -> aakhri agent task ke changes wapas kare")
    print("  auto     -> safe writes auto-approve toggle")
    print("  verify   -> post-edit independent verifier toggle")
    print("  model    -> 'model smart' / 'model fast' / 'model <name>' / 'model auto'")
    print("  provider -> 'provider auto|gemini|groq|cerebras|openrouter|pollinations|openai|anthropic|...'")
    print("  providers-> sabhi 20 LLM providers (Free + Paid + Local) dekhein")
    print("  native   -> native function-calling tools toggle")
    print("  mode     -> 'mode agent|plan|ask' switch")
    print("  compact  -> LLM history compression")
    print("  exit     -> bahar jaane ke liye")


def main():
    os.makedirs(ROOT, exist_ok=True)
    if OPTS["web"]:
        import web
        web.serve(ROOT, port=OPTS["port"], open_browser=OPTS["open"])
        return

    g.setup()
    ok_keys = len(g.usable_keys())
    top_models = ", ".join(g.STATE["models"][:3]) or "(none)"
    print(f"Agent folder: {ROOT}")
    print(f"API pool: {ok_keys}/{len(g.STATE['keys'])} keys active | Models: {top_models}")
    print("'help' = commands | Web UI ke liye: python agent.py workspace --web")

    state = {
        "auto_writes": OPTS["auto"],
        "force_smart": OPTS["smart"],
        "verify_enabled": OPTS["verify"],
        "max_steps": OPTS["steps"],
        "provider": OPTS["provider"],
        "native_tools": OPTS["native_tools"],
        "role": OPTS.get("role", "coder"),
        "mode": "agent",
        "temperature": 0.2,
        "max_out": 8192,
        "pin_model": None,
        "last_session": None,
    }
    history = []
    proj_ctx = load_project_context(ROOT)
    hooks = CliHooks()

    if OPTS["task"]:
        res = run_task(OPTS["task"], history, proj_ctx, state, hooks=hooks, root=ROOT)
        print(f"\n⏱ Task finished ({res['status']}) in {res['secs']}s | Edited: {len(res['edited'])} file(s)")
        return

    while True:
        try:
            raw = input("\n> ").strip()
        except (KeyboardInterrupt, EOFError):
            break
        if not raw:
            continue
        cmd = raw.lower().lstrip("/")
        if cmd in ("exit", "quit"):
            break
        if cmd == "help":
            print_help()
        elif cmd == "status":
            print_status(ROOT)
        elif cmd == "files":
            print("\n".join(iter_files(".", root=ROOT)) or "(khali folder)")
        elif cmd == "diff":
            print(tool({"action": "git", "args": "diff"}, session={"root": ROOT}, hooks=hooks))
        elif cmd == "bg":
            print(tool({"action": "list_bg"}, session={"root": ROOT}, hooks=hooks))
        elif cmd == "undo":
            for ln in undo_last(state, root=ROOT):
                print(ln)
            proj_ctx = load_project_context(ROOT)
        elif cmd == "auto":
            state["auto_writes"] = not state["auto_writes"]
            print(f"Safe-write auto-approve: {'ON' if state['auto_writes'] else 'OFF'}")
        elif cmd == "verify":
            state["verify_enabled"] = not state["verify_enabled"]
            print(f"Independent verifier: {'ON' if state['verify_enabled'] else 'OFF'}")
        elif cmd == "compact":
            history[:] = compact_history(history, hooks=hooks)
            proj_ctx = load_project_context(ROOT)
        elif cmd == "native":
            state["native_tools"] = not state.get("native_tools", False)
            print(f"Native function-calling tools: {'ON' if state['native_tools'] else 'OFF'}")
        elif cmd.startswith("mode"):
            arg = raw.split(None, 1)[1].strip().lower() if len(raw.split(None, 1)) > 1 else ""
            if arg in ("agent", "plan", "ask"):
                state["mode"] = arg
                print(f"Mode -> {arg.upper()}")
            else:
                print(f"Current mode={state.get('mode', 'agent')} (use: mode agent | mode plan | mode ask)")
        elif cmd == "providers":
            for p in providers.list_providers_status():
                tag = "✔" if p["ready"] else "·"
                free_tag = " [FREE]" if p.get("free") else ""
                print(f"  {tag} {p['id']:13s} ({p['name']}){free_tag} | keys={p['active_keys']} | models={', '.join(p['fast_models'][:2]) or '-'}")
        elif cmd.startswith("provider"):
            arg = raw.split(None, 1)[1].strip().lower() if len(raw.split(None, 1)) > 1 else ""
            if not arg:
                print(f"Provider={state.get('provider', 'auto')}")
            elif arg == "auto" or arg in providers.PROVIDER_SPECS:
                state["provider"] = arg
                if arg != "auto":
                    state["pin_model"] = None
                print(f"Active provider -> {arg}")
            else:
                print(f"Unknown provider '{arg}'. Try: auto, {', '.join(providers.AUTO_ORDER)}")
        elif cmd.startswith("model"):
            arg = raw.split(None, 1)[1].strip() if len(raw.split(None, 1)) > 1 else ""
            if not arg:
                print(f"Tier={'smart' if state['force_smart'] else 'fast'} | Pin={state['pin_model'] or 'auto'}")
            elif arg == "smart":
                state["force_smart"], state["pin_model"] = True, None
                print("Model tier -> SMART (complex tasks)")
            elif arg in ("fast", "auto"):
                state["force_smart"], state["pin_model"] = False, None
                print("Model tier -> FAST + auto-escalation")
            else:
                state["pin_model"] = arg
                print(f"Pinned model -> {arg}")
        else:
            try:
                res = run_task(raw, history, proj_ctx, state, hooks=hooks, root=ROOT)
                tot_u = g.usage_summary()
                print(f"\n⏱ Done in {res['secs']}s | Edited: {len(res['edited'])} file(s) | Total session tokens: {tot_u['prompt'] + tot_u['output']:,}")
                proj_ctx = load_project_context(ROOT)
            except KeyboardInterrupt:
                print("\n⛔ Task cancel kiya.")


if __name__ == "__main__":
    main()
