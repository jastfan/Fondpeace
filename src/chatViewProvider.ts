import * as crypto from "node:crypto";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { getChatWebviewHtml } from "./chatWebviewHtml";
import { CheckpointManager } from "./checkpointStore";
import { DiffManager } from "./diffManager";
import { SecretManager } from "./secrets";
import { AgentMode, AgentRole, normalizeRole, PastedBlockSummary, SessionStore } from "./sessionStore";
import { readFeatureFlags, SidecarClient, SidecarHealth } from "./sidecarClient";
import { VscodeToolHost } from "./vscodeTools";

interface ActiveEditorSummary {
  relPath: string;
  languageId: string;
  cursorLine: number;
  lineCount: number;
  selectionStartLine: number;
  selectionEndLine: number;
  hasSelection: boolean;
  excluded?: boolean;
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = "fondpeace.chatView";
  private view?: vscode.WebviewView;
  private workspacePanel?: vscode.WebviewPanel;
  private selectedProvider: string;
  private selectedModel = "auto";
  private selectedMode: AgentMode;
  private selectedRole: AgentRole;
  private readonly store: SessionStore;
  private activeTaskRunning = false;
  private cachedTokens = 0;
  private cachedCostUsd = 0;
  private cachedRulesFiles: string[] = [];
  private cachedRoles: Array<{ id: string; name: string; category?: string; access?: string; read_only?: boolean; cross_folder?: boolean; summary?: string; starter?: string }> = [];
  private cachedAgentsDir = path.join(os.homedir(), "Desktop", "FondPeace");
  private cachedAllowedFolders: string[] = [];
  private selDebounce?: NodeJS.Timeout;
  private readonly favStorageKey = "fondpeace.favoriteModels.v1";
  private readonly globalState: vscode.Memento;
  private readonly improveHistoryPath: string;
  private readonly onStateChangedEmitter = new vscode.EventEmitter<{
    mode: string;
    role: string;
    provider: string;
    model: string;
    tokens: number;
    approvalPolicy: string;
    rulesFiles: string[];
    agentsDir?: string;
    roles?: Array<{ id: string; name: string; access?: string; read_only?: boolean; cross_folder?: boolean; summary?: string; starter?: string }>;
  }>();
  public readonly onStateChanged = this.onStateChangedEmitter.event;

  constructor(
    context: vscode.ExtensionContext,
    private readonly secretManager: SecretManager,
    private readonly sidecar: SidecarClient,
    private readonly toolHost: VscodeToolHost,
    private readonly diffManager: DiffManager,
    private readonly checkpoints: CheckpointManager
  ) {
    this.globalState = context.globalState;
    fs.mkdirSync(context.globalStorageUri.fsPath, { recursive: true });
    this.improveHistoryPath = path.join(context.globalStorageUri.fsPath, "suggestion_history.json");
    const cfg = vscode.workspace.getConfiguration("fondpeace");
    this.selectedProvider = cfg.get<string>("defaultProvider", "lmstudio") || "lmstudio";
    const m = cfg.get<string>("defaultMode", "agent");
    this.selectedMode = m === "plan" || m === "ask" ? m : "agent";
    this.selectedRole = normalizeRole(cfg.get<string>("defaultRole", "coder"));

    const initWsPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
    this.store = new SessionStore(context.globalState, this.selectedProvider, this.selectedMode, context.workspaceState, initWsPath);
    const active = this.store.getActiveSession();
    if (active.items.length > 0) {
      this.selectedProvider = active.provider || this.selectedProvider;
      this.selectedModel = active.model || this.selectedModel;
      this.selectedMode = active.mode || this.selectedMode;
      this.selectedRole = normalizeRole(active.role || this.selectedRole);
    }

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

      if (evt.type === "task_started") {
        this.activeTaskRunning = true;
        const lbl = String(evt.data?.task || "Agent task").replace(/\s+/g, " ").trim().slice(0, 60);
        this.checkpoints.beginTask(lbl || "Agent task");
      } else if (evt.type === "done" || evt.type === "error" || evt.type === "task_finished") {
        this.activeTaskRunning = false;
        this.checkpoints.endTask();
      }

      this.recordSseEvent(evt.type, evt.data || {});
      this.post({ type: "sse", event: evt });
    });

    this.sidecar.onStatusChanged((st) => {
      if (st.status === "offline" || st.status === "error") {
        this.activeTaskRunning = false;
        this.checkpoints.endTask();
        this.toolHost.cancelAllPending();
      } else if (st.status === "ready") {
        void this.syncSidecarHistory();
      }
      this.post({ type: "status", ...st });
    });

    this.toolHost.onCardEvent((payload) => {
      if (payload?.card) {
        this.store.upsertCard(payload.card);
      }
      this.post(payload);
    });

    context.subscriptions.push(
      this.onStateChangedEmitter,
      this.diffManager.onDidChangePending((pendingDiffs) => {
        this.post({ type: "pendingDiffsUpdated", pendingDiffs });
      }),
      this.checkpoints.onDidChange((summary) => {
        this.post({
          type: "checkpointsUpdated",
          summary,
          checkpointsList: this.checkpoints.listCheckpoints(),
        });
      }),
      vscode.window.onDidChangeActiveTextEditor(() => this.pushActiveEditor()),
      vscode.window.onDidChangeTextEditorSelection(() => {
        if (this.selDebounce) clearTimeout(this.selDebounce);
        this.selDebounce = setTimeout(() => this.pushActiveEditor(), 180);
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        this.post({ type: "workspaceTrustChanged", trusted: true });
        this.emitStateChanged();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        const wsNow = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
        this.store.setCurrentWorkspacePath(wsNow);
        this.post({
          type: "sessionsUpdated",
          sessions: this.store.listSummaries(),
          currentWorkspace: wsNow ? { path: wsNow, name: path.basename(wsNow) } : null,
        });
      })
    );
  }

  private recordSseEvent(type: string, data: Record<string, unknown>): void {
    if (type === "step") {
      const action = String(data.action || "");
      if (action && action !== "done") {
        this.store.recordToolStep(action, String(data.target || ""), String(data.batch || ""));
      }
    } else if (type === "tool_result") {
      this.store.recordToolResult(String(data.action || ""), String(data.result || ""));
    } else if (type === "plan") {
      const steps = Array.isArray(data.steps) ? data.steps.map(String) : [];
      const files = Array.isArray(data.files) ? data.files.map(String) : [];
      this.store.recordPlan(String(data.goal || ""), steps, files);
    } else if (type === "done") {
      const metaParts = [data.provider ? String(data.provider) : "", data.model ? String(data.model) : ""];
      if (Array.isArray(data.edited) && data.edited.length > 0) {
        metaParts.push("edited: " + data.edited.map(String).join(", "));
      }
      if (typeof data.cost_usd === "number" && data.cost_usd > 0) {
        metaParts.push("$" + data.cost_usd.toFixed(4));
      }
      this.store.recordAssistantDone(String(data.message || ""), metaParts.filter(Boolean).join(" • "));
      const tu = data.token_usage as { total?: number } | undefined;
      if (tu && typeof tu.total === "number") {
        this.cachedTokens = tu.total;
      }
      if (typeof data.session_cost_usd === "number") {
        this.cachedCostUsd = data.session_cost_usd;
      } else if (typeof data.cost_usd === "number") {
        this.cachedCostUsd += data.cost_usd;
      }
      this.emitStateChanged();
    } else if (type === "error") {
      this.store.recordError(String(data.message || "Unknown sidecar error"));
    }
  }

  private async syncSidecarHistory(): Promise<void> {
    if (!this.sidecar.getPort() || this.activeTaskRunning) return;
    try {
      const active = this.store.getActiveSession();
      await this.sidecar.request("POST", "/api/history/restore", {
        history: active.sidecarHistory,
      }, 5000);
    } catch {
      // Ignore if sidecar busy/restarting
    }
  }

  getSelectedProviderAndModel(): { provider: string; model: string } {
    return {
      provider: this.selectedProvider || "lmstudio",
      model: this.selectedModel || "auto",
    };
  }

  getStateSnapshot(): {
    mode: string;
    role: string;
    provider: string;
    model: string;
    tokens: number;
    costUsd: number;
    approvalPolicy: string;
    rulesFiles: string[];
    agentsDir: string;
    roles: Array<{ id: string; name: string; category?: string; access?: string; read_only?: boolean; cross_folder?: boolean; summary?: string; starter?: string }>;
  } {
    const approvalPolicy = vscode.workspace.getConfiguration("fondpeace").get<string>("approvalPolicy", "manual-writes") || "manual-writes";
    return {
      mode: this.selectedMode,
      role: this.selectedRole,
      provider: this.selectedProvider,
      model: this.selectedModel,
      tokens: this.cachedTokens,
      costUsd: this.cachedCostUsd,
      approvalPolicy,
      rulesFiles: this.cachedRulesFiles.slice(),
      agentsDir: this.cachedAgentsDir,
      roles: this.cachedRoles.slice(),
    };
  }

  private emitStateChanged(): void {
    this.onStateChangedEmitter.fire(this.getStateSnapshot());
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
    };

    const nonce = crypto.randomBytes(16).toString("hex");
    webviewView.webview.html = getChatWebviewHtml(nonce, this.selectedProvider, this.selectedMode, this.selectedRole, "sidebar");

    webviewView.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });
  }

  async openAgentWorkspace(initialTab?: "chat" | "models" | "explore" | "improve"): Promise<void> {
    if (this.workspacePanel) {
      this.workspacePanel.reveal(vscode.ViewColumn.One);
      await this.refreshHydration();
      if (initialTab) {
        this.post({ type: "switchTab", tab: initialTab });
      }
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "fondpeace.agentWorkspace",
      "FondPeace: Agent Workspace",
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    this.workspacePanel = panel;
    const nonce = crypto.randomBytes(16).toString("hex");
    panel.webview.html = getChatWebviewHtml(nonce, this.selectedProvider, this.selectedMode, this.selectedRole, "workspace");
    panel.onDidDispose(() => {
      if (this.workspacePanel === panel) {
        this.workspacePanel = undefined;
      }
    });
    panel.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });
    if (initialTab) {
      setTimeout(() => this.post({ type: "switchTab", tab: initialTab }), 250);
    }
  }

  async openTab(tab: "chat" | "scout" | "models" | "explore" | "improve"): Promise<void> {
    if (this.workspacePanel) {
      this.workspacePanel.reveal(vscode.ViewColumn.One);
    } else {
      await this.openPanel();
    }
    this.post({ type: "switchTab", tab });
  }

  async openModelHub(): Promise<void> {
    await this.openTab("models");
  }

  async selectModeAndRoleQuickPick(): Promise<void> {
    if (this.activeTaskRunning) {
      void vscode.window.showWarningMessage("Wait for active task to finish before changing mode/role.");
      return;
    }
    const rolePicks: Array<{ label: string; description: string; kindType: "mode" | "role"; value: string }> = (this.cachedRoles.length
      ? this.cachedRoles.map((r) => ({
          label: `Role: ${r.name}`,
          description: r.summary || r.access || "",
          kindType: "role" as const,
          value: r.id,
        }))
      : [
          { label: "Role: Manager (Coordinator)", description: "Orchestrates phases, specialists & cross-folder access", kindType: "role" as const, value: "manager" },
          { label: "Role: Coder", description: "Autonomous coder & minimal diffs", kindType: "role" as const, value: "coder" },
          { label: "Role: Cross-Folder Navigator", description: "Access & compare external local folders", kindType: "role" as const, value: "cross_folder" },
          { label: "Role: Web Scraper", description: "Structured HTML/table/link/JSON-LD extraction", kindType: "role" as const, value: "scraper" },
          { label: "Role: Architect (RO)", description: "Read-only system architecture & boundaries", kindType: "role" as const, value: "architect" },
          { label: "Role: Debugger", description: "Diagnostics & root-cause bug fixer", kindType: "role" as const, value: "debugger" },
          { label: "Role: Refactorer", description: "Clean-code refactor & helper extraction", kindType: "role" as const, value: "refactorer" },
          { label: "Role: Tester", description: "Targeted unit & integration test engineer", kindType: "role" as const, value: "tester" },
          { label: "Role: Reviewer (RO)", description: "Read-only diff/code/security reviewer", kindType: "role" as const, value: "reviewer" },
          { label: "Role: Security Auditor (RO)", description: "Read-only secrets, injection & path safety audit", kindType: "role" as const, value: "security" },
          { label: "Role: Researcher (RO)", description: "Read-only codebase researcher", kindType: "role" as const, value: "researcher" },
          { label: "Role: Planner (RO)", description: "Read-only step-by-step roadmap planner", kindType: "role" as const, value: "planner" },
          { label: "Role: Docs & Reporter", description: "Grounded docs, API guides & Markdown reports", kindType: "role" as const, value: "docs" },
          { label: "Role: Self-Improver", description: "Audit logs & propose approval-only .fondpeace/rules.md", kindType: "role" as const, value: "improver" },
        ]);
    const picks: Array<{ label: string; description: string; kindType: "mode" | "role"; value: string }> = [
      { label: "Mode: Agent", description: "Autonomous Studio tools + diff approval cards", kindType: "mode", value: "agent" },
      { label: "Mode: Plan (Read-Only)", description: "Read-only exploration & roadmap + handoff button", kindType: "mode", value: "plan" },
      { label: "Mode: Ask (Q&A)", description: "Direct streaming Q&A + Smart Apply Diff on code blocks", kindType: "mode", value: "ask" },
      ...rolePicks,
    ];
    const picked = await vscode.window.showQuickPick(picks, { placeHolder: "Select FondPeace Mode or Specialist Role" });
    if (!picked) return;
    if (picked.kindType === "mode") {
      this.selectedMode = picked.value as AgentMode;
      await vscode.workspace.getConfiguration("fondpeace").update("defaultMode", this.selectedMode, vscode.ConfigurationTarget.Global);
    } else {
      this.selectedRole = normalizeRole(picked.value);
      await vscode.workspace.getConfiguration("fondpeace").update("defaultRole", this.selectedRole, vscode.ConfigurationTarget.Global);
    }
    this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
    try {
      await this.sidecar.request("POST", "/api/settings", { mode: this.selectedMode, role: this.selectedRole });
    } catch {
      // Ignore offline
    }
    this.emitStateChanged();
    await this.refreshHydration();
  }

  async selectModelQuickPick(): Promise<void> {
    if (this.activeTaskRunning) {
      void vscode.window.showWarningMessage("Wait for active task to finish before switching model.");
      return;
    }
    const picks: Array<{ label: string; description: string; provider?: string; model?: string; action?: string }> = [
      { label: "$(hubot) Open Local Model Hub (Discover & Fit Check)...", description: "Hugging Face GGUF search, Ollama/LM Studio control", action: "hub" },
    ];
    try {
      const health = await this.sidecar.request<SidecarHealth>("GET", "/api/health", undefined, 5000);
      for (const p of health.providers || []) {
        const models = Array.from(new Set([...(p.smart_models || []), ...(p.fast_models || [])]));
        picks.push({
          label: `${p.name} — auto`,
          description: p.ready ? "Ready" : "Needs key / server",
          provider: p.id,
          model: "auto",
        });
        for (const m of models.slice(0, 6)) {
          picks.push({
            label: `${p.id}: ${m}`,
            description: p.ready ? "Available" : "Configure key/server",
            provider: p.id,
            model: m,
          });
        }
      }
    } catch {
      // Keep Hub action if sidecar unavailable
    }
    const picked = await vscode.window.showQuickPick(picks, { placeHolder: "Select Active Provider / Model or Open Model Hub" });
    if (!picked) return;
    if (picked.action === "hub") {
      await this.openModelHub();
      return;
    }
    if (picked.provider) {
      this.selectedProvider = picked.provider;
      this.selectedModel = picked.model || "auto";
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      await vscode.workspace.getConfiguration("fondpeace").update("defaultProvider", this.selectedProvider, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { provider: this.selectedProvider });
      } catch {
        // Ignore offline
      }
      this.emitStateChanged();
      await this.refreshHydration();
    }
  }

  async launchRole(role: string, starterPrompt?: string): Promise<void> {
    this.selectedRole = normalizeRole(role);
    this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
    await vscode.workspace.getConfiguration("fondpeace").update("defaultRole", this.selectedRole, vscode.ConfigurationTarget.Global);
    try {
      await this.sidecar.request("POST", "/api/settings", { role: this.selectedRole });
    } catch {
      // Ignore offline
    }
    this.emitStateChanged();
    await this.openPanel();
    await this.refreshHydration();
    this.post({
      type: "roleLaunchReady",
      role: this.selectedRole,
      starter: starterPrompt || "",
    });
  }

  async openPanel(): Promise<void> {
    try {
      await vscode.commands.executeCommand("workbench.action.focusAuxiliaryBar");
    } catch {
      // Ignore if host version lacks auxiliary bar command
    }
    try {
      await vscode.commands.executeCommand("fondpeace.chatView.focus");
    } catch {
      await vscode.commands.executeCommand("workbench.view.extension.fondpeace-chat");
    }
  }

  async newChat(): Promise<void> {
    this.toolHost.cancelAllPending();
    this.store.startNewSession(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
    try {
      await this.sidecar.request("POST", "/api/chat/new", {});
    } catch (err) {
      this.sidecar.output.appendLine(`[chat] newChat failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.post({
      type: "resetChatUi",
      sessions: this.store.listSummaries(),
    });
  }

  private isSensitiveFile(relPath: string): boolean {
    const base = path.basename(relPath).toLowerCase();
    return (
      base === ".env" ||
      base.startsWith(".env.") ||
      base.endsWith(".pem") ||
      base.endsWith(".key") ||
      base.startsWith("id_rsa") ||
      base.includes("secret")
    );
  }

  private getActiveEditorPayload(includeBody: boolean): {
    summary: ActiveEditorSummary | null;
    context: Record<string, unknown> | null;
  } {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return { summary: null, context: null };
    const doc = editor.document;
    if (doc.uri.scheme !== "file" && doc.uri.scheme !== "untitled") {
      return { summary: null, context: null };
    }
    const root = this.toolHost.getWorkspaceRoot();
    let relPath = doc.uri.scheme === "untitled" ? doc.fileName : path.relative(root, doc.uri.fsPath).replace(/\\/g, "/");
    if (!relPath || relPath.startsWith("..")) {
      relPath = path.basename(doc.uri.fsPath || doc.fileName || "active-file");
    }
    const sel = editor.selection;
    const cursorLine = sel.active.line + 1;
    const selStart = sel.start.line + 1;
    const selEnd = sel.end.line + 1;
    const hasSelection = !sel.isEmpty;
    const excluded = this.isSensitiveFile(relPath);
    const summary: ActiveEditorSummary = {
      relPath,
      languageId: doc.languageId,
      cursorLine,
      lineCount: doc.lineCount,
      selectionStartLine: selStart,
      selectionEndLine: selEnd,
      hasSelection,
      excluded,
    };
    if (!includeBody || excluded) {
      return { summary, context: null };
    }
    let selectedText = "";
    let fileSnippet = "";
    let truncated = false;
    if (hasSelection) {
      const rawSel = doc.getText(sel);
      if (rawSel.length > 10000) {
        selectedText = rawSel.slice(0, 10000);
        truncated = true;
      } else {
        selectedText = rawSel;
      }
    } else if (doc.lineCount > 0) {
      const startIdx = Math.max(0, sel.active.line - 40);
      const endIdx = Math.min(doc.lineCount - 1, sel.active.line + 40);
      const endChar = doc.lineAt(endIdx).text.length;
      const slice = doc.getText(new vscode.Range(startIdx, 0, endIdx, endChar));
      if (slice.length > 8000) {
        fileSnippet = slice.slice(0, 8000);
        truncated = true;
      } else {
        fileSnippet = slice;
        if (startIdx > 0 || endIdx < doc.lineCount - 1) {
          truncated = true;
        }
      }
    }
    return {
      summary,
      context: {
        relPath,
        languageId: doc.languageId,
        cursorLine,
        lineCount: doc.lineCount,
        selectionStartLine: selStart,
        selectionEndLine: selEnd,
        selectedText,
        fileSnippet,
        truncated,
      },
    };
  }

  private pushActiveEditor(): void {
    const { summary } = this.getActiveEditorPayload(false);
    this.post({ type: "activeEditorUpdate", activeEditor: summary });
  }

  private async getMentionCandidates(queryRaw: string): Promise<Array<{ path: string; kind: "file" | "folder" | "context" }>> {
    const q = queryRaw.trim().toLowerCase().replace(/\\/g, "/");
    const items: Array<{ path: string; kind: "file" | "folder" | "context"; score: number }> = [];
    for (const ctxTag of ["codebase", "docs", "web", "diff", "problems", "git", "terminal"]) {
      if (!q || ctxTag.startsWith(q) || ctxTag.includes(q)) {
        items.push({ path: ctxTag, kind: "context", score: ctxTag.startsWith(q) ? 1 : 15 });
      }
    }
    const exclude = "**/{node_modules,.git,.venv,__pycache__,dist,out,build,.pytest_cache,.mypy_cache,.agent_logs}/**";
    const uris = await vscode.workspace.findFiles("**/*", exclude, 450);
    const root = this.toolHost.getWorkspaceRoot();
    const files: string[] = [];
    const folderSet = new Set<string>();
    for (const u of uris) {
      let rel = path.relative(root, u.fsPath).replace(/\\/g, "/");
      if (!rel || rel.startsWith("..")) continue;
      files.push(rel);
      const parts = rel.split("/");
      let acc = "";
      for (let i = 0; i < parts.length - 1; i++) {
        acc += parts[i] + "/";
        folderSet.add(acc);
      }
    }
    const scoreOf = (p: string, isFolder: boolean): number => {
      const lp = p.toLowerCase();
      if (!q) return (isFolder ? 0 : 10) + p.split("/").length * 2;
      if (lp === q || lp === q + "/") return 0;
      if (lp.startsWith(q)) return 10 + p.length;
      const base = path.basename(lp.replace(/\/$/, ""));
      if (base.startsWith(q)) return 25 + p.length;
      const idx = lp.indexOf(q);
      if (idx >= 0) return 50 + idx + p.length;
      return -1;
    };
    for (const f of folderSet) {
      const s = scoreOf(f, true);
      if (s >= 0) items.push({ path: f, kind: "folder", score: s });
    }
    for (const f of files) {
      const s = scoreOf(f, false);
      if (s >= 0) items.push({ path: f, kind: "file", score: s });
    }
    items.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
    return items.slice(0, 18).map(({ path: p, kind }) => ({ path: p, kind }));
  }

  private getFavorites(): string[] {
    const raw = this.globalState.get<string[]>(this.favStorageKey, []);
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string" && x.includes("::")) : [];
  }

  private async collectExtraMentions(promptText: string): Promise<Record<string, string>> {
    const extra: Record<string, string> = {};
    const root = this.toolHost.getWorkspaceRoot();
    if (/(?:^|\s)@problems\b/i.test(promptText)) {
      const diags = vscode.languages.getDiagnostics();
      const lines: string[] = [];
      for (const [uri, entries] of diags) {
        if (!entries.length || uri.scheme !== "file") continue;
        let rel = path.relative(root, uri.fsPath).replace(/\\/g, "/");
        if (rel.startsWith("..")) rel = path.basename(uri.fsPath);
        for (const d of entries.slice(0, 25)) {
          const sev = d.severity === vscode.DiagnosticSeverity.Error ? "ERROR"
            : d.severity === vscode.DiagnosticSeverity.Warning ? "WARN" : "INFO";
          lines.push(`${rel}:${d.range.start.line + 1}: [${sev}] ${d.message}`);
          if (lines.length >= 100) break;
        }
        if (lines.length >= 100) break;
      }
      extra.problems = lines.length ? lines.join("\n") : "No workspace diagnostics/problems found.";
    }
    if (/(?:^|\s)@(?:git|diff)\b/i.test(promptText)) {
      const runGit = (args: string[]) => new Promise<string>((resolve) => {
        execFile("git", args, { cwd: root, timeout: 8000, windowsHide: true }, (err, stdout, stderr) => {
          resolve(err ? "" : `${stdout || ""}${stderr || ""}`.trim());
        });
      });
      const [st, df, dfc, lg] = await Promise.all([
        runGit(["status", "--short"]),
        runGit(["diff"]),
        runGit(["diff", "--cached"]),
        runGit(["log", "-n", "5", "--oneline"]),
      ]);
      const combined = `STATUS:\n${st || "(clean)"}\n\nRECENT COMMITS:\n${lg || "(none)"}\n\nSTAGED DIFF:\n${dfc || "(none)"}\n\nUNSTAGED DIFF:\n${df || "(no unstaged diff)"}`;
      extra.git = combined;
      extra.diff = combined;
    }
    if (/(?:^|\s)@terminal\b/i.test(promptText)) {
      const lastTerm = this.toolHost.getLastTerminalContext();
      const activeTerm = vscode.window.activeTerminal;
      const activeInfo = activeTerm ? `Active IDE Terminal: ${activeTerm.name}` : "No active terminal open";
      extra.terminal = lastTerm ? `${activeInfo}\n\nLast captured agent terminal run:\n${lastTerm}` : `${activeInfo}\n(No captured agent terminal command output yet in this session.)`;
    }
    return extra;
  }

  async undoLastAgentChange(): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      this.post({ type: "chatError", message: "Restricted Mode: Undo is disabled in an untrusted workspace." });
      return;
    }
    if (this.activeTaskRunning) {
      this.post({ type: "chatError", message: "Stop active task before undoing edits." });
      return;
    }
    const res = await this.checkpoints.undoLast();
    this.post({
      type: "infoNotice",
      message: res.message,
      checkpoints: this.checkpoints.getSummary(),
    });
    if (res.ok) {
      const hist = this.loadSuggestionHistory();
      let changedHist = false;
      for (let i = hist.length - 1; i >= 0; i--) {
        if (hist[i].status === "applied" && res.restored.some((r) => r.includes(String(hist[i].targetPath || "")))) {
          hist[i] = { ...hist[i], status: "undone", undoneAt: Date.now() / 1000 };
          changedHist = true;
          break;
        }
      }
      if (changedHist) {
        this.saveSuggestionHistory(hist);
        this.post({ type: "improveHistoryUpdated", history: hist });
      }
      void vscode.window.showInformationMessage(res.message);
    } else {
      void vscode.window.showWarningMessage(res.message);
    }
  }

  private loadSuggestionHistory(): Array<Record<string, unknown>> {
    try {
      if (fs.existsSync(this.improveHistoryPath)) {
        const raw = JSON.parse(fs.readFileSync(this.improveHistoryPath, "utf8"));
        if (Array.isArray(raw)) return raw;
      }
    } catch {
      // Ignore malformed store
    }
    return [];
  }

  private saveSuggestionHistory(items: Array<Record<string, unknown>>): void {
    try {
      fs.writeFileSync(this.improveHistoryPath, JSON.stringify(items.slice(-50), null, 2), "utf8");
    } catch {
      // Ignore disk error
    }
  }

  async compactContext(): Promise<void> {
    if (this.activeTaskRunning) {
      this.post({ type: "chatError", message: "Wait for active task to finish before compacting." });
      return;
    }
    try {
      const res = await this.sidecar.request<{
        ok: boolean;
        compacted?: boolean;
        before_turns?: number;
        history_turns?: number;
        message?: string;
      }>("POST", "/api/compact", {}, 120000);
      this.post({
        type: "compactResult",
        compacted: Boolean(res.compacted),
        silentIfCompacted: true,
        message: res.message || (res.compacted
          ? `Compacted context: ${res.before_turns ?? "?"} -> ${res.history_turns ?? "?"} turns.`
          : `Context already compact (${res.history_turns ?? 0} turns).`),
      });
    } catch (err) {
      this.post({
        type: "compactResult",
        compacted: false,
        error: true,
        message: `Compact failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  async refreshProvidersOnly(): Promise<void> {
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
      this.cachedTokens = Number((health.token_usage as { total?: number } | undefined)?.total ?? this.cachedTokens ?? 0);
      this.cachedRulesFiles = Array.isArray(health.rules_files) ? health.rules_files : [];
      this.emitStateChanged();
      this.post({
        type: "providersUpdatedPatch",
        providers: health.providers || [],
        roles: health.roles || [],
        keyStatus,
        endpoints,
        tokenUsage: health.token_usage || null,
        checkpoints: this.checkpoints.getSummary(),
        checkpointsList: this.checkpoints.listCheckpoints(),
        pendingDiffs: this.diffManager.listPending(),
        rulesFiles: this.cachedRulesFiles,
        favorites: this.getFavorites(),
      });
    } catch (err) {
      this.sidecar.output.appendLine(`[chat] refreshProvidersOnly failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async refreshHydration(): Promise<void> {
    const active = this.store.getActiveSession();
    const sessions = this.store.listSummaries();
    const { summary: activeEditor } = this.getActiveEditorPayload(false);
    try {
      const health = await this.sidecar.request<SidecarHealth>("GET", "/api/health");
      const keyStatus = await this.secretManager.getKeyStatusForUi();
      const endpoints = this.secretManager.getEndpointEnv();
      await this.syncSidecarHistory();
      this.post({
        type: "status",
        status: "ready",
        port: this.sidecar.getPort(),
        pid: health.pid ?? this.sidecar.getPid(),
      });
      const hRec = health as unknown as Record<string, unknown>;
      this.cachedTokens = Number((health.token_usage as { total?: number } | undefined)?.total ?? this.cachedTokens ?? 0);
      this.cachedCostUsd = Number(hRec.cost_usd ?? this.cachedCostUsd ?? 0);
      this.cachedRulesFiles = Array.isArray(health.rules_files) ? health.rules_files : [];
      if (Array.isArray(health.roles) && health.roles.length) {
        this.cachedRoles = health.roles as typeof this.cachedRoles;
      }
      if (typeof hRec.agents_dir === "string" && hRec.agents_dir) {
        this.cachedAgentsDir = hRec.agents_dir;
      }
      if (Array.isArray(hRec.allowed_folders)) {
        this.cachedAllowedFolders = hRec.allowed_folders.map(String);
      }
      const wsPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
      this.emitStateChanged();
      this.post({
        type: "hydrate",
        providers: health.providers || [],
        roles: health.roles || [],
        agentsDir: this.cachedAgentsDir,
        allowedFolders: this.cachedAllowedFolders,
        localAccessMode: String(hRec.local_access_mode || vscode.workspace.getConfiguration("fondpeace").get<string>("localAccessMode", "local-read-auto")),
        scoutNewCount: Number(hRec.scout_new_count || 0),
        currentWorkspace: wsPath ? { path: wsPath, name: path.basename(wsPath) } : null,
        keyStatus,
        endpoints,
        tokenUsage: health.token_usage || null,
        costUsd: this.cachedCostUsd,
        features: readFeatureFlags(),
        ram: hRec.ram || null,
        indexStatus: hRec.index_status || null,
        hooksConfig: hRec.hooks || null,
        customCommands: hRec.commands || [],
        checkpoints: this.checkpoints.getSummary(),
        checkpointsList: this.checkpoints.listCheckpoints(),
        pendingDiffs: this.diffManager.listPending(),
        rulesFiles: this.cachedRulesFiles,
        favorites: this.getFavorites(),
        inlineCompletions: vscode.workspace.getConfiguration("fondpeace").get<boolean>("inlineCompletions", true),
        nativeTools: vscode.workspace.getConfiguration("fondpeace").get<boolean>("nativeTools", false),
        approvalPolicy: vscode.workspace.getConfiguration("fondpeace").get<string>("approvalPolicy", "manual-writes"),
        activeTheme: vscode.workspace.getConfiguration("workbench").get<string>("colorTheme", "FondPeace Dark"),
        workspaceTrusted: vscode.workspace.isTrusted,
        activeEditor,
        mode: this.selectedMode,
        role: this.selectedRole,
        provider: this.selectedProvider,
        model: this.selectedModel,
        activeSession: active,
        sessions,
      });
    } catch (err) {
      this.post({
        type: "status",
        status: "error",
        detail: err instanceof Error ? err.message : String(err),
      });
      this.post({
        type: "hydrate",
        providers: [],
        roles: [],
        keyStatus: await this.secretManager.getKeyStatusForUi(),
        endpoints: this.secretManager.getEndpointEnv(),
        tokenUsage: null,
        checkpoints: this.checkpoints.getSummary(),
        activeEditor,
        mode: this.selectedMode,
        role: this.selectedRole,
        provider: this.selectedProvider,
        model: this.selectedModel,
        activeSession: active,
        sessions,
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
      const typedText = String(msg.text || "").trim();
      const rawPasted = Array.isArray(msg.pastedBlocks) ? msg.pastedBlocks : [];
      const cleanPastedFull: Array<{ id: string; label: string; text: string; lines: number; bytes: number }> = rawPasted
        .filter((b: unknown): b is Record<string, unknown> => Boolean(b && typeof b === "object" && typeof (b as { text?: unknown }).text === "string"))
        .map((b, idx) => {
          const txt = String(b.text || "");
          const lines = Number(b.lines || (txt ? txt.split(/\r?\n/).length : 0));
          const bytes = Number(b.bytes || Buffer.byteLength(txt, "utf8"));
          return {
            id: String(b.id || `paste-${idx + 1}`),
            label: String(b.label || `Pasted Text #${idx + 1}`),
            text: txt,
            lines,
            bytes,
          };
        })
        .slice(0, 8);
      const pastedPayloadText = cleanPastedFull
        .map((b) => `[${b.label} · ${b.lines} lines · ${(b.bytes / 1024).toFixed(1)} KB]\n\`\`\`\n${b.text}\n\`\`\``)
        .join("\n\n");
      const text = [typedText, pastedPayloadText].filter(Boolean).join("\n\n").trim();
      const displayTitle = typedText || (cleanPastedFull[0] ? `${cleanPastedFull[0].label} (${cleanPastedFull[0].lines} lines)` : "Chat");
      const pastedSummaries: PastedBlockSummary[] = cleanPastedFull.map((b) => ({
        id: b.id,
        label: b.label,
        lines: b.lines,
        bytes: b.bytes,
        preview: b.text.slice(0, 320),
      }));

      const provider = String(msg.provider || this.selectedProvider || "lmstudio").trim();
      const model = String(msg.model || "auto").trim();
      const modeRaw = String(msg.mode || this.selectedMode || "agent").trim().toLowerCase();
      const mode: AgentMode = modeRaw === "plan" || modeRaw === "ask" ? modeRaw : "agent";
      const role = normalizeRole(String(msg.role || this.selectedRole || "coder"));
      const activeContextEnabled = msg.activeContextEnabled !== false;
      if (!text) return;

      this.selectedProvider = provider;
      this.selectedModel = model;
      this.selectedMode = mode;
      this.selectedRole = role;
      this.store.recordUserPrompt(text, mode, provider, model, role, displayTitle, pastedSummaries, typedText);
      this.post({ type: "sessionsUpdated", sessions: this.store.listSummaries() });

      const activePayload = activeContextEnabled ? this.getActiveEditorPayload(true).context : null;
      const extraMentions = await this.collectExtraMentions(text);
      const rawImgs = Array.isArray(msg.images) ? msg.images : [];
      const cleanImgs = rawImgs
        .filter((im: unknown): im is { mime: string; data_b64: string } =>
          Boolean(im && typeof im === "object" && typeof (im as { mime?: unknown }).mime === "string" && typeof (im as { data_b64?: unknown }).data_b64 === "string")
        )
        .slice(0, 3)
        .map((im) => ({ mime: im.mime, data_b64: im.data_b64 }));
      const nativeTools = vscode.workspace.getConfiguration("fondpeace").get<boolean>("nativeTools", false);
      this.activeTaskRunning = true;
      try {
        await this.sidecar.request("POST", "/api/task", {
          task: text,
          mode,
          role,
          provider,
          pin_model: model,
          auto_writes: false,
          native_tools: nativeTools,
          untrusted: !vscode.workspace.isTrusted,
          features: readFeatureFlags(),
          active_context: activePayload,
          extra_mentions: Object.keys(extraMentions).length ? extraMentions : undefined,
          images: cleanImgs.length ? cleanImgs : undefined,
        });
      } catch (err) {
        this.activeTaskRunning = false;
        this.checkpoints.endTask();
        const errMsg = err instanceof Error ? err.message : String(err);
        this.store.recordError(errMsg);
        this.post({
          type: "chatError",
          message: errMsg,
        });
      }
      return;
    }

    if (t === "requestMentions") {
      const query = String(msg.query || "");
      const items = await this.getMentionCandidates(query);
      this.post({ type: "mentionsResult", query, items });
      return;
    }

    if (t === "undoLastChange") {
      await this.undoLastAgentChange();
      return;
    }

    if (t === "compactChat") {
      await this.compactContext();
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

    if (t === "restoreSession") {
      const sid = String(msg.id || "").trim();
      const restored = this.store.selectSession(sid);
      if (!restored) return;
      this.toolHost.cancelAllPending();
      this.selectedMode = restored.mode;
      this.selectedRole = normalizeRole(restored.role);
      this.selectedProvider = restored.provider;
      this.selectedModel = restored.model;
      await this.syncSidecarHistory();
      this.post({
        type: "sessionRestored",
        session: restored,
        sessions: this.store.listSummaries(),
      });
      return;
    }

    if (t === "deleteSession") {
      const sid = String(msg.id || "").trim();
      const wasActive = sid === this.store.getActiveSession().id;
      const next = this.store.deleteSession(sid, this.selectedMode, this.selectedProvider);
      if (wasActive) {
        this.toolHost.cancelAllPending();
        await this.syncSidecarHistory();
        this.post({
          type: "sessionRestored",
          session: next,
          sessions: this.store.listSummaries(),
        });
      } else {
        this.post({ type: "sessionsUpdated", sessions: this.store.listSummaries() });
      }
      return;
    }

    if (t === "syncProviders") {
      const provider = typeof msg.provider === "string" ? msg.provider : undefined;
      this.post({ type: "providerSyncState", syncing: true, provider: provider || "all" });
      try {
        await this.sidecar.request("POST", "/api/providers/sync", provider ? { provider } : {}, 15000);
        await this.refreshProvidersOnly();
      } catch (err) {
        this.post({
          type: "chatError",
          message: `Sync failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        this.post({ type: "providerSyncState", syncing: false, provider: provider || "all" });
      }
      return;
    }

    if (t === "selectMode") {
      const m = String(msg.mode || "agent").trim().toLowerCase();
      this.selectedMode = m === "plan" || m === "ask" ? m : "agent";
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      await vscode.workspace.getConfiguration("fondpeace").update("defaultMode", this.selectedMode, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { mode: this.selectedMode });
      } catch {
        // Ignore if offline
      }
      this.emitStateChanged();
      return;
    }

    if (t === "selectRole") {
      this.selectedRole = normalizeRole(String(msg.role || "coder"));
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      await vscode.workspace.getConfiguration("fondpeace").update("defaultRole", this.selectedRole, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { role: this.selectedRole });
      } catch {
        // Ignore if offline
      }
      this.emitStateChanged();
      return;
    }

    if (t === "selectProvider") {
      const provider = String(msg.provider || "lmstudio");
      this.selectedProvider = provider;
      this.selectedModel = "auto";
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      await vscode.workspace.getConfiguration("fondpeace").update("defaultProvider", provider, vscode.ConfigurationTarget.Global);
      const needsSync = provider === "lmstudio" || provider === "ollama" || provider === "openrouter" || provider === "custom";
      if (needsSync && !this.activeTaskRunning) {
        this.post({ type: "providerSyncState", syncing: true, provider });
      }
      try {
        await this.sidecar.request("POST", "/api/settings", { provider });
        if (needsSync && !this.activeTaskRunning) {
          await this.sidecar.request("POST", "/api/providers/sync", { provider }, 4000);
          await this.refreshProvidersOnly();
        }
      } catch {
        // Ignore if offline
      } finally {
        if (needsSync) {
          this.post({ type: "providerSyncState", syncing: false, provider });
        }
        this.emitStateChanged();
      }
      return;
    }

    if (t === "selectModel") {
      this.selectedModel = String(msg.model || "auto");
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      this.emitStateChanged();
      return;
    }

    if (t === "saveApiKey") {
      const envVar = String(msg.envVar || "").trim();
      const val = String(msg.value || "").trim();
      if (!envVar || !val) return;
      await this.secretManager.setKey(envVar, val);
      await this.sidecar.pushRuntimeEnv();
      await this.refreshProvidersOnly();
      return;
    }

    if (t === "deleteApiKey") {
      const envVar = String(msg.envVar || "").trim();
      if (!envVar) return;
      await this.secretManager.deleteKey(envVar);
      await this.sidecar.pushRuntimeEnv();
      await this.refreshProvidersOnly();
      return;
    }

    if (t === "saveEndpoints") {
      this.post({ type: "providerSyncState", syncing: true, provider: "custom" });
      try {
        const cfg = vscode.workspace.getConfiguration("fondpeace");
        await cfg.update("openrouterBaseUrl", String(msg.openrouterBaseUrl || "https://openrouter.ai/api/v1"), vscode.ConfigurationTarget.Global);
        await cfg.update("lmstudioBaseUrl", String(msg.lmstudioBaseUrl || "http://localhost:1234"), vscode.ConfigurationTarget.Global);
        await cfg.update("ollamaBaseUrl", String(msg.ollamaBaseUrl || "http://localhost:11434"), vscode.ConfigurationTarget.Global);
        await cfg.update("customBaseUrl", String(msg.customBaseUrl || ""), vscode.ConfigurationTarget.Global);
        await cfg.update("customModel", String(msg.customModel || ""), vscode.ConfigurationTarget.Global);
        await this.sidecar.pushRuntimeEnv();
        await this.refreshProvidersOnly();
      } finally {
        this.post({ type: "providerSyncState", syncing: false, provider: "custom" });
      }
      return;
    }

    if (t === "hubStatus") {
      try {
        const data = await this.sidecar.request("GET", "/api/hub/status", undefined, 25000);
        this.post({ type: "hubStatusResult", data });
      } catch (err) {
        this.post({
          type: "hubStatusResult",
          data: { ok: false, error: err instanceof Error ? err.message : String(err) },
        });
      }
      return;
    }

    if (t === "hubSearch") {
      try {
        const q = encodeURIComponent(String(msg.query || ""));
        const fit = msg.fitOnly ? "1" : "0";
        const cap = encodeURIComponent(String(msg.cap || ""));
        const sort = encodeURIComponent(String(msg.sort || "downloads"));
        const data = await this.sidecar.request("GET", `/api/hub/search?q=${q}&fit=${fit}&cap=${cap}&sort=${sort}&limit=18`, undefined, 25000);
        this.post({ type: "hubSearchResult", data });
      } catch (err) {
        this.post({
          type: "hubSearchResult",
          data: { ok: false, error: err instanceof Error ? err.message : String(err), items: [] },
        });
      }
      return;
    }

    if (t === "hubDetail") {
      const repo = String(msg.repo || "").trim();
      try {
        const data = await this.sidecar.request("GET", `/api/hub/detail?repo=${encodeURIComponent(repo)}`, undefined, 30000);
        this.post({ type: "hubDetailResult", repo, data });
      } catch (err) {
        this.post({
          type: "hubDetailResult",
          repo,
          data: { ok: false, error: err instanceof Error ? err.message : String(err) },
        });
      }
      return;
    }

    if (t === "openAgentsFolder") {
      await vscode.commands.executeCommand("fondpeace.openAgentsFolder");
      return;
    }

    if (t === "openQuickMenu") {
      await vscode.commands.executeCommand("fondpeace.openQuickMenu");
      return;
    }

    if (t === "setLocalAccessMode") {
      const mode = String(msg.mode || "local-read-auto").trim();
      await vscode.workspace.getConfiguration("fondpeace").update("localAccessMode", mode, vscode.ConfigurationTarget.Global);
      try {
        const res = await this.sidecar.request<{ ok?: boolean; mode?: string }>("POST", "/api/local_access", { mode }, 6000);
        this.post({ type: "localAccessUpdated", mode: res.mode || mode });
      } catch {
        this.post({ type: "localAccessUpdated", mode });
      }
      return;
    }

    if (t === "scoutStatus") {
      try {
        const data = await this.sidecar.request("GET", "/api/scout/status", undefined, 10000);
        this.post({ type: "scoutStatusResult", data });
      } catch (err) {
        this.post({ type: "scoutStatusResult", data: { ok: false, error: err instanceof Error ? err.message : String(err), discoveries: [] } });
      }
      return;
    }

    if (t === "scoutScan") {
      try {
        const data = await this.sidecar.request("POST", "/api/scout/scan", {
          query: String(msg.query || ""),
          repo: String(msg.repo || ""),
          limit: Number(msg.limit || 5),
          force: Boolean(msg.force),
        }, 45000);
        this.post({ type: "scoutScanResult", data });
      } catch (err) {
        this.post({ type: "scoutScanResult", data: { ok: false, errors: [err instanceof Error ? err.message : String(err)] } });
      }
      return;
    }

    if (t === "scoutConfig") {
      try {
        const data = await this.sidecar.request("POST", "/api/scout/config", {
          watch_enabled: msg.watch_enabled,
          watch_interval_min: msg.watch_interval_min,
          queries: msg.queries,
          watch_repos: msg.watch_repos,
        }, 10000);
        this.post({ type: "scoutStatusResult", data });
      } catch {
        // Ignore offline errors
      }
      return;
    }

    if (t === "scoutDismiss") {
      try {
        const data = await this.sidecar.request("POST", "/api/scout/status", {
          id: String(msg.id || ""),
          status: String(msg.status || "reviewed"),
        }, 8000);
        this.post({ type: "scoutStatusResult", data });
      } catch {
        // Ignore offline errors
      }
      return;
    }

    if (t === "syncDesktopAgents") {
      try {
        const res = await this.sidecar.request<{
          ok?: boolean;
          agents_dir?: string;
          roles?: Array<{ id: string; name: string; category?: string; access?: string; read_only?: boolean; cross_folder?: boolean; summary?: string; starter?: string }>;
        }>("POST", "/api/agents/sync", {}, 8000);
        if (Array.isArray(res.roles)) this.cachedRoles = res.roles;
        if (res.agents_dir) this.cachedAgentsDir = res.agents_dir;
        this.emitStateChanged();
        await this.refreshHydration();
      } catch {
        // Ignore offline errors
      }
      return;
    }

    if (t === "openSessionFolder") {
      const fp = String(msg.path || "").trim();
      if (fp && fs.existsSync(fp)) {
        await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(fp), { forceNewWindow: false });
      } else {
        this.post({ type: "chatError", message: `Project folder not found on disk: ${fp || "(none)"}` });
      }
      return;
    }

    if (t === "addExternalFolder") {
      let folderPath = String(msg.folder || "").trim();
      if (!folderPath) {
        const picked = await vscode.window.showOpenDialog({
          canSelectFolders: true,
          canSelectFiles: false,
          canSelectMany: false,
          openLabel: "Allow Folder for Cross-Folder Agents",
        });
        if (!picked || !picked[0]) return;
        folderPath = picked[0].fsPath;
      }
      try {
        const res = await this.sidecar.request<{ ok?: boolean; folders?: string[]; folder?: string }>("POST", "/api/folders", { action: "add", folder: folderPath }, 8000);
        if (Array.isArray(res.folders)) {
          this.cachedAllowedFolders = res.folders;
          this.post({ type: "foldersUpdated", folders: res.folders });
        }
      } catch (err) {
        this.post({ type: "chatError", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "removeExternalFolder") {
      const folderPath = String(msg.folder || "").trim();
      if (!folderPath) return;
      try {
        const res = await this.sidecar.request<{ ok?: boolean; folders?: string[] }>("POST", "/api/folders", { action: "remove", folder: folderPath }, 8000);
        if (Array.isArray(res.folders)) {
          this.cachedAllowedFolders = res.folders;
          this.post({ type: "foldersUpdated", folders: res.folders });
        }
      } catch {
        // Ignore errors
      }
      return;
    }

    if (t === "hubFiles") {
      try {
        const repo = encodeURIComponent(String(msg.repo || ""));
        const data = await this.sidecar.request("GET", `/api/hub/files?repo=${repo}`, undefined, 25000);
        this.post({ type: "hubFilesResult", repo: msg.repo, data });
      } catch (err) {
        this.post({
          type: "hubFilesResult",
          repo: msg.repo,
          data: { ok: false, error: err instanceof Error ? err.message : String(err), files: [] },
        });
      }
      return;
    }

    if (t === "hubDownload") {
      try {
        const res = await this.sidecar.request("POST", "/api/hub/download", msg.payload || {}, 15000);
        this.post({ type: "hubDownloadStartResult", payload: msg.payload || {}, data: res });
      } catch (err) {
        this.post({
          type: "hubDownloadStartResult",
          payload: msg.payload || {},
          data: { ok: false, error: err instanceof Error ? err.message : String(err) },
        });
      }
      return;
    }

    if (t === "hubCancelDownload") {
      try {
        const res = await this.sidecar.request("POST", "/api/hub/cancel", { id: msg.id }, 10000);
        this.post({ type: "hubActionNotice", message: String(res.message || "Cancelled") });
      } catch {
        // Ignore
      }
      return;
    }

    if (t === "hubLoadModel") {
      try {
        const ep = msg.load ? "/api/hub/load" : "/api/hub/unload";
        const res = await this.sidecar.request<{ ok: boolean; message?: string }>("POST", ep, {
          backend: msg.backend,
          id: msg.id,
        }, 95000);
        this.post({ type: "hubActionNotice", ok: res.ok, message: res.message || "" });
        const statusData = await this.sidecar.request("GET", "/api/hub/status", undefined, 12000);
        this.post({ type: "hubStatusResult", data: statusData });
      } catch (err) {
        this.post({
          type: "hubActionNotice",
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (t === "hubDeleteModel") {
      const backend = String(msg.backend || "ollama").trim();
      const modelId = String(msg.id || "").trim();
      const sizeLabel = String(msg.sizeLabel || "").trim();
      if (!modelId) return;
      const res = await this.toolHost.promptDeleteModel(backend, modelId, sizeLabel);
      this.post({ type: "hubActionNotice", ok: res.ok, message: res.message });
      try {
        await this.sidecar.request("POST", "/api/providers/sync", { provider: backend }, 5000);
        await this.refreshProvidersOnly();
        const statusData = await this.sidecar.request("GET", "/api/hub/status", undefined, 12000);
        this.post({ type: "hubStatusResult", data: statusData });
      } catch {
        // Ignore offline errors
      }
      return;
    }

    if (t === "hubUseModel") {
      const backend = String(msg.backend || "ollama").trim();
      const modelId = String(msg.id || "").trim();
      if (!modelId) return;
      this.selectedProvider = backend;
      this.selectedModel = modelId;
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      await vscode.workspace.getConfiguration("fondpeace").update("defaultProvider", backend, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { provider: backend, pin_model: modelId });
        await this.sidecar.request("POST", "/api/providers/sync", { provider: backend }, 5000);
        await this.refreshProvidersOnly();
      } catch {
        // Ignore
      }
      this.post({ type: "hubModelSelected", provider: backend, model: modelId });
      return;
    }

    if (t === "openExternalUrl") {
      const rawUrl = String(msg.url || "").trim();
      if (/^https:\/\/(ollama\.com|lmstudio\.ai|huggingface\.co)\b/i.test(rawUrl)) {
        void vscode.env.openExternal(vscode.Uri.parse(rawUrl));
      }
      return;
    }

    if (t === "applyCodeBlock") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "chatError", message: "Restricted Mode: Apply Diff is disabled in an untrusted workspace. Trust this folder first." });
        return;
      }
      const code = String(msg.code || "");
      const hint = String(msg.hint || "");
      const lang = String(msg.lang || "");
      if (!code.trim()) return;
      const editor = vscode.window.activeTextEditor;
      const root = this.toolHost.getWorkspaceRoot();
      const openRel = (editor && editor.document.uri.scheme === "file")
        ? (path.relative(root, editor.document.uri.fsPath).replace(/\\/g, "/") || path.basename(editor.document.uri.fsPath))
        : "";
      try {
        const smartRes = await this.sidecar.request<{
          ok?: boolean;
          path?: string;
          method?: string;
          old_content?: string;
          new_content?: string;
          diff_text?: string;
          is_new?: boolean;
          error?: string;
        }>("POST", "/api/smart_apply", {
          path: openRel,
          snippet: code,
          hint,
          lang,
          provider: this.selectedProvider,
          pin_model: this.selectedModel,
          untrusted: !vscode.workspace.isTrusted,
        }, 25000);
        if (smartRes.ok && smartRes.path && smartRes.new_content !== undefined) {
          const { uri, rel } = this.toolHost.resolveSafeUri(smartRes.path);
          void this.toolHost.proposeSnippetDiff(
            uri,
            rel,
            smartRes.old_content || "",
            smartRes.new_content,
            `Smart Apply (${smartRes.method || "merge"}) to ${rel}`,
            Boolean(smartRes.is_new),
            smartRes.diff_text
          );
          return;
        }
        if (smartRes.error && /Restricted Mode|Protected source guard/i.test(smartRes.error)) {
          this.post({ type: "chatError", message: smartRes.error });
          return;
        }
      } catch {
        // Fall back cleanly to active-editor selection insert below
      }
      if (!editor || editor.document.uri.scheme !== "file") {
        this.post({ type: "chatError", message: "Open a workspace file (or include the target filename above the code block) before clicking Apply Diff." });
        return;
      }
      const doc = editor.document;
      const relPath = path.relative(root, doc.uri.fsPath).replace(/\\/g, "/") || path.basename(doc.uri.fsPath);
      const oldText = doc.getText();
      const sel = editor.selection;
      let newText: string;
      if (!sel.isEmpty) {
        const before = oldText.slice(0, doc.offsetAt(sel.start));
        const after = oldText.slice(doc.offsetAt(sel.end));
        newText = before + code + after;
      } else {
        const insertOff = doc.offsetAt(sel.active);
        const before = oldText.slice(0, insertOff);
        const after = oldText.slice(insertOff);
        const padLeft = before.length && !before.endsWith("\n") ? "\n" : "";
        const padRight = after.length && !code.endsWith("\n") ? "\n" : "";
        newText = before + padLeft + code + padRight + after;
      }
      void this.toolHost.proposeSnippetDiff(doc.uri, relPath, oldText, newText, `Apply code block to ${relPath}`);
      return;
    }

    if (t === "exploreSearch") {
      const kind = String(msg.kind || "symbols");
      const query = String(msg.query || "").trim();
      try {
        const url = kind === "codebase"
          ? `/api/codebase_search?q=${encodeURIComponent(query)}`
          : (kind === "text"
            ? `/api/search?q=${encodeURIComponent(query)}`
            : `/api/symbols?q=${encodeURIComponent(query)}`);
        const data = await this.sidecar.request("GET", url, undefined, 15000);
        this.post({ type: "exploreSearchResult", kind, query, data });
      } catch (err) {
        this.post({
          type: "exploreSearchResult",
          kind,
          query,
          data: { error: err instanceof Error ? err.message : String(err) },
        });
      }
      return;
    }

    if (t === "openFileLocation") {
      let rel = String(msg.path || "").trim();
      let line = Math.max(1, Number(msg.line || 1));
      const lnMatch = /^(.*?)(?::(\d+)|#L(\d+)(?:-L?\d+)?)$/i.exec(rel);
      if (lnMatch && lnMatch[1]) {
        rel = lnMatch[1];
        line = Math.max(1, Number(lnMatch[2] || lnMatch[3] || line));
      }
      if (!rel) return;
      try {
        const { uri } = this.toolHost.resolveSafeUri(rel, true, this.store.getKnownWorkspacePaths());
        const doc = await vscode.workspace.openTextDocument(uri);
        const ed = await vscode.window.showTextDocument(doc, { preview: false });
        const pos = new vscode.Position(Math.min(Math.max(0, line - 1), Math.max(0, doc.lineCount - 1)), 0);
        ed.selection = new vscode.Selection(pos, pos);
        ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
      } catch (err) {
        this.post({ type: "exploreNotice", message: `Open failed: ${err instanceof Error ? err.message : String(err)}` });
      }
      return;
    }

    if (t === "mcpList") {
      try {
        const data = await this.sidecar.request("GET", "/api/mcp", undefined, 10000);
        this.post({ type: "mcpListResult", data });
      } catch (err) {
        this.post({ type: "mcpListResult", data: { error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "mcpSave") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "mcpListResult", data: { error: "Restricted Mode: Saving .agent_mcp.json is disabled in an untrusted workspace." } });
        return;
      }
      const name = String(msg.name || "").trim();
      const command = String(msg.command || "").trim();
      const args = String(msg.args || "").trim();
      try {
        const res = await this.sidecar.request<{ ok?: boolean; output?: string; error?: string }>(
          "POST",
          "/api/mcp/save",
          { name, command, args },
          10000
        );
        this.post({ type: "mcpListResult", data: res, saved: true });
      } catch (err) {
        this.post({ type: "mcpListResult", data: { error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "toggleFavoriteModel") {
      const key = String(msg.key || "").trim();
      if (!key || !key.includes("::")) return;
      const cur = new Set(this.getFavorites());
      if (cur.has(key)) cur.delete(key);
      else cur.add(key);
      const next = Array.from(cur);
      await this.globalState.update(this.favStorageKey, next);
      this.post({ type: "favoritesUpdated", favorites: next });
      return;
    }

    if (t === "toggleInlineCompletions") {
      const cfg = vscode.workspace.getConfiguration("fondpeace");
      const cur = cfg.get<boolean>("inlineCompletions", true);
      await cfg.update("inlineCompletions", !cur, vscode.ConfigurationTarget.Global);
      this.post({ type: "inlineCompletionsState", enabled: !cur });
      return;
    }

    if (t === "toggleNativeTools") {
      const cfg = vscode.workspace.getConfiguration("fondpeace");
      const cur = cfg.get<boolean>("nativeTools", false);
      await cfg.update("nativeTools", !cur, vscode.ConfigurationTarget.Global);
      try {
        await this.sidecar.request("POST", "/api/settings", { native_tools: !cur });
      } catch {
        // Ignore offline
      }
      this.post({ type: "nativeToolsState", enabled: !cur });
      return;
    }

    if (t === "questionAnswer") {
      const qid = String(msg.id || "").trim();
      const answer = String(msg.answer || "").trim();
      if (!qid) return;
      try {
        await this.sidecar.request("POST", "/api/question/answer", { id: qid, answer }, 8000);
      } catch {
        // Ignore
      }
      return;
    }

    if (t === "startTeam") {
      const goal = String(msg.goal || "").trim();
      if (!goal) return;
      this.activeTaskRunning = true;
      this.store.recordUserPrompt(`/team ${goal}`, "agent", this.selectedProvider, this.selectedModel, "coder");
      try {
        await this.sidecar.request("POST", "/api/team", {
          goal,
          provider: this.selectedProvider,
          pin_model: this.selectedModel,
          untrusted: !vscode.workspace.isTrusted,
        }, 12000);
      } catch (err) {
        this.activeTaskRunning = false;
        this.post({ type: "chatError", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "implementWithCoder") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "chatError", message: "Restricted Mode: Coder implementation requires Workspace Trust. Trust this folder first." });
        return;
      }
      const planText = String(msg.planText || "").trim().slice(0, 12000);
      if (!planText) return;
      this.selectedMode = "agent";
      this.selectedRole = "coder";
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      this.post({ type: "handoffCoderReady", role: "coder", mode: "agent" });
      this.activeTaskRunning = true;
      const coderPrompt = `Implement the following verified plan/proposal accurately with minimal edits and verify before done:\n\n${planText}`;
      this.store.recordUserPrompt(coderPrompt.slice(0, 400), "agent", this.selectedProvider, this.selectedModel, "coder");
      try {
        const nativeTools = vscode.workspace.getConfiguration("fondpeace").get<boolean>("nativeTools", false);
        await this.sidecar.request("POST", "/api/task", {
          task: coderPrompt,
          mode: "agent",
          role: "coder",
          provider: this.selectedProvider,
          pin_model: this.selectedModel,
          auto_writes: false,
          native_tools: nativeTools,
          untrusted: false,
          features: readFeatureFlags(),
        });
      } catch (err) {
        this.activeTaskRunning = false;
        this.post({ type: "chatError", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "improveLoad") {
      const hist = this.loadSuggestionHistory();
      try {
        const data = await this.sidecar.request("POST", "/api/improve/analyze", { history: hist }, 12000);
        this.post({ type: "improveState", data, history: hist });
      } catch (err) {
        this.post({
          type: "improveState",
          data: { ok: false, error: err instanceof Error ? err.message : String(err) },
          history: hist,
        });
      }
      return;
    }

    if (t === "improveApproveSuggestion") {
      const sug = msg.suggestion as { id: string; category?: string; title: string; reason?: string; targetPath: string; proposedContent: string; diffText?: string } | undefined;
      if (!sug || !sug.targetPath) return;
      const res = await this.toolHost.proposeSuggestionDiff(sug);
      const hist = this.loadSuggestionHistory();
      hist.push({
        id: sug.id,
        category: sug.category || "rules.md",
        title: sug.title,
        reason: sug.reason || "",
        targetPath: sug.targetPath,
        status: res.status,
        ts: Date.now() / 1000,
      });
      this.saveSuggestionHistory(hist);
      try {
        const data = await this.sidecar.request("POST", "/api/improve/analyze", { history: hist }, 12000);
        this.post({ type: "improveState", data, history: hist, notice: res.message, noticeOk: res.ok, checkpoints: this.checkpoints.getSummary() });
      } catch {
        this.post({ type: "improveHistoryUpdated", history: hist, notice: res.message, noticeOk: res.ok, checkpoints: this.checkpoints.getSummary() });
      }
      return;
    }

    if (t === "improveAskChat") {
      this.selectedRole = "improver";
      if (this.selectedMode === "ask") this.selectedMode = "agent";
      this.store.updateActivePreferences(this.selectedMode, this.selectedProvider, this.selectedModel, this.selectedRole);
      try {
        await this.sidecar.request("POST", "/api/settings", { role: this.selectedRole, mode: this.selectedMode });
      } catch {
        // Ignore offline
      }
      this.post({ type: "improveChatReady", role: this.selectedRole, mode: this.selectedMode });
      return;
    }

    if (t === "studioAdvancedLoad") {
      try {
        const activeRel = this.getActiveEditorPayload(false).summary?.relPath || "";
        const [comp, idx, mems, hks, wts, arts, rules] = await Promise.all([
          this.sidecar.request("GET", "/api/composer/list", undefined, 5000).catch(() => ({ changesets: [] })),
          this.sidecar.request("GET", "/api/index/status", undefined, 5000).catch(() => ({ ok: false })),
          this.sidecar.request("GET", "/api/memories", undefined, 5000).catch(() => ({ memories: [] })),
          this.sidecar.request("GET", "/api/hooks", undefined, 5000).catch(() => ({ hooks: {} })),
          this.sidecar.request("GET", "/api/worktrees", undefined, 5000).catch(() => ({ jobs: [], ram: null })),
          this.sidecar.request("GET", "/api/artifacts", undefined, 5000).catch(() => ({ artifacts: [] })),
          this.sidecar.request("GET", `/api/rules?active=${encodeURIComponent(activeRel)}`, undefined, 5000).catch(() => ({ files: [] })),
        ]);
        this.post({ type: "studioAdvancedState", composer: comp, index: idx, memories: mems, hooks: hks, worktrees: wts, artifacts: arts, rules });
      } catch (err) {
        this.post({ type: "chatError", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "composerPropose") {
      try {
        const data = await this.sidecar.request<Record<string, unknown>>("POST", "/api/composer/propose", {
          goal: String(msg.goal || "Composer Multi-File Refactor"),
          edits: Array.isArray(msg.edits) ? msg.edits : [],
          shadow_verify: msg.shadow_verify !== false,
          check_command: String(msg.check_command || ""),
          untrusted: !vscode.workspace.isTrusted,
        }, 15000);
        this.post({ type: "composerState", activeChangeset: data.changeset || null });
      } catch (err) {
        this.post({ type: "composerState", error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "composerHunkDecision") {
      try {
        const data = await this.sidecar.request<Record<string, unknown>>("POST", "/api/composer/hunk", {
          id: String(msg.id || ""),
          path: String(msg.path || ""),
          hunk_id: String(msg.hunk_id || ""),
          status: String(msg.status || "accepted"),
        }, 8000);
        this.post({ type: "composerState", activeChangeset: data.changeset || null });
      } catch (err) {
        this.post({ type: "composerState", error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "composerShadowVerify") {
      try {
        const data = await this.sidecar.request<Record<string, unknown>>("POST", "/api/composer/shadow_verify", {
          id: String(msg.id || ""),
          check_command: String(msg.check_command || ""),
          untrusted: !vscode.workspace.isTrusted,
        }, 30000);
        this.post({ type: "composerState", activeChangeset: data.changeset || null, shadow: data.shadow || null });
      } catch (err) {
        this.post({ type: "composerState", error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "composerApply") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "composerState", error: "Restricted Mode: Apply requires Workspace Trust." });
        return;
      }
      const cid = String(msg.id || "");
      try {
        const listRes = await this.sidecar.request<{ changesets?: Array<Record<string, unknown>> }>("GET", "/api/composer/list", undefined, 5000);
        const cs = (listRes.changesets || []).find((c) => String(c.id || "") === cid) as {
          goal?: string;
          files?: Array<{ path: string; is_new?: boolean; old_content?: string }>;
        } | undefined;
        if (cs && Array.isArray(cs.files)) {
          this.checkpoints.beginTask(`Composer: ${cs.goal || cid}`);
          for (const f of cs.files) {
            this.checkpoints.recordBeforeWrite(f.path, !f.is_new, String(f.old_content || ""));
          }
        }
        const applyRes = await this.sidecar.request<Record<string, unknown>>("POST", "/api/composer/apply", {
          id: cid,
          untrusted: false,
        }, 20000);
        this.checkpoints.endTask();
        this.post({ type: "composerApplyResult", data: applyRes });
        await this.refreshHydration();
      } catch (err) {
        this.checkpoints.endTask();
        this.post({ type: "composerState", error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "indexReindex") {
      try {
        const data = await this.sidecar.request("POST", "/api/index/reindex", {}, 30000);
        this.post({ type: "indexStatusResult", data });
      } catch (err) {
        this.post({ type: "indexStatusResult", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "indexDocsUrl") {
      try {
        const data = await this.sidecar.request("POST", "/api/index/docs", { url: String(msg.url || "") }, 20000);
        const status = await this.sidecar.request("GET", "/api/index/status", undefined, 5000).catch(() => null);
        this.post({ type: "indexDocsResult", data, status });
      } catch (err) {
        this.post({ type: "indexDocsResult", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "memorySave") {
      const key = String(msg.key || "").trim();
      const content = String(msg.content || "").trim();
      if (!key || !content) return;
      const choice = await vscode.window.showInformationMessage(
        `Save persistent FondPeace memory '${key}'?`,
        { modal: true, detail: content },
        "Save Memory"
      );
      if (choice !== "Save Memory") return;
      try {
        const data = await this.sidecar.request("POST", "/api/memories", { action: "save", approved: true, key, content }, 8000);
        this.post({ type: "memoriesResult", data });
      } catch (err) {
        this.post({ type: "chatError", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "memoryDelete") {
      try {
        const data = await this.sidecar.request("POST", "/api/memories", { action: "delete", key: String(msg.key || "") }, 8000);
        this.post({ type: "memoriesResult", data });
      } catch (err) {
        this.post({ type: "chatError", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "hooksSave") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "chatError", message: "Restricted Mode: editing hooks & allowlist disabled." });
        return;
      }
      try {
        const modeVal = String(msg.approval_mode || "auto-read");
        const allowList = Array.isArray(msg.allow_commands)
          ? msg.allow_commands
          : String(msg.allow_commands || "").split(",").map((s) => s.trim()).filter(Boolean);
        const data = await this.sidecar.request("POST", "/api/hooks", {
          approval_mode: modeVal,
          pre_edit: String(msg.pre_edit || "").trim(),
          post_edit: String(msg.post_edit || "").trim(),
          allow_commands: allowList,
        }, 8000);
        const polMap: Record<string, string> = { "ask-every": "manual-all", "auto-safe": "auto-safe", "auto-read": "manual-writes" };
        const pol = polMap[modeVal] || "manual-writes";
        await vscode.workspace.getConfiguration("fondpeace").update("approvalPolicy", pol, vscode.ConfigurationTarget.Global);
        this.post({ type: "hooksResult", data });
        await this.refreshHydration();
      } catch (err) {
        this.post({ type: "chatError", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (t === "worktreeSpawn") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "worktreesResult", data: { ok: false, error: "Restricted Mode: worktrees disabled." } });
        return;
      }
      try {
        await this.sidecar.request("POST", "/api/worktrees/spawn", {
          goal: String(msg.goal || ""),
          provider: this.selectedProvider,
          untrusted: false,
        }, 12000);
        const data = await this.sidecar.request("GET", "/api/worktrees", undefined, 5000);
        this.post({ type: "worktreesResult", data });
      } catch (err) {
        this.post({ type: "worktreesResult", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "worktreeMerge") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "worktreesResult", data: { ok: false, error: "Restricted Mode: merge disabled." } });
        return;
      }
      try {
        const res = await this.sidecar.request<Record<string, unknown>>("POST", "/api/worktrees/merge", { id: String(msg.id || "") }, 15000);
        const data = await this.sidecar.request("GET", "/api/worktrees", undefined, 5000);
        this.post({ type: "worktreesResult", data, notice: String(res.message || "Merged worktree") });
        await this.refreshHydration();
      } catch (err) {
        this.post({ type: "worktreesResult", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "worktreeDiscard") {
      try {
        const res = await this.sidecar.request<Record<string, unknown>>("POST", "/api/worktrees/discard", { id: String(msg.id || "") }, 12000);
        const data = await this.sidecar.request("GET", "/api/worktrees", undefined, 5000);
        this.post({ type: "worktreesResult", data, notice: String(res.message || "Discarded worktree") });
      } catch (err) {
        this.post({ type: "worktreesResult", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "worktreesRefresh") {
      try {
        const [data, arts] = await Promise.all([
          this.sidecar.request("GET", "/api/worktrees", undefined, 5000),
          this.sidecar.request("GET", "/api/artifacts", undefined, 5000),
        ]);
        this.post({ type: "worktreesResult", data, artifacts: arts });
      } catch {
        // Ignore
      }
      return;
    }

    if (t === "artifactRead") {
      try {
        const res = await this.sidecar.request("GET", `/api/artifacts/file?task_id=${encodeURIComponent(String(msg.task_id || ""))}&file=${encodeURIComponent(String(msg.file || "plan.md"))}`, undefined, 5000);
        this.post({ type: "artifactContent", data: res });
      } catch (err) {
        this.post({ type: "artifactContent", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "browserInspectUi") {
      try {
        const data = await this.sidecar.request("POST", "/api/browser/inspect_ui", {
          url: String(msg.url || ""),
          path: "browser_inspect.png",
        }, 35000);
        this.post({ type: "browserInspectResult", data });
      } catch (err) {
        this.post({ type: "browserInspectResult", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "evalLoad") {
      try {
        const data = await this.sidecar.request("GET", "/api/eval", undefined, 8000);
        this.post({ type: "evalState", data });
      } catch (err) {
        this.post({ type: "evalState", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "evalRun") {
      try {
        const data = await this.sidecar.request("POST", "/api/eval/run", {
          provider: this.selectedProvider,
          model: this.selectedModel,
          live_llm: Boolean(msg.live_llm),
        }, 45000);
        this.post({ type: "evalState", data, ran: true });
      } catch (err) {
        this.post({ type: "evalState", data: { ok: false, error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }

    if (t === "openAgentWorkspace") {
      await this.openAgentWorkspace();
      return;
    }

    if (t === "openWelcome") {
      await vscode.commands.executeCommand("fondpeace.openWelcome");
      return;
    }

    if (t === "openShortcuts") {
      await vscode.commands.executeCommand("fondpeace.openShortcuts");
      return;
    }

    if (t === "openSettingsCenter") {
      await vscode.commands.executeCommand("fondpeace.openSettingsCenter");
      return;
    }

    if (t === "switchTheme") {
      await vscode.commands.executeCommand("fondpeace.switchTheme");
      return;
    }

    if (t === "rollbackCheckpoint") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "chatError", message: "Restricted Mode: Rollback is disabled in an untrusted workspace." });
        return;
      }
      if (this.activeTaskRunning) {
        this.post({ type: "chatError", message: "Stop active task before rolling back checkpoints." });
        return;
      }
      const id = String(msg.id || "").trim();
      if (!id) return;
      const res = await this.checkpoints.rollbackTo(id);
      this.post({
        type: "infoNotice",
        message: res.message,
        checkpoints: this.checkpoints.getSummary(),
        checkpointsList: this.checkpoints.listCheckpoints(),
      });
      return;
    }

    if (t === "openRuleFile") {
      const rel = String(msg.rel || "").trim();
      if (!rel) return;
      try {
        const { uri } = this.toolHost.resolveSafeUri(rel);
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: false });
      } catch {
        // Ignore missing rule file
      }
      return;
    }

    if (t === "openPendingDiff") {
      await this.diffManager.openDiffById(String(msg.id || ""));
      return;
    }

    if (t === "applyPendingDiff") {
      if (!vscode.workspace.isTrusted) {
        this.post({ type: "chatError", message: "Restricted Mode: Apply Diff is disabled in an untrusted workspace." });
        return;
      }
      await this.diffManager.applyDiff(String(msg.id || ""));
      return;
    }

    if (t === "rejectPendingDiff") {
      await this.diffManager.rejectDiff(String(msg.id || ""));
    }
  }

  private post(payload: unknown): void {
    void this.view?.webview.postMessage(payload);
    void this.workspacePanel?.webview.postMessage(payload);
  }
}
