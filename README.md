<div align="center">
  <img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/media/icon.png" alt="FondPeace Logo" width="110" />
  <h1>FondPeace</h1>
  <p><strong>Autonomous Multi-Agent AI Coding Extension &amp; Desktop Python Agent Suite</strong></p>
  <p>
    20 Specialist Agents &bull; Manager + Assistant Orchestration &bull; GitHub &amp; <code>AGENTS.md</code> Non-Duplicate Scout &bull; Local Model Hub (LM Studio / Ollama / Hugging Face GGUF)
  </p>
  <p>
    <a href="https://github.com/jastfan/Fondpeace/releases/latest"><strong>Download Latest Extension (.vsix)</strong></a> &bull;
    <a href="https://github.com/jastfan/Fondpeace-studio/releases/latest"><strong>Download FondPeace Studio IDE (.exe)</strong></a> &bull;
    <a href="#quick-install">1-Command Install</a> &bull;
    <a href="#agents">20 Agents</a>
  </p>
</div>

<p align="center">
  <img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/fondpeace-demo.gif" alt="FondPeace Live Demo Walkthrough" width="100%" />
</p>

## Visual Showcase (Intro &bull; Setup &bull; Beyond Coding &bull; Live IDE &amp; Local AI)

| Welcome Intro &amp; 20-Agent Office | 60-Second How to Setup Guide |
| :---: | :---: |
| <a href="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-00-intro.png"><img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-00-intro.png" alt="FondPeace Intro & 20-Agent Team Overview" width="420" /></a> | <a href="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-05-how-to-setup.png"><img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-05-how-to-setup.png" alt="How to Setup FondPeace in 3 Steps" width="420" /></a> |
| **Beyond Coding: Research, Scraping, SQL &amp; Docs** | **20 Specialist Agents &amp; Live IDE Orchestration** |
| <a href="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-06-beyond-coding.png"><img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-06-beyond-coding.png" alt="Beyond Coding AI Office Workflows" width="420" /></a> | <a href="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-studio-agents.png"><img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-studio-agents.png" alt="FondPeace 20 Specialist Agents & Diff Review" width="420" /></a> |
| **Offline Local Models (Ollama / GGUF) + 27 APIs** | **Autonomous GitHub Scout &amp; Python CLI (`~/Desktop/FondPeace`)** |
| <a href="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-local-api-models.png"><img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-local-api-models.png" alt="Local Ollama, LM Studio, GGUF & 27 APIs" width="420" /></a> | <a href="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-github-scout.png"><img src="https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-github-scout.png" alt="Autonomous GitHub & AGENTS.md Scout" width="420" /></a> |

> Watch full HD demo video (`fondpeace-demo.mp4`): [Watch / Download MP4](https://github.com/jastfan/Fondpeace/releases/download/v1.2.0/fondpeace-demo.mp4) &bull; Desktop CLI Preview: [See `~/Desktop/FondPeace/*.py` Screenshot](https://raw.githubusercontent.com/jastfan/Fondpeace/master/assets/demo-python-cli.png)

---

## Choose How You Want to Run FondPeace

| Option | Best For | Direct Download / Install |
| --- | --- | --- |
| **FondPeace Studio (Full AI IDE)** | Users who want a complete desktop IDE on Windows with **FondPeace pre-installed**, Open VSX extensions & zero Microsoft telemetry | [Download Latest Windows `.exe` / `.zip`](https://github.com/jastfan/Fondpeace-studio/releases/latest) |
| **Extension (`.vsix`)** | Existing **Microsoft VS Code**, **Cursor**, **VSCodium**, or **Windsurf** users | [Download `fondpeace-agent.vsix`](https://github.com/jastfan/Fondpeace/releases/latest/download/fondpeace-agent.vsix) |
| **Terminal 1-Line Auto-Installer** | Fast automated install from GitHub Releases (no marketplace account required) | See [1-Command Install](#quick-install) below |
| **Desktop Python Agents (`~/Desktop/FondPeace/*.py`)** | Running any of the 20 specialist agents straight from CLI or Python scripts | Synced automatically on launch |

---

## <a id="quick-install"></a>Quick Install (Works Everywhere via GitHub Releases)

### Option A: One-Line Terminal Install (Windows / macOS / Linux)

**Windows (PowerShell):** Automatically downloads the latest release `.vsix` and installs into VS Code, Cursor, or VSCodium:
```powershell
irm https://raw.githubusercontent.com/jastfan/Fondpeace/master/scripts/install.ps1 | iex
```

**macOS / Linux (Bash):**
```bash
curl -fsSL https://raw.githubusercontent.com/jastfan/Fondpeace/master/scripts/install.sh | bash
```

### Option B: Manual GUI Install (2 Clicks, Works Offline)
1. Download **[`fondpeace-agent.vsix`](https://github.com/jastfan/Fondpeace/releases/latest/download/fondpeace-agent.vsix)**.
2. Open **VS Code / Cursor / VSCodium** -> press **`Ctrl+Shift+X`** (Extensions).
3. Click **`...`** (top-right of Extensions sidebar) -> **Install from VSIX...** -> pick the downloaded `.vsix`.
4. Press **`Ctrl+L`** to open **FondPeace**.

> [!WARNING]
> **Windows Users:** Do **NOT** double-click `.vsix` directly in Windows File Explorer — Windows links `.vsix` to Microsoft Visual Studio Installer (`VSIXInstaller.exe`), which fails with `"One or more extensions are for Visual Studio Code"`. Always run the **PowerShell command** above OR install inside VS Code via **Extensions -> `...` -> Install from VSIX...** (or `code --install-extension path\to\fondpeace-agent.vsix`).

### Option C: Full Desktop IDE (FondPeace Studio)
Want everything pre-configured out of the box? Download **`FondPeace StudioUserSetup-x64-*.exe`** from **[FondPeace Studio Releases](https://github.com/jastfan/Fondpeace-studio/releases/latest)** and run the installer.

> **Requirements:** Python 3.9+ in `PATH` for the local sidecar agent runtime (`agent.py` uses pure Python stdlib — zero pip installs required). Bring your own key (Gemini, Groq, OpenRouter, OpenAI, Anthropic) or run free locally with **Ollama**, **LM Studio**, or **9Router**.

---

## <a id="agents"></a>20 Autonomous Specialist Agents (`~/Desktop/FondPeace`)

FondPeace automatically syncs executable `.py` and `.json` files for every specialist into `~/Desktop/FondPeace/` so every editor window and terminal script shares your team:

- **Leadership & Coordination:** `manager` (Coordinator), `assistant` (Manager's Executive Assistant), `planner` (RO)
- **Engineering & Quality:** `coder`, `debugger`, `refactorer`, `ui_designer`, `tester`, `reviewer` (RO), `security` (RO)
- **Operations & Data:** `devops_ci`, `sql_db`, `perf_profiler`, `docs`
- **Intelligence & Self-Evolution:** `github_scout` (RO non-duplicate GitHub/`AGENTS.md`/`.env.example` scanner), `cross_folder` (multi-folder navigator), `scraper` (web scraper), `architect` (RO), `researcher` (RO), `improver` (log & eval rule self-improver)

Run any agent directly from terminal too:
```powershell
python ~/Desktop/FondPeace/coder.py --info
python ~/Desktop/FondPeace/github_scout.py --scout "AGENTS.md mcp server"
python ~/Desktop/FondPeace/coder.py "Inspect auth flow" --workspace C:\path\to\project
```

---

## Shortcuts & UI Entrypoints

- **`Ctrl+L`** — Open / focus **FondPeace** AI Chat sidebar
- **`Ctrl+I`** — Open full-tab **Agent Workspace** (Composer, Review Diffs, Graph, Improve)
- **`Ctrl+Shift+M`** — Open **Local Model Hub** (Hugging Face GGUF fit check + LM Studio / Ollama pull & load)
- **`Ctrl+K`** — Inline Diff Edit on selected code
- **Left Activity Bar (`FP`)** — Specialist Agent Launcher & Workspace Explorer
- **Bottom Status Bar (`FondPeace`) / Top-Right Sparkle (`✦`)** — Quick Hub Menu

---

## Build from Source

```bash
npm install
npm run compile
npx @vscode/vsce package --no-dependencies -o fondpeace-agent.vsix
```

- Automated build & GitHub Release pipeline: `.github/workflows/ci-extension.yml` and `.github/workflows/publish-extension.yml`.
- Marketplace setup notes (VS Code Marketplace + Open VSX): [PUBLISHING.md](./PUBLISHING.md).
- License: [MIT](./LICENSE).
