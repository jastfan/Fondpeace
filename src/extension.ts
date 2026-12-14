import * as vscode from "vscode";
import { ChatViewProvider } from "./chatViewProvider";
import { CheckpointManager } from "./checkpointStore";
import { DIFF_SCHEME, DiffManager } from "./diffManager";
import { runInlineEdit } from "./inlineEdit";
import { HelloGeminiInlineCompletionProvider } from "./inlineCompletion";
import { SecretManager } from "./secrets";
import { resolveSidecarScript, SidecarClient } from "./sidecarClient";
import { VscodeToolHost } from "./vscodeTools";

let sidecarRef: SidecarClient | null = null;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel("HelloGemini Agent");
  output.appendLine(`[ext] Activating hellogemini-agent (sidecar path: ${resolveSidecarScript()})`);

  const secretManager = new SecretManager(context.secrets);
  const sidecar = new SidecarClient(context, secretManager, output);
  const diffManager = new DiffManager(output);
  let toolHostRef: VscodeToolHost | null = null;
  const checkpoints = new CheckpointManager(
    context.globalStorageUri,
    () => toolHostRef?.getWorkspaceRoot() || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd(),
    output
  );
  const toolHost = new VscodeToolHost(sidecar, diffManager, checkpoints, context.extensionPath);
  toolHostRef = toolHost;
  sidecarRef = sidecar;

  const chatProvider = new ChatViewProvider(context, secretManager, sidecar, toolHost, diffManager, checkpoints);
  context.subscriptions.push(
    output,
    sidecar,
    diffManager,
    toolHost,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffManager),
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, chatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.languages.registerInlineCompletionItemProvider(
      { pattern: "**" },
      new HelloGeminiInlineCompletionProvider(sidecar, () => chatProvider.getSelectedProviderAndModel())
    )
  );

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "hellogemini.openChat";
  statusBar.text = "$(sparkle) HelloGemini";
  statusBar.tooltip = "Open HelloGemini Agent Chat (Right Sidebar)";
  statusBar.show();
  context.subscriptions.push(statusBar);

  sidecar.onStatusChanged((st) => {
    if (st.status === "ready") {
      statusBar.text = `$(sparkle) HelloGemini :${st.port}`;
      statusBar.tooltip = `Bundled web.py running on 127.0.0.1:${st.port} (pid ${st.pid})`;
    } else if (st.status === "starting") {
      statusBar.text = "$(sync~spin) HelloGemini";
    } else {
      statusBar.text = "$(warning) HelloGemini: Offline";
    }
  });

  context.subscriptions.push(
    vscode.commands.registerCommand("hellogemini.openChat", () => chatProvider.openPanel()),
    vscode.commands.registerCommand("hellogemini.newChat", () => chatProvider.newChat()),
    vscode.commands.registerCommand("hellogemini.showLogs", () => output.show(true)),
    vscode.commands.registerCommand("hellogemini.inlineEdit", () =>
      runInlineEdit(sidecar, diffManager, toolHost, () => chatProvider.getSelectedProviderAndModel(), checkpoints)
    ),
    vscode.commands.registerCommand("hellogemini.applyDiff", (uri?: vscode.Uri) => diffManager.applyDiff(uri)),
    vscode.commands.registerCommand("hellogemini.rejectDiff", (uri?: vscode.Uri) => diffManager.rejectDiff(uri)),
    vscode.commands.registerCommand("hellogemini.undoLastAgentEdit", () => chatProvider.undoLastAgentChange()),
    vscode.commands.registerCommand("hellogemini.compactContext", () => chatProvider.compactContext()),
    vscode.commands.registerCommand("hellogemini.toggleInlineCompletions", async () => {
      const cfg = vscode.workspace.getConfiguration("hellogemini");
      const cur = cfg.get<boolean>("inlineCompletions", true);
      await cfg.update("inlineCompletions", !cur, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(`HelloGemini Tab Autocomplete: ${!cur ? "Enabled" : "Disabled"}`);
    }),
    vscode.commands.registerCommand("hellogemini.setApiKey", async () => {
      const changed = await secretManager.promptAndSetKey();
      if (changed) {
        try {
          await sidecar.pushRuntimeEnv();
          await chatProvider.refreshHydration();
          vscode.window.showInformationMessage("HelloGemini API key updated in SecretStorage.");
        } catch (err) {
          vscode.window.showErrorMessage(`Sidecar update failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }),
    vscode.commands.registerCommand("hellogemini.clearApiKeys", async () => {
      const confirm = await vscode.window.showWarningMessage(
        "Remove all HelloGemini API keys from VS Code SecretStorage?",
        { modal: true },
        "Clear Keys"
      );
      if (confirm !== "Clear Keys") return;
      await secretManager.clearAllKeys();
      try {
        await sidecar.pushRuntimeEnv();
        await chatProvider.refreshHydration();
      } catch {
        // Ignore if sidecar not started yet
      }
      vscode.window.showInformationMessage("Cleared HelloGemini API keys from SecretStorage.");
    }),
    vscode.commands.registerCommand("hellogemini.restartSidecar", async () => {
      try {
        const port = await sidecar.restart();
        await chatProvider.refreshHydration();
        vscode.window.showInformationMessage(`HelloGemini Python sidecar restarted on 127.0.0.1:${port}`);
      } catch (err) {
        vscode.window.showErrorMessage(`Restart failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void sidecar.syncWorkspace();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("hellogemini")) {
        const runtimeKeys = [
          "hellogemini.openrouterBaseUrl",
          "hellogemini.lmstudioBaseUrl",
          "hellogemini.ollamaBaseUrl",
          "hellogemini.customBaseUrl",
          "hellogemini.customModel",
          "hellogemini.pythonPath",
        ];
        if (runtimeKeys.some((k) => e.affectsConfiguration(k))) {
          void sidecar.pushRuntimeEnv().then(() => chatProvider.refreshProvidersOnly()).catch(() => {});
        }
      }
    })
  );

  void sidecar.ensureStarted().catch((err) => {
    output.appendLine(`[ext] Initial sidecar start failed: ${err instanceof Error ? err.message : String(err)}`);
  });

  if (!context.globalState.get<boolean>("hellogemini.openedDefaultSidebar")) {
    await context.globalState.update("hellogemini.openedDefaultSidebar", true);
    setTimeout(() => {
      void chatProvider.openPanel();
    }, 900);
  }
}

export function deactivate(): void {
  sidecarRef?.dispose();
  sidecarRef = null;
}
