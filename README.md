# FondPeace Agent v1.0.0

AI coding workspace, 10-role autonomous multi-agent system, local/cloud Model Hub, and interactive diff review extension for **FondPeace Studio**, **VSCodium**, and **VS Code**.

## Included Agent Architecture

- **10 Specialist Agents:** `Coder`, `Architect (RO)`, `Debugger`, `Refactorer`, `Tester`, `Reviewer (RO)`, `Security Auditor (RO)`, `Researcher (RO)`, `Planner (RO)`, and `Self-Improver` (approval-gated `.fondpeace/rules.md` tuning with protected extension source lock).
- **3 Execution Modes:** `Agent` (autonomous tools + diff approvals), `Plan` (read-only exploration + roadmap), and `Ask` (streaming Q&A + Smart Apply Diff).
- **Multi-Agent Orchestration:** `/team` 4-stage sequential pipeline (`Architect -> Coder -> Reviewer -> Tester`), synchronous subagent `delegate`, and parallel git worktree agents (`spawn_agents`).
- **Workspace Context & Editing:** `@codebase` semantic index (Ollama embeddings / BM25), `@docs`, `@web`, `@diff`, `@problems`, `@git`, `@terminal`, screenshot UI-to-code, `Ctrl+K` inline edit, `Tab` ghost-text autocomplete & Next-Edit jump prediction (`Ctrl+Alt+Right`), Composer hunk review, and Isolated Shadow Verification.
- **Local Model Hub (`Ctrl+Shift+M`):** Hugging Face GGUF search with device RAM/VRAM fit filtering plus Ollama and LM Studio model controls.
- **Safety & Privacy:** `SecretStorage` API keys, per-edit git-independent checkpoints with 1-click Undo, risky terminal command blocklists, and Restricted Mode read-only enforcement.

## Shortcuts

- `Ctrl+L` — Open / focus Chat Sidebar
- `Ctrl+I` — Open full-tab Agent Workspace
- `Ctrl+Shift+M` — Open Model Hub
- `Ctrl+K` — Inline Edit with diff preview
- `Ctrl+Alt+S` — Keyboard Cheat Sheet

## Build & Package Standalone `.vsix`

```bash
npm install
npm run compile
npm run package
```
