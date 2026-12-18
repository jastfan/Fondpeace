# FondPeace Publishing Guide (December 2026)

Every distribution channel is separate, clean, and uses one identity:
- **Brand / Extension ID:** `fondpeace.fondpeace-agent` (`displayName: "FondPeace"`)
- **Extension Repo:** `https://github.com/jastfan/Fondpeace`
- **Custom IDE Repo:** `https://github.com/jastfan/Fondpeace-studio`

---

## 1. Visual Studio Code Marketplace (Microsoft VS Code Users)

**URL:** https://marketplace.visualstudio.com/manage  
**Account to use:** Personal Microsoft Account tied to your permanent personal Gmail (the same Gmail linked with GitHub; avoid school/work emails).

### Setup Steps
1. Open https://marketplace.visualstudio.com/manage -> Sign in -> **Create publisher**:
   - **Name:** `FondPeace`
   - **ID:** `fondpeace` (must match `"publisher": "fondpeace"` in `package.json`)
2. Open Azure DevOps (https://dev.azure.com) with the **same Microsoft account** -> top-right User Settings -> **Personal access tokens** -> **+ New Token**:
   - **Organization:** `All accessible organizations`
   - **Scopes:** Custom defined -> **Marketplace** -> check **Manage**
   - Copy the token (`VSCE_PAT`). *(Note: Microsoft retires global PATs on Jan 27, 2027 — this repo's publish workflow also supports OIDC `--oidc` via `@vscode/vsce@latest` once you add a Trusted Publishing policy in Marketplace settings.)*
3. Add `VSCE_PAT` in GitHub Repo (`jastfan/Fondpeace` -> Settings -> Secrets and variables -> Actions -> New repository secret).

### Publish Commands (CLI or CI)
```bash
# Local CLI publish (one-time login or pass -p):
npm ci && npm run compile
npx @vscode/vsce package --no-dependencies -o fondpeace-agent.vsix
npx @vscode/vsce publish --packagePath fondpeace-agent.vsix -p "<VSCE_PAT>"

# Automated via GitHub Actions (triggers on version tag push):
git tag v1.2.1 && git push origin v1.2.1
```

---

## 2. Open VSX Registry (Cursor, Windsurf, VSCodium, FondPeace Studio Users)

**URL:** https://open-vsx.org/  
**Account to use:** Your existing **`jastfan`** GitHub account (`Log in with GitHub`).

### Setup Steps (All 3 Are Mandatory)
1. Sign in at https://open-vsx.org/ using **GitHub (`jastfan`)**.
2. Create / sign in to an **Eclipse Foundation** account at https://accounts.eclipse.org/ linked to the **exact same `jastfan` GitHub username**, then return to Open VSX -> **Settings -> Profile** and sign the **Open VSX Publisher Agreement** (without signing, upload returns HTTP `403`).
3. Create namespace **`fondpeace`** in Open VSX User Settings (or via CLI below), then generate an **Access Token** under **Settings -> Access Tokens** (`OVSX_PAT`).
4. Add `OVSX_PAT` in GitHub Repo (`jastfan/Fondpeace` -> Settings -> Secrets and variables -> Actions -> New repository secret). *(After your first PAT publish, you can enable Open VSX Trusted Publishing (`--trusted-publishing`) and drop PAT secrets altogether.)*

### Publish Commands
```bash
npx --yes ovsx@latest create-namespace fondpeace -p "<OVSX_PAT>"   # first time only
npx --yes ovsx@latest publish fondpeace-agent.vsix -p "<OVSX_PAT>"
```

---

## 3. GitHub Releases — `jastfan/Fondpeace` (Standalone `.vsix`)

- **Files uploaded:** `fondpeace-agent-<version>.vsix`
- **Automated by:** `.github/workflows/publish-extension.yml` whenever you push a `v*` tag (or run **Actions -> Publish FondPeace Extension -> Run workflow**).
- **Visibility tip:** Keep `jastfan/Fondpeace` **Public** before Marketplace launch so `repository` / `issues` links work for users and GitHub Actions has unlimited minutes.

---

## 4. FondPeace Studio Desktop Installers — `jastfan/Fondpeace-studio`

- **Files uploaded per Windows release:**
  1. `FondPeace StudioUserSetup-x64-<version>.exe`
  2. `FondPeace StudioUserSetup-x64-<version>.exe.sha256`
  3. `FondPeace Studio-win32-x64-<version>.zip`
  4. `FondPeace Studio-win32-x64-<version>.zip.sha256`
- **How to build & publish:**
  1. GitHub Actions workflow **CI - Build - Windows** builds and validates `bin-x64` artifacts (including bundled `fondpeace-agent`).
  2. Download `bin-x64` from the passing GitHub Actions run (`gh run download <RUN_ID> -n bin-x64 -R jastfan/Fondpeace-studio`) or publish straight to GitHub Releases:
     ```powershell
     gh release create v1.143.18432 FondPeace* --repo jastfan/Fondpeace-studio --title "FondPeace Studio 1.143.18432" --generate-notes
     ```
