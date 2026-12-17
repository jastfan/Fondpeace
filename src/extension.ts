import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { ChatViewProvider } from "./chatViewProvider";
import { CheckpointManager } from "./checkpointStore";
import { DIFF_SCHEME, DiffManager } from "./diffManager";
import { runInlineEdit } from "./inlineEdit";
import { FondPeaceInlineCompletionProvider } from "./inlineCompletion";
import { LauncherViewProvider } from "./launcherViewProvider";
import { NextEditProvider } from "./nextEditProvider";
import { SecretManager } from "./secrets";
import { readFeatureFlags, resolveSidecarScript, SidecarClient } from "./sidecarClient";
import { StatusBarManager } from "./statusBarManager";
import { StudioPanels } from "./studioPanels";
import { VscodeToolHost } from "./vscodeTools";

let sidecarRef: SidecarClient | null = null;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel("FondPeace");
  output.appendLine(`[ext] Activating FondPeace (sidecar path: ${resolveSidecarScript()})`);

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
  const nextEditProvider = new NextEditProvider(sidecar, () => chatProvider.getSelectedProviderAndModel(), output);
  const statusBar = new StatusBarManager();
  let lastSidecarStatus = "starting";
  let lastSidecarPort: number | undefined;
  const getLauncherState = () => {
    const snap = chatProvider.getStateSnapshot();
    const cfgNow = vscode.workspace.getConfiguration("fondpeace");
    return {
      mode: snap.mode,
      role: snap.role,
      provider: snap.provider,
      model: snap.model,
      sidecarStatus: lastSidecarStatus,
      port: lastSidecarPort,
      trusted: vscode.workspace.isTrusted,
      inlineCompletions: cfgNow.get<boolean>("inlineCompletions", true),
      nativeTools: cfgNow.get<boolean>("nativeTools", false),
      agentsDir: snap.agentsDir,
      roles: snap.roles,
    };
  };
  const launcherProvider = new LauncherViewProvider(getLauncherState, async (action, payload) => {
    if (action === "openChat") {
      await vscode.commands.executeCommand("fondpeace.openChat");
    } else if (action === "openAgentWorkspace") {
      await vscode.commands.executeCommand("fondpeace.openAgentWorkspace");
    } else if (action === "openModelHub") {
      await vscode.commands.executeCommand("fondpeace.openModelHub");
    } else if (action === "setApiKey") {
      await vscode.commands.executeCommand("fondpeace.setApiKey");
    } else if (action === "openSettingsCenter") {
      await vscode.commands.executeCommand("fondpeace.openSettingsCenter");
    } else if (action === "openExtensionListing") {
      await vscode.commands.executeCommand("fondpeace.openExtensionListing");
    } else if (action === "openAgentsFolder") {
      await vscode.commands.executeCommand("fondpeace.openAgentsFolder");
    } else if (action === "openGitHubScout") {
      await vscode.commands.executeCommand("fondpeace.openGitHubScout");
    } else if (action === "openManagerBrief") {
      await vscode.commands.executeCommand("fondpeace.openManagerBrief");
    } else if (action === "openQuickMenu") {
      await vscode.commands.executeCommand("fondpeace.openQuickMenu");
    } else if (action === "launchRole") {
      await chatProvider.launchRole(String(payload?.role || "coder"), String(payload?.starter || ""));
    }
  });
  const studioPanels = new StudioPanels(
    secretManager,
    async () => {
      const snap = chatProvider.getStateSnapshot();
      const keyStatus = await secretManager.getKeyStatusForUi();
      const cfg = vscode.workspace.getConfiguration("fondpeace");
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
        theme: wbCfg.get<string>("colorTheme", "FondPeace Dark") || "FondPeace Dark",
        trusted: vscode.workspace.isTrusted,
        hasFolder: Boolean(vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0),
        hasAnyKeyOrLocal: keyStatus.some((k) => k.set) || snap.provider === "ollama" || snap.provider === "lmstudio",
        rulesFiles: snap.rulesFiles,
        features: readFeatureFlags(),
        keyStatus: keyStatus.map((k) => ({
          providerId: k.providerId,
          label: k.label,
          envVar: k.envVar,
          configured: k.set,
          masked: k.masked,
        })),
      };
    },
    async (action, payload) => {
      if (action === "toggleApprovalPolicy") {
        await vscode.commands.executeCommand("fondpeace.toggleApprovalMode");
      } else if (action === "setApprovalPolicy" && payload?.policy) {
        const pol = String(payload.policy);
        if (["manual-writes", "auto-safe", "manual-all"].includes(pol)) {
          await vscode.workspace.getConfiguration("fondpeace").update("approvalPolicy", pol, vscode.ConfigurationTarget.Global);
          statusBar.update({ approvalPolicy: pol });
          if (vscode.workspace.isTrusted && sidecar.getPort()) {
            const hMode = pol === "manual-all" ? "ask-every" : (pol === "auto-safe" ? "auto-safe" : "auto-read");
            await sidecar.request("POST", "/api/hooks", { approval_mode: hMode }).catch(() => {});
          }
          await chatProvider.refreshHydration();
        }
      } else if (action === "toggleFeature" && payload?.feature) {
        const key = String(payload.feature);
        const cfg = vscode.workspace.getConfiguration("fondpeace");
        const cur = cfg.get<boolean>(`features.${key}`, true);
        await cfg.update(`features.${key}`, !cur, vscode.ConfigurationTarget.Global);
        if (sidecar.getPort()) {
          await sidecar.request("POST", "/api/settings", { features: readFeatureFlags() }).catch(() => {});
        }
        await chatProvider.refreshHydration();
      } else if (action === "toggleInlineCompletions") {
        await vscode.commands.executeCommand("fondpeace.toggleInlineCompletions");
      } else if (action === "toggleNativeTools") {
        const cfg = vscode.workspace.getConfiguration("fondpeace");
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
    nextEditProvider,
    statusBar,
    studioPanels,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffManager),
    vscode.window.registerWebviewViewProvider(LauncherViewProvider.viewId, launcherProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, chatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.languages.registerInlineCompletionItemProvider(
      { pattern: "**" },
      new FondPeaceInlineCompletionProvider(sidecar, () => chatProvider.getSelectedProviderAndModel())
    )
  );

  statusBar.update(chatProvider.getStateSnapshot());
  chatProvider.onStateChanged((snap) => {
    statusBar.update(snap);
    launcherProvider.refresh();
    void studioPanels.refreshOpenPanels();
  });

  sidecar.onStatusChanged((st) => {
    lastSidecarStatus = st.status;
    lastSidecarPort = st.port;
    statusBar.update({
      sidecarStatus: st.status,
      port: st.port,
      pid: st.pid,
    });
    launcherProvider.refresh();
  });

  context.subscriptions.push(
    vscode.commands.registerCommand("fondpeace.openChat", () => chatProvider.openPanel()),
    vscode.commands.registerCommand("fondpeace.openGitHubScout", () => chatProvider.openTab("scout")),
    vscode.commands.registerCommand("fondpeace.openManagerBrief", () =>
      chatProvider.launchRole("assistant", "Prepare an executive briefing across my workspace, git changes, .agent_logs, and latest GitHub Scout discoveries.")
    ),
    vscode.commands.registerCommand("fondpeace.openQuickMenu", async () => {
      const picks = [
        { label: "$(sparkle) Open FondPeace Chat", description: "Right Sidebar · Ctrl+L", cmd: "fondpeace.openChat" },
        { label: "$(window) Open Full Agent Workspace", description: "Multi-pane Tab · Ctrl+I", cmd: "fondpeace.openAgentWorkspace" },
        { label: "$(briefcase) Manager & Assistant Briefing", description: "Launch Chief-of-Staff executive summary", cmd: "fondpeace.openManagerBrief" },
        { label: "$(telescope) GitHub & Repo Scout", description: "Scan AGENTS.md, configs & .env schemas (non-duplicate)", cmd: "fondpeace.openGitHubScout" },
        { label: "$(hubot) Switch Specialist Role / Mode", description: "20 agents including Manager, Assistant, Scout, UI, DevOps...", cmd: "fondpeace.selectModeQuick" },
        { label: "$(chip) Open Local Model Hub", description: "HF GGUF Search, README, Fit Check & LM Studio/Ollama · Ctrl+Shift+M", cmd: "fondpeace.openModelHub" },
        { label: "$(folder-library) Open Desktop 'FondPeace' Agents Folder", description: "Add/Edit global JSON agents + README & Rules Guide", cmd: "fondpeace.openAgentsFolder" },
        { label: "$(shield) Cycle Approvals Policy", description: "Guarded / Auto-Safe / Strict (deletes & risky commands always confirm)", cmd: "fondpeace.toggleApprovalMode" },
        { label: "$(gear) Open FondPeace Control Center", description: "API Keys, Feature Flags, Themes & Local Access", cmd: "fondpeace.openSettingsCenter" },
      ];
      const chosen = await vscode.window.showQuickPick(picks, { placeHolder: "FondPeace Quick Hub — Jump to any AI tool or panel" });
      if (chosen) {
        await vscode.commands.executeCommand(chosen.cmd);
      }
    }),
    vscode.commands.registerCommand("fondpeace.openAgentsFolder", async () => {
      const snap = chatProvider.getStateSnapshot();
      const target = snap.agentsDir || path.join(os.homedir(), "Desktop", "FondPeace");
      try {
        await vscode.env.openExternal(vscode.Uri.file(target));
      } catch {
        await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(target));
      }
    }),
    vscode.commands.registerCommand("fondpeace.openExtensionListing", async () => {
      try {
        await vscode.commands.executeCommand("workbench.extensions.search", "@builtin fondpeace");
      } catch {
        await vscode.commands.executeCommand("workbench.view.extensions");
      }
    }),
    vscode.commands.registerCommand("fondpeace.launchRole", (role?: string, starter?: string) =>
      chatProvider.launchRole(String(role || "coder"), typeof starter === "string" ? starter : undefined)
    ),
    vscode.commands.registerCommand("fondpeace.openAgentWorkspace", () => chatProvider.openAgentWorkspace()),
    vscode.commands.registerCommand("fondpeace.openModelHub", () => chatProvider.openModelHub()),
    vscode.commands.registerCommand("fondpeace.openWelcome", () => studioPanels.openWelcome()),
    vscode.commands.registerCommand("fondpeace.openShortcuts", () => studioPanels.openShortcuts()),
    vscode.commands.registerCommand("fondpeace.openSettingsCenter", () => studioPanels.openSettingsCenter()),
    vscode.commands.registerCommand("fondpeace.selectModelQuick", () => chatProvider.selectModelQuickPick()),
    vscode.commands.registerCommand("fondpeace.selectModeQuick", () => chatProvider.selectModeAndRoleQuickPick()),
    vscode.commands.registerCommand("fondpeace.switchTheme", async () => {
      const picked = await vscode.window.showQuickPick(
        [
          { label: "FondPeace Dark", description: "Default deep slate & electric cyan palette" },
          { label: "FondPeace Light", description: "Crisp light surface & royal blue palette" },
          { label: "FondPeace High Contrast", description: "OLED black high-contrast accessibility theme" },
        ],
        { placeHolder: "Select FondPeace Studio Color Theme" }
      );
      if (picked) {
        await vscode.workspace.getConfiguration("workbench").update("colorTheme", picked.label, vscode.ConfigurationTarget.Global);
        void studioPanels.refreshOpenPanels();
      }
    }),
    vscode.commands.registerCommand("fondpeace.toggleApprovalMode", async () => {
      const cfg = vscode.workspace.getConfiguration("fondpeace");
      const cur = cfg.get<string>("approvalPolicy", "manual-writes");
      const order = ["manual-writes", "auto-safe", "manual-all"];
      const next = order[(order.indexOf(cur) + 1) % order.length];
      await cfg.update("approvalPolicy", next, vscode.ConfigurationTarget.Global);
      statusBar.update({ approvalPolicy: next });
      void studioPanels.refreshOpenPanels();
      if (vscode.workspace.isTrusted && sidecar.getPort()) {
        const hMode = next === "manual-all" ? "ask-every" : (next === "auto-safe" ? "auto-safe" : "auto-read");
        void sidecar.request("POST", "/api/hooks", { approval_mode: hMode }).catch(() => {});
      }
      await chatProvider.refreshHydration();
      vscode.window.showInformationMessage(
        next === "manual-all"
          ? "FondPeace Approvals: Strict (confirm reads, writes & commands)."
          : next === "auto-safe"
            ? "FondPeace Approvals: Auto-Safe (allowlisted safe commands auto-run; writes manual diff)."
            : "FondPeace Approvals: Guarded (reads auto; writes, deletes & commands manual diff)."
      );
    }),
    vscode.commands.registerCommand("fondpeace.acceptNextEdit", () => nextEditProvider.jumpAndApply()),
    vscode.commands.registerCommand("fondpeace.newChat", () => chatProvider.newChat()),
    vscode.commands.registerCommand("fondpeace.showLogs", () => output.show(true)),
    vscode.commands.registerCommand("fondpeace.inlineEdit", () =>
      runInlineEdit(sidecar, diffManager, toolHost, () => chatProvider.getSelectedProviderAndModel(), checkpoints)
    ),
    vscode.commands.registerCommand("fondpeace.applyDiff", (uri?: vscode.Uri) => diffManager.applyDiff(uri)),
    vscode.commands.registerCommand("fondpeace.rejectDiff", (uri?: vscode.Uri) => diffManager.rejectDiff(uri)),
    vscode.commands.registerCommand("fondpeace.undoLastAgentEdit", () => chatProvider.undoLastAgentChange()),
    vscode.commands.registerCommand("fondpeace.compactContext", () => chatProvider.compactContext()),
    vscode.commands.registerCommand("fondpeace.toggleInlineCompletions", async () => {
      const cfg = vscode.workspace.getConfiguration("fondpeace");
      const cur = cfg.get<boolean>("inlineCompletions", true);
      await cfg.update("inlineCompletions", !cur, vscode.ConfigurationTarget.Global);
      vscode.window.showInformationMessage(`FondPeace Tab Autocomplete: ${!cur ? "Enabled" : "Disabled"}`);
    }),
    vscode.commands.registerCommand("fondpeace.setApiKey", async () => {
      const changed = await secretManager.promptAndSetKey();
      if (changed) {
        try {
          await sidecar.pushRuntimeEnv();
          await chatProvider.refreshHydration();
          vscode.window.showInformationMessage("FondPeace API key updated in SecretStorage.");
        } catch (err) {
          vscode.window.showErrorMessage(`Sidecar update failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }),
    vscode.commands.registerCommand("fondpeace.clearApiKeys", async () => {
      const confirm = await vscode.window.showWarningMessage(
        "Remove all FondPeace API keys from Studio SecretStorage?",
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
      vscode.window.showInformationMessage("Cleared FondPeace API keys from SecretStorage.");
    }),
    vscode.commands.registerCommand("fondpeace.restartSidecar", async () => {
      try {
        const port = await sidecar.restart();
        await chatProvider.refreshHydration();
        vscode.window.showInformationMessage(`FondPeace Python sidecar restarted on 127.0.0.1:${port}`);
      } catch (err) {
        vscode.window.showErrorMessage(`Restart failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void sidecar.syncWorkspace();
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme !== "file" || !sidecar.getPort() || !readFeatureFlags().semanticIndexV2) return;
      const folder = vscode.workspace.getWorkspaceFolder(doc.uri) || vscode.workspace.workspaceFolders?.[0];
      if (!folder) return;
      const rel = path.relative(folder.uri.fsPath, doc.uri.fsPath).replace(/\\/g, "/");
      if (!rel || rel.startsWith("..") || rel.includes("/.git/") || rel.includes("/node_modules/")) return;
      void sidecar.request("POST", "/api/index/reindex", { path: rel }, 5000).catch(() => {});
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("workbench.colorTheme")) {
        void studioPanels.refreshOpenPanels();
      }
      if (e.affectsConfiguration("fondpeace")) {
        statusBar.update(chatProvider.getStateSnapshot());
        launcherProvider.refresh();
        void studioPanels.refreshOpenPanels();
        if (e.affectsConfiguration("fondpeace.features") && sidecar.getPort()) {
          void sidecar.request("POST", "/api/settings", { features: readFeatureFlags() }).catch(() => {});
        }
        if (e.affectsConfiguration("fondpeace.localAccessMode") && sidecar.getPort()) {
          const lm = vscode.workspace.getConfiguration("fondpeace").get<string>("localAccessMode", "local-read-auto");
          void sidecar.request("POST", "/api/local_access", { mode: lm }).catch(() => {});
        }
        const runtimeKeys = [
          "fondpeace.openrouterBaseUrl",
          "fondpeace.lmstudioBaseUrl",
          "fondpeace.ollamaBaseUrl",
          "fondpeace.customBaseUrl",
          "fondpeace.customModel",
          "fondpeace.pythonPath",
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

  const cfg = vscode.workspace.getConfiguration("fondpeace");
  const showWelcomeOnStartup = cfg.get<boolean>("showWelcomeOnStartup", true);
  if (!context.globalState.get<boolean>("fondpeace.openedDefaultSidebar")) {
    await context.globalState.update("fondpeace.openedDefaultSidebar", true);
    setTimeout(() => {
      void chatProvider.openPanel();
      if (showWelcomeOnStartup && (!vscode.workspace.workspaceFolders || !vscode.workspace.workspaceFolders.length)) {
        output.appendLine("[ext] Launching FondPeace Welcome & Onboarding tab");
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
