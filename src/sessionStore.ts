import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { ApprovalCardPayload } from "./vscodeTools";

export type AgentMode = "agent" | "plan" | "ask";
export type AgentRole =
  | "manager"
  | "assistant"
  | "github_scout"
  | "coder"
  | "cross_folder"
  | "scraper"
  | "architect"
  | "debugger"
  | "refactorer"
  | "ui_designer"
  | "tester"
  | "reviewer"
  | "security"
  | "devops_ci"
  | "sql_db"
  | "perf_profiler"
  | "researcher"
  | "planner"
  | "docs"
  | "improver"
  | (string & {});

const VALID_ROLES: ReadonlySet<string> = new Set([
  "manager",
  "assistant",
  "github_scout",
  "coder",
  "cross_folder",
  "scraper",
  "architect",
  "debugger",
  "refactorer",
  "ui_designer",
  "tester",
  "reviewer",
  "security",
  "researcher",
  "planner",
  "docs",
  "improver",
]);
export function normalizeRole(raw?: string): AgentRole {
  const r = String(raw || "coder").trim().toLowerCase();
  if (VALID_ROLES.has(r)) return r as AgentRole;
  if (/^[a-z0-9_-]{2,40}$/.test(r)) return r as AgentRole;
  return "coder";
}

export interface PastedBlockSummary {
  id: string;
  label: string;
  lines: number;
  bytes: number;
  preview?: string;
}

export interface SavedChatItem {
  kind: "message" | "tool" | "plan" | "card";
  id?: string;
  role?: "user" | "assistant" | "error";
  text?: string;
  meta?: string;
  pastedBlocks?: PastedBlockSummary[];
  action?: string;
  target?: string;
  batch?: string;
  result?: string;
  toolStatus?: "running" | "ok" | "error" | "cancelled";
  goal?: string;
  steps?: string[];
  files?: string[];
  card?: ApprovalCardPayload;
}

export interface SavedSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  mode: AgentMode;
  role?: AgentRole;
  provider: string;
  model: string;
  workspacePath?: string;
  workspaceName?: string;
  items: SavedChatItem[];
  sidecarHistory: string[];
}

export interface SessionSummary {
  id: string;
  title: string;
  updatedAt: number;
  mode: AgentMode;
  role?: AgentRole;
  workspacePath?: string;
  workspaceName?: string;
  turnCount: number;
  active: boolean;
}

const SESSIONS_KEY = "fondpeace.globalSessions.v2";
const ACTIVE_SESSION_KEY = "fondpeace.globalActiveSessionId.v2";
const LEGACY_SESSIONS_KEY = "fondpeace.sessions.v1";
const LEGACY_HG_SESSIONS_KEY = "hellogemini.sessions.v1";
const LEGACY_ACTIVE_SESSION_KEY = "fondpeace.activeSessionId.v1";
const MAX_SESSIONS = 80;
const MAX_ITEMS = 250;
const MAX_HISTORY_TURNS = 50;

function globalSessionsFilePath(): string {
  const dir = path.join(os.homedir(), ".fondpeace");
  return path.join(dir, "sessions.json");
}

function makeSession(
  mode: AgentMode,
  provider: string,
  model: string,
  role: AgentRole = "coder",
  workspacePath = ""
): SavedSession {
  const now = Date.now();
  const wsPath = workspacePath ? path.resolve(workspacePath) : "";
  return {
    id: `s-${now.toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
    title: "New Chat",
    createdAt: now,
    updatedAt: now,
    mode,
    role,
    provider,
    model,
    workspacePath: wsPath || undefined,
    workspaceName: wsPath ? path.basename(wsPath) : undefined,
    items: [],
    sidecarHistory: [],
  };
}

function sanitizeLoadedSession(raw: SavedSession): SavedSession {
  const items = Array.isArray(raw.items) ? raw.items.map((it) => {
    if (it.kind === "tool" && it.toolStatus === "running") {
      return { ...it, toolStatus: "cancelled" as const, result: "Interrupted before completion" };
    }
    if (it.kind === "card" && it.card && (it.card.status === "pending" || it.card.status === "running")) {
      return {
        ...it,
        card: {
          ...it.card,
          status: "rejected" as const,
          output: it.card.output || "Interrupted before approval completed",
        },
      };
    }
    return it;
  }) : [];

  const wsPath = raw.workspacePath ? String(raw.workspacePath) : undefined;
  return {
    id: String(raw.id || makeSession("agent", "lmstudio", "auto").id),
    title: String(raw.title || "Saved Chat"),
    createdAt: Number(raw.createdAt || Date.now()),
    updatedAt: Number(raw.updatedAt || Date.now()),
    mode: raw.mode === "plan" || raw.mode === "ask" ? raw.mode : "agent",
    role: normalizeRole(raw.role),
    provider: String(raw.provider || "lmstudio"),
    model: String(raw.model || "auto"),
    workspacePath: wsPath,
    workspaceName: raw.workspaceName ? String(raw.workspaceName) : (wsPath ? path.basename(wsPath) : undefined),
    items: items.slice(-MAX_ITEMS),
    sidecarHistory: Array.isArray(raw.sidecarHistory)
      ? raw.sidecarHistory.filter((x) => typeof x === "string").slice(-MAX_HISTORY_TURNS)
      : [],
  };
}

export class SessionStore {
  private sessions: SavedSession[];
  private activeId: string;
  private currentWorkspacePath: string;

  constructor(
    private readonly storage: vscode.Memento,
    defaultProvider: string,
    defaultMode: AgentMode,
    legacyWorkspaceStorage?: vscode.Memento,
    workspacePath = ""
  ) {
    this.currentWorkspacePath = workspacePath ? path.resolve(workspacePath) : "";
    const diskList = this.readDiskSessions();
    const globalV2 = this.storage.get<SavedSession[]>(SESSIONS_KEY, []);
    const globalLegacy = this.storage.get<SavedSession[]>(LEGACY_SESSIONS_KEY, []);
    const wsLegacy1 = legacyWorkspaceStorage?.get<SavedSession[]>(LEGACY_SESSIONS_KEY, []) || [];
    const wsLegacy2 = legacyWorkspaceStorage?.get<SavedSession[]>(LEGACY_HG_SESSIONS_KEY, []) || [];

    this.sessions = this.mergeSessionLists([...diskList, ...globalV2, ...globalLegacy, ...wsLegacy1, ...wsLegacy2]);

    const savedActive =
      this.storage.get<string>(ACTIVE_SESSION_KEY) ||
      this.storage.get<string>(LEGACY_ACTIVE_SESSION_KEY) ||
      legacyWorkspaceStorage?.get<string>(LEGACY_ACTIVE_SESSION_KEY, "") ||
      "";
    const match = this.sessions.find((s) => s.id === savedActive);
    if (match) {
      this.activeId = match.id;
    } else if (this.sessions.length > 0) {
      this.activeId = this.sessions[0].id;
    } else {
      const fresh = makeSession(defaultMode, defaultProvider, "auto", "coder", this.currentWorkspacePath);
      this.sessions = [fresh];
      this.activeId = fresh.id;
    }
    if (wsLegacy1.length > 0 || wsLegacy2.length > 0 || globalLegacy.length > 0) {
      void this.persist();
    }
  }

  private readDiskSessions(): SavedSession[] {
    try {
      const fp = globalSessionsFilePath();
      if (!fs.existsSync(fp)) return [];
      const raw = JSON.parse(fs.readFileSync(fp, "utf8"));
      return Array.isArray(raw) ? raw.map(sanitizeLoadedSession) : [];
    } catch {
      return [];
    }
  }

  private mergeSessionLists(list: SavedSession[]): SavedSession[] {
    const byId = new Map<string, SavedSession>();
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const clean = sanitizeLoadedSession(raw);
      const prev = byId.get(clean.id);
      if (!prev || clean.updatedAt >= prev.updatedAt) {
        if (prev && clean.items.length < prev.items.length) {
          byId.set(clean.id, prev);
        } else {
          byId.set(clean.id, clean);
        }
      }
    }
    return Array.from(byId.values())
      .filter((s) => s.items.length > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SESSIONS);
  }

  syncFromDisk(): void {
    const disk = this.readDiskSessions();
    if (!disk.length) return;
    const active = this.sessions.find((s) => s.id === this.activeId);
    const merged = this.mergeSessionLists([...this.sessions, ...disk]);
    if (active && active.items.length === 0 && !merged.some((s) => s.id === active.id)) {
      merged.unshift(active);
    }
    this.sessions = merged.slice(0, MAX_SESSIONS);
  }

  setCurrentWorkspacePath(wsPath: string): void {
    this.currentWorkspacePath = wsPath ? path.resolve(wsPath) : "";
  }

  getKnownWorkspacePaths(): string[] {
    const seen = new Set<string>();
    for (const s of this.sessions) {
      if (s.workspacePath && fs.existsSync(s.workspacePath)) {
        seen.add(s.workspacePath);
      }
    }
    return Array.from(seen);
  }

  getActiveSession(): SavedSession {
    let found = this.sessions.find((s) => s.id === this.activeId);
    if (!found) {
      found = makeSession("agent", "lmstudio", "auto", "coder", this.currentWorkspacePath);
      this.sessions.unshift(found);
      this.activeId = found.id;
    }
    return found;
  }

  listSummaries(): SessionSummary[] {
    this.syncFromDisk();
    return this.sessions
      .filter((s) => s.items.length > 0 || s.id === this.activeId)
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => ({
        id: s.id,
        title: s.title,
        updatedAt: s.updatedAt,
        mode: s.mode,
        role: normalizeRole(s.role),
        workspacePath: s.workspacePath,
        workspaceName: s.workspaceName || (s.workspacePath ? path.basename(s.workspacePath) : undefined),
        turnCount: s.items.filter((i) => i.kind === "message" && i.role === "user").length,
        active: s.id === this.activeId,
      }));
  }

  recordUserPrompt(
    text: string,
    mode: AgentMode,
    provider: string,
    model: string,
    role?: AgentRole,
    displayTitle?: string,
    pastedBlocks?: PastedBlockSummary[],
    displayText?: string
  ): void {
    const s = this.getActiveSession();
    const isFirst = s.items.every((i) => i.kind !== "message" || i.role !== "user");
    const rawTitleSrc = (displayTitle || text).replace(/\s+/g, " ").trim();
    if (isFirst) {
      s.title = rawTitleSrc.slice(0, 62) || "Chat";
    }
    s.mode = mode;
    if (role) s.role = normalizeRole(role);
    s.provider = provider;
    s.model = model;
    if (this.currentWorkspacePath && !s.workspacePath) {
      s.workspacePath = this.currentWorkspacePath;
      s.workspaceName = path.basename(this.currentWorkspacePath);
    }
    s.updatedAt = Date.now();
    s.items.push({
      kind: "message",
      role: "user",
      text: displayText ?? text,
      pastedBlocks: pastedBlocks && pastedBlocks.length ? pastedBlocks : undefined,
    });
    s.sidecarHistory.push(`USER: ${text}`);
    this.trimSession(s);
    void this.persist();
  }

  recordToolStep(action: string, target: string, batch: string): void {
    const s = this.getActiveSession();
    s.updatedAt = Date.now();
    s.items.push({
      kind: "tool",
      action,
      target,
      batch,
      toolStatus: "running",
      result: "",
    });
    this.trimSession(s);
    void this.persist();
  }

  recordToolResult(action: string, resultText: string): void {
    const s = this.getActiveSession();
    s.updatedAt = Date.now();
    const norm = String(resultText || "");
    const status: SavedChatItem["toolStatus"] =
      norm.startsWith("Cancelled:") || norm === "user ne mana kiya"
        ? "cancelled"
        : norm.startsWith("ERROR:")
          ? "error"
          : "ok";

    let idx = -1;
    for (let i = s.items.length - 1; i >= 0; i--) {
      const it = s.items[i];
      if (it.kind === "tool" && it.toolStatus === "running" && (!action || it.action === action)) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      for (let i = s.items.length - 1; i >= 0; i--) {
        if (s.items[i].kind === "tool" && s.items[i].toolStatus === "running") {
          idx = i;
          break;
        }
      }
    }
    if (idx !== -1) {
      s.items[idx] = {
        ...s.items[idx],
        toolStatus: status,
        result: norm.slice(0, 3000),
      };
      void this.persist();
    }
  }

  recordPlan(goal: string, steps: string[], files: string[]): void {
    const s = this.getActiveSession();
    s.updatedAt = Date.now();
    s.items.push({ kind: "plan", goal, steps, files });
    this.trimSession(s);
    void this.persist();
  }

  upsertCard(card: ApprovalCardPayload): void {
    const s = this.getActiveSession();
    s.updatedAt = Date.now();
    const idx = s.items.findIndex((it) => it.kind === "card" && it.id === card.id);
    const clonedCard: ApprovalCardPayload = { ...card };
    if (idx !== -1) {
      s.items[idx] = { kind: "card", id: card.id, card: clonedCard };
    } else {
      s.items.push({ kind: "card", id: card.id, card: clonedCard });
      this.trimSession(s);
    }
    void this.persist();
  }

  recordAssistantDone(text: string, meta: string): void {
    const s = this.getActiveSession();
    s.updatedAt = Date.now();
    if (text) {
      s.items.push({ kind: "message", role: "assistant", text, meta });
      s.sidecarHistory.push(`ASSISTANT: ${text.slice(0, 4000)}`);
    }
    this.trimSession(s);
    void this.persist();
  }

  recordError(text: string): void {
    const s = this.getActiveSession();
    s.updatedAt = Date.now();
    for (const it of s.items) {
      if (it.kind === "tool" && it.toolStatus === "running") {
        it.toolStatus = "error";
      }
    }
    s.items.push({ kind: "message", role: "error", text });
    if (s.sidecarHistory.length > 0 && s.sidecarHistory[s.sidecarHistory.length - 1].startsWith("USER: ")) {
      s.sidecarHistory.pop();
    }
    this.trimSession(s);
    void this.persist();
  }

  startNewSession(mode: AgentMode, provider: string, model: string, role: AgentRole = "coder"): SavedSession {
    this.sessions = this.sessions.filter((s) => s.items.length > 0);
    const fresh = makeSession(mode, provider, model, role, this.currentWorkspacePath);
    this.sessions.unshift(fresh);
    if (this.sessions.length > MAX_SESSIONS) {
      this.sessions = this.sessions.slice(0, MAX_SESSIONS);
    }
    this.activeId = fresh.id;
    void this.persist();
    return fresh;
  }

  selectSession(id: string): SavedSession | undefined {
    this.syncFromDisk();
    const target = this.sessions.find((s) => s.id === id);
    if (!target) return undefined;
    this.sessions = this.sessions.filter((s) => s.id === id || s.items.length > 0);
    this.activeId = target.id;
    void this.persist();
    return target;
  }

  deleteSession(id: string, fallbackMode: AgentMode, fallbackProvider: string): SavedSession {
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (this.activeId === id || !this.sessions.some((s) => s.id === this.activeId)) {
      if (this.sessions.length > 0) {
        this.activeId = this.sessions[0].id;
      } else {
        const fresh = makeSession(fallbackMode, fallbackProvider, "auto", "coder", this.currentWorkspacePath);
        this.sessions = [fresh];
        this.activeId = fresh.id;
      }
    }
    void this.persist();
    return this.getActiveSession();
  }

  updateActivePreferences(mode: AgentMode, provider: string, model: string, role?: AgentRole): void {
    const s = this.getActiveSession();
    s.mode = mode;
    if (role) s.role = normalizeRole(role);
    s.provider = provider;
    s.model = model;
    void this.persist();
  }

  private trimSession(s: SavedSession): void {
    if (s.items.length > MAX_ITEMS) {
      s.items = s.items.slice(-MAX_ITEMS);
    }
    if (s.sidecarHistory.length > MAX_HISTORY_TURNS) {
      s.sidecarHistory = s.sidecarHistory.slice(-MAX_HISTORY_TURNS);
    }
  }

  private async persist(): Promise<void> {
    const disk = this.readDiskSessions();
    const toStore = this.mergeSessionLists([...this.sessions, ...disk]).slice(0, MAX_SESSIONS);
    const activeObj = this.sessions.find((s) => s.id === this.activeId);
    const stateList = activeObj && activeObj.items.length === 0 ? [activeObj, ...toStore].slice(0, MAX_SESSIONS) : toStore;
    try {
      const fp = globalSessionsFilePath();
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      fs.writeFileSync(fp, JSON.stringify(toStore), "utf8");
    } catch {
      // Ignore disk write issues cleanly
    }
    await this.storage.update(SESSIONS_KEY, stateList);
    await this.storage.update(ACTIVE_SESSION_KEY, this.activeId);
  }
}
