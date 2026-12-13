import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { getChatWebviewHtml } from "./chatWebviewHtml";
import { DiffManager } from "./diffManager";
import { SecretManager } from "./secrets";
import { SidecarClient, SidecarHealth } from "./sidecarClient";
import { VscodeToolHost } from "./vscodeTools";

export type AgentMode = "agent" | "plan" | "ask";

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = "hellogemini.chatView";
  private view?: vscode.WebviewView;
  private selectedProvider: string;
  private selectedModel = "auto";
  private selectedMode: AgentMode;

  constructor(
    private readonly secretManager: SecretManager,
    private readonly sidecar: SidecarClient,
    private readonly toolHost: VscodeToolHost,
    private readonly diffManager: DiffManager
  ) {
    const cfg = vscode.workspace.getConfiguration("hellogemini");
    this.selectedProvider = cfg.get<string>("defaultProvider", "lmstudio") || "lmstudio";
    const m = cfg.get<string>("defaultMode", "agent");
    this.selectedMode = m === "plan" || m === "ask" ? m : "agent";

    this.sidecar.onSseEvent((evt) => {
      if (evt.type === "vscode_tool_request") {
        const d = evt.data || {};
        const cid = String(d.id || "");
        const kind = String(d.kind || "");
        const args = (d.args && typeof d.args === "object" ? d.args : {}) as Record<string, unknown>;
        if (cid && kind) {
          void this.toolHost.handleToolRequest(cid, kind, args);
        }
        return;
      }
      this.post({ type: "sse", event: evt });
    });

    this.sidecar.onStatusChanged((st) => {
      if (st.status === "offline" || st.status === "error") {
        this.toolHost.cancelAllPending();
      }
      this.post({ type: "status", ...st });
    });

    this.toolHost.onCardEvent((payload) => {
      this.post(payload);
    });
  }

  getSelectedProviderAndModel(): { provider: string; model: string } {
    return {
      provider: this.selectedProvider || "lmstudio",
      model: this.selectedModel || "auto",
    };
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
    };

    const nonce = crypto.randomBytes(16).toString("hex");
    webviewView.webview.html = getChatWebviewHtml(nonce, this.selectedProvider, this.selectedMode);

    webviewView.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });
  }

  async openPanel(): Promise<void> {
    try {
      await vscode.commands.executeCommand("workbench.action.focusAuxiliaryBar");
    } catch {
      // Ignore if host version lacks auxiliary bar command
    }
    try {
      await vscode.commands.executeCommand("hellogemini.chatView.focus");
    } catch {
      await vscode.commands.executeCommand("workbench.view.extension.hellogemini-chat");
    }
  }

  async newChat(): Promise<void> {
    this.toolHost.cancelAllPending();
    try {
      await this.sidecar.request("POST", "/api/chat/new", {});
    } catch (err) {
      this.sidecar.output.appendLine(`[chat] newChat failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.post({ type: "resetChatUi" });
  }

  async refreshHydration(): Promise<void> {
    try {
      const health = await this.sidecar.request<SidecarHealth>("GET", "/api/health");
      const keyStatus = await this.secretManager.getKeyStatusForUi();
      const endpoints = this.secretManager.getEndpointEnv();
      this.post({
        type: "status",
        status: "ready",
        port: this.sidecar.getPort(),
        pid: health.pid ?? this.sidecar.getPid(),
      });
      this.post({
        type: "hydrate",
        providers: health.providers || [],
        keyStatus,
        endpoints,
        mode: this.selectedMode,
      });
    } catch (err) {
      this.post({
        type: "status",
        status: "error",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleMessage(msg: Record<string, unknown>): Promise<void> {
    const t = String(msg?.type || "");
    if (t === "webviewReady") {
      await this.refreshHydration();
      return;
    }

    if (t === "sendChat") {
      const text = String(msg.text || "").trim();
      const provider = String(msg.provider || this.selectedProvider || "lmstudio").trim();
      const model = String(msg.model || "auto").trim();
      const modeRaw = String(msg.mode || this.selectedMode || "agent").trim().toLowerCase();
      const mode: AgentMode = modeRaw === "plan" || modeRaw === "ask" ? modeRaw : "agent";
      if (!text) return;

      this.selectedProvider = provider;
      this.selectedModel = model;
      this.selectedMode = mode;

      try {
        await this.sidecar.request("POST", "/api/task", {
          task: text,
          mode,
          provider,
          pin_model: model,
          auto_writes: false,
        });
      } catch (err) {
        this.post({
          type: "chatError",
          message: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (t === "stopChat") {
      this.toolHost.cancelAllPending();
      try {
        await this.sidecar.request("POST", "/api/stop", {});
      } catch {
        // Ignore
      }
      return;
    }

    if (t === "cardAction") {
      const id = String(msg.id || "").trim();
      const action = String(msg.action || "").trim();
      if (!id) return;
      if (action === "openDiff") {
        await this.diffManager.openDiffById(id);
      } else if (action === "approve") {
        await this.toolHost.resolveDecision(id, true);
      } else if (action === "reject") {
        await this.toolHost.resolveDecision(id, false);
      }
      return;
    }

    if (t === "newChat") {
      await this.newChat();
      return;
    }

    if (t === "syncProviders") {
      try {
        const provider = typeof msg.provider === "string" ? msg.provider : undefined;
        await this.sidecar.request("POST", "/api/providers/sync", provider ? { provider } : {}, 15000);
        await this.refreshHydration();
      } catch (err) {
        this.post({
          type: "chatError",
          message: `Sync failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      return;
    }

    if (t === "selectMode") {
      const m = String(msg.mode || "agent").trim().toLowerCase();
      this.selectedMode = m === "plan" || m === "ask" ? m : "agent";
      await vscode.workspace.getConfiguration("hellogemini").update("defaultMode", this.selectedMode, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { mode: this.selectedMode });
      } catch {
        // Ignore if offline
      }
      return;
    }

    if (t === "selectProvider") {
      const provider = String(msg.provider || "lmstudio");
      this.selectedProvider = provider;
      this.selectedModel = "auto";
      await vscode.workspace.getConfiguration("hellogemini").update("defaultProvider", provider, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { provider });
      } catch {
        // Ignore if offline
      }
      return;
    }

    if (t === "selectModel") {
      this.selectedModel = String(msg.model || "auto");
      return;
    }

    if (t === "saveApiKey") {
      const envVar = String(msg.envVar || "").trim();
      const val = String(msg.value || "").trim();
      if (!envVar || !val) return;
      await this.secretManager.setKey(envVar, val);
      await this.sidecar.pushRuntimeEnv();
      await this.refreshHydration();
      return;
    }

    if (t === "deleteApiKey") {
      const envVar = String(msg.envVar || "").trim();
      if (!envVar) return;
      await this.secretManager.deleteKey(envVar);
      await this.sidecar.pushRuntimeEnv();
      await this.refreshHydration();
      return;
    }

    if (t === "saveEndpoints") {
      const cfg = vscode.workspace.getConfiguration("hellogemini");
      await cfg.update("lmstudioBaseUrl", String(msg.lmstudioBaseUrl || "http://localhost:1234"), vscode.ConfigurationTarget.Global);
      await cfg.update("ollamaBaseUrl", String(msg.ollamaBaseUrl || "http://localhost:11434"), vscode.ConfigurationTarget.Global);
      await cfg.update("customBaseUrl", String(msg.customBaseUrl || ""), vscode.ConfigurationTarget.Global);
      await cfg.update("customModel", String(msg.customModel || ""), vscode.ConfigurationTarget.Global);
      await this.sidecar.pushRuntimeEnv();
      await this.refreshHydration();
    }
  }

  private post(payload: unknown): void {
    void this.view?.webview.postMessage(payload);
  }
}
