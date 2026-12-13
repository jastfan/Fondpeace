import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { getChatWebviewHtml } from "./chatWebviewHtml";
import { SecretManager } from "./secrets";
import { SidecarClient, SidecarHealth } from "./sidecarClient";

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = "hellogemini.chatView";
  private view?: vscode.WebviewView;

  constructor(
    private readonly secretManager: SecretManager,
    private readonly sidecar: SidecarClient
  ) {
    this.sidecar.onSseEvent((evt) => {
      this.post({ type: "sse", event: evt });
    });
    this.sidecar.onStatusChanged((st) => {
      this.post({ type: "status", ...st });
    });
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
    };

    const nonce = crypto.randomBytes(16).toString("hex");
    const defaultProvider = vscode.workspace.getConfiguration("hellogemini").get<string>("defaultProvider", "lmstudio");
    webviewView.webview.html = getChatWebviewHtml(nonce, defaultProvider);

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
      const provider = String(msg.provider || "lmstudio").trim();
      const model = String(msg.model || "auto").trim();
      if (!text) return;
      try {
        await this.sidecar.request("POST", "/api/task", {
          task: text,
          mode: "ask",
          provider,
          pin_model: model,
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
      try {
        await this.sidecar.request("POST", "/api/stop", {});
      } catch {
        // Ignore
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

    if (t === "selectProvider") {
      const provider = String(msg.provider || "lmstudio");
      await vscode.workspace.getConfiguration("hellogemini").update("defaultProvider", provider, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { provider });
      } catch {
        // Ignore if offline
      }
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
