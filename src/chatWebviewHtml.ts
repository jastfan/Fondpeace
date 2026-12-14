export function getChatWebviewHtml(nonce: string, defaultProvider: string, defaultMode: string, defaultRole = "coder"): string {
  const safeDefaultProvider = JSON.stringify(defaultProvider || "lmstudio");
  const safeDefaultMode = JSON.stringify(defaultMode || "agent");
  const safeDefaultRole = JSON.stringify(defaultRole || "coder");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>HelloGemini Agent</title>
<style>
  :root {
    --bg: var(--vscode-sideBar-background, #181a1f);
    --fg: var(--vscode-foreground, #cccccc);
    --muted: var(--vscode-descriptionForeground, #8c93a0);
    --border: var(--vscode-panel-border, rgba(128,128,128,0.22));
    --card: var(--vscode-editor-background, #1e2127);
    --input-bg: var(--vscode-input-background, #262930);
    --input-fg: var(--vscode-input-foreground, #e5e7eb);
    --input-bd: var(--vscode-input-border, rgba(128,128,128,0.32));
    --btn: var(--vscode-button-background, #2563eb);
    --btn-fg: var(--vscode-button-foreground, #ffffff);
    --btn-hover: var(--vscode-button-hoverBackground, #1d4ed8);
    --sec-btn: var(--vscode-button-secondaryBackground, #2f333d);
    --sec-fg: var(--vscode-button-secondaryForeground, #e5e7eb);
    --accent: var(--vscode-textLink-foreground, #60a5fa);
    --ok: #34d399;
    --warn: #fbbf24;
    --err: #f87171;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
    font-size: var(--vscode-font-size, 13px);
  }
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }
  .header {
    padding: 7px 9px;
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 5px;
    background: var(--bg);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .header-btns {
    display: flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
  }
  .header-btns button {
    padding: 3px 6px;
    font-size: 11px;
  }
  .select-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    min-width: 0;
  }
  .select-row select {
    flex: 1 1 128px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: var(--muted);
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--warn);
    flex-shrink: 0;
  }
  .dot.ready { background: var(--ok); }
  .dot.err { background: var(--err); }
  .mode-bar {
    display: flex;
    background: var(--input-bg);
    border: 1px solid var(--input-bd);
    border-radius: 5px;
    padding: 2px;
    gap: 2px;
    flex: 1;
  }
  .mode-btn {
    flex: 1;
    border: none;
    background: transparent;
    color: var(--muted);
    padding: 3px 6px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 3px;
    cursor: pointer;
    text-align: center;
  }
  .mode-btn:hover { color: var(--fg); filter: none; }
  .mode-btn.active {
    background: var(--btn);
    color: var(--btn-fg);
  }
  .mode-desc {
    font-size: 10px;
    color: var(--muted);
    white-space: nowrap;
  }
  select, input[type="text"], input[type="password"] {
    background: var(--input-bg);
    color: var(--input-fg);
    border: 1px solid var(--input-bd);
    border-radius: 4px;
    padding: 4px 6px;
    font-size: 12px;
    min-width: 0;
  }
  select:focus, input:focus, textarea:focus {
    outline: 1px solid var(--vscode-focusBorder, var(--accent));
  }
  button {
    border: 1px solid transparent;
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 12px;
    cursor: pointer;
    background: var(--sec-btn);
    color: var(--sec-fg);
    flex-shrink: 0;
  }
  button:hover { filter: brightness(1.1); }
  button.primary {
    background: var(--btn);
    color: var(--btn-fg);
  }
  button.primary:hover { background: var(--btn-hover); filter: none; }
  button.success {
    background: #15803d;
    color: #ffffff;
  }
  button.success:hover { background: #166534; filter: none; }
  button.danger {
    background: rgba(239, 68, 68, 0.18);
    color: #fca5a5;
    border-color: rgba(239, 68, 68, 0.35);
  }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .drawer {
    border-bottom: 1px solid var(--border);
    background: var(--card);
    padding: 8px 10px;
    display: none;
    flex-direction: column;
    gap: 8px;
    max-height: 55vh;
    overflow-y: auto;
  }
  .drawer.open { display: flex; }
  .drawer-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .key-item, .ep-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg);
  }
  .key-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    gap: 6px;
  }
  .badge {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .badge.ok { color: var(--ok); border-color: rgba(52, 211, 153, 0.4); }
  .badge.warn { color: var(--warn); border-color: rgba(251, 191, 36, 0.45); }
  .badge.err { color: var(--err); border-color: rgba(248, 113, 113, 0.45); }
  .messages {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .empty {
    margin: auto 0;
    padding: 14px 12px;
    border: 1px dashed var(--border);
    border-radius: 8px;
    color: var(--muted);
    font-size: 12px;
    line-height: 1.5;
  }
  .msg {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 100%;
  }
  .msg-role {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .msg.user .msg-role { color: var(--accent); }
  .msg-body {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 10px;
    line-height: 1.48;
    word-break: break-word;
    white-space: pre-wrap;
  }
  .msg.user .msg-body {
    background: rgba(59, 130, 246, 0.12);
    border-color: rgba(59, 130, 246, 0.3);
  }
  .msg.error .msg-body {
    background: rgba(239, 68, 68, 0.12);
    border-color: rgba(239, 68, 68, 0.35);
    color: #fca5a5;
  }
  .msg-body pre {
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 8px;
    overflow-x: auto;
    margin: 6px 0;
    white-space: pre;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
    font-size: 12px;
  }
  .msg-body code {
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
    font-size: 12px;
    background: rgba(128, 128, 128, 0.18);
    padding: 1px 4px;
    border-radius: 3px;
  }
  .msg-body pre code { background: transparent; padding: 0; }
  .msg-meta {
    font-size: 10px;
    color: var(--muted);
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .tool-log {
    border: 1px solid var(--border);
    border-radius: 5px;
    background: rgba(128, 128, 128, 0.06);
    padding: 5px 8px;
    font-size: 11px;
    min-width: 0;
    max-width: 100%;
  }
  .tool-log-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    color: var(--muted);
  }
  .tool-log-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
  }
  .tool-log-body {
    display: none;
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--border);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 160px;
    overflow-y: auto;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
    font-size: 11px;
    color: var(--fg);
  }
  .tool-log.open .tool-log-body { display: block; }
  .plan-card, .approval-card {
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--card);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }
  .approval-card.pending {
    border-color: rgba(251, 191, 36, 0.65);
    box-shadow: 0 0 0 1px rgba(251, 191, 36, 0.18);
  }
  .approval-card.applied, .approval-card.done, .approval-card.approved {
    border-color: rgba(52, 211, 153, 0.5);
  }
  .approval-card.rejected, .approval-card.error {
    border-color: rgba(248, 113, 113, 0.45);
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 11px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .hist-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg);
    cursor: pointer;
  }
  .hist-item.active {
    border-color: var(--accent);
    background: rgba(59, 130, 246, 0.1);
  }
  .hist-meta {
    font-size: 10px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .card-cmd {
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 6px 8px;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
    font-size: 11px;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .diff-preview {
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 6px 8px;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
    font-size: 11px;
    max-height: 150px;
    overflow: auto;
    white-space: pre;
  }
  .diff-line-add { color: #86efac; background: rgba(22, 163, 74, 0.18); display: block; }
  .diff-line-del { color: #fca5a5; background: rgba(220, 38, 38, 0.18); display: block; }
  .diff-line-hunk { color: #93c5fd; display: block; }
  .diff-line-ctx { color: var(--muted); display: block; }
  .card-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
  }
  .plan-list {
    margin: 2px 0 0 16px;
    padding: 0;
    font-size: 12px;
    line-height: 1.45;
  }
  .streaming-cursor::after {
    content: "▌";
    animation: blink 1s steps(1) infinite;
    margin-left: 2px;
  }
  @keyframes blink { 50% { opacity: 0; } }
  .composer {
    position: relative;
    border-top: 1px solid var(--border);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    background: var(--bg);
  }
  .at-popup {
    display: none;
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: calc(100% - 4px);
    max-height: 190px;
    overflow-y: auto;
    background: var(--card);
    border: 1px solid var(--accent);
    border-radius: 6px;
    box-shadow: 0 -4px 14px rgba(0, 0, 0, 0.45);
    z-index: 30;
    padding: 3px;
  }
  .at-popup.open { display: block; }
  .at-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 4px 7px;
    border-radius: 4px;
    font-size: 11px;
    cursor: pointer;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
  }
  .at-item:hover, .at-item.active {
    background: rgba(96, 165, 250, 0.22);
    color: #ffffff;
  }
  .at-kind {
    font-size: 9px;
    text-transform: uppercase;
    color: var(--muted);
    flex-shrink: 0;
  }
  .context-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 5px;
    flex-wrap: wrap;
    font-size: 10px;
  }
  .ctx-left, .ctx-right {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .ctx-chip {
    background: rgba(96, 165, 250, 0.14);
    border: 1px solid rgba(96, 165, 250, 0.4);
    color: #bfdbfe;
    border-radius: 10px;
    padding: 2px 7px;
    font-size: 10px;
    max-width: 175px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .ctx-chip.off {
    background: transparent;
    border-color: var(--border);
    color: var(--muted);
    text-decoration: line-through;
  }
  .token-chip {
    background: rgba(148, 163, 184, 0.12);
    border: 1px solid var(--border);
    color: var(--muted);
    border-radius: 10px;
    padding: 2px 6px;
    font-size: 10px;
    white-space: nowrap;
  }
  .ctx-btn {
    padding: 2px 6px;
    font-size: 10px;
    border-radius: 4px;
  }
  .info-banner {
    background: rgba(96, 165, 250, 0.1);
    border: 1px solid rgba(96, 165, 250, 0.32);
    color: #dbeafe;
    border-radius: 6px;
    padding: 6px 9px;
    font-size: 11px;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
  }
  textarea {
    width: 100%;
    min-height: 56px;
    max-height: 150px;
    resize: vertical;
    background: var(--input-bg);
    color: var(--input-fg);
    border: 1px solid var(--input-bd);
    border-radius: 5px;
    padding: 7px 8px;
    font-family: inherit;
    font-size: 13px;
    line-height: 1.4;
  }
  .composer-actions {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }
  .hint {
    font-size: 11px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tool-warn {
    display: none;
    background: rgba(251, 191, 36, 0.14);
    border: 1px solid rgba(251, 191, 36, 0.45);
    color: #fde68a;
    border-radius: 5px;
    padding: 5px 8px;
    font-size: 11px;
    line-height: 1.35;
  }
  .tool-warn.show { display: block; }
</style>
</head>
<body>
<div class="app">
  <div class="header">
    <div class="row">
      <div class="status-pill" id="status-pill" title="Sidecar connection">
        <span class="dot" id="status-dot"></span>
        <span id="status-text">Starting sidecar...</span>
      </div>
      <div class="header-btns">
        <button id="btn-hist" title="Saved chat sessions for this workspace">Hist</button>
        <button id="btn-sync" title="Refresh local/provider models">Sync</button>
        <button id="btn-keys" title="Configure API Keys (SecretStorage) & URLs">Keys</button>
        <button id="btn-new" title="New chat session">New</button>
      </div>
    </div>
    <div class="row">
      <div class="mode-bar" role="tablist" aria-label="Agent Mode">
        <button class="mode-btn" data-mode="agent" title="VS Code Tools + Diff Approvals">Agent</button>
        <button class="mode-btn" data-mode="plan" title="Read-only inspection + Plan">Plan</button>
        <button class="mode-btn" data-mode="ask" title="Direct streaming Q&A">Ask</button>
      </div>
      <select id="role-select" title="Specialist Agent Role" style="max-width:132px;font-size:11px;padding:3px 5px;flex:0 0 auto;">
        <option value="coder">Coder</option>
        <option value="architect">Architect (RO)</option>
        <option value="debugger">Debugger</option>
        <option value="refactorer">Refactorer</option>
        <option value="tester">Tester</option>
        <option value="reviewer">Reviewer (RO)</option>
        <option value="security">Security (RO)</option>
        <option value="researcher">Researcher (RO)</option>
        <option value="planner">Planner (RO)</option>
        <option value="improver">Self-Improver</option>
      </select>
    </div>
    <div class="select-row">
      <select id="provider-select" title="Select LLM Provider">
        <option value="openrouter">OpenRouter (:free / Pro)</option>
        <option value="lmstudio">LM Studio (1234)</option>
        <option value="ollama">Ollama (11434)</option>
        <option value="custom">OpenAI-Compat</option>
        <option value="openai">OpenAI</option>
        <option value="gemini">Google Gemini</option>
        <option value="anthropic">Anthropic Claude</option>
        <option value="auto">Auto (First Ready)</option>
      </select>
      <select id="model-select" title="Select Model">
        <option value="auto">auto</option>
      </select>
    </div>
    <div class="row" id="custom-model-row" style="display:none;">
      <input id="custom-model-input" type="text" style="flex:1;" placeholder="Model override (e.g. qwen2.5-coder)" />
    </div>
  </div>

  <div class="drawer" id="history-drawer">
    <div class="row" style="justify-content:space-between;">
      <span class="drawer-title">Workspace Chat History</span>
      <button id="btn-close-hist">Close</button>
    </div>
    <div id="history-list" style="display:flex;flex-direction:column;gap:6px;"></div>
  </div>

  <div class="drawer" id="settings-drawer">
    <div class="row" style="justify-content:space-between;">
      <span class="drawer-title">API Keys (VS Code SecretStorage)</span>
      <button id="btn-close-drawer">Close</button>
    </div>
    <div id="keys-list" style="display:flex;flex-direction:column;gap:6px;"></div>
    <div class="drawer-title" style="margin-top:4px;">Endpoints</div>
    <div class="ep-item">
      <label class="key-head">OpenRouter Base URL</label>
      <input id="ep-openrouter" type="text" placeholder="https://openrouter.ai/api/v1" />
      <label class="key-head">LM Studio Base URL</label>
      <input id="ep-lmstudio" type="text" placeholder="http://localhost:1234" />
      <label class="key-head">Ollama Base URL</label>
      <input id="ep-ollama" type="text" placeholder="http://localhost:11434" />
      <label class="key-head">OpenAI-Compatible Base URL</label>
      <input id="ep-custom-base" type="text" placeholder="https://api.example.com/v1" />
      <label class="key-head">OpenAI-Compatible Default Model</label>
      <input id="ep-custom-model" type="text" placeholder="gpt-4o-mini / local-model" />
      <div class="row" style="justify-content:flex-end;margin-top:4px;">
        <button id="btn-save-endpoints" class="primary">Save Endpoints</button>
      </div>
    </div>
  </div>

  <div class="messages" id="messages">
    <div class="empty" id="empty-state">
      <strong>HelloGemini Agent v0.5.0</strong><br />
      Modes: <code>Agent</code> (VS Code diff approvals), <code>Plan</code> (read-only), <code>Ask</code> (streaming Q&amp;A).<br /><br />
      Type <code>@</code> to attach files/folders, toggle <code>@ Active</code> chip for editor selection, use <code>Undo</code> checkpoints &amp; <code>Compact</code> memory, or switch among 10 roles incl. <code>Self-Improver</code>.
    </div>
  </div>

  <div class="composer">
    <div class="at-popup" id="at-popup"></div>
    <div class="tool-warn" id="tool-warning"></div>
    <div class="context-bar">
      <div class="ctx-left">
        <button class="ctx-chip" id="active-ctx-chip" type="button" title="Toggle active file/selection auto-context">@ Active: none</button>
        <span class="token-chip" id="token-chip" title="Cumulative session tokens">Tok: 0</span>
      </div>
      <div class="ctx-right">
        <button class="ctx-btn" id="btn-compact" type="button" title="Compact conversation context into summary">Compact</button>
        <button class="ctx-btn" id="btn-undo" type="button" title="Undo last agent file change (checkpoint)" disabled>Undo</button>
      </div>
    </div>
    <textarea id="prompt-input" placeholder="Ask or give a coding task (@ to mention files, Enter = send)"></textarea>
    <div class="composer-actions">
      <span class="hint" id="provider-hint">Ready</span>
      <div class="row">
        <button id="btn-stop" class="danger" style="display:none;">Stop</button>
        <button id="btn-send" class="primary">Send</button>
      </div>
    </div>
  </div>
</div>

<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const state = {
    provider: ${safeDefaultProvider},
    mode: ${safeDefaultMode},
    role: ${safeDefaultRole},
    model: "auto",
    streaming: false,
    syncingProvider: false,
    pendingSmallDefaultCheck: false,
    didInitialSmallDefault: false,
    activeCtxEnabled: true,
    activeEditor: null,
    tokenUsage: { prompt: 0, output: 0, cached: 0, thoughts: 0, total: 0 },
    checkpoints: { count: 0, lastLabel: "", lastFiles: [] },
    providers: [],
    roles: [],
    keyStatus: [],
    sessions: [],
    activeBubbleId: null,
    activeStatusId: null,
    activeRawText: "",
    pendingToolEls: [],
    atOpen: false,
    atItems: [],
    atIndex: 0,
    atRange: null,
    atTimer: null,
    syncSafetyTimer: null,
  };

  const ROLE_DESCS = {
    coder: "Edits + Diff + Tests",
    architect: "Read-Only System Design & Tradeoffs",
    debugger: "Diagnostics + Root-Cause Fix",
    refactorer: "Clean Behavior-Preserving Refactor",
    tester: "Write & Run Tests",
    reviewer: "Read-Only Bug/Security Review",
    security: "Read-Only Threat & Secret Audit",
    researcher: "Read-Only Codebase Explorer",
    planner: "Read-Only Architecture Plan",
    improver: "Inspect Logs & Refine .hellogemini/rules.md",
  };

  const statusDot = document.getElementById("status-dot");
  const statusText = document.getElementById("status-text");
  const modeBtns = Array.from(document.querySelectorAll(".mode-btn"));
  const roleSel = document.getElementById("role-select");
  const providerSel = document.getElementById("provider-select");
  const modelSel = document.getElementById("model-select");
  const customModelRow = document.getElementById("custom-model-row");
  const customModelInput = document.getElementById("custom-model-input");
  const drawer = document.getElementById("settings-drawer");
  const histDrawer = document.getElementById("history-drawer");
  const historyList = document.getElementById("history-list");
  const keysList = document.getElementById("keys-list");
  const epOpenrouter = document.getElementById("ep-openrouter");
  const epLmstudio = document.getElementById("ep-lmstudio");
  const epOllama = document.getElementById("ep-ollama");
  const epCustomBase = document.getElementById("ep-custom-base");
  const epCustomModel = document.getElementById("ep-custom-model");
  const messagesEl = document.getElementById("messages");
  const emptyState = document.getElementById("empty-state");
  const toolWarningEl = document.getElementById("tool-warning");
  const atPopupEl = document.getElementById("at-popup");
  const activeCtxChip = document.getElementById("active-ctx-chip");
  const tokenChipEl = document.getElementById("token-chip");
  const btnCompact = document.getElementById("btn-compact");
  const btnUndo = document.getElementById("btn-undo");
  const promptInput = document.getElementById("prompt-input");
  const providerHint = document.getElementById("provider-hint");
  const btnSend = document.getElementById("btn-send");
  const btnStop = document.getElementById("btn-stop");

  providerSel.value = state.provider;

  function applyRoleUi(role) {
    const r = ROLE_DESCS[role] ? role : "coder";
    state.role = r;
    if (roleSel) {
      roleSel.value = r;
      roleSel.title = ROLE_DESCS[r] || r;
    }
    if (typeof updateToolWarning === "function") updateToolWarning();
  }

  function applyModeUi(mode) {
    state.mode = (mode === "plan" || mode === "ask") ? mode : "agent";
    for (const btn of modeBtns) {
      btn.classList.toggle("active", btn.getAttribute("data-mode") === state.mode);
    }
    if (state.mode === "agent") {
      promptInput.placeholder = "Give a task (e.g. app.py me ek comment add karo)...";
    } else if (state.mode === "plan") {
      promptInput.placeholder = "Ask for an architecture/implementation plan (read-only)...";
    } else {
      promptInput.placeholder = "Ask anything (Enter = send, Shift+Enter = newline)...";
    }
    if (typeof updateToolWarning === "function") updateToolWarning();
  }
  applyModeUi(state.mode);
  applyRoleUi(state.role);

  function escHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderSimpleMarkdown(text) {
    const src = String(text || "");
    const blocks = src.split(/(\`\`\`[\\s\\S]*?\`\`\`)/g);
    let out = "";
    for (const part of blocks) {
      if (part.startsWith("\`\`\`") && part.endsWith("\`\`\`")) {
        const inner = part.slice(3, -3).replace(/^[^\\n]*\\n/, "");
        out += "<pre><code>" + escHtml(inner) + "</code></pre>";
      } else {
        let html = escHtml(part);
        html = html.replace(/\`([^\`\\n]+)\`/g, "<code>$1</code>");
        html = html.replace(/\\*\\*([^\\*\\n]+)\\*\\*/g, "<strong>$1</strong>");
        out += html;
      }
    }
    return out;
  }

  function formatDiffHtml(diffText) {
    const lines = String(diffText || "").split("\\n").slice(0, 80);
    let html = "";
    for (const ln of lines) {
      if (ln.startsWith("+") && !ln.startsWith("+++")) {
        html += '<span class="diff-line-add">' + escHtml(ln) + "</span>";
      } else if (ln.startsWith("-") && !ln.startsWith("---")) {
        html += '<span class="diff-line-del">' + escHtml(ln) + "</span>";
      } else if (ln.startsWith("@@")) {
        html += '<span class="diff-line-hunk">' + escHtml(ln) + "</span>";
      } else {
        html += '<span class="diff-line-ctx">' + escHtml(ln) + "</span>";
      }
    }
    return html;
  }

  function scrollBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function removeTransientStatus() {
    if (state.activeStatusId) {
      const el = document.getElementById(state.activeStatusId);
      if (el) el.remove();
      state.activeStatusId = null;
    }
  }

  function setTransientStatus(text) {
    if (emptyState) emptyState.style.display = "none";
    let wrap = state.activeStatusId ? document.getElementById(state.activeStatusId) : null;
    if (!wrap) {
      state.activeStatusId = "st-" + Date.now();
      wrap = document.createElement("div");
      wrap.id = state.activeStatusId;
      wrap.className = "tool-log";
      wrap.innerHTML = '<div class="tool-log-head"><span class="tool-log-title"></span><span class="badge warn">Working</span></div>';
      messagesEl.appendChild(wrap);
    }
    wrap.querySelector(".tool-log-title").textContent = text;
    scrollBottom();
  }

  function createToolLog(action, target, batchLabel) {
    if (emptyState) emptyState.style.display = "none";
    removeTransientStatus();
    const wrap = document.createElement("div");
    wrap.className = "tool-log";
    const title = action + (target ? " " + target : "") + (batchLabel ? " [" + batchLabel + "]" : "");
    wrap.innerHTML =
      '<div class="tool-log-head">' +
      '<span class="tool-log-title">' + escHtml(title) + "</span>" +
      '<span class="badge">running</span>' +
      "</div>" +
      '<div class="tool-log-body"></div>';
    wrap.querySelector(".tool-log-head").addEventListener("click", () => {
      wrap.classList.toggle("open");
    });
    messagesEl.appendChild(wrap);
    state.pendingToolEls.push({ action: action || "", el: wrap });
    scrollBottom();
  }

  function cleanToolMessage(raw) {
    return String(raw || "")
      .replace(/^ERROR:\\s*/i, "")
      .replace(/^user ne mana kiya$/i, "Cancelled by user.")
      .trim();
  }

  function formatToolBadge(raw) {
    const src = String(raw || "");
    if (src.startsWith("Cancelled:") || /^user ne mana kiya$/i.test(src)) {
      return { cls: "warn", label: "cancelled" };
    }
    if (src.startsWith("ERROR:")) {
      return { cls: "err", label: "error" };
    }
    return { cls: "ok", label: "ok" };
  }

  function finishToolLog(action, resultText) {
    if (!state.pendingToolEls.length) return;
    let idx = state.pendingToolEls.findIndex((item) => item.action === (action || ""));
    if (idx === -1) idx = 0;
    const item = state.pendingToolEls.splice(idx, 1)[0];
    const targetEl = item && item.el;
    if (!targetEl) return;
    const badge = targetEl.querySelector(".badge");
    const body = targetEl.querySelector(".tool-log-body");
    const st = formatToolBadge(resultText);
    if (badge) {
      badge.className = "badge " + st.cls;
      badge.textContent = st.label;
    }
    if (body) body.textContent = cleanToolMessage(resultText).slice(0, 3000);
    scrollBottom();
  }

  function renderPlanCard(goal, steps, files) {
    if (emptyState) emptyState.style.display = "none";
    removeTransientStatus();
    const card = document.createElement("div");
    card.className = "plan-card";
    let html = '<div class="card-head"><span>Execution Plan</span><span class="badge ok">Plan</span></div>';
    if (goal) html += "<div><strong>" + escHtml(goal) + "</strong></div>";
    if (Array.isArray(steps) && steps.length) {
      html += '<ol class="plan-list">' + steps.map((s) => "<li>" + escHtml(s) + "</li>").join("") + "</ol>";
    }
    if (Array.isArray(files) && files.length) {
      html += '<div class="msg-meta">Files: ' + escHtml(files.join(", ")) + "</div>";
    }
    card.innerHTML = html;
    messagesEl.appendChild(card);
    scrollBottom();
  }

  function renderOrUpdateApprovalCard(card) {
    if (!card || !card.id) return;
    if (emptyState) emptyState.style.display = "none";
    removeTransientStatus();

    const domId = "card-" + card.id;
    let el = document.getElementById(domId);
    const isNewDom = !el;
    if (!el) {
      el = document.createElement("div");
      el.id = domId;
      messagesEl.appendChild(el);
    }

    el.className = "approval-card " + (card.status || "pending");
    const isDiffKind = card.kind === "file_write" || card.kind === "file_create" || card.kind === "inline_edit";
    const statusLabel =
      card.status === "pending" ? "Needs Approval" :
      card.status === "applied" ? "Applied (VS Code)" :
      card.status === "running" ? "Running..." :
      card.status === "done" ? (card.kind === "delete" ? "Deleted" : (typeof card.exitCode === "number" ? "Exit " + card.exitCode : "Done")) :
      card.status === "rejected" ? "Rejected" :
      card.status === "error" ? "Error" : card.status;
    const badgeClass =
      card.status === "pending" || card.status === "running" ? "warn" :
      card.status === "rejected" || card.status === "error" || (typeof card.exitCode === "number" && card.exitCode !== 0) ? "err" : "ok";

    let html = '<div class="card-head"><span>' + escHtml(card.title || card.kind) + '</span>';
    html += '<div class="row" style="gap:4px;">';
    if (card.risky) html += '<span class="badge err">HIGH RISK</span>';
    if (typeof card.add === "number" || typeof card.rem === "number") {
      html += '<span class="badge">+' + (card.add || 0) + " -" + (card.rem || 0) + "</span>";
    }
    html += '<span class="badge ' + badgeClass + '">' + escHtml(statusLabel) + "</span>";
    html += "</div></div>";

    if (card.command) {
      html += '<div class="card-cmd">$ ' + escHtml(card.command) + "</div>";
      if (card.cwd) html += '<div class="msg-meta">cwd: ' + escHtml(card.cwd) + "</div>";
    }
    if (card.diffText) {
      html += '<div class="diff-preview">' + formatDiffHtml(card.diffText) + "</div>";
    }
    if (card.output && card.status !== "pending") {
      html += '<div class="card-cmd" style="max-height:140px;overflow:auto;">' + escHtml(String(card.output).slice(0, 2500)) + "</div>";
    }

    if (card.status === "pending") {
      html += '<div class="card-actions">';
      const approveLabel =
        card.kind === "run" ? "Approve & Run" :
        card.kind === "delete" ? "Approve Delete" :
        card.kind === "git_stage" ? "Approve Stage" :
        card.kind === "git_commit" ? "Approve Commit" : "Apply Edit";
      html += '<button class="success" data-act="approve">' + approveLabel + "</button>";
      if (isDiffKind) {
        html += '<button data-act="openDiff">Show Diff</button>';
      }
      html += '<button class="danger" data-act="reject">Reject</button>';
      html += "</div>";
    }

    el.innerHTML = html;
    if (card.status === "pending") {
      const btnApprove = el.querySelector('[data-act="approve"]');
      const btnDiff = el.querySelector('[data-act="openDiff"]');
      const btnReject = el.querySelector('[data-act="reject"]');
      if (btnApprove) btnApprove.addEventListener("click", () => vscode.postMessage({ type: "cardAction", id: card.id, action: "approve" }));
      if (btnDiff) btnDiff.addEventListener("click", () => vscode.postMessage({ type: "cardAction", id: card.id, action: "openDiff" }));
      if (btnReject) btnReject.addEventListener("click", () => vscode.postMessage({ type: "cardAction", id: card.id, action: "reject" }));
    }
    if (isNewDom) scrollBottom();
    else scrollBottom();
  }

  function createMessageBubble(role, text, cssClass) {
    if (emptyState) emptyState.style.display = "none";
    const id = "m-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const wrap = document.createElement("div");
    wrap.className = "msg " + (cssClass || role);
    wrap.id = id;

    const head = document.createElement("div");
    head.className = "msg-role";
    const roleLbl = document.createElement("span");
    roleLbl.textContent = role === "user" ? "You" : role === "error" ? "Error" : "HelloGemini";
    head.appendChild(roleLbl);

    const body = document.createElement("div");
    body.className = "msg-body";
    body.innerHTML = renderSimpleMarkdown(text);

    const meta = document.createElement("div");
    meta.className = "msg-meta";

    wrap.appendChild(head);
    wrap.appendChild(body);
    wrap.appendChild(meta);
    messagesEl.appendChild(wrap);
    scrollBottom();
    return id;
  }

  function appendStreamChunk(chunk) {
    removeTransientStatus();
    if (!state.activeBubbleId) {
      state.activeRawText = "";
      state.activeBubbleId = createMessageBubble("assistant", "", "assistant");
    }
    state.activeRawText += chunk;
    const wrap = document.getElementById(state.activeBubbleId);
    if (!wrap) return;
    const body = wrap.querySelector(".msg-body");
    body.classList.add("streaming-cursor");
    body.innerHTML = renderSimpleMarkdown(state.activeRawText);
    scrollBottom();
  }

  function finalizeAssistantBubble(finalText, metaText) {
    removeTransientStatus();
    if (!state.activeBubbleId) {
      if (!finalText) return;
      state.activeBubbleId = createMessageBubble("assistant", finalText, "assistant");
      state.activeRawText = finalText;
    }
    const wrap = document.getElementById(state.activeBubbleId);
    if (wrap) {
      const body = wrap.querySelector(".msg-body");
      body.classList.remove("streaming-cursor");
      if (finalText) {
        state.activeRawText = finalText;
        body.innerHTML = renderSimpleMarkdown(finalText);
      }
      if (metaText) {
        const meta = wrap.querySelector(".msg-meta");
        meta.textContent = metaText;
      }
    }
    state.activeBubbleId = null;
    state.activeRawText = "";
    scrollBottom();
  }

  function isLocalProvider(pid) {
    return pid === "ollama" || pid === "lmstudio";
  }

  function getEffectiveModelName(pid) {
    const found = state.providers.find((p) => p.id === pid);
    const chosen = customModelInput.value.trim() || modelSel.value || "auto";
    const models = found ? (found.fast_models || []) : [];
    return (chosen === "auto" && models.length) ? models[0] : chosen;
  }

  function isSmallLocalModel(pid, effective) {
    if (!isLocalProvider(pid) || !effective || effective === "auto") return false;
    return /(?:^|[-_/:])(?:0\\.\\d+|[1-4](?:\\.\\d+)?)b(?:[-_/:]|$)/i.test(effective);
  }

  function applyProviderSyncUi(syncing) {
    state.syncingProvider = Boolean(syncing);
    if (state.syncSafetyTimer) {
      clearTimeout(state.syncSafetyTimer);
      state.syncSafetyTimer = null;
    }
    if (state.syncingProvider) {
      btnSend.disabled = true;
      btnSend.textContent = "Sync...";
      state.syncSafetyTimer = setTimeout(() => applyProviderSyncUi(false), 6000);
    } else {
      btnSend.disabled = false;
      btnSend.textContent = "Send";
    }
  }

  function renderActiveCtxChip() {
    if (!activeCtxChip) return;
    const ae = state.activeEditor;
    activeCtxChip.classList.toggle("off", !state.activeCtxEnabled);
    if (!ae || !ae.relPath) {
      activeCtxChip.textContent = state.activeCtxEnabled ? "@ Active: none" : "@ Active: OFF";
      activeCtxChip.title = "Open a file to auto-attach active editor context (click to toggle)";
      return;
    }
    const base = ae.relPath.split("/").pop() || ae.relPath;
    if (ae.excluded) {
      activeCtxChip.textContent = "@ " + base + " (ignored)";
      activeCtxChip.title = "Sensitive file excluded from auto-context: " + ae.relPath;
      return;
    }
    const rangeTxt = ae.hasSelection
      ? " L" + ae.selectionStartLine + "-" + ae.selectionEndLine
      : " L" + ae.cursorLine;
    activeCtxChip.textContent = (state.activeCtxEnabled ? "@ " : "OFF: ") + base + rangeTxt;
    activeCtxChip.title = (state.activeCtxEnabled ? "Sending active context: " : "Paused active context: ") + ae.relPath + rangeTxt + " (click to toggle)";
  }

  function renderTokenChip() {
    if (!tokenChipEl) return;
    const u = state.tokenUsage || { prompt: 0, output: 0, cached: 0, thoughts: 0, total: 0 };
    const total = Number(u.total || 0);
    const fmt = total >= 1000 ? (total / 1000).toFixed(1).replace(/\\.0$/, "") + "k" : String(total);
    tokenChipEl.textContent = "Tok: " + fmt;
    tokenChipEl.title = "Session tokens — in: " + (u.prompt || 0) + ", out: " + (u.output || 0) + ", cached: " + (u.cached || 0) + ", think: " + (u.thoughts || 0);
  }

  function renderUndoButton() {
    if (!btnUndo) return;
    const cp = state.checkpoints || { count: 0, lastLabel: "", lastFiles: [] };
    const count = Number(cp.count || 0);
    btnUndo.disabled = count <= 0 || state.streaming;
    btnUndo.textContent = count > 0 ? ("Undo (" + count + ")") : "Undo";
    btnUndo.title = count > 0
      ? ("Undo last agent change: " + (cp.lastLabel || "edit") + (cp.lastFiles && cp.lastFiles.length ? " [" + cp.lastFiles.join(", ") + "]" : ""))
      : "No agent checkpoints yet";
  }

  function showInfoBanner(text) {
    if (!text) return;
    if (emptyState) emptyState.style.display = "none";
    const div = document.createElement("div");
    div.className = "info-banner";
    div.textContent = String(text);
    messagesEl.appendChild(div);
    scrollBottom();
  }

  function setStreaming(active) {
    state.streaming = Boolean(active);
    btnSend.style.display = active ? "none" : "inline-block";
    btnStop.style.display = active ? "inline-block" : "none";
    promptInput.disabled = active;
    if (!active && !state.syncingProvider) {
      btnSend.disabled = false;
      btnSend.textContent = "Send";
    }
    renderUndoButton();
  }

  function updateToolWarning() {
    if (!toolWarningEl) return;
    const pid = providerSel.value;
    const found = state.providers.find((p) => p.id === pid);
    const effective = getEffectiveModelName(pid);
    const noTools = new Set(found && Array.isArray(found.no_tools_models) ? found.no_tools_models : []);
    const isSmall = isSmallLocalModel(pid, effective);
    const noToolsMatch = noTools.has(effective);
    const weakProvider = pid === "pollinations";

    if (state.mode !== "agent") {
      toolWarningEl.classList.remove("show");
      toolWarningEl.textContent = "";
      return;
    }

    if (effective && effective !== "auto" && (noToolsMatch || weakProvider)) {
      const reason = noToolsMatch ? "tool-calling supported nahi hai" : "provider tool-calling limited hai";
      toolWarningEl.textContent = "Warning (" + effective + "): " + reason + " — larger model ya Ask mode use karein.";
      toolWarningEl.classList.add("show");
    } else if (isSmall) {
      toolWarningEl.textContent = "Warning (" + effective + ", <=4B local): Agent mode mein chhote local models unreliable edits kar sakte hain. Best results ke liye Ask mode (default) ya Gemini / OpenRouter / >=7B model use karein.";
      toolWarningEl.classList.add("show");
    } else {
      toolWarningEl.classList.remove("show");
      toolWarningEl.textContent = "";
    }
  }

  function maybeDefaultSmallLocalToAsk() {
    const pid = providerSel.value;
    const effective = getEffectiveModelName(pid);
    if (!state.streaming && isSmallLocalModel(pid, effective) && state.mode !== "ask") {
      applyModeUi("ask");
      vscode.postMessage({ type: "selectMode", mode: "ask" });
      if (providerHint) {
        providerHint.textContent = "Defaulted to Ask for <=4B local (" + effective + ")";
      }
      return true;
    }
    return false;
  }

  function refreshModelDropdown() {
    const pid = providerSel.value;
    const prev = state.model;
    const found = state.providers.find((p) => p.id === pid);
    const models = found ? (found.fast_models || []) : [];
    const noTools = new Set(found && Array.isArray(found.no_tools_models) ? found.no_tools_models : []);

    modelSel.innerHTML = "";
    const autoOpt = document.createElement("option");
    autoOpt.value = "auto";
    if (models.length) {
      const m0 = models[0];
      const shortM0 = m0.length > 18 ? m0.replace(/^gemini-/, "").slice(0, 18) : m0;
      autoOpt.textContent = "auto (" + shortM0 + ")";
      modelSel.title = "Selected: auto (" + m0 + ")";
    } else {
      autoOpt.textContent = "auto";
      modelSel.title = "Selected: auto";
    }
    modelSel.appendChild(autoOpt);

    for (const m of models) {
      const opt = document.createElement("option");
      opt.value = m;
      let label = m;
      if (pid === "openrouter" && m.includes(":free")) {
        label = "[FREE] " + m;
      }
      if (noTools.has(m)) {
        label += " (no tools)";
      }
      opt.textContent = label;
      modelSel.appendChild(opt);
    }

    if (prev && prev !== "auto" && models.includes(prev)) {
      modelSel.value = prev;
      modelSel.title = "Model: " + prev;
    } else {
      modelSel.value = "auto";
      state.model = "auto";
    }

    providerSel.title = found ? found.name : ("Provider: " + pid);

    customModelRow.style.display = (pid === "openrouter" || pid === "custom" || pid === "lmstudio" || pid === "ollama") ? "flex" : "none";
    if (found) {
      const freeCount = pid === "openrouter" ? models.filter((x) => x.includes(":free")).length : 0;
      const st = found.ready ? "ready" : (found.no_key ? "start local server" : "key needed");
      providerHint.textContent = found.name + " • " + st + (freeCount ? (" • " + freeCount + " :free") : "");
    } else {
      providerHint.textContent = "Provider: " + pid;
    }
    if (state.pendingSmallDefaultCheck) {
      const effective = getEffectiveModelName(pid);
      if (effective && effective !== "auto") {
        state.pendingSmallDefaultCheck = false;
        maybeDefaultSmallLocalToAsk();
      }
    }
    updateToolWarning();
  }

  function renderKeysList() {
    keysList.innerHTML = "";
    for (const item of state.keyStatus) {
      const box = document.createElement("div");
      box.className = "key-item";

      const head = document.createElement("div");
      head.className = "key-head";
      const lbl = document.createElement("span");
      lbl.textContent = item.label;
      const badge = document.createElement("span");
      badge.className = "badge" + (item.set ? " ok" : "");
      badge.textContent = item.set ? "SecretStorage: Saved" : "Not set";
      head.appendChild(lbl);
      head.appendChild(badge);

      const controls = document.createElement("div");
      controls.className = "row";
      const inp = document.createElement("input");
      inp.type = "password";
      inp.style.flex = "1";
      inp.placeholder = "Paste " + item.envVar + " (stored in SecretStorage)";

      const saveBtn = document.createElement("button");
      saveBtn.textContent = "Save";
      saveBtn.className = "primary";
      saveBtn.addEventListener("click", () => {
        const val = inp.value.trim();
        if (!val) return;
        inp.value = "";
        vscode.postMessage({ type: "saveApiKey", envVar: item.envVar, value: val });
      });

      const delBtn = document.createElement("button");
      delBtn.textContent = "Clear";
      delBtn.disabled = !item.set;
      delBtn.addEventListener("click", () => {
        vscode.postMessage({ type: "deleteApiKey", envVar: item.envVar });
      });

      controls.appendChild(inp);
      controls.appendChild(saveBtn);
      controls.appendChild(delBtn);
      box.appendChild(head);
      box.appendChild(controls);
      keysList.appendChild(box);
    }
  }

  function closeAtPopup() {
    state.atOpen = false;
    state.atItems = [];
    state.atIndex = 0;
    state.atRange = null;
    if (atPopupEl) {
      atPopupEl.classList.remove("open");
      atPopupEl.innerHTML = "";
    }
  }

  function applyAtSelection(itemPath) {
    if (!state.atRange) {
      closeAtPopup();
      return;
    }
    const val = promptInput.value;
    const before = val.slice(0, state.atRange.start);
    const after = val.slice(state.atRange.end);
    const suffix = after.startsWith(" ") ? "" : " ";
    const inserted = "@" + itemPath + suffix;
    promptInput.value = before + inserted + after;
    const caret = before.length + inserted.length;
    promptInput.focus();
    promptInput.setSelectionRange(caret, caret);
    closeAtPopup();
  }

  function renderAtPopup() {
    if (!atPopupEl) return;
    if (!state.atItems || !state.atItems.length) {
      closeAtPopup();
      return;
    }
    state.atOpen = true;
    atPopupEl.innerHTML = "";
    state.atItems.forEach((it, idx) => {
      const row = document.createElement("div");
      row.className = "at-item" + (idx === state.atIndex ? " active" : "");
      const nameSpan = document.createElement("span");
      nameSpan.textContent = "@" + it.path;
      nameSpan.style.overflow = "hidden";
      nameSpan.style.textOverflow = "ellipsis";
      nameSpan.style.whiteSpace = "nowrap";
      const kindSpan = document.createElement("span");
      kindSpan.className = "at-kind";
      kindSpan.textContent = it.kind || "file";
      row.appendChild(nameSpan);
      row.appendChild(kindSpan);
      row.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        applyAtSelection(it.path);
      });
      atPopupEl.appendChild(row);
    });
    atPopupEl.classList.add("open");
  }

  function detectAtTrigger() {
    const pos = promptInput.selectionStart || 0;
    const val = promptInput.value.slice(0, pos);
    const m = /(?:^|\\s)@([^\\s@]*)$/.exec(val);
    if (!m) {
      closeAtPopup();
      return;
    }
    const query = m[1] || "";
    const atPos = pos - query.length - 1;
    state.atRange = { start: atPos, end: pos, query };
    if (state.atTimer) clearTimeout(state.atTimer);
    state.atTimer = setTimeout(() => {
      vscode.postMessage({ type: "requestMentions", query });
    }, 55);
  }

  function sendPrompt() {
    const text = promptInput.value.trim();
    if (!text || state.streaming || state.syncingProvider) return;
    closeAtPopup();
    promptInput.value = "";
    createMessageBubble("user", text, "user");
    setStreaming(true);
    state.activeRawText = "";
    if (state.mode === "ask") {
      state.activeBubbleId = createMessageBubble("assistant", "Thinking...", "assistant");
      const wrap = document.getElementById(state.activeBubbleId);
      if (wrap) wrap.querySelector(".msg-body").classList.add("streaming-cursor");
    } else {
      state.activeBubbleId = null;
      setTransientStatus(state.mode === "plan" ? "Planning (read-only)..." : "Agent thinking...");
    }

    const modelOverride = customModelInput.value.trim() || modelSel.value || "auto";
    vscode.postMessage({
      type: "sendChat",
      text,
      mode: state.mode,
      role: (roleSel && roleSel.value) || state.role || "coder",
      provider: providerSel.value,
      model: modelOverride,
      activeContextEnabled: state.activeCtxEnabled,
    });
  }

  for (const btn of modeBtns) {
    btn.addEventListener("click", () => {
      if (state.streaming) return;
      const m = btn.getAttribute("data-mode") || "agent";
      applyModeUi(m);
      vscode.postMessage({ type: "selectMode", mode: state.mode });
    });
  }

  document.getElementById("btn-send").addEventListener("click", sendPrompt);
  document.getElementById("btn-stop").addEventListener("click", () => {
    vscode.postMessage({ type: "stopChat" });
  });
  document.getElementById("btn-sync").addEventListener("click", () => {
    vscode.postMessage({ type: "syncProviders", provider: providerSel.value });
  });
  function clearChatUi() {
    messagesEl.innerHTML = "";
    if (emptyState) {
      emptyState.style.display = "block";
      messagesEl.appendChild(emptyState);
    }
    state.activeBubbleId = null;
    state.activeStatusId = null;
    state.activeToolEl = null;
    state.pendingToolEls = [];
    state.activeRawText = "";
    setStreaming(false);
  }
  function renderHistoryList() {
    if (!historyList) return;
    historyList.innerHTML = "";
    const list = Array.isArray(state.sessions) ? state.sessions : [];
    if (!list.length) {
      const p = document.createElement("div");
      p.className = "hist-meta";
      p.textContent = "No saved sessions yet.";
      historyList.appendChild(p);
      return;
    }
    for (const item of list) {
      const row = document.createElement("div");
      row.className = "hist-item" + (item.active ? " active" : "");

      const info = document.createElement("div");
      info.style.minWidth = "0";
      info.style.flex = "1";
      const titleEl = document.createElement("div");
      titleEl.style.fontSize = "12px";
      titleEl.style.fontWeight = item.active ? "600" : "500";
      titleEl.style.overflow = "hidden";
      titleEl.style.textOverflow = "ellipsis";
      titleEl.style.whiteSpace = "nowrap";
      titleEl.textContent = item.title || "Untitled";
      const subEl = document.createElement("div");
      subEl.className = "hist-meta";
      const dt = new Date(item.updatedAt || Date.now());
      const tm = isNaN(dt.getTime()) ? "" : dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      subEl.textContent = (item.mode || "agent").toUpperCase() + " • " + (item.turnCount || 0) + " turns" + (tm ? " • " + tm : "");
      info.appendChild(titleEl);
      info.appendChild(subEl);

      info.addEventListener("click", () => {
        if (state.streaming) return;
        histDrawer.classList.remove("open");
        vscode.postMessage({ type: "restoreSession", id: item.id });
      });

      const delBtn = document.createElement("button");
      delBtn.textContent = "Del";
      delBtn.className = "danger";
      delBtn.style.padding = "2px 6px";
      delBtn.style.fontSize = "11px";
      delBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (state.streaming) return;
        vscode.postMessage({ type: "deleteSession", id: item.id });
      });

      row.appendChild(info);
      row.appendChild(delBtn);
      historyList.appendChild(row);
    }
  }

  function hydrateSavedSession(session) {
    clearChatUi();
    if (!session) return;
    if (session.provider) {
      state.provider = session.provider;
      providerSel.value = session.provider;
    }
    if (session.model) {
      state.model = session.model;
    }
    if (session.mode) {
      applyModeUi(session.mode);
    }
    if (session.role) {
      applyRoleUi(session.role);
    }
    refreshModelDropdown();

    const items = Array.isArray(session.items) ? session.items : [];
    for (const it of items) {
      if (it.kind === "message") {
        const id = createMessageBubble(it.role || "assistant", it.text || "", it.role || "assistant");
        if (it.meta) {
          const wrap = document.getElementById(id);
          if (wrap) wrap.querySelector(".msg-meta").textContent = it.meta;
        }
      } else if (it.kind === "tool") {
        createToolLog(it.action || "tool", it.target || "", it.batch || "");
        const lastEl = state.pendingToolEls.pop();
        if (lastEl && lastEl.el && it.toolStatus && it.toolStatus !== "running") {
          const badge = lastEl.el.querySelector(".badge");
          const body = lastEl.el.querySelector(".tool-log-body");
          if (badge) {
            badge.className = "badge " + (it.toolStatus === "ok" ? "ok" : it.toolStatus === "cancelled" ? "warn" : "err");
            badge.textContent = it.toolStatus;
          }
          if (body) body.textContent = cleanToolMessage(it.result || "").slice(0, 3000);
        }
      } else if (it.kind === "plan") {
        renderPlanCard(it.goal || "", it.steps || [], it.files || []);
      } else if (it.kind === "card" && it.card) {
        renderOrUpdateApprovalCard(it.card);
      }
    }
  }

  document.getElementById("btn-new").addEventListener("click", () => {
    vscode.postMessage({ type: "newChat" });
    clearChatUi();
  });
  document.getElementById("btn-hist").addEventListener("click", () => {
    drawer.classList.remove("open");
    renderHistoryList();
    histDrawer.classList.toggle("open");
  });
  document.getElementById("btn-close-hist").addEventListener("click", () => {
    histDrawer.classList.remove("open");
  });
  document.getElementById("btn-keys").addEventListener("click", () => {
    histDrawer.classList.remove("open");
    drawer.classList.toggle("open");
  });
  document.getElementById("btn-close-drawer").addEventListener("click", () => {
    drawer.classList.remove("open");
  });
  document.getElementById("btn-save-endpoints").addEventListener("click", () => {
    vscode.postMessage({
      type: "saveEndpoints",
      openrouterBaseUrl: epOpenrouter.value.trim(),
      lmstudioBaseUrl: epLmstudio.value.trim(),
      ollamaBaseUrl: epOllama.value.trim(),
      customBaseUrl: epCustomBase.value.trim(),
      customModel: epCustomModel.value.trim(),
    });
  });

  if (roleSel) {
    roleSel.addEventListener("change", () => {
      applyRoleUi(roleSel.value);
      vscode.postMessage({ type: "selectRole", role: state.role });
    });
  }
  providerSel.addEventListener("change", () => {
    state.provider = providerSel.value;
    state.model = "auto";
    const localCheck = isLocalProvider(state.provider);
    state.pendingSmallDefaultCheck = localCheck;
    const needsSync = state.provider === "lmstudio" || state.provider === "ollama" || state.provider === "openrouter" || state.provider === "custom";
    if (needsSync && !state.streaming) {
      applyProviderSyncUi(true);
    }
    refreshModelDropdown();
    vscode.postMessage({ type: "selectProvider", provider: state.provider });
  });
  modelSel.addEventListener("change", () => {
    state.model = modelSel.value;
    modelSel.title = "Model: " + (state.model || "auto");
    state.pendingSmallDefaultCheck = false;
    maybeDefaultSmallLocalToAsk();
    updateToolWarning();
    vscode.postMessage({ type: "selectModel", model: customModelInput.value.trim() || state.model });
  });
  customModelInput.addEventListener("input", () => {
    maybeDefaultSmallLocalToAsk();
    updateToolWarning();
    vscode.postMessage({ type: "selectModel", model: customModelInput.value.trim() || state.model });
  });
  if (activeCtxChip) {
    activeCtxChip.addEventListener("click", () => {
      state.activeCtxEnabled = !state.activeCtxEnabled;
      renderActiveCtxChip();
    });
  }
  if (btnCompact) {
    btnCompact.addEventListener("click", () => {
      if (state.streaming || btnCompact.disabled) return;
      btnCompact.disabled = true;
      btnCompact.textContent = "Compacting...";
      vscode.postMessage({ type: "compactChat" });
    });
  }
  if (btnUndo) {
    btnUndo.addEventListener("click", () => {
      if (state.streaming) return;
      vscode.postMessage({ type: "undoLastChange" });
    });
  }
  promptInput.addEventListener("input", detectAtTrigger);
  promptInput.addEventListener("click", detectAtTrigger);
  promptInput.addEventListener("blur", () => {
    setTimeout(closeAtPopup, 140);
  });
  promptInput.addEventListener("keydown", (e) => {
    if (state.atOpen && state.atItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        state.atIndex = (state.atIndex + 1) % state.atItems.length;
        renderAtPopup();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        state.atIndex = (state.atIndex - 1 + state.atItems.length) % state.atItems.length;
        renderAtPopup();
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const chosen = state.atItems[state.atIndex];
        if (chosen) applyAtSelection(chosen.path);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeAtPopup();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendPrompt();
    }
  });

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || !msg.type) return;

    if (msg.type === "status") {
      statusDot.className = "dot" + (msg.status === "ready" ? " ready" : msg.status === "error" || msg.status === "offline" ? " err" : "");
      if (msg.status === "ready") {
        statusText.textContent = "Connected :" + msg.port;
        statusDot.parentElement.title = "Bundled sidecar http://127.0.0.1:" + msg.port + " (pid " + msg.pid + ")";
      } else if (msg.status === "starting") {
        statusText.textContent = "Starting sidecar...";
      } else {
        statusText.textContent = "Sidecar " + msg.status;
        statusDot.parentElement.title = msg.detail || "";
      }
    } else if (msg.type === "providerSyncState") {
      applyProviderSyncUi(Boolean(msg.syncing));
    } else if (msg.type === "providersUpdatedPatch") {
      applyProviderSyncUi(false);
      state.providers = msg.providers || state.providers;
      if (Array.isArray(msg.roles) && msg.roles.length) state.roles = msg.roles;
      if (Array.isArray(msg.keyStatus)) state.keyStatus = msg.keyStatus;
      if (msg.endpoints) {
        epOpenrouter.value = msg.endpoints.OPENROUTER_API_BASE || "https://openrouter.ai/api/v1";
        epLmstudio.value = msg.endpoints.LMSTUDIO_HOST || "";
        epOllama.value = msg.endpoints.OLLAMA_HOST || "";
        epCustomBase.value = msg.endpoints.CUSTOM_API_BASE || "";
        epCustomModel.value = msg.endpoints.CUSTOM_MODEL || "";
      }
      if (msg.tokenUsage) {
        state.tokenUsage = msg.tokenUsage;
        renderTokenChip();
      }
      if (msg.checkpoints) {
        state.checkpoints = msg.checkpoints;
        renderUndoButton();
      }
      refreshModelDropdown();
      renderKeysList();
    } else if (msg.type === "mentionsResult") {
      if (state.atRange && String(msg.query || "") === String(state.atRange.query || "")) {
        state.atItems = Array.isArray(msg.items) ? msg.items : [];
        state.atIndex = 0;
        renderAtPopup();
      }
    } else if (msg.type === "activeEditorUpdate") {
      state.activeEditor = msg.activeEditor || null;
      renderActiveCtxChip();
    } else if (msg.type === "checkpointsUpdated") {
      state.checkpoints = msg.summary || { count: 0, lastLabel: "", lastFiles: [] };
      renderUndoButton();
    } else if (msg.type === "compactResult") {
      if (btnCompact) {
        btnCompact.disabled = false;
        btnCompact.textContent = "Compact";
      }
      if (msg.error) {
        createMessageBubble("error", cleanToolMessage(msg.message || "Compact failed"), "error");
      } else if (!msg.silentIfCompacted || !msg.compacted) {
        showInfoBanner(msg.message || "Conversation memory compacted.");
      }
    } else if (msg.type === "infoNotice") {
      showInfoBanner(msg.message || "");
      if (msg.checkpoints) {
        state.checkpoints = msg.checkpoints;
        renderUndoButton();
      }
    } else if (msg.type === "hydrate") {
      applyProviderSyncUi(false);
      state.providers = msg.providers || [];
      if (Array.isArray(msg.roles) && msg.roles.length) state.roles = msg.roles;
      state.keyStatus = msg.keyStatus || [];
      if (Array.isArray(msg.sessions)) state.sessions = msg.sessions;
      if (msg.tokenUsage) {
        state.tokenUsage = msg.tokenUsage;
      }
      if (msg.checkpoints) {
        state.checkpoints = msg.checkpoints;
      }
      if ("activeEditor" in msg) {
        state.activeEditor = msg.activeEditor || null;
      }
      if (msg.endpoints) {
        epOpenrouter.value = msg.endpoints.OPENROUTER_API_BASE || "https://openrouter.ai/api/v1";
        epLmstudio.value = msg.endpoints.LMSTUDIO_HOST || "";
        epOllama.value = msg.endpoints.OLLAMA_HOST || "";
        epCustomBase.value = msg.endpoints.CUSTOM_API_BASE || "";
        epCustomModel.value = msg.endpoints.CUSTOM_MODEL || "";
      }
      if (state.streaming) {
        refreshModelDropdown();
      } else {
        if (msg.provider) {
          state.provider = msg.provider;
          providerSel.value = msg.provider;
        }
        if (msg.model) state.model = msg.model;
        if (msg.mode) applyModeUi(msg.mode);
        if (msg.role) applyRoleUi(msg.role);
        if (msg.activeSession) {
          hydrateSavedSession(msg.activeSession);
        } else {
          refreshModelDropdown();
        }
        const curEff = getEffectiveModelName(providerSel.value);
        if (!state.didInitialSmallDefault && (!msg.activeSession || !(msg.activeSession.items || []).length) && isSmallLocalModel(providerSel.value, curEff) && state.mode !== "ask") {
          state.didInitialSmallDefault = true;
          applyModeUi("ask");
          vscode.postMessage({ type: "selectMode", mode: "ask" });
        } else {
          state.didInitialSmallDefault = true;
        }
      }
      renderKeysList();
      renderHistoryList();
      renderActiveCtxChip();
      renderTokenChip();
      renderUndoButton();
    } else if (msg.type === "sessionRestored") {
      if (Array.isArray(msg.sessions)) state.sessions = msg.sessions;
      hydrateSavedSession(msg.session);
      renderHistoryList();
    } else if (msg.type === "sessionsUpdated") {
      if (Array.isArray(msg.sessions)) state.sessions = msg.sessions;
      renderHistoryList();
    } else if (msg.type === "approvalCard" || msg.type === "approvalCardUpdate") {
      renderOrUpdateApprovalCard(msg.card);
    } else if (msg.type === "sse") {
      const ev = msg.event || {};
      const data = ev.data || {};
      if (ev.type === "thinking") {
        if (state.mode === "ask" && state.activeBubbleId && !state.activeRawText) {
          const wrap = document.getElementById(state.activeBubbleId);
          if (wrap) wrap.querySelector(".msg-body").textContent = "Streaming via " + (data.provider || state.provider) + "...";
        } else {
          setTransientStatus("Step " + (data.step || 1) + " • " + (data.mode || state.mode) + " (" + (data.provider || state.provider) + ")");
        }
      } else if (ev.type === "step") {
        if (data.action && data.action !== "done") {
          createToolLog(data.action, data.target || "", data.batch || "");
        }
      } else if (ev.type === "tool_result") {
        finishToolLog(data.action || "", data.result || "");
      } else if (ev.type === "plan") {
        renderPlanCard(data.goal || "", data.steps || [], data.files || []);
      } else if (ev.type === "escalate") {
        setTransientStatus(data.message || "Escalating to smart model tier...");
      } else if (ev.type === "verifier") {
        setTransientStatus("Review: " + (data.feedback || (data.pass ? "passed" : "issues found")));
      } else if (ev.type === "usage") {
        if (data.session_totals) {
          state.tokenUsage = data.session_totals;
          renderTokenChip();
        }
      } else if (ev.type === "info") {
        if (data.message) showInfoBanner(data.message);
      } else if (ev.type === "compact") {
        const msgTxt = (data.message || "Compacted older turns") + (data.summary ? "\\n" + data.summary : "");
        showInfoBanner(msgTxt);
      } else if (ev.type === "token_chunk") {
        if (data.text) appendStreamChunk(data.text);
      } else if (ev.type === "done") {
        const metaParts = [data.provider, data.model];
        if (Array.isArray(data.edited) && data.edited.length) {
          metaParts.push("edited: " + data.edited.join(", "));
        }
        finalizeAssistantBubble(data.message || state.activeRawText, metaParts.filter(Boolean).join(" • "));
        setStreaming(false);
      } else if (ev.type === "error") {
        removeTransientStatus();
        if (state.activeBubbleId && !state.activeRawText) {
          const old = document.getElementById(state.activeBubbleId);
          if (old) old.remove();
          state.activeBubbleId = null;
        }
        createMessageBubble("error", cleanToolMessage(data.message || "Unknown sidecar error"), "error");
        setStreaming(false);
      } else if (ev.type === "task_finished") {
        removeTransientStatus();
        if (state.activeBubbleId) {
          finalizeAssistantBubble(state.activeRawText || "", (data.secs ? data.secs + "s" : ""));
        }
        setStreaming(false);
      } else if (ev.type === "providers_updated" && Array.isArray(data.providers)) {
        state.providers = data.providers;
        refreshModelDropdown();
      }
    } else if (msg.type === "resetChatUi") {
      clearChatUi();
      state.tokenUsage = { prompt: 0, output: 0, cached: 0, thoughts: 0, total: 0 };
      renderTokenChip();
      if (Array.isArray(msg.sessions)) state.sessions = msg.sessions;
      renderHistoryList();
    } else if (msg.type === "chatError") {
      removeTransientStatus();
      if (state.activeBubbleId && !state.activeRawText) {
        const old = document.getElementById(state.activeBubbleId);
        if (old) old.remove();
        state.activeBubbleId = null;
      }
      createMessageBubble("error", cleanToolMessage(msg.message || "Request failed"), "error");
      setStreaming(false);
    }
  });

  vscode.postMessage({ type: "webviewReady" });
})();
</script>
</body>
</html>`;
}
