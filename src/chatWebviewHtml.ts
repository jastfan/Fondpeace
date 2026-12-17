export function getChatWebviewHtml(nonce: string, defaultProvider: string, defaultMode: string, defaultRole = "coder", variant: "sidebar" | "workspace" = "sidebar"): string {
  const safeDefaultProvider = JSON.stringify(defaultProvider || "lmstudio");
  const safeDefaultMode = JSON.stringify(defaultMode || "agent");
  const safeDefaultRole = JSON.stringify(defaultRole || "coder");
  const safeVariant = JSON.stringify(variant === "workspace" ? "workspace" : "sidebar");
  const isWorkspace = variant === "workspace";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>FondPeace</title>
<style>
  :root {
    --bg: var(--vscode-sideBar-background, #0F172A);
    --fg: var(--vscode-foreground, #E2E8F0);
    --muted: var(--vscode-descriptionForeground, #94A3B8);
    --border: var(--vscode-panel-border, rgba(148,163,184,0.22));
    --card: var(--vscode-editor-background, #111827);
    --input-bg: var(--vscode-input-background, #1E293B);
    --input-fg: var(--vscode-input-foreground, #F1F5F9);
    --input-bd: var(--vscode-input-border, rgba(148,163,184,0.34));
    --btn: var(--vscode-button-background, #2563EB);
    --btn-fg: var(--vscode-button-foreground, #FFFFFF);
    --btn-hover: var(--vscode-button-hoverBackground, #1D4ED8);
    --sec-btn: var(--vscode-button-secondaryBackground, #1E293B);
    --sec-fg: var(--vscode-button-secondaryForeground, #E2E8F0);
    --accent: var(--vscode-textLink-foreground, #38BDF8);
    --ok: #34D399;
    --warn: #FBBF24;
    --err: #F87171;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
    font-size: 13.5px;
    line-height: 1.5;
  }
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }
  .header {
    padding: 9px 11px;
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 7px;
    background: var(--bg);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .header-top-row {
    flex-wrap: wrap;
    row-gap: 5px;
    justify-content: space-between;
  }
  .header-btns {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    flex-shrink: 0;
  }
  .header-btns button {
    padding: 4px 8px;
    font-size: 11.5px;
    font-weight: 500;
    border-radius: 5px;
  }
  .select-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  .select-row select {
    flex: 1 1 132px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg);
    flex: 1 1 116px;
    min-width: 112px;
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
    padding: 5px 8px;
    font-size: 12px;
    font-weight: 600;
    border-radius: 5px;
    cursor: pointer;
    text-align: center;
  }
  .mode-btn:hover { color: var(--fg); filter: none; }
  .mode-btn.active {
    background: var(--btn);
    color: var(--btn-fg);
  }
  .mode-desc {
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
  }
  select, input[type="text"], input[type="password"] {
    background: var(--input-bg);
    color: var(--input-fg);
    border: 1px solid var(--input-bd);
    border-radius: 6px;
    padding: 5px 8px;
    font-size: 12.5px;
    min-width: 0;
  }
  select:focus, input:focus, textarea:focus {
    outline: 1px solid var(--vscode-focusBorder, var(--accent));
  }
  button {
    border: 1px solid transparent;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12.5px;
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
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 11px;
  }
  .empty {
    margin: auto 0;
    padding: 16px 14px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--card);
    color: var(--muted);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .msg {
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-width: 100%;
  }
  .msg-role {
    font-size: 12px;
    font-weight: 700;
    color: var(--muted);
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .msg.user .msg-role { color: var(--accent); }
  .msg-body {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 9px;
    padding: 10px 13px;
    font-size: 13.5px;
    line-height: 1.56;
    word-break: break-word;
    white-space: normal;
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
  .msg-body p { margin: 0 0 8px 0; }
  .msg-body p:last-child { margin-bottom: 0; }
  .msg-body h1, .msg-body h2, .msg-body h3, .msg-body h4 {
    margin: 12px 0 6px 0;
    font-weight: 700;
    line-height: 1.3;
    color: var(--fg);
  }
  .msg-body h1:first-child, .msg-body h2:first-child, .msg-body h3:first-child { margin-top: 2px; }
  .msg-body h1 { font-size: 16px; border-bottom: 1px solid var(--border); padding-bottom: 4px; }
  .msg-body h2 { font-size: 14.5px; border-bottom: 1px solid var(--border); padding-bottom: 3px; color: #93c5fd; }
  .msg-body h3 { font-size: 13.5px; color: #67e8f9; }
  .msg-body h4 { font-size: 12.8px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
  .msg-body ul, .msg-body ol { margin: 4px 0 8px 0; padding-left: 20px; }
  .msg-body li { margin: 3px 0; }
  .msg-body hr { border: none; border-top: 1px solid var(--border); margin: 10px 0; }
  .msg-body blockquote {
    margin: 7px 0;
    padding: 6px 10px;
    border-left: 3px solid var(--accent);
    background: rgba(56, 189, 248, 0.08);
    border-radius: 0 6px 6px 0;
    color: var(--fg);
  }
  .md-callout {
    margin: 8px 0;
    padding: 8px 11px;
    border-radius: 6px;
    border-left: 3.5px solid #38bdf8;
    background: rgba(56, 189, 248, 0.1);
  }
  .md-callout.tip { border-left-color: #34d399; background: rgba(52, 211, 153, 0.1); }
  .md-callout.important { border-left-color: #a78bfa; background: rgba(167, 139, 250, 0.12); }
  .md-callout.warning { border-left-color: #fbbf24; background: rgba(251, 191, 36, 0.12); }
  .md-callout.caution { border-left-color: #f87171; background: rgba(248, 113, 113, 0.12); }
  .md-callout-title {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.04em;
    margin-bottom: 4px;
    text-transform: uppercase;
  }
  .md-callout.note .md-callout-title { color: #7dd3fc; }
  .md-callout.tip .md-callout-title { color: #6ee7b7; }
  .md-callout.important .md-callout-title { color: #c4b5fd; }
  .md-callout.warning .md-callout-title { color: #fde68a; }
  .md-callout.caution .md-callout-title { color: #fca5a5; }
  .md-table-wrap {
    margin: 8px 0;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .msg-body table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    line-height: 1.42;
  }
  .msg-body th, .msg-body td {
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
  }
  .msg-body th {
    background: rgba(148, 163, 184, 0.14);
    font-weight: 700;
    color: var(--fg);
  }
  .msg-body tr:nth-child(even) td { background: rgba(255, 255, 255, 0.02); }
  .file-ref {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    background: rgba(56, 189, 248, 0.14);
    border: 1px solid rgba(56, 189, 248, 0.35);
    color: #7dd3fc;
    border-radius: 4px;
    padding: 0 5px;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
    font-size: 11.5px;
    cursor: pointer;
    text-decoration: none;
  }
  .file-ref:hover { background: rgba(56, 189, 248, 0.26); text-decoration: underline; }
  .md-ext-link { color: var(--accent); text-decoration: underline; cursor: pointer; }
  .md-status-pass { color: #6ee7b7; background: rgba(52, 211, 153, 0.16); border: 1px solid rgba(52, 211, 153, 0.4); border-radius: 4px; padding: 0 5px; font-size: 11px; font-weight: 700; }
  .md-status-fail { color: #fca5a5; background: rgba(248, 113, 113, 0.16); border: 1px solid rgba(248, 113, 113, 0.4); border-radius: 4px; padding: 0 5px; font-size: 11px; font-weight: 700; }
  .md-status-warn { color: #fde68a; background: rgba(251, 191, 36, 0.16); border: 1px solid rgba(251, 191, 36, 0.4); border-radius: 4px; padding: 0 5px; font-size: 11px; font-weight: 700; }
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
  .paste-strip { display: none; flex-wrap: wrap; gap: 5px; margin-bottom: 5px; }
  .paste-strip.show { display: flex; }
  .paste-chip {
    display: inline-flex; align-items: center; gap: 6px;
    border: 1px solid rgba(56, 189, 248, 0.4); border-radius: 6px;
    padding: 3px 8px; font-size: 11px; background: rgba(56, 189, 248, 0.1); color: var(--fg);
    max-width: 100%;
  }
  .paste-chip button { padding: 1px 5px; font-size: 10px; border-radius: 4px; }
  .msg-paste-row { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
  .fp-modal-overlay {
    display: none; position: fixed; inset: 0; background: rgba(2, 6, 23, 0.78);
    z-index: 9999; align-items: center; justify-content: center; padding: 14px;
  }
  .fp-modal-overlay.open { display: flex; }
  .fp-modal {
    width: 100%; max-width: 720px; max-height: 82vh; background: var(--card);
    border: 1px solid var(--border); border-radius: 9px; display: flex; flex-direction: column; overflow: hidden;
  }
  .fp-modal-head {
    display: flex; justify-content: space-between; align-items: center; padding: 8px 12px;
    border-bottom: 1px solid var(--border); font-weight: 700; font-size: 12.5px;
  }
  .fp-modal-body {
    flex: 1; overflow: auto; padding: 10px 12px; margin: 0;
    font-family: var(--vscode-editor-font-family, Consolas, monospace);
    font-size: 11.5px; line-height: 1.48; white-space: pre-wrap; word-break: break-word;
  }
  .msg-meta {
    font-size: 11px;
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
    font-size: 11.5px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: normal;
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
    padding: 10px 11px;
    display: flex;
    flex-direction: column;
    gap: 7px;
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
    gap: 6px;
    flex-wrap: wrap;
    font-size: 11px;
  }
  .ctx-left, .ctx-right {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .ctx-chip {
    background: rgba(56, 189, 248, 0.14);
    border: 1px solid rgba(56, 189, 248, 0.4);
    color: #BAE6FD;
    border-radius: 10px;
    padding: 3px 8px;
    font-size: 11px;
    max-width: 185px;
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
    padding: 3px 8px;
    font-size: 11px;
    white-space: nowrap;
  }
  .ctx-btn {
    padding: 3px 8px;
    font-size: 11px;
    border-radius: 5px;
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
    min-height: 66px;
    max-height: 165px;
    resize: vertical;
    background: var(--input-bg);
    color: var(--input-fg);
    border: 1px solid var(--input-bd);
    border-radius: 7px;
    padding: 8px 10px;
    font-family: inherit;
    font-size: 13.5px;
    line-height: 1.48;
  }
  .composer-actions {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding-top: 2px;
  }
  .hint {
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--muted);
    flex: 1;
    min-width: 0;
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
  .panel-tabs {
    display: flex;
    gap: 5px;
    padding: 6px 11px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
  }
  .panel-tab {
    flex: 1;
    padding: 5px 4px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 6px;
    background: var(--sec-btn);
    color: var(--sec-fg);
    border: 1px solid transparent;
    cursor: pointer;
    text-align: center;
    white-space: nowrap;
  }
  .panel-tab.active {
    background: var(--btn);
    color: var(--btn-fg);
  }
  .tab-pane {
    display: none;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .tab-pane.active {
    display: flex;
  }
  .hub-pinned {
    padding: 6px 9px 0 9px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    flex-shrink: 0;
  }
  .hub-scroll {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    scrollbar-width: thin;
    scrollbar-color: rgba(148, 163, 184, 0.35) transparent;
  }
  .hub-scroll::-webkit-scrollbar, .messages::-webkit-scrollbar { width: 6px; height: 6px; }
  .hub-scroll::-webkit-scrollbar-thumb, .messages::-webkit-scrollbar-thumb {
    background: rgba(148, 163, 184, 0.32);
    border-radius: 999px;
  }
  .hub-subtabs {
    display: flex;
    gap: 5px;
    padding: 6px 9px 2px 9px;
    flex-shrink: 0;
  }
  .hub-subtab {
    flex: 1;
    padding: 5px 8px;
    font-size: 11.5px;
    font-weight: 600;
    border-radius: 6px;
    background: var(--card);
    border: 1px solid var(--border);
    color: var(--muted);
  }
  .hub-subtab.active {
    background: rgba(56, 189, 248, 0.16);
    border-color: rgba(56, 189, 248, 0.5);
    color: var(--fg);
  }
  .hub-card-click { cursor: pointer; transition: border-color 0.15s ease, background 0.15s ease; }
  .hub-card-click:hover { border-color: var(--accent); background: rgba(56, 189, 248, 0.08); }
  .hub-filter-row { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .hub-chip {
    font-size: 10.5px; padding: 2px 7px; border-radius: 999px;
    background: var(--bg); border: 1px solid var(--border); color: var(--muted); cursor: pointer;
  }
  .hub-chip.active { background: rgba(56, 189, 248, 0.18); border-color: var(--accent); color: var(--fg); }
  .hub-detail-readme {
    border-top: 1px solid var(--border); padding-top: 8px; margin-top: 4px;
    font-size: 12px; line-height: 1.5; word-break: break-word;
  }
  .hub-detail-readme h1, .hub-detail-readme h2, .hub-detail-readme h3 { margin: 8px 0 4px 0; font-size: 13px; color: #93c5fd; }
  .hub-detail-readme pre { background: rgba(0,0,0,0.28); padding: 6px; border-radius: 5px; overflow-x: auto; font-size: 11px; }
  .hub-detail-readme table { width: 100%; border-collapse: collapse; font-size: 11px; margin: 5px 0; }
  .hub-detail-readme th, .hub-detail-readme td { border: 1px solid var(--border); padding: 3px 5px; text-align: left; }
  .hub-box {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: 7px;
    font-size: 12px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }
  .hub-title {
    font-size: 12px;
    font-weight: 700;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }
  .hub-item {
    border: 1px solid var(--border);
    border-radius: 5px;
    padding: 6px 7px;
    background: rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }
  .hub-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
    align-items: center;
  }
  .pill-ok {
    background: rgba(52, 211, 153, 0.16);
    border: 1px solid rgba(52, 211, 153, 0.45);
    color: #a7f3d0;
    border-radius: 4px;
    padding: 1px 5px;
    font-size: 9.5px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .pill-warn {
    background: rgba(251, 191, 36, 0.16);
    border: 1px solid rgba(251, 191, 36, 0.45);
    color: #fde68a;
    border-radius: 4px;
    padding: 1px 5px;
    font-size: 9.5px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .pill-err {
    background: rgba(248, 113, 113, 0.16);
    border: 1px solid rgba(248, 113, 113, 0.45);
    color: #fecaca;
    border-radius: 4px;
    padding: 1px 5px;
    font-size: 9.5px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .pill-info {
    background: rgba(96, 165, 250, 0.14);
    border: 1px solid rgba(96, 165, 250, 0.4);
    color: #bfdbfe;
    border-radius: 4px;
    padding: 1px 5px;
    font-size: 9.5px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .prog-track {
    width: 100%;
    height: 6px;
    border-radius: 4px;
    background: rgba(148, 163, 184, 0.2);
    overflow: hidden;
  }
  .prog-fill {
    height: 100%;
    background: var(--btn);
    transition: width 0.2s ease;
  }
  .hub-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
  }
  .hub-actions button {
    padding: 2px 7px;
    font-size: 10.5px;
    white-space: normal;
    word-break: break-word;
    max-width: 100%;
  }
  .hub-files-box {
    border-top: 1px dashed var(--border);
    margin-top: 3px;
    padding-top: 4px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .code-wrap {
    margin: 6px 0;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: rgba(0, 0, 0, 0.34);
    overflow: hidden;
  }
  .code-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 3px 7px;
    background: rgba(255, 255, 255, 0.04);
    border-bottom: 1px solid var(--border);
    font-size: 10px;
    color: var(--muted);
  }
  .code-act-btn {
    padding: 1px 6px;
    font-size: 10px;
    border-radius: 3px;
  }
  .code-wrap pre {
    margin: 0;
    padding: 7px 8px;
    overflow-x: auto;
    border: none;
    background: transparent;
  }
  .fav-btn {
    padding: 3px 6px;
    font-size: 12px;
    line-height: 1;
    flex: 0 0 auto;
  }
  .fav-btn.on { color: #fbbf24; border-color: rgba(251, 191, 36, 0.5); }
  .task-steps-bar {
    display: none;
    flex-direction: column;
    gap: 3px;
    padding: 6px 9px;
    background: var(--card);
    border-bottom: 1px solid var(--border);
    font-size: 11px;
    flex-shrink: 0;
  }
  .task-steps-bar.show { display: flex; }
  .task-step-row { display: flex; align-items: center; gap: 6px; font-size: 11px; }
  .img-strip { display: none; flex-wrap: wrap; gap: 5px; margin-bottom: 5px; }
  .img-strip.show { display: flex; }
  .img-chip {
    display: inline-flex; align-items: center; gap: 5px;
    border: 1px solid var(--border); border-radius: 5px;
    padding: 2px 6px; font-size: 10.5px; background: var(--card);
  }
  .img-chip img { width: 18px; height: 18px; object-fit: cover; border-radius: 3px; }
  .q-card, .subagent-card {
    border: 1px solid rgba(96, 165, 250, 0.45);
    border-radius: 6px;
    background: rgba(30, 58, 138, 0.16);
    padding: 7px 9px;
    font-size: 11.5px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .q-opt-row { display: flex; flex-wrap: wrap; gap: 5px; }
  .ws-topbar {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 6px 12px; border-bottom: 1px solid var(--border);
    background: var(--card); font-size: 11.5px;
  }
  .ws-main { display: flex; flex: 1; min-height: 0; overflow: hidden; }
  .ws-left { flex: 1.45; min-width: 0; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
  .ws-inspector {
    flex: 0.9; min-width: 260px; max-width: 420px; border-left: 1px solid var(--border);
    background: var(--bg); overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px;
  }
  .app.ws-compact .ws-inspector { display: none; }
  .app.ws-compact .ws-left { max-width: 860px; margin: 0 auto; border-left: 1px solid var(--border); border-right: 1px solid var(--border); }
  .ws-sec { border: 1px solid var(--border); border-radius: 7px; background: var(--card); padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; font-size: 11.5px; }
  .ws-sec-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); display: flex; justify-content: space-between; align-items: center; }
  .ws-item { border: 1px solid var(--border); border-radius: 5px; padding: 5px 7px; background: var(--bg); display: flex; flex-direction: column; gap: 4px; font-size: 11px; }
</style>
</head>
<body>
<div class="app ${isWorkspace ? "workspace-mode" : ""}" id="app-root">
  ${isWorkspace ? `<div class="ws-topbar">
    <div class="row" style="gap:8px;">
      <strong style="color:var(--accent);">✦ Agent Workspace</strong>
      <button id="btn-rules-pill" type="button" style="font-size:10.5px;padding:2px 7px;">Rules: 0</button>
      <button id="btn-theme-pill" type="button" style="font-size:10.5px;padding:2px 7px;">Theme</button>
    </div>
    <div class="row" style="gap:5px;">
      <button id="btn-ws-layout" type="button" style="font-size:10.5px;padding:2px 8px;" title="Toggle Expanded multi-pane view vs focused Compact view">Layout: Expanded</button>
      <button id="btn-ws-welcome" type="button" style="font-size:10.5px;padding:2px 8px;">Welcome</button>
    </div>
  </div>` : ""}
  <div class="header">
    <div class="row header-top-row">
      <div class="status-pill" id="status-pill" title="Sidecar connection">
        <span class="dot" id="status-dot"></span>
        <span id="status-text">Starting sidecar...</span>
      </div>
      <div class="header-btns">
        ${isWorkspace ? "" : `<button id="btn-workspace" title="Open Full Agent Workspace Tab (Ctrl+I)">⤢</button>`}
        <button id="btn-hist" title="Saved chat sessions for this workspace">Hist</button>
        <button id="btn-sync" title="Refresh local/provider models">Sync</button>
        <button id="btn-keys" title="Configure API Keys (SecretStorage) & URLs">Keys</button>
        <button id="btn-control" title="Open FondPeace Control Center">⚙</button>
        <button id="btn-help-keys" title="Keyboard Shortcuts Cheat Sheet (Ctrl+Alt+S)">?</button>
        <button id="btn-new" title="New chat session">New</button>
      </div>
    </div>
  </div>
  <div class="panel-tabs" role="tablist">
    <button class="panel-tab active" id="nav-tab-chat" data-tab="chat" type="button">Chat</button>
    <button class="panel-tab" id="nav-tab-scout" data-tab="scout" type="button">Scout</button>
    <button class="panel-tab" id="nav-tab-models" data-tab="models" type="button">Models</button>
    <button class="panel-tab" id="nav-tab-explore" data-tab="explore" type="button">Explore</button>
    <button class="panel-tab" id="nav-tab-improve" data-tab="improve" type="button">Improve</button>
  </div>
  <div class="header" id="chat-controls" style="padding-top:5px;">
    <div class="row">
      <div class="mode-bar" role="tablist" aria-label="Agent Mode">
        <button class="mode-btn" data-mode="agent" title="Studio Tools + Diff Approvals">Agent</button>
        <button class="mode-btn" data-mode="plan" title="Read-only inspection + Plan">Plan</button>
        <button class="mode-btn" data-mode="ask" title="Direct streaming Q&A">Ask</button>
      </div>
      <select id="role-select" title="Specialist Agent Role (Saved in Desktop/Fondpeace Agent)" style="max-width:158px;font-size:12px;padding:5px 7px;flex:0 0 auto;">
        <option value="manager">Manager (Orchestrator)</option>
        <option value="coder">Coder</option>
        <option value="cross_folder">Cross-Folder Navigator</option>
        <option value="scraper">Web Scraper</option>
        <option value="architect">Architect (RO)</option>
        <option value="debugger">Debugger</option>
        <option value="refactorer">Refactorer</option>
        <option value="tester">Tester</option>
        <option value="reviewer">Reviewer (RO)</option>
        <option value="security">Security (RO)</option>
        <option value="researcher">Researcher (RO)</option>
        <option value="planner">Planner (RO)</option>
        <option value="docs">Docs &amp; Reporter</option>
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
      <div class="row" style="flex:1 1 138px;min-width:0;gap:3px;">
        <select id="model-select" title="Select Model" style="flex:1;min-width:0;">
          <option value="auto">auto</option>
        </select>
        <button class="fav-btn" id="btn-fav-model" type="button" title="Star/Unstar Favorite Model">☆</button>
      </div>
    </div>
    <div class="row" id="custom-model-row" style="display:none;">
      <input id="custom-model-input" type="text" style="flex:1;" placeholder="Model override (e.g. qwen2.5-coder)" />
    </div>
  </div>

  <div class="drawer" id="history-drawer">
    <div class="row" style="justify-content:space-between;">
      <span class="drawer-title">Global Chat History (All Projects)</span>
      <div class="row" style="gap:4px;">
        <button id="btn-hist-all" class="primary" style="font-size:10.5px;padding:2px 7px;" type="button">All</button>
        <button id="btn-hist-cur" style="font-size:10.5px;padding:2px 7px;" type="button">This Folder</button>
        <button id="btn-close-hist">Close</button>
      </div>
    </div>
    <input id="hist-search-input" type="text" placeholder="Filter conversations or project names..." style="width:100%;" />
    <div id="history-list" style="display:flex;flex-direction:column;gap:6px;"></div>
  </div>

  <div class="drawer" id="settings-drawer">
    <div class="row" style="justify-content:space-between;">
      <span class="drawer-title">API Keys (Studio SecretStorage)</span>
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

  <div class="ws-main">
  <div class="ws-left">
  <div class="tab-pane active" id="tab-chat">
  <div id="task-steps-bar" class="task-steps-bar"></div>
  <div class="messages" id="messages">
    <div class="empty" id="empty-state">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
        <svg width="28" height="28" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <defs><linearGradient id="fpEmG" x1="12" y1="8" x2="88" y2="92" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4338CA"/><stop offset="52%" stop-color="#2563EB"/><stop offset="100%" stop-color="#06B6D4"/></linearGradient></defs>
          <rect x="6" y="6" width="88" height="88" rx="22" fill="url(#fpEmG)"/>
          <path d="M23 27 H47 V35.5 H32.5 V45.5 H44.5 V54 H32.5 V73 H23 Z" fill="#FFFFFF"/>
          <path fill-rule="evenodd" d="M52.5 27 H66.5 C75 27 80.5 32.5 80.5 41 C80.5 49.5 75 55 66.5 55 H62 V73 H52.5 Z M62 35.5 V46.5 H66 C69.8 46.5 71.8 44.5 71.8 41 C71.8 37.5 69.8 35.5 66 35.5 Z" fill="#BAE6FD"/>
        </svg>
        <div>
          <strong style="font-size:14px;color:var(--fg);">FondPeace v1.2.0</strong>
          <div style="font-size:11.5px;color:var(--muted);">20 Specialists · Manager &amp; Assistant · GitHub Scout · Multi-Folder</div>
        </div>
      </div>
      Modes: <code>Agent</code>, <code>Plan</code> (read-only), <code>Ask</code>, <code>Manager</code>, <code>Assistant</code>, <code>GitHub Scout</code>, <code>Scraper</code> &amp; <code>/team</code>.<br /><br />
      Paste huge logs into collapsible pills, search sessions across all projects in <strong>Hist</strong>, scan non-duplicate repos in <strong>Scout</strong>, or customize local agents in Desktop <strong>FondPeace</strong>.
    </div>
  </div>

  <div class="composer">
    <div class="at-popup" id="at-popup"></div>
    <div class="at-popup" id="slash-popup"></div>
    <div class="tool-warn" id="tool-warning"></div>
    <div id="paste-strip" class="paste-strip"></div>
    <div id="img-strip" class="img-strip"></div>
    <div class="context-bar">
      <div class="ctx-left">
        <button class="ctx-chip" id="active-ctx-chip" type="button" title="Toggle active file/selection auto-context">@ Active: none</button>
        <span class="token-chip" id="token-chip" title="Cumulative session tokens">Tok: 0</span>
      </div>
      <div class="ctx-right">
        <button class="ctx-btn" id="btn-native-tools" type="button" title="Toggle native LLM function calling vs JSON prompt">Tools: JSON</button>
        <button class="ctx-btn" id="btn-tab-complete-toggle" type="button" title="Toggle Inline Tab Autocomplete">Tab: ON</button>
        <button class="ctx-btn" id="btn-compact" type="button" title="Compact conversation context into summary">Compact</button>
        <button class="ctx-btn" id="btn-undo" type="button" title="Undo last agent file change (checkpoint)" disabled>Undo</button>
      </div>
    </div>
    <textarea id="prompt-input" placeholder="Ask FondPeace, @codebase/@git, /team, or paste image..."></textarea>
    <div class="composer-actions">
      <span class="hint" id="provider-hint">Ready</span>
      <div class="row" style="gap:5px;">
        <input id="img-file-input" type="file" accept="image/*" hidden />
        <button id="btn-attach-img" type="button" title="Attach UI screenshot/image" style="padding:3px 7px;">📷</button>
        <button id="btn-stop" class="danger" style="display:none;">Stop</button>
        <button id="btn-send" class="primary">Send</button>
      </div>
    </div>
  </div>
  </div>

  <div class="tab-pane" id="tab-models">
    <div class="hub-pinned">
      <div id="hub-approval-slot" style="display:flex;flex-direction:column;gap:5px;"></div>
      <div id="hub-notice" class="info-banner" style="display:none;"></div>
      <div id="hub-downloads-box" class="hub-box" style="display:none;">
        <div class="hub-title"><span>Active &amp; Recent Downloads</span></div>
        <div id="hub-downloads-list" style="display:flex;flex-direction:column;gap:6px;"></div>
      </div>
    </div>
    <div class="hub-subtabs">
      <button id="hub-subtab-local" class="hub-subtab active" type="button">My Local Models</button>
      <button id="hub-subtab-discover" class="hub-subtab" type="button">Discover (HF &amp; LM Studio)</button>
    </div>
    <div class="hub-scroll" id="hub-main-scroll">
      <div id="hub-pane-local" style="display:flex;flex-direction:column;gap:8px;">
        <div class="hub-box" id="hub-hw-card">
          <div class="hub-title">
            <span>Device &amp; Runtimes</span>
            <button id="btn-hub-refresh" type="button" style="padding:2px 7px;font-size:10.5px;">Refresh</button>
          </div>
          <div id="hub-hw-text" style="color:var(--muted);">Detecting RAM / VRAM / disk...</div>
          <div class="hub-badges" id="hub-backends-row"></div>
        </div>
        <div class="hub-box">
          <div class="hub-title">
            <span>Installed Local Models</span>
            <button id="btn-hub-go-discover" type="button" class="primary" style="padding:2px 7px;font-size:10.5px;">+ Discover Models</button>
          </div>
          <div id="hub-installed-list" style="display:flex;flex-direction:column;gap:6px;">
            <div style="color:var(--muted);">Loading local models...</div>
          </div>
        </div>
      </div>

      <div id="hub-pane-discover" style="display:none;flex-direction:column;gap:8px;">
        <div id="hub-search-view" style="display:flex;flex-direction:column;gap:8px;">
          <div class="hub-box">
            <div class="hub-title">
              <span>Discover Models (GGUF / Hugging Face)</span>
              <select id="hub-sort-sel" style="font-size:10.5px;padding:2px 5px;max-width:120px;">
                <option value="downloads">Top Downloads</option>
                <option value="likes">Most Liked</option>
                <option value="lastModified">Recently Updated</option>
              </select>
            </div>
            <div class="row">
              <input id="hub-search-input" type="text" style="flex:1;" placeholder="Search model, org/repo, or HF URL..." value="qwen2.5" />
              <button id="btn-hub-search" class="primary" type="button" style="padding:4px 9px;font-size:11px;">Search</button>
            </div>
            <div class="hub-filter-row" id="hub-cap-chips">
              <button type="button" class="hub-chip active" data-cap="">All</button>
              <button type="button" class="hub-chip" data-cap="tools">Tools / Coding</button>
              <button type="button" class="hub-chip" data-cap="vision">Vision</button>
              <button type="button" class="hub-chip" data-cap="reasoning">Reasoning</button>
              <button type="button" class="hub-chip" data-cap="small">&lt;=4B Light</button>
            </div>
            <label class="row" style="font-size:11px;cursor:pointer;gap:5px;">
              <input id="hub-fit-filter" type="checkbox" checked />
              <span>Only show models that fit my RAM/VRAM</span>
            </label>
          </div>
          <div id="hub-results-list" style="display:flex;flex-direction:column;gap:7px;">
            <div style="color:var(--muted);padding:4px;">Click any model card below to view its README, architecture, RAM fit, and quantizations.</div>
          </div>
        </div>

        <div id="hub-detail-view" style="display:none;flex-direction:column;gap:8px;">
          <div class="row" style="justify-content:space-between;">
            <button id="btn-hub-back" type="button" style="font-size:11px;padding:3px 9px;">← Back to Search</button>
            <button id="btn-hub-open-hf" type="button" style="font-size:11px;padding:3px 9px;">Hugging Face ↗</button>
          </div>
          <div id="hub-detail-body" class="hub-box">
            <div style="color:var(--muted);">Loading model README &amp; quantizations...</div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <div class="tab-pane" id="tab-explore">
    <div class="hub-scroll">
      <div class="hub-box" id="cross-folder-box">
        <div class="hub-title">
          <span>Local Access, Multi-Folder &amp; Desktop Agents</span>
          <button id="btn-add-ext-folder" class="primary" type="button" style="padding:2px 7px;font-size:10px;">+ Allow Folder</button>
        </div>
        <div class="row" style="gap:6px;align-items:center;">
          <label style="font-size:10.5px;color:var(--muted);white-space:nowrap;">Local Access:</label>
          <select id="local-access-sel" style="flex:1;font-size:11px;padding:3px 6px;">
            <option value="local-read-auto">Local Read Auto (Seamless discovery; deletes/risky ask)</option>
            <option value="workspace">Workspace Only (Prompt per external folder)</option>
            <option value="trusted-all">Trusted Local (Full non-secret read + approved writes)</option>
          </select>
        </div>
        <div style="font-size:10.5px;color:var(--muted);">Global agents folder: <code id="agents-dir-lbl">~/Desktop/FondPeace</code></div>
        <div class="row" style="gap:5px;flex-wrap:wrap;">
          <button id="btn-open-agents-dir" type="button" style="font-size:10.5px;padding:2px 7px;">Open FondPeace Folder</button>
          <button id="btn-sync-agents" type="button" style="font-size:10.5px;padding:2px 7px;">Reload Agents JSON</button>
        </div>
        <div id="ext-folders-list" style="display:flex;flex-direction:column;gap:4px;"></div>
      </div>
      <div class="hub-box">
        <div class="hub-title">
          <span>Codebase Search &amp; Symbols</span>
          <div class="row" style="gap:3px;">
            <button id="btn-exp-mode-sym" class="primary" type="button" style="padding:2px 6px;font-size:10px;">Symbols</button>
            <button id="btn-exp-mode-rank" type="button" style="padding:2px 6px;font-size:10px;">Ranked</button>
            <button id="btn-exp-mode-txt" type="button" style="padding:2px 6px;font-size:10px;">Text</button>
          </div>
        </div>
        <div class="row">
          <input id="explore-search-input" type="text" style="flex:1;" placeholder="Search symbol or text across workspace..." />
          <button id="btn-explore-search" class="primary" type="button" style="padding:4px 8px;font-size:11px;">Find</button>
        </div>
        <div id="explore-results-list" style="display:flex;flex-direction:column;gap:5px;">
          <div style="color:var(--muted);">Enter a query to search symbols (SQLite index) or workspace text.</div>
        </div>
      </div>

      <div class="hub-box">
        <div class="hub-title">
          <span>MCP Servers (.agent_mcp.json)</span>
          <button id="btn-mcp-refresh" type="button" style="padding:2px 6px;font-size:10px;">Refresh</button>
        </div>
        <div id="mcp-list-output" class="card-cmd" style="max-height:110px;overflow:auto;">Loading MCP config...</div>
        <input id="mcp-name" type="text" placeholder="Server name (e.g. filesystem)" />
        <input id="mcp-cmd" type="text" placeholder="Command (e.g. npx)" />
        <input id="mcp-args" type="text" placeholder="Args (space-separated)" />
        <div class="row" style="justify-content:flex-end;">
          <button id="btn-mcp-save" class="primary" type="button" style="padding:3px 8px;font-size:11px;">Save MCP Server</button>
        </div>
      </div>

      <div class="hub-box" id="index-v2-box">
        <div class="hub-title">
          <span>Semantic Index v2 &amp; @docs</span>
          <button id="btn-index-reindex" type="button" style="padding:2px 6px;font-size:10px;">Reindex Workspace</button>
        </div>
        <div id="index-status-text" style="color:var(--muted);font-size:11px;">Checking index state...</div>
        <div class="row">
          <input id="docs-url-input" type="text" style="flex:1;" placeholder="https://docs.python.org/... URL to index for @docs" />
          <button id="btn-index-docs" class="primary" type="button" style="padding:3px 8px;font-size:11px;">Index URL</button>
        </div>
        <div id="index-docs-result" style="font-size:10.5px;color:var(--muted);"></div>
      </div>

      <div class="hub-box" id="composer-review-box">
        <div class="hub-title">
          <span>Multi-File Composer &amp; Shadow Verify</span>
          <span id="cmp-shadow-badge" class="pill-info">Ready</span>
        </div>
        <input id="cmp-goal" type="text" placeholder="Refactor goal (e.g. Rename helper across 3 files)" />
        <textarea id="cmp-edits-json" rows="2" placeholder='Optional JSON edits: [{"path":"a.py","content":"..."}]' style="width:100%;font-family:monospace;font-size:10.5px;"></textarea>
        <div class="row" style="flex-wrap:wrap;gap:4px;">
          <button id="btn-cmp-propose" class="primary" type="button" style="padding:3px 7px;font-size:10.5px;">Propose + Shadow Verify</button>
          <button id="btn-cmp-verify" type="button" style="padding:3px 7px;font-size:10.5px;">Re-Verify</button>
          <button id="btn-cmp-apply" class="primary" type="button" style="padding:3px 7px;font-size:10.5px;">Apply Accepted</button>
          <button id="btn-cmp-undo" type="button" style="padding:3px 7px;font-size:10.5px;">Undo Task</button>
        </div>
        <div id="cmp-review-list" style="display:flex;flex-direction:column;gap:6px;">
          <div style="color:var(--muted);font-size:11px;">No active multi-file changeset yet.</div>
        </div>
      </div>

      <div class="hub-box" id="browser-qa-box">
        <div class="hub-title"><span>Browser Preview QA (CDP)</span></div>
        <div class="row">
          <input id="br-url" type="text" style="flex:1;" placeholder="http://127.0.0.1:8080/index.html" />
          <button id="btn-br-inspect" class="primary" type="button" style="padding:3px 8px;font-size:11px;">Inspect UI</button>
        </div>
        <div id="br-result" style="font-size:11px;color:var(--muted);">Run Inspect UI to capture viewport screenshot &amp; detect overflow/clipped/console bugs.</div>
      </div>

      <div class="hub-box" id="hooks-memories-box">
        <div class="hub-title"><span>Rules, Memories &amp; Project Hooks</span></div>
        <div id="rules-scoped-box" style="font-size:10.5px;color:var(--muted);">Scoped rules: loading...</div>
        <div class="row">
          <label style="font-size:10.5px;">Approvals:</label>
          <select id="hooks-approval-mode" style="flex:1;font-size:11px;">
            <option value="auto-read">auto-read (Guarded)</option>
            <option value="auto-safe">auto-safe (Allowlisted commands)</option>
            <option value="ask-every">ask-every (Strict)</option>
          </select>
        </div>
        <input id="hooks-pre" type="text" placeholder="pre_edit hook command (optional)" />
        <input id="hooks-post" type="text" placeholder="post_edit hook command (e.g. python -m py_compile {file})" />
        <input id="hooks-allow" type="text" placeholder="allow_commands (comma-separated prefixes, e.g. pytest, npm test)" />
        <div class="row" style="justify-content:flex-end;">
          <button id="btn-hooks-save" class="primary" type="button" style="padding:3px 8px;font-size:11px;">Save Hooks &amp; Policy</button>
        </div>
        <div class="row" style="margin-top:4px;">
          <input id="mem-key" type="text" style="width:90px;" placeholder="key" />
          <input id="mem-val" type="text" style="flex:1;" placeholder="Persistent preference..." />
          <button id="btn-mem-save" type="button" style="padding:3px 7px;font-size:10.5px;">Save Memory</button>
        </div>
        <div id="memories-list" style="display:flex;flex-direction:column;gap:4px;"></div>
      </div>

      <div class="hub-box" id="worktree-manager-box">
        <div class="hub-title">
          <span>Background Worktree Agents &amp; Artifacts</span>
          <span id="ram-guard-badge" class="pill-info">RAM: --</span>
        </div>
        <div class="row">
          <input id="wt-goal" type="text" style="flex:1;" placeholder="Task to run in isolated git worktree..." />
          <button id="btn-wt-spawn" class="primary" type="button" style="padding:3px 7px;font-size:10.5px;">Spawn</button>
          <button id="btn-wt-refresh" type="button" style="padding:3px 6px;font-size:10.5px;">Refresh</button>
        </div>
        <div id="wt-jobs-list" style="display:flex;flex-direction:column;gap:5px;"></div>
        <div id="artifacts-list" style="display:flex;flex-direction:column;gap:4px;font-size:10.5px;"></div>
        <pre id="artifact-viewer" class="card-cmd" style="display:none;max-height:140px;overflow:auto;"></pre>
      </div>
    </div>
  </div>
  <div id="tab-improve" class="tab-pane">
    <div class="hub-pinned">
      <div id="improve-notice" class="hub-banner" style="display:none;"></div>
      <div id="improve-approval-slot" style="display:flex;flex-direction:column;gap:6px;"></div>
    </div>
    <div id="improve-scroll" class="hub-scroll">
      <div class="hub-box">
        <div class="hub-title">
          <span>Agent Metrics (.agent_logs)</span>
          <div class="row" style="gap:4px;">
            <button id="btn-improve-refresh" class="primary" type="button" style="padding:2px 7px;font-size:10px;">Analyze Logs</button>
            <button id="btn-improve-ask" type="button" style="padding:2px 7px;font-size:10px;">Ask in Chat</button>
          </div>
        </div>
        <div id="improve-metrics-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <div class="hub-item"><strong>Success Rate</strong><div id="imp-m-success" style="font-size:14px;">--</div></div>
          <div class="hub-item"><strong>Tasks Run</strong><div id="imp-m-tasks" style="font-size:14px;">--</div></div>
          <div class="hub-item"><strong>Error / Retry</strong><div id="imp-m-retry" style="font-size:14px;">--</div></div>
          <div class="hub-item"><strong>Loop-Guard Hits</strong><div id="imp-m-loops" style="font-size:14px;">--</div></div>
        </div>
        <div id="improve-delta-banner" class="card-cmd" style="font-size:10px;">Loading metrics...</div>
        <div id="improve-patterns-box" style="display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--muted);"></div>
      </div>
      <div class="hub-box">
        <div class="hub-title">
          <span>Safe Suggestions (Approval + Diff + Undo)</span>
          <span class="pill-ok">Source Locked</span>
        </div>
        <div id="improve-suggestions-list" style="display:flex;flex-direction:column;gap:6px;">
          <div style="color:var(--muted);">Click Analyze Logs to generate rules/prompt/model-tip proposals.</div>
        </div>
      </div>
      <div class="hub-box">
        <div class="hub-title">
          <span>Suggestion History</span>
          <button id="btn-improve-undo" type="button" style="padding:2px 7px;font-size:10px;">Undo Last</button>
        </div>
        <div id="improve-history-list" style="display:flex;flex-direction:column;gap:5px;">
          <div style="color:var(--muted);">No suggestions reviewed yet.</div>
        </div>
      </div>
      <div class="hub-box" id="eval-harness-box">
        <div class="hub-title">
          <span>10-Task Benchmark Eval Harness</span>
          <button id="btn-eval-run" class="primary" type="button" style="padding:2px 7px;font-size:10px;">Run 10-Task Eval</button>
        </div>
        <label class="row" style="font-size:10.5px;gap:5px;cursor:pointer;">
          <input id="eval-live-chk" type="checkbox" />
          <span>Include live model inference ping</span>
        </label>
        <div id="eval-summary-line" style="font-size:11px;color:var(--muted);">No eval runs recorded yet.</div>
        <div id="eval-history-list" style="display:flex;flex-direction:column;gap:4px;"></div>
      </div>
    </div>
  </div>
  <div id="tab-scout" class="tab-pane">
    <div class="hub-scroll">
      <div class="hub-box">
        <div class="hub-title">
          <span>GitHub &amp; AGENTS.md Autonomous Scout</span>
          <span id="scout-seen-badge" class="pill-info">0 seen</span>
        </div>
        <div style="font-size:10.5px;color:var(--muted);">Scans public GitHub repos for <code>AGENTS.md</code>, <code>SKILL.md</code>, <code>mcp.json</code> &amp; <code>.env.example</code> schemas — deduplicated automatically with workspace fit analysis.</div>
        <div class="row">
          <input id="scout-query-input" type="text" style="flex:1;" placeholder="Search query (or owner/repo slug / GitHub URL)..." />
          <button id="btn-scout-scan" class="primary" type="button" style="padding:4px 9px;font-size:11px;">Scan Now</button>
        </div>
        <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <label class="row" style="font-size:11px;gap:5px;cursor:pointer;">
            <input id="scout-watch-chk" type="checkbox" />
            <span>Auto-watch GitHub in background (every 30m)</span>
          </label>
          <button id="btn-scout-refresh" type="button" style="font-size:10.5px;padding:2px 7px;">Refresh</button>
        </div>
        <div id="scout-status-line" style="font-size:10.5px;color:var(--muted);">Ready to scan. Zero duplicates stored.</div>
      </div>
      <div id="scout-discoveries-list" style="display:flex;flex-direction:column;gap:7px;">
        <div style="color:var(--muted);padding:4px;font-size:11px;">Click <strong>Scan Now</strong> or switch to <strong>GitHub &amp; Repo Scout</strong> role to discover repos and integration ideas.</div>
      </div>
    </div>
  </div>
  </div>
  ${isWorkspace ? `<div class="ws-inspector" id="ws-inspector">
    <div class="ws-sec">
      <div class="ws-sec-title"><span>Plan &amp; Execution Steps</span></div>
      <div id="ws-plan-box" style="color:var(--muted);">No active plan checklist yet.</div>
    </div>
    <div class="ws-sec">
      <div class="ws-sec-title"><span>Pending Diff Review</span></div>
      <div id="ws-diffs-box" style="color:var(--muted);">No pending diff approvals.</div>
    </div>
    <div class="ws-sec">
      <div class="ws-sec-title"><span>Checkpoints &amp; Restore</span></div>
      <div id="ws-checkpoints-box" style="color:var(--muted);">No checkpoints recorded yet.</div>
    </div>
    <div class="ws-sec">
      <div class="ws-sec-title"><span>Project Rules</span></div>
      <div id="ws-rules-box" style="color:var(--muted);">No workspace rules detected.</div>
    </div>
    <div class="ws-sec">
      <div class="ws-sec-title"><span>Terminal &amp; Activity Stream</span></div>
      <div id="ws-terminal-box" style="color:var(--muted);max-height:130px;overflow:auto;font-family:monospace;white-space:pre-wrap;">Waiting for tool runs...</div>
    </div>
  </div>` : ""}
  </div>
</div>

<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const IS_WORKSPACE = ${safeVariant} === "workspace";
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
    checkpointsList: [],
    pendingDiffs: [],
    rulesFiles: [],
    latestSteps: [],
    latestTerminalLog: "",
    wsCompact: false,
    activeTheme: "FondPeace Dark",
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
    activeTab: "chat",
    hubLoaded: false,
    exploreLoaded: false,
    improveLoaded: false,
    exploreMode: "symbols",
    favorites: [],
    inlineCompletions: true,
    nativeTools: false,
    workspaceTrusted: true,
    attachedImages: [],
    pastedTexts: [],
    pasteSeq: 0,
    histScope: "all",
    histQuery: "",
    currentWorkspace: null,
    agentsDir: "",
    allowedFolders: [],
    hubSubtab: "local",
    hubCap: "",
    hubDetailRepo: "",
    hubDetailData: null,
    slashOpen: false,
    slashItems: [],
    slashIndex: 0,
    hubStatus: null,
    hubResults: [],
    hubDownloads: {},
    improveData: null,
    improveHistory: [],
    costUsd: 0,
    ram: null,
    indexStatus: null,
    hooksConfig: null,
    customCommands: [],
    localAccessMode: "local-read-auto",
    scoutLoaded: false,
    scoutState: null,
    activeChangeset: null,
    memories: [],
    worktrees: [],
    artifacts: [],
    evalState: null,
  };

  const ROLE_DESCS = {
    manager: "Orchestrator Lead: Coordinates Specialists & Cross-Folder Work",
    assistant: "Manager's Assistant: Executive Briefings, Logs & Task Tracking",
    github_scout: "Non-Duplicate GitHub, AGENTS.md & Config Schema Scout",
    coder: "Full-Stack Implementation + Diff + Tests",
    cross_folder: "Multi-Folder Explorer & Local Bridge",
    scraper: "Structured Web Scraper (Tables, Links, Crawl, CDP)",
    architect: "Read-Only System Design & Tradeoffs",
    debugger: "Diagnostics + Root-Cause Fix",
    refactorer: "Clean Behavior-Preserving Refactor",
    ui_designer: "UI / Frontend Craft & Browser QA",
    tester: "Write & Run Tests",
    reviewer: "Read-Only Bug/Security Review",
    security: "Read-Only Threat & Secret Audit",
    devops_ci: "DevOps, CI/CD & Packaging Engineer",
    sql_db: "Database Schema, Migrations & SQL Queries",
    perf_profiler: "Latency, Bundle & Memory Optimizer",
    researcher: "Read-Only Codebase Explorer",
    planner: "Read-Only Architecture Plan",
    docs: "Docs, Guides & Markdown Reporter",
    improver: "Inspect Logs, Scout & Refine .fondpeace/rules.md",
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
  const slashPopupEl = document.getElementById("slash-popup");
  const taskStepsBar = document.getElementById("task-steps-bar");
  const pasteStripEl = document.getElementById("paste-strip");
  const imgStripEl = document.getElementById("img-strip");
  const imgFileInput = document.getElementById("img-file-input");
  const btnAttachImg = document.getElementById("btn-attach-img");
  const btnNativeTools = document.getElementById("btn-native-tools");
  const activeCtxChip = document.getElementById("active-ctx-chip");
  const tokenChipEl = document.getElementById("token-chip");
  const btnCompact = document.getElementById("btn-compact");
  const btnTabCompleteToggle = document.getElementById("btn-tab-complete-toggle");
  const btnFavModel = document.getElementById("btn-fav-model");
  const btnUndo = document.getElementById("btn-undo");
  const promptInput = document.getElementById("prompt-input");
  const providerHint = document.getElementById("provider-hint");
  const btnSend = document.getElementById("btn-send");
  const btnStop = document.getElementById("btn-stop");
  const navTabChat = document.getElementById("nav-tab-chat");
  const navTabScout = document.getElementById("nav-tab-scout");
  const navTabModels = document.getElementById("nav-tab-models");
  const navTabExplore = document.getElementById("nav-tab-explore");
  const navTabImprove = document.getElementById("nav-tab-improve");
  const chatControls = document.getElementById("chat-controls");
  const tabChat = document.getElementById("tab-chat");
  const tabScout = document.getElementById("tab-scout");
  const tabModels = document.getElementById("tab-models");
  const tabExplore = document.getElementById("tab-explore");
  const tabImprove = document.getElementById("tab-improve");
  const scoutQueryInput = document.getElementById("scout-query-input");
  const scoutWatchChk = document.getElementById("scout-watch-chk");
  const scoutSeenBadge = document.getElementById("scout-seen-badge");
  const scoutStatusLine = document.getElementById("scout-status-line");
  const scoutDiscoveriesList = document.getElementById("scout-discoveries-list");
  const localAccessSel = document.getElementById("local-access-sel");
  const improveNoticeEl = document.getElementById("improve-notice");
  const improveApprovalSlot = document.getElementById("improve-approval-slot");
  const improveDeltaBanner = document.getElementById("improve-delta-banner");
  const improvePatternsBox = document.getElementById("improve-patterns-box");
  const improveSuggestionsList = document.getElementById("improve-suggestions-list");
  const improveHistoryList = document.getElementById("improve-history-list");
  const exploreSearchInput = document.getElementById("explore-search-input");
  const exploreResultsList = document.getElementById("explore-results-list");
  const btnExpModeSym = document.getElementById("btn-exp-mode-sym");
  const btnExpModeRank = document.getElementById("btn-exp-mode-rank");
  const btnExpModeTxt = document.getElementById("btn-exp-mode-txt");
  const mcpListOutput = document.getElementById("mcp-list-output");
  const mcpNameInput = document.getElementById("mcp-name");
  const mcpCmdInput = document.getElementById("mcp-cmd");
  const mcpArgsInput = document.getElementById("mcp-args");
  const hubHwText = document.getElementById("hub-hw-text");
  const hubBackendsRow = document.getElementById("hub-backends-row");
  const hubApprovalSlot = document.getElementById("hub-approval-slot");
  const hubNoticeEl = document.getElementById("hub-notice");
  const hubDownloadsBox = document.getElementById("hub-downloads-box");
  const hubDownloadsList = document.getElementById("hub-downloads-list");
  const hubInstalledList = document.getElementById("hub-installed-list");
  const hubSearchInput = document.getElementById("hub-search-input");
  const hubFitFilter = document.getElementById("hub-fit-filter");
  const hubSortSel = document.getElementById("hub-sort-sel");
  const hubResultsList = document.getElementById("hub-results-list");
  const hubSubtabLocal = document.getElementById("hub-subtab-local");
  const hubSubtabDiscover = document.getElementById("hub-subtab-discover");
  const hubPaneLocal = document.getElementById("hub-pane-local");
  const hubPaneDiscover = document.getElementById("hub-pane-discover");
  const hubSearchView = document.getElementById("hub-search-view");
  const hubDetailView = document.getElementById("hub-detail-view");
  const hubDetailBody = document.getElementById("hub-detail-body");

  function syncRoleOptionsFromState() {
    if (!roleSel) return;
    const dyn = Array.isArray(state.roles) ? state.roles : [];
    if (!dyn.length) return;
    const cur = roleSel.value || state.role || "coder";
    roleSel.innerHTML = "";
    for (const r of dyn) {
      ROLE_DESCS[r.id] = r.summary || r.access || r.name;
      const opt = document.createElement("option");
      opt.value = r.id;
      opt.textContent = r.read_only ? (r.name + " (RO)") : r.name;
      roleSel.appendChild(opt);
    }
    roleSel.value = ROLE_DESCS[cur] ? cur : dyn[0].id;
  }

  providerSel.value = state.provider;

  function applyRoleUi(role) {
    const raw = String(role || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const dynMatch = Array.isArray(state.roles) ? state.roles.find((x) => x && x.id === raw) : null;
    if (dynMatch && !ROLE_DESCS[raw]) {
      syncRoleOptionsFromState();
    }
    const r = (ROLE_DESCS[raw] || dynMatch) ? raw : "coder";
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

  function renderInlineMd(rawText) {
    let s = escHtml(rawText);
    const codeTokens = [];
    s = s.replace(/\`([^\`\\n]+)\`/g, (_, code) => {
      const idx = codeTokens.length;
      const cTrim = code.trim();
      const looksLikeFile = /^(?:[A-Za-z]:[\\\\\\/]|~[\\\\\\/]|[A-Za-z0-9_.\\-]+[\\\\\\/])?[A-Za-z0-9_.\\-]+\\.(?:py|ts|tsx|js|jsx|mjs|cjs|json|md|rs|go|java|css|html|yml|yaml|toml|sh|ps1|patch|txt)(?::\\d+|#L\\d+)?$/i.test(cTrim) && !/^https?:/i.test(cTrim);
      if (looksLikeFile) {
        codeTokens.push('<button type="button" class="file-ref" data-open-file="' + cTrim + '" title="Open in Studio">' + code + '</button>');
      } else {
        codeTokens.push("<code>" + code + "</code>");
      }
      return "@@FP_CODE_" + idx + "@@";
    });
    s = s.replace(/\\[([^\\]]+)\\]\\(([^)\\s]+)\\)/g, (_, lbl, href) => {
      const cleanHref = href.replace(/&amp;/g, "&");
      if (/^file:\\/\\//i.test(cleanHref)) {
        const fsPath = decodeURIComponent(cleanHref.replace(/^file:\\/\\/\\/?/i, ""));
        return '<button type="button" class="file-ref" data-open-file="' + escHtml(fsPath) + '" title="' + escHtml(fsPath) + '">' + lbl + '</button>';
      }
      if (/^https?:\\/\\//i.test(cleanHref)) {
        return '<a href="#" class="md-ext-link" data-open-url="' + escHtml(cleanHref) + '">' + lbl + '</a>';
      }
      return lbl + " (" + href + ")";
    });
    s = s.replace(/\\*\\*([^\\*\\n]+)\\*\\*/g, "<strong>$1</strong>");
    s = s.replace(/~~([^~\\n]+)~~/g, "<del>$1</del>");
    s = s.replace(/(^|[^\\*])\\*([^\\*\\n]+)\\*/g, "$1<em>$2</em>");
    s = s.replace(/\\b(PASS|VERIFIED|SUCCESS|COMPLETE|CLEAN|READY)\\b/g, '<span class="md-status-pass">$1</span>');
    s = s.replace(/\\b(FAIL|FAILED|BLOCKED|CRITICAL)\\b/g, '<span class="md-status-fail">$1</span>');
    s = s.replace(/\\b(WARNING|CAUTION|TIGHT)\\b/g, '<span class="md-status-warn">$1</span>');
    s = s.replace(/@@FP_CODE_(\\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || "");
    return s;
  }

  function renderRichMarkdown(text) {
    const src = String(text || "").replace(/\\r\\n/g, "\\n");
    const lines = src.split("\\n");
    let out = "";
    let i = 0;
    while (i < lines.length) {
      const ln = lines[i];
      if (/^\`\`\`/.test(ln.trim())) {
        const lang = ln.trim().slice(3).trim() || "code";
        i++;
        const codeLines = [];
        while (i < lines.length && !/^\`\`\`\\s*$/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out +=
          '<div class="code-wrap">' +
          '<div class="code-head"><span>' + escHtml(lang) + '</span>' +
          '<div class="row" style="gap:4px;">' +
          '<button type="button" class="code-act-btn" data-code-act="copy">Copy</button>' +
          '<button type="button" class="code-act-btn" data-code-act="apply">Apply Diff</button>' +
          '</div></div>' +
          "<pre><code>" + escHtml(codeLines.join("\\n")) + "</code></pre></div>";
        continue;
      }
      if (!ln.trim()) {
        i++;
        continue;
      }
      const hm = /^(#{1,4})\\s+(.+)$/.exec(ln.trim());
      if (hm) {
        const lvl = hm[1].length;
        out += "<h" + lvl + ">" + renderInlineMd(hm[2]) + "</h" + lvl + ">";
        i++;
        continue;
      }
      if (/^(?:---+|===+|\\*\\*\\*+)\\s*$/.test(ln.trim())) {
        out += "<hr />";
        i++;
        continue;
      }
      if (ln.trim().startsWith("|") && i + 1 < lines.length && /^\\s*\\|?[\\s:\\-|]+\\|[\\s:\\-|]*$/.test(lines[i + 1])) {
        const splitRow = (r) => r.trim().replace(/^\\|/, "").replace(/\\|$/, "").split("|").map((c) => c.trim());
        const headers = splitRow(ln);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith("|")) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        out += '<div class="md-table-wrap"><table><thead><tr>' +
          headers.map((h) => "<th>" + renderInlineMd(h) + "</th>").join("") +
          "</tr></thead><tbody>" +
          rows.map((r) => "<tr>" + headers.map((_, ci) => "<td>" + renderInlineMd(r[ci] || "") + "</td>").join("") + "</tr>").join("") +
          "</tbody></table></div>";
        continue;
      }
      if (/^>\\s*/.test(ln)) {
        const bqLines = [];
        while (i < lines.length && /^>\\s*/.test(lines[i])) {
          bqLines.push(lines[i].replace(/^>\\s?/, ""));
          i++;
        }
        const firstLine = (bqLines[0] || "").trim();
        const alertMatch = /^\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\\]\\s*(.*)$/i.exec(firstLine);
        if (alertMatch) {
          const kind = alertMatch[1].toLowerCase();
          const rest = [alertMatch[2], ...bqLines.slice(1)].filter(Boolean).join("\\n");
          out += '<div class="md-callout ' + kind + '"><div class="md-callout-title">' + alertMatch[1].toUpperCase() + '</div><div>' + renderRichMarkdown(rest) + '</div></div>';
        } else {
          out += "<blockquote>" + bqLines.map((b) => renderInlineMd(b)).join("<br/>") + "</blockquote>";
        }
        continue;
      }
      if (/^\\s*[-*+]\\s+/.test(ln)) {
        const items = [];
        while (i < lines.length && /^\\s*[-*+]\\s+/.test(lines[i])) {
          const itemTxt = lines[i].replace(/^\\s*[-*+]\\s+/, "");
          const chk = /^\\[([ xX])\\]\\s+(.*)$/.exec(itemTxt);
          if (chk) {
            const done = chk[1].toLowerCase() === "x";
            items.push('<li style="list-style:none;margin-left:-14px;">' + (done ? "✅ " : "⬜ ") + renderInlineMd(chk[2]) + "</li>");
          } else {
            items.push("<li>" + renderInlineMd(itemTxt) + "</li>");
          }
          i++;
        }
        out += "<ul>" + items.join("") + "</ul>";
        continue;
      }
      if (/^\\s*\\d+\\.\\s+/.test(ln)) {
        const items = [];
        while (i < lines.length && /^\\s*\\d+\\.\\s+/.test(lines[i])) {
          items.push("<li>" + renderInlineMd(lines[i].replace(/^\\s*\\d+\\.\\s+/, "")) + "</li>");
          i++;
        }
        out += "<ol>" + items.join("") + "</ol>";
        continue;
      }
      const pLines = [];
      while (i < lines.length && lines[i].trim() && !/^(\`\`\`|#{1,4}\\s|>|\\s*[-*+]\\s|\\s*\\d+\\.\\s|---+$|\\*\\*\\*+$)/.test(lines[i])) {
        if (lines[i].trim().startsWith("|") && i + 1 < lines.length && /^\\s*\\|?[\\s:\\-|]+\\|[\\s:\\-|]*$/.test(lines[i + 1])) break;
        pLines.push(renderInlineMd(lines[i]));
        i++;
      }
      out += "<p>" + pLines.join("<br/>") + "</p>";
    }
    return out;
  }
  const renderSimpleMarkdown = renderRichMarkdown;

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
    const actRow = document.createElement("div");
    actRow.className = "row";
    actRow.style.marginTop = "5px";
    const impBtn = document.createElement("button");
    impBtn.className = "primary";
    impBtn.style.fontSize = "10.5px";
    impBtn.style.padding = "2px 8px";
    impBtn.textContent = "Implement Plan with Coder";
    impBtn.addEventListener("click", () => {
      if (state.streaming) return;
      const planBody = (goal ? goal + "\\n" : "") + (Array.isArray(steps) ? steps.map((s, i) => (i + 1) + ". " + s).join("\\n") : "");
      vscode.postMessage({ type: "implementWithCoder", planText: planBody });
    });
    actRow.appendChild(impBtn);
    card.appendChild(actRow);
    messagesEl.appendChild(card);
    scrollBottom();
  }

  function renderTaskSteps(steps) {
    if (!taskStepsBar) return;
    if (!Array.isArray(steps) || !steps.length) {
      taskStepsBar.classList.remove("show");
      taskStepsBar.innerHTML = "";
      return;
    }
    taskStepsBar.innerHTML = '<div style="font-weight:700;font-size:10.5px;color:var(--muted);">Task Checklist</div>';
    for (const s of steps) {
      const row = document.createElement("div");
      row.className = "task-step-row";
      const ic = s.status === "done" ? "✓" : s.status === "in_progress" ? "●" : s.status === "failed" ? "✗" : s.status === "skipped" ? "–" : "○";
      const clr = s.status === "done" ? "#34d399" : s.status === "in_progress" ? "#60a5fa" : s.status === "failed" ? "#f87171" : "var(--muted)";
      row.innerHTML = '<span style="color:' + clr + ';font-weight:700;">' + ic + '</span><span>' + escHtml(s.title || "") + "</span>";
      taskStepsBar.appendChild(row);
    }
    taskStepsBar.classList.add("show");
  }

  function renderOrUpdateSubagentCard(d) {
    if (!d || !d.id || !messagesEl) return;
    if (emptyState) emptyState.style.display = "none";
    const domId = "subcard-" + d.id;
    let el = document.getElementById(domId);
    if (!el) {
      el = document.createElement("div");
      el.id = domId;
      el.className = "subagent-card";
      messagesEl.appendChild(el);
    }
    const cls = d.status === "done" ? "ok" : (d.status === "error" || d.status === "cancelled" ? "err" : "warn");
    el.innerHTML =
      '<div class="card-head"><span>Subagent: ' + escHtml(d.name || d.role || "Agent") + '</span>' +
      '<span class="badge ' + cls + '">' + escHtml((d.status || "running") + (d.step ? " " + d.step + "/" + (d.max_steps || 8) : "")) + '</span></div>' +
      '<div style="color:var(--muted);font-size:10.5px;">' + escHtml(d.goal || "") + '</div>' +
      (d.detail ? '<div class="card-cmd">' + escHtml(d.detail) + "</div>" : "");
    scrollBottom();
  }

  function renderQuestionCard(d) {
    if (!d || !d.id || !messagesEl) return;
    if (emptyState) emptyState.style.display = "none";
    removeTransientStatus();
    const card = document.createElement("div");
    card.id = "qcard-" + d.id;
    card.className = "q-card";
    card.innerHTML = '<div class="card-head"><span>Agent Clarification Needed</span><span class="badge warn">Waiting</span></div>' +
      '<div><strong>' + escHtml(d.question || "") + "</strong></div>";
    const optsRow = document.createElement("div");
    optsRow.className = "q-opt-row";
    const lockCard = (ans) => {
      card.querySelectorAll("button, input").forEach((el) => { el.disabled = true; });
      const b = card.querySelector(".badge");
      if (b) { b.className = "badge ok"; b.textContent = "Answered: " + String(ans).slice(0, 30); }
    };
    for (const opt of (d.options || [])) {
      const btn = document.createElement("button");
      btn.className = "primary";
      btn.textContent = opt;
      btn.addEventListener("click", () => {
        lockCard(opt);
        vscode.postMessage({ type: "questionAnswer", id: d.id, answer: opt });
      });
      optsRow.appendChild(btn);
    }
    card.appendChild(optsRow);
    if (d.allow_custom !== false) {
      const row = document.createElement("div");
      row.className = "row";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.style.flex = "1";
      inp.placeholder = "Or type a custom answer...";
      const sendB = document.createElement("button");
      sendB.textContent = "Reply";
      sendB.addEventListener("click", () => {
        const v = inp.value.trim();
        if (!v) return;
        lockCard(v);
        vscode.postMessage({ type: "questionAnswer", id: d.id, answer: v });
      });
      row.appendChild(inp);
      row.appendChild(sendB);
      card.appendChild(row);
    }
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
      const mount = (card.kind === "model_delete" && hubApprovalSlot)
        ? hubApprovalSlot
        : ((card.kind === "suggestion" && improveApprovalSlot) ? improveApprovalSlot : messagesEl);
      mount.appendChild(el);
    }

    el.className = "approval-card " + (card.status || "pending");
    const isDiffKind = card.kind === "file_write" || card.kind === "file_create" || card.kind === "inline_edit" || card.kind === "suggestion";
    const statusLabel =
      card.status === "pending" ? "Needs Approval" :
      card.status === "applied" ? "Applied (Studio)" :
      card.status === "running" ? "Running..." :
      card.status === "done" ? ((card.kind === "delete" || card.kind === "model_delete") ? "Deleted" : (typeof card.exitCode === "number" ? "Exit " + card.exitCode : "Done")) :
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
        (card.kind === "delete" || card.kind === "model_delete") ? "Approve Delete" :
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

  function openPastePreviewModal(title, content) {
    let overlay = document.getElementById("fp-modal-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "fp-modal-overlay";
      overlay.className = "fp-modal-overlay";
      overlay.innerHTML =
        '<div class="fp-modal">' +
        '<div class="fp-modal-head"><span id="fp-modal-title"></span>' +
        '<div class="row" style="gap:5px;"><button id="fp-modal-copy" type="button">Copy</button><button id="fp-modal-close" class="primary" type="button">Close</button></div></div>' +
        '<pre id="fp-modal-body" class="fp-modal-body"></pre></div>';
      document.body.appendChild(overlay);
      overlay.addEventListener("click", (ev) => { if (ev.target === overlay) overlay.classList.remove("open"); });
      document.getElementById("fp-modal-close").addEventListener("click", () => overlay.classList.remove("open"));
      document.getElementById("fp-modal-copy").addEventListener("click", () => {
        const b = document.getElementById("fp-modal-body");
        if (b && navigator.clipboard) void navigator.clipboard.writeText(b.textContent || "");
      });
    }
    document.getElementById("fp-modal-title").textContent = title || "Pasted Content";
    document.getElementById("fp-modal-body").textContent = content || "";
    overlay.classList.add("open");
  }

  function createMessageBubble(role, text, cssClass, pastedBlocks) {
    if (emptyState) emptyState.style.display = "none";
    const id = "m-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const wrap = document.createElement("div");
    wrap.className = "msg " + (cssClass || role);
    wrap.id = id;

    const head = document.createElement("div");
    head.className = "msg-role";
    const roleLbl = document.createElement("span");
    roleLbl.textContent = role === "user" ? "You" : role === "error" ? "Error" : "FondPeace";
    head.appendChild(roleLbl);

    const body = document.createElement("div");
    body.className = "msg-body";
    if (Array.isArray(pastedBlocks) && pastedBlocks.length) {
      const prow = document.createElement("div");
      prow.className = "msg-paste-row";
      for (const pb of pastedBlocks) {
        const chip = document.createElement("div");
        chip.className = "paste-chip";
        const kb = pb.bytes >= 1024 ? ((pb.bytes / 1024).toFixed(1) + " KB") : (pb.bytes + " B");
        chip.innerHTML = '<span>📄 <strong>' + escHtml(pb.label) + '</strong> · ' + (pb.lines || 0) + 'L · ' + kb + '</span>';
        if (pb.text || pb.preview) {
          const pv = document.createElement("button");
          pv.type = "button";
          pv.textContent = "View";
          pv.addEventListener("click", () => openPastePreviewModal(pb.label, pb.text || pb.preview || ""));
          chip.appendChild(pv);
        }
        prow.appendChild(chip);
      }
      body.appendChild(prow);
    }
    const contentDiv = document.createElement("div");
    contentDiv.className = "msg-md-content";
    contentDiv.innerHTML = renderRichMarkdown(text);
    body.appendChild(contentDiv);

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
    const body = wrap.querySelector(".msg-md-content") || wrap.querySelector(".msg-body");
    body.classList.add("streaming-cursor");
    body.innerHTML = renderRichMarkdown(state.activeRawText);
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
      const body = wrap.querySelector(".msg-md-content") || wrap.querySelector(".msg-body");
      body.classList.remove("streaming-cursor");
      if (finalText) {
        state.activeRawText = finalText;
        body.innerHTML = renderRichMarkdown(finalText);
      }
      if (metaText) {
        const meta = wrap.querySelector(".msg-meta");
        meta.textContent = metaText;
      }
      if ((state.mode === "ask" || state.mode === "plan") && (finalText || "").length > 40 && !wrap.querySelector(".handoff-btn")) {
        const hb = document.createElement("button");
        hb.type = "button";
        hb.className = "code-act-btn handoff-btn";
        hb.style.marginTop = "4px";
        hb.textContent = "Implement with Coder";
        const captured = finalText;
        hb.addEventListener("click", () => {
          if (!state.streaming) vscode.postMessage({ type: "implementWithCoder", planText: captured });
        });
        wrap.appendChild(hb);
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
    const costStr = state.costUsd > 0 ? (" · $" + Number(state.costUsd).toFixed(4)) : "";
    tokenChipEl.textContent = "Tok: " + fmt + costStr;
    tokenChipEl.title = "Session tokens — in: " + (u.prompt || 0) + ", out: " + (u.output || 0) + ", cached: " + (u.cached || 0) + ", think: " + (u.thoughts || 0) + costStr;
  }

  function renderWorkspaceInspector() {
    if (!IS_WORKSPACE) return;
    const planBox = document.getElementById("ws-plan-box");
    const diffsBox = document.getElementById("ws-diffs-box");
    const cpBox = document.getElementById("ws-checkpoints-box");
    const rulesBox = document.getElementById("ws-rules-box");
    const termBox = document.getElementById("ws-terminal-box");
    const rulesPill = document.getElementById("btn-rules-pill");
    const themePill = document.getElementById("btn-theme-pill");
    if (rulesPill) rulesPill.textContent = "Rules: " + (state.rulesFiles ? state.rulesFiles.length : 0);
    if (themePill) themePill.textContent = "Theme: " + (state.activeTheme || "FondPeace Dark");
    if (planBox) {
      if (state.latestSteps && state.latestSteps.length) {
        planBox.innerHTML = "";
        for (const s of state.latestSteps) {
          const it = document.createElement("div");
          it.className = "ws-item";
          const st = String(s.status || "pending");
          const ic = st === "done" ? "✓" : (st === "in_progress" ? "▶" : (st === "failed" ? "✗" : "○"));
          it.textContent = ic + " " + String(s.title || "");
          planBox.appendChild(it);
        }
      } else {
        planBox.innerHTML = '<span style="color:var(--muted);">No active plan checklist yet.</span>';
      }
    }
    if (diffsBox) {
      if (state.pendingDiffs && state.pendingDiffs.length) {
        diffsBox.innerHTML = "";
        for (const d of state.pendingDiffs) {
          const card = document.createElement("div");
          card.className = "ws-item";
          card.innerHTML = '<strong>' + escHtml(d.relPath || d.title || "Diff") + '</strong>';
          const row = document.createElement("div");
          row.className = "row";
          const bOpen = document.createElement("button"); bOpen.textContent = "Inspect";
          bOpen.addEventListener("click", () => vscode.postMessage({ type: "openPendingDiff", id: d.id }));
          const bApp = document.createElement("button"); bApp.className = "success"; bApp.textContent = "Apply";
          bApp.addEventListener("click", () => vscode.postMessage({ type: "applyPendingDiff", id: d.id }));
          const bRej = document.createElement("button"); bRej.className = "danger"; bRej.textContent = "Reject";
          bRej.addEventListener("click", () => vscode.postMessage({ type: "rejectPendingDiff", id: d.id }));
          row.appendChild(bOpen); row.appendChild(bApp); row.appendChild(bRej);
          card.appendChild(row);
          diffsBox.appendChild(card);
        }
      } else {
        diffsBox.innerHTML = '<span style="color:var(--muted);">No pending diff approvals.</span>';
      }
    }
    if (cpBox) {
      const list = Array.isArray(state.checkpointsList) ? state.checkpointsList : [];
      if (list.length) {
        cpBox.innerHTML = "";
        for (const cp of list.slice(0, 8)) {
          const card = document.createElement("div");
          card.className = "ws-item";
          const dt = new Date(cp.createdAt || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          const filesTxt = Array.isArray(cp.files) && cp.files.length ? cp.files.join(", ") : "snapshot";
          card.innerHTML = '<div><strong>' + escHtml(cp.label || "Edit") + '</strong> <span style="color:var(--muted);">(' + escHtml(dt) + ')</span></div>'
            + '<div style="color:var(--muted);font-size:10px;word-break:break-all;">' + escHtml(filesTxt) + '</div>';
          const rb = document.createElement("button");
          rb.textContent = "Restore Here";
          rb.style.alignSelf = "flex-start";
          rb.disabled = state.streaming;
          rb.addEventListener("click", () => vscode.postMessage({ type: "rollbackCheckpoint", id: cp.id }));
          card.appendChild(rb);
          cpBox.appendChild(card);
        }
      } else {
        cpBox.innerHTML = '<span style="color:var(--muted);">No checkpoints recorded yet.</span>';
      }
    }
    if (rulesBox) {
      if (state.rulesFiles && state.rulesFiles.length) {
        rulesBox.innerHTML = "";
        for (const rel of state.rulesFiles) {
          const b = document.createElement("button");
          b.textContent = rel;
          b.style.textAlign = "left";
          b.addEventListener("click", () => vscode.postMessage({ type: "openRuleFile", rel }));
          rulesBox.appendChild(b);
        }
      } else {
        rulesBox.innerHTML = '<span style="color:var(--muted);">No rules (.fondpeace/rules.md, AGENTS.md, .cursorrules).</span>';
      }
    }
    if (termBox && state.latestTerminalLog) {
      termBox.textContent = state.latestTerminalLog;
      termBox.scrollTop = termBox.scrollHeight;
    }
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

    if (!state.workspaceTrusted) {
      toolWarningEl.textContent = "Restricted Mode (untrusted folder): Ask, Plan, Models & Explore work read-only; write, delete & terminal run tools are disabled until you Trust this folder.";
      toolWarningEl.classList.add("show");
      return;
    }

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

  function isFavoriteModel(pid, mid) {
    if (!pid || !mid || mid === "auto") return false;
    return (state.favorites || []).includes(pid + "::" + mid);
  }

  function updateFavButtonUi() {
    if (!btnFavModel) return;
    const pid = providerSel.value;
    const mid = getEffectiveModelName(pid);
    const on = isFavoriteModel(pid, mid);
    btnFavModel.textContent = on ? "★" : "☆";
    btnFavModel.classList.toggle("on", on);
    btnFavModel.disabled = !mid || mid === "auto";
    btnFavModel.title = on ? ("Remove " + mid + " from favorites") : ("Pin " + mid + " as favorite");
  }

  function updateTabCompleteBtnUi() {
    if (!btnTabCompleteToggle) return;
    btnTabCompleteToggle.textContent = state.inlineCompletions ? "Tab: ON" : "Tab: OFF";
    btnTabCompleteToggle.classList.toggle("primary", Boolean(state.inlineCompletions));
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

    const sortedModels = [...models].sort((a, b) => {
      const fa = isFavoriteModel(pid, a) ? 0 : 1;
      const fb = isFavoriteModel(pid, b) ? 0 : 1;
      return fa - fb;
    });

    for (const m of sortedModels) {
      const opt = document.createElement("option");
      opt.value = m;
      let label = (isFavoriteModel(pid, m) ? "★ " : "") + m;
      if (pid === "openrouter" && m.includes(":free")) {
        label = (isFavoriteModel(pid, m) ? "★ " : "") + "[FREE] " + m;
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
    updateFavButtonUi();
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

  const SLASH_CMDS = [
    { cmd: "/team", desc: "Run parallel Architect+Researcher -> Coder -> Reviewer pipeline" },
    { cmd: "/workspace", desc: "Open full editor-tab Agent Workspace (Ctrl+I)" },
    { cmd: "/welcome", desc: "Open FondPeace Welcome & Onboarding tab" },
    { cmd: "/shortcuts", desc: "Open Keyboard Shortcuts cheat sheet" },
    { cmd: "/theme", desc: "Switch FondPeace Dark / Light / High Contrast theme" },
    { cmd: "/rules", desc: "Open Control Center & workspace rules" },
    { cmd: "/plan", desc: "Switch to read-only Plan mode & plan this task" },
    { cmd: "/ask", desc: "Switch to fast streaming Ask mode" },
    { cmd: "/agent", desc: "Switch to Agent mode" },
    { cmd: "/research", desc: "Run read-only Researcher role" },
    { cmd: "/review", desc: "Run read-only Reviewer role" },
    { cmd: "/test", desc: "Switch to Tester role & run tests" },
    { cmd: "/fix", desc: "Switch to Debugger role & fix issue" },
    { cmd: "/compact", desc: "Compact conversation history" },
    { cmd: "/undo", desc: "Undo last agent edit checkpoint" },
    { cmd: "/clear", desc: "Start a fresh chat session" },
    { cmd: "/models", desc: "Open Local Model Hub tab" },
    { cmd: "/explore", desc: "Open Codebase & MCP Explorer tab" },
    { cmd: "/improve", desc: "Open Self-Improver & Metrics tab" },
  ];

  function closeSlashPopup() {
    state.slashOpen = false;
    state.slashItems = [];
    state.slashIndex = 0;
    if (slashPopupEl) {
      slashPopupEl.classList.remove("open");
      slashPopupEl.innerHTML = "";
    }
  }

  function detectSlashTrigger() {
    if (!slashPopupEl) return;
    const val = promptInput.value;
    if (!val.startsWith("/") || /\\s/.test(val)) {
      closeSlashPopup();
      return;
    }
    const q = val.toLowerCase();
    const extraCmds = (Array.isArray(state.customCommands) ? state.customCommands : [])
      .map((c) => {
        const cn = String(c.name || "").startsWith("/") ? String(c.name) : ("/" + String(c.name || ""));
        return { cmd: cn, desc: (c.source || "custom") + ": " + String(c.description || c.template || c.prompt || "").slice(0, 50) };
      })
      .filter((c) => !SLASH_CMDS.some((b) => b.cmd === c.cmd));
    const matches = SLASH_CMDS.concat(extraCmds).filter((c) => c.cmd.startsWith(q));
    if (!matches.length) { closeSlashPopup(); return; }
    state.slashItems = matches;
    state.slashIndex = Math.min(state.slashIndex, matches.length - 1);
    state.slashOpen = true;
    slashPopupEl.innerHTML = "";
    matches.forEach((it, idx) => {
      const row = document.createElement("div");
      row.className = "at-item" + (idx === state.slashIndex ? " active" : "");
      row.innerHTML = '<strong>' + escHtml(it.cmd) + '</strong><span class="at-kind" style="max-width:65%;overflow:hidden;text-overflow:ellipsis;">' + escHtml(it.desc) + "</span>";
      row.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        applySlashSelection(it.cmd);
      });
      slashPopupEl.appendChild(row);
    });
    slashPopupEl.classList.add("open");
  }

  function applySlashSelection(cmd) {
    closeSlashPopup();
    if (["/compact", "/undo", "/models", "/explore", "/improve", "/workspace", "/welcome", "/shortcuts", "/theme", "/rules", "/clear"].includes(cmd)) {
      promptInput.value = "";
      if (cmd === "/compact") vscode.postMessage({ type: "compactChat" });
      else if (cmd === "/undo") vscode.postMessage({ type: "undoLastChange" });
      else if (cmd === "/workspace") vscode.postMessage({ type: "openAgentWorkspace" });
      else if (cmd === "/welcome") vscode.postMessage({ type: "openWelcome" });
      else if (cmd === "/shortcuts") vscode.postMessage({ type: "openShortcuts" });
      else if (cmd === "/theme") vscode.postMessage({ type: "switchTheme" });
      else if (cmd === "/rules") vscode.postMessage({ type: "openSettingsCenter" });
      else if (cmd === "/clear") vscode.postMessage({ type: "newChat" });
      else switchPanelTab(cmd.slice(1));
      return;
    }
    promptInput.value = cmd + " ";
    promptInput.focus();
  }

  function renderImgStrip() {
    if (!imgStripEl) return;
    imgStripEl.innerHTML = "";
    if (!state.attachedImages.length) { imgStripEl.classList.remove("show"); return; }
    imgStripEl.classList.add("show");
    state.attachedImages.forEach((im, idx) => {
      const chip = document.createElement("div");
      chip.className = "img-chip";
      const thumb = document.createElement("img");
      thumb.src = "data:" + im.mime + ";base64," + im.data_b64;
      const lbl = document.createElement("span");
      lbl.textContent = im.name || ("image-" + (idx + 1));
      const rm = document.createElement("button");
      rm.textContent = "×";
      rm.style.padding = "0 4px";
      rm.addEventListener("click", () => {
        state.attachedImages.splice(idx, 1);
        renderImgStrip();
      });
      chip.appendChild(thumb); chip.appendChild(lbl); chip.appendChild(rm);
      imgStripEl.appendChild(chip);
    });
  }

  function attachImageFile(file) {
    if (!file || !file.type || !file.type.startsWith("image/") || state.attachedImages.length >= 3) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const m = /^data:([^;]+);base64,(.+)$/.exec(res);
      if (!m) return;
      state.attachedImages.push({ mime: m[1], data_b64: m[2], name: file.name || "pasted.png" });
      renderImgStrip();
    };
    reader.readAsDataURL(file);
  }

  function renderPasteStrip() {
    if (!pasteStripEl) return;
    pasteStripEl.innerHTML = "";
    if (!state.pastedTexts.length) { pasteStripEl.classList.remove("show"); return; }
    pasteStripEl.classList.add("show");
    state.pastedTexts.forEach((pb, idx) => {
      const chip = document.createElement("div");
      chip.className = "paste-chip";
      const kb = pb.bytes >= 1024 ? ((pb.bytes / 1024).toFixed(1) + " KB") : (pb.bytes + " B");
      const info = document.createElement("span");
      info.innerHTML = "📄 <strong>" + escHtml(pb.label) + "</strong> · " + pb.lines + "L · " + kb;
      const viewB = document.createElement("button");
      viewB.type = "button";
      viewB.textContent = "View";
      viewB.addEventListener("click", () => openPastePreviewModal(pb.label + " (" + pb.lines + " lines)", pb.text));
      const unwB = document.createElement("button");
      unwB.type = "button";
      unwB.textContent = "Unwrap";
      unwB.title = "Insert pasted text directly into input box";
      unwB.addEventListener("click", () => {
        promptInput.value = (promptInput.value ? promptInput.value + "\\n" : "") + pb.text;
        state.pastedTexts.splice(idx, 1);
        renderPasteStrip();
        promptInput.focus();
      });
      const rmB = document.createElement("button");
      rmB.type = "button";
      rmB.textContent = "×";
      rmB.title = "Remove pasted block";
      rmB.addEventListener("click", () => {
        state.pastedTexts.splice(idx, 1);
        renderPasteStrip();
      });
      chip.appendChild(info);
      chip.appendChild(viewB);
      chip.appendChild(unwB);
      chip.appendChild(rmB);
      pasteStripEl.appendChild(chip);
    });
  }

  function addLargePasteBlock(rawText) {
    state.pasteSeq += 1;
    const lines = rawText.split(/\\r?\\n/).length;
    const bytes = rawText.length;
    state.pastedTexts.push({
      id: "p-" + state.pasteSeq + "-" + Date.now(),
      label: "Pasted Text #" + state.pasteSeq,
      text: rawText,
      lines,
      bytes,
    });
    renderPasteStrip();
  }

  function sendPrompt() {
    let text = promptInput.value.trim();
    const pasted = state.pastedTexts.slice();
    const imgs = state.attachedImages.slice();
    if ((!text && !pasted.length && !imgs.length) || state.streaming || state.syncingProvider) return;
    closeAtPopup();
    closeSlashPopup();
    if (!pasted.length && text === "/compact") { promptInput.value = ""; vscode.postMessage({ type: "compactChat" }); return; }
    if (!pasted.length && text === "/undo") { promptInput.value = ""; vscode.postMessage({ type: "undoLastChange" }); return; }
    if (!pasted.length && text === "/workspace") { promptInput.value = ""; vscode.postMessage({ type: "openAgentWorkspace" }); return; }
    if (!pasted.length && text === "/welcome") { promptInput.value = ""; vscode.postMessage({ type: "openWelcome" }); return; }
    if (!pasted.length && text === "/shortcuts") { promptInput.value = ""; vscode.postMessage({ type: "openShortcuts" }); return; }
    if (!pasted.length && text === "/theme") { promptInput.value = ""; vscode.postMessage({ type: "switchTheme" }); return; }
    if (!pasted.length && text === "/rules") { promptInput.value = ""; vscode.postMessage({ type: "openSettingsCenter" }); return; }
    if (!pasted.length && text === "/clear") { promptInput.value = ""; vscode.postMessage({ type: "newChat" }); return; }
    if (!pasted.length && ["/models", "/explore", "/improve"].includes(text)) { promptInput.value = ""; switchPanelTab(text.slice(1)); return; }

    if (text.startsWith("/team ")) {
      const goal = text.slice(6).trim();
      if (!goal) return;
      promptInput.value = "";
      state.pastedTexts = [];
      renderPasteStrip();
      renderTaskSteps([]);
      createMessageBubble("user", text, "user", pasted);
      setStreaming(true);
      state.activeRawText = "";
      setTransientStatus("Team Pipeline (Manager+Architect+Researcher -> Coder -> Reviewer)...");
      vscode.postMessage({ type: "startTeam", goal });
      return;
    }

    const slashMap = {
      "/plan ": { mode: "plan" },
      "/ask ": { mode: "ask" },
      "/agent ": { mode: "agent" },
      "/research ": { mode: "plan", role: "researcher" },
      "/review ": { mode: "plan", role: "reviewer" },
      "/test ": { mode: "agent", role: "tester" },
      "/fix ": { mode: "agent", role: "debugger" },
    };
    for (const [pfx, cfg] of Object.entries(slashMap)) {
      if (text.toLowerCase().startsWith(pfx)) {
        text = text.slice(pfx.length).trim();
        if (!text && !pasted.length) return;
        if (cfg.mode) { applyModeUi(cfg.mode); vscode.postMessage({ type: "selectMode", mode: cfg.mode }); }
        if (cfg.role) { applyRoleUi(cfg.role); vscode.postMessage({ type: "selectRole", role: cfg.role }); }
        break;
      }
    }

    state.attachedImages = [];
    state.pastedTexts = [];
    renderImgStrip();
    renderPasteStrip();
    renderTaskSteps([]);
    promptInput.value = "";
    const bubbleText = (text || (pasted.length ? "Analyze attached pasted content." : "")) + (imgs.length ? "\\n[" + imgs.length + " image(s) attached]" : "");
    createMessageBubble("user", bubbleText, "user", pasted);
    setStreaming(true);
    state.activeRawText = "";
    if (state.mode === "ask") {
      state.activeBubbleId = createMessageBubble("assistant", "Thinking...", "assistant");
      const wrap = document.getElementById(state.activeBubbleId);
      const bEl = wrap && (wrap.querySelector(".msg-md-content") || wrap.querySelector(".msg-body"));
      if (bEl) bEl.classList.add("streaming-cursor");
    } else {
      state.activeBubbleId = null;
      setTransientStatus(state.mode === "plan" ? "Planning (read-only)..." : "Agent thinking...");
    }

    const modelOverride = customModelInput.value.trim() || modelSel.value || "auto";
    vscode.postMessage({
      type: "sendChat",
      text,
      pastedBlocks: pasted,
      mode: state.mode,
      role: (roleSel && roleSel.value) || state.role || "coder",
      provider: providerSel.value,
      model: modelOverride,
      activeContextEnabled: state.activeCtxEnabled,
      images: imgs,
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
    renderTaskSteps([]);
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
    const curWs = (state.currentWorkspace && state.currentWorkspace.path) ? state.currentWorkspace.path.toLowerCase() : "";
    const q = (state.histQuery || "").trim().toLowerCase();
    let list = Array.isArray(state.sessions) ? state.sessions.slice() : [];
    if (state.histScope === "current" && curWs) {
      list = list.filter((it) => (it.workspacePath || "").toLowerCase() === curWs);
    }
    if (q) {
      list = list.filter((it) =>
        (it.title || "").toLowerCase().includes(q) ||
        (it.workspaceName || "").toLowerCase().includes(q) ||
        (it.role || "").toLowerCase().includes(q)
      );
    }
    if (!list.length) {
      const p = document.createElement("div");
      p.className = "hist-meta";
      p.textContent = "No matching conversations yet.";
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
      const wsTag = item.workspaceName ? ("📁 " + item.workspaceName + " • ") : "";
      subEl.textContent = wsTag + (item.role || item.mode || "agent").toUpperCase() + " • " + (item.turnCount || 0) + " turns" + (tm ? " • " + tm : "");
      info.appendChild(titleEl);
      info.appendChild(subEl);

      info.addEventListener("click", () => {
        if (state.streaming) return;
        histDrawer.classList.remove("open");
        vscode.postMessage({ type: "restoreSession", id: item.id });
      });

      const rightActs = document.createElement("div");
      rightActs.className = "row";
      rightActs.style.gap = "4px";
      if (item.workspacePath && curWs && item.workspacePath.toLowerCase() !== curWs) {
        const openF = document.createElement("button");
        openF.textContent = "Folder";
        openF.title = "Open project folder: " + item.workspacePath;
        openF.style.padding = "2px 6px";
        openF.style.fontSize = "10.5px";
        openF.addEventListener("click", (ev) => {
          ev.stopPropagation();
          vscode.postMessage({ type: "openSessionFolder", path: item.workspacePath });
        });
        rightActs.appendChild(openF);
      }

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
      rightActs.appendChild(delBtn);

      row.appendChild(info);
      row.appendChild(rightActs);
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
        const id = createMessageBubble(it.role || "assistant", it.text || "", it.role || "assistant", it.pastedBlocks);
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
    if (!state.streaming) applyProviderSyncUi(true);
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
    updateFavButtonUi();
    updateToolWarning();
    vscode.postMessage({ type: "selectModel", model: customModelInput.value.trim() || state.model });
  });
  customModelInput.addEventListener("input", () => {
    maybeDefaultSmallLocalToAsk();
    updateFavButtonUi();
    updateToolWarning();
    vscode.postMessage({ type: "selectModel", model: customModelInput.value.trim() || state.model });
  });
  if (btnFavModel) {
    btnFavModel.addEventListener("click", () => {
      const pid = providerSel.value;
      const mid = getEffectiveModelName(pid);
      if (!mid || mid === "auto") return;
      vscode.postMessage({ type: "toggleFavoriteModel", key: pid + "::" + mid });
    });
  }
  if (btnTabCompleteToggle) {
    btnTabCompleteToggle.addEventListener("click", () => {
      vscode.postMessage({ type: "toggleInlineCompletions" });
    });
  }
  if (messagesEl) {
    messagesEl.addEventListener("click", (ev) => {
      const fBtn = ev.target && ev.target.closest ? ev.target.closest("[data-open-file]") : null;
      if (fBtn) {
        const fp = fBtn.getAttribute("data-open-file") || "";
        if (fp) vscode.postMessage({ type: "openFileLocation", path: fp, line: 1 });
        return;
      }
      const uLink = ev.target && ev.target.closest ? ev.target.closest("[data-open-url]") : null;
      if (uLink) {
        ev.preventDefault();
        const url = uLink.getAttribute("data-open-url") || "";
        if (url) vscode.postMessage({ type: "openExternalUrl", url });
        return;
      }
      const btn = ev.target && ev.target.closest ? ev.target.closest("[data-code-act]") : null;
      if (!btn) return;
      const act = btn.getAttribute("data-code-act");
      const wrap = btn.closest(".code-wrap");
      const codeEl = wrap ? wrap.querySelector("pre code") : null;
      const codeText = codeEl ? codeEl.textContent : "";
      if (!codeText) return;
      if (act === "copy") {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(codeText).catch(() => {});
        }
        const orig = btn.textContent;
        btn.textContent = "Copied!";
        setTimeout(() => { btn.textContent = orig; }, 1200);
      } else if (act === "apply") {
        const langEl = wrap ? wrap.querySelector(".code-head span") : null;
        const msgWrap = wrap ? wrap.closest(".msg-body") : null;
        const hintTxt = msgWrap ? (msgWrap.textContent || "").slice(0, 600) : "";
        vscode.postMessage({ type: "applyCodeBlock", code: codeText, lang: langEl ? langEl.textContent : "", hint: hintTxt });
      }
    });
  }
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
  if (btnAttachImg && imgFileInput) {
    btnAttachImg.addEventListener("click", () => imgFileInput.click());
    imgFileInput.addEventListener("change", () => {
      if (imgFileInput.files && imgFileInput.files[0]) attachImageFile(imgFileInput.files[0]);
      imgFileInput.value = "";
    });
  }
  promptInput.addEventListener("paste", (ev) => {
    const cb = ev.clipboardData;
    if (!cb) return;
    const items = cb.items ? Array.from(cb.items) : [];
    for (const it of items) {
      if (it.type && it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) { attachImageFile(f); ev.preventDefault(); return; }
      }
    }
    const rawTxt = cb.getData("text/plain") || "";
    const lineCount = rawTxt ? rawTxt.split(/\\r?\\n/).length : 0;
    if (rawTxt.length >= 350 || lineCount >= 8) {
      ev.preventDefault();
      addLargePasteBlock(rawTxt);
    }
  });
  function updateNativeToolsBtnUi() {
    if (!btnNativeTools) return;
    btnNativeTools.textContent = state.nativeTools ? "Tools: Native" : "Tools: JSON";
    btnNativeTools.classList.toggle("primary", Boolean(state.nativeTools));
  }
  if (btnNativeTools) {
    btnNativeTools.addEventListener("click", () => {
      vscode.postMessage({ type: "toggleNativeTools" });
    });
  }
  promptInput.addEventListener("input", () => { detectAtTrigger(); detectSlashTrigger(); });
  promptInput.addEventListener("click", () => { detectAtTrigger(); detectSlashTrigger(); });
  promptInput.addEventListener("blur", () => {
    setTimeout(() => { closeAtPopup(); closeSlashPopup(); }, 140);
  });
  promptInput.addEventListener("keydown", (e) => {
    if (state.slashOpen && state.slashItems.length > 0) {
      if (e.key === "ArrowDown") { e.preventDefault(); state.slashIndex = (state.slashIndex + 1) % state.slashItems.length; detectSlashTrigger(); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); state.slashIndex = (state.slashIndex - 1 + state.slashItems.length) % state.slashItems.length; detectSlashTrigger(); return; }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const ch = state.slashItems[state.slashIndex];
        if (ch) applySlashSelection(ch.cmd);
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); closeSlashPopup(); return; }
    }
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
      if (Array.isArray(msg.roles) && msg.roles.length) {
        state.roles = msg.roles;
        syncRoleOptionsFromState();
      }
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
      }
      if (typeof msg.costUsd === "number") {
        state.costUsd = msg.costUsd;
      }
      renderTokenChip();
      if (msg.ram) state.ram = msg.ram;
      if (msg.indexStatus) state.indexStatus = msg.indexStatus;
      if (msg.hooksConfig) state.hooksConfig = msg.hooksConfig;
      if (Array.isArray(msg.customCommands)) state.customCommands = msg.customCommands;
      if (Array.isArray(msg.favorites)) state.favorites = msg.favorites;
      if (msg.checkpoints) {
        state.checkpoints = msg.checkpoints;
        renderUndoButton();
      }
      if (Array.isArray(msg.checkpointsList)) state.checkpointsList = msg.checkpointsList;
      if (Array.isArray(msg.pendingDiffs)) state.pendingDiffs = msg.pendingDiffs;
      if (Array.isArray(msg.rulesFiles)) state.rulesFiles = msg.rulesFiles;
      renderWorkspaceInspector();
      refreshModelDropdown();
      renderKeysList();
    } else if (msg.type === "switchTab") {
      if (msg.tab) switchPanelTab(String(msg.tab));
    } else if (msg.type === "roleLaunchReady") {
      if (msg.role) applyRoleUi(String(msg.role));
      switchPanelTab("chat");
      if (promptInput && msg.starter && !promptInput.value.trim()) {
        promptInput.value = String(msg.starter);
        promptInput.focus();
      } else if (promptInput) {
        promptInput.focus();
      }
    } else if (msg.type === "pendingDiffsUpdated") {
      state.pendingDiffs = Array.isArray(msg.pendingDiffs) ? msg.pendingDiffs : [];
      renderWorkspaceInspector();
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
      if (Array.isArray(msg.checkpointsList)) state.checkpointsList = msg.checkpointsList;
      renderUndoButton();
      renderWorkspaceInspector();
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
      if (Array.isArray(msg.checkpointsList)) state.checkpointsList = msg.checkpointsList;
      renderWorkspaceInspector();
    } else if (msg.type === "hydrate") {
      applyProviderSyncUi(false);
      state.providers = msg.providers || [];
      if (Array.isArray(msg.roles) && msg.roles.length) {
        state.roles = msg.roles;
        syncRoleOptionsFromState();
      }
      if (typeof msg.agentsDir === "string" && msg.agentsDir) {
        state.agentsDir = msg.agentsDir;
        const lbl = document.getElementById("agents-dir-lbl");
        if (lbl) lbl.textContent = msg.agentsDir;
      }
      if (Array.isArray(msg.allowedFolders)) {
        state.allowedFolders = msg.allowedFolders;
        if (typeof renderAllowedFoldersBox === "function") renderAllowedFoldersBox();
      }
      if (typeof msg.localAccessMode === "string" && msg.localAccessMode) {
        state.localAccessMode = msg.localAccessMode;
        if (localAccessSel) localAccessSel.value = msg.localAccessMode;
      }
      if ("currentWorkspace" in msg) state.currentWorkspace = msg.currentWorkspace || null;
      state.keyStatus = msg.keyStatus || [];
      if (Array.isArray(msg.sessions)) state.sessions = msg.sessions;
      if (msg.tokenUsage) {
        state.tokenUsage = msg.tokenUsage;
      }
      if (msg.checkpoints) {
        state.checkpoints = msg.checkpoints;
      }
      if (Array.isArray(msg.checkpointsList)) state.checkpointsList = msg.checkpointsList;
      if (Array.isArray(msg.pendingDiffs)) state.pendingDiffs = msg.pendingDiffs;
      if (Array.isArray(msg.rulesFiles)) state.rulesFiles = msg.rulesFiles;
      if (msg.activeTheme) state.activeTheme = msg.activeTheme;
      if (Array.isArray(msg.favorites)) {
        state.favorites = msg.favorites;
      }
      if (typeof msg.inlineCompletions === "boolean") {
        state.inlineCompletions = msg.inlineCompletions;
        updateTabCompleteBtnUi();
      }
      if (typeof msg.nativeTools === "boolean") {
        state.nativeTools = msg.nativeTools;
        updateNativeToolsBtnUi();
      }
      if (typeof msg.costUsd === "number") state.costUsd = msg.costUsd;
      if (msg.ram) state.ram = msg.ram;
      if (msg.indexStatus) state.indexStatus = msg.indexStatus;
      if (msg.hooksConfig) state.hooksConfig = msg.hooksConfig;
      if (Array.isArray(msg.customCommands)) state.customCommands = msg.customCommands;
      if ("workspaceTrusted" in msg) {
        state.workspaceTrusted = Boolean(msg.workspaceTrusted);
        updateToolWarning();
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
      renderWorkspaceInspector();
    } else if (msg.type === "sessionRestored") {
      if (Array.isArray(msg.sessions)) state.sessions = msg.sessions;
      hydrateSavedSession(msg.session);
      renderHistoryList();
    } else if (msg.type === "foldersUpdated") {
      state.allowedFolders = Array.isArray(msg.folders) ? msg.folders : [];
      if (typeof renderAllowedFoldersBox === "function") renderAllowedFoldersBox();
    } else if (msg.type === "sessionsUpdated") {
      if (Array.isArray(msg.sessions)) state.sessions = msg.sessions;
      if ("currentWorkspace" in msg) state.currentWorkspace = msg.currentWorkspace || null;
      renderHistoryList();
    } else if (msg.type === "favoritesUpdated") {
      state.favorites = Array.isArray(msg.favorites) ? msg.favorites : [];
      refreshModelDropdown();
      if (state.hubStatus) renderHubStatus(state.hubStatus);
    } else if (msg.type === "inlineCompletionsState") {
      state.inlineCompletions = Boolean(msg.enabled);
      updateTabCompleteBtnUi();
    } else if (msg.type === "nativeToolsState") {
      state.nativeTools = Boolean(msg.enabled);
      updateNativeToolsBtnUi();
    } else if (msg.type === "handoffCoderReady") {
      applyModeUi(msg.mode || "agent");
      applyRoleUi(msg.role || "coder");
      setStreaming(true);
      setTransientStatus("Handed off to Coder (Agent mode)...");
    } else if (msg.type === "workspaceTrustChanged") {
      state.workspaceTrusted = Boolean(msg.trusted);
      updateToolWarning();
    } else if (msg.type === "studioAdvancedState") {
      if (msg.composer && Array.isArray(msg.composer.changesets) && msg.composer.changesets.length) {
        state.activeChangeset = msg.composer.changesets[0];
      }
      if (msg.index) state.indexStatus = msg.index;
      if (msg.memories && Array.isArray(msg.memories.memories)) state.memories = msg.memories.memories;
      if (msg.hooks && msg.hooks.hooks) state.hooksConfig = msg.hooks.hooks;
      if (msg.worktrees) {
        if (Array.isArray(msg.worktrees.jobs)) state.worktrees = msg.worktrees.jobs;
        if (msg.worktrees.ram) state.ram = msg.worktrees.ram;
      }
      if (msg.artifacts && Array.isArray(msg.artifacts.artifacts)) state.artifacts = msg.artifacts.artifacts;
      renderAdvancedExploreBoxes(msg.rules);
    } else if (msg.type === "composerState") {
      if (msg.error) showInfoBanner(msg.error);
      if (msg.activeChangeset) state.activeChangeset = msg.activeChangeset;
      renderComposerBox();
    } else if (msg.type === "composerApplyResult") {
      const d = msg.data || {};
      const msgTxt = d.error ? d.error : ("Composer applied: " + (Array.isArray(d.applied) ? d.applied.join(", ") : "done"));
      showInfoBanner(msgTxt);
      if (d.changeset) state.activeChangeset = d.changeset;
      renderComposerBox();
    } else if (msg.type === "indexStatusResult") {
      state.indexStatus = msg.data || null;
      renderIndexBox();
    } else if (msg.type === "indexDocsResult") {
      if (msg.status) state.indexStatus = msg.status;
      renderIndexBox();
      const outEl = document.getElementById("index-docs-result");
      const d = msg.data || {};
      if (outEl) outEl.textContent = d.ok ? ("Indexed " + (d.title || d.url) + " (" + (d.chunks || 0) + " chunks)") : ("Error: " + (d.error || "failed"));
    } else if (msg.type === "memoriesResult") {
      if (msg.data && Array.isArray(msg.data.memories)) state.memories = msg.data.memories;
      renderHooksMemoriesBox();
    } else if (msg.type === "hooksResult") {
      if (msg.data && msg.data.hooks) state.hooksConfig = msg.data.hooks;
      renderHooksMemoriesBox();
      showInfoBanner("Saved .fondpeace/hooks.json & approval policy.");
    } else if (msg.type === "worktreesResult") {
      const d = msg.data || {};
      if (d.error) showInfoBanner(d.error);
      if (Array.isArray(d.jobs)) state.worktrees = d.jobs;
      if (d.ram) state.ram = d.ram;
      if (msg.artifacts && Array.isArray(msg.artifacts.artifacts)) state.artifacts = msg.artifacts.artifacts;
      if (msg.notice) showInfoBanner(msg.notice);
      renderWorktreesBox();
    } else if (msg.type === "artifactContent") {
      const viewer = document.getElementById("artifact-viewer");
      if (viewer) {
        const d = msg.data || {};
        viewer.style.display = "block";
        viewer.textContent = d.ok ? (d.content || "(empty)") : ("Error: " + (d.error || "not found"));
      }
    } else if (msg.type === "browserInspectResult") {
      const box = document.getElementById("br-result");
      const d = msg.data || {};
      if (box) {
        if (d.error) {
          box.textContent = "Error: " + d.error;
        } else {
          const iss = Array.isArray(d.issues) ? d.issues : [];
          box.innerHTML = '<div><strong>' + escHtml(d.url || "Page") + '</strong> · Status: ' + (iss.length ? ('<span class="pill-err">' + iss.length + ' issue(s)</span>') : '<span class="pill-ok">Clean UI</span>') + '</div>'
            + (iss.length ? '<div style="margin-top:3px;">' + iss.map((x) => escHtml(String(x))).join("<br/>") + '</div>' : "")
            + (d.screenshot ? '<div style="margin-top:3px;color:var(--muted);">Screenshot: <code>' + escHtml(d.screenshot) + '</code></div>' : "");
        }
      }
    } else if (msg.type === "evalState") {
      state.evalState = msg.data || null;
      renderEvalBox(msg.ran);
    } else if (msg.type === "exploreSearchResult") {
      renderExploreResults(msg);
    } else if (msg.type === "mcpListResult") {
      if (mcpListOutput) {
        const d = msg.data || {};
        mcpListOutput.textContent = d.error ? ("Error: " + d.error) : (d.output || "(No MCP servers configured yet)");
      }
    } else if (msg.type === "improveState") {
      if (msg.checkpoints) { state.checkpoints = msg.checkpoints; renderUndoButton(); }
      state.improveData = msg.data || null;
      state.improveHistory = Array.isArray(msg.history) ? msg.history : state.improveHistory;
      renderImprovePanel(msg.notice, msg.noticeOk === false);
    } else if (msg.type === "improveHistoryUpdated") {
      if (msg.checkpoints) { state.checkpoints = msg.checkpoints; renderUndoButton(); }
      state.improveHistory = Array.isArray(msg.history) ? msg.history : state.improveHistory;
      renderImprovePanel(msg.notice, msg.noticeOk === false);
    } else if (msg.type === "improveChatReady") {
      applyRoleUi(msg.role || "improver");
      if (msg.mode) applyModeUi(msg.mode);
      switchPanelTab("chat");
      if (promptInput) {
        if (!promptInput.value.trim()) {
          promptInput.value = "Inspect recent .agent_logs failures and propose safe improvements to .fondpeace/rules.md";
        }
        promptInput.focus();
      }
    } else if (msg.type === "hubStatusResult") {
      renderHubStatus(msg.data);
    } else if (msg.type === "hubSearchResult") {
      renderHubResults(msg.data);
    } else if (msg.type === "hubDetailResult") {
      renderHubDetail(msg.repo, msg.data);
    } else if (msg.type === "scoutStatusResult" || msg.type === "scoutScanResult") {
      renderScoutPanel(msg.data);
    } else if (msg.type === "localAccessUpdated") {
      if (msg.mode) {
        state.localAccessMode = String(msg.mode);
        if (localAccessSel) localAccessSel.value = state.localAccessMode;
      }
    } else if (msg.type === "hubFilesResult") {
      renderHubRepoFiles(msg.repo, msg.data);
    } else if (msg.type === "hubActionNotice") {
      showHubNotice(msg.message, msg.ok === false);
    } else if (msg.type === "hubModelSelected") {
      state.provider = msg.provider || state.provider;
      providerSel.value = state.provider;
      state.model = msg.model || "auto";
      state.pendingSmallDefaultCheck = true;
      refreshModelDropdown();
      if (state.model && state.model !== "auto" && !Array.from(modelSel.options).some((o) => o.value === state.model)) {
        customModelInput.value = state.model;
      } else {
        customModelInput.value = "";
      }
      maybeDefaultSmallLocalToAsk();
      updateToolWarning();
      switchPanelTab("chat");
    } else if (msg.type === "hubDownloadStartResult") {
      const d = msg.data || {};
      if (d.needs_confirm && msg.payload) {
        showHubNotice(d.error + " Click Force Pull below if intentional.", true);
        if (hubDownloadsBox && hubDownloadsList) {
          hubDownloadsBox.style.display = "flex";
          const forceDiv = document.createElement("div");
          forceDiv.className = "hub-item";
          forceDiv.innerHTML = '<div style="color:#fde68a;">' + escHtml(d.error) + "</div>";
          const fBtn = document.createElement("button");
          fBtn.className = "danger";
          fBtn.textContent = "Force Download Anyway";
          fBtn.addEventListener("click", () => {
            forceDiv.remove();
            vscode.postMessage({ type: "hubDownload", payload: Object.assign({}, msg.payload, { confirm_large: true }) });
          });
          forceDiv.appendChild(fBtn);
          hubDownloadsList.prepend(forceDiv);
        }
      } else if (!d.ok) {
        showHubNotice(d.error || "Download failed to start.", true);
      } else if (d.job) {
        showHubNotice("Started download: " + d.job.label, false);
        state.hubDownloads[d.job.id] = Object.assign({ retryPayload: msg.payload }, d.job);
        renderHubDownloads();
      }
    } else if (msg.type === "approvalCard" || msg.type === "approvalCardUpdate") {
      renderOrUpdateApprovalCard(msg.card);
    } else if (msg.type === "sse") {
      const ev = msg.event || {};
      const data = ev.data || {};
      if (ev.type === "thinking") {
        if (state.mode === "ask" && state.activeBubbleId && !state.activeRawText) {
          const wrap = document.getElementById(state.activeBubbleId);
          const bEl = wrap && (wrap.querySelector(".msg-md-content") || wrap.querySelector(".msg-body"));
          if (bEl) bEl.textContent = "Streaming via " + (data.provider || state.provider) + "...";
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
      } else if (ev.type === "steps_update") {
        state.latestSteps = Array.isArray(data.steps) ? data.steps : [];
        renderTaskSteps(state.latestSteps);
        renderWorkspaceInspector();
      } else if (ev.type === "subagent_card") {
        renderOrUpdateSubagentCard(data);
      } else if (ev.type === "question_needed") {
        renderQuestionCard(data);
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
        if (typeof data.cost_usd === "number" && data.cost_usd > 0) {
          metaParts.push("$" + Number(data.cost_usd).toFixed(4));
        }
        if (typeof data.session_cost_usd === "number") {
          state.costUsd = Number(data.session_cost_usd);
          renderTokenChip();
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
      } else if (ev.type === "hub_download") {
        if (data && data.id) {
          const prev = state.hubDownloads[data.id] || {};
          state.hubDownloads[data.id] = Object.assign({}, prev, data);
          renderHubDownloads();
          if (data.status === "done") {
            vscode.postMessage({ type: "hubStatus" });
            vscode.postMessage({ type: "syncProviders", provider: data.backend });
          }
        }
      } else if (ev.type === "providers_updated" && Array.isArray(data.providers)) {
        state.providers = data.providers;
        refreshModelDropdown();
      } else if (ev.type === "scout_update") {
        renderScoutPanel({ ok: true, discoveries: data.discoveries || [], config: data.config || {} });
      }
    } else if (msg.type === "resetChatUi") {
      clearChatUi();
      state.tokenUsage = { prompt: 0, output: 0, cached: 0, thoughts: 0, total: 0 };
      state.costUsd = 0;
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

  function switchPanelTab(tabName) {
    state.activeTab = (tabName === "scout" || tabName === "models" || tabName === "explore" || tabName === "improve") ? tabName : "chat";
    if (navTabChat) navTabChat.classList.toggle("active", state.activeTab === "chat");
    if (navTabScout) navTabScout.classList.toggle("active", state.activeTab === "scout");
    if (navTabModels) navTabModels.classList.toggle("active", state.activeTab === "models");
    if (navTabExplore) navTabExplore.classList.toggle("active", state.activeTab === "explore");
    if (navTabImprove) navTabImprove.classList.toggle("active", state.activeTab === "improve");
    if (tabChat) tabChat.classList.toggle("active", state.activeTab === "chat");
    if (tabScout) tabScout.classList.toggle("active", state.activeTab === "scout");
    if (tabModels) tabModels.classList.toggle("active", state.activeTab === "models");
    if (tabExplore) tabExplore.classList.toggle("active", state.activeTab === "explore");
    if (tabImprove) tabImprove.classList.toggle("active", state.activeTab === "improve");
    if (chatControls) chatControls.style.display = state.activeTab === "chat" ? "flex" : "none";
    if (state.activeTab === "scout" && !state.scoutLoaded) {
      state.scoutLoaded = true;
      vscode.postMessage({ type: "scoutStatus" });
    } else if (state.activeTab === "models" && !state.hubLoaded) {
      state.hubLoaded = true;
      vscode.postMessage({ type: "hubStatus" });
      runHubSearch();
    } else if (state.activeTab === "explore") {
      if (!state.exploreLoaded) {
        state.exploreLoaded = true;
        vscode.postMessage({ type: "mcpList" });
        runExploreSearch();
      }
      vscode.postMessage({ type: "studioAdvancedLoad" });
    } else if (state.activeTab === "improve") {
      if (!state.improveLoaded) {
        state.improveLoaded = true;
        vscode.postMessage({ type: "improveLoad" });
      }
      vscode.postMessage({ type: "evalLoad" });
    }
  }

  function renderImprovePanel(noticeText, isErr) {
    if (improveNoticeEl) {
      if (noticeText) {
        improveNoticeEl.style.display = "block";
        improveNoticeEl.style.borderColor = isErr ? "rgba(248, 113, 113, 0.55)" : "rgba(52, 211, 153, 0.45)";
        improveNoticeEl.textContent = String(noticeText);
      } else {
        improveNoticeEl.style.display = "none";
      }
    }
    const d = state.improveData || {};
    const m = d.metrics || {};
    const elS = document.getElementById("imp-m-success");
    const elT = document.getElementById("imp-m-tasks");
    const elR = document.getElementById("imp-m-retry");
    const elL = document.getElementById("imp-m-loops");
    if (elS) elS.textContent = (typeof m.success_rate === "number" ? m.success_rate + "%" : "--");
    if (elT) elT.textContent = (m.tasks ? (m.done + " / " + m.tasks) : "0");
    if (elR) elR.textContent = (typeof m.retry_rate === "number" ? (m.retry_rate + "% (" + (m.errors || 0) + ")") : "--");
    if (elL) elL.textContent = String(m.loop_hits || 0);

    if (improveDeltaBanner) {
      const cmp = m.comparison || {};
      if (d.error) {
        improveDeltaBanner.textContent = "Metrics error: " + d.error;
      } else if (cmp.mode === "applied_pivot" && cmp.success_delta !== null) {
        const sSign = cmp.success_delta >= 0 ? "+" : "";
        const rSign = cmp.retry_delta >= 0 ? "+" : "";
        improveDeltaBanner.textContent =
          "What Improved (Before vs After): Success " + sSign + cmp.success_delta + "% • Retry " + rSign + cmp.retry_delta + "% • Loop hits delta: " + (cmp.loop_delta >= 0 ? "+" : "") + cmp.loop_delta;
      } else if (cmp.mode === "trend" && cmp.success_delta !== null) {
        const sSign = cmp.success_delta >= 0 ? "+" : "";
        improveDeltaBanner.textContent =
          "Recent Trend (Early vs Late): Success " + cmp.before.success_rate + "% -> " + cmp.after.success_rate + "% (" + sSign + cmp.success_delta + "%)";
      } else {
        improveDeltaBanner.textContent = m.tasks
          ? ("Baseline captured (" + m.tasks + " task(s), " + m.success_rate + "% success). Apply a suggestion to track post-improvement delta.")
          : "No tasks logged in .agent_logs yet — run tasks to build improvement metrics.";
      }
    }

    if (improvePatternsBox) {
      const parts = [];
      if (Array.isArray(m.top_failures) && m.top_failures.length) {
        parts.push("Top error actions: " + m.top_failures.map((x) => x.action + " (" + x.count + "x)").join(", "));
      }
      if (Array.isArray(m.per_model) && m.per_model.length) {
        parts.push("Models: " + m.per_model.map((pm) => pm.provider + "/" + pm.model + " " + pm.success_rate + "%").join(" | "));
      }
      improvePatternsBox.textContent = parts.join(" • ");
    }

    if (improveSuggestionsList) {
      const sugs = Array.isArray(d.suggestions) ? d.suggestions : [];
      improveSuggestionsList.innerHTML = "";
      if (!sugs.length) {
        improveSuggestionsList.innerHTML = '<div style="color:var(--muted);">All generated .fondpeace/* suggestions already match your workspace files.</div>';
      } else {
        for (const s of sugs) {
          const card = document.createElement("div");
          card.className = "hub-item";
          card.innerHTML =
            '<div class="row" style="justify-content:space-between;">' +
            "<strong>" + escHtml(s.title) + "</strong>" +
            '<span class="pill-info">' + escHtml(s.category) + "</span>" +
            "</div>" +
            '<div style="font-size:10px;color:var(--muted);">Target: <code>' + escHtml(s.targetPath) + "</code></div>" +
            '<div style="font-size:11px;">' + escHtml(s.reason) + "</div>";
          const acts = document.createElement("div");
          acts.className = "hub-actions";
          const appBtn = document.createElement("button");
          appBtn.className = "primary";
          appBtn.textContent = "Approve Diff";
          appBtn.addEventListener("click", () => {
            vscode.postMessage({ type: "improveApproveSuggestion", suggestion: s });
          });
          acts.appendChild(appBtn);
          card.appendChild(acts);
          improveSuggestionsList.appendChild(card);
        }
      }
    }

    if (improveHistoryList) {
      const hist = Array.isArray(state.improveHistory) ? state.improveHistory.slice().reverse() : [];
      improveHistoryList.innerHTML = "";
      if (!hist.length) {
        improveHistoryList.innerHTML = '<div style="color:var(--muted);">No suggestions applied/rejected yet.</div>';
      } else {
        for (const h of hist.slice(0, 12)) {
          const item = document.createElement("div");
          item.className = "hub-item";
          const stCls = h.status === "applied" ? "pill-ok" : (h.status === "undone" ? "pill-warn" : "pill-err");
          item.innerHTML =
            '<div class="row" style="justify-content:space-between;">' +
            "<strong>" + escHtml(h.title || h.targetPath || "Suggestion") + "</strong>" +
            '<span class="' + stCls + '">' + escHtml(String(h.status || "").toUpperCase()) + "</span>" +
            "</div>" +
            '<div style="font-size:10px;color:var(--muted);"><code>' + escHtml(h.targetPath || "") + "</code></div>";
          improveHistoryList.appendChild(item);
        }
      }
    }
  }

  function runExploreSearch() {
    const q = exploreSearchInput ? exploreSearchInput.value.trim() : "";
    if (exploreResultsList) exploreResultsList.innerHTML = '<div style="color:var(--muted);">Searching...</div>';
    vscode.postMessage({ type: "exploreSearch", kind: state.exploreMode || "symbols", query: q });
  }

  function renderExploreResults(msg) {
    if (!exploreResultsList) return;
    const d = msg.data || {};
    if (d.error) {
      exploreResultsList.innerHTML = '<div style="color:#fecaca;">' + escHtml(d.error) + "</div>";
      return;
    }
    const rows = (msg.kind === "text" || msg.kind === "codebase") ? (d.matches || []) : (d.symbols || []);
    exploreResultsList.innerHTML = "";
    if (!rows.length) {
      exploreResultsList.innerHTML = '<div style="color:var(--muted);">No results found.</div>';
      return;
    }
    for (const r of rows.slice(0, 40)) {
      const card = document.createElement("div");
      card.className = "hub-item";
      const filePath = r.path || "";
      const ln = r.line || 1;
      const headLbl = msg.kind === "codebase"
        ? (filePath + ":" + ln + " (score " + (r.score || 0) + ")")
        : (msg.kind === "text" ? (filePath + ":" + ln) : ((r.name || "") + " (" + (r.kind || "sym") + ")"));
      const subLbl = msg.kind === "codebase"
        ? (((r.symbols && r.symbols.length) ? ("[" + r.symbols.join(", ") + "] ") : "") + String(r.snippet || "").replace(/\\s+/g, " "))
        : (msg.kind === "text" ? (r.text || "") : (filePath + ":" + ln));
      card.innerHTML =
        '<div class="row" style="justify-content:space-between;"><strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escHtml(headLbl) + "</strong></div>" +
        '<div style="color:var(--muted);font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escHtml(subLbl) + "</div>";
      const acts = document.createElement("div");
      acts.className = "hub-actions";
      const openBtn = document.createElement("button");
      openBtn.textContent = "Open";
      openBtn.addEventListener("click", () => vscode.postMessage({ type: "openFileLocation", path: filePath, line: ln }));
      const attBtn = document.createElement("button");
      attBtn.className = "primary";
      attBtn.textContent = "@ Chat";
      attBtn.addEventListener("click", () => {
        if (promptInput) {
          const cur = promptInput.value;
          promptInput.value = (cur && !cur.endsWith(" ") ? cur + " " : cur) + "@" + filePath + " ";
          promptInput.focus();
        }
        switchPanelTab("chat");
      });
      acts.appendChild(openBtn);
      acts.appendChild(attBtn);
      card.appendChild(acts);
      exploreResultsList.appendChild(card);
    }
  }

  function showHubNotice(text, isErr) {
    if (!hubNoticeEl) return;
    if (!text) {
      hubNoticeEl.style.display = "none";
      return;
    }
    hubNoticeEl.style.display = "block";
    hubNoticeEl.style.borderColor = isErr ? "rgba(248, 113, 113, 0.55)" : "rgba(96, 165, 250, 0.4)";
    hubNoticeEl.style.color = isErr ? "#fecaca" : "#dbeafe";
    hubNoticeEl.textContent = String(text);
  }

  function switchHubSubtab(sub) {
    state.hubSubtab = sub === "discover" ? "discover" : "local";
    if (hubSubtabLocal) hubSubtabLocal.classList.toggle("active", state.hubSubtab === "local");
    if (hubSubtabDiscover) hubSubtabDiscover.classList.toggle("active", state.hubSubtab === "discover");
    if (hubPaneLocal) hubPaneLocal.style.display = state.hubSubtab === "local" ? "flex" : "none";
    if (hubPaneDiscover) hubPaneDiscover.style.display = state.hubSubtab === "discover" ? "flex" : "none";
  }

  function showHubDiscoverDetail(repoId) {
    state.hubDetailRepo = repoId;
    switchHubSubtab("discover");
    if (hubSearchView) hubSearchView.style.display = "none";
    if (hubDetailView) hubDetailView.style.display = "flex";
    if (hubDetailBody) {
      hubDetailBody.innerHTML = '<div style="color:var(--muted);padding:6px;">Fetching README, architecture &amp; GGUF quantizations for <strong>' + escHtml(repoId) + '</strong>...</div>';
    }
    vscode.postMessage({ type: "hubDetail", repo: repoId });
  }

  function showHubDiscoverSearch() {
    state.hubDetailRepo = "";
    if (hubDetailView) hubDetailView.style.display = "none";
    if (hubSearchView) hubSearchView.style.display = "flex";
  }

  function runHubSearch() {
    if (!hubSearchInput) return;
    showHubDiscoverSearch();
    const query = hubSearchInput.value.trim() || "qwen2.5";
    const fitOnly = hubFitFilter ? Boolean(hubFitFilter.checked) : true;
    const cap = state.hubCap || "";
    const sort = hubSortSel ? hubSortSel.value : "downloads";
    if (hubResultsList) hubResultsList.innerHTML = '<div style="color:var(--muted);">Searching Hugging Face GGUF...</div>';
    vscode.postMessage({ type: "hubSearch", query, fitOnly, cap, sort });
  }

  function renderHubDownloads() {
    if (!hubDownloadsBox || !hubDownloadsList) return;
    const jobs = Object.values(state.hubDownloads || {});
    if (!jobs.length) {
      hubDownloadsBox.style.display = "none";
      return;
    }
    hubDownloadsBox.style.display = "flex";
    hubDownloadsList.innerHTML = "";
    for (const j of jobs.slice(-4).reverse()) {
      const card = document.createElement("div");
      card.className = "hub-item";
      const mbDone = j.completed ? (j.completed / (1024 * 1024)).toFixed(1) + " MB" : "0 MB";
      const mbTot = j.total ? (j.total / (1024 * 1024)).toFixed(1) + " MB" : "?";
      const pct = Math.max(0, Math.min(100, Number(j.percent || 0)));
      card.innerHTML =
        '<div class="row" style="justify-content:space-between;">' +
        '<strong>' + escHtml(j.label || j.id) + "</strong>" +
        '<span class="pill-info">' + escHtml(j.backend + " • " + j.status) + "</span>" +
        "</div>" +
        '<div class="prog-track"><div class="prog-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="row" style="justify-content:space-between;color:var(--muted);font-size:10px;">' +
        '<span>' + escHtml((j.error || j.detail || "") + " (" + mbDone + " / " + mbTot + ")") + "</span>" +
        "<span>" + pct + "%</span>" +
        "</div>";
      if (j.status === "downloading" || j.status === "starting" || j.status === "verifying") {
        const cBtn = document.createElement("button");
        cBtn.textContent = "Cancel";
        cBtn.className = "danger";
        cBtn.style.alignSelf = "flex-end";
        cBtn.style.fontSize = "10px";
        cBtn.addEventListener("click", () => vscode.postMessage({ type: "hubCancelDownload", id: j.id }));
        card.appendChild(cBtn);
      } else if ((j.status === "cancelled" || j.status === "error") && j.retryPayload) {
        const rBtn = document.createElement("button");
        rBtn.textContent = "Resume / Retry";
        rBtn.className = "primary";
        rBtn.style.alignSelf = "flex-end";
        rBtn.style.fontSize = "10px";
        rBtn.addEventListener("click", () => vscode.postMessage({ type: "hubDownload", payload: j.retryPayload }));
        card.appendChild(rBtn);
      } else if (j.status === "done") {
        const doneRow = document.createElement("div");
        doneRow.className = "row";
        doneRow.style.justifyContent = "flex-end";
        doneRow.style.gap = "5px";
        const useModelId = j.local_id || j.model || j.label;
        const useNow = document.createElement("button");
        useNow.className = "primary";
        useNow.textContent = "Use Locally in Chat";
        useNow.style.fontSize = "10.5px";
        useNow.addEventListener("click", () => {
          vscode.postMessage({ type: "hubUseModel", backend: j.backend, id: useModelId });
        });
        const loadNow = document.createElement("button");
        loadNow.textContent = "Load";
        loadNow.style.fontSize = "10.5px";
        loadNow.addEventListener("click", () => {
          vscode.postMessage({ type: "hubLoadModel", backend: j.backend, id: useModelId, load: true });
        });
        doneRow.appendChild(loadNow);
        doneRow.appendChild(useNow);
        card.appendChild(doneRow);
      }
      hubDownloadsList.appendChild(card);
    }
  }

  function renderHubStatus(data) {
    state.hubStatus = data;
    if (!data || !data.ok) {
      if (hubHwText) hubHwText.textContent = (data && data.error) ? ("Error: " + data.error) : "Sidecar unavailable";
      return;
    }
    const hw = data.hardware || {};
    if (hubHwText) {
      hubHwText.textContent =
        "RAM: " + (hw.total_ram_gb || "?") + " GB (free " + (hw.free_ram_gb || "?") + " GB) • Safe budget: ~" +
        (hw.budget_gb || "?") + " GB • Disk free: " + (hw.disk_free_gb || "?") + " GB • " + (hw.gpu_name || "CPU");
    }
    if (hubBackendsRow) {
      hubBackendsRow.innerHTML = "";
      const bks = data.backends || {};
      for (const key of ["ollama", "lmstudio"]) {
        const info = bks[key] || {};
        const pill = document.createElement("span");
        pill.className = info.running ? "pill-ok" : (info.installed ? "pill-warn" : "pill-err");
        pill.textContent = (key === "ollama" ? "Ollama :11434 " : "LM Studio :1234 ") +
          (info.running ? "● Running" : (info.installed ? "○ Stopped" : "Not installed"));
        pill.title = info.running ? "Server online" : ("Start: " + (info.start_hint || "") + " | Install: " + (info.install_url || ""));
        hubBackendsRow.appendChild(pill);
        if (!info.installed && info.install_url) {
          const linkBtn = document.createElement("button");
          linkBtn.textContent = "Get " + (key === "ollama" ? "Ollama" : "LM Studio");
          linkBtn.style.fontSize = "9.5px";
          linkBtn.style.padding = "1px 5px";
          linkBtn.addEventListener("click", () => vscode.postMessage({ type: "openExternalUrl", url: info.install_url }));
          hubBackendsRow.appendChild(linkBtn);
        }
      }
    }

    if (Array.isArray(data.downloads)) {
      for (const dj of data.downloads) {
        const prev = state.hubDownloads[dj.id] || {};
        state.hubDownloads[dj.id] = Object.assign({}, prev, dj);
      }
      renderHubDownloads();
    }

    if (hubInstalledList) {
      hubInstalledList.innerHTML = "";
      const installed = Array.isArray(data.installed) ? data.installed : [];
      if (!installed.length) {
        hubInstalledList.innerHTML = '<div style="color:var(--muted);">No local models found. Start Ollama/LM Studio or search Hugging Face below.</div>';
      }
      for (const m of installed) {
        const row = document.createElement("div");
        row.className = "hub-item";
        const szTxt = m.size_gb ? (m.size_gb >= 1 ? (m.size_gb + " GB") : (Math.round((m.size_bytes || 0) / (1024 * 1024)) + " MB")) : "?";
        const badges = [];
        badges.push('<span class="pill-info">' + escHtml(m.backend) + "</span>");
        if (m.loaded) badges.push('<span class="pill-ok">Loaded</span>');
        if (m.tool_capable) badges.push('<span class="pill-ok">tools</span>');
        if (m.small_local_warn) badges.push('<span class="pill-warn">&lt;=4B Ask</span>');
        if (m.fit && m.fit.status === "too_large") badges.push('<span class="pill-err">' + escHtml(m.fit.label) + "</span>");

        row.innerHTML =
          '<div class="row" style="justify-content:space-between;">' +
          '<strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escHtml(m.id) + "</strong>" +
          '<span style="color:var(--muted);flex-shrink:0;">' + escHtml(szTxt) + "</span>" +
          "</div>" +
          '<div class="hub-badges">' + badges.join("") + "</div>";

        const acts = document.createElement("div");
        acts.className = "hub-actions";
        const useBtn = document.createElement("button");
        useBtn.className = "primary";
        useBtn.textContent = "Use this model";
        useBtn.addEventListener("click", () => {
          vscode.postMessage({ type: "hubUseModel", backend: m.backend, id: m.id });
        });
        acts.appendChild(useBtn);

        const loadBtn = document.createElement("button");
        loadBtn.textContent = m.loaded ? "Unload" : "Load";
        loadBtn.addEventListener("click", () => {
          showHubNotice((m.loaded ? "Unloading " : "Loading ") + m.id + "...", false);
          vscode.postMessage({ type: "hubLoadModel", backend: m.backend, id: m.id, load: !m.loaded });
        });
        acts.appendChild(loadBtn);

        const delBtn = document.createElement("button");
        delBtn.className = "danger";
        delBtn.textContent = "Delete";
        delBtn.addEventListener("click", () => {
          vscode.postMessage({ type: "hubDeleteModel", backend: m.backend, id: m.id, sizeLabel: szTxt });
        });
        acts.appendChild(delBtn);

        row.appendChild(acts);
        hubInstalledList.appendChild(row);
      }
    }
  }

  function renderHubResults(data) {
    if (!hubResultsList) return;
    if (!data || !data.ok) {
      hubResultsList.innerHTML = '<div style="color:#fecaca;">' + escHtml((data && data.error) || "Search failed") + "</div>";
      return;
    }
    const items = Array.isArray(data.items) ? data.items : [];
    state.hubResults = items;
    hubResultsList.innerHTML = "";
    if (!items.length) {
      hubResultsList.innerHTML = '<div style="color:var(--muted);">No matching GGUF models found (try unchecking Fit filter or broadening search).</div>';
      return;
    }
    for (const m of items) {
      const card = document.createElement("div");
      card.className = "hub-item hub-card-click";
      const fitCls = m.fit && m.fit.status === "fits" ? "pill-ok" : (m.fit && m.fit.status === "tight" ? "pill-warn" : "pill-err");
      const capHtml = (m.capabilities || []).map((c) => '<span class="' + (c === "tools" ? "pill-ok" : "pill-info") + '">' + escHtml(c) + "</span>").join("");
      const mmBadge = m.has_mmproj ? '<span class="pill-info">+mmproj</span>' : "";
      const smallBadge = m.small_local_warn ? '<span class="pill-warn">&lt;=4B Ask</span>' : "";
      const dlFmt = m.downloads >= 1000 ? (m.downloads / 1000).toFixed(1).replace(/\\.0$/, "") + "k" : String(m.downloads || 0);

      card.innerHTML =
        '<div class="row" style="justify-content:space-between;gap:6px;">' +
        '<strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + escHtml(m.id) + '">' + escHtml(m.name) + "</strong>" +
        '<span class="pill-info" style="flex-shrink:0;">' + escHtml(m.params_label + " • " + (m.quant_count || 1) + " quants") + "</span>" +
        "</div>" +
        '<div style="color:var(--muted);font-size:10.5px;">by ' + escHtml(m.author) + " • ↓ " + escHtml(dlFmt) + " • ★ " + escHtml(String(m.likes || 0)) + (m.last_modified ? " • " + escHtml(m.last_modified) : "") + "</div>" +
        '<div class="hub-badges">' +
        '<span class="' + fitCls + '">' + escHtml((m.fit && m.fit.label) || "?") + "</span>" +
        capHtml + mmBadge + smallBadge +
        "</div>" +
        '<div class="row" style="justify-content:space-between;font-size:10.5px;color:var(--accent);margin-top:2px;">' +
        '<span>Click for README, specs &amp; quantizations →</span>' +
        '</div>';

      card.addEventListener("click", () => {
        showHubDiscoverDetail(m.id);
      });
      hubResultsList.appendChild(card);
    }
  }

  function renderHubDetail(repo, data) {
    if (!hubDetailBody || state.hubDetailRepo !== repo) return;
    if (!data || !data.ok) {
      hubDetailBody.innerHTML = '<div style="color:#fecaca;">' + escHtml((data && data.error) || "Could not load model details.") + "</div>";
      return;
    }
    state.hubDetailData = data;
    const dlFmt = data.downloads >= 1000 ? (data.downloads / 1000).toFixed(1).replace(/\\.0$/, "") + "k" : String(data.downloads || 0);
    const ctxFmt = data.context_length ? (Math.round(data.context_length / 1024) + "K ctx") : "";
    const mmFiles = Array.isArray(data.mmproj_files) ? data.mmproj_files : [];
    const defaultMmproj = mmFiles.length ? mmFiles[0].filename : "";
    const capsHtml = (data.capabilities || []).map((c) => '<span class="' + (c === "tools" ? "pill-ok" : "pill-info") + '">' + escHtml(c) + "</span>").join("");

    let html =
      '<div style="font-size:13.5px;font-weight:700;word-break:break-word;">' + escHtml(data.id) + "</div>" +
      '<div style="font-size:11px;color:var(--muted);">by ' + escHtml(data.author || "") + " • ↓ " + escHtml(dlFmt) + " • ★ " + escHtml(String(data.likes || 0)) + (data.license ? " • License: " + escHtml(data.license) : "") + "</div>" +
      '<div class="hub-badges">' +
      (data.params_label && data.params_label !== "?" ? '<span class="pill-info">' + escHtml(data.params_label) + "</span>" : "") +
      (data.architecture ? '<span class="pill-info">' + escHtml(data.architecture) + "</span>" : "") +
      (ctxFmt ? '<span class="pill-info">' + escHtml(ctxFmt) + "</span>" : "") +
      capsHtml +
      "</div>" +
      (data.base_model ? '<div style="font-size:10.5px;color:var(--muted);">Base: <code>' + escHtml(data.base_model) + "</code></div>" : "");

    if (mmFiles.length) {
      html += '<label class="row" style="font-size:11px;cursor:pointer;gap:5px;padding-top:2px;"><input id="hub-bundle-mmproj" type="checkbox" checked /><span>Auto-bundle companion vision projector (<code>' + escHtml(mmFiles[0].basename) + "</code>)</span></label>";
    }

    html += '<div class="drawer-title" style="margin-top:4px;">Available GGUF Quantizations</div>';
    html += '<div id="hub-detail-files" style="display:flex;flex-direction:column;gap:5px;"></div>';

    if (data.readme) {
      html += '<div class="drawer-title" style="margin-top:6px;">Model Card / README</div>';
      html += '<div class="hub-detail-readme">' + renderRichMarkdown(data.readme) + "</div>";
    } else {
      html += '<div style="font-size:11px;color:var(--muted);margin-top:4px;">No README.md published in this GGUF repository.</div>';
    }
    hubDetailBody.innerHTML = html;

    const filesHost = document.getElementById("hub-detail-files");
    const filesRaw = Array.isArray(data.files) ? data.files.slice() : [];
    filesRaw.sort((a, b) => Number(Boolean(b.downloaded)) - Number(Boolean(a.downloaded)) || Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)));
    if (!filesRaw.length) {
      if (filesHost) filesHost.innerHTML = '<div style="color:var(--muted);">No .gguf weight files found in repo.</div>';
      return;
    }
    let showAllQuants = false;
    function drawDetailFiles() {
      if (!filesHost) return;
      filesHost.innerHTML = "";
      const visible = showAllQuants ? filesRaw.slice(0, 16) : filesRaw.slice(0, 3);
      for (const f of visible) {
        const row = document.createElement("div");
        row.className = "hub-item";
        const sz = f.size_gb ? (f.size_gb >= 1 ? (f.size_gb + " GB") : (Math.round(f.size_bytes / (1024 * 1024)) + " MB")) : "?";
        const fitCls = f.fit && f.fit.status === "fits" ? "pill-ok" : (f.fit && f.fit.status === "tight" ? "pill-warn" : "pill-err");
        row.innerHTML =
          '<div class="row" style="justify-content:space-between;gap:6px;">' +
          '<span><strong>' + escHtml(f.quant) + '</strong> ' + (f.recommended ? '<span class="pill-ok">Recommended</span>' : "") + (f.downloaded ? ' <span class="pill-ok">Downloaded ✓</span>' : "") + "</span>" +
          '<span style="color:var(--muted);font-size:11px;">' + escHtml(sz) + "</span>" +
          "</div>" +
          '<div class="row" style="justify-content:space-between;gap:6px;">' +
          '<span style="font-size:10px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;">' + escHtml(f.basename) + "</span>" +
          '<span class="' + fitCls + '">' + escHtml((f.fit && f.fit.label) || "") + "</span>" +
          "</div>";

        const acts = document.createElement("div");
        acts.className = "hub-actions";
        if (f.downloaded) {
          const useLocalB = document.createElement("button");
          useLocalB.className = "primary";
          useLocalB.textContent = "Use in LM Studio";
          useLocalB.addEventListener("click", () => {
            switchHubSubtab("local");
            vscode.postMessage({ type: "hubUseModel", backend: "lmstudio", id: f.basename });
          });
          acts.appendChild(useLocalB);
        } else {
          const lmB = document.createElement("button");
          lmB.className = "primary";
          lmB.textContent = "Download to LM Studio";
          lmB.addEventListener("click", () => {
            const chk = document.getElementById("hub-bundle-mmproj");
            const bundleMm = (chk && chk.checked) ? defaultMmproj : "";
            vscode.postMessage({
              type: "hubDownload",
              payload: { backend: "lmstudio", repo, filename: f.filename, sha256: f.sha256, expected_bytes: f.size_bytes, mmproj_filename: bundleMm },
            });
          });
          acts.appendChild(lmB);
        }
        const olTarget = f.ollama_hf_ref || f.ollama_tag;
        if (olTarget) {
          const olB = document.createElement("button");
          olB.textContent = "Pull (Ollama)";
          olB.title = "ollama pull " + olTarget;
          olB.addEventListener("click", () => {
            vscode.postMessage({ type: "hubDownload", payload: { backend: "ollama", model: olTarget, expected_bytes: f.size_bytes } });
          });
          acts.appendChild(olB);
        }
        row.appendChild(acts);
        filesHost.appendChild(row);
      }
      if (filesRaw.length > 3) {
        const moreB = document.createElement("button");
        moreB.type = "button";
        moreB.style.fontSize = "11px";
        moreB.style.padding = "3px 8px";
        moreB.textContent = showAllQuants ? "Show fewer quantizations ▲" : ("Show all " + filesRaw.length + " quantizations ▼");
        moreB.addEventListener("click", () => {
          showAllQuants = !showAllQuants;
          drawDetailFiles();
        });
        filesHost.appendChild(moreB);
      }
    }
    drawDetailFiles();
  }

  function renderScoutPanel(data) {
    if (!data) return;
    if (scoutWatchChk && data.config && typeof data.config.watch_enabled === "boolean") {
      scoutWatchChk.checked = data.config.watch_enabled;
    }
    if (scoutSeenBadge && typeof data.seen_count === "number") {
      scoutSeenBadge.textContent = data.seen_count + " seen";
    }
    if (scoutStatusLine) {
      if (typeof data.new_count === "number") {
        scoutStatusLine.textContent = "Scan finished: " + data.new_count + " new, " + (data.skipped_count || 0) + " duplicates skipped.";
      } else if (Array.isArray(data.errors) && data.errors.length) {
        scoutStatusLine.textContent = "Scout error: " + data.errors[0];
      }
    }
    if (!scoutDiscoveriesList) return;
    const list = Array.isArray(data.discoveries) ? data.discoveries.filter((d) => d.status !== "dismissed") : [];
    if (!list.length) {
      scoutDiscoveriesList.innerHTML = '<div style="color:var(--muted);padding:4px;font-size:11px;">No discoveries yet. Enter a GitHub query or owner/repo and click Scan Now.</div>';
      return;
    }
    scoutDiscoveriesList.innerHTML = "";
    for (const d of list) {
      const card = document.createElement("div");
      card.className = "hub-item";
      const kFiles = (d.key_files || []).map((k) => '<span class="pill-info">' + escHtml(k) + "</span>").join("");
      const envS = (d.env_vars && d.env_vars.length) ? ('<div style="font-size:10px;color:var(--muted);">Env keys: <code>' + escHtml(d.env_vars.slice(0, 6).join(", ")) + "</code></div>") : "";
      const usesHtml = (d.where_to_use || []).map((u) => '<li style="margin:2px 0;">' + escHtml(u) + "</li>").join("");
      card.innerHTML =
        '<div class="hub-head"><strong style="font-size:12px;">' + escHtml(d.repo) + '</strong><span class="pill-ok">★ ' + escHtml(String(d.stars || 0)) + "</span></div>" +
        '<div style="font-size:11px;color:var(--muted);">' + escHtml((d.description || "").slice(0, 160)) + "</div>" +
        '<div class="hub-badges">' + kFiles + "</div>" +
        envS +
        (usesHtml ? ('<ul style="margin:3px 0 3px 16px;padding:0;font-size:10.5px;">' + usesHtml + "</ul>") : "");
      const acts = document.createElement("div");
      acts.className = "hub-actions";
      const useBtn = document.createElement("button");
      useBtn.className = "primary";
      useBtn.textContent = "Analyze Fit in Chat";
      useBtn.addEventListener("click", () => {
        switchPanelTab("chat");
        applyRoleUi("github_scout");
        if (promptInput) {
          promptInput.value = "Evaluate how we can use " + d.repo + " (" + (d.url || "") + ") in this workspace. Key files found: " + (d.key_files || []).join(", ");
          promptInput.focus();
        }
      });
      const openBtn = document.createElement("button");
      openBtn.textContent = "GitHub ↗";
      openBtn.addEventListener("click", () => {
        if (d.url) vscode.postMessage({ type: "openExternalUrl", url: d.url });
      });
      const disBtn = document.createElement("button");
      disBtn.textContent = "Dismiss";
      disBtn.addEventListener("click", () => vscode.postMessage({ type: "scoutDismiss", id: d.id, status: "dismissed" }));
      acts.appendChild(useBtn);
      acts.appendChild(openBtn);
      acts.appendChild(disBtn);
      card.appendChild(acts);
      scoutDiscoveriesList.appendChild(card);
    }
  }

  function renderAllowedFoldersBox() {
    const list = document.getElementById("ext-folders-list");
    if (!list) return;
    list.innerHTML = "";
    const folders = Array.isArray(state.allowedFolders) ? state.allowedFolders : [];
    if (!folders.length) {
      list.innerHTML = '<div style="font-size:10.5px;color:var(--muted);">No extra external folders granted yet.</div>';
      return;
    }
    for (const fp of folders) {
      const row = document.createElement("div");
      row.className = "row";
      row.style.cssText = "justify-content:space-between;font-size:10.5px;border:1px solid var(--border);border-radius:4px;padding:3px 6px;";
      row.innerHTML = '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + escHtml(fp) + '">📁 ' + escHtml(fp) + "</span>";
      const rm = document.createElement("button");
      rm.textContent = "×";
      rm.style.cssText = "padding:0 5px;font-size:10px;";
      rm.title = "Revoke folder access";
      rm.addEventListener("click", () => vscode.postMessage({ type: "removeExternalFolder", folder: fp }));
      row.appendChild(rm);
      list.appendChild(row);
    }
  }

  function renderHubRepoFiles(repo, data) {
    const slots = document.querySelectorAll('[data-hub-files]');
    let slot = null;
    for (const s of slots) {
      if (s.getAttribute("data-hub-files") === repo) { slot = s; break; }
    }
    if (!slot) return;
    if (!data || !data.ok) {
      slot.innerHTML = '<div style="color:#fecaca;">' + escHtml((data && data.error) || "Failed listing files") + "</div>";
      return;
    }
    const files = Array.isArray(data.files) ? data.files : [];
    if (!files.length) {
      slot.innerHTML = '<div style="color:var(--muted);">No .gguf files found in repo.</div>';
      return;
    }
    slot.innerHTML = "";
    for (const f of files.slice(0, 8)) {
      const r = document.createElement("div");
      r.className = "row";
      r.style.justifyContent = "space-between";
      r.style.fontSize = "10px";
      const sz = f.size_gb ? (f.size_gb >= 1 ? (f.size_gb + " GB") : (Math.round(f.size_bytes / (1024 * 1024)) + " MB")) : "?";
      const lbl = document.createElement("span");
      lbl.textContent = f.quant + " (" + sz + ")";
      const btns = document.createElement("div");
      btns.className = "row";
      const olB = document.createElement("button");
      olB.textContent = "Ollama";
      olB.style.fontSize = "9.5px";
      olB.style.padding = "1px 5px";
      olB.addEventListener("click", () => {
        vscode.postMessage({ type: "hubDownload", payload: { backend: "ollama", model: f.ollama_tag, expected_bytes: f.size_bytes } });
      });
      const lmB = document.createElement("button");
      lmB.textContent = "LM Studio GGUF";
      lmB.style.fontSize = "9.5px";
      lmB.style.padding = "1px 5px";
      lmB.addEventListener("click", () => {
        vscode.postMessage({ type: "hubDownload", payload: { backend: "lmstudio", repo, filename: f.filename, sha256: f.sha256, expected_bytes: f.size_bytes } });
      });
      btns.appendChild(olB);
      btns.appendChild(lmB);
      r.appendChild(lbl);
      r.appendChild(btns);
      slot.appendChild(r);
    }
  }

  if (navTabChat) navTabChat.addEventListener("click", () => switchPanelTab("chat"));
  if (navTabScout) navTabScout.addEventListener("click", () => switchPanelTab("scout"));
  if (navTabModels) navTabModels.addEventListener("click", () => switchPanelTab("models"));
  if (navTabExplore) navTabExplore.addEventListener("click", () => switchPanelTab("explore"));
  if (navTabImprove) navTabImprove.addEventListener("click", () => switchPanelTab("improve"));
  const btnScoutScan = document.getElementById("btn-scout-scan");
  if (btnScoutScan) {
    btnScoutScan.addEventListener("click", () => {
      const v = scoutQueryInput ? scoutQueryInput.value.trim() : "";
      if (scoutStatusLine) scoutStatusLine.textContent = "Scanning GitHub repositories (deduplicated)...";
      const isSlug = /^[A-Za-z0-9._-]+\\/[A-Za-z0-9._-]+$/.test(v) || v.includes("github.com/");
      vscode.postMessage({ type: "scoutScan", query: isSlug ? "" : v, repo: isSlug ? v : "", limit: 5 });
    });
  }
  const btnScoutRefresh = document.getElementById("btn-scout-refresh");
  if (btnScoutRefresh) btnScoutRefresh.addEventListener("click", () => vscode.postMessage({ type: "scoutStatus" }));
  if (scoutWatchChk) {
    scoutWatchChk.addEventListener("change", () => {
      vscode.postMessage({ type: "scoutConfig", watch_enabled: Boolean(scoutWatchChk.checked) });
    });
  }
  if (localAccessSel) {
    localAccessSel.addEventListener("change", () => {
      vscode.postMessage({ type: "setLocalAccessMode", mode: localAccessSel.value });
    });
  }
  const btnImproveRefresh = document.getElementById("btn-improve-refresh");
  if (btnImproveRefresh) btnImproveRefresh.addEventListener("click", () => vscode.postMessage({ type: "improveLoad" }));
  const btnImproveAsk = document.getElementById("btn-improve-ask");
  if (btnImproveAsk) btnImproveAsk.addEventListener("click", () => vscode.postMessage({ type: "improveAskChat" }));
  const btnImproveUndo = document.getElementById("btn-improve-undo");
  if (btnImproveUndo) btnImproveUndo.addEventListener("click", () => vscode.postMessage({ type: "undoLastChange" }));
  if (btnExpModeSym && btnExpModeTxt && btnExpModeRank) {
    const _setExpBtn = (mode) => {
      state.exploreMode = mode;
      btnExpModeSym.className = mode === "symbols" ? "primary" : "";
      btnExpModeRank.className = mode === "codebase" ? "primary" : "";
      btnExpModeTxt.className = mode === "text" ? "primary" : "";
      runExploreSearch();
    };
    btnExpModeSym.addEventListener("click", () => _setExpBtn("symbols"));
    btnExpModeRank.addEventListener("click", () => _setExpBtn("codebase"));
    btnExpModeTxt.addEventListener("click", () => _setExpBtn("text"));
  }
  const btnExploreSearch = document.getElementById("btn-explore-search");
  if (btnExploreSearch) btnExploreSearch.addEventListener("click", runExploreSearch);
  if (exploreSearchInput) {
    exploreSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); runExploreSearch(); }
    });
  }
  const btnMcpRefresh = document.getElementById("btn-mcp-refresh");
  if (btnMcpRefresh) btnMcpRefresh.addEventListener("click", () => vscode.postMessage({ type: "mcpList" }));
  const btnMcpSave = document.getElementById("btn-mcp-save");
  if (btnMcpSave) {
    btnMcpSave.addEventListener("click", () => {
      const name = mcpNameInput ? mcpNameInput.value.trim() : "";
      const command = mcpCmdInput ? mcpCmdInput.value.trim() : "";
      const args = mcpArgsInput ? mcpArgsInput.value.trim() : "";
      if (!name || !command) return;
      vscode.postMessage({ type: "mcpSave", name, command, args });
      if (mcpNameInput) mcpNameInput.value = "";
      if (mcpCmdInput) mcpCmdInput.value = "";
      if (mcpArgsInput) mcpArgsInput.value = "";
    });
  }
  const btnHubRefresh = document.getElementById("btn-hub-refresh");
  if (btnHubRefresh) btnHubRefresh.addEventListener("click", () => vscode.postMessage({ type: "hubStatus" }));
  if (hubSubtabLocal) hubSubtabLocal.addEventListener("click", () => switchHubSubtab("local"));
  if (hubSubtabDiscover) hubSubtabDiscover.addEventListener("click", () => switchHubSubtab("discover"));
  const btnHubGoDiscover = document.getElementById("btn-hub-go-discover");
  if (btnHubGoDiscover) btnHubGoDiscover.addEventListener("click", () => switchHubSubtab("discover"));
  const btnHubBack = document.getElementById("btn-hub-back");
  if (btnHubBack) btnHubBack.addEventListener("click", showHubDiscoverSearch);
  const btnHubOpenHf = document.getElementById("btn-hub-open-hf");
  if (btnHubOpenHf) btnHubOpenHf.addEventListener("click", () => {
    if (state.hubDetailData && state.hubDetailData.hf_url) {
      vscode.postMessage({ type: "openExternalUrl", url: state.hubDetailData.hf_url });
    }
  });
  const btnHubSearch = document.getElementById("btn-hub-search");
  if (btnHubSearch) btnHubSearch.addEventListener("click", runHubSearch);
  if (hubFitFilter) hubFitFilter.addEventListener("change", runHubSearch);
  if (hubSortSel) hubSortSel.addEventListener("change", runHubSearch);
  document.querySelectorAll("#hub-cap-chips .hub-chip").forEach((ch) => {
    ch.addEventListener("click", () => {
      document.querySelectorAll("#hub-cap-chips .hub-chip").forEach((x) => x.classList.remove("active"));
      ch.classList.add("active");
      state.hubCap = ch.getAttribute("data-cap") || "";
      runHubSearch();
    });
  });
  if (hubSearchInput) {
    hubSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); runHubSearch(); }
    });
  }
  const btnHistAll = document.getElementById("btn-hist-all");
  const btnHistCur = document.getElementById("btn-hist-cur");
  const histSearchInput = document.getElementById("hist-search-input");
  if (btnHistAll && btnHistCur) {
    const _setScope = (sc) => {
      state.histScope = sc;
      btnHistAll.className = sc === "all" ? "primary" : "";
      btnHistCur.className = sc === "current" ? "primary" : "";
      renderHistoryList();
    };
    btnHistAll.addEventListener("click", () => _setScope("all"));
    btnHistCur.addEventListener("click", () => _setScope("current"));
  }
  if (histSearchInput) {
    histSearchInput.addEventListener("input", () => {
      state.histQuery = histSearchInput.value || "";
      renderHistoryList();
    });
  }
  const btnAddExtFolder = document.getElementById("btn-add-ext-folder");
  if (btnAddExtFolder) btnAddExtFolder.addEventListener("click", () => vscode.postMessage({ type: "addExternalFolder" }));
  const btnOpenAgentsDir = document.getElementById("btn-open-agents-dir");
  if (btnOpenAgentsDir) btnOpenAgentsDir.addEventListener("click", () => vscode.postMessage({ type: "openAgentsFolder" }));
  const btnSyncAgents = document.getElementById("btn-sync-agents");
  if (btnSyncAgents) btnSyncAgents.addEventListener("click", () => vscode.postMessage({ type: "syncDesktopAgents" }));
  const btnWs = document.getElementById("btn-workspace");
  if (btnWs) btnWs.addEventListener("click", () => vscode.postMessage({ type: "openAgentWorkspace" }));
  const btnCtrl = document.getElementById("btn-control");
  if (btnCtrl) btnCtrl.addEventListener("click", () => vscode.postMessage({ type: "openSettingsCenter" }));
  const btnHelpK = document.getElementById("btn-help-keys");
  if (btnHelpK) btnHelpK.addEventListener("click", () => vscode.postMessage({ type: "openShortcuts" }));
  const btnWsLayout = document.getElementById("btn-ws-layout");
  if (btnWsLayout) {
    btnWsLayout.addEventListener("click", () => {
      state.wsCompact = !state.wsCompact;
      const appEl = document.getElementById("app-root");
      if (appEl) appEl.classList.toggle("ws-compact", state.wsCompact);
      btnWsLayout.textContent = state.wsCompact ? "Layout: Compact" : "Layout: Expanded";
    });
  }
  const btnWsWelcome = document.getElementById("btn-ws-welcome");
  if (btnWsWelcome) btnWsWelcome.addEventListener("click", () => vscode.postMessage({ type: "openWelcome" }));
  const btnRulesPill = document.getElementById("btn-rules-pill");
  if (btnRulesPill) btnRulesPill.addEventListener("click", () => vscode.postMessage({ type: "openSettingsCenter" }));
  const btnThemePill = document.getElementById("btn-theme-pill");
  if (btnThemePill) btnThemePill.addEventListener("click", () => vscode.postMessage({ type: "switchTheme" }));

  function renderIndexBox() {
    const stEl = document.getElementById("index-status-text");
    if (!stEl) return;
    const d = state.indexStatus || {};
    if (d.error) { stEl.textContent = "Index error: " + d.error; return; }
    const vecTxt = d.embed_model ? ("Ollama vectors (" + d.embed_model + ")") : "Hybrid BM25+AST (Ollama nomic-embed-text not pulled)";
    stEl.textContent = "Backend: " + vecTxt + " · Files: " + (d.files || 0) + " · Chunks: " + (d.chunks || 0) + " · Docs URLs: " + ((d.docs_urls && d.docs_urls.length) || 0);
  }

  function renderComposerBox() {
    const badge = document.getElementById("cmp-shadow-badge");
    const list = document.getElementById("cmp-review-list");
    const cs = state.activeChangeset;
    if (badge) {
      if (!cs) { badge.className = "pill-info"; badge.textContent = "Ready"; }
      else if (cs.shadow && cs.shadow.verified) { badge.className = "pill-ok"; badge.textContent = "shadow: verified"; }
      else if (cs.shadow && cs.shadow.verified === false) { badge.className = "pill-err"; badge.textContent = "shadow: fails"; }
      else { badge.className = "pill-info"; badge.textContent = cs.status || "pending"; }
    }
    if (!list) return;
    if (!cs || !Array.isArray(cs.files) || !cs.files.length) {
      list.innerHTML = '<div style="color:var(--muted);font-size:11px;">No active multi-file changeset yet.</div>';
      return;
    }
    list.innerHTML = "";
    if (cs.shadow && cs.shadow.summary) {
      const shDiv = document.createElement("div");
      shDiv.className = "card-cmd";
      shDiv.textContent = "Shadow Verify (" + (cs.shadow.verified ? "PASS" : "FAIL") + "): " + cs.shadow.summary;
      list.appendChild(shDiv);
    }
    for (const fe of cs.files) {
      const fDiv = document.createElement("div");
      fDiv.className = "hub-item";
      fDiv.innerHTML = '<div class="row" style="justify-content:space-between;"><strong>' + escHtml(fe.path) + '</strong><span>+' + (fe.adds || 0) + ' -' + (fe.rems || 0) + ' (' + escHtml(fe.status) + ')</span></div>';
      for (const h of (fe.hunks || [])) {
        const hRow = document.createElement("div");
        hRow.style.cssText = "border-top:1px solid var(--border);margin-top:4px;padding-top:4px;font-size:10px;";
        hRow.innerHTML = '<div class="row" style="justify-content:space-between;"><span><code>' + escHtml(h.header || h.hunk_id) + '</code> [' + escHtml(h.status) + ']</span></div>'
          + '<pre class="card-cmd" style="margin:3px 0;max-height:70px;overflow:auto;">' + escHtml(String(h.diff || "").slice(0, 450)) + '</pre>';
        const btns = document.createElement("div");
        btns.className = "hub-actions";
        const bAcc = document.createElement("button"); bAcc.textContent = "Accept"; bAcc.className = h.status === "accepted" ? "primary" : "";
        bAcc.addEventListener("click", () => vscode.postMessage({ type: "composerHunkDecision", id: cs.id, path: fe.path, hunk_id: h.hunk_id, status: "accepted" }));
        const bRej = document.createElement("button"); bRej.textContent = "Reject"; bRej.className = h.status === "rejected" ? "danger" : "";
        bRej.addEventListener("click", () => vscode.postMessage({ type: "composerHunkDecision", id: cs.id, path: fe.path, hunk_id: h.hunk_id, status: "rejected" }));
        btns.appendChild(bAcc); btns.appendChild(bRej);
        hRow.appendChild(btns);
        fDiv.appendChild(hRow);
      }
      list.appendChild(fDiv);
    }
  }

  function renderHooksMemoriesBox(rulesObj) {
    const rBox = document.getElementById("rules-scoped-box");
    if (rBox && rulesObj && Array.isArray(rulesObj.files)) {
      rBox.textContent = rulesObj.files.length ? ("Scoped rules: " + rulesObj.files.join(", ")) : "No scoped rules found.";
    }
    const h = state.hooksConfig || {};
    const sel = document.getElementById("hooks-approval-mode");
    const pre = document.getElementById("hooks-pre");
    const post = document.getElementById("hooks-post");
    const allow = document.getElementById("hooks-allow");
    if (sel && h.approval_mode) sel.value = h.approval_mode;
    if (pre) pre.value = Array.isArray(h.pre_edit) ? h.pre_edit.join(" ; ") : (h.pre_edit || "");
    if (post) post.value = Array.isArray(h.post_edit) ? h.post_edit.join(" ; ") : (h.post_edit || "");
    if (allow) allow.value = Array.isArray(h.allow_commands) ? h.allow_commands.join(", ") : "";
    const memList = document.getElementById("memories-list");
    if (memList) {
      memList.innerHTML = "";
      for (const m of (state.memories || [])) {
        const it = document.createElement("div");
        it.className = "row";
        it.style.cssText = "justify-content:space-between;font-size:10.5px;border:1px solid var(--border);border-radius:4px;padding:3px 6px;";
        it.innerHTML = '<span><strong>' + escHtml(m.key) + '</strong>: ' + escHtml(m.content) + '</span>';
        const del = document.createElement("button"); del.textContent = "×"; del.style.padding = "0 5px";
        del.addEventListener("click", () => vscode.postMessage({ type: "memoryDelete", key: m.key }));
        it.appendChild(del);
        memList.appendChild(it);
      }
    }
  }

  function renderWorktreesBox() {
    const ramB = document.getElementById("ram-guard-badge");
    if (ramB && state.ram) {
      ramB.className = state.ram.low_ram ? "pill-warn" : "pill-info";
      const avail = state.ram.avail_ram_gb !== undefined ? state.ram.avail_ram_gb : state.ram.free_gb;
      const tot = state.ram.total_ram_gb !== undefined ? state.ram.total_ram_gb : state.ram.total_gb;
      ramB.textContent = "RAM Free: " + avail + " / " + tot + " GB";
    }
    const list = document.getElementById("wt-jobs-list");
    if (list) {
      list.innerHTML = "";
      for (const j of (state.worktrees || [])) {
        const card = document.createElement("div");
        card.className = "hub-item";
        card.innerHTML = '<div class="row" style="justify-content:space-between;"><strong>' + escHtml(j.goal || j.id) + '</strong><span class="pill-info">' + escHtml(j.status) + '</span></div>'
          + '<div style="font-size:10px;color:var(--muted);">Branch: <code>' + escHtml(j.branch || "") + '</code></div>'
          + (j.diff_stat ? '<pre class="card-cmd" style="margin:2px 0;max-height:55px;overflow:auto;">' + escHtml(j.diff_stat) + '</pre>' : "")
          + (j.error ? '<div style="color:#fecaca;font-size:10px;">' + escHtml(j.error) + '</div>' : "");
        const acts = document.createElement("div");
        acts.className = "hub-actions";
        if (j.status === "completed") {
          const bM = document.createElement("button"); bM.className = "primary"; bM.textContent = "Merge";
          bM.addEventListener("click", () => vscode.postMessage({ type: "worktreeMerge", id: j.id }));
          acts.appendChild(bM);
        }
        if (j.status !== "merged" && j.status !== "discarded") {
          const bD = document.createElement("button"); bD.className = "danger"; bD.textContent = "Discard";
          bD.addEventListener("click", () => vscode.postMessage({ type: "worktreeDiscard", id: j.id }));
          acts.appendChild(bD);
        }
        card.appendChild(acts);
        list.appendChild(card);
      }
    }
    const aList = document.getElementById("artifacts-list");
    if (aList) {
      aList.innerHTML = "";
      for (const a of (state.artifacts || []).slice(0, 6)) {
        const tid = a.task_id || a.id || "";
        const files = Array.isArray(a.files) && a.files.length ? a.files : ["plan.md", "walkthrough.md", "test_report.md"];
        const row = document.createElement("div");
        row.className = "row";
        row.style.cssText = "justify-content:space-between;";
        row.innerHTML = '<span>Artifact <code>' + escHtml(tid) + '</code></span>';
        const btns = document.createElement("div"); btns.className = "row";
        for (const fn of files.slice(0, 3)) {
          const b = document.createElement("button"); b.textContent = fn; b.style.cssText = "font-size:9.5px;padding:1px 5px;";
          b.addEventListener("click", () => vscode.postMessage({ type: "artifactRead", task_id: tid, file: fn }));
          btns.appendChild(b);
        }
        row.appendChild(btns);
        aList.appendChild(row);
      }
    }
  }

  function renderAdvancedExploreBoxes(rulesObj) {
    renderIndexBox();
    renderComposerBox();
    renderHooksMemoriesBox(rulesObj);
    renderWorktreesBox();
  }

  function renderEvalBox(justRan) {
    const sumEl = document.getElementById("eval-summary-line");
    const hList = document.getElementById("eval-history-list");
    const d = state.evalState || {};
    if (d.error && sumEl) { sumEl.textContent = "Eval error: " + d.error; return; }
    const hist = Array.isArray(d.history) ? d.history : (d.version ? [d] : []);
    const latest = d.version ? d : (hist.length ? hist[0] : null);
    if (sumEl) {
      sumEl.textContent = latest
        ? ((justRan ? "Latest Run — " : "Last Run — ") + latest.version + " (" + latest.provider + "/" + latest.model + "): " + latest.passed + "/" + latest.total + " passed (" + latest.pass_rate + "%)")
        : "Click Run 10-Task Eval to benchmark safety, semantic index, composer, shadow verify & hooks.";
    }
    if (hList) {
      hList.innerHTML = "";
      for (const h of hist.slice(0, 5)) {
        const r = document.createElement("div");
        r.className = "row";
        r.style.cssText = "justify-content:space-between;font-size:10.5px;border:1px solid var(--border);border-radius:4px;padding:3px 6px;";
        r.innerHTML = '<span><strong>v' + escHtml(h.version || "?") + '</strong> · ' + escHtml((h.provider || "") + "/" + (h.model || "")) + '</span><span class="pill-ok">' + h.passed + "/" + h.total + " (" + h.pass_rate + "%)</span>";
        hList.appendChild(r);
      }
    }
  }

  const btnEvalRun = document.getElementById("btn-eval-run");
  if (btnEvalRun) btnEvalRun.addEventListener("click", () => {
    const chk = document.getElementById("eval-live-chk");
    const sumEl = document.getElementById("eval-summary-line");
    if (sumEl) sumEl.textContent = "Running 10-task benchmark suite...";
    vscode.postMessage({ type: "evalRun", live_llm: Boolean(chk && chk.checked) });
  });
  const btnIdxReindex = document.getElementById("btn-index-reindex");
  if (btnIdxReindex) btnIdxReindex.addEventListener("click", () => vscode.postMessage({ type: "indexReindex" }));
  const btnIdxDocs = document.getElementById("btn-index-docs");
  if (btnIdxDocs) btnIdxDocs.addEventListener("click", () => {
    const inp = document.getElementById("docs-url-input");
    if (inp && inp.value.trim()) vscode.postMessage({ type: "indexDocsUrl", url: inp.value.trim() });
  });
  const btnCmpProp = document.getElementById("btn-cmp-propose");
  if (btnCmpProp) btnCmpProp.addEventListener("click", () => {
    const goal = (document.getElementById("cmp-goal") || {}).value || "Multi-file Refactor";
    const rawEdits = (document.getElementById("cmp-edits-json") || {}).value || "";
    let edits = [];
    if (rawEdits.trim()) {
      try { edits = JSON.parse(rawEdits); } catch { showInfoBanner("Invalid JSON in Composer edits box."); return; }
    }
    if (!Array.isArray(edits) || !edits.length) {
      showInfoBanner("Provide edits JSON or ask Agent in Chat to generate multi-file changes.");
      return;
    }
    vscode.postMessage({ type: "composerPropose", goal, edits, shadow_verify: true });
  });
  const btnCmpVerify = document.getElementById("btn-cmp-verify");
  if (btnCmpVerify) btnCmpVerify.addEventListener("click", () => {
    if (state.activeChangeset) vscode.postMessage({ type: "composerShadowVerify", id: state.activeChangeset.id });
  });
  const btnCmpApply = document.getElementById("btn-cmp-apply");
  if (btnCmpApply) btnCmpApply.addEventListener("click", () => {
    if (state.activeChangeset) vscode.postMessage({ type: "composerApply", id: state.activeChangeset.id });
  });
  const btnCmpUndo = document.getElementById("btn-cmp-undo");
  if (btnCmpUndo) btnCmpUndo.addEventListener("click", () => vscode.postMessage({ type: "undoLastChange" }));
  const btnBrInspect = document.getElementById("btn-br-inspect");
  if (btnBrInspect) btnBrInspect.addEventListener("click", () => {
    const url = ((document.getElementById("br-url") || {}).value || "").trim();
    if (url) vscode.postMessage({ type: "browserInspectUi", url });
  });
  const btnHooksSave = document.getElementById("btn-hooks-save");
  if (btnHooksSave) btnHooksSave.addEventListener("click", () => {
    vscode.postMessage({
      type: "hooksSave",
      approval_mode: ((document.getElementById("hooks-approval-mode") || {}).value || "auto-read"),
      pre_edit: ((document.getElementById("hooks-pre") || {}).value || ""),
      post_edit: ((document.getElementById("hooks-post") || {}).value || ""),
      allow_commands: ((document.getElementById("hooks-allow") || {}).value || ""),
    });
  });
  const btnMemSave = document.getElementById("btn-mem-save");
  if (btnMemSave) btnMemSave.addEventListener("click", () => {
    const k = ((document.getElementById("mem-key") || {}).value || "").trim();
    const v = ((document.getElementById("mem-val") || {}).value || "").trim();
    if (k && v) vscode.postMessage({ type: "memorySave", key: k, content: v });
  });
  const btnWtSpawn = document.getElementById("btn-wt-spawn");
  if (btnWtSpawn) btnWtSpawn.addEventListener("click", () => {
    const gTxt = ((document.getElementById("wt-goal") || {}).value || "").trim();
    if (gTxt) vscode.postMessage({ type: "worktreeSpawn", goal: gTxt });
  });
  const btnWtRefresh = document.getElementById("btn-wt-refresh");
  if (btnWtRefresh) btnWtRefresh.addEventListener("click", () => vscode.postMessage({ type: "worktreesRefresh" }));

  vscode.postMessage({ type: "webviewReady" });
})();
</script>
</body>
</html>`;
}
