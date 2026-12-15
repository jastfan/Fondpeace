import * as vscode from "vscode";
import { ChatViewProvider } from "./chatViewProvider";
import { CheckpointManager } from "./checkpointStore";
import { DIFF_SCHEME, DiffManager } from "./diffManager";
import { runInlineEdit } from "./inlineEdit";
import { HelloGeminiInlineCompletionProvider } from "./inlineCompletion";
import { SecretManager } from "./secrets";
import { resolveSidecarScript, SidecarClient } from "./sidecarClient";
import { StatusBarManager } from "./statusBarManager";
import { StudioPanels } from "./studioPanels";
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
  const statusBar = new StatusBarManager();
  const studioPanels = new StudioPanels(
    secretManager,
    async () => {
      const snap = chatProvider.getStateSnapshot();
      const keyStatus = await secretManager.getKeyStatusForUi();
      const cfg = vscode.workspace.getConfiguration("hellogemini");
      const wbCfg = vscode.workspace.getConfiguration("workbench");
      return {
        mode: snap.mode,
        role: snap.role,
        provider: snap.provider,
        model: snap.model,
        inlineCompletions: cfg.get<boolean>("inlineCompletions", true),
        nativeTools: cfg.get<boolean>("nativeTools", false),
        approvalPolicy: snap.approvalPolicy,
        showWelcomeOnStartup: cfg.get<boolean>("showWelcomeOnStartup", true),
        theme: wbCfg.get<string>("colorTheme", "HelloGemini Dark") || "HelloGemini Dark",
        trusted: vscode.workspace.isTrusted,
        hasFolder: Boolean(vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0),
        hasAnyKeyOrLocal: keyStatus.some((k) => k.set) || snap.provider === "ollama" || snap.provider === "lmstudio",
        rulesFiles: snap.rulesFiles,
        keyStatus: keyStatus.map((k) => ({
          providerId: k.providerId,
          label: k.label,
          envVar: k.envVar,
          configured: k.set,
          masked: k.masked,
        })),
      };
    },
    async (action) => {
      if (action === "toggleApprovalPolicy") {
        await vscode.commands.executeCommand("hellogemini.toggleApprovalMode");
      } else if (action === "toggleInlineCompletions") {
        await vscode.commands.executeCommand("hellogemini.toggleInlineCompletions");
      } else if (action === "toggleNativeTools") {
        const cfg = vscode.workspace.getConfiguration("hellogemini");
        const cur = cfg.get<boolean>("nativeTools", false);
        await cfg.update("nativeTools", !cur, vscode.ConfigurationTarget.Global);
        await chatProvider.refreshHydration();
      }
    }
  );
  context.subscriptions.push(
    output,
    sidecar,
    diffManager,
    toolHost,
    statusBar,
    studioPanels,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffManager),
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, chatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.languages.registerInlineCompletionItemProvider(
      { pattern: "**" },
      new HelloGeminiInlineCompletionProvider(sidecar, () => chatProvider.getSelectedProviderAndModel())
    )
  );

  statusBar.update(chatProvider.getStateSnapshot());
  chatProvider.onStateChanged((snap) => {
    statusBar.update(snap);
    void studioPanels.refreshOpenPanels();
  });

  sidecar.onStatusChanged((st) => {
    statusBar.update({
      sidecarStatus: st.status,
      port: st.port,
      pid: st.pid,
    });
  });

  context.subscriptions.push(
    vscode.commands.registerCommand("hellogemini.openChat", () => chatProvider.openPanel()),
    vscode.commands.registerCommand("hellogemini.openAgentWorkspace", () => chatProvider.openAgentWorkspace()),
    vscode.commands.registerCommand("hellogemini.openModelHub", () => chatProvider.openModelHub()),
    vscode.commands.registerCommand("hellogemini.openWelcome", () => studioPanels.openWelcome()),
    vscode.commands.registerCommand("hellogemini.openShortcuts", () => studioPanels.openShortcuts()),
    vscode.commands.registerCommand("hellogemini.openSettingsCenter", () => studioPanels.openSettingsCenter()),
    vscode.commands.registerCommand("hellogemini.selectModelQuick", () => chatProvider.selectModelQuickPick()),
    vscode.commands.registerCommand("hellogemini.selectModeQuick", () => chatProvider.selectModeAndRoleQuickPick()),
    vscode.commands.registerCommand("hellogemini.switchTheme", async () => {
      const picked = await vscode.window.showQuickPick(
        [
          { label: "HelloGemini Dark", description: "Default deep slate & electric cyan palette" },
          { label: "HelloGemini Light", description: "Crisp light surface & royal blue palette" },
          { label: "HelloGemini High Contrast", description: "OLED black high-contrast accessibility theme" },
        ],
        { placeHolder: "Select HelloGemini Studio Color Theme" }
      );
      if (picked) {
        await vscode.workspace.getConfiguration("workbench").update("colorTheme", picked.label, vscode.ConfigurationTarget.Global);
        void studioPanels.refreshOpenPanels();
      }
    }),
    vscode.commands.registerCommand("hellogemini.toggleApprovalMode", async () => {
      const cfg = vscode.workspace.getConfiguration("hellogemini");
      const cur = cfg.get<string>("approvalPolicy", "manual-writes");
      const next = cur === "manual-all" ? "manual-writes" : "manual-all";
      await cfg.update("approvalPolicy", next, vscode.ConfigurationTarget.Global);
      statusBar.update({ approvalPolicy: next });
      void studioPanels.refreshOpenPanels();
      vscode.window.showInformationMessage(
        next === "manual-all"
          ? "HelloGemini Approvals: Strict (confirm reads, writes & commands)."
          : "HelloGemini Approvals: Guarded (reads auto; writes, deletes & commands manual diff)."
      );
    }),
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
        "Remove all HelloGemini API keys from Studio SecretStorage?",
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
      if (e.affectsConfiguration("workbench.colorTheme")) {
        void studioPanels.refreshOpenPanels();
      }
      if (e.affectsConfiguration("hellogemini")) {
        statusBar.update(chatProvider.getStateSnapshot());
        void studioPanels.refreshOpenPanels();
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

  const cfg = vscode.workspace.getConfiguration("hellogemini");
  const showWelcomeOnStartup = cfg.get<boolean>("showWelcomeOnStartup", true);
  if (!context.globalState.get<boolean>("hellogemini.openedDefaultSidebar")) {
    await context.globalState.update("hellogemini.openedDefaultSidebar", true);
    setTimeout(() => {
      void chatProvider.openPanel();
      if (showWelcomeOnStartup && (!vscode.workspace.workspaceFolders || !vscode.workspace.workspaceFolders.length)) {
        output.appendLine("[ext] Launching HelloGemini Welcome & Onboarding tab");
        void studioPanels.openWelcome().catch((err) => {
          output.appendLine(`[ext] openWelcome error: ${err instanceof Error ? err.message : String(err)}`);
        });
      }
    }, 900);
  }
}

export function deactivate(): void {
  sidecarRef?.dispose();
  sidecarRef = null;
}
