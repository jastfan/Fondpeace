import * as vscode from "vscode";

export const DIFF_SCHEME = "hellogemini-diff";

export interface ProposeDiffOptions {
  id: string;
  relPath: string;
  targetUri: vscode.Uri;
  oldContent: string;
  newContent: string;
  isNew: boolean;
  title?: string;
  onBeforeApply?: () => Promise<void> | void;
  onSettled?: (decision: "applied" | "rejected", error?: string) => void;
}

interface PendingDiffEntry {
  id: string;
  relPath: string;
  targetUri: vscode.Uri;
  leftUri: vscode.Uri;
  rightUri: vscode.Uri;
  isNew: boolean;
  newContent: string;
  title: string;
  settled: boolean;
  resolve: (decision: "applied" | "rejected") => void;
  onBeforeApply?: () => Promise<void> | void;
  onSettled?: (decision: "applied" | "rejected", error?: string) => void;
}

export class DiffManager implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange = this.onDidChangeEmitter.event;
  private readonly onDidChangePendingEmitter = new vscode.EventEmitter<Array<{ id: string; relPath: string; title: string; isNew: boolean }>>();
  public readonly onDidChangePending = this.onDidChangePendingEmitter.event;

  private readonly virtualContents = new Map<string, string>();
  private readonly pendingById = new Map<string, PendingDiffEntry>();
  private readonly uriToId = new Map<string, string>();

  constructor(private readonly output: vscode.OutputChannel) {}

  listPending(): Array<{ id: string; relPath: string; title: string; isNew: boolean }> {
    return Array.from(this.pendingById.values())
      .filter((e) => !e.settled)
      .map((e) => ({ id: e.id, relPath: e.relPath, title: e.title, isNew: e.isNew }));
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.virtualContents.get(uri.toString()) ?? "";
  }

  hasPending(id: string): boolean {
    const entry = this.pendingById.get(id);
    return Boolean(entry && !entry.settled);
  }

  async createAndWaitDiff(opts: ProposeDiffOptions): Promise<"applied" | "rejected"> {
    const cleanRel = opts.relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const rightUri = vscode.Uri.from({
      scheme: DIFF_SCHEME,
      path: `/${opts.id}/${cleanRel}`,
    });

    let leftUri: vscode.Uri;
    if (opts.isNew) {
      leftUri = vscode.Uri.from({
        scheme: DIFF_SCHEME,
        path: `/${opts.id}/__empty__/${cleanRel}`,
      });
      this.virtualContents.set(leftUri.toString(), opts.oldContent || "");
      this.onDidChangeEmitter.fire(leftUri);
    } else {
      leftUri = opts.targetUri;
    }

    this.virtualContents.set(rightUri.toString(), opts.newContent);
    this.onDidChangeEmitter.fire(rightUri);

    this.uriToId.set(rightUri.toString(), opts.id);
    this.uriToId.set(leftUri.toString(), opts.id);

    const title = opts.title || `HelloGemini Diff: ${opts.relPath}`;

    return new Promise<"applied" | "rejected">((resolve) => {
      const entry: PendingDiffEntry = {
        id: opts.id,
        relPath: opts.relPath,
        targetUri: opts.targetUri,
        leftUri,
        rightUri,
        isNew: opts.isNew,
        newContent: opts.newContent,
        title,
        settled: false,
        resolve,
        onBeforeApply: opts.onBeforeApply,
        onSettled: opts.onSettled,
      };
      this.pendingById.set(opts.id, entry);
      void this.updateDiffContext();
      void this.openDiffById(opts.id);
    });
  }

  async openDiffById(idOrUri?: string | vscode.Uri): Promise<boolean> {
    const entry = this.resolveEntry(idOrUri);
    if (!entry) return false;
    try {
      await vscode.commands.executeCommand(
        "vscode.diff",
        entry.leftUri,
        entry.rightUri,
        entry.title,
        { preview: false, preserveFocus: true }
      );
      return true;
    } catch (err) {
      this.output.appendLine(`[diff] Failed to open vscode.diff for ${entry.relPath}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  async applyDiff(idOrUri?: string | vscode.Uri): Promise<{ ok: boolean; error?: string; relPath?: string }> {
    const entry = this.resolveEntry(idOrUri);
    if (!entry || entry.settled) {
      return { ok: false, error: "No matching pending diff to apply." };
    }

    try {
      const edit = new vscode.WorkspaceEdit();
      if (entry.isNew) {
        edit.createFile(entry.targetUri, { ignoreIfExists: true });
        edit.insert(entry.targetUri, new vscode.Position(0, 0), entry.newContent);
      } else {
        const doc = await vscode.workspace.openTextDocument(entry.targetUri);
        const lastLine = Math.max(0, doc.lineCount - 1);
        const fullRange = new vscode.Range(new vscode.Position(0, 0), doc.lineAt(lastLine).range.end);
        const textToApply =
          doc.eol === vscode.EndOfLine.CRLF
            ? entry.newContent.replace(/\r?\n/g, "\r\n")
            : entry.newContent.replace(/\r\n/g, "\n");
        edit.replace(entry.targetUri, fullRange, textToApply);
      }

      await entry.onBeforeApply?.();
      const okEdit = await vscode.workspace.applyEdit(edit);
      if (!okEdit) {
        const msg = `WorkspaceEdit returned false for ${entry.relPath}`;
        this.finishEntry(entry, "rejected", msg);
        return { ok: false, error: msg, relPath: entry.relPath };
      }

      const savedDoc = await vscode.workspace.openTextDocument(entry.targetUri);
      await savedDoc.save();
      await this.closeDiffTabs(entry);
      await vscode.window.showTextDocument(savedDoc, { preview: false, preserveFocus: true });

      this.finishEntry(entry, "applied");
      return { ok: true, relPath: entry.relPath };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.output.appendLine(`[diff] Apply failed for ${entry.relPath}: ${msg}`);
      this.finishEntry(entry, "rejected", msg);
      return { ok: false, error: msg, relPath: entry.relPath };
    }
  }

  async rejectDiff(idOrUri?: string | vscode.Uri): Promise<boolean> {
    const entry = this.resolveEntry(idOrUri);
    if (!entry || entry.settled) return false;
    await this.closeDiffTabs(entry);
    this.finishEntry(entry, "rejected");
    return true;
  }

  rejectAll(reason?: string): void {
    for (const entry of Array.from(this.pendingById.values())) {
      if (!entry.settled) {
        void this.closeDiffTabs(entry);
        this.finishEntry(entry, "rejected", reason);
      }
    }
  }

  private resolveEntry(idOrUri?: string | vscode.Uri): PendingDiffEntry | undefined {
    if (typeof idOrUri === "string") {
      const direct = this.pendingById.get(idOrUri);
      if (direct && !direct.settled) return direct;
    }
    if (idOrUri instanceof vscode.Uri) {
      const id = this.uriToId.get(idOrUri.toString());
      if (id) {
        const byUri = this.pendingById.get(id);
        if (byUri && !byUri.settled) return byUri;
      }
    }

    const activeTabInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (activeTabInput instanceof vscode.TabInputTextDiff) {
      const modId = this.uriToId.get(activeTabInput.modified.toString());
      const origId = this.uriToId.get(activeTabInput.original.toString());
      const foundId = modId || origId;
      if (foundId) {
        const entry = this.pendingById.get(foundId);
        if (entry && !entry.settled) return entry;
      }
    }

    const activeUri = vscode.window.activeTextEditor?.document.uri;
    if (activeUri) {
      const id = this.uriToId.get(activeUri.toString());
      if (id) {
        const entry = this.pendingById.get(id);
        if (entry && !entry.settled) return entry;
      }
    }

    const openEntries = Array.from(this.pendingById.values()).filter((e) => !e.settled);
    if (openEntries.length === 1) {
      return openEntries[0];
    }
    return undefined;
  }

  private finishEntry(entry: PendingDiffEntry, decision: "applied" | "rejected", error?: string): void {
    if (entry.settled) return;
    entry.settled = true;
    this.pendingById.delete(entry.id);
    this.uriToId.delete(entry.rightUri.toString());
    this.uriToId.delete(entry.leftUri.toString());
    this.virtualContents.delete(entry.rightUri.toString());
    if (entry.isNew) {
      this.virtualContents.delete(entry.leftUri.toString());
    }
    void this.updateDiffContext();
    try {
      entry.onSettled?.(decision, error);
    } finally {
      entry.resolve(decision);
    }
  }

  private async closeDiffTabs(entry: PendingDiffEntry): Promise<void> {
    const rightStr = entry.rightUri.toString();
    const leftStr = entry.leftUri.toString();
    const toClose: vscode.Tab[] = [];
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (tab.input instanceof vscode.TabInputTextDiff) {
          if (tab.input.modified.toString() === rightStr || tab.input.original.toString() === leftStr) {
            toClose.push(tab);
          }
        }
      }
    }
    if (toClose.length > 0) {
      try {
        await vscode.window.tabGroups.close(toClose, true);
      } catch {
        // Ignore if user already closed tab
      }
    }
  }

  private async updateDiffContext(): Promise<void> {
    const pending = this.listPending();
    this.onDidChangePendingEmitter.fire(pending);
    const hasPending = pending.length > 0;
    try {
      await vscode.commands.executeCommand("setContext", "hellogemini.hasPendingDiff", hasPending);
    } catch {
      // Ignore context update failures
    }
  }

  dispose(): void {
    this.rejectAll("Extension disposed");
    this.onDidChangePendingEmitter.dispose();
    this.onDidChangeEmitter.dispose();
  }
}
