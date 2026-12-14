# Phase F1: AI IDE & Coding Agent Competitive Research + Gap Analysis

**Target Platform:** HelloGemini Studio (`hellogemini-agent` v0.5.0 -> v0.6.0)  
**Benchmark Sources Reviewed (Public Docs & Changelogs):** Cursor IDE, OpenAI Codex (CLI / IDE Extension), Google Antigravity IDE, Cline (VS Code Extension), and Continue.dev.  
**Hardware Baseline (Current Host):** ~5.9–6.0 GB system RAM, CPU-only local inference (`<=4B` quantized models practical).

---

## 1. Feature Comparison Matrix

| Feature / Capability | Cursor | OpenAI Codex (CLI / IDE) | Google Antigravity | Cline | Continue.dev | HelloGemini Studio (v0.5.0) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Chat / Agent / Plan / Ask Modes** | Yes (`Agent` / `Plan` / `Ask`) | Yes (`/permissions`, `/review`, interactive agent) | Yes (Mission Control / Planning / Execution) | Yes (`Plan` & `Act`) | Chat + `/edit` | **Yes** (`Agent`, `Plan`, `Ask`) |
| **Inline Diff Approvals (`vscode.diff`) & Per-Step Human Control** | Yes (Accept/Reject diffs & commands) | Yes (Approval policies + `/review`) | Yes (Artifacts / Review approvals) | Yes (Manual / auto-approve tiers) | Diff / inline accept | **Yes** (Read auto, Write/Run/Git manual by default) |
| **Inline Edit (`Ctrl+K` / `Cmd+K`)** | Yes | IDE patch workflows | Yes | Partial (Agent diffs) | Yes | **Yes** (`Ctrl+K` inline diff) |
| **Git-Independent Workspace Checkpoints & Multi-File Undo** | Yes | Undo / sandbox patches | Yes (branch/worktree & snapshots) | Yes (Workspace checkpoints) | Relies on Git/editor undo | **Yes** (`CheckpointManager` + `Undo` button/command) |
| **Inline Tab Autocomplete (Ghost Text / FIM)** | Yes (Cursor Tab multi-line + cursor jump) | No | Partial (Editor completions) | No | Yes (Core local/cloud FIM autocomplete) | **No** *(Planned F3)* |
| **`@file` / `@folder` / Active Selection Context** | Yes (`@files`, `@folders`, selection) | `AGENTS.md` + workspace files | Yes | Yes (`@file`, `@folder`, URLs) | Yes (`@file`, `@folder`, code selection) | **Yes** (`@` popup, `@ Active` selection chip, 8k/24k caps) |
| **Rich `@problems` / `@git` / `@terminal` Context Providers** | Yes (`@git`, `@lint`, `@terminal`) | Yes (`/status`, `/review`) | Yes | Yes (`@problems`, `@terminal`, `@git`) | Yes (`@problems`, `@diff`, `@terminal`) | **Partial** (`git` tool only; missing `@problems`, `@git`, `@terminal` pills/expanders) *(Planned F3)* |
| **Project Instruction Files (`AGENTS.md`, rules)** | Yes (`.cursor/rules/*.mdc` + `AGENTS.md`) | Yes (`AGENTS.md` standard) | Yes (`SKILL.md` & workspace rules) | Yes (`.clinerules`) | Yes (`config.yaml` rules) | **Yes** (`AGENTS.md`, `GEMINI.md`, `.clinerules`, `.hellogemini/rules.md`) |
| **Dedicated Codebase Search & Symbol Jump UI** | Yes (Semantic vector codebase index + `@codebase`) | CLI search | Yes (fast codebase search / subagents) | AST/regex search tools | Yes (`@codebase` embeddings) | **Partial** (Backend `/api/search` & `/api/symbols` SQLite index exist; **no UI drawer**) *(Planned F3)* |
| **Code Block Quick Actions (Copy / Apply Diff to File)** | Yes (`Apply`, `Copy`) | Diff patch apply | Yes | Partial | Yes (`Apply to file`, `Copy`) | **No** (Only plain markdown bubbles; no Copy / Apply buttons on code blocks) *(Planned F3)* |
| **MCP (Model Context Protocol) UI & Management** | Yes (UI server setup + tools) | Yes (Shared MCP config) | Yes (Marketplace plugins + MCP UI) | Yes (Native MCP store + management UI) | YAML config | **Partial** (Backend `McpManager` & `/api/mcp` exist; **no UI tab/drawer to add/inspect/enable servers**) *(Planned F3)* |
| **Local Model Hub (Search, Hardware Fit Check, Download, Load/Delete)** | No | No | No | External server only | Config YAML only | **No** *(Planned F2)* |
| **Model Favorites / Quick Pinning** | Yes | `/model` switching | Yes | Model presets | `config.yaml` favorites | **No** *(Planned F3)* |
| **Specialist Roles + Guarded Self-Improvement Metrics** | Custom modes / subagents | `/review`, custom prompts | Built-in subagents (`research`, `browser`, `code-reviewer`) | Custom modes / instructions | Assist rules | **Partial** (10 roles incl. `Self-Improver`, **missing metrics dashboard, structured approval suggestions, & self-source read-only lock**) *(Planned F4)* |
| **Async Cloud Background Agents / Worktrees** | Yes (Cloud VMs) | Yes (Cloud sandbox PRs) | Yes (`swarm` / `branch` worktrees / `Agent Manager`) | Headless CLI / background runs | No | **Partial** (CLI worktree & `/api/bg` exist in sidecar, no multi-agent UI) |
| **Headless Browser Verification Subagent** | Web search + external | Web tasks | Built-in Chrome DevTools browser agent | Built-in headless browser inspect | No | **Partial** (Sidecar `capture_screenshot` + `inspect_image_file`; no interactive click loop) |
| **OS-Level Sandbox Isolation** | Workspace & command permissions | OS sandbox (filesystem + network restrictions) | OS sandbox / workspace isolation | Command approvals | N/A | **Partial** (Path traversal guard + risky command blocklist + manual approvals; not OS sandbox container) |

---

## 2. Prioritized Gap List (Sorted by User Impact & Practicality on HelloGemini Studio)

### Tier 1 — High Daily Coding Impact (Targeted in Phase F2, F3 & F4)
1. **Local Model Hub with Hardware Fit Check (Phase F2 — High Impact on ~6 GB RAM Host):** Users on modest laptops (`<=6 GB` RAM) waste time downloading GGUF/Ollama models that OOM or stall. A unified **Models** tab searching Hugging Face GGUF models, filtering by *"Fits on this device"*, showing capability badges (`tools`/`vision`/`reasoning`), checking free disk space, and driving Ollama (`/api/pull`) + LM Studio (`lms` / direct GGUF) makes local AI genuinely usable.
2. **Inline Tab Autocomplete / Ghost Text (Phase F3 — Gap #1):** Cursor (`Cursor Tab`) and Continue.dev prove inline ghost-text completions are the highest-frequency AI interaction in an IDE. Adding an optional, debounced VS Code `InlineCompletionItemProvider` powered by the user's configured fast local/cloud provider closes the biggest editor UX gap.
3. **Rich Context Mentions (`@problems`, `@git`, `@terminal`) (Phase F3 — Gap #2):** Right now `@` only expands files/folders. Adding `@problems` (live VS Code Language Diagnostics), `@git` (current status + working diff + recent commits), and `@terminal` (recent command/terminal output captured safely) mirrors Cursor/Continue/Cline without copying/pasting terminal/problem panels.
4. **Code Block Action Toolbar (`Copy` + `Apply` Diff) in Chat (Phase F3 — Gap #3):** In `Ask` and `Plan` modes, chat bubbles contain useful code snippets that currently require manual selection/copying. Adding one-click **Copy** and **Apply (Preview Diff)** buttons directly on rendered fenced code blocks bridges Q&A directly into safe editor edits.
5. **Codebase Search & Symbol Jump Panel (Phase F3 — Gap #4):** Sidecar already indexes workspace symbols via SQLite (`/api/symbols`) and runs text search (`/api/search`), yet neither is exposed in the extension UI. Adding a compact Search/Symbols view with click-to-jump (`file:line`) and `@file` attach turns dormant backend work into immediate developer productivity.
6. **MCP Manager UI + Model Favorites (Phase F3 — Gap #5):** `McpManager` (`/api/mcp`, `/api/mcp/save`) already exists in the Python sidecar (`agent.py` & `web.py`), but users have no UI to add, save, or inspect MCP servers cleanly alongside starring favorite models for 1-click switching.
7. **Guarded Self-Improvement Telemetry, Suggestion Cards & Source Protection (Phase F4):** Upgrading `Self-Improver` with live metrics parsed from `.agent_logs/*.jsonl` (success rate, retries, loop-guard hits), structured approval cards for rule/prompt suggestions (always user-clicked + undoable), suggestion history, and a hard read-only guard blocking any agent edits to HelloGemini's own extension/sidecar files.

### Tier 2 — Medium-Term / Post-Phase F Backlog (Not Scheduled in Phase F)
8. **Interactive Headless Browser Verification Loop:** Allowing frontend tasks to click DOM elements, capture screenshots, and read console errors iteratively (as in Antigravity & Cline).
9. **OS-Level Command Sandboxing:** Container/AppContainer/namespace filesystem and network isolation beyond regex blocklists + manual command approval cards (as in OpenAI Codex).
10. **Multi-File Cloud/Worktree Background Agents UI:** Visual orchestration of parallel `branch`/`worktree` tasks (sidecar `run_worktree_coder` exists in CLI, UI queue deferred).
11. **Embedding-Based Semantic `@codebase` Vector Retrieval:** Local SQLite embeddings for large monorepos (10k+ files) when regex + symbol search aren't enough.

---

## 3. Selected Top 5 Gaps for Phase F3 (Rationale)
1. **Inline Tab Autocomplete (`InlineCompletionItemProvider`):** Biggest day-to-day editor workflow boost; toggleable + debounced (`hellogemini.inlineCompletions`) so low-RAM local users aren't overloaded.
2. **Code Block `Copy` & `Apply` Buttons:** Zero-risk high-utility upgrade to every `Ask`/`Plan` reply, reusing `DiffManager` so applying a snippet still opens a safe `vscode.diff` approval flow.
3. **Rich `@problems`, `@git`, `@terminal` Mentions:** Unlocks one-token injection of live errors, diffs, and terminal output using existing VS Code APIs + `expand_at_mentions_detailed()`.
4. **Codebase Search & Symbol Index UI Drawer:** Reuses existing backend `/api/search` & `/api/symbols` SQLite indexer with zero duplication and instant file/line navigation.
5. **MCP Server Manager UI + Model Favorites:** Surfaces existing backend `McpManager` (`/api/mcp`, `/api/mcp/save`) in UI + model starring so users switch among vetted models & external MCP tools effortlessly.
