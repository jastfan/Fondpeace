import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { CheckpointManager } from "./checkpointStore";
import { DiffManager } from "./diffManager";
import { SidecarClient } from "./sidecarClient";

const EXCLUDE_GLOB = "**/{node_modules,.git,__pycache__,.venv,dist,build,.ai_backup,.agent_logs,.next,.cache}/**";

const BLOCKED_RISKY_PATTERNS: RegExp[] = [
  /\brm\s+-[^\n]*r[^\n]*f|\brm\s+-[^\n]*f[^\n]*r/i,
  /\bdel\s+[^\n]*(?:\/[sqf]|-[sqf])/i,
  /\b(?:rmdir|rd)\s+[^\n]*\/s\b/i,
  /\bRemove-Item\b[^\n]*-(?:Recurse|Force)/i,
  /\bformat(?:\.com)?\s+[a-z]:/i,
  /\bmkfs(?:\.[a-z0-9]+)?\b/i,
  /\bdd\s+if=/i,
  /\bdiskpart\b/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bbcdedit\b/i,
  /\breg\s+delete\s+HK(?:LM|CR|CU)\\/i,
  /\b(?:curl|wget|irm|iwr)\b[^|\n]*\|\s*(?:sh|bash|python|powershell|pwsh|cmd|iex)/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;/,
];

export function matchBlockedRiskyCommand(cmd: string): string | null {
  const s = String(cmd || "");
  for (const pat of BLOCKED_RISKY_PATTERNS) {
    if (pat.test(s)) return pat.source;
  }
  return null;
}

export interface ApprovalCardPayload {
  id: string;
  kind: "file_write" | "file_create" | "delete" | "run" | "inline_edit" | "git_stage" | "git_commit" | "model_delete" | "suggestion" | "external_folder";
  title: string;
  path?: string;
  command?: string;
  cwd?: string;
  risky?: boolean;
  add?: number;
  rem?: number;
  diffText?: string;
  status: "pending" | "applied" | "approved" | "running" | "done" | "rejected" | "error";
  output?: string;
  exitCode?: number;
}

function stripTerminalControlChars(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function isSecretRelPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, "/");
  const base = path.posix.basename(norm).toLowerCase();
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base.endsWith(".pem") || base.endsWith(".key") || base === "id_rsa" || base === "id_ed25519") return true;
  return false;
}

function symbolKindName(kind: vscode.SymbolKind): string {
  switch (kind) {
    case vscode.SymbolKind.Class: return "class";
    case vscode.SymbolKind.Function: return "def";
    case vscode.SymbolKind.Method: return "method";
    case vscode.SymbolKind.Interface: return "interface";
    case vscode.SymbolKind.Variable: return "var";
    case vscode.SymbolKind.Constant: return "const";
    case vscode.SymbolKind.Module: return "module";
    case vscode.SymbolKind.Constructor: return "ctor";
    default: return "sym";
  }
}

function flattenSymbols(syms: vscode.DocumentSymbol[], out: string[], depth = 0): void {
  const indent = "  ".repeat(depth);
  for (const s of syms) {
    const start = s.range.start.line + 1;
    const end = s.range.end.line + 1;
    out.push(`${indent}L${start}-${end}: ${symbolKindName(s.kind)} ${s.name}`);
    if (s.children && s.children.length > 0) {
      flattenSymbols(s.children, out, depth + 1);
    }
  }
}

export class VscodeToolHost implements vscode.Disposable {
  private readonly onCardEventEmitter = new vscode.EventEmitter<{ type: "approvalCard" | "approvalCardUpdate"; card: ApprovalCardPayload }>();
  public readonly onCardEvent = this.onCardEventEmitter.event;

  private readonly pendingWaiters = new Map<string, (approved: boolean) => void>();
  private agentTerminal: vscode.Terminal | null = null;
  private readonly termCloseSub: vscode.Disposable;
  private lastTerminalSummary = "";

  constructor(
    private readonly sidecar: SidecarClient,
    private readonly diffManager: DiffManager,
    private readonly checkpoints?: CheckpointManager,
    private readonly extensionPath?: string
  ) {
    this.termCloseSub = vscode.window.onDidCloseTerminal((term) => {
      if (term === this.agentTerminal) {
        this.agentTerminal = null;
      }
    });
  }

  getWorkspaceRoot(): string {
    const folders = vscode.workspace.workspaceFolders;
    if (folders && folders.length > 0) {
      return folders[0].uri.fsPath;
    }
    throw new Error("No workspace folder is open in FondPeace Studio.");
  }

  private isAllowedExternalPath(fullFsPath: string, extraRoots: string[] = []): boolean {
    const norm = path.resolve(fullFsPath).toLowerCase();
    const blockedPrefixes = ["c:\\windows", "c:\\program files", "c:\\program files (x86)", "c:\\programdata\\microsoft"];
    if (blockedPrefixes.some((p) => norm === p || norm.startsWith(p + "\\"))) {
      return false;
    }
    const segs = norm.split(/[\\/]+/).filter(Boolean);
    if (segs.some((s) => [".ssh", ".aws", ".gnupg", ".kube", "user data", "login data", "cookies"].includes(s))) {
      return false;
    }
    const localAccess = vscode.workspace.getConfiguration("fondpeace").get<string>("localAccessMode", "local-read-auto");
    if (localAccess === "trusted-all" && extraRoots.includes("__READ_DISCOVERY__")) {
      return true;
    }
    const roots: string[] = [];
    for (const df of [path.join(os.homedir(), "Desktop", "FondPeace"), path.join(os.homedir(), "Desktop", "Fondpeace Agent")]) {
      if (fs.existsSync(df)) roots.push(df);
    }
    try {
      const af = path.join(os.homedir(), ".fondpeace", "allowed_folders.json");
      if (fs.existsSync(af)) {
        const arr = JSON.parse(fs.readFileSync(af, "utf8"));
        if (Array.isArray(arr)) {
          for (const x of arr) if (typeof x === "string" && x) roots.push(x);
        }
      }
    } catch {
      // Ignore parse errors
    }
    for (const r of extraRoots) if (r) roots.push(r);
    return roots.some((r) => {
      const rr = path.resolve(r).toLowerCase();
      return norm === rr || norm.startsWith(rr + path.sep);
    });
  }

  resolveSafeUri(relOrAbs: string, allowExternal = false, extraRoots: string[] = []): { uri: vscode.Uri; rel: string; rootFs: string } {
    const rawClean = String(relOrAbs || ".").trim();
    if (allowExternal && (path.isAbsolute(rawClean) || rawClean.startsWith("~"))) {
      const exp = rawClean.startsWith("~") ? path.join(os.homedir(), rawClean.slice(1)) : rawClean;
      const absResolved = path.resolve(exp);
      const base = path.basename(absResolved);
      if (isSecretRelPath(base)) {
        throw new Error(`Access to secret file denied: ${base}`);
      }
      const folders = vscode.workspace.workspaceFolders;
      if (folders && folders.length > 0) {
        const rootFs = path.resolve(folders[0].uri.fsPath);
        const rel = path.relative(rootFs, absResolved).replace(/\\/g, "/");
        if (rel !== ".." && !rel.startsWith("../") && !path.isAbsolute(rel)) {
          return { uri: vscode.Uri.file(absResolved), rel: rel || ".", rootFs };
        }
      }
      if (this.isAllowedExternalPath(absResolved, extraRoots)) {
        return { uri: vscode.Uri.file(absResolved), rel: absResolved, rootFs: path.dirname(absResolved) };
      }
      throw new Error(`External path requires authorization: ${absResolved}`);
    }
    const rootFs = path.resolve(this.getWorkspaceRoot());
    const resolved = path.resolve(rootFs, rawClean);
    const rel = path.relative(rootFs, resolved).replace(/\\/g, "/");
    if (rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)) {
      if (allowExternal && this.isAllowedExternalPath(resolved, extraRoots)) {
        return { uri: vscode.Uri.file(resolved), rel: resolved, rootFs: path.dirname(resolved) };
      }
      throw new Error(`Path outside workspace denied: ${relOrAbs}`);
    }
    const normRel = rel === "" ? "." : rel;
    if (isSecretRelPath(normRel)) {
      throw new Error(`Access to secret file denied: ${normRel}`);
    }
    return { uri: vscode.Uri.file(resolved), rel: normRel, rootFs };
  }

  isProtectedExtensionPath(targetFsPath: string): boolean {
    if (!this.extensionPath) return false;
    const ext = path.resolve(this.extensionPath).toLowerCase();
    const tgt = path.resolve(targetFsPath).toLowerCase();
    return tgt === ext || tgt.startsWith(ext + path.sep);
  }

  private assertNotProtectedSource(targetFsPath: string): void {
    if (this.isProtectedExtensionPath(targetFsPath)) {
      throw new Error("Protected source guard: FondPeace cannot modify its own extension or sidecar source code.");
    }
  }

  private assertWorkspaceTrusted(actionLabel: string): void {
    if (!vscode.workspace.isTrusted) {
      throw new Error(`Restricted Mode: '${actionLabel}' is disabled in an untrusted workspace. Trust this folder to enable writes and commands.`);
    }
  }

  private async readUtf8(uri: vscode.Uri): Promise<string> {
    const targetFs = path.resolve(uri.fsPath);
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.uri.scheme === "file" && path.resolve(doc.uri.fsPath) === targetFs) {
        return doc.getText();
      }
    }
    const bytes = await vscode.workspace.fs.readFile(uri);
    return Buffer.from(bytes).toString("utf8");
  }

  private async exists(uri: vscode.Uri): Promise<boolean> {
    const targetFs = path.resolve(uri.fsPath);
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.uri.scheme === "file" && path.resolve(doc.uri.fsPath) === targetFs) {
        return true;
      }
    }
    try {
      const st = await vscode.workspace.fs.stat(uri);
      return (st.type & vscode.FileType.File) !== 0;
    } catch {
      return false;
    }
  }

  emitCard(card: ApprovalCardPayload): void {
    this.onCardEventEmitter.fire({ type: "approvalCard", card });
  }

  updateCard(card: ApprovalCardPayload): void {
    this.onCardEventEmitter.fire({ type: "approvalCardUpdate", card });
  }

  getLastTerminalContext(): string {
    return this.lastTerminalSummary;
  }

  /**
   * Open a vscode.diff Approval Card for a code block Apply action from chat.
   */
  async proposeSnippetDiff(
    targetUri: vscode.Uri,
    relPath: string,
    oldContent: string,
    newContent: string,
    label: string,
    isNew = false,
    customDiffText?: string
  ): Promise<{ ok: boolean; message: string }> {
    if (!vscode.workspace.isTrusted) {
      return { ok: false, message: "Restricted Mode: Apply Diff is disabled in an untrusted workspace." };
    }
    this.assertNotProtectedSource(targetUri.fsPath);
    const id = `snip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const card: ApprovalCardPayload = {
      id,
      kind: isNew ? "file_create" : "file_write",
      title: label || `Apply code snippet to ${relPath}?`,
      path: relPath,
      diffText: customDiffText || `(Code block preview for ${relPath})`,
      status: "pending",
    };
    this.emitCard(card);
    this.checkpoints?.beginTask(label || `Apply snippet to ${relPath}`);
    let lastApplyErr: string | undefined;
    const dec = await this.diffManager.createAndWaitDiff({
      id,
      relPath,
      targetUri,
      oldContent,
      newContent,
      isNew,
      title: `FondPeace Snippet Diff: ${relPath}`,
      onBeforeApply: () => {
        this.checkpoints?.recordBeforeWrite(relPath, !isNew, oldContent);
      },
      onSettled: (d, err) => {
        lastApplyErr = err;
        this.checkpoints?.endTask();
        this.updateCard({
          ...card,
          status: err ? "error" : d === "applied" ? "applied" : "rejected",
          output: err || (d === "applied" ? "Applied snippet via Studio WorkspaceEdit" : "Rejected by user"),
        });
      },
    });
    if (dec === "applied") {
      return { ok: true, message: `Applied code snippet to ${relPath}.` };
    }
    return { ok: false, message: lastApplyErr || `Cancelled applying snippet to ${relPath}.` };
  }

  /**
   * Open an explicit Approval Card + Studio diff for a Self-Improver suggestion (.fondpeace/*).
   */
  async proposeSuggestionDiff(suggestion: {
    id: string;
    title: string;
    reason?: string;
    targetPath: string;
    proposedContent: string;
    diffText?: string;
  }): Promise<{ ok: boolean; status: "applied" | "rejected" | "error"; message: string }> {
    if (!vscode.workspace.isTrusted) {
      return { ok: false, status: "error", message: "Restricted Mode: Applying suggestions is disabled in an untrusted workspace." };
    }
    const relArg = String(suggestion.targetPath || "").trim().replace(/\\/g, "/");
    if (!/^(\.(fondpeace|hellogemini)\/[A-Za-z0-9._-]+\.(md|txt|json)|AGENTS\.md|\.aiignore)$/.test(relArg)) {
      return { ok: false, status: "error", message: `Blocked: Self-Improver can only modify .fondpeace/*.md|txt|json or AGENTS.md (${relArg}).` };
    }
    let resolved: { uri: vscode.Uri; rel: string };
    try {
      resolved = this.resolveSafeUri(relArg);
      this.assertNotProtectedSource(resolved.uri.fsPath);
    } catch (err) {
      return { ok: false, status: "error", message: err instanceof Error ? err.message : String(err) };
    }
    const existed = await this.exists(resolved.uri);
    const oldContent = existed ? (await this.readUtf8(resolved.uri)).replace(/\r\n/g, "\n") : "";
    const newContent = String(suggestion.proposedContent || "").replace(/\r\n/g, "\n");
    if (existed && oldContent.trim() === newContent.trim()) {
      return { ok: false, status: "error", message: `${resolved.rel} already matches this suggestion.` };
    }
    const id = `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const addLines = newContent.split("\n").length;
    const remLines = existed ? oldContent.split("\n").length : 0;
    const card: ApprovalCardPayload = {
      id,
      kind: "suggestion",
      title: `Suggestion: ${suggestion.title}`,
      path: resolved.rel,
      add: addLines,
      rem: remLines,
      diffText: String(suggestion.diffText || newContent.split("\n").map((l) => `+${l}`).slice(0, 60).join("\n")),
      status: "pending",
    };
    this.emitCard(card);
    this.checkpoints?.beginTask(`Self-Improver: ${suggestion.title}`);
    let lastErr: string | undefined;
    const dec = await this.diffManager.createAndWaitDiff({
      id,
      relPath: resolved.rel,
      targetUri: resolved.uri,
      oldContent,
      newContent,
      isNew: !existed,
      title: `Self-Improver Diff: ${resolved.rel} (Apply / Reject)`,
      onBeforeApply: () => {
        this.checkpoints?.recordBeforeWrite(resolved.rel, existed, oldContent, `Self-Improver: ${suggestion.title}`);
      },
      onSettled: (d, err) => {
        lastErr = err;
        this.checkpoints?.endTask();
        this.updateCard({
          ...card,
          status: err ? "error" : d === "applied" ? "applied" : "rejected",
          output: err || (d === "applied" ? `Applied suggestion to ${resolved.rel} (Undo available)` : "Suggestion rejected"),
        });
      },
    });
    if (dec === "applied") {
      return { ok: true, status: "applied", message: `Applied suggestion to ${resolved.rel} (Undo ready).` };
    }
    if (lastErr) {
      return { ok: false, status: "error", message: lastErr };
    }
    return { ok: false, status: "rejected", message: `Rejected suggestion for ${resolved.rel}.` };
  }

  /**
   * Request explicit user approval via an approval card before deleting any local LLM.
   */
  async promptDeleteModel(backend: string, modelId: string, sizeLabel: string): Promise<{ ok: boolean; message: string }> {
    const id = `mdl-del-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const card: ApprovalCardPayload = {
      id,
      kind: "model_delete",
      title: `Delete ${backend} model '${modelId}'?`,
      command: `${backend}: delete ${modelId}${sizeLabel ? ` (${sizeLabel})` : ""}`,
      risky: true,
      status: "pending",
    };
    this.emitCard(card);
    const approved = await this.waitForCardDecision(id);
    if (!approved) {
      this.updateCard({ ...card, status: "rejected", output: `Cancelled deleting ${modelId}` });
      return { ok: false, message: `Cancelled deleting ${modelId}.` };
    }
    this.updateCard({ ...card, status: "running" });
    try {
      const res = await this.sidecar.request<{ ok: boolean; message?: string; error?: string }>(
        "POST",
        "/api/hub/delete",
        { backend, id: modelId },
        25000
      );
      if (res.ok) {
        const msg = res.message || `Deleted ${modelId}.`;
        this.updateCard({ ...card, status: "done", output: msg });
        return { ok: true, message: msg };
      }
      const err = res.error || res.message || "Delete failed";
      this.updateCard({ ...card, status: "error", output: err });
      return { ok: false, message: err };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateCard({ ...card, status: "error", output: msg });
      return { ok: false, message: msg };
    }
  }

  async resolveDecision(id: string, approved: boolean): Promise<boolean> {
    if (this.diffManager.hasPending(id)) {
      if (approved) {
        const res = await this.diffManager.applyDiff(id);
        return res.ok;
      } else {
        return this.diffManager.rejectDiff(id);
      }
    }

    const waiter = this.pendingWaiters.get(id);
    if (waiter) {
      this.pendingWaiters.delete(id);
      waiter(approved);
      return true;
    }
    return false;
  }

  cancelAllPending(): void {
    this.diffManager.rejectAll("Task stopped");
    for (const [id, waiter] of Array.from(this.pendingWaiters.entries())) {
      this.pendingWaiters.delete(id);
      waiter(false);
    }
  }

  async handleToolRequest(callId: string, kind: string, args: Record<string, unknown>): Promise<void> {
    let ok = true;
    let result = "";
    let errorMsg = "";

    try {
      this.sidecar.output.appendLine(`[vscode-tool] #${callId} ${kind} ${JSON.stringify(args).slice(0, 140)}`);

      const approvalPolicy = vscode.workspace.getConfiguration("fondpeace").get<string>("approvalPolicy", "manual-writes");
      if (
        (approvalPolicy === "manual-all" || approvalPolicy === "ask-every") &&
        ["list", "search", "outline", "read", "read_raw", "diagnostics", "symbols"].includes(kind)
      ) {
        const choice = await vscode.window.showWarningMessage(
          `FondPeace Strict Approvals: Allow read tool '${kind}'?`,
          { modal: false },
          "Allow Once",
          "Deny"
        );
        if (choice !== "Allow Once") {
          throw new Error(`Denied by Strict Approval Policy ('${kind}').`);
        }
      }

      if (kind === "list") {
        result = await this.toolList(String(args.dir || "."));
      } else if (kind === "search") {
        result = await this.toolSearch(String(args.text || ""), Boolean(args.regex), String(args.path || "."));
      } else if (kind === "outline") {
        result = await this.toolOutline(String(args.path || ""));
      } else if (kind === "read") {
        result = await this.toolRead(
          String(args.path || ""),
          typeof args.start === "number" ? args.start : Number(args.start || 0) || undefined,
          typeof args.end === "number" ? args.end : Number(args.end || 0) || undefined,
          typeof args.max_lines === "number" ? args.max_lines : 250
        );
      } else if (kind === "read_raw") {
        result = await this.toolReadRaw(String(args.path || ""), Boolean(args.allow_missing));
      } else if (kind === "write_with_diff") {
        this.assertWorkspaceTrusted("write/edit");
        result = await this.toolWriteWithDiff(callId, args);
      } else if (kind === "delete") {
        this.assertWorkspaceTrusted("delete");
        result = await this.toolDelete(callId, String(args.path || ""));
      } else if (kind === "run") {
        this.assertWorkspaceTrusted("run terminal command");
        result = await this.toolRunTerminal(callId, String(args.command || ""), Boolean(args.risky), Boolean(args.allowlisted));
      } else if (kind === "git_write") {
        this.assertWorkspaceTrusted("git stage/commit");
        result = await this.toolGitWrite(callId, args);
      } else if (kind === "diagnostics") {
        result = await this.toolDiagnostics(args.path ? String(args.path) : undefined);
      } else if (kind === "symbols") {
        result = await this.toolSymbols(String(args.query || ""));
      } else {
        ok = false;
        errorMsg = `ERROR: Unsupported Studio tool '${kind}'`;
      }
    } catch (err) {
      ok = false;
      errorMsg = `ERROR: ${err instanceof Error ? err.message : String(err)}`;
    }

    try {
      await this.sidecar.request("POST", "/api/tool_result", {
        id: callId,
        ok,
        result: ok ? result : undefined,
        error: ok ? undefined : errorMsg,
      }, 15000);
    } catch (err) {
      this.sidecar.output.appendLine(`[vscode-tool] Failed posting result for #${callId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async toolList(dirArg: string): Promise<string> {
    const { rel: baseRel } = this.resolveSafeUri(dirArg);
    const pattern = baseRel === "." ? "**/*" : `${baseRel.replace(/\/+$/, "")}/**/*`;
    const uris = await vscode.workspace.findFiles(pattern, EXCLUDE_GLOB, 350);
    const rootFs = path.resolve(this.getWorkspaceRoot());

    const rows: string[] = [];
    const sorted = uris
      .map((uri) => ({ uri, rel: path.relative(rootFs, uri.fsPath).replace(/\\/g, "/") }))
      .filter((item) => !isSecretRelPath(item.rel))
      .sort((a, b) => a.rel.localeCompare(b.rel));

    for (const item of sorted.slice(0, 300)) {
      try {
        const st = await vscode.workspace.fs.stat(item.uri);
        if (st.size <= 512 * 1024) {
          const text = await this.readUtf8(item.uri);
          const lines = text ? text.split(/\r?\n/).length : 0;
          rows.push(`${item.rel} (${lines}L, ${st.size}B)`);
        } else {
          rows.push(`${item.rel} (${st.size}B)`);
        }
      } catch {
        rows.push(item.rel);
      }
    }
    if (sorted.length > 300) {
      rows.push("... (truncated at 300 files; pass 'dir' to narrow)");
    }
    return rows.join("\n") || "(empty workspace folder)";
  }

  private async toolSearch(text: string, isRegex: boolean, subPath: string): Promise<string> {
    if (!text.trim()) return "ERROR: 'search' requires a non-empty 'text' query.";
    const { rel: baseRel, uri: targetUri } = this.resolveSafeUri(subPath);

    let rx: RegExp | null = null;
    if (isRegex) {
      try {
        rx = new RegExp(text, "i");
      } catch (e) {
        return `ERROR: Invalid regex: ${e instanceof Error ? e.message : String(e)}`;
      }
    }

    const rootFs = path.resolve(this.getWorkspaceRoot());
    let candidateUris: vscode.Uri[];
    try {
      const st = await vscode.workspace.fs.stat(targetUri);
      if ((st.type & vscode.FileType.File) !== 0) {
        candidateUris = [targetUri];
      } else {
        const glob = baseRel === "." ? "**/*" : `${baseRel.replace(/\/+$/, "")}/**/*`;
        candidateUris = await vscode.workspace.findFiles(glob, EXCLUDE_GLOB, 600);
      }
    } catch {
      const glob = baseRel === "." ? "**/*" : `${baseRel.replace(/\/+$/, "")}/**/*`;
      candidateUris = await vscode.workspace.findFiles(glob, EXCLUDE_GLOB, 600);
    }

    const hits: string[] = [];
    const qLower = text.toLowerCase();

    for (const uri of candidateUris) {
      const rel = path.relative(rootFs, uri.fsPath).replace(/\\/g, "/");
      if (isSecretRelPath(rel)) continue;
      try {
        const st = await vscode.workspace.fs.stat(uri);
        if (st.size > 1024 * 1024) continue;
        const content = await this.readUtf8(uri);
        if (content.includes("\u0000")) continue;
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const matched = rx ? rx.test(line) : line.toLowerCase().includes(qLower);
          if (matched) {
            hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 180)}`);
            if (hits.length >= 120) {
              return hits.join("\n") + "\n... (120 matches cap)";
            }
          }
        }
      } catch {
        // Ignore unreadable binary files
      }
    }
    return hits.join("\n") || "No matches found.";
  }

  private async toolDiagnostics(filePath?: string): Promise<string> {
    const rootFs = path.resolve(this.getWorkspaceRoot());
    const entries: Array<[vscode.Uri, readonly vscode.Diagnostic[]]> = filePath
      ? [[this.resolveSafeUri(filePath).uri, vscode.languages.getDiagnostics(this.resolveSafeUri(filePath).uri)]]
      : vscode.languages.getDiagnostics();

    const sevName = (s: vscode.DiagnosticSeverity): string => {
      switch (s) {
        case vscode.DiagnosticSeverity.Error: return "ERROR";
        case vscode.DiagnosticSeverity.Warning: return "WARN";
        case vscode.DiagnosticSeverity.Information: return "INFO";
        default: return "HINT";
      }
    };

    const rows: string[] = [];
    for (const [uri, diags] of entries) {
      if (!diags || diags.length === 0) continue;
      const resolved = path.resolve(uri.fsPath);
      if (resolved !== rootFs && !resolved.startsWith(rootFs + path.sep)) continue;
      const rel = path.relative(rootFs, resolved).replace(/\\/g, "/");
      if (isSecretRelPath(rel)) continue;
      for (const d of diags) {
        const ln = d.range.start.line + 1;
        const col = d.range.start.character + 1;
        const src = d.source ? `[${d.source}] ` : "";
        rows.push(`${sevName(d.severity)} ${rel}:L${ln}:${col} ${src}${d.message.replace(/\s+/g, " ").trim().slice(0, 220)}`);
        if (rows.length >= 120) {
          rows.push("... (truncated at 120 diagnostics)");
          return rows.join("\n");
        }
      }
    }
    return rows.join("\n") || "No diagnostics (errors/warnings) reported.";
  }

  private async toolSymbols(query: string): Promise<string> {
    const q = query.trim();
    if (!q) return "ERROR: 'symbols' requires a non-empty 'query' string.";
    const rootFs = path.resolve(this.getWorkspaceRoot());
    try {
      const syms = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
        "vscode.executeWorkspaceSymbolProvider",
        q
      );
      if (Array.isArray(syms) && syms.length > 0) {
        const out: string[] = [];
        for (const s of syms) {
          const uri = s.location?.uri;
          if (!uri) continue;
          const resolved = path.resolve(uri.fsPath);
          if (resolved !== rootFs && !resolved.startsWith(rootFs + path.sep)) continue;
          const rel = path.relative(rootFs, resolved).replace(/\\/g, "/");
          if (isSecretRelPath(rel)) continue;
          const ln = (s.location.range?.start.line ?? 0) + 1;
          out.push(`${rel}:${ln}: ${symbolKindName(s.kind)} ${s.name}`);
          if (out.length >= 100) break;
        }
        if (out.length > 0) return out.join("\n");
      }
    } catch {
      // Fallback to workspace text search below
    }
    return this.toolSearch(q, false, ".");
  }

  private async toolOutline(filePath: string): Promise<string> {
    const { uri, rel } = this.resolveSafeUri(filePath);
    if (!(await this.exists(uri))) {
      return `ERROR: File not found: ${rel}`;
    }

    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const syms = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
        "vscode.executeDocumentSymbolProvider",
        doc.uri
      );
      if (Array.isArray(syms) && syms.length > 0) {
        const out: string[] = [];
        flattenSymbols(syms, out);
        return out.slice(0, 120).join("\n");
      }
    } catch {
      // Fallback below
    }

    const txt = (await this.readUtf8(uri)).replace(/\r\n/g, "\n");
    const lines = txt.split("\n");
    const regexHits: string[] = [];
    const symRe = /^(?:async\s+)?(?:def|class|function|export\s+(?:async\s+)?(?:function|class|const)|interface|type)\s+[A-Za-z0-9_]+/;
    for (let i = 0; i < lines.length; i++) {
      if (symRe.test(lines[i].trim())) {
        regexHits.push(`L${i + 1}: ${lines[i].trim().slice(0, 100)}`);
      }
    }
    return regexHits.slice(0, 100).join("\n") || `(${rel}: ${lines.length} lines, no top-level symbols found)`;
  }

  private async toolReadRaw(filePath: string, allowMissing: boolean): Promise<string> {
    const { uri, rel } = this.resolveSafeUri(filePath);
    if (!(await this.exists(uri))) {
      if (allowMissing) return "__FONDPEACE_FILE_NOT_FOUND__";
      return `ERROR: File not found: ${rel}`;
    }
    return this.readUtf8(uri);
  }

  private async toolRead(filePath: string, startArg?: number, endArg?: number, maxLines = 250): Promise<string> {
    const { uri, rel } = this.resolveSafeUri(filePath);
    if (!(await this.exists(uri))) {
      return `ERROR: File not found: ${rel}`;
    }
    const raw = (await this.readUtf8(uri)).replace(/\r\n/g, "\n");
    const allLines = raw === "" ? [] : raw.split("\n");
    const total = allLines.length;
    const cap = Math.max(1, Math.min(400, maxLines || 250));
    const start = Math.max(1, startArg || 1);
    let end = endArg || Math.min(total, start + cap - 1);
    if (end - start + 1 > cap) end = start + cap - 1;
    end = total > 0 ? Math.min(total, Math.max(start, end)) : 0;

    const sliceLines: string[] = [];
    for (let ln = start; ln <= end; ln++) {
      sliceLines.push(`${String(ln).padStart(4)} | ${allLines[ln - 1]}`);
    }
    let hdr = `[${rel}: lines ${start}-${end} of ${total}]`;
    if (end < total) {
      hdr += ` (pass start=${end + 1} to read next chunk)`;
    }
    return hdr + "\n" + (sliceLines.length > 0 ? sliceLines.join("\n") : "(empty file)");
  }

  private async toolWriteWithDiff(callId: string, args: Record<string, unknown>): Promise<string> {
    this.assertWorkspaceTrusted("write_with_diff");
    const relArg = String(args.path || "");
    const { uri, rel } = this.resolveSafeUri(relArg);
    this.assertNotProtectedSource(uri.fsPath);
    const oldContent = String(args.old_content ?? "");
    const newContent = String(args.new_content ?? "");
    const diffText = String(args.diff_text ?? "");
    const add = Number(args.add || 0);
    const rem = Number(args.rem || 0);
    const isNew = Boolean(args.is_new);

    const card: ApprovalCardPayload = {
      id: callId,
      kind: isNew ? "file_create" : "file_write",
      title: isNew ? `Create ${rel}?` : `Edit ${rel}?`,
      path: rel,
      add,
      rem,
      diffText,
      status: "pending",
    };
    this.emitCard(card);

    let lastApplyErr: string | undefined;
    const decision = await this.diffManager.createAndWaitDiff({
      id: callId,
      relPath: rel,
      targetUri: uri,
      oldContent,
      newContent,
      isNew,
      title: `FondPeace Diff: ${rel} (Apply / Reject)`,
      onBeforeApply: () => {
        this.checkpoints?.recordBeforeWrite(rel, !isNew, oldContent);
      },
      onSettled: (dec, error) => {
        lastApplyErr = error;
        this.updateCard({
          ...card,
          status: error ? "error" : dec === "applied" ? "applied" : "rejected",
          output: error || (dec === "applied" ? "Applied via Studio WorkspaceEdit" : "Rejected by user"),
        });
      },
    });

    if (decision === "applied") {
      return `Applied edit to ${rel} (+${add} -${rem}) via Studio WorkspaceEdit.`;
    }
    if (lastApplyErr) {
      return `ERROR: ${lastApplyErr}`;
    }
    return `Cancelled: user rejected the edit to ${rel}.`;
  }

  private async toolDelete(callId: string, relArg: string): Promise<string> {
    this.assertWorkspaceTrusted("delete");
    const { uri, rel } = this.resolveSafeUri(relArg);
    this.assertNotProtectedSource(uri.fsPath);
    if (!(await this.exists(uri))) {
      return `ERROR: File not found: ${rel}`;
    }
    const card: ApprovalCardPayload = {
      id: callId,
      kind: "delete",
      title: `Delete ${rel}?`,
      path: rel,
      risky: true,
      status: "pending",
    };
    this.emitCard(card);

    const approved = await this.waitForCardDecision(callId);
    if (!approved) {
      this.updateCard({ ...card, status: "rejected", output: `Rejected deleting ${rel}` });
      return `Cancelled: user declined deleting ${rel}.`;
    }

    let preDeleteContent = "";
    try {
      preDeleteContent = await this.readUtf8(uri);
    } catch {
      preDeleteContent = "";
    }

    let deleteMethod = "Recycle Bin";
    this.checkpoints?.recordBeforeWrite(rel, true, preDeleteContent);
    try {
      await vscode.workspace.fs.delete(uri, { useTrash: true });
    } catch {
      try {
        await vscode.workspace.fs.delete(uri, { useTrash: false });
        deleteMethod = "permanent delete (trash unavailable)";
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.updateCard({ ...card, status: "error", output: msg });
        return `ERROR: Failed to delete ${rel}: ${msg}`;
      }
    }
    this.updateCard({ ...card, status: "done", output: `Deleted ${rel} (${deleteMethod}) via Studio FS` });
    return `Deleted ${rel} (${deleteMethod}) via Studio FS.`;
  }

  private async toolGitWrite(callId: string, args: Record<string, unknown>): Promise<string> {
    this.assertWorkspaceTrusted("git write");
    const op = String(args.op || "stage").trim().toLowerCase() === "commit" ? "commit" : "stage";
    const gitArgs = Array.isArray(args.args) ? args.args.map(String) : [];
    const cmdText = String(args.command || `git ${gitArgs.join(" ")}`).trim();
    const preview = String(args.preview || "").trim();

    const firstArg = (gitArgs[0] || "").toLowerCase();
    if (firstArg === "push" || String(args.op || "").toLowerCase() === "push") {
      return "ERROR: 'git push' is never executed automatically by FondPeace. Push manually after reviewing commits.";
    }
    if (!gitArgs.length) {
      return "ERROR: git_write missing git arguments.";
    }

    const rootFs = path.resolve(this.getWorkspaceRoot());
    const card: ApprovalCardPayload = {
      id: callId,
      kind: op === "commit" ? "git_commit" : "git_stage",
      title: op === "commit" ? "Git Commit (Manual Approval)?" : "Git Stage Files (Manual Approval)?",
      command: cmdText,
      cwd: rootFs,
      diffText: preview.slice(0, 2500),
      status: "pending",
    };
    this.emitCard(card);

    const approved = await this.waitForCardDecision(callId);
    if (!approved) {
      this.updateCard({ ...card, status: "rejected", output: "Cancelled by user" });
      return `Cancelled: user declined '${cmdText}'.`;
    }

    this.updateCard({ ...card, status: "running" });
    return new Promise<string>((resolve) => {
      execFile("git", gitArgs, { cwd: rootFs, timeout: 30000, windowsHide: true }, (err, stdout, stderr) => {
        const combined = `${stdout || ""}${stderr || ""}`.trim();
        if (err) {
          const msg = combined || err.message;
          this.updateCard({ ...card, status: "error", output: msg, exitCode: typeof err.code === "number" ? err.code : 1 });
          resolve(`ERROR: ${msg}`);
          return;
        }
        const okOut = combined || `Completed ${cmdText}`;
        this.updateCard({ ...card, status: "done", output: okOut, exitCode: 0 });
        resolve(okOut);
      });
    });
  }

  private async toolRunTerminal(callId: string, command: string, risky: boolean, allowlisted = false): Promise<string> {
    this.assertWorkspaceTrusted("run");
    if (!command.trim()) return "ERROR: 'run' requires 'command'.";
    if (this.extensionPath) {
      const extNorm = path.resolve(this.extensionPath).toLowerCase().replace(/\\/g, "/");
      const cmdNorm = command.toLowerCase().replace(/\\/g, "/");
      if (extNorm && cmdNorm.includes(extNorm)) {
        const msg = "Protected source guard: commands referencing FondPeace extension/sidecar directory are blocked.";
        this.emitCard({ id: callId, kind: "run", title: "Blocked Extension Source Command", command, risky: true, status: "error", output: msg });
        return `ERROR: ${msg}`;
      }
    }
    const blockedPat = matchBlockedRiskyCommand(command);
    if (blockedPat) {
      const msg = `Blocked destructive terminal command by safety policy (${blockedPat}): ${command}`;
      this.emitCard({
        id: callId,
        kind: "run",
        title: "Blocked Destructive Command",
        command,
        risky: true,
        status: "error",
        output: msg,
      });
      return `ERROR: ${msg}`;
    }
    const rootFs = path.resolve(this.getWorkspaceRoot());
    const approvalPolicy = vscode.workspace.getConfiguration("fondpeace").get<string>("approvalPolicy", "manual-writes");
    const autoSafeApproved = Boolean(allowlisted && !risky && !blockedPat && approvalPolicy === "auto-safe" && vscode.workspace.isTrusted);
    const card: ApprovalCardPayload = {
      id: callId,
      kind: "run",
      title: autoSafeApproved ? "Auto-Safe Allowlisted Command" : "Run command in Studio Terminal?",
      command,
      cwd: rootFs,
      risky,
      status: autoSafeApproved ? "running" : "pending",
    };
    this.emitCard(card);

    if (!autoSafeApproved) {
      const approved = await this.waitForCardDecision(callId);
      if (!approved) {
        this.updateCard({ ...card, status: "rejected", output: "Cancelled by user" });
        return `Cancelled: user declined running command: ${command}`;
      }
      this.updateCard({ ...card, status: "running" });
    }

    if (!this.agentTerminal) {
      this.agentTerminal = vscode.window.createTerminal({
        name: "FondPeace",
        cwd: vscode.Uri.file(rootFs),
      });
    }
    const term = this.agentTerminal;
    term.show(true);

    const si = await this.waitForShellIntegration(term, 3500);
    if (!si) {
      term.sendText(command, true);
      const msg = "Sent command to Studio Terminal 'FondPeace' (shell integration unavailable — stdout/exit code cannot be captured automatically; inspect Terminal panel).";
      this.updateCard({ ...card, status: "done", output: msg });
      return msg;
    }

    const execution = si.executeCommand(command);
    let captured = "";
    const endPromise = new Promise<number | undefined>((resolve) => {
      const timer = setTimeout(() => {
        disp.dispose();
        resolve(undefined);
      }, 60000);
      const disp = vscode.window.onDidEndTerminalShellExecution((ev) => {
        if (ev.execution === execution) {
          clearTimeout(timer);
          disp.dispose();
          resolve(ev.exitCode);
        }
      });
    });

    const readLoop = (async () => {
      let lastPush = 0;
      try {
        for await (const chunk of execution.read()) {
          const clean = stripTerminalControlChars(chunk);
          if (clean) {
            captured += clean;
            if (captured.length > 20000) {
              captured = captured.slice(-20000);
            }
            const now = Date.now();
            if (now - lastPush >= 350) {
              lastPush = now;
              this.updateCard({ ...card, status: "running", output: captured.slice(-8000) });
            }
          }
        }
      } catch {
        // Stream ends cleanly when execution finishes
      }
    })();

    const [exitCode] = await Promise.all([endPromise, readLoop]);
    const clipped = captured.trim().slice(0, 12000);
    const codeVal = typeof exitCode === "number" ? exitCode : 0;
    this.lastTerminalSummary = `$ ${command} (exit ${typeof exitCode === "number" ? codeVal : "unknown"})\n${clipped}`.slice(0, 8000);

    this.updateCard({
      ...card,
      status: "done",
      exitCode: exitCode ?? undefined,
      output: clipped || "(no output)",
    });
    return `exit code ${typeof exitCode === "number" ? codeVal : "unknown"}\n${clipped}`;
  }

  private waitForCardDecision(id: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      this.pendingWaiters.set(id, resolve);
    });
  }

  private waitForShellIntegration(term: vscode.Terminal, timeoutMs: number): Promise<vscode.TerminalShellIntegration | undefined> {
    if (term.shellIntegration) {
      return Promise.resolve(term.shellIntegration);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        sub.dispose();
        resolve(term.shellIntegration);
      }, timeoutMs);
      const sub = vscode.window.onDidChangeTerminalShellIntegration((ev) => {
        if (ev.terminal === term) {
          clearTimeout(timer);
          sub.dispose();
          resolve(ev.shellIntegration);
        }
      });
    });
  }

  dispose(): void {
    this.cancelAllPending();
    this.termCloseSub.dispose();
    this.onCardEventEmitter.dispose();
  }
}
