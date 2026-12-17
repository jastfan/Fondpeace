# Changelog — FondPeace Agent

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
