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
| **FondPeace (Current Setup)** | **2 Clean Repositories** | 1. **`jastfan/Fondpeace`** (Extension + Sidecar + Desktop `.py` Agents)<br>2. **`jastfan/Fondpeace-studio`** (Full AI IDE Binaries & Windows/Mac/Linux Installers) | Publishes `fondpeace-agent-*.vsix` to **both** VS Marketplace & Open VSX AND bundles cleanly in **`Fondpeace-studio`** Releases |

---

## Automated vs. Manual Setup Checklist

### Already Automated in This Repo
- Valid extension manifest (`publisher: "fondpeace"`, `name: "fondpeace-agent"`, `icon: "media/icon.png"`).
- `npm run package` -> `fondpeace-agent-*.vsix` standalone bundler.
- `.github/workflows/ci-extension.yml` -> compiles TypeScript, checks all Python sidecar modules + Desktop `.py` agent generation, uploads `.vsix` artifact.
- `.github/workflows/publish-extension.yml` -> creates GitHub Releases and automatically publishes to VS Code Marketplace & Open VSX whenever `VSCE_PAT` / `OVSX_PAT` secrets exist and you push a tag (`git tag v1.2.1 && git push --tags`).

### Manual Steps You Control (Account / Secret / Repo Renaming)

1. **Repo Visibility Before Public Launch:**
   - Currently `jastfan/Fondpeace-studio` is **Public**, while `jastfan/Fondpeace` is **Private**.
   - Keep `jastfan/Fondpeace` **Private** while iterating privately, OR switch it to **Public** before Marketplace submission so public Marketplace homepage/issues links work and GitHub Actions gets unlimited free CI minutes.
2. **Create Publisher & Personal Access Tokens (Which Account to Use?):**
   - **Open VSX (`OVSX_PAT`):** Sign in at [open-vsx.org](https://open-vsx.org/) directly using **your exact `jastfan` GitHub account** (`Continue with GitHub`) -> Create Namespace **`fondpeace`** -> Settings -> Access Tokens -> Generate Token.
   - **Visual Studio Marketplace (`VSCE_PAT`):** Open [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) using your **Microsoft account** (use the same Gmail / personal email or create a Microsoft login tied to your GitHub Gmail — **avoid school/college work emails** that expire!). Create Publisher ID **`fondpeace`**, then go to Azure DevOps -> User Settings -> Personal Access Tokens -> Organization: **All accessible organizations** -> Scope: **Marketplace -> Manage**.
3. **Add Secrets to GitHub Actions (`jastfan/Fondpeace`):**
   - Open `https://github.com/jastfan/Fondpeace/settings/secrets/actions` -> **New repository secret**:
     - `VSCE_PAT`
     - `OVSX_PAT`
4. **Release & Publish to Both Marketplaces in One Tag:**
   ```bash
   git tag v1.2.1
   git push origin v1.2.1
   ```
5. **Local Side-Load Test in Standard VS Code Right Now (Zero Marketplace Wait):**
   ```powershell
   code --install-extension C:\dev\fondpeace-agent-1.2.0.vsix --force
   ```
