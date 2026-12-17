import * as crypto from "node:crypto";
import * as vscode from "vscode";

export interface LauncherState {
  mode: string;
  role: string;
  provider: string;
  model: string;
  sidecarStatus: string;
  port?: number;
  trusted: boolean;
  inlineCompletions: boolean;
  nativeTools: boolean;
  agentsDir?: string;
  roles?: Array<{ id: string; name: string; access?: string; read_only?: boolean; cross_folder?: boolean; summary?: string; starter?: string }>;
}

interface AgentRosterCard {
  id: string;
  name: string;
  access: string;
  desc: string;
  starter: string;
}

const ROSTER: AgentRosterCard[] = [
  {
    id: "manager",
    name: "Manager (Coordinator)",
    access: "Orchestrate + Multi-Folder",
    desc: "Plans strategy, delegates to Assistant & specialists, coordinates cross-folder work & verifies results.",
    starter: "Coordinate the right specialists across needed folders, review constraints, and deliver ",
  },
  {
    id: "assistant",
    name: "Manager's Assistant",
    access: "Briefings + Cross-Folder",
    desc: "Executive Chief-of-Staff: tracks blockers, logs, diffs & Scout findings and drafts execution briefs.",
    starter: "Prepare an executive briefing across my workspace, recent logs, pending diffs, and GitHub Scout insights.",
  },
  {
    id: "github_scout",
    name: "GitHub & Repo Scout",
    access: "Scout + Analyze + Dedupe",
    desc: "Non-duplicate scanner for GitHub repos, AGENTS.md, config/.env.example schemas & integration fit.",
    starter: "Scan GitHub repositories for AGENTS.md, config/.env.example schemas, and workflows relevant to ",
  },
  {
    id: "coder",
    name: "Coder",
    access: "Write + Tools",
    desc: "Reads files, applies minimal diffs, runs syntax checks & tests.",
    starter: "Implement ",
  },
  {
    id: "cross_folder",
    name: "Cross-Folder Navigator",
    access: "Multi-Folder Access",
    desc: "Accesses & compares files/data across external local folders outside this workspace.",
    starter: "Inspect and pull data from external folder: ",
  },
  {
    id: "scraper",
    name: "Web Scraper",
    access: "Scrape + Tools",
    desc: "Extracts structured tables, links, headings, JSON-LD & multi-page crawls cleanly.",
    starter: "Scrape structured data and links from ",
  },
  {
    id: "architect",
    name: "Architect",
    access: "Read-Only",
    desc: "Designs APIs, module boundaries, data flow & safe refactor plans.",
    starter: "Design the architecture and boundaries for ",
  },
  {
    id: "debugger",
    name: "Debugger",
    access: "Write + Tools",
    desc: "Inspects diagnostics & logs, isolates root cause, fixes & re-tests.",
    starter: "Debug and fix the failing behavior in ",
  },
  {
    id: "refactorer",
    name: "Refactorer",
    access: "Write + Tools",
    desc: "Eliminates duplication, extracts helpers & tightens types safely.",
    starter: "Refactor without changing behavior: ",
  },
  {
    id: "tester",
    name: "Tester",
    access: "Write + Tools",
    desc: "Writes targeted unit & integration tests and verifies execution.",
    starter: "Write tests and run verification for ",
  },
  {
    id: "reviewer",
    name: "Reviewer",
    access: "Read-Only",
    desc: "Audits git diffs & diagnostics for bugs, regressions & missing tests.",
    starter: "Review current changes using @diff and report any issues.",
  },
  {
    id: "security",
    name: "Security Auditor",
    access: "Read-Only",
    desc: "Scans for secret leaks, injection risks, path traversal & safety gaps.",
    starter: "Run a security audit on this workspace for secrets and unsafe inputs.",
  },
  {
    id: "researcher",
    name: "Researcher",
    access: "Read-Only",
    desc: "Maps symbols, call sites & execution flow with exact file:line links.",
    starter: "Trace how the codebase handles ",
  },
  {
    id: "planner",
    name: "Planner",
    access: "Read-Only",
    desc: "Builds an inspect-first Markdown implementation roadmap before edits.",
    starter: "Create a step-by-step implementation plan for ",
  },
  {
    id: "docs",
    name: "Docs & Reporter",
    access: "Write + Tools",
    desc: "Writes accurate docs, API references & Markdown reports grounded in source.",
    starter: "Document accurately based on real code: ",
  },
  {
    id: "improver",
    name: "Self-Improver",
    access: "Rules Only",
    desc: "Audits .agent_logs & proposes approval-only .fondpeace/rules.md updates.",
    starter: "Inspect recent .agent_logs failures and propose safe improvements to .fondpeace/rules.md.",
  },
];

const MINI_LOGO_SVG = `<svg width="28" height="28" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="fpMini" x1="12" y1="8" x2="88" y2="92" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#4338CA"/>
      <stop offset="52%" stop-color="#2563EB"/>
      <stop offset="100%" stop-color="#06B6D4"/>
    </linearGradient>
  </defs>
  <rect x="6" y="6" width="88" height="88" rx="22" fill="url(#fpMini)"/>
  <path d="M23 27 H47 V35.5 H32.5 V45.5 H44.5 V54 H32.5 V73 H23 Z" fill="#FFFFFF"/>
  <path fill-rule="evenodd" d="M52.5 27 H66.5 C75 27 80.5 32.5 80.5 41 C80.5 49.5 75 55 66.5 55 H62 V73 H52.5 Z M62 35.5 V46.5 H66 C69.8 46.5 71.8 44.5 71.8 41 C71.8 37.5 69.8 35.5 66 35.5 Z" fill="#BAE6FD"/>
</svg>`;

export class LauncherViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = "fondpeace.launcherView";
  private view?: vscode.WebviewView;

  constructor(
    private readonly getState: () => LauncherState,
    private readonly onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this.buildHtml();
    webviewView.webview.onDidReceiveMessage((msg) => {
      if (!msg || typeof msg !== "object") return;
      const action = String((msg as Record<string, unknown>).action || "");
      void this.onAction(action, msg as Record<string, unknown>);
    });
  }

  refresh(): void {
    if (this.view) {
      void this.view.webview.postMessage({ type: "updateState", state: this.getState() });
    }
  }

  private buildHtml(): string {
    const nonce = crypto.randomBytes(16).toString("hex");
    const st = this.getState();
    const esc = (v: string) =>
      v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const statusLabel =
      st.sidecarStatus === "ready" && st.port
        ? `Online :${st.port}`
        : st.sidecarStatus === "starting"
          ? "Starting..."
          : "Offline";
    const statusClass =
      st.sidecarStatus === "ready" ? "ok" : st.sidecarStatus === "starting" ? "warn" : "err";

    const rosterList: AgentRosterCard[] = Array.isArray(st.roles) && st.roles.length
      ? st.roles.map((r) => ({
          id: r.id,
          name: r.name,
          access: r.access || (r.read_only ? "Read-Only" : "Write + Tools"),
          desc: r.summary || "",
          starter: r.starter || `Work as ${r.name}: `,
        }))
      : ROSTER;

    const roleHtml = rosterList.map((r) => {
      const isCur = st.role === r.id;
      const badgeCls = r.access === "Rules Only" ? "b-rule" : r.access === "Read-Only" ? "b-ro" : "b-write";
      return `<button class="role-card ${isCur ? "active" : ""}" data-act="launchRole" data-role="${esc(r.id)}" data-starter="${esc(r.starter)}" title="Switch to ${esc(r.name)} & open Chat">
        <div class="role-head">
          <span class="role-name">${esc(r.name)}</span>
          <span class="badge ${badgeCls}">${esc(r.access)}</span>
        </div>
        <div class="role-desc">${esc(r.desc)}</div>
      </button>`;
    }).join("");

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  :root {
    --bg: var(--vscode-sideBar-background, #0F172A);
    --card: var(--vscode-editor-background, #111827);
    --fg: var(--vscode-foreground, #E2E8F0);
    --muted: var(--vscode-descriptionForeground, #94A3B8);
    --bd: var(--vscode-panel-border, rgba(148,163,184,0.22));
    --btn: var(--vscode-button-background, #2563EB);
    --btn-fg: var(--vscode-button-foreground, #FFFFFF);
    --sec: var(--vscode-button-secondaryBackground, #1E293B);
    --sec-fg: var(--vscode-button-secondaryForeground, #E2E8F0);
    --accent: var(--vscode-textLink-foreground, #38BDF8);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 12px;
    background: var(--bg); color: var(--fg);
    font-family: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
    font-size: 12.5px; line-height: 1.45;
    display: flex; flex-direction: column; gap: 12px;
  }
  .hero {
    display: flex; align-items: center; gap: 10px;
    padding: 10px; border-radius: 8px;
    background: var(--card); border: 1px solid var(--bd);
  }
  .hero-title { font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
  .hero-sub { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
  .pill {
    font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px;
    border: 1px solid var(--bd); color: var(--muted);
  }
  .pill.ok { color: #34D399; border-color: rgba(52,211,153,0.45); }
  .pill.warn { color: #FBBF24; border-color: rgba(251,191,36,0.45); }
  .pill.err { color: #F87171; border-color: rgba(248,113,113,0.45); }
  .sec-title {
    font-size: 11px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase;
    color: var(--muted); display: flex; justify-content: space-between; align-items: center;
  }
  .actions-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .act-btn {
    border: 1px solid var(--bd); background: var(--sec); color: var(--sec-fg);
    border-radius: 6px; padding: 7px 9px; font-size: 12px; font-weight: 600;
    cursor: pointer; text-align: left; font-family: inherit;
    display: flex; flex-direction: column; gap: 2px;
  }
  .act-btn.primary { background: var(--btn); color: var(--btn-fg); border-color: transparent; grid-column: span 2; }
  .act-btn small { font-size: 10.5px; font-weight: 400; opacity: 0.85; }
  .act-btn:hover { filter: brightness(1.08); }
  .roster-list { display: flex; flex-direction: column; gap: 6px; }
  .role-card {
    width: 100%; text-align: left; font-family: inherit;
    background: var(--card); color: var(--fg); border: 1px solid var(--bd);
    border-radius: 7px; padding: 8px 10px; cursor: pointer;
    display: flex; flex-direction: column; gap: 3px;
  }
  .role-card:hover { border-color: var(--accent); }
  .role-card.active { border-color: var(--accent); background: rgba(56, 189, 248, 0.1); }
  .role-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .role-name { font-size: 12.5px; font-weight: 700; }
  .role-desc { font-size: 11.5px; color: var(--muted); line-height: 1.38; }
  .badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--bd); font-weight: 600; }
  .badge.b-write { color: #34D399; border-color: rgba(52,211,153,0.4); }
  .badge.b-ro { color: #60A5FA; border-color: rgba(96,165,250,0.4); }
  .badge.b-rule { color: #FBBF24; border-color: rgba(251,191,36,0.4); }
  .tip-box {
    background: var(--card); border: 1px solid var(--bd); border-radius: 7px;
    padding: 8px 10px; font-size: 11.5px; color: var(--muted); line-height: 1.45;
  }
  code { font-family: var(--vscode-editor-font-family, monospace); color: var(--accent); font-size: 11px; }
</style>
</head>
<body>
  <div class="hero">
    ${MINI_LOGO_SVG}
    <div style="min-width:0;flex:1;">
      <div class="hero-title">FondPeace <span id="fp-status-pill" class="pill ${statusClass}">${esc(statusLabel)}</span></div>
      <div id="fp-hero-sub" class="hero-sub">${esc(st.provider)} · ${esc(st.model)} · ${esc(st.trusted ? "Trusted" : "Restricted")}</div>
    </div>
  </div>

  <div id="fp-quick-title" class="sec-title"><span>Quick Launch</span><span id="fp-quick-count">${rosterList.length} Agents · Global History</span></div>
  <div class="actions-grid">
    <button class="act-btn primary" data-act="openChat">
      <span>Open FondPeace AI Chat</span>
      <small>Right Sidebar · Shortcut: Ctrl+L</small>
    </button>
    <button class="act-btn" data-act="openManagerBrief">
      <span>Assistant Brief</span>
      <small>Executive Status</small>
    </button>
    <button class="act-btn" data-act="openGitHubScout">
      <span>GitHub Scout</span>
      <small>Repos &amp; AGENTS.md</small>
    </button>
    <button class="act-btn" data-act="openAgentWorkspace">
      <span>Workspace Tab</span>
      <small>Ctrl+I</small>
    </button>
    <button class="act-btn" data-act="openModelHub">
      <span>Model Hub</span>
      <small>Ctrl+Shift+M</small>
    </button>
    <button class="act-btn" data-act="setApiKey">
      <span>API Keys</span>
      <small>SecretStorage</small>
    </button>
    <button class="act-btn" data-act="openSettingsCenter">
      <span>Control Center</span>
      <small>Flags &amp; Themes</small>
    </button>
    <button class="act-btn" data-act="openAgentsFolder" style="grid-column: span 2;">
      <span>Open Desktop "FondPeace" Agents Folder</span>
      <small id="fp-agents-dir-lbl">${esc(st.agentsDir || "~/Desktop/FondPeace")} (Editable Agents JSON + Rules Guide)</small>
    </button>
    <button class="act-btn" data-act="openExtensionListing" style="grid-column: span 2;">
      <span>Manage / Enable in Extensions</span>
      <small>Opens Built-in FondPeace (@builtin fondpeace)</small>
    </button>
  </div>

  <div id="fp-roster-title" class="sec-title"><span>${rosterList.length} Specialist Agents</span><span>Saved on Desktop</span></div>
  <div id="fp-roster-list" class="roster-list">${roleHtml}</div>

  <div class="tip-box">
    <strong>Modes &amp; Orchestration:</strong><br/>
    • <code>Agent</code> / <code>Plan</code> / <code>Ask</code> modes + <code>Ctrl+K</code> Inline Edit<br/>
    • <code>/team &lt;task&gt;</code> runs 4-stage pipeline (Architect → Coder → Reviewer → Tester)<br/>
    • Parallel git worktree agents &amp; subagents (<code>delegate</code>) in Explore tab<br/>
    • Toggle modules anytime in <strong>Control Center</strong> or <code>@ext:fondpeace.fondpeace-agent</code>
  </div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  function escHtml(v) {
    return String(v || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  document.body.addEventListener('click', (ev) => {
    const el = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!el) return;
    vscode.postMessage({
      action: el.getAttribute('data-act'),
      role: el.getAttribute('data-role') || '',
      starter: el.getAttribute('data-starter') || ''
    });
  });
  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || msg.type !== 'updateState' || !msg.state) return;
    const s = msg.state;
    const pill = document.getElementById('fp-status-pill');
    const sub = document.getElementById('fp-hero-sub');
    const qCnt = document.getElementById('fp-quick-count');
    const dirLbl = document.getElementById('fp-agents-dir-lbl');
    const rTitle = document.getElementById('fp-roster-title');
    const rList = document.getElementById('fp-roster-list');
    if (pill) {
      pill.textContent = s.sidecarStatus === 'ready' && s.port
        ? ('Online :' + s.port)
        : (s.sidecarStatus === 'starting' ? 'Starting...' : 'Offline');
      pill.className = 'pill ' + (s.sidecarStatus === 'ready' ? 'ok' : (s.sidecarStatus === 'starting' ? 'warn' : 'err'));
    }
    if (sub) {
      sub.textContent = (s.provider || 'lmstudio') + ' · ' + (s.model || 'auto') + ' · ' + (s.trusted ? 'Trusted' : 'Restricted');
    }
    if (dirLbl && s.agentsDir) {
      dirLbl.textContent = s.agentsDir + ' (Editable Local Agents)';
    }
    if (rList && Array.isArray(s.roles) && s.roles.length) {
      if (qCnt) qCnt.textContent = s.roles.length + ' Agents · Global History';
      if (rTitle) rTitle.innerHTML = '<span>' + s.roles.length + ' Specialist Agents</span><span>Saved on Desktop</span>';
      rList.innerHTML = s.roles.map((r) => {
        const acc = r.access || (r.read_only ? 'Read-Only' : 'Write + Tools');
        const cls = acc === 'Rules Only' ? 'b-rule' : (acc === 'Read-Only' ? 'b-ro' : 'b-write');
        const act = r.id === s.role ? ' active' : '';
        const starter = r.starter || ('Work as ' + (r.name || r.id) + ': ');
        return '<button class="role-card' + act + '" data-act="launchRole" data-role="' + escHtml(r.id) + '" data-starter="' + escHtml(starter) + '" title="Switch to ' + escHtml(r.name || r.id) + ' & open Chat">' +
          '<div class="role-head"><span class="role-name">' + escHtml(r.name || r.id) + '</span><span class="badge ' + cls + '">' + escHtml(acc) + '</span></div>' +
          '<div class="role-desc">' + escHtml(r.summary || '') + '</div></button>';
      }).join('');
    }
    document.querySelectorAll('[data-act="launchRole"]').forEach(btn => {
      const r = btn.getAttribute('data-role');
      btn.classList.toggle('active', r === s.role);
    });
  });
</script>
</body>
</html>`;
  }
}
