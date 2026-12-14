import * as path from "node:path";
import * as vscode from "vscode";
import { CheckpointManager } from "./checkpointStore";
import { DiffManager } from "./diffManager";
import { SidecarClient } from "./sidecarClient";
import { VscodeToolHost } from "./vscodeTools";

export interface InlineEditProviderInfo {
  provider: string;
  model: string;
}

interface InlineEditResponse {
  ok: boolean;
  path?: string;
  explanation?: string;
  diff?: string;
  new_content?: string;
  syntax_errors?: string[];
  error?: string;
}

export async function runInlineEdit(
  sidecar: SidecarClient,
  diffManager: DiffManager,
  toolHost: VscodeToolHost,
  getProviderModel: () => InlineEditProviderInfo,
  checkpoints?: CheckpointManager
): Promise<void> {
  if (!vscode.workspace.isTrusted) {
    vscode.window.showWarningMessage("HelloGemini Ctrl+K is disabled in Restricted Mode. Trust the workspace folder to enable edits.");
    return;
  }

  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage("HelloGemini Ctrl+K: Open a workspace file first.");
    return;
  }

  if (editor.document.uri.scheme !== "file") {
    vscode.window.showInformationMessage("HelloGemini Ctrl+K works on workspace files.");
    return;
  }

  let relPath: string;
  try {
    const rootFs = path.resolve(toolHost.getWorkspaceRoot());
    const fileFs = path.resolve(editor.document.uri.fsPath);
    const rel = path.relative(rootFs, fileFs).replace(/\\/g, "/");
    if (!rel || rel.startsWith("../") || path.isAbsolute(rel)) {
      vscode.window.showErrorMessage("HelloGemini Ctrl+K: Active file is outside the open workspace.");
      return;
    }
    relPath = rel;
  } catch (err) {
    vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
    return;
  }

  const sel = editor.selection;
  const startLine = sel.start.line + 1;
  const endLine = sel.end.line + 1;
  const cursorLine = sel.active.line + 1;
  const selectedText = sel.isEmpty ? "" : editor.document.getText(sel);
  const { provider, model } = getProviderModel();

  const rangeLabel = sel.isEmpty ? `cursor line ${cursorLine}` : `lines ${startLine}-${endLine}`;
  const instruction = await vscode.window.showInputBox({
    title: "HelloGemini Inline Edit (Ctrl+K)",
    prompt: `Edit ${relPath} (${rangeLabel}) using ${provider}${model && model !== "auto" ? ` (${model})` : ""}`,
    placeHolder: "Describe the edit (e.g. Add a docstring, add a comment, fix error handling)...",
    ignoreFocusOut: true,
  });

  if (!instruction || !instruction.trim()) {
    return;
  }

  const oldContent = editor.document.getText().replace(/\r\n/g, "\n");
  let res: InlineEditResponse;
  try {
    res = await vscode.window.withProgress<InlineEditResponse>(
      {
        location: vscode.ProgressLocation.Notification,
        title: `HelloGemini Ctrl+K: Generating edit for ${relPath}...`,
        cancellable: false,
      },
      async () =>
        sidecar.request<InlineEditResponse>(
          "POST",
          "/api/inline_edit",
          {
            path: relPath,
            instruction: instruction.trim(),
            selected_text: selectedText,
            start_line: startLine,
            end_line: endLine,
            cursor_line: cursorLine,
            file_content: oldContent,
            apply: false,
            provider,
            pin_model: model,
          },
          180000
        )
    );
  } catch (err) {
    vscode.window.showErrorMessage(`HelloGemini Ctrl+K failed: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  if (!res.ok || typeof res.new_content !== "string") {
    vscode.window.showErrorMessage(`HelloGemini Ctrl+K failed: ${res.error || "Invalid response from model"}`);
    return;
  }

  const diffId = `ctrlk-${Date.now().toString(36)}`;
  const explanation = (res.explanation || instruction.trim()).slice(0, 140);
  const newContent = res.new_content;

  if (oldContent === newContent.replace(/\r\n/g, "\n")) {
    vscode.window.showInformationMessage("HelloGemini Ctrl+K: Model proposed no changes.");
    return;
  }

  if (Array.isArray(res.syntax_errors) && res.syntax_errors.length > 0) {
    vscode.window.showWarningMessage(`Ctrl+K syntax note: ${res.syntax_errors.join("; ")}`);
  }

  toolHost.emitCard({
    id: diffId,
    kind: "inline_edit",
    title: `Ctrl+K Inline Edit: ${relPath}`,
    path: relPath,
    diffText: res.diff || "",
    status: "pending",
  });

  const decisionPromise = diffManager.createAndWaitDiff({
    id: diffId,
    relPath,
    targetUri: editor.document.uri,
    oldContent,
    newContent,
    isNew: false,
    title: `Ctrl+K Diff: ${relPath} (Apply / Reject)`,
    onBeforeApply: () => {
      checkpoints?.beginTask(`Ctrl+K ${relPath}`);
      checkpoints?.recordBeforeWrite(relPath, true, oldContent, `Ctrl+K ${relPath}`);
    },
    onSettled: (dec, error) => {
      checkpoints?.endTask();
      toolHost.updateCard({
        id: diffId,
        kind: "inline_edit",
        title: `Ctrl+K Inline Edit: ${relPath}`,
        path: relPath,
        diffText: res.diff || "",
        status: error ? "error" : dec === "applied" ? "applied" : "rejected",
        output: error || explanation,
      });
    },
  });

  void vscode.window
    .showInformationMessage(
      `Ctrl+K Diff ready (${relPath}): ${explanation}`,
      "Apply Edit",
      "Reject"
    )
    .then(async (choice) => {
      if (!diffManager.hasPending(diffId)) return;
      if (choice === "Apply Edit") {
        await diffManager.applyDiff(diffId);
      } else if (choice === "Reject") {
        await diffManager.rejectDiff(diffId);
      }
    });

  const finalDecision = await decisionPromise;
  if (finalDecision === "applied") {
    vscode.window.showInformationMessage(`Applied Ctrl+K edit to ${relPath}.`);
  }
}
