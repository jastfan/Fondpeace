import * as path from "node:path";
import * as vscode from "vscode";
import { SidecarClient } from "./sidecarClient";

export interface NextEditSuggestion {
  path: string;
  line: number;
  col: number;
  old_symbol: string;
  new_symbol: string;
  old_line?: string;
  new_line?: string;
  original_line?: string;
  updated_line?: string;
  preview?: string;
  confidence?: number;
}

/**
 * Next-Edit Prediction (Tab v2): watches recent edits for symbol renames and pattern
 * changes, predicts the next probable edit location across the workspace under a latency
 * budget, highlights the target line, and lets the user jump & apply with Ctrl+Alt+Right.
 */
export class NextEditProvider implements vscode.Disposable {
  private readonly lastSnapshotByUri = new Map<string, string>();
  private debounceTimer?: NodeJS.Timeout;
  private activeSuggestion: NextEditSuggestion | null = null;
  private readonly decorationType: vscode.TextEditorDecorationType;
  private readonly statusBarHint: vscode.StatusBarItem;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly sidecar: SidecarClient,
    private readonly getModelSel: () => { provider: string; model: string },
    private readonly output: vscode.OutputChannel
  ) {
    this.decorationType = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: "rgba(56, 189, 248, 0.12)",
      after: {
        color: "#38BDF8",
        margin: "0 0 0 18px",
      },
    });
    this.statusBarHint = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
    this.statusBarHint.command = "hellogemini.acceptNextEdit";

    this.subscriptions.push(
      this.decorationType,
      this.statusBarHint,
      vscode.workspace.onDidOpenTextDocument((doc) => this.captureSnapshot(doc)),
      vscode.window.onDidChangeActiveTextEditor((ed) => {
        if (ed) this.captureSnapshot(ed.document);
        this.renderDecoration();
      }),
      vscode.workspace.onDidChangeTextDocument((ev) => this.onDocChanged(ev))
    );

    for (const doc of vscode.workspace.textDocuments) {
      this.captureSnapshot(doc);
    }
  }

  private captureSnapshot(doc: vscode.TextDocument): void {
    if (doc.uri.scheme !== "file") return;
    const text = doc.getText();
    if (text.length > 250_000) return;
    if (this.lastSnapshotByUri.size > 30 && !this.lastSnapshotByUri.has(doc.uri.toString())) {
      const firstKey = this.lastSnapshotByUri.keys().next().value;
      if (firstKey) this.lastSnapshotByUri.delete(firstKey);
    }
    if (!this.lastSnapshotByUri.has(doc.uri.toString())) {
      this.lastSnapshotByUri.set(doc.uri.toString(), text);
    }
  }

  private isFeatureEnabled(): boolean {
    const cfg = vscode.workspace.getConfiguration("hellogemini");
    const tabOn = cfg.get<boolean>("inlineCompletions", true);
    const neOn = cfg.get<boolean>("features.nextEditPrediction", true);
    return Boolean(tabOn && neOn);
  }

  private onDocChanged(ev: vscode.TextDocumentChangeEvent): void {
    if (!ev.contentChanges.length || ev.document.uri.scheme !== "file") return;
    const key = ev.document.uri.toString();
    const prevText = this.lastSnapshotByUri.get(key) ?? "";
    const curText = ev.document.getText();
    if (!this.isFeatureEnabled() || !this.sidecar.getPort() || curText.length > 250_000) {
      this.lastSnapshotByUri.set(key, curText);
      return;
    }

    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      void this.predictFromDelta(ev.document, prevText, curText);
    }, 420);
  }

  private async predictFromDelta(doc: vscode.TextDocument, prevText: string, curText: string): Promise<void> {
    const key = doc.uri.toString();
    this.lastSnapshotByUri.set(key, curText);
    if (!prevText || prevText === curText || !this.isFeatureEnabled()) return;

    const folder = vscode.workspace.getWorkspaceFolder(doc.uri) || vscode.workspace.workspaceFolders?.[0];
    if (!folder) return;
    const rel = path.relative(folder.uri.fsPath, doc.uri.fsPath).replace(/\\/g, "/");
    if (!rel || rel.startsWith("..")) return;

    const ed = vscode.window.activeTextEditor;
    const cursorLine = ed && ed.document === doc ? ed.selection.active.line + 1 : 1;
    const { provider, model } = this.getModelSel();

    try {
      const res = await this.sidecar.request<{
        ok: boolean;
        auto_disabled?: boolean;
        reason?: string;
        suggestions?: NextEditSuggestion[];
      }>("POST", "/api/next_edit", {
        path: rel,
        old_text: prevText,
        new_text: curText,
        cursor_line: cursorLine,
        provider,
        pin_model: model,
      }, 2500);

      if (res.auto_disabled) {
        this.activeSuggestion = null;
        this.renderDecoration();
        this.output.appendLine(`[next-edit] Auto-disabled by latency budget: ${res.reason || "slow"}`);
        return;
      }

      if (res.ok && Array.isArray(res.suggestions) && res.suggestions.length > 0) {
        this.activeSuggestion = res.suggestions[0];
        this.renderDecoration();
      } else {
        this.activeSuggestion = null;
        this.renderDecoration();
      }
    } catch {
      // Non-fatal: background prediction only
    }
  }

  private renderDecoration(): void {
    const ed = vscode.window.activeTextEditor;
    const s = this.activeSuggestion;
    if (!s) {
      if (ed) ed.setDecorations(this.decorationType, []);
      this.statusBarHint.hide();
      return;
    }

    this.statusBarHint.text = `$(arrow-right) Next Edit: ${path.basename(s.path)}:${s.line} (${s.old_symbol}->${s.new_symbol})`;
    const updTxt = (s.new_line ?? s.updated_line ?? "").trim();
    this.statusBarHint.tooltip = `Press Ctrl+Alt+Right or click to jump & apply: ${updTxt}`;
    this.statusBarHint.show();

    if (!ed) return;
    const folder = vscode.workspace.getWorkspaceFolder(ed.document.uri) || vscode.workspace.workspaceFolders?.[0];
    const activeRel = folder ? path.relative(folder.uri.fsPath, ed.document.uri.fsPath).replace(/\\/g, "/") : "";
    if (activeRel !== s.path) {
      ed.setDecorations(this.decorationType, []);
      return;
    }

    const lnIdx = Math.max(0, Math.min(ed.document.lineCount - 1, s.line - 1));
    const lineRange = ed.document.lineAt(lnIdx).range;
    ed.setDecorations(this.decorationType, [{
      range: lineRange,
      renderOptions: {
        after: {
          contentText: `  $(sparkle) Next Edit -> ${updTxt.slice(0, 64)} (Ctrl+Alt+Right)`,
        },
      },
    }]);
  }

  async jumpAndApply(): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage("Restricted Mode: Next-Edit apply requires Workspace Trust.");
      return;
    }
    const s = this.activeSuggestion;
    if (!s) {
      void vscode.window.showInformationMessage("No pending Next-Edit prediction right now.");
      return;
    }
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return;

    const targetUri = vscode.Uri.file(path.resolve(folder.uri.fsPath, s.path));
    const doc = await vscode.workspace.openTextDocument(targetUri);
    const ed = await vscode.window.showTextDocument(doc, { preview: false });
    const lnIdx = Math.max(0, Math.min(doc.lineCount - 1, s.line - 1));
    const lineObj = doc.lineAt(lnIdx);
    const beforeDoc = doc.getText();

    const origLine = s.old_line ?? s.original_line ?? "";
    const updLine = s.new_line ?? s.updated_line ?? "";
    if ((origLine && lineObj.text === origLine) || (s.old_symbol && lineObj.text.includes(s.old_symbol))) {
      const replacement = origLine && lineObj.text === origLine && updLine
        ? updLine
        : lineObj.text.replace(new RegExp(`\\b${s.old_symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), s.new_symbol);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(targetUri, lineObj.range, replacement);
      const ok = await vscode.workspace.applyEdit(edit);
      if (ok) {
        const pos = new vscode.Position(lnIdx, Math.max(0, replacement.indexOf(s.new_symbol)));
        ed.selection = new vscode.Selection(pos, pos);
        ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
        this.activeSuggestion = null;
        this.renderDecoration();
        await this.predictFromDelta(doc, beforeDoc, doc.getText());
      }
    } else {
      const pos = new vscode.Position(lnIdx, 0);
      ed.selection = new vscode.Selection(pos, pos);
      ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
      this.activeSuggestion = null;
      this.renderDecoration();
    }
  }

  dispose(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    for (const d of this.subscriptions) d.dispose();
  }
}
