# FondPeace v1.2.0

AI coding workspace, 20-role autonomous multi-agent system (including Engineering Manager, Manager's Assistant, GitHub & AGENTS.md Non-Duplicate Scout, Cross-Folder Navigator, Web Scraper, UI Designer, DevOps, SQL, Performance & Self-Improver), LM Studio/Ollama Model Hub, Global History, Rich Markdown, and interactive diff review for **FondPeace Studio**, **VSCodium**, and **VS Code**.

## Included Agent Architecture

- **20 Specialist Agents + Executable Python Scripts (Synced in `~/Desktop/FondPeace/`):** Every specialist (`manager`, `assistant`, `github_scout`, `coder`, `cross_folder`, `scraper`, `architect`, `debugger`, `refactorer`, `ui_designer`, `tester`, `reviewer`, `security`, `devops_ci`, `sql_db`, `perf_profiler`, `researcher`, `planner`, `docs`, `improver`) exists as BOTH an executable Python script (`<agent>.py` + `desktop_agent_runner.py`) AND a config file (`<agent>.json`), runnable directly from terminal (`python coder.py --info`, `python github_scout.py --scout "AGENTS.md"`) or FondPeace Studio.
- **GitHub & `AGENTS.md` Autonomous Scout (`Scout` Tab):** Scans public GitHub repositories via API for `AGENTS.md`, `SKILL.md`, `mcp.json`, CI workflows, and `.env.example` schemas (masking any accidental tokens), deduplicates automatically, and reports exact workspace integration candidates (`github_scout` action + optional 30-min background watcher).
- **Local Access Modes & Safety:** `local-read-auto` (default) lets local read/find/list/search tools inspect non-secret files seamlessly across local folders while keeping Windows OS/credential directories (`.ssh`, `.aws`, `.gnupg`, `.env*`, browser profiles) strictly blocked and forcing explicit manual approval for deletes and risky terminal commands.
- **3 Execution Modes + Quick Hub (`Ctrl+L` / Status Bar `FondPeace`):** `Agent`, `Plan` (read-only), and `Ask` + top-right AI Sparkle button & Status Bar Quick Hub.
- **Local Model Hub (`Ctrl+Shift+M`):** Hugging Face GGUF discover & RAM/VRAM fit check, Model Card README + quantizations table, `mmproj` filtering/bundling, and LM Studio / Ollama local load & pull.

## Shortcuts & Quick Access

- `Ctrl+L` — Open / focus FondPeace sidebar
- `Ctrl+I` — Open full-tab Agent Workspace
- `Ctrl+Shift+M` — Open Model Hub
- `Ctrl+K` — Inline Edit with diff preview
- `Ctrl+Alt+S` — Keyboard Cheat Sheet
- Click **`FondPeace`** in bottom Status Bar (or Rocket button) — FondPeace Quick Hub menu

## Build, Package & Publish (`.vsix` + VS Code Marketplace / Open VSX)

```bash
npm install
npm run compile
npm run package
```

- Automated CI & Marketplace workflows live under `.github/workflows/ci-extension.yml` and `.github/workflows/publish-extension.yml`.
- See [PUBLISHING.md](./PUBLISHING.md) for why standard Microsoft VS Code search needs `VSCE_PAT`, how Open VSX (`OVSX_PAT`) feeds Cursor / VSCodium / FondPeace Studio, and local VSIX sideloading steps.
