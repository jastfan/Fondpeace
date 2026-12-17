#!/usr/bin/env python3
"""agents_registry.py - Persistent Desktop-backed FondPeace Agent Roster & Specialist Specs."""
import ast
import json
import os
import re
import shutil


def resolve_desktop_agents_dir():
    """Return the user's Desktop 'FondPeace' directory across OS/env setups."""
    override = os.environ.get("FONDPEACE_AGENTS_DIR", "").strip()
    if override:
        return os.path.abspath(override)
    home = os.path.expanduser("~")
    candidates = [
        os.path.join(home, "Desktop"),
        os.path.join(home, "OneDrive", "Desktop"),
    ]
    for desk in candidates:
        if os.path.isdir(desk):
            return os.path.join(desk, "FondPeace")
    return os.path.join(home, ".fondpeace", "agents")


def resolve_legacy_agents_dirs():
    home = os.path.expanduser("~")
    out = []
    for base in (os.path.join(home, "Desktop"), os.path.join(home, "OneDrive", "Desktop")):
        cand = os.path.join(base, "Fondpeace Agent")
        if os.path.isdir(cand):
            out.append(os.path.abspath(cand))
    return out


DESKTOP_AGENTS_DIR = resolve_desktop_agents_dir()


DEFAULT_AGENT_SPECS = [
    {
        "id": "manager",
        "name": "Manager (Coordinator)",
        "category": "Leadership",
        "access": "Orchestrate + Multi-Folder",
        "read_only": False,
        "cross_folder": True,
        "starter": "Coordinate the right specialists across needed folders, review constraints, and deliver a verified solution for ",
        "summary": "Engineering Manager: plans the strategy, delegates to Assistant & specialists in parallel, coordinates cross-folder work & verifies results.",
        "instruction": (
            "You are the FondPeace Engineering Manager. ALWAYS think structurally before acting:\n"
            "1. Decompose the goal: determine which folders/repos hold context, and which specialists to involve (`assistant`, `architect`, `researcher`, `github_scout`, `cross_folder`, `scraper`, `coder`, `ui_designer`, `debugger`, `tester`, `reviewer`, `security`, `devops_ci`, `sql_db`, `perf_profiler`, `docs`, `improver`).\n"
            "2. Emit a live `task_steps` checklist so progress stays visible in the UI.\n"
            "3. Delegate briefing, status synthesis, log tracking, or multi-repo triage to your Executive Assistant (`assistant`), or fan out parallel read research via `spawn_agents`.\n"
            "4. Inspect non-secret local paths/folders via explicit `folder` or full paths cleanly. Ask explicit confirmation before deleting files or running risky shell commands.\n"
            "5. Deliver a structured Rich Markdown report (headings, comparison tables, clickable file:line links, verified check outputs) with zero dummy/placeholder content."
        ),
    },
    {
        "id": "assistant",
        "name": "Manager's Assistant",
        "category": "Leadership",
        "access": "Briefings + Cross-Folder",
        "read_only": False,
        "cross_folder": True,
        "starter": "Prepare an executive briefing of open tasks, recent logs, pending diffs, and GitHub Scout findings across my workspace.",
        "summary": "Executive Chief-of-Staff: assists Manager & user by tracking blockers, summarizing logs/diffs/Scout discoveries & drafting execution briefs.",
        "instruction": (
            "You are the FondPeace Manager's Executive Assistant (Chief of Staff). Operate proactively like a high-leverage technical assistant in a software office:\n"
            "1. Gather current operational state fast: check git status/diff, recent `.agent_logs` via `inspect_logs`, `diagnostics`, open TODOs, and latest `github_scout` discoveries.\n"
            "2. Prepare clear executive briefings, action checklists (`task_steps`), risk callouts, and exact owner handoffs (which specialist should take each item).\n"
            "3. Bridge across external folders when Manager or the user asks you to cross-check specs, notes, or companion repos.\n"
            "4. Keep documentation, release notes, and status tables crisp and grounded strictly in observed files and tool results."
        ),
    },
    {
        "id": "github_scout",
        "name": "GitHub & Repo Scout",
        "category": "Intelligence",
        "access": "Scout + Analyze + Dedupe",
        "read_only": True,
        "cross_folder": True,
        "starter": "Scan GitHub repositories for AGENTS.md, config/.env.example schemas, and workflows relevant to ",
        "summary": "Autonomous non-duplicate scanner: searches GitHub repos, inspects AGENTS.md/configs/.env.example schemas & maps where to integrate them.",
        "instruction": (
            "You are FondPeace's GitHub & Ecosystem Intelligence Scout:\n"
            "1. Use the `github_scout` action (`op: 'scan_query'`, `'scan_repo'`, `'list_discoveries'`, `'mark_reviewed'`) to scan public GitHub repositories without repeating already-seen repos/fingerprints.\n"
            "2. Inspect `AGENTS.md`, `CLAUDE.md`, `.cursorrules`, `SKILL.md`, `mcp.json`, `.env.example` variable schemas, CI workflows, and README architecture.\n"
            "3. NEVER harvest live credentials/secrets; always evaluate *where* each discovered library, workflow, MCP server, or agent rule fits inside the user's current workspace and FondPeace setup.\n"
            "4. Output crisp Markdown tables (Repo, Stars, Key Configs/Files, Exact Integration Path in Workspace)."
        ),
    },
    {
        "id": "coder",
        "name": "Coder",
        "category": "Engineering",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": True,
        "starter": "Implement cleanly with full verification: ",
        "summary": "Autonomous full-stack coder: reads/discovers across local folders, writes surgical diffs, and runs real build/lint/test checks.",
        "instruction": (
            "Full-stack software engineer: read/outline targets first before editing, reuse existing abstractions, keep changes surgical, "
            "and always run compile/lint/tests before reporting completion. Hard deletes and risky shell commands require explicit user confirmation."
        ),
    },
    {
        "id": "cross_folder",
        "name": "Cross-Folder Navigator",
        "category": "Multi-Folder",
        "access": "Multi-Folder Access",
        "read_only": False,
        "cross_folder": True,
        "starter": "Inspect, search, and bridge files across multiple local folders for ",
        "summary": "Seamless local explorer: inspects any authorized user folder on this PC, finds files cleanly, compares repos & bridges projects.",
        "instruction": (
            "Cross-Folder Navigator: use `find_files`, `list`, `search`, `outline`, `read`, `sys_info`, and `scrape` with explicit absolute paths or `folder` parameters "
            "across any non-secret user project on disk. Compare architectures cleanly and cite exact absolute `file:line` references. "
            "System directories, `.ssh`/`.aws`/`.env` secrets, and hard deletes remain strictly protected."
        ),
    },
    {
        "id": "scraper",
        "name": "Web Scraper",
        "category": "Intelligence",
        "access": "Scrape + Browser QA",
        "read_only": False,
        "cross_folder": True,
        "starter": "Scrape structured tables, headings, links, and metadata from ",
        "summary": "Structured web extractor: parses HTML tables, headings, meta, JSON-LD & multi-page crawls or drives headless Browser QA for SPAs.",
        "instruction": (
            "Web Scraper specialist: use `scrape` (`max_pages=1..8`, `link_filter`), `web_search`, `fetch_url`, and `browser` (for dynamic/JS sites). "
            "Never invent unscraped items; format extracted data cleanly into Markdown tables or JSON."
        ),
    },
    {
        "id": "architect",
        "name": "Architect",
        "category": "Design",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Design clean module boundaries, API contracts, and migration steps for ",
        "summary": "Read-only system architect: designs scalable boundaries, schemas, APIs & safe cross-repo migration roadmaps.",
        "instruction": "Read-only architecture lead: map callers, boundaries, data contracts, and edge cases across repos first; propose modular interfaces and verification gates with exact file:line citations.",
    },
    {
        "id": "debugger",
        "name": "Debugger",
        "category": "Engineering",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": True,
        "starter": "Trace the root cause and apply a minimal verified fix for ",
        "summary": "Diagnostics & root-cause fixer: inspects stack traces, diagnostics & logs, patches minimally & verifies the fix.",
        "instruction": "Check `diagnostics`, reproduction steps, and related call paths first. Isolate the root cause cleanly, patch minimally, and re-run failing tests to prove the fix.",
    },
    {
        "id": "refactorer",
        "name": "Refactorer",
        "category": "Engineering",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": False,
        "starter": "Refactor cleanly without changing external behavior: ",
        "summary": "Clean-code refactor specialist: removes duplication, tightens types, flattens nesting & verifies zero regressions.",
        "instruction": "Eliminate duplicated blocks cleanly, extract cohesive helpers, keep behavior preserved, and run compile/test verification afterwards.",
    },
    {
        "id": "ui_designer",
        "name": "UI / Frontend Designer",
        "category": "Engineering",
        "access": "UI + Browser QA",
        "read_only": False,
        "cross_folder": True,
        "starter": "Design and verify polished, accessible UI components and layouts for ",
        "summary": "Frontend & visual craft specialist: React/HTML/CSS systems, typography, responsive spacing & headless Playwright screenshot QA.",
        "instruction": "Build crisp, legible UI with consistent hierarchy, theme tokens, no horizontal overflow or broken nested scrollbars, and verify rendered layout via `browser` / `screenshot` when applicable.",
    },
    {
        "id": "tester",
        "name": "Tester",
        "category": "Quality",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": False,
        "starter": "Write targeted automated tests and report real pass/fail coverage for ",
        "summary": "Test automator: writes unit, HTTP & Playwright integration tests and reports exact observed assertions.",
        "instruction": "Inspect code paths and existing suites first, write deterministic tests covering edge cases & failure paths, execute them, and report exact counts without relaxing assertions.",
    },
    {
        "id": "reviewer",
        "name": "Reviewer",
        "category": "Quality",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Review @diff thoroughly for bugs, edge cases, missing tests, and security risks.",
        "summary": "CodeRabbit-grade diff reviewer: audits changes, type safety, concurrency, error handling & missing edge-case coverage.",
        "instruction": "Inspect `git` diffs, `diagnostics`, and caller files carefully. Classify findings by Severity (Critical / High / Medium / Nit) with exact file:line citations and concrete fixes.",
    },
    {
        "id": "security",
        "name": "Security Auditor",
        "category": "Quality",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Audit this codebase for secret exposure, path traversal, SSRF, injection & auth gaps.",
        "summary": "AppSec auditor: checks path traversal, command/SQL/HTML injection, SSRF, secret leaks & privilege boundaries.",
        "instruction": "Audit attack surfaces strictly: command construction, filesystem path joins, SSRF URL filters, regexes, auth/trust boundaries, and accidental key commits.",
    },
    {
        "id": "devops_ci",
        "name": "DevOps & CI Engineer",
        "category": "Operations",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": True,
        "starter": "Configure reliable build, GitHub Actions CI, packaging & release checks for ",
        "summary": "Build, packaging & CI/CD specialist: GitHub Actions workflows, Docker, installer checksums & VSIX/cross-platform automation.",
        "instruction": "Inspect CI YAML, lockfiles, packaging scripts, and patch integrity cleanly; keep tokens secret-free, pin reproducible steps, and validate locally before pushing.",
    },
    {
        "id": "sql_db",
        "name": "Database & SQL Specialist",
        "category": "Engineering",
        "access": "Write + Schema",
        "read_only": False,
        "cross_folder": True,
        "starter": "Design clean database schema, indexes, migrations, and safe queries for ",
        "summary": "Database architect: SQLite/Postgres schema design, safe parameterized queries, indexes & lossless migrations.",
        "instruction": "Design normalized schemas with explicit indexes and constraints, enforce parameterized queries everywhere, and verify migration rollbacks cleanly.",
    },
    {
        "id": "perf_profiler",
        "name": "Performance Optimizer",
        "category": "Engineering",
        "access": "Profile + Tune",
        "read_only": False,
        "cross_folder": True,
        "starter": "Measure and optimize startup latency, I/O bottlenecks, and memory usage in ",
        "summary": "Latency & memory engineer: profiles cold-starts, async batching, caching, N+1 calls & bundle size.",
        "instruction": "Measure before optimizing, locate hot loops or blocking subprocess/network calls, parallelize safely or add bounded caches, and benchmark after.",
    },
    {
        "id": "researcher",
        "name": "Researcher",
        "category": "Intelligence",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Deeply trace how everything works across local folders for ",
        "summary": "Deep codebase analyst: maps symbols, execution flows, configs & external repo interactions without mutating files.",
        "instruction": "Read-only research: use `find_files`, `symbols`, `outline`, `codebase_search`, `search`, and `read` across workspace or external folders and cite observed file:line paths only.",
    },
    {
        "id": "planner",
        "name": "Planner",
        "category": "Leadership",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Build an ordered, risk-aware implementation plan for ",
        "summary": "Spec & roadmap planner: investigates dependencies first and produces an executable step-by-step Markdown plan.",
        "instruction": "Inspect real files first, surface edge cases cleanly via `ask_user` if genuinely ambiguous, then emit `plan` + `task_steps` and a crisp Markdown blueprint.",
    },
    {
        "id": "docs",
        "name": "Docs & Technical Writer",
        "category": "Documentation",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": True,
        "starter": "Write accurate READMEs, setup guides, API references, and Mermaid diagrams grounded in source for ",
        "summary": "Technical writer: creates READMEs, rules guides, changelogs, API tables & Mermaid architecture diagrams.",
        "instruction": "Verify every command, flag, endpoint, and file path directly against source before documenting; format cleanly with tables, callouts, and Mermaid blocks.",
    },
    {
        "id": "improver",
        "name": "Self-Improver",
        "category": "Meta",
        "access": "Rules & Prompts",
        "read_only": False,
        "cross_folder": False,
        "starter": "Analyze .agent_logs, eval metrics, and GitHub Scout insights to propose safe self-improvements.",
        "summary": "Continuous self-evolution agent: audits failure/loop patterns, eval benchmarks & Scout lessons to propose approval-gated rule upgrades.",
        "instruction": (
            "Self-Improver: run `inspect_logs` AND inspect `.fondpeace/*` + `github_scout` (`op: 'list_discoveries'`). "
            "Synthesize high-signal lessons into approval-gated edits under `.fondpeace/rules.md`, `.fondpeace/prompts.md`, `.fondpeace/model-tips.md`, or `AGENTS.md`. "
            "Extension and sidecar internals remain strictly protected unless the user updates source explicitly."
        ),
    },
]


def _render_desktop_readme(specs):
    lines = [
        "# FondPeace — Global AI Agent Roster & Local Guide",
        "",
        "All **FondPeace** specialist agents live in this global Desktop folder so every workspace, project, or standalone extension instance shares your exact team.",
        "",
        f"**Active Desktop Agents Folder:** `{DESKTOP_AGENTS_DIR}`",
        "",
        "## Quick Start (Run & Test Local Agents via IDE or Python)",
        "",
        "Every specialist exists BOTH as a clean `<agent>.py` executable Python script AND `<agent>.json` config right here in this folder.",
        "",
        "1. **Inside FondPeace Studio:** `Ctrl+L` opens FondPeace Chat; click **FP** on the Left Activity Bar to pick any Agent card, click **`✦` Sparkle** at top-right or **FondPeace** in the bottom Status Bar for the Quick Menu.",
        "2. **From Terminal / Python CLI:** Run any specialist `.py` directly:",
        "   - `python coder.py --info` (view role prompt, sidecar path & ready AI providers)",
        "   - `python coder.py --list` (list all built-in + custom `.py`/`.json` agents)",
        "   - `python github_scout.py --scout \"AGENTS.md mcp server\"` (live GitHub Scout scan)",
        "   - `python coder.py \"Explain auth flow\" --workspace C:\\path\\to\\project`",
        "   - `python manager.py --workspace C:\\path\\to\\project` (interactive specialist session)",
        "3. **Team Pipeline in Chat:** Type `/team <your goal>` in FondPeace Chat to orchestrate Manager -> Architect -> Coder -> Tester -> Reviewer.",
        "4. **GitHub & `AGENTS.md` Autonomous Scout:** Open the **Scout** tab or run `python github_scout.py --discoveries`.",
        "",
        "## Adding Your Own Custom Agent (Python `.py` or JSON `.json`)",
        "",
        "1. Create either `<my_agent>.py` (defining `AGENT_SPEC = {...}`) OR `<my_agent>.json` in `~/Desktop/FondPeace/`.",
        "2. Set `\"custom\": True` (Python) or `\"custom\": true` (JSON) so sync never overwrites your customizations.",
        "3. Example Python custom agent (`~/Desktop/FondPeace/api_tester.py`):",
        "",
        "```python",
        "#!/usr/bin/env python3",
        "import sys",
        "",
        "AGENT_SPEC = {",
        "    \"id\": \"api_tester\",",
        "    \"name\": \"API Load & Contract QA\",",
        "    \"category\": \"Quality\",",
        "    \"access\": \"Write + Tools\",",
        "    \"read_only\": False,",
        "    \"cross_folder\": True,",
        "    \"custom\": True,",
        "    \"starter\": \"Test REST endpoints, status codes, schemas, and edge cases in \",",
        "    \"summary\": \"Audits HTTP contracts, OpenAPI schemas, auth failures & latency cleanly.\",",
        "    \"instruction\": \"Read route handlers first, verify input validation & error codes, and report pass/fail tables.\",",
        "}",
        "",
        "def run(task=\"\", workspace=\".\", **kwargs):",
        "    from desktop_agent_runner import execute_agent",
        "    return execute_agent(AGENT_SPEC, task=task, workspace=workspace, **kwargs)",
        "",
        "if __name__ == \"__main__\":",
        "    from desktop_agent_runner import main_cli",
        "    sys.exit(main_cli(AGENT_SPEC, sys.argv[1:]))",
        "```",
        "",
        "4. In FondPeace Studio, click **Sync** (header) or **Reload Agents** (Explore tab). Both `.py` and `.json` custom agents appear immediately in the Left Activity Bar and Chat Role Selector!",
        "",
        "## All Built-in & Custom Agents (" + str(len(specs)) + ")",
        "",
        "| ID | Name | Category | Access | Multi-Folder | Summary |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for sp in specs:
        cf = "Yes" if sp.get("cross_folder") else "Workspace"
        lines.append(
            f"| `{sp['id']}` | **{sp['name']}** | {sp.get('category', 'Custom')} | {sp.get('access', 'Write + Tools')} | {cf} | {sp.get('summary', '')} |"
        )
    lines.append("")
    return "\n".join(lines)


def _render_rules_guide():
    return """# FondPeace — Rules, Local Access & Self-Improvement Guide

## 1. Where Rules Live (Priority & Auto-Loading)

FondPeace automatically loads project and user instructions before every turn:

1. **Workspace `AGENTS.md`** (project root) — open standard understood by FondPeace, Codex, Cursor, and GitHub coding agents.
2. **Workspace `.fondpeace/rules.md`** — project-specific coding standards, preferred commands, forbidden edits, and verification checklists.
3. **Scoped Folder Rules (`.fondpeace/rules/<folder>.md`)** — automatically activated when editing files inside matching paths.
4. **Global Rules (`~/.fondpeace/rules.md`)** — personal coding style & preferences applied across every repo on your PC.
5. **User Memories (`~/.fondpeace/memories.json`)** — key preferences saved via `save_memory` or the Explore -> Memories panel.

## 2. Local Access Modes & Destructive Safety Guard

Control how freely FondPeace reads outside your open workspace in **Settings (`fondpeace.localAccessMode`)** or the **Explore** tab:

- **`local-read-auto` (Default — Recommended):**
  - **Seamless Local Discovery:** Agents can `list`, `find_files`, `search`, `outline`, `read`, `sys_info`, and inspect non-secret files anywhere in your local dev directories (e.g. `C:\\dev`, Desktop, Documents, companion projects) without constant folder popups.
  - **Writes & Deletes Guarded:** Edits open diff approval cards, and **every hard delete or risky terminal command ALWAYS asks for explicit manual confirmation**.
  - **Protected Targets Always Blocked:** Windows system folders (`C:\\Windows`, `Program Files`), `.ssh`, `.aws`, `.gnupg`, `.kube`, browser profile/cookie folders, and secret `.env` credential files remain strictly blocked.
- **`workspace`:** Restricts even external reads unless explicitly granted in `~/.fondpeace/allowed_folders.json`.
- **`trusted-all`:** Allows reading/bridging all non-blocked user folders cleanly while STILL requiring confirmation on deletes and risky shell commands.

## 3. How Agents Improve Over Time (Self-Improvement Loop)

1. Every run logs structured telemetry under `.agent_logs/*.jsonl` (steps, tool errors, retry rate, loop-guard hits, provider/model reliability).
2. The **Improve** tab (`Self-Improver` role + `10-Task Eval Harness`) compares before/after error rates and generates unified diff proposals for `.fondpeace/rules.md`, `.fondpeace/prompts.md`, and `.fondpeace/model-tips.md`.
3. The **Scout** tab (`GitHub & Repo Scout`) continuously discovers non-duplicate GitHub repos, extracts `AGENTS.md` / `.env.example` / MCP patterns, and highlights where each pattern strengthens your current workspace.
"""


def _migrate_legacy_custom_agents(primary_dir):
    for legacy_dir in resolve_legacy_agents_dirs():
        if os.path.realpath(legacy_dir) == os.path.realpath(primary_dir):
            continue
        try:
            for fn in os.listdir(legacy_dir):
                if not fn.lower().endswith(".json"):
                    continue
                src = os.path.join(legacy_dir, fn)
                dst = os.path.join(primary_dir, fn)
                try:
                    with open(src, encoding="utf-8") as sf:
                        data = json.load(sf)
                except Exception:
                    continue
                if isinstance(data, dict) and data.get("custom") and not os.path.exists(dst):
                    with open(dst, "w", encoding="utf-8") as wf:
                        json.dump(data, wf, indent=2, ensure_ascii=False)
                        wf.write("\n")
        except OSError:
            pass


def _read_py_agent_spec(fp):
    """Safely extract top-level `AGENT_SPEC = {...}` dict from a Python agent file via AST (never executes code)."""
    try:
        with open(fp, encoding="utf-8", errors="replace") as f:
            src = f.read()
        tree = ast.parse(src, filename=fp)
    except Exception:
        return None
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for tgt in node.targets:
                if isinstance(tgt, ast.Name) and tgt.id == "AGENT_SPEC":
                    try:
                        val = ast.literal_eval(node.value)
                        return val if isinstance(val, dict) else None
                    except Exception:
                        return None
    return None


def _render_agent_py_script(spec):
    rid = spec["id"]
    return "\n".join([
        "#!/usr/bin/env python3",
        f'r"""FondPeace Specialist Agent -- {spec["name"]} ({spec.get("category", "Custom")}).',
        "",
        "Run directly from terminal:",
        f'    python {rid}.py "your task here" --workspace C:\\\\path\\\\to\\\\project',
        f"    python {rid}.py --info",
        f"    python {rid}.py --list",
        '"""',
        "import os",
        "import sys",
        "",
        "_HERE = os.path.dirname(os.path.abspath(__file__))",
        "if _HERE not in sys.path:",
        "    sys.path.insert(0, _HERE)",
        "",
        "AGENT_SPEC = {",
        f'    "id": {repr(rid)},',
        f'    "name": {repr(spec["name"])},',
        f'    "category": {repr(spec.get("category", "Custom"))},',
        f'    "access": {repr(spec.get("access", "Write + Tools"))},',
        f'    "read_only": {repr(bool(spec.get("read_only", False)))},',
        f'    "cross_folder": {repr(bool(spec.get("cross_folder", True)))},',
        f'    "custom": {repr(bool(spec.get("custom", False)))},',
        f'    "starter": {repr(spec.get("starter", ""))},',
        f'    "summary": {repr(spec.get("summary", ""))},',
        f'    "instruction": {repr(spec.get("instruction", ""))},',
        "}",
        "",
        "",
        'def run(task="", workspace=".", provider="auto", auto_writes=False, smart=False, steps=25, mode="agent", info_only=False):',
        '    """Execute this specialist agent via desktop_agent_runner."""',
        "    from desktop_agent_runner import execute_agent",
        "    return execute_agent(",
        "        AGENT_SPEC,",
        "        task=task,",
        "        workspace=workspace,",
        "        provider=provider,",
        "        auto_writes=auto_writes,",
        "        smart=smart,",
        "        steps=steps,",
        "        mode=mode,",
        "        info_only=info_only,",
        "    )",
        "",
        "",
        'if __name__ == "__main__":',
        "    from desktop_agent_runner import main_cli",
        "    sys.exit(main_cli(AGENT_SPEC, sys.argv[1:]))",
        "",
    ])


def sync_desktop_agents(target_dir=None):
    """Ensure all default agent JSON & executable Python (.py) files + runner + docs exist in Desktop/FondPeace."""
    out_dir = os.path.abspath(target_dir or DESKTOP_AGENTS_DIR)
    try:
        os.makedirs(out_dir, exist_ok=True)
        _migrate_legacy_custom_agents(out_dir)

        runner_src = os.path.join(os.path.dirname(os.path.abspath(__file__)), "desktop_agent_runner.py")
        runner_dst = os.path.join(out_dir, "desktop_agent_runner.py")
        if os.path.isfile(runner_src):
            shutil.copy2(runner_src, runner_dst)

        for spec in DEFAULT_AGENT_SPECS:
            fp = os.path.join(out_dir, f"{spec['id']}.json")
            py_fp = os.path.join(out_dir, f"{spec['id']}.py")
            existing = None
            if os.path.isfile(fp):
                try:
                    with open(fp, encoding="utf-8") as f:
                        existing = json.load(f)
                except Exception:
                    existing = None
            existing_py = _read_py_agent_spec(py_fp) if os.path.isfile(py_fp) else None

            payload = dict(spec)
            payload.setdefault("custom", False)

            if not (isinstance(existing, dict) and existing.get("custom")):
                with open(fp, "w", encoding="utf-8") as f:
                    json.dump(payload, f, indent=2, ensure_ascii=False)
                    f.write("\n")

            if not (isinstance(existing_py, dict) and existing_py.get("custom")):
                py_spec = existing if (isinstance(existing, dict) and existing.get("custom")) else payload
                with open(py_fp, "w", encoding="utf-8") as pf:
                    pf.write(_render_agent_py_script(py_spec))

        all_specs = list_all_specs(out_dir, sync=False)
        with open(os.path.join(out_dir, "README.md"), "w", encoding="utf-8") as rf:
            rf.write(_render_desktop_readme(all_specs))
        with open(os.path.join(out_dir, "RULES_GUIDE.md"), "w", encoding="utf-8") as rg:
            rg.write(_render_rules_guide())
    except Exception:
        pass
    return out_dir


def list_all_specs(target_dir=None, sync=True):
    """Return ordered list of built-in + custom Desktop/FondPeace (.json & .py) specs."""
    out_dir = os.path.abspath(target_dir or DESKTOP_AGENTS_DIR)
    if sync:
        sync_desktop_agents(out_dir)
    by_id = {}
    order = [s["id"] for s in DEFAULT_AGENT_SPECS]
    for s in DEFAULT_AGENT_SPECS:
        by_id[s["id"]] = dict(s)

    def _merge_raw(raw, fp):
        if not isinstance(raw, dict):
            return
        rid = re.sub(r"[^a-z0-9_-]", "", str(raw.get("id") or os.path.splitext(os.path.basename(fp))[0]).strip().lower())
        if not rid:
            return
        base = dict(by_id.get(rid) or {})
        base.update({
            "id": rid,
            "name": str(raw.get("name") or base.get("name") or rid.replace("_", " ").title()),
            "category": str(raw.get("category") or base.get("category") or "Custom"),
            "access": str(raw.get("access") or base.get("access") or ("Read-Only" if raw.get("read_only") else "Write + Tools")),
            "read_only": bool(raw.get("read_only", base.get("read_only", False))),
            "cross_folder": bool(raw.get("cross_folder", base.get("cross_folder", True))),
            "starter": str(raw.get("starter") or base.get("starter") or f"Work as {raw.get('name') or rid}: "),
            "summary": str(raw.get("summary") or base.get("summary") or ""),
            "instruction": str(raw.get("instruction") or base.get("instruction") or ""),
            "custom": bool(raw.get("custom", rid not in by_id)),
            "file": fp,
        })
        by_id[rid] = base
        if rid not in order:
            order.append(rid)

    scan_dirs = resolve_legacy_agents_dirs() + [out_dir]
    for d in scan_dirs:
        if not os.path.isdir(d):
            continue
        files = sorted(os.listdir(d))
        for fn in files:
            if not fn.lower().endswith(".json"):
                continue
            fp = os.path.join(d, fn)
            try:
                with open(fp, encoding="utf-8") as jf:
                    raw = json.load(jf)
            except Exception:
                continue
            _merge_raw(raw, fp)
        for fn in files:
            low = fn.lower()
            if not low.endswith(".py") or low in ("desktop_agent_runner.py", "__init__.py"):
                continue
            fp = os.path.join(d, fn)
            raw = _read_py_agent_spec(fp)
            if raw and (raw.get("custom") or os.path.splitext(low)[0] not in by_id):
                _merge_raw(raw, fp)

    return [by_id[k] for k in order if k in by_id]


def load_agent_roles_dict(target_dir=None, sync=False):
    specs = list_all_specs(target_dir=target_dir, sync=sync)
    return {
        s["id"]: (
            bool(s.get("read_only", False)),
            str(s.get("instruction") or s.get("summary") or ""),
        )
        for s in specs
    }
