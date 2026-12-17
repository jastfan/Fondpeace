import { ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import * as vscode from "vscode";
import { SecretManager } from "./secrets";

export const FEATURE_FLAG_KEYS = [
  "composerReview",
  "shadowVerify",
  "semanticIndexV2",
  "nextEditPrediction",
  "memoriesAndCustomCommands",
  "backgroundAgentsAndArtifacts",
  "browserPreviewAgent",
  "docsAndWebContext",
  "hooksAndAllowlist",
  "modelRouterAndEval",
] as const;

export function readFeatureFlags(): Record<string, boolean> {
  const cfg = vscode.workspace.getConfiguration("fondpeace");
  const out: Record<string, boolean> = {};
  for (const k of FEATURE_FLAG_KEYS) {
    out[k] = Boolean(cfg.get<boolean>(`features.${k}`, true));
  }
  return out;
}

export interface AgentRoleInfo {
  id: string;
  name: string;
  category?: string;
  access?: string;
  read_only: boolean;
  cross_folder?: boolean;
  summary: string;
  starter?: string;
}

export interface TokenUsageSummary {
  prompt: number;
  output: number;
  cached: number;
  thoughts: number;
  total: number;
}

export interface SidecarHealth {
  ok: boolean;
  pid?: number;
  sidecar_dir?: string;
  state_dir?: string;
  root?: string;
  running?: boolean;
  providers?: ProviderStatus[];
  roles?: AgentRoleInfo[];
  agents_dir?: string;
  allowed_folders?: string[];
  settings?: Record<string, unknown>;
  usage?: Record<string, unknown>;
  token_usage?: TokenUsageSummary;
  rules_files?: string[];
}

export interface ProviderStatus {
  id: string;
  name: string;
  free: boolean;
  no_key: boolean;
  ready: boolean;
  active_keys: number;
  model_count: number;
  fast_models: string[];
  smart_models: string[];
  no_tools_models?: string[];
  env_var: string;
}

export interface SseEvent {
  id: number;
  ts: number;
  type: string;
  data: Record<string, unknown>;
}

export function resolveSidecarScript(): string {
  // Always resolves relative to __dirname (dist/sidecar/web.py) — never traverses parent directories.
  return path.join(__dirname, "sidecar", "web.py");
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error("Could not allocate local port")));
      }
    });
  });
}

function getPythonCommand(): string {
  const configured = vscode.workspace.getConfiguration("fondpeace").get<string>("pythonPath", "").trim();
  if (configured) return configured;
  return process.platform === "win32" ? "python" : "python3";
}

function getWorkspaceRoot(fallbackDir: string): string {
  const folders = vscode.workspace.workspaceFolders;
  if (folders && folders.length > 0) {
    return folders[0].uri.fsPath;
  }
  return fallbackDir;
}

export class SidecarClient extends vscode.Disposable {
  private proc: ChildProcess | null = null;
  private port: number | null = null;
  private sseReq: http.ClientRequest | null = null;
  private lastEventId = 0;
  private disposed = false;
  private startPromise: Promise<number> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;

  private readonly onSseEmitter = new vscode.EventEmitter<SseEvent>();
  private readonly onStatusEmitter = new vscode.EventEmitter<{ status: "starting" | "ready" | "offline" | "error"; detail?: string; port?: number; pid?: number }>();

  public readonly onSseEvent = this.onSseEmitter.event;
  public readonly onStatusChanged = this.onStatusEmitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly secretManager: SecretManager,
    public readonly output: vscode.OutputChannel
  ) {
    super(() => this.dispose());
  }

  getPort(): number | null {
    return this.port;
  }

  getPid(): number | null {
    return this.proc?.pid ?? null;
  }

  async ensureStarted(): Promise<number> {
    if (this.port && this.proc && !this.proc.killed) {
      return this.port;
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    this.startPromise = this.spawnSidecar().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async spawnSidecar(): Promise<number> {
    const webPy = resolveSidecarScript();
    if (!fs.existsSync(webPy)) {
      throw new Error(`Bundled sidecar missing at ${webPy}`);
    }

    const stateDir = this.context.globalStorageUri.fsPath;
    fs.mkdirSync(stateDir, { recursive: true });
    const workspaceRoot = getWorkspaceRoot(path.join(stateDir, "default-workspace"));
    fs.mkdirSync(workspaceRoot, { recursive: true });

    const chosenPort = await findFreePort();
    const { env: secretEnv, unset } = await this.secretManager.buildRuntimeEnv();
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...secretEnv,
      PYTHONUNBUFFERED: "1",
      FONDPEACE_STATE_DIR: stateDir,
      FONDPEACE_EXTENSION_ROOT: this.context.extensionPath,
      FONDPEACE_NO_DOTENV: "1",
      FONDPEACE_NO_DOTENV_WRITE: "1",
      FONDPEACE_VSCODE_TOOLS: "1",
      HELLOGEMINI_STATE_DIR: stateDir,
      HELLOGEMINI_EXTENSION_ROOT: this.context.extensionPath,
      HELLOGEMINI_NO_DOTENV: "1",
      HELLOGEMINI_NO_DOTENV_WRITE: "1",
      HELLOGEMINI_VSCODE_TOOLS: "1",
    };
    for (const k of unset) {
      delete childEnv[k];
    }

    const pyCmd = getPythonCommand();
    this.onStatusEmitter.fire({ status: "starting" });
    this.output.appendLine(`[sidecar] Spawning ${pyCmd} -u "${webPy}" "${workspaceRoot}" --port ${chosenPort}`);

    const child = spawn(pyCmd, ["-u", webPy, workspaceRoot, "--port", String(chosenPort)], {
      cwd: stateDir,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    this.proc = child;
    this.port = null;
    this.lastEventId = 0;

    let stderrTail = "";
    let exitedEarly = false;

    child.stdout?.on("data", (chunk: Buffer) => {
      const txt = chunk.toString("utf8");
      for (const ln of txt.split(/\r?\n/)) {
        if (ln.trim()) this.output.appendLine(`[py] ${ln}`);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const txt = chunk.toString("utf8");
      stderrTail = (stderrTail + txt).slice(-1200);
      for (const ln of txt.split(/\r?\n/)) {
        if (ln.trim()) this.output.appendLine(`[py:err] ${ln}`);
      }
    });
    child.on("exit", (code, sig) => {
      exitedEarly = true;
      this.output.appendLine(`[sidecar] Process exited (code=${code}, signal=${sig})`);
      if (this.proc === child) {
        this.proc = null;
        this.port = null;
        this.closeSse();
        if (!this.disposed) {
          this.onStatusEmitter.fire({ status: "offline", detail: `Exited (${code ?? sig})` });
        }
      }
    });

    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (exitedEarly) {
        throw new Error(`Python sidecar exited before becoming ready: ${stderrTail || "unknown error"}`);
      }
      try {
        const health = await this.rawRequest<SidecarHealth>(chosenPort, "GET", "/api/health", undefined, 1000);
        if (health && health.ok) {
          this.port = chosenPort;
          this.output.appendLine(`[sidecar] Healthy on 127.0.0.1:${chosenPort} (pid=${health.pid}, dir=${health.sidecar_dir})`);
          this.onStatusEmitter.fire({ status: "ready", port: chosenPort, pid: health.pid });
          this.connectSse(chosenPort);
          return chosenPort;
        }
      } catch {
        // Retry until bound
      }
    }

    try {
      child.kill();
    } catch {
      // Ignore
    }
    throw new Error(`Python sidecar did not respond on 127.0.0.1:${chosenPort} within 12s. ${stderrTail}`);
  }

  private connectSse(port: number): void {
    this.closeSse();
    if (this.disposed || this.port !== port) return;

    const ssePath = this.lastEventId > 0 ? `/api/events?after=${this.lastEventId}` : "/api/events";
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: ssePath,
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          this.output.appendLine(`[sse] Unexpected status ${res.statusCode}`);
          res.resume();
          this.scheduleSseReconnect(port);
          return;
        }
        this.output.appendLine(`[sse] Connected to http://127.0.0.1:${port}${ssePath}`);
        let buffer = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk.replace(/\r\n/g, "\n");
          let sepIdx: number;
          while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
            const rawFrame = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            this.handleSseFrame(rawFrame);
          }
        });
        res.on("end", () => {
          this.output.appendLine("[sse] Stream ended");
          this.scheduleSseReconnect(port);
        });
        res.on("error", (err) => {
          this.output.appendLine(`[sse] Stream error: ${err.message}`);
          this.scheduleSseReconnect(port);
        });
      }
    );

    req.on("error", (err) => {
      if (!this.disposed && this.port === port) {
        this.output.appendLine(`[sse] Request error: ${err.message}`);
        this.scheduleSseReconnect(port);
      }
    });
    req.end();
    this.sseReq = req;
  }

  private handleSseFrame(frame: string): void {
    const lines = frame.split("\n");
    let frameId: number | null = null;
    const dataParts: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("id:")) {
        const parsed = parseInt(line.slice(3).trim(), 10);
        if (!Number.isNaN(parsed)) frameId = parsed;
      } else if (line.startsWith("data:")) {
        dataParts.push(line.slice(5).trimStart());
      }
    }
    if (dataParts.length === 0) return;
    try {
      const evt = JSON.parse(dataParts.join("\n")) as SseEvent;
      const eid = frameId ?? evt.id;
      if (typeof eid === "number" && eid > this.lastEventId) {
        this.lastEventId = eid;
      }
      this.onSseEmitter.fire(evt);
    } catch {
      // Ignore malformed SSE payload
    }
  }

  private scheduleSseReconnect(port: number): void {
    if (this.disposed || this.port !== port || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && this.port === port) {
        this.connectSse(port);
      }
    }, 1000);
  }

  private closeSse(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sseReq) {
      try {
        this.sseReq.destroy();
      } catch {
        // Ignore
      }
      this.sseReq = null;
    }
  }

  async request<T = Record<string, unknown>>(method: "GET" | "POST", urlPath: string, body?: unknown, timeoutMs = 30000): Promise<T> {
    const p = await this.ensureStarted();
    return this.rawRequest<T>(p, method, urlPath, body, timeoutMs);
  }

  private rawRequest<T>(port: number, method: "GET" | "POST", urlPath: string, body?: unknown, timeoutMs = 30000): Promise<T> {
    return new Promise((resolve, reject) => {
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: urlPath,
          method,
          headers: payload
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
            : undefined,
          timeout: timeoutMs,
        },
        (res) => {
          let raw = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            raw += chunk;
          });
          res.on("end", () => {
            try {
              const parsed = JSON.parse(raw || "{}") as T & { error?: string };
              if ((res.statusCode || 500) >= 400 && parsed && typeof parsed === "object" && parsed.error) {
                reject(new Error(parsed.error));
                return;
              }
              resolve(parsed);
            } catch {
              reject(new Error(`Invalid JSON from sidecar (${res.statusCode}): ${raw.slice(0, 200)}`));
            }
          });
        }
      );
      req.on("error", reject);
      req.on("timeout", () => {
        req.destroy(new Error(`Sidecar ${method} ${urlPath} timed out (${timeoutMs}ms)`));
      });
      if (payload) req.write(payload);
      req.end();
    });
  }

  async pushRuntimeEnv(): Promise<SidecarHealth> {
    const { env, unset } = await this.secretManager.buildRuntimeEnv();
    return this.request<SidecarHealth>("POST", "/api/runtime_env", { env, unset }, 15000);
  }

  async syncWorkspace(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0 || !this.port) return;
    const root = folders[0].uri.fsPath;
    try {
      const h = await this.rawRequest<SidecarHealth>(this.port, "GET", "/api/health", undefined, 2000);
      if (h.root && path.resolve(h.root) !== path.resolve(root) && !h.running) {
        await this.rawRequest(this.port, "POST", "/api/workspace", { root }, 5000);
      }
    } catch (err) {
      this.output.appendLine(`[sidecar] Workspace sync skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async restart(): Promise<number> {
    this.stop();
    return this.ensureStarted();
  }

  stop(): void {
    this.closeSse();
    if (this.proc) {
      const p = this.proc;
      this.proc = null;
      this.port = null;
      try {
        p.kill();
      } catch {
        // Ignore
      }
    }
  }

  override dispose(): void {
    this.disposed = true;
    this.stop();
    this.onSseEmitter.dispose();
    this.onStatusEmitter.dispose();
  }
}
