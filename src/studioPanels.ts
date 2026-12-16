import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { SecretManager } from "./secrets";

export interface ControlCenterState {
  mode: string;
  role: string;
  provider: string;
  model: string;
  inlineCompletions: boolean;
  nativeTools: boolean;
  approvalPolicy: string;
  showWelcomeOnStartup: boolean;
  theme: string;
  trusted: boolean;
  hasFolder: boolean;
  hasAnyKeyOrLocal: boolean;
  rulesFiles: string[];
  features?: Record<string, boolean>;
  costUsd?: number;
  keyStatus: Array<{ providerId: string; label: string; envVar: string; configured: boolean; masked: string }>;
}

const BRAND_SVG = `<svg width="52" height="52" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="hgG1" x1="16" y1="20" x2="112" y2="108" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#2563EB"/>
      <stop offset="55%" stop-color="#3B82F6"/>
      <stop offset="100%" stop-color="#38BDF8"/>
    </linearGradient>
    <linearGradient id="hgG2" x1="64" y1="28" x2="64" y2="100" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E0F7FF"/>
      <stop offset="60%" stop-color="#7DD3FC"/>
      <stop offset="100%" stop-color="#0EA5E9"/>
    </linearGradient>
  </defs>
  <path d="M44 26L14 64L44 102" stroke="url(#hgG1)" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M84 26L114 64L84 102" stroke="url(#hgG1)" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M64 30L72 56L98 64L72 72L64 98L56 72L30 64L56 56Z" fill="url(#hgG2)"/>
  <path d="M90 28L93 37L102 40L93 43L90 52L87 43L78 40L87 37Z" fill="#38BDF8"/>
</svg>`;

function sharedCss(): string {
  return `
  :root {
    --bg: var(--vscode-editor-background, #0B1120);
    --card: var(--vscode-sideBar-background, #0F172A);
    --fg: var(--vscode-foreground, #E2E8F0);
    --muted: var(--vscode-descriptionForeground, #94A3B8);
    --bd: var(--vscode-widget-border, rgba(148,163,184,0.22));
    --btn: var(--vscode-button-background, #2563EB);
    --btn-fg: var(--vscode-button-foreground, #FFFFFF);
    --sec: var(--vscode-button-secondaryBackground, #1E293B);
    --sec-fg: var(--vscode-button-secondaryForeground, #E2E8F0);
    --accent: var(--vscode-textLink-foreground, #38BDF8);
    --ok: #10B981;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 28px 32px;
    background: var(--bg); color: var(--fg);
    font-family: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
    font-size: 13px; line-height: 1.5;
  }
  .wrap { max-width: 960px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
  .hero { display: flex; align-items: center; gap: 16px; border-bottom: 1px solid var(--bd); padding-bottom: 18px; }
  .hero h1 { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -0.02em; }
  .hero p { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .card {
    background: var(--card); border: 1px solid var(--bd); border-radius: 10px;
    padding: 14px 16px; display: flex; flex-direction: column; gap: 8px;
  }
  .card h3 { margin: 0; font-size: 14px; font-weight: 600; display: flex; align-items: center; justify-content: space-between; }
  .card p { margin: 0; color: var(--muted); font-size: 12px; }
  button, select {
    background: var(--sec); color: var(--sec-fg); border: 1px solid var(--bd);
    border-radius: 6px; padding: 6px 11px; font-size: 12px; cursor: pointer; font-family: inherit;
  }
  button.primary { background: var(--btn); color: var(--btn-fg); border-color: transparent; font-weight: 600; }
  button:hover { opacity: 0.92; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .step {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 10px 12px; border: 1px solid var(--bd); border-radius: 8px; background: var(--bg);
  }
  .step-done { border-color: rgba(16,185,129,0.5); }
  .badge { font-size: 10.5px; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--bd); color: var(--muted); }
  .badge.ok { border-color: rgba(16,185,129,0.5); color: var(--ok); }
  kbd {
    display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px;
    font-family: var(--vscode-editor-font-family, monospace);
    border: 1px solid var(--bd); background: var(--bg); color: var(--accent);
  }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--bd); font-size: 12.5px; }
  th { color: var(--muted); font-weight: 600; }
  code { font-family: var(--vscode-editor-font-family, monospace); font-size: 11.5px; color: var(--accent); }
`;
}

export class StudioPanels implements vscode.Disposable {
  private welcomePanel?: vscode.WebviewPanel;
  private shortcutsPanel?: vscode.WebviewPanel;
  private settingsPanel?: vscode.WebviewPanel;

  constructor(
    private readonly secretManager: SecretManager,
    private readonly getControlState: () => Promise<ControlCenterState>,
    private readonly onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>
  ) {}

  async openWelcome(): Promise<void> {
    if (this.welcomePanel) {
      this.welcomePanel.reveal(vscode.ViewColumn.One);
      await this.refreshWelcome();
      return;
    }
    this.welcomePanel = vscode.window.createWebviewPanel(
      "hellogemini.welcome",
      "Welcome — HelloGemini Studio",
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    this.welcomePanel.onDidDispose(() => { this.welcomePanel = undefined; });
    this.welcomePanel.webview.onDidReceiveMessage(async (msg) => {
      await this.dispatchAction(String(msg?.action || ""), msg || {});
      await this.refreshWelcome();
    });
    await this.refreshWelcome();
  }

  async openShortcuts(): Promise<void> {
    if (this.shortcutsPanel) {
      this.shortcutsPanel.reveal(vscode.ViewColumn.Beside);
      return;
    }
    this.shortcutsPanel = vscode.window.createWebviewPanel(
      "hellogemini.shortcuts",
      "Keyboard Shortcuts — HelloGemini Studio",
      vscode.ViewColumn.Beside,
      { enableScripts: true }
    );
    this.shortcutsPanel.onDidDispose(() => { this.shortcutsPanel = undefined; });
    this.shortcutsPanel.webview.onDidReceiveMessage(async (msg) => {
      await this.dispatchAction(String(msg?.action || ""), msg || {});
    });
    const nonce = crypto.randomBytes(16).toString("hex");
    this.shortcutsPanel.webview.html = this.buildShortcutsHtml(nonce);
  }

  async openSettingsCenter(): Promise<void> {
    if (this.settingsPanel) {
      this.settingsPanel.reveal(vscode.ViewColumn.One);
      await this.refreshSettingsCenter();
      return;
    }
    this.settingsPanel = vscode.window.createWebviewPanel(
      "hellogemini.settingsCenter",
      "Control Center — HelloGemini Studio",
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    this.settingsPanel.onDidDispose(() => { this.settingsPanel = undefined; });
    this.settingsPanel.webview.onDidReceiveMessage(async (msg) => {
      await this.dispatchAction(String(msg?.action || ""), msg || {});
      await this.refreshSettingsCenter();
    });
    await this.refreshSettingsCenter();
  }

  async refreshOpenPanels(): Promise<void> {
    if (this.welcomePanel) await this.refreshWelcome();
    if (this.settingsPanel) await this.refreshSettingsCenter();
  }

  private async dispatchAction(action: string, payload: Record<string, unknown>): Promise<void> {
    if (action === "openFolder") {
      await vscode.commands.executeCommand("workbench.action.files.openFolder");
    } else if (action === "setApiKey") {
      await vscode.commands.executeCommand("hellogemini.setApiKey");
    } else if (action === "openModelHub") {
      await vscode.commands.executeCommand("hellogemini.openModelHub");
    } else if (action === "openAgentWorkspace") {
      await vscode.commands.executeCommand("hellogemini.openAgentWorkspace");
    } else if (action === "openChat") {
      await vscode.commands.executeCommand("hellogemini.openChat");
    } else if (action === "openShortcuts") {
      await this.openShortcuts();
    } else if (action === "openSettingsCenter") {
      await this.openSettingsCenter();
    } else if (action === "openRawSettings") {
      await vscode.commands.executeCommand("workbench.action.openSettings", "@ext:hellogemini.hellogemini-agent");
    } else if (action === "setTheme" && payload.theme) {
      await vscode.workspace.getConfiguration("workbench").update("colorTheme", String(payload.theme), vscode.ConfigurationTarget.Global);
    } else if (action === "toggleWelcomeStartup") {
      const cfg = vscode.workspace.getConfiguration("hellogemini");
      await cfg.update("showWelcomeOnStartup", Boolean(payload.value), vscode.ConfigurationTarget.Global);
    } else if (action === "createRulesFile") {
      await this.createOrOpenRulesFile();
    } else {
      await this.onAction(action, payload);
    }
  }

  private async createOrOpenRulesFile(): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      void vscode.window.showWarningMessage("Open a workspace folder before creating .hellogemini/rules.md.");
      return;
    }
    const rulesPath = path.join(folder.uri.fsPath, ".hellogemini", "rules.md");
    if (!fs.existsSync(rulesPath)) {
      if (!vscode.workspace.isTrusted) {
        void vscode.window.showWarningMessage("Restricted Mode: Creating .hellogemini/rules.md requires Workspace Trust.");
        return;
      }
      fs.mkdirSync(path.dirname(rulesPath), { recursive: true });
      fs.writeFileSync(
        rulesPath,
        "# Project Rules (HelloGemini Studio)\n\n- Keep changes minimal and well-tested.\n- Never commit secrets or API keys.\n",
        "utf8"
      );
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(rulesPath));
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  private async refreshWelcome(): Promise<void> {
    if (!this.welcomePanel) return;
    const nonce = crypto.randomBytes(16).toString("hex");
    const st = await this.getControlState();
    this.welcomePanel.webview.html = this.buildWelcomeHtml(nonce, st);
  }

  private async refreshSettingsCenter(): Promise<void> {
    if (!this.settingsPanel) return;
    const nonce = crypto.randomBytes(16).toString("hex");
    const st = await this.getControlState();
    this.settingsPanel.webview.html = this.buildSettingsCenterHtml(nonce, st);
  }

  private buildWelcomeHtml(nonce: string, st: ControlCenterState): string {
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const curTheme = esc(st.theme || "HelloGemini Dark");
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<title>Welcome — HelloGemini Studio</title><style>${sharedCss()}</style></head><body>
<div class="wrap">
  <div class="hero">
    ${BRAND_SVG}
    <div>
      <h1>HelloGemini Studio</h1>
      <p>AI-first code editor &amp; autonomous engineering workspace — local models, cloud BYOK, diff approvals &amp; multi-agent workflows.</p>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <h3>1. Open Project <span class="badge ${st.hasFolder ? "ok" : ""}">${st.hasFolder ? "Open" : "Start"}</span></h3>
      <p>Open a repository to activate workspace search, Git review, and multi-file agent edits.</p>
      <div class="row"><button class="primary" data-act="openFolder">Open Folder...</button></div>
    </div>
    <div class="card">
      <h3>2. Agent Workspace <span class="badge">Ctrl+I</span></h3>
      <p>Launch the full-tab Agent Workspace with live chat, plan checklist, diff queue &amp; checkpoints.</p>
      <div class="row"><button class="primary" data-act="openAgentWorkspace">Open Workspace</button><button data-act="openChat">Sidebar (Ctrl+L)</button></div>
    </div>
    <div class="card">
      <h3>3. Keys &amp; Models <span class="badge ${st.hasAnyKeyOrLocal ? "ok" : ""}">${st.hasAnyKeyOrLocal ? "Ready" : "Setup"}</span></h3>
      <p>Add OpenRouter/Gemini/OpenAI keys in SecretStorage or browse Hugging Face GGUFs sized for your RAM.</p>
      <div class="row"><button data-act="setApiKey">Add API Key</button><button data-act="openModelHub">Model Hub (Ctrl+Shift+M)</button></div>
    </div>
    <div class="card">
      <h3>4. Shortcuts &amp; Control <span class="badge">Ctrl+Alt+S</span></h3>
      <p>Configure approval policies, project rules, inline autocomplete &amp; keybindings.</p>
      <div class="row"><button data-act="openShortcuts">Cheat Sheet</button><button data-act="openSettingsCenter">Control Center</button></div>
    </div>
  </div>

  <div class="card">
    <h3>First-Run Onboarding Walkthrough</h3>
    <div class="step ${st.hasFolder ? "step-done" : ""}">
      <div><strong>Step 1 — Open a workspace folder</strong><div style="color:var(--muted);font-size:12px;">Folder trust keeps Ask/Plan/Explore read-only until you trust a project.</div></div>
      <button data-act="openFolder">${st.hasFolder ? "Switch Folder" : "Open Folder"}</button>
    </div>
    <div class="step ${st.hasAnyKeyOrLocal ? "step-done" : ""}">
      <div><strong>Step 2 — Connect an API Key or Local Model</strong><div style="color:var(--muted);font-size:12px;">Store cloud keys safely in OS SecretStorage or pull a local GGUF in Model Hub.</div></div>
      <div class="row"><button data-act="setApiKey">Add Key</button><button data-act="openModelHub">Model Hub</button></div>
    </div>
    <div class="step">
      <div><strong>Step 3 — Choose HelloGemini Studio Theme</strong><div style="color:var(--muted);font-size:12px;">Current: <code>${curTheme}</code></div></div>
      <div class="row">
        <button data-theme="HelloGemini Dark">Dark</button>
        <button data-theme="HelloGemini Light">Light</button>
        <button data-theme="HelloGemini High Contrast">High Contrast</button>
      </div>
    </div>
    <div class="step">
      <div><strong>Step 4 — Try Your First Task in Agent Workspace</strong><div style="color:var(--muted);font-size:12px;">Use <code>@codebase</code>, <code>@diff</code>, <code>/team</code>, or <code>Ctrl+K</code> inline edit.</div></div>
      <button class="primary" data-act="openAgentWorkspace">Launch Agent Workspace</button>
    </div>
  </div>

  <div class="row" style="justify-content:space-between;color:var(--muted);font-size:12px;">
    <label class="row" style="cursor:pointer;">
      <input id="chk-startup" type="checkbox" ${st.showWelcomeOnStartup ? "checked" : ""} />
      <span>Show Welcome page on startup</span>
    </label>
    <span>Shortcuts: <kbd>Ctrl+L</kbd> Chat · <kbd>Ctrl+I</kbd> Agent Workspace · <kbd>Ctrl+K</kbd> Inline Edit · <kbd>Ctrl+Shift+M</kbd> Model Hub</span>
  </div>
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
    vscode.postMessage({ action: el.getAttribute('data-act') });
  }));
  document.querySelectorAll('[data-theme]').forEach(el => el.addEventListener('click', () => {
    vscode.postMessage({ action: 'setTheme', theme: el.getAttribute('data-theme') });
  }));
  const chk = document.getElementById('chk-startup');
  if (chk) chk.addEventListener('change', () => vscode.postMessage({ action: 'toggleWelcomeStartup', value: chk.checked }));
</script></body></html>`;
  }

  private buildShortcutsHtml(nonce: string): string {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<title>Shortcuts — HelloGemini Studio</title><style>${sharedCss()}</style></head><body>
<div class="wrap">
  <div class="hero">${BRAND_SVG}<div><h1>Keyboard Shortcuts &amp; Command Reference</h1><p>Fast AI-first controls compatible with Cursor / Windsurf / Antigravity muscle memory.</p></div></div>
  <div class="card"><h3>Global Shortcuts</h3><table>
    <tr><th>Shortcut</th><th>Action</th><th>Description</th></tr>
    <tr><td><kbd>Ctrl+L</kbd></td><td>Focus Chat Panel</td><td>Opens/focuses the HelloGemini Agent sidebar</td></tr>
    <tr><td><kbd>Ctrl+I</kbd></td><td>Open Agent Workspace</td><td>Opens the full editor-tab Agent Workspace (Expanded/Compact)</td></tr>
    <tr><td><kbd>Ctrl+K</kbd></td><td>Inline Edit</td><td>Surgical selection/cursor edit previewed in <code>vscode.diff</code></td></tr>
    <tr><td><kbd>Ctrl+Shift+M</kbd></td><td>Model Hub</td><td>Opens Hugging Face GGUF search, RAM fit &amp; local model manager</td></tr>
    <tr><td><kbd>Ctrl+Alt+S</kbd></td><td>Shortcut Cheat Sheet</td><td>Opens this reference panel</td></tr>
  </table></div>
  <div class="grid">
    <div class="card"><h3>@ Context Mentions</h3>
      <p><code>@file</code> — Search &amp; attach workspace files</p>
      <p><code>@codebase</code> — BM25 + SQLite symbol ranked snippets</p>
      <p><code>@diff</code> — Current staged + unstaged Git diff</p>
      <p><code>@git</code> — Repository status, commits &amp; diff</p>
      <p><code>@problems</code> — Active compiler/LSP diagnostics</p>
      <p><code>@terminal</code> — Recent agent terminal output</p>
    </div>
    <div class="card"><h3>/ Slash Commands</h3>
      <p><code>/team &lt;goal&gt;</code> — 3-stage multi-agent pipeline</p>
      <p><code>/plan</code> / <code>/ask</code> / <code>/agent</code> — Quick mode switch</p>
      <p><code>/workspace</code> — Open full Agent Workspace tab</p>
      <p><code>/models</code> / <code>/explore</code> / <code>/improve</code> — Switch tabs</p>
      <p><code>/rules</code> — Open/create project rules file</p>
      <p><code>/compact</code> / <code>/undo</code> / <code>/theme</code> — Utilities</p>
    </div>
  </div>
</div></body></html>`;
  }

  private buildSettingsCenterHtml(nonce: string, st: ControlCenterState): string {
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const keysRows = st.keyStatus.map((k) =>
      `<tr><td><strong>${esc(k.label)}</strong><div style="color:var(--muted);font-size:11px;"><code>${esc(k.envVar)}</code></div></td>` +
      `<td><span class="badge ${k.configured ? "ok" : ""}">${k.configured ? "Configured (" + esc(k.masked) + ")" : "Not set"}</span></td>` +
      `<td><button data-act="setApiKey">Manage Keys</button></td></tr>`
    ).join("");
    const rulesTxt = st.rulesFiles.length ? st.rulesFiles.map((r) => `<code>${esc(r)}</code>`).join(", ") : "None detected yet (.hellogemini/rules.md, AGENTS.md, .cursorrules, .windsurfrules)";
    const featEntries = Object.entries(st.features || {});
    const featHtml = featEntries.map(([fk, fv]) =>
      `<button data-feature="${esc(fk)}" class="${fv ? "primary" : ""}" style="font-size:11px;padding:4px 8px;">${esc(fk)}: ${fv ? "ON" : "OFF"}</button>`
    ).join("");
    const pol = st.approvalPolicy || "manual-writes";
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<title>Control Center — HelloGemini Studio</title><style>${sharedCss()}</style></head><body>
<div class="wrap">
  <div class="hero">${BRAND_SVG}<div><h1>HelloGemini Control Center</h1><p>Unified settings hub for Keys, Models, Modes, Approvals, Feature Flags, Project Rules &amp; Themes.</p></div></div>
  <div class="grid">
    <div class="card"><h3>Theme &amp; Appearance</h3><p>Active: <code>${esc(st.theme)}</code></p>
      <div class="row"><button data-theme="HelloGemini Dark">Dark</button><button data-theme="HelloGemini Light">Light</button><button data-theme="HelloGemini High Contrast">High Contrast</button></div>
    </div>
    <div class="card"><h3>Approvals &amp; Trust</h3><p>Workspace: <code>${st.trusted ? "Trusted" : "Restricted Mode"}</code> · Policy: <code>${esc(pol)}</code></p>
      <div class="row">
        <button class="${pol === "manual-writes" ? "primary" : ""}" data-approval="manual-writes">Guarded (Auto-Read)</button>
        <button class="${pol === "auto-safe" ? "primary" : ""}" data-approval="auto-safe">Auto-Safe Allowlist</button>
        <button class="${pol === "manual-all" ? "primary" : ""}" data-approval="manual-all">Strict (Ask Every)</button>
      </div>
    </div>
    <div class="card"><h3>Editor AI Features</h3><p>Tab Autocomplete: <code>${st.inlineCompletions ? "ON" : "OFF"}</code> · Tools: <code>${st.nativeTools ? "Native" : "JSON"}</code></p>
      <div class="row"><button data-act="toggleInlineCompletions">Toggle Tab AI</button><button data-act="toggleNativeTools">Toggle Native Tools</button></div>
    </div>
  </div>
  <div class="card">
    <h3>Phase I Feature Flags (hellogemini.features.*)</h3>
    <p>Toggle advanced Studio subsystems independently; changes persist in user settings and sync live to the sidecar.</p>
    <div class="row">${featHtml || '<span style="color:var(--muted);">Loading flags...</span>'}</div>
  </div>
  <div class="card">
    <h3>Active Project Rules</h3>
    <p>${rulesTxt}</p>
    <div class="row"><button class="primary" data-act="createRulesFile">Open / Create .hellogemini/rules.md</button><button data-act="openAgentWorkspace">Open Agent Workspace</button><button data-act="openRawSettings">All Studio Settings (@ext:hellogemini)</button></div>
  </div>
  <div class="card"><h3>API Keys (OS SecretStorage)</h3><table><tr><th>Provider</th><th>Status</th><th>Action</th></tr>${keysRows}</table></div>
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
    vscode.postMessage({ action: el.getAttribute('data-act') });
  }));
  document.querySelectorAll('[data-theme]').forEach(el => el.addEventListener('click', () => {
    vscode.postMessage({ action: 'setTheme', theme: el.getAttribute('data-theme') });
  }));
  document.querySelectorAll('[data-feature]').forEach(el => el.addEventListener('click', () => {
    vscode.postMessage({ action: 'toggleFeature', feature: el.getAttribute('data-feature') });
  }));
  document.querySelectorAll('[data-approval]').forEach(el => el.addEventListener('click', () => {
    vscode.postMessage({ action: 'setApprovalPolicy', policy: el.getAttribute('data-approval') });
  }));
</script></body></html>`;
  }

  dispose(): void {
    this.welcomePanel?.dispose();
    this.shortcutsPanel?.dispose();
    this.settingsPanel?.dispose();
  }
}
