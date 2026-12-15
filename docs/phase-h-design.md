# Phase H: HelloGemini Studio UI/UX Research, Branding Audit & Architecture Design

Generated on branch `phase-h` (baseline tag: `stable-phaseG`, `v0.7.0`).
No proprietary code or assets were copied from any competitor; all UX patterns are designed from public documentation and shipped as original HelloGemini Studio implementations.

---

## 1. Competitor IDE UI/UX Comparison Matrix (H0 Research)

| Feature / UX Area | Competitor Examples | HelloGemini v0.7.0 Status | How to Build (`extension` / `settings` / `patch`) | Priority |
| :--- | :--- | :--- | :--- | :--- |
| **Brand Color Themes (Dark / Light / HC) + Palette Coherence** | **Antigravity / Cursor / Zed**: unified palette from logo colors across titlebar, tabs, sidebar, editor, diff, terminal | Uses upstream `Dark Modern` default (`product.json` has no `configurationDefaults`) | **Extension (`hellogemini-themes`) + `product.json` (`settings`)**: 3 custom themes derived from `<✦>` logo (`#2563EB`, `#3B82F6`, `#38BDF8`, `#4F46E5`) | **P0** |
| **Custom Product Icons & File Icon Theme** | **Zed / Cursor / Antigravity**: cohesive file tree SVG icons and crisp workbench icon glyphs | Upstream `vs-seti` / default codicons | **Extension (`hellogemini-themes`) + `product.json` (`settings`)**: custom SVG file icons + Python `fontTools` `.woff2` product icon font (`hellogemini-product-icons`) | **P0** |
| **Default Typography, Density & Window Chrome** | **Cursor / Windsurf / Zed**: ligature-ready mono font stack, compact titlebar with Command Center, minimal breadcrumbs, minimap off by default | Raw upstream VS Code defaults (`minimap` on, standard defaults) | **`product.json` (`configurationDefaults`)**: `'Cascadia Code', 'JetBrains Mono', 'Fira Code'`, ligatures on, `custom` titlebar, Command Center on, `minimap` off, minimal breadcrumbs | **P0** |
| **Full-Screen / Editor-Tab Agent Workspace View (Compact + Expanded)** | **Cursor Composer (`Ctrl+I`), Antigravity Manager, Windsurf Cascade, Zed Agent Panel**: center-stage workspace combining chat, plan steps, diffs & terminal output | Right secondary sidebar only (`Chat | Models | Explore | Improve`) | **Extension (`hellogemini-agent`)**: `AgentWorkspacePanel` WebviewPanel in `ViewColumn` editor area with synchronized live Chat + Plan Checklist + Diff/Checkpoints + Terminal/Subagent stream + Compact/Expanded toggle | **P0** |
| **Branded Welcome Page & First-Run Onboarding Walkthrough** | **Cursor / Windsurf / Antigravity**: "Open Folder -> Add Key -> Pick Model -> First Agent Task -> Shortcuts" onboarding flow | Shows upstream generic VS Code Welcome / disabled experimental onboarding | **Extension (`contributes.walkthroughs` + custom `Welcome` webview tab) + Patch (`patches/user/` + `prepare_vscode.sh`)** | **P0** |
| **Zero VS Code / VSCodium Leftovers in User-Visible UI** | **Cursor / Windsurf**: full standalone identity in About, Help links, Welcome, Settings UI, issue/update prompts | Still had `go.microsoft.com` fwlinks in `product.json` & `202` `VS Code`/`Visual Studio Code` strings in `nls.messages.json` | **`prepare_vscode.sh` + `patches/user/*.patch` + `product.json` URLs**: clean repo URLs, rebranded Help/Welcome/About/Settings | **P0** |
| **AI-IDE Keyboard Ergonomics & Cheat Sheet** | **Cursor / Windsurf / Zed**: `Ctrl+L` Chat, `Ctrl+K` Inline Edit, `Ctrl+I` Agent Workspace, `Ctrl+Shift+M` Models | Only `Ctrl+Alt+L` & `Ctrl+K` | **Extension (`package.json` keybindings + `hellogemini.openShortcuts` quick-reference view)** | **P1** |
| **Status Bar Telemetry & Quick Controls** | **Cursor / Cline / Continue / Antigravity**: Model picker, Mode, Token count, Approval policy, Health indicator in status bar | Only single `HelloGemini :PORT` health item | **Extension (`extension.ts` / `statusBar.ts`)**: clickable status bar pills for Model, Mode/Role, Approvals (`Guarded`/`Auto-Read`), Tokens, Sidecar Health | **P1** |
| **Settings UI Prioritization + Unified Control Panel** | **Cursor Settings / Continue `config.json` / Cline Settings**: dedicated top-level IDE control hub for Keys, Models, Modes, Approvals, Themes | Extension settings buried at bottom of VS Code Settings; `COMMONLY_USED` still lists `GitHub.copilot-chat` | **Patch (`settingsLayout.ts` via `patches/user/`) + In-app `Control Center / Settings` modal & quick actions** | **P1** |
| **Repository Rules Auto-Discovery (`.cursorrules`, `AGENTS.md`, `.hellogemini/rules.md`)** | **Cursor `.cursor/rules`, Windsurf `.windsurfrules`, Antigravity `AGENTS.md`**: automatic project conventions loaded per turn | Only `.hellogemini/rules.md` manual inspect | **Extension + Sidecar (`agent.py`)**: auto-load project rules (`AGENTS.md`, `.hellogemini/rules.md`, `.cursorrules`, `.windsurfrules`) with visible UI badge & rules drawer | **P1** |
| **Interactive Checkpoint Timeline & Diff Review Queue** | **Cline Checkpoints / Cursor Restore**: per-edit checkpoint list with one-click restore & multi-file review | Single `Undo` button only | **Extension (`checkpointStore.ts` + Workspace Diff/Checkpoints pane)**: named checkpoint timeline + rollback + Pending Diff queue | **P1** |
| **`@diff` Context & Expanded `/slash` Productivity Commands** | **Cursor `@Diff`, Windsurf `@Recent`, Cline workflows**: quick reference to staged/working changes and instant navigation commands | `@codebase`, `@problems`, `@git`, `@terminal`, `@file` | **Extension + Sidecar**: `@diff` / `@recent` + `/workspace`, `/welcome`, `/shortcuts`, `/theme`, `/rules`, `/clear` | **P2** |
| **Proprietary Frontier Model Weights / Custom Closed-Weight Tab Model Training** | **Cursor Tab / Antigravity built-in proprietary models** | BYOK / Local Ollama / LM Studio / OpenRouter / Gemini / OpenAI / Anthropic | **Not applicable without custom model training infrastructure** — use BYOK + fast local/cloud endpoints cleanly | Out of scope (Honest gap) |

---

## 2. Audited Leftover VS Code / VSCodium Strings in Current `v0.7.0` Binary

Inspected directly against deployed `C:\dev\hg-test\resources\app\`:

1. **`product.json` & `prepare_vscode.sh` (`10` Microsoft fwlinks):**
   - `checksumFailMoreInfoUrl`, `documentationUrl`, `introductoryVideosUrl`, `keyboardShortcutsUrlLinux`, `keyboardShortcutsUrlMac`, `keyboardShortcutsUrlWin`, `releaseNotesUrl`, `requestFeatureUrl`, `tipsAndTricksUrl`, `twitterUrl` still pointed to `https://go.microsoft.com/fwlink/?...`.
   - `prepare_vscode.sh` fallback `ORG_NAME:-HelloGemini` on `updateUrl` needs clean repo alignment (`https://github.com/${GH_REPO_PATH:-jastfan/vscodium}`).
2. **`out/nls.messages.json` (`202` occurrences across `28,004` messages):**
   - Remaining upstream `VS Code` / `Visual Studio Code` literals added in newer VS Code builds (e.g., `"VS Code"`, `"A VS Code extension"`, `"Return to VS Code Editor"`, `"Open in VS Code Editor Window"`, `"Collecting VS Code logs..."`, `"VS Code has a new default theme"`, `"VS Code Customizations"`, `"code.visualstudio.com/docs/..."`, Copilot/Agent Host descriptions).
   - Also `out/main.js` and `patches/00-build-update-sourcemap-url.patch` reference `VSCodium/sourcemaps` sourcemap download URLs (`updateUrl`/sourcemap URL cleanup).
3. **`extensions/*/package.nls.json` (`12` hits):**
   - `emmet/package.nls.json` (`1`), `ms-vscode.js-debug/package.nls.json` (`2`), `typescript-language-features/package.nls.json` (`9`) contain `VS Code` / `code.visualstudio.com` references.
4. **`src/vs/workbench/contrib/preferences/browser/settingsLayout.ts`:**
   - `COMMONLY_USED_SETTINGS` includes `GitHub.copilot-chat.manageExtension` and `chat.agent.maxRequests`, and lacks a dedicated top-level `HelloGemini Studio` section (`hellogemini.*`) in `tocData`.
5. **`src/vs/workbench/contrib/welcomeGettingStarted/common/gettingStartedContent.ts`:**
   - Upstream video tutorial (`https://aka.ms/vscode-getting-started-video`) and generic documentation links remain after `00-brand-remove-branding.patch`.

---

## 3. Target Architecture (`v0.8.0`)

### H1 — `hellogemini-themes` (`src/stable/extensions/hellogemini-themes/`) + `product.json` Defaults
- **Color Themes (brand logo palette `#2563EB` / `#3B82F6` / `#38BDF8` / `#4F46E5` / `#E0F7FF`):**
  - `HelloGemini Dark` (`themes/hellogemini-dark.json`, default): `#0B1020` editor, `#080C18` sidebar/activity bar/status bar, `#111827` surface cards, `#1E293B` subtle borders, `#38BDF8` cyan & `#3B82F6` electric blue accents, semantic syntax palette, crisp green/amber/crimson diff highlights and ANSI terminal colors.
  - `HelloGemini Light` (`themes/hellogemini-light.json`): `#F8FAFC` editor, `#F1F5F9` sidebar/chrome, `#FFFFFF` tabs/inputs, `#1D4ED8` & `#0284C7` high-contrast blue accents, tuned syntax & readable diff highlights.
  - `HelloGemini High Contrast` (`themes/hellogemini-hc.json`, `hc-black`): `#000000` canvas, `#070B14` elevated surfaces, `#38BDF8` focus/contrast borders, high-visibility syntax and diff markers.
- **File Icon Theme (`hellogemini-file-icons`):** Original clean geometric SVG icons (folders open/closed, root folder, TS, JS, React/JSX/TSX, Python, Rust, Go, JSON, YAML, HTML, CSS, Markdown, Shell, Git, C/C++, Java, SQL, Config/Env, Lock/Binary, Default file).
- **Product Icon Theme (`hellogemini-product-icons`):** Original custom vector `.woff2` icon font generated cleanly via Python `fontTools` mapping core workbench + activity bar icons (`sparkle`, `comment-discussion`, `files`, `search`, `source-control`, `debug-alt`, `extensions`, `terminal`, `gear`, `account`, `folder`, `rocket`, `check`, `warning`, `error`, `close`, `refresh`, etc.), gracefully falling back for unmapped glyphs.
- **`product.json` `configurationDefaults`:**
  - `workbench.colorTheme`: `"HelloGemini Dark"`
  - `workbench.preferredDarkColorTheme`: `"HelloGemini Dark"`
  - `workbench.preferredLightColorTheme`: `"HelloGemini Light"`
  - `workbench.preferredHighContrastColorTheme`: `"HelloGemini High Contrast"`
  - `workbench.productIconTheme`: `"hellogemini-product-icons"`
  - `workbench.iconTheme`: `"hellogemini-file-icons"`
  - `editor.fontFamily`: `"'Cascadia Code', 'JetBrains Mono', 'Fira Code', Consolas, 'Courier New', monospace"`
  - `editor.fontLigatures`: `true`
  - `window.titleBarStyle`: `"custom"`
  - `window.commandCenter`: `true`
  - `editor.minimap.enabled`: `false`
  - `breadcrumbs.enabled`: `true`
  - `breadcrumbs.symbolPath`: `"off"`
  - `workbench.activityBar.location`: `"top"`
  - `workbench.secondarySideBar.defaultVisibility`: `"visible"`
  - `workbench.startupEditor`: `"welcomePage"`

### H2 — Clean Identity, Branded Welcome & Walkthrough, `patches/user/`, Settings Priority
- **`prepare_vscode.sh` & `product.json`:** Replace Microsoft fwlinks and `VSCodium` URLs with HelloGemini Studio URLs; add `defaultChatAgent: {}` safe cleanup; strip/rebrand residual `"Visual Studio Code"` / `"VS Code"` / `"VSCodium"` strings inside `localize*(...)` literals and `package.nls.json` without altering internal API/setting keys (`vscode.*` API identifiers and `--vscode-*` CSS variables preserved).
- **`patches/user/` (verified against exact upstream `e646868227c3e3a9e3f24277c8c7220be42c0be7`):**
  1. `01-hellogemini-settings-layout.patch`: Adds `HelloGemini Studio` section (`hellogemini.*`) to top of Settings TOC and updates `COMMONLY_USED_SETTINGS` (`hellogemini.*` + `workbench.colorTheme`, no `GitHub.copilot-chat`).
  2. `02-hellogemini-getting-started.patch`: Cleans residual `aka.ms` / `code.visualstudio.com` links in `gettingStartedContent.ts` and suppresses `vscode-copilot` fallback copy.
- **Built-in Onboarding (`hellogemini-agent`):**
  - `contributes.walkthroughs`: `"Getting Started with HelloGemini Studio"` (`isFeatured: true`) covering: Open Folder -> Add API Key or Local Server -> Pick Model -> Try Agent Workspace -> Keyboard Shortcuts & Themes.
  - Custom Editor Tab `HelloGemini: Open Welcome` (`welcomePanel.ts`) + `hellogemini.openShortcuts` Cheat Sheet + `hellogemini.openSettingsCenter` quick settings panel (Keys, Models, Modes, Approvals, Themes, Rules, Layout).

### H3 — Agent-First Layout, Workspace Tab, Status Bar & Shortcuts (`hellogemini-agent` `0.8.0`)
- **`AgentWorkspacePanel` (`src/workspacePanel.ts`):** Editor-area `WebviewPanel` sharing live state/SSE with the sidecar and sidebar: Chat stream, `#task-steps-bar`, Pending Diff & Checkpoint Restore Queue, Live Terminal & Subagent Telemetry, **Compact / Expanded** toggle, plus quick theme/settings switches.
- **Status Bar Telemetry (`src/statusBarManager.ts`):** Separate clickable status items: Model, Mode & Role, Approvals Mode, Token Usage (`Tok`), and Sidecar Health (`● :PORT`).
- **Keybindings & Cheat Sheet:** `Ctrl+L` (`openChat`), `Ctrl+K` (`inlineEdit`), `Ctrl+I` (`openAgentWorkspace`), `Ctrl+Shift+M` (`openModelHub`), `Ctrl+Alt+S` (`openShortcuts`).
- **Non-LLM Cursor/Antigravity/Cline Ergonomics:** Auto-loaded project rules (`.hellogemini/rules.md`, `AGENTS.md`, `.cursorrules`, `.windsurfrules`), interactive multi-file Checkpoint Timeline + Restore (`Undo`), `@diff` context mention, and `/workspace`, `/welcome`, `/shortcuts`, `/theme`, `/rules`, `/clear` slash commands.
