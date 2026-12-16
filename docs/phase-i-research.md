# Phase I: Advanced Agentic IDE Research & Architecture Plan (v0.9.0)

Generated on branch `phase-i` from baseline tag `stable-phaseH` (`v0.8.0`).
All designs follow public documentation and changelogs only; zero proprietary code or assets were copied.

---

## 1. Latest Feature Comparison Matrix (Cursor, Antigravity, Windsurf, Codex, Cline)

| Capability Area | Cursor (2025–2026) | Google Antigravity 2.0 | Windsurf (Cascade) | OpenAI Codex CLI/IDE | Cline | HelloGemini v0.8.0 | Phase I Target (`v0.9.0`, Feature-Flagged) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Multi-File Composer & Granular Review** | Unified Composer agent + file/hunk Accept/Reject + multi-file task undo | Diff review queue & task-scoped edits | Cascade multi-file edits | `/diff` worktree review | Multi-file tool diffs | Single-file `DiffManager` + checkpoints | **I1**: Multi-file `Composer` changeset, hunk-wise & file-wise Accept/Reject/Accept All UI, whole-task Checkpoint rollback (`composerReview`) |
| **Pre-Apply Shadow Verification** | Shadow workspace linting & compiler checks | Verification gates before completion | Background terminal test verification | Worktree sandboxed test runs | Command/test gates | Post-edit verifier only | **I2**: Isolated shadow copy/worktree check (`py_compile`, `pytest`, `node --check`, `tsc --noEmit`, `npm test`) showing **verified / fails** BEFORE applying (`shadowVerify`) |
| **Semantic Codebase Index v2** | Embeddings + incremental sync + `@codebase` | Workspace indexing & fast code search | Riptide / Fast Context semantic search | Shell + search tools | File tree + regex/ripgrep | SQLite symbols + stdlib BM25 | **I3**: Ollama local embeddings (`nomic-embed-text` etc.) with automatic BM25 fallback, incremental reindex on file save, `@codebase` semantic search + Index status UI (`semanticIndexV2`) |
| **Next-Edit Prediction (Tab v2)** | Cursor Tab v2 jump-to-next-edit prediction across usages | Tab next-edit jump | Supercomplete jump prediction | Not built-in | Inline edits only | Cursor-ahead ghost text (`inlineCompletion.ts`) | **I4**: Jump prediction after renames/patterns (`next_edit.py`), latency budget guard (`<=1800ms`) with auto-disable on slow responses (`nextEditPrediction`) |
| **Rules, Per-Folder Scope & User Memories** | `.cursor/rules/*.mdc`, user rules | Workspace `AGENTS.md` + Skills | Cascade Memories + global/workspace rules | Hierarchical root -> subfolder `AGENTS.md`, `/init` | `.clinerules` + workflows | Root rules (`AGENTS.md`, `.hellogemini/rules.md`, `.cursorrules`) | **I5**: Per-folder cascading rules, approval-gated persistent user memories, custom slash command templates (`.hellogemini/commands/*.md`, `/review`, `/test`) (`memoriesAndCustomCommands`) |
| **Parallel Background Worktrees & Artifacts** | `/worktree`, `/best-of-n`, Background Agents | **Agent Manager** + **Artifacts** (`plan`, `walkthrough`, `test_report`, screenshots) | Multi-pane Cascade threads | `--worktree` / `--cloud` threads | Subagents | Single `worktree` tool & subagents | **I6**: Async Git Worktree Agent Manager (`status`, `logs`, `diff`, `merge`, `discard`, RAM-guarded) + saved task Artifacts directory (`backgroundAgentsAndArtifacts`) |
| **Browser / Preview QA Agent** | Integrated preview browser | Tight Chrome DevTools screenshot-verify loop | In-app browser preview + element attach | Manual tests | Local Chrome remote debugging | Stateless `browser_agent.py` + `screenshot` | **I7**: Dev server + CDP screenshot + DOM layout/console error inspection -> visual/code fix -> verification screenshot loop (`browserPreviewAgent`) |
| **Context Sources (`@docs`, `@web`, UI-to-Code)** | `@docs` URL indexing, `@web`, images | URL docs, `@` mentions, multimodal | `@web`, `@docs`, screenshots | URL/images | `@url`, `@problems`, images | `web_search`/`fetch_url`, `@file/@git/@diff/@problems/@terminal`, images | **I8**: Indexed `@docs` chunk store in `.agent_index.db`, `@web:<query>` mention expansion, screenshot-to-UI code generation (`docsAndWebContext`) |
| **Hooks, Command Allowlist & Approval Modes** | `onPreEdit`, `onPostEdit`, `onPreCommit` | Sandboxed terminal & rules | MCP / approval policies | `read-only` / `workspace-write`, `on-request` / `granular` | Pre/post tool hooks + Auto-approve YOLO toggle | Guarded / Strict + risky blocklist | **I9**: `.hellogemini/hooks.json` (`pre_edit`, `post_edit`), per-project `allow_commands`, 3-tier approvals (`Ask every time` / `Auto-read` / `Auto-safe`) via UI (`hooksAndAllowlist`) |
| **Model Router, Fallback, Cost & Eval Harness** | Auto model router + fast/smart | Gemini fast/thinking escalation | SWE model routing | GPT model tiers | Cost tracking per task | Fixed provider + single `eval` fallback | **I10**: Complexity-aware model router (`cheap/local` vs `strong`), fallback metrics, live Token + USD cost chip, and 10-task Eval Harness comparing pass rates (`modelRouterAndEval`) |

---

## 2. Phase H Leftovers Addressed Alongside Phase I

1. **`ms-vscode.js-debug\package.nls.json` (`10` upstream `"VS Code"` strings) & internal sidecar strings (`6` hits):**
   - Run `rebrand_nls.py` during `build.sh` on `.build/extensions` as well so prebuilt downloaded extensions are scrubbed before packaging, and clean the `6` internal docstring/log strings in `hellogemini-agent`.
2. **Settings Root TOC Promotion (`HelloGemini Studio` section above `Text Editor`):**
   - Promote `hellogemini.hellogemini-agent` out of `extensionSettingsGroups` in `settingsEditor2.ts` (`resolveSettingsTree` / `tocData` root) right below `Commonly Used` (`15`).
3. **Windows `UserSetup-x64-*.exe` Upgrade:**
   - Verify checksummed CI installer alongside portable `win32-x64` ZIP when safe to upgrade local desktop install.

---

## 3. Resource Guardrails (`5.9 GB RAM`) & Security Constraints

- **RAM Guard:** `GlobalMemoryStatusEx` / `/proc/meminfo` helper enforces single-worker throttling when free RAM `< 1.2 GB` (max 1 worktree runner or capped incremental embedding batch `<= 150` chunks) and surfaces clear warnings.
- **Security Invariants:** Every new feature (`I1`–`I10`) enforces VS Code Restricted Mode (`!isWorkspaceTrusted` blocks shadow command execution, hooks, worktrees, write apply, and allowlist auto-runs), preserves `BLOCKED_RISKY_PATTERNS`, keeps SSRF URL validation on `@docs`/`@web`, protects extension/sidecar source paths (`is_protected_source_path`), and maintains zero secret leaks (`SECRET_SCAN_HITS=0`).
