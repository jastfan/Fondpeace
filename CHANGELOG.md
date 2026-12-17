# Changelog — FondPeace

## 1.2.0 — Pure FondPeace Brand, Manager's Assistant, GitHub Scout, 20 Specialists & Local Read Auto

- **Pure Single Brand (`FondPeace`):** Unified extension display name, Activity Bar hub, Status Bar Quick Menu, panel headers, and Desktop roster folder (`~/Desktop/FondPeace`) under **`FondPeace`** (like `Cline` / `Continue`).
- **20-Agent Roster + Manager's Assistant (`assistant`) + 6 New Specialists:** Added `Manager's Assistant` (Chief of Staff executive briefings & log/diff/Scout synthesis), `GitHub & Repo Scout`, `UI / Frontend Designer`, `DevOps & CI Engineer`, `Database & SQL Specialist`, and `Performance Optimizer`, plus local `README.md` & `RULES_GUIDE.md` in `~/Desktop/FondPeace`.
- **Non-Duplicate GitHub & `AGENTS.md` Autonomous Scout (`Scout` Tab + `github_scout` Tool):** Scans public GitHub repositories for `AGENTS.md`, `SKILL.md`, `mcp.json`, CI workflows, and `.env.example` schemas with persistent repo/fingerprint deduplication, secret masking, stack-fit recommendations, and optional background watch loop.
- **Enhanced Local Access (`local-read-auto`):** Allows seamless non-secret read/find/search discovery (`find_files`, `sys_info`, `list`, `read`, `search`) across local user folders while strictly blocking OS/credential dirs and forcing explicit approval on hard deletes and destructive commands.
- **Upgraded Self-Improver & IDE Quick Access:** `improver.py` synthesizes `.agent_logs` + `github_scout` ecosystem lessons, paired with Quick Hub (`fondpeace.openQuickMenu`) across header menus, Left Activity Bar, Right Panel, and Status Bar.

## 1.1.0 — Model Hub Overhaul, 14 Agents (Manager/Cross-Folder/Scraper), Global History & Rich Markdown

- **Model Hub Overhaul (LM Studio Style):** Fast status/discovery, clickable Model Card detail view with README + per-quantization fit & compatibility badges, automatic `mmproj` filtering & companion bundling, post-download `Load` / `Use Locally in Chat`, and Ollama `hf.co/<repo>:<quant>` pull support.
- **14 Specialist Agents & Desktop Roster:** Added `Manager`, `Cross-Folder`, `Scraper`, and `Docs` agents synced automatically as editable JSON files in `~/Desktop/Fondpeace Agent`.
- **Cross-Folder Access & Structured Web Scraper:** Persistent folder allowlist (`~/.fondpeace/allowed_folders.json`) with interactive approvals and OS/credential blocklists, plus `scrape` tool for tables, headings, JSON-LD, meta, and same-domain crawls.
- **Global Cross-Project History, Claude-Style Large Paste Pills & Rich Markdown:** Project-tagged session history across workspaces, collapsible paste pills with inspection modal, and full Markdown formatting (tables, callout alerts, headings, status badges, and clickable file links).

## 1.0.0 — FondPeace Rebrand, Activity Hub & UX Overhaul

- **FondPeace Identity:** Complete rebrand from `hellogemini-agent` to `fondpeace.fondpeace-agent` with crisp cobalt-cyan **FP** monogram icons (`media/icon.png` + `media/fondpeace-activity.svg`).
- **Left Activity Bar Hub (`FondPeace Agent`):** Dedicated Activity Bar view listing all **10 Specialist Agents** (`Coder`, `Architect`, `Debugger`, `Refactorer`, `Tester`, `Reviewer`, `Security Auditor`, `Researcher`, `Planner`, `Self-Improver`), one-click role launch, quick shortcuts (`Ctrl+L`, `Ctrl+I`, `Ctrl+Shift+M`), Control Center access, and Extensions discovery (`@builtin fondpeace`).
- **Clean Typography & Layout:** Upgraded Chat & Agent Workspace CSS with comfortable legible font sizing (`12px–13.5px`), non-truncated header title (`FondPeace`), unclipped input placeholders, and generous card spacing.
- **Standalone `.vsix` Packaging:** Ready for installation across FondPeace Studio, VSCodium, and VS Code, or publishing to Open VSX / VS Marketplace.
- **Duplicate Rules Fix:** `sidecar/improver.py` now cleanly deduplicates repeated workspace agent rule blocks and stores managed configurations under `.fondpeace/` while keeping seamless read-fallback compatibility for `.hellogemini/`.
- **State Migration:** Automatically reads legacy `hellogemini.*` SecretStorage keys and workspace sessions if present before saving under `fondpeace.*`.
