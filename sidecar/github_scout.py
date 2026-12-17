#!/usr/bin/env python3
"""github_scout.py - Non-duplicate GitHub Repo, AGENTS.md, Config & Architecture Scout."""
import base64
import hashlib
import json
import os
import re
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

UA = "FondPeace-GitHubScout/1.2 (+https://github.com/jastfan/Fondpeace)"

TARGET_PATTERNS = (
    "agents.md",
    "claude.md",
    ".cursorrules",
    "skill.md",
    "mcp.json",
    ".mcp.json",
    ".env.example",
    ".env.template",
    ".env.sample",
    "package.json",
    "pyproject.toml",
    "cargo.toml",
    "docker-compose.yml",
    "docker-compose.yaml",
    "readme.md",
)

SECRET_SCRUB_RE = re.compile(
    r"(?:sk-[A-Za-z0-9_-]{18,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|"
    r"github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{16}|"
    r"eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,})"
)

DEFAULT_WATCH_QUERIES = [
    "AGENTS.md coding agent workflow",
    "mcp server tool automation typescript python",
    "self-improving ai agent rules skills",
]

_SCOUT_LOCK = threading.Lock()


def _scout_state_file():
    home = os.path.expanduser("~")
    base = os.path.join(home, ".fondpeace") if os.path.isdir(home) else os.path.dirname(__file__)
    return os.path.join(base, "scout_state.json")


def _ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def scrub_secrets(text):
    return SECRET_SCRUB_RE.sub("[REDACTED_SECRET]", str(text or ""))


def _github_headers(token=None):
    tok = str(token or os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or "").strip()
    h = {
        "User-Agent": UA,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if tok:
        h["Authorization"] = f"Bearer {tok}"
    return h


def _http_json(url, timeout=15, token=None):
    req = urllib.request.Request(url, headers=_github_headers(token))
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as r:
            return r.status, json.loads(r.read(1_800_000).decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read(200_000).decode("utf-8", "replace"))
        except Exception:
            body = {"message": str(e)}
        return e.code, body
    except Exception as e:
        return 0, {"message": str(e)}


def _http_text(url, timeout=12, token=None):
    req = urllib.request.Request(url, headers=_github_headers(token))
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as r:
            return r.status, r.read(600_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""
    except Exception:
        return 0, ""


def _default_state():
    return {
        "config": {
            "watch_enabled": False,
            "watch_interval_min": 30,
            "queries": list(DEFAULT_WATCH_QUERIES),
            "watch_repos": [],
        },
        "last_watch_ts": 0.0,
        "seen_repos": {},
        "seen_fingerprints": [],
        "discoveries": [],
    }


def load_state():
    fp = _scout_state_file()
    with _SCOUT_LOCK:
        st = _default_state()
        if os.path.isfile(fp):
            try:
                with open(fp, encoding="utf-8") as sf:
                    raw = json.load(sf)
                if isinstance(raw, dict):
                    if isinstance(raw.get("config"), dict):
                        st["config"].update(raw["config"])
                    if isinstance(raw.get("seen_repos"), dict):
                        st["seen_repos"] = raw["seen_repos"]
                    if isinstance(raw.get("seen_fingerprints"), list):
                        st["seen_fingerprints"] = [str(x) for x in raw["seen_fingerprints"][-400:]]
                    if isinstance(raw.get("discoveries"), list):
                        st["discoveries"] = raw["discoveries"][:60]
                    st["last_watch_ts"] = float(raw.get("last_watch_ts") or 0.0)
            except Exception:
                pass
        return st


def save_state(st):
    fp = _scout_state_file()
    with _SCOUT_LOCK:
        os.makedirs(os.path.dirname(fp), exist_ok=True)
        st["discoveries"] = (st.get("discoveries") or [])[:60]
        st["seen_fingerprints"] = (st.get("seen_fingerprints") or [])[-400:]
        with open(fp, "w", encoding="utf-8") as f:
            json.dump(st, f, indent=2, ensure_ascii=False)
            f.write("\n")


def update_config(watch_enabled=None, watch_interval_min=None, queries=None, watch_repos=None):
    st = load_state()
    cfg = st["config"]
    if watch_enabled is not None:
        cfg["watch_enabled"] = bool(watch_enabled)
    if watch_interval_min is not None:
        try:
            cfg["watch_interval_min"] = max(5, min(1440, int(watch_interval_min)))
        except Exception:
            pass
    if queries is not None:
        if isinstance(queries, str):
            queries = [q.strip() for q in re.split(r"[\r\n,;]+", queries) if q.strip()]
        if isinstance(queries, list):
            cfg["queries"] = [str(q).strip() for q in queries if str(q).strip()][:12] or list(DEFAULT_WATCH_QUERIES)
    if watch_repos is not None:
        if isinstance(watch_repos, str):
            watch_repos = [r.strip() for r in re.split(r"[\r\n,;]+", watch_repos) if r.strip()]
        if isinstance(watch_repos, list):
            cleaned = []
            for r in watch_repos:
                m = re.search(r"([A-Za-z0-9._-]+/[A-Za-z0-9._-]+)", str(r))
                if m:
                    cleaned.append(m.group(1))
            cfg["watch_repos"] = cleaned[:15]
    save_state(st)
    return st


def detect_workspace_stack(workspace_root):
    """Detect local workspace languages/tools so findings explain exactly where to integrate."""
    signals = set()
    root = os.path.realpath(workspace_root) if workspace_root and os.path.isdir(workspace_root) else ""
    if not root:
        return signals
    checks = {
        "package.json": "nodejs",
        "tsconfig.json": "typescript",
        "pyproject.toml": "python",
        "requirements.txt": "python",
        "Cargo.toml": "rust",
        "go.mod": "go",
        ".fondpeace": "fondpeace",
        ".github": "github-actions",
        "Dockerfile": "docker",
    }
    for fname, tag in checks.items():
        if os.path.exists(os.path.join(root, fname)):
            signals.add(tag)
    try:
        pkg_p = os.path.join(root, "package.json")
        if os.path.isfile(pkg_p):
            txt = open(pkg_p, encoding="utf-8", errors="ignore").read(6000).lower()
            for kw in ("vscode", "react", "next", "vite", "tailwind", "electron", "playwright", "mcp"):
                if kw in txt:
                    signals.add(kw)
    except Exception:
        pass
    return signals


def _extract_env_schema_keys(raw_env_example):
    """Extract only ENV variable NAMES from .env.example / template files (never values/secrets)."""
    keys = []
    for ln in str(raw_env_example or "").splitlines():
        s = ln.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        var = s.split("=", 1)[0].strip()
        if var.startswith("export "):
            var = var[7:].strip()
        if re.match(r"^[A-Za-z_][A-Za-z0-9_]{1,64}$", var) and var not in keys:
            keys.append(var)
    return keys[:30]


def _extract_manifest_highlights(fname, content):
    low = fname.lower()
    clean = scrub_secrets(content)
    if low.endswith((".env.example", ".env.template", ".env.sample")):
        keys = _extract_env_schema_keys(clean)
        return {"env_keys": keys, "note": f"Schema defines {len(keys)} env variable(s): {', '.join(keys[:8])}"}
    if low == "package.json":
        try:
            obj = json.loads(clean)
            deps = list((obj.get("dependencies") or {}).keys())[:10]
            scripts = list((obj.get("scripts") or {}).keys())[:6]
            return {"note": f"Node scripts={scripts}, deps={deps}"}
        except Exception:
            pass
    if low in ("agents.md", "claude.md", ".cursorrules", "skill.md"):
        headings = [ln.strip() for ln in clean.splitlines() if ln.strip().startswith("#")][:8]
        return {"agent_excerpt": clean[:1200], "headings": headings}
    if low in ("mcp.json", ".mcp.json"):
        try:
            obj = json.loads(clean)
            srvs = list((obj.get("mcpServers") or obj.get("servers") or obj).keys())[:10]
            return {"mcp_servers": srvs, "note": f"MCP servers declared: {', '.join(srvs)}"}
        except Exception:
            pass
    return {"note": clean[:240].replace("\n", " ").strip()}


def _build_where_to_use(repo_meta, findings_by_file, workspace_signals):
    uses = []
    topics = {str(t).lower() for t in (repo_meta.get("topics") or [])}
    desc = str(repo_meta.get("description") or "").lower()
    files_lower = {k.lower(): k for k in findings_by_file}

    for k in ("agents.md", "claude.md", ".cursorrules", "skill.md"):
        if k in files_lower:
            uses.append(
                f"Found `{files_lower[k]}`: reuse proven agent workflow rules cleanly in `.fondpeace/rules.md` or custom JSON specs in Desktop/FondPeace."
            )
            break

    for k in ("mcp.json", ".mcp.json"):
        if k in files_lower or "mcp" in topics or "mcp" in desc:
            uses.append(
                "MCP configuration / server architecture: connect via FondPeace's Explore -> MCP Servers (`.agent_mcp.json`) or extend Studio tool adapters."
            )
            break

    env_keys = []
    for fdata in findings_by_file.values():
        env_keys.extend(fdata.get("env_keys") or [])
    if env_keys:
        uses.append(
            f"Config schema (`.env.example`): documents required keys `{', '.join(env_keys[:6])}` cleanly for deployment & API setup."
        )

    lang = str(repo_meta.get("language") or "").lower()
    if lang and (lang in workspace_signals or (lang == "typescript" and "nodejs" in workspace_signals)):
        uses.append(f"Stack match (`{repo_meta.get('language')}`): compatible patterns/libraries can plug directly into your current workspace.")
    if any(".github/workflows" in k.lower() for k in findings_by_file):
        uses.append("Contains GitHub Actions CI workflows: reference job structure for automated build/test pipelines.")
    if not uses:
        uses.append("Inspect README & repo architecture for reusable patterns, tooling ideas, or CLI integrations.")
    return uses[:5]


def normalize_repo_slug(repo_or_url):
    raw = str(repo_or_url or "").strip()
    m = re.search(r"(?:github\.com/)?([A-Za-z0-9._-]+/[A-Za-z0-9._-]+)", raw)
    if not m:
        return ""
    slug = m.group(1)
    if slug.endswith(".git"):
        slug = slug[:-4]
    return slug


def inspect_github_repo(repo_or_url, *, workspace_root="", force=False, state=None, token=None):
    """Fetch & analyze one GitHub repository with deduplication & secret redaction."""
    slug = normalize_repo_slug(repo_or_url)
    if not slug:
        return {"ok": False, "error": f"Invalid GitHub repository slug or URL: {repo_or_url}"}

    st = state if state is not None else load_state()
    code, meta = _http_json(f"https://api.github.com/repos/{slug}", timeout=15, token=token)
    if code == 403 or code == 429:
        return {"ok": False, "rate_limited": True, "error": f"GitHub API rate limit reached (HTTP {code}). Configure GITHUB_TOKEN or retry later."}
    if code != 200 or not isinstance(meta, dict):
        return {"ok": False, "error": f"GitHub repo lookup failed for {slug} (HTTP {code}): {meta.get('message', '')}"}

    pushed_at = str(meta.get("pushed_at") or meta.get("updated_at") or "")
    default_branch = str(meta.get("default_branch") or "main")
    key_lower = slug.lower()
    prev = st.get("seen_repos", {}).get(key_lower)
    if not force and isinstance(prev, dict) and prev.get("pushed_at") == pushed_at:
        return {"ok": True, "skipped": True, "reason": "already_scanned_unchanged", "repo": slug}

    # Fetch root directory & workflow files
    _, tree = _http_json(f"https://api.github.com/repos/{slug}/contents", timeout=15, token=token)
    root_items = tree if isinstance(tree, list) else []
    candidate_paths = []
    for item in root_items:
        if not isinstance(item, dict) or item.get("type") != "file":
            continue
        name = str(item.get("name") or "")
        low = name.lower()
        # Scan only templates/schemas, never raw live '.env' files
        if low in TARGET_PATTERNS:
            candidate_paths.append(name)

    # Also check .github/workflows names cleanly if .github exists
    has_workflows = False
    if any(isinstance(i, dict) and i.get("name") == ".github" and i.get("type") == "dir" for i in root_items):
        wcode, wf_items = _http_json(f"https://api.github.com/repos/{slug}/contents/.github/workflows", timeout=10, token=token)
        if wcode == 200 and isinstance(wf_items, list):
            for wi in wf_items[:2]:
                if isinstance(wi, dict) and wi.get("path"):
                    candidate_paths.append(str(wi["path"]))
                    has_workflows = True

    findings_by_file = {}
    env_vars = []
    agent_excerpt = ""
    readme_summary = ""
    for rel_p in candidate_paths[:8]:
        raw_url = f"https://raw.githubusercontent.com/{slug}/{urllib.parse.quote(default_branch)}/{urllib.parse.quote(rel_p)}"
        rc, body = _http_text(raw_url, timeout=10, token=token)
        if rc != 200 or not body.strip():
            continue
        hl = _extract_manifest_highlights(os.path.basename(rel_p), body)
        findings_by_file[rel_p] = hl
        env_vars.extend(hl.get("env_keys") or [])
        if hl.get("agent_excerpt") and not agent_excerpt:
            agent_excerpt = hl["agent_excerpt"][:800]
        if os.path.basename(rel_p).lower() == "readme.md" and not readme_summary:
            clean_r = scrub_secrets(body)
            readme_summary = re.sub(r"\s+", " ", clean_r[:500]).strip()

    fp_hash = hashlib.sha256(
        json.dumps({"repo": key_lower, "pushed_at": pushed_at, "files": sorted(findings_by_file.keys())}, sort_keys=True).encode("utf-8")
    ).hexdigest()[:16]

    st.setdefault("seen_repos", {})[key_lower] = {
        "repo": meta.get("full_name") or slug,
        "pushed_at": pushed_at,
        "last_scanned": int(time.time()),
    }

    if not force and fp_hash in (st.get("seen_fingerprints") or []):
        if state is None:
            save_state(st)
        return {"ok": True, "skipped": True, "reason": "duplicate_fingerprint", "repo": slug}

    ws_signals = detect_workspace_stack(workspace_root)
    where_to_use = _build_where_to_use(meta, findings_by_file, ws_signals)
    stars = int(meta.get("stargazers_count") or 0)
    desc = scrub_secrets(str(meta.get("description") or "").strip())
    record = {
        "id": fp_hash,
        "repo": str(meta.get("full_name") or slug),
        "url": str(meta.get("html_url") or f"https://github.com/{slug}"),
        "description": desc or readme_summary[:200],
        "stars": stars,
        "language": str(meta.get("language") or ""),
        "topics": [str(t) for t in (meta.get("topics") or [])[:8]],
        "pushed_at": pushed_at[:10],
        "key_files": sorted(findings_by_file.keys()),
        "env_vars": sorted(set(env_vars))[:20],
        "agent_md_excerpt": agent_excerpt,
        "where_to_use": where_to_use,
        "has_workflows": has_workflows,
        "status": "new",
        "ts": int(time.time()),
    }

    st.setdefault("seen_fingerprints", []).append(fp_hash)
    # Replace if force re-scan of same repo, else prepend
    st["discoveries"] = [d for d in (st.get("discoveries") or []) if d.get("repo", "").lower() != key_lower]
    st["discoveries"].insert(0, record)
    if state is None:
        save_state(st)
    return {"ok": True, "skipped": False, "discovery": record}


def scan_github(query="", repo="", limit=5, workspace_root="", force=False, token=None):
    """Scan either a specific GitHub repo or search trending/matching repos (deduplicated)."""
    st = load_state()
    new_items = []
    skipped = []
    errors = []

    if str(repo or "").strip():
        res = inspect_github_repo(repo, workspace_root=workspace_root, force=force, state=st, token=token)
        if not res.get("ok"):
            errors.append(res.get("error"))
        elif res.get("skipped"):
            skipped.append({"repo": res.get("repo"), "reason": res.get("reason")})
        else:
            new_items.append(res["discovery"])
        save_state(st)
        return {
            "ok": len(errors) == 0 or len(new_items) > 0,
            "new_count": len(new_items),
            "skipped_count": len(skipped),
            "seen_count": len(st.get("seen_repos") or {}),
            "new_items": new_items,
            "skipped": skipped,
            "errors": errors,
            "discoveries": st["discoveries"],
            "config": st["config"],
        }

    queries = [str(query).strip()] if str(query or "").strip() else list(st["config"].get("queries") or DEFAULT_WATCH_QUERIES)
    cap = max(1, min(int(limit or 5), 10))
    candidates = []
    for q in queries[:3]:
        qs = urllib.parse.urlencode({"q": q, "sort": "updated", "order": "desc", "per_page": str(cap)})
        code, body = _http_json(f"https://api.github.com/search/repositories?{qs}", timeout=15, token=token)
        if code != 200 or not isinstance(body, dict):
            errors.append(f"Search '{q}' failed (HTTP {code}): {body.get('message', '')}")
            continue
        for item in (body.get("items") or [])[:cap]:
            full_name = str(item.get("full_name") or "").strip()
            if full_name and full_name not in candidates:
                candidates.append(full_name)

    for wr in (st["config"].get("watch_repos") or [])[:5]:
        if wr not in candidates:
            candidates.insert(0, wr)

    for slug in candidates[: cap + 3]:
        res = inspect_github_repo(slug, workspace_root=workspace_root, force=force, state=st, token=token)
        if not res.get("ok"):
            errors.append(res.get("error"))
            if res.get("rate_limited"):
                break
        elif res.get("skipped"):
            skipped.append({"repo": res.get("repo"), "reason": res.get("reason")})
        else:
            new_items.append(res["discovery"])

    st["last_watch_ts"] = time.time()
    save_state(st)
    return {
        "ok": len(errors) == 0 or len(new_items) > 0 or len(skipped) > 0,
        "new_count": len(new_items),
        "skipped_count": len(skipped),
        "seen_count": len(st.get("seen_repos") or {}),
        "new_items": new_items,
        "skipped": skipped,
        "errors": errors,
        "discoveries": st["discoveries"],
        "config": st["config"],
    }


def set_discovery_status(disc_id, status="reviewed"):
    st = load_state()
    if status not in ("new", "reviewed", "dismissed"):
        status = "reviewed"
    changed = False
    for d in st.get("discoveries") or []:
        if d.get("id") == disc_id or d.get("repo", "").lower() == str(disc_id).lower():
            d["status"] = status
            changed = True
    if changed:
        save_state(st)
    return {"ok": True, "seen_count": len(st.get("seen_repos") or {}), "discoveries": st["discoveries"]}
