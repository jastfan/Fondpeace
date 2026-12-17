# Publishing & Repository Guide — FondPeace Extension

## Why `fondpeace` Doesn't Appear Yet in Standard Microsoft VS Code Search

- **Inside FondPeace Studio:** `FondPeace` is bundled directly and surfaced locally inside the IDE's built-in extension search.
- **Inside standard Microsoft VS Code:** VS Code queries **Microsoft's online Visual Studio Marketplace** (`marketplace.visualstudio.com`), whereas Open VSX (`open-vsx.org`) powers Cursor, Windsurf, VSCodium, and FondPeace Studio. Until a publisher uploads `fondpeace-agent-*.vsix` to those two online registries, searching `"fondpeace"` in stock VS Code will return empty results.

---

## How Leading AI Coding Tools Structure Repos & Distribution

| Product | Architecture | GitHub Repositories | Extension Publishing |
| --- | --- | --- | --- |
| **Cline / Continue** | Extension-first (runs inside VS Code, Cursor, Windsurf, VSCodium, FondPeace Studio) | Dedicated extension repo (`cline/cline`, `continuedev/continue`) | Publishes `.vsix` to **both** VS Marketplace (`VSCE_PAT`) and Open VSX (`OVSX_PAT`) |
| **Cursor / Windsurf** | Full AI IDE fork of VS Code + bundled AI capabilities | Private/dedicated IDE repo + release binaries | Points IDE search to **Open VSX** (MS ToU forbids forks using MS Marketplace directly) and distributes desktop installers via Releases + auto-updater |
| **FondPeace (Recommended)** | **2 Clean Repositories** (Hybrid Best-of-Both) | 1. **`fondpeace`** (Extension + Sidecar + Desktop `.py` Agents)<br>2. **`fondpeace-studio`** (Full AI IDE Binaries & Windows/Mac/Linux Installers) | Publishes `fondpeace-agent-*.vsix` to **both** VS Marketplace & Open VSX AND ships pre-bundled in **`fondpeace-studio`** Releases |

---

## Automated vs. Manual Setup Checklist

### Already Automated in This Repo
- Valid extension manifest (`publisher: "fondpeace"`, `name: "fondpeace-agent"`, `icon: "media/icon.png"`).
- `npm run package` -> `fondpeace-agent-*.vsix` standalone bundler.
- `.github/workflows/ci-extension.yml` -> compiles TypeScript, checks all Python sidecar modules + Desktop `.py` agent generation, uploads `.vsix` artifact.
- `.github/workflows/publish-extension.yml` -> creates GitHub Releases and automatically publishes to VS Code Marketplace & Open VSX whenever `VSCE_PAT` / `OVSX_PAT` secrets exist and you push a tag (`git tag v1.2.1 && git push --tags`).

### Manual Steps You Control (Account / Secret / Repo Renaming)

1. **Create Publisher & Personal Access Tokens (once per account):**
   - **Visual Studio Marketplace (`VSCE_PAT`):**
     1. Visit [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) -> Create Publisher ID **`fondpeace`**.
     2. Generate an Azure DevOps PAT (Organization: **All accessible organizations**, Scope: **Marketplace -> Manage**).
   - **Open VSX (`OVSX_PAT`):**
     1. Visit [open-vsx.org](https://open-vsx.org/) -> Sign in with GitHub -> Create Namespace **`fondpeace`** -> Generate Access Token.
2. **Add Secrets to GitHub Actions:**
   - In GitHub Repo -> **Settings -> Secrets and variables -> Actions -> New repository secret**:
     - `VSCE_PAT`
     - `OVSX_PAT`
3. **Optional Clean Repo Naming (Run Once When Ready):**
   - Extension repo: `gh repo rename fondpeace --repo jastfan/hellogemini-agent --yes`
   - Studio IDE repo: `gh repo rename fondpeace-studio --repo jastfan/vscodium --yes`
   - After renaming on GitHub, update `"repository"`, `"homepage"`, and `"bugs"` in `package.json` to `jastfan/fondpeace`.
4. **Local Side-Load Test in Standard VS Code Right Now (Zero Marketplace Wait):**
   ```powershell
   code --install-extension C:\dev\fondpeace-agent-1.2.0.vsix --force
   ```
