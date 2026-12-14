import * as path from "node:path";
import * as vscode from "vscode";
import { SidecarClient } from "./sidecarClient";

function isSecretFilePath(fsPath: string): boolean {
  const base = path.basename(fsPath).toLowerCase();
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.startsWith("id_rsa") ||
    base.includes("secret")
  );
}

function stripFence(raw: string): string {
  let s = raw.replace(/\r\n/g, "\n");
  const fence = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n?```$/;
  const m = fence.exec(s.trim());
  if (m) {
    s = m[1];
  }
  return s;
}

/**
 * Cursor/Continue-style inline ghost-text autocomplete provider backed by
 * the sidecar fast completion endpoint (/api/complete).
 */
export class HelloGeminiInlineCompletionProvider implements vscode.InlineCompletionItemProvider {
  private debounceTimer?: NodeJS.Timeout;
  private pendingResolve?: (items: vscode.InlineCompletionItem[]) => void;

  constructor(
    private readonly sidecar: SidecarClient,
    private readonly getProviderAndModel: () => { provider: string; model: string }
  ) {}

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[]> {
    const enabled = vscode.workspace.getConfiguration("hellogemini").get<boolean>("inlineCompletions", true);
    if (!enabled) return [];
    if (document.uri.scheme !== "file" && document.uri.scheme !== "untitled") return [];
    if (isSecretFilePath(document.uri.fsPath)) return [];
    if (!this.sidecar.getPort()) return [];

    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
    if (linePrefix.trim().length < 3) return [];

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    if (this.pendingResolve) {
      this.pendingResolve([]);
      this.pendingResolve = undefined;
    }

    const startOffset = Math.max(0, document.offsetAt(position) - 1200);
    const prefix = document.getText(new vscode.Range(document.positionAt(startOffset), position));
    const endOffset = Math.min(document.getText().length, document.offsetAt(position) + 400);
    const suffix = document.getText(new vscode.Range(position, document.positionAt(endOffset)));
    const { provider, model } = this.getProviderAndModel();

    return new Promise<vscode.InlineCompletionItem[]>((resolve) => {
      this.pendingResolve = resolve;
      const disp = token.onCancellationRequested(() => {
        if (this.debounceTimer) {
          clearTimeout(this.debounceTimer);
          this.debounceTimer = undefined;
        }
        if (this.pendingResolve === resolve) {
          this.pendingResolve = undefined;
        }
        disp.dispose();
        resolve([]);
      });

      this.debounceTimer = setTimeout(async () => {
        this.debounceTimer = undefined;
        if (token.isCancellationRequested) {
          disp.dispose();
          resolve([]);
          return;
        }
        try {
          const res = await this.sidecar.request<{ ok?: boolean; completion?: string }>(
            "POST",
            "/api/complete",
            {
              prefix,
              suffix,
              languageId: document.languageId,
              path: path.basename(document.fileName || ""),
              provider,
              pin_model: model,
            },
            5000
          );
          if (token.isCancellationRequested || !res?.ok || !res.completion) {
            disp.dispose();
            resolve([]);
            return;
          }
          const clean = stripFence(String(res.completion));
          if (!clean.trim()) {
            disp.dispose();
            resolve([]);
            return;
          }
          disp.dispose();
          if (this.pendingResolve === resolve) this.pendingResolve = undefined;
          resolve([new vscode.InlineCompletionItem(clean, new vscode.Range(position, position))]);
        } catch {
          disp.dispose();
          if (this.pendingResolve === resolve) this.pendingResolve = undefined;
          resolve([]);
        }
      }, 420);
    });
  }
}
