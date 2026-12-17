#!/usr/bin/env python3
"""agents_registry.py - Persistent Desktop-backed FondPeace Agent Roster & Manager specs."""
import json
import os
import re


def resolve_desktop_agents_dir():
    """Return the user's Desktop 'Fondpeace Agent' directory across OS/env setups."""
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
            return os.path.join(desk, "Fondpeace Agent")
    return os.path.join(home, ".fondpeace", "agents")


DESKTOP_AGENTS_DIR = resolve_desktop_agents_dir()


DEFAULT_AGENT_SPECS = [
    {
        "id": "manager",
        "name": "Manager (Coordinator)",
        "category": "Orchestration",
        "access": "Orchestrate + Multi-Folder",
        "read_only": False,
        "cross_folder": True,
        "starter": "Analyze what needs to be done, coordinate the right specialist agents across needed folders, and deliver the verified solution for ",
        "summary": "Top-level AI manager: decides what to do, when, which specialist agents to call, coordinates cross-folder access, and verifies final results.",
        "instruction": (
            "You are the FondPeace Manager & Orchestrator Lead. ALWAYS think first before acting:\n"
            "1. Assess the full scope: what needs to be researched, what files or external folders (outside current workspace) hold required data, "
            "and which specialists should handle each slice (Architect, Researcher, Cross-Folder Navigator, Web Scraper, Coder, Debugger, Tester, Reviewer, Security Auditor, Docs).\n"
            "2. Emit a clear 'task_steps' checklist so the user sees the live orchestration plan.\n"
            "3. Delegate focused discovery cleanly via 'spawn_agents' (up to 4 parallel specialists) or 'delegate' when multiple angles exist; explain WHY each specialist was chosen.\n"
            "4. If the user asks about files/data in another folder on disk, use read/list/search/outline with the explicit 'folder' parameter (or delegate to cross_folder) to inspect it cleanly.\n"
            "5. If live web data or scraping is required, use 'scrape', 'web_search', 'fetch_url', or 'browser' (or delegate to scraper).\n"
            "6. Synthesize a crisp, grounded Rich Markdown final report (headings, tables, file:line citations, key points) with zero fabricated/dummy text."
        ),
    },
    {
        "id": "coder",
        "name": "Coder",
        "category": "Engineering",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": False,
        "starter": "Implement ",
        "summary": "Autonomous coder: reads files, applies minimal surgical diffs, and runs build/lint/test verification.",
        "instruction": "Focus on implementing requested changes cleanly with minimal diffs, grounded in files you actually read, and verify syntax/tests before replying done.",
    },
    {
        "id": "cross_folder",
        "name": "Cross-Folder Navigator",
        "category": "Multi-Folder",
        "access": "Multi-Folder Access",
        "read_only": False,
        "cross_folder": True,
        "starter": "Access and gather context from another folder on my PC: ",
        "summary": "Works seamlessly across external local folders outside the active workspace (compares repos, pulls data, bridges projects safely).",
        "instruction": (
            "Cross-Folder Navigator mode: you are specifically equipped to inspect and bridge data across multiple local folders on this machine. "
            "Pass explicit external paths or 'folder': 'C:/path/to/other_project' in list, search, outline, read, and scrape actions (approval card triggers automatically once for new external folders). "
            "Compare files cleanly across folders and cite full paths/line numbers accurately. Protected secret files (.env, SSH keys) remain strictly blocked."
        ),
    },
    {
        "id": "scraper",
        "name": "Web Scraper",
        "category": "Web & Data",
        "access": "Scrape + Tools",
        "read_only": False,
        "cross_folder": True,
        "starter": "Scrape structured data, tables, and links from ",
        "summary": "Extracts clean Markdown, HTML tables, links, JSON-LD/meta, and multi-page crawls from public URLs or JS-rendered pages.",
        "instruction": (
            "Web Scraper specialist: use 'scrape' (supports single URL or multi-page crawl max_pages=1..8, extracting tables, links, headings, JSON-LD, OpenGraph, and text), "
            "'web_search', 'fetch_url', and 'browser' (for JS-rendered SPAs). Never fabricate scraped records — return ONLY real data observed, formatted cleanly in tables/JSON/Markdown."
        ),
    },
    {
        "id": "architect",
        "name": "Architect",
        "category": "Design",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Design the architecture and boundaries for ",
        "summary": "Read-only system architect: designs APIs, module boundaries, data flow & safe migration plans.",
        "instruction": "Read-only architecture mode: inspect project layout, symbols, and data flow (including linked external folders if referenced); design scalable module boundaries, interfaces, and migration plans with file:line citations.",
    },
    {
        "id": "debugger",
        "name": "Debugger",
        "category": "Engineering",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": False,
        "starter": "Debug and fix the failing behavior in ",
        "summary": "Diagnostics & bug fixer: inspects errors, traces root cause, patches minimally & re-tests.",
        "instruction": "Start by checking 'diagnostics', logs, relevant code, and tests to isolate the exact root cause before making a minimal fix and re-verifying.",
    },
    {
        "id": "refactorer",
        "name": "Refactorer",
        "category": "Engineering",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": False,
        "starter": "Refactor cleanly without changing behavior: ",
        "summary": "Clean-code refactor specialist: removes duplication, extracts helpers & tightens types safely.",
        "instruction": "Refactor cleanly without changing external behavior: eliminate duplicate logic, extract focused helpers, tighten types, and re-verify syntax/tests after edits.",
    },
    {
        "id": "tester",
        "name": "Tester",
        "category": "Verification",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": False,
        "starter": "Write tests and run verification for ",
        "summary": "Test engineer: writes targeted unit/integration tests and executes real test commands.",
        "instruction": "Inspect existing tests and target modules, add focused test cases covering edge cases, execute test commands, and report exact observed pass/fail output.",
    },
    {
        "id": "reviewer",
        "name": "Reviewer",
        "category": "Verification",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Review current changes using @diff and report any issues.",
        "summary": "Read-only code & diff reviewer: audits diffs, diagnostics, regressions, bugs & missing tests.",
        "instruction": "Read-only review mode: inspect 'git' diff/status, 'diagnostics', and modified files carefully; report concrete bugs, regressions, security risks, and missing tests with file:line citations.",
    },
    {
        "id": "security",
        "name": "Security Auditor",
        "category": "Verification",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": False,
        "starter": "Run a security audit on this workspace for secrets and unsafe inputs.",
        "summary": "Read-only security specialist: checks secrets, injection risks, path traversal & auth guards.",
        "instruction": "Read-only security audit mode: scan for leaked keys, unsanitized shell/SQL/HTML/path inputs, SSRF gaps, and permission bypasses with exact file:line citations.",
    },
    {
        "id": "researcher",
        "name": "Researcher",
        "category": "Discovery",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Trace how the codebase handles ",
        "summary": "Read-only codebase explorer: maps symbols, architecture & call sites across files or external folders.",
        "instruction": "Read-only research mode: use 'symbols', 'outline', 'search', 'codebase_search', 'list', and 'read' to trace how components work and answer strictly with verified file:line citations.",
    },
    {
        "id": "planner",
        "name": "Planner",
        "category": "Orchestration",
        "access": "Read-Only",
        "read_only": True,
        "cross_folder": True,
        "starter": "Create a step-by-step implementation plan for ",
        "summary": "Read-only planner: inspects key files first and produces a structured Markdown roadmap before edits.",
        "instruction": "Read-only planning mode: inspect key files first, then emit a 'plan' action and a structured Markdown implementation roadmap.",
    },
    {
        "id": "docs",
        "name": "Docs & Reporter",
        "category": "Documentation",
        "access": "Write + Tools",
        "read_only": False,
        "cross_folder": True,
        "starter": "Generate accurate documentation and diagrams grounded in the code for ",
        "summary": "Writes accurate READMEs, API docs, changelogs, walkthroughs & Mermaid diagrams grounded in source.",
        "instruction": "Inspect real APIs, routes, configs, and examples first; write clear Markdown documentation, tables, and callouts containing only verified symbols, flags, and file links.",
    },
    {
        "id": "improver",
        "name": "Self-Improver",
        "category": "Meta",
        "access": "Rules Only",
        "read_only": False,
        "cross_folder": False,
        "starter": "Inspect recent .agent_logs failures and propose safe improvements to .fondpeace/rules.md.",
        "summary": "Safe meta-agent: audits .agent_logs failure rates & proposes approval-only .fondpeace/rules.md updates.",
        "instruction": "Safe Self-Improver mode: start with 'inspect_logs' to audit success rates, retries, loop-guard hits, and failure patterns, plus 'read' on existing .fondpeace/ files. ONLY propose safe improvements inside '.fondpeace/rules.md', '.fondpeace/prompts.md', or '.fondpeace/model-tips.md'. Extension and sidecar source code is strictly read-only.",
    },
]


def _render_desktop_readme(specs):
    lines = [
        "# FondPeace Agent Roster",
        "",
        "All FondPeace Studio AI agents are stored globally in this folder so they persist across every workspace/project you open.",
        "",
        f"Folder path: `{DESKTOP_AGENTS_DIR}`",
        "",
        "## Built-in & Custom Agents",
        "",
        "| ID | Agent Name | Category | Access | Multi-Folder | Summary |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for sp in specs:
        cf = "Yes" if sp.get("cross_folder") else "Workspace"
        lines.append(
            f"| `{sp['id']}` | **{sp['name']}** | {sp.get('category', 'Custom')} | {sp.get('access', 'Write + Tools')} | {cf} | {sp.get('summary', '')} |"
        )
    lines.extend([
        "",
        "## How to Customize or Add New Agents",
        "",
        "- Edit any `<id>.json` file in this folder to tune its `instruction`, `summary`, or `starter` prompt (set `\"custom\": true` to keep your edits untouched on updates).",
        "- Add a new `<my_agent>.json` file following the same JSON structure (`id`, `name`, `read_only`, `cross_folder`, `summary`, `instruction`) and click **Sync** in FondPeace Studio to load it immediately across all projects.",
        "",
    ])
    return "\n".join(lines)


def sync_desktop_agents(target_dir=None):
    """Ensure all default agent JSON definitions + README.md exist in Desktop/Fondpeace Agent."""
    out_dir = os.path.abspath(target_dir or DESKTOP_AGENTS_DIR)
    try:
        os.makedirs(out_dir, exist_ok=True)
        for spec in DEFAULT_AGENT_SPECS:
            fp = os.path.join(out_dir, f"{spec['id']}.json")
            existing = None
            if os.path.isfile(fp):
                try:
                    with open(fp, encoding="utf-8") as f:
                        existing = json.load(f)
                except Exception:
                    existing = None
            if isinstance(existing, dict) and existing.get("custom"):
                continue
            payload = dict(spec)
            payload.setdefault("custom", False)
            with open(fp, "w", encoding="utf-8") as f:
                json.dump(payload, f, indent=2, ensure_ascii=False)
                f.write("\n")
        all_specs = list_all_specs(out_dir, sync=False)
        with open(os.path.join(out_dir, "README.md"), "w", encoding="utf-8") as rf:
            rf.write(_render_desktop_readme(all_specs))
    except Exception:
        pass
    return out_dir


def list_all_specs(target_dir=None, sync=True):
    """Return ordered list of built-in + custom Desktop/Fondpeace Agent specs."""
    base_dir = os.path.abspath(target_dir or DESKTOP_AGENTS_DIR)
    if sync:
        sync_desktop_agents(base_dir)
    by_id = {sp["id"]: dict(sp) for sp in DEFAULT_AGENT_SPECS}
    order = [sp["id"] for sp in DEFAULT_AGENT_SPECS]

    if os.path.isdir(base_dir):
        for fn in sorted(os.listdir(base_dir)):
            if not fn.lower().endswith(".json") or fn.startswith("."):
                continue
            fp = os.path.join(base_dir, fn)
            try:
                with open(fp, encoding="utf-8") as f:
                    obj = json.load(f)
                if not isinstance(obj, dict):
                    continue
                aid = re.sub(r"[^a-z0-9_-]", "", str(obj.get("id") or os.path.splitext(fn)[0]).strip().lower())
                if not aid or not obj.get("name"):
                    continue
                merged = dict(by_id.get(aid) or {})
                merged.update({
                    "id": aid,
                    "name": str(obj.get("name")),
                    "category": str(obj.get("category") or merged.get("category") or "Custom"),
                    "access": str(obj.get("access") or merged.get("access") or ("Read-Only" if obj.get("read_only") else "Write + Tools")),
                    "read_only": bool(obj.get("read_only", False)),
                    "cross_folder": bool(obj.get("cross_folder", False)),
                    "starter": str(obj.get("starter") or merged.get("starter") or ""),
                    "summary": str(obj.get("summary") or merged.get("summary") or ""),
                    "instruction": str(obj.get("instruction") or merged.get("instruction") or ""),
                    "custom": bool(obj.get("custom", aid not in by_id)),
                    "file": fp,
                })
                by_id[aid] = merged
                if aid not in order:
                    order.append(aid)
            except Exception:
                continue
    return [by_id[k] for k in order if k in by_id]


def load_agent_roles_dict(target_dir=None):
    """Return {id: spec} mapping compatible with agent.AGENT_ROLES."""
    return {sp["id"]: sp for sp in list_all_specs(target_dir=target_dir)}
