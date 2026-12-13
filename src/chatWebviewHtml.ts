export function getChatWebviewHtml(nonce: string, defaultProvider: string): string {
  const safeDefaultProvider = JSON.stringify(defaultProvider || "lmstudio");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>HelloGemini Chat</title>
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
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: var(--bg);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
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
  .messages {
    flex: 1;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .empty {
    margin: auto 0;
    padding: 16px 12px;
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
  }
  .streaming-cursor::after {
    content: "▌";
    animation: blink 1s steps(1) infinite;
    margin-left: 2px;
  }
  @keyframes blink { 50% { opacity: 0; } }
  .composer {
    border-top: 1px solid var(--border);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: var(--bg);
  }
  textarea {
    width: 100%;
    min-height: 58px;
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
</style>
</head>
<body>
<div class="app">
  <div class="header">
    <div class="row">
      <div class="status-pill" id="status-pill" title="Sidecar connection">
        <span class="dot" id="status-dot"></span>
        <span id="status-text">Starting Python sidecar...</span>
      </div>
      <button id="btn-sync" title="Refresh local/provider models">Sync</button>
      <button id="btn-keys" title="Configure API Keys (SecretStorage) & URLs">Keys</button>
      <button id="btn-new" title="New chat session">New</button>
    </div>
    <div class="row">
      <select id="provider-select" style="flex:1;" title="Select LLM Provider">
        <option value="lmstudio">LM Studio (localhost:1234)</option>
        <option value="ollama">Ollama (localhost:11434)</option>
        <option value="custom">OpenAI-Compatible (Custom)</option>
        <option value="openai">OpenAI</option>
        <option value="gemini">Google Gemini</option>
        <option value="anthropic">Anthropic Claude</option>
        <option value="auto">Auto (First Ready)</option>
      </select>
      <select id="model-select" style="flex:1;" title="Select Model">
        <option value="auto">auto</option>
      </select>
    </div>
    <div class="row" id="custom-model-row" style="display:none;">
      <input id="custom-model-input" type="text" style="flex:1;" placeholder="Optional custom model ID override (e.g. qwen2.5-coder)" />
    </div>
  </div>

  <div class="drawer" id="settings-drawer">
    <div class="row" style="justify-content:space-between;">
      <span class="drawer-title">API Keys (VS Code SecretStorage)</span>
      <button id="btn-close-drawer">Close</button>
    </div>
    <div id="keys-list" style="display:flex;flex-direction:column;gap:6px;"></div>
    <div class="drawer-title" style="margin-top:4px;">Endpoints</div>
    <div class="ep-item">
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
      <strong>HelloGemini Agent (Phase A)</strong><br />
      Bundled Python sidecar (<code>web.py</code>) + SSE streaming + <code>SecretStorage</code> ready.<br /><br />
      Select a provider above (LM Studio <code>localhost:1234</code>, Ollama, OpenAI-Compatible, Gemini, or Claude) and send a message.
    </div>
  </div>

  <div class="composer">
    <textarea id="prompt-input" placeholder="Ask anything... (Enter = send, Shift+Enter = newline)"></textarea>
    <div class="composer-actions">
      <span class="hint" id="provider-hint">Phase A Chat (Ask/SSE)</span>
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
    model: "auto",
    streaming: false,
    providers: [],
    keyStatus: [],
    activeBubbleId: null,
    activeRawText: "",
  };

  const statusDot = document.getElementById("status-dot");
  const statusText = document.getElementById("status-text");
  const providerSel = document.getElementById("provider-select");
  const modelSel = document.getElementById("model-select");
  const customModelRow = document.getElementById("custom-model-row");
  const customModelInput = document.getElementById("custom-model-input");
  const drawer = document.getElementById("settings-drawer");
  const keysList = document.getElementById("keys-list");
  const epLmstudio = document.getElementById("ep-lmstudio");
  const epOllama = document.getElementById("ep-ollama");
  const epCustomBase = document.getElementById("ep-custom-base");
  const epCustomModel = document.getElementById("ep-custom-model");
  const messagesEl = document.getElementById("messages");
  const emptyState = document.getElementById("empty-state");
  const promptInput = document.getElementById("prompt-input");
  const providerHint = document.getElementById("provider-hint");
  const btnSend = document.getElementById("btn-send");
  const btnStop = document.getElementById("btn-stop");

  providerSel.value = state.provider;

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

  function scrollBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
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

  function setStreaming(active) {
    state.streaming = Boolean(active);
    btnSend.style.display = active ? "none" : "inline-block";
    btnStop.style.display = active ? "inline-block" : "none";
    promptInput.disabled = active;
  }

  function refreshModelDropdown() {
    const pid = providerSel.value;
    const prev = state.model;
    const found = state.providers.find((p) => p.id === pid);
    const models = found ? (found.fast_models || []) : [];

    modelSel.innerHTML = "";
    const autoOpt = document.createElement("option");
    autoOpt.value = "auto";
    autoOpt.textContent = models.length ? "auto (" + models[0] + ")" : "auto";
    modelSel.appendChild(autoOpt);

    for (const m of models) {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      modelSel.appendChild(opt);
    }

    if (prev && prev !== "auto" && models.includes(prev)) {
      modelSel.value = prev;
    } else {
      modelSel.value = "auto";
      state.model = "auto";
    }

    customModelRow.style.display = (pid === "custom" || pid === "lmstudio" || pid === "ollama") ? "flex" : "none";
    if (found) {
      const st = found.ready ? "ready" : (found.no_key ? "start local server" : "key needed");
      providerHint.textContent = found.name + " • " + st + (models.length ? " (" + models.length + " models)" : "");
    } else {
      providerHint.textContent = "Provider: " + pid;
    }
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
      badge.textContent = item.set ? ("SecretStorage: " + item.masked) : "Not set";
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

  function sendPrompt() {
    const text = promptInput.value.trim();
    if (!text || state.streaming) return;
    promptInput.value = "";
    createMessageBubble("user", text, "user");
    setStreaming(true);
    state.activeRawText = "";
    state.activeBubbleId = createMessageBubble("assistant", "Thinking...", "assistant");
    const wrap = document.getElementById(state.activeBubbleId);
    if (wrap) wrap.querySelector(".msg-body").classList.add("streaming-cursor");

    const modelOverride = customModelInput.value.trim() || modelSel.value || "auto";
    vscode.postMessage({
      type: "sendChat",
      text,
      provider: providerSel.value,
      model: modelOverride,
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
    state.activeRawText = "";
    setStreaming(false);
  }
  document.getElementById("btn-new").addEventListener("click", () => {
    vscode.postMessage({ type: "newChat" });
    clearChatUi();
  });
  document.getElementById("btn-keys").addEventListener("click", () => {
    drawer.classList.toggle("open");
  });
  document.getElementById("btn-close-drawer").addEventListener("click", () => {
    drawer.classList.remove("open");
  });
  document.getElementById("btn-save-endpoints").addEventListener("click", () => {
    vscode.postMessage({
      type: "saveEndpoints",
      lmstudioBaseUrl: epLmstudio.value.trim(),
      ollamaBaseUrl: epOllama.value.trim(),
      customBaseUrl: epCustomBase.value.trim(),
      customModel: epCustomModel.value.trim(),
    });
  });

  providerSel.addEventListener("change", () => {
    state.provider = providerSel.value;
    state.model = "auto";
    refreshModelDropdown();
    vscode.postMessage({ type: "selectProvider", provider: state.provider });
  });
  modelSel.addEventListener("change", () => {
    state.model = modelSel.value;
  });
  promptInput.addEventListener("keydown", (e) => {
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
        statusText.textContent = "Connected :" + msg.port + " (pid " + msg.pid + ")";
        statusDot.parentElement.title = "Bundled sidecar http://127.0.0.1:" + msg.port + " (pid " + msg.pid + ")";
      } else if (msg.status === "starting") {
        statusText.textContent = "Starting bundled web.py sidecar...";
      } else {
        statusText.textContent = "Sidecar " + msg.status + (msg.detail ? " (" + msg.detail + ")" : "");
      }
    } else if (msg.type === "hydrate") {
      state.providers = msg.providers || [];
      state.keyStatus = msg.keyStatus || [];
      if (msg.endpoints) {
        epLmstudio.value = msg.endpoints.LMSTUDIO_HOST || "";
        epOllama.value = msg.endpoints.OLLAMA_HOST || "";
        epCustomBase.value = msg.endpoints.CUSTOM_API_BASE || "";
        epCustomModel.value = msg.endpoints.CUSTOM_MODEL || "";
      }
      refreshModelDropdown();
      renderKeysList();
    } else if (msg.type === "sse") {
      const ev = msg.event || {};
      const data = ev.data || {};
      if (ev.type === "thinking") {
        if (state.activeBubbleId && !state.activeRawText) {
          const wrap = document.getElementById(state.activeBubbleId);
          if (wrap) wrap.querySelector(".msg-body").textContent = "Streaming via " + (data.provider || state.provider) + "...";
        }
      } else if (ev.type === "token_chunk") {
        if (data.text) appendStreamChunk(data.text);
      } else if (ev.type === "done") {
        const meta = [data.provider, data.model].filter(Boolean).join(" • ");
        finalizeAssistantBubble(data.message || state.activeRawText, meta);
        setStreaming(false);
      } else if (ev.type === "error") {
        if (state.activeBubbleId && !state.activeRawText) {
          const old = document.getElementById(state.activeBubbleId);
          if (old) old.remove();
          state.activeBubbleId = null;
        }
        createMessageBubble("error", data.message || "Unknown sidecar error", "error");
        setStreaming(false);
      } else if (ev.type === "task_finished") {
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
    } else if (msg.type === "chatError") {
      if (state.activeBubbleId && !state.activeRawText) {
        const old = document.getElementById(state.activeBubbleId);
        if (old) old.remove();
        state.activeBubbleId = null;
      }
      createMessageBubble("error", msg.message || "Request failed", "error");
      setStreaming(false);
    }
  });

  vscode.postMessage({ type: "webviewReady" });
})();
</script>
</body>
</html>`;
}
