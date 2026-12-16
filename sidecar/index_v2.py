#!/usr/bin/env python3
"""index_v2.py - I3 Semantic Codebase Index v2 (Ollama embeddings + hybrid BM25 fallback) & I8 @docs index."""
import ast
import json
import math
import os
import re
import sqlite3
import threading
import time
import urllib.request

import providers
import resource_guard
import web_search

_IDX_LOCK = threading.Lock()
_EMBED_MODEL_HINTS = ("nomic-embed-text", "mxbai-embed-large", "all-minilm", "bge-", "snowflake-arctic-embed")

_CONCEPT_EXPANSIONS = {
    "auth": ["login", "session", "token", "jwt", "password", "hash", "credential", "verify", "oauth", "secret", "authenticate", "signup"],
    "login": ["auth", "session", "token", "password", "user", "signin", "credential"],
    "db": ["database", "sqlite", "sql", "postgres", "query", "conn", "cursor", "model", "schema"],
    "database": ["db", "sqlite", "sql", "postgres", "query", "conn", "table"],
    "route": ["endpoint", "api", "handler", "router", "http", "post", "get"],
    "error": ["exception", "catch", "raise", "retry", "fallback", "status", "fail"],
    "test": ["unittest", "pytest", "assert", "mock", "spec", "verify"],
    "config": ["settings", "env", "options", "defaults", "preference"],
    "ui": ["html", "css", "render", "dom", "component", "button", "webview", "theme"],
}


def _tokens(text):
    parts = re.findall(r"[A-Za-z_][A-Za-z0-9_]{1,64}", str(text or ""))
    out = []
    for p in parts:
        low = p.lower()
        out.append(low)
        for sub in re.split(r"[_\-]+", p):
            if len(sub) >= 2:
                out.append(sub.lower())
            for cm in re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+", sub):
                if len(cm) >= 2:
                    out.append(cm.lower())
    return out


def _expand_query_tokens(query):
    base = _tokens(query)
    # Remove ultra-common Hindi/English stop words from boosting irrelevant lines
    stop = {"the", "and", "for", "with", "that", "this", "where", "how", "kahan", "hota", "hai", "kaise", "karo", "does", "what", "when", "mein", "ka"}
    filtered = [t for t in base if t not in stop] or base
    expanded = list(filtered)
    for t in list(filtered):
        for syn in _CONCEPT_EXPANSIONS.get(t, []):
            expanded.append(syn)
    return filtered, expanded


def _detect_ollama_embed_model():
    env = providers._load_env() if hasattr(providers, "_load_env") else os.environ
    host = providers._local_host("ollama", env)
    try:
        req = urllib.request.Request(f"{host}/api/tags")
        with urllib.request.urlopen(req, timeout=1.2) as r:
            data = json.loads(r.read().decode("utf-8", "replace"))
        names = [str(m.get("name") or "") for m in (data.get("models") or [])]
        for hint in _EMBED_MODEL_HINTS:
            for nm in names:
                if hint in nm.lower():
                    return host, nm
    except Exception:
        pass
    return "", ""


def _embed_text_ollama(host, model, text):
    try:
        body = json.dumps({"model": model, "prompt": text[:2000]}).encode("utf-8")
        req = urllib.request.Request(
            f"{host}/api/embeddings",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=3.5) as r:
            res = json.loads(r.read().decode("utf-8", "replace"))
        vec = res.get("embedding")
        if isinstance(vec, list) and vec:
            return [float(x) for x in vec]
    except Exception:
        pass
    return None


def _cosine(a, b):
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na > 0 and nb > 0 else 0.0


def _ensure_tables(conn):
    conn.execute(
        "CREATE TABLE IF NOT EXISTS doc_chunks ("
        "id INTEGER PRIMARY KEY AUTOINCREMENT, "
        "path TEXT, chunk_idx INTEGER, start_line INTEGER, end_line INTEGER, "
        "mtime REAL, sym_names TEXT, text TEXT, vec_json TEXT)"
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_chunks_path ON doc_chunks(path)")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS docs_urls ("
        "url TEXT PRIMARY KEY, title TEXT, fetched_at REAL, chunks INTEGER)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS index_meta ("
        "k TEXT PRIMARY KEY, v TEXT)"
    )
    conn.commit()


def _extract_chunk_symbols(rel, text_chunk):
    syms = []
    if rel.endswith(".py"):
        try:
            tree = ast.parse(text_chunk)
            for node in ast.walk(tree):
                if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                    syms.append(node.name)
        except Exception:
            pass
    if not syms:
        for m in re.finditer(r"^\s*(?:export\s+)?(?:async\s+)?(?:function|class|def|fn|struct|interface)\s+([A-Za-z_]\w*)", text_chunk, re.M):
            syms.append(m.group(1))
    return syms[:12]


def _chunk_text(rel, text, chunk_lines=60, stride=45):
    lines = text.splitlines()
    if not lines:
        return []
    chunks = []
    idx = 0
    i = 0
    while i < len(lines):
        sub = lines[i : i + chunk_lines]
        txt = "\n".join(sub)
        if txt.strip():
            chunks.append({
                "chunk_idx": idx,
                "start_line": i + 1,
                "end_line": min(len(lines), i + len(sub)),
                "syms": _extract_chunk_symbols(rel, txt),
                "text": txt[:6000],
            })
            idx += 1
        if i + chunk_lines >= len(lines):
            break
        i += stride
    return chunks


def _index_single_file(conn, rel, text, mtime, embed_host="", embed_model="", max_embeds=6):
    conn.execute("DELETE FROM doc_chunks WHERE path=?", (rel,))
    chunks = _chunk_text(rel, text)
    rows = []
    emb_done = 0
    for c in chunks:
        vec = None
        if embed_host and embed_model and emb_done < max_embeds:
            vec = _embed_text_ollama(embed_host, embed_model, f"{rel}\n{c['text']}")
            if vec:
                emb_done += 1
        rows.append((
            rel, c["chunk_idx"], c["start_line"], c["end_line"], mtime,
            json.dumps(c["syms"]), c["text"], json.dumps(vec) if vec else ""
        ))
    if rows:
        conn.executemany(
            "INSERT INTO doc_chunks(path, chunk_idx, start_line, end_line, mtime, sym_names, text, vec_json) VALUES (?,?,?,?,?,?,?,?)",
            rows,
        )
    return len(rows)


def reindex_file(rel, root, read_fn=None):
    """Incrementally reindex a single saved file cleanly."""
    base_root = os.path.realpath(root)
    rel_clean = re.sub(r"^(?:\./)+", "", str(rel).replace("\\", "/")).lstrip("/")
    full = os.path.realpath(os.path.join(base_root, rel_clean))
    if not os.path.isfile(full):
        return {"ok": False, "error": "file not found"}
    try:
        mt = os.path.getmtime(full)
        txt = (read_fn(rel_clean) if read_fn else open(full, encoding="utf-8", errors="replace").read()).replace("\r\n", "\n")
    except Exception as e:
        return {"ok": False, "error": str(e)}
    if "\x00" in txt[:512]:
        return {"ok": True, "skipped": "binary"}

    ehost, emod = _detect_ollama_embed_model()
    db_path = os.path.join(base_root, ".agent_index.db")
    with _IDX_LOCK:
        conn = sqlite3.connect(db_path)
        try:
            _ensure_tables(conn)
            cnt = _index_single_file(conn, rel_clean, txt, mt, ehost, emod)
            mode = f"ollama:{emod}" if emod else "hybrid-bm25+ast"
            conn.execute("INSERT OR REPLACE INTO index_meta VALUES ('mode', ?)", (mode,))
            conn.execute("INSERT OR REPLACE INTO index_meta VALUES ('updated_at', ?)", (str(int(time.time())),))
            conn.commit()
            return {"ok": True, "path": rel_clean, "chunks": cnt, "mode": mode}
        finally:
            conn.close()


def reindex_workspace(root, rel_files, read_fn):
    """Incremental workspace index v2 respecting 5.9GB RAM bounds."""
    base_root = os.path.realpath(root)
    db_path = os.path.join(base_root, ".agent_index.db")
    ram = resource_guard.get_memory_status()
    ehost, emod = _detect_ollama_embed_model()
    mode = f"ollama:{emod}" if emod else "hybrid-bm25+ast"
    cap = int(ram["embed_batch_cap"])
    updated_files = 0
    total_chunks = 0

    with _IDX_LOCK:
        conn = sqlite3.connect(db_path)
        try:
            _ensure_tables(conn)
            cur_mtimes = dict(conn.execute("SELECT path, MAX(mtime) FROM doc_chunks WHERE path NOT LIKE 'docs://%' GROUP BY path").fetchall())
            keep_rels = set()
            for rel in (rel_files or []):
                clean_rel = str(rel).replace("\\", "/")
                keep_rels.add(clean_rel)
                full = os.path.join(base_root, clean_rel)
                try:
                    mt = os.path.getmtime(full)
                except OSError:
                    continue
                if cur_mtimes.get(clean_rel) == mt:
                    continue
                try:
                    txt = read_fn(clean_rel).replace("\r\n", "\n")
                except Exception:
                    continue
                if not txt or "\x00" in txt[:512]:
                    continue
                use_emb_host = ehost if total_chunks < cap else ""
                total_chunks += _index_single_file(conn, clean_rel, txt, mt, use_emb_host, emod)
                updated_files += 1
            for stale in (set(cur_mtimes.keys()) - keep_rels):
                conn.execute("DELETE FROM doc_chunks WHERE path=?", (stale,))
            conn.execute("INSERT OR REPLACE INTO index_meta VALUES ('mode', ?)", (mode,))
            conn.execute("INSERT OR REPLACE INTO index_meta VALUES ('updated_at', ?)", (str(int(time.time())),))
            conn.commit()
        finally:
            conn.close()
    st = get_index_status(base_root)
    return {
        **st,
        "ok": True,
        "mode": mode,
        "updated_files": updated_files,
        "chunks_added": total_chunks,
        "ram_warning": ram["warning"],
    }


def index_docs_url(url, root):
    """I8: Fetch and chunk a public documentation URL into .agent_index.db as docs://..."""
    res = web_search.fetch_url(url, max_chars=24000)
    if not res.get("ok"):
        return res
    base_root = os.path.realpath(root)
    db_path = os.path.join(base_root, ".agent_index.db")
    virt_path = "docs://" + re.sub(r"^https?://", "", str(url).strip())
    ehost, emod = _detect_ollama_embed_model()
    with _IDX_LOCK:
        conn = sqlite3.connect(db_path)
        try:
            _ensure_tables(conn)
            cnt = _index_single_file(conn, virt_path, res["text"], time.time(), ehost, emod)
            conn.execute(
                "INSERT OR REPLACE INTO docs_urls(url, title, fetched_at, chunks) VALUES (?,?,?,?)",
                (str(url).strip(), str(res.get("title") or url), time.time(), cnt),
            )
            conn.commit()
            return {"ok": True, "url": url, "title": res.get("title"), "chunks": cnt, "path": virt_path}
        finally:
            conn.close()


def get_index_status(root):
    base_root = os.path.realpath(root)
    db_path = os.path.join(base_root, ".agent_index.db")
    ram = resource_guard.get_memory_status()
    out = {
        "mode": "unindexed",
        "embed_model": "",
        "files": 0,
        "chunks": 0,
        "files_indexed": 0,
        "chunks_indexed": 0,
        "embedded_chunks": 0,
        "docs_urls": [],
        "updated_at": 0,
        "ram": ram,
    }
    if not os.path.isfile(db_path):
        _, emod = _detect_ollama_embed_model()
        out["embed_model"] = emod or ""
        out["mode"] = f"ollama:{emod}" if emod else "hybrid-bm25+ast"
        return out
    with _IDX_LOCK:
        conn = sqlite3.connect(db_path)
        try:
            _ensure_tables(conn)
            out["files_indexed"] = conn.execute("SELECT COUNT(DISTINCT path) FROM doc_chunks WHERE path NOT LIKE 'docs://%'").fetchone()[0]
            out["chunks_indexed"] = conn.execute("SELECT COUNT(*) FROM doc_chunks").fetchone()[0]
            out["files"] = out["files_indexed"]
            out["chunks"] = out["chunks_indexed"]
            out["embedded_chunks"] = conn.execute("SELECT COUNT(*) FROM doc_chunks WHERE vec_json IS NOT NULL AND vec_json != ''").fetchone()[0]
            meta = dict(conn.execute("SELECT k, v FROM index_meta").fetchall())
            out["mode"] = meta.get("mode") or "hybrid-bm25+ast"
            if str(out["mode"]).startswith("ollama:"):
                out["embed_model"] = str(out["mode"]).split(":", 1)[1]
            out["updated_at"] = int(meta.get("updated_at") or 0)
            out["docs_urls"] = [
                {"url": r[0], "title": r[1], "chunks": r[2]}
                for r in conn.execute("SELECT url, title, chunks FROM docs_urls ORDER BY fetched_at DESC LIMIT 20").fetchall()
            ]
        finally:
            conn.close()
    return out


def semantic_search(query, root, rel_files=None, read_fn=None, limit=12, include_docs=True):
    """I3 Hybrid semantic vector + concept-expanded BM25 search across files and indexed @docs."""
    if rel_files is not None and read_fn is not None:
        reindex_workspace(root, rel_files, read_fn)

    base_root = os.path.realpath(root)
    db_path = os.path.join(base_root, ".agent_index.db")
    if not os.path.isfile(db_path):
        return []

    core_q, exp_q = _expand_query_tokens(query)
    if not exp_q:
        return []
    core_set = set(core_q)
    exp_set = set(exp_q)

    ehost, emod = _detect_ollama_embed_model()
    q_vec = _embed_text_ollama(ehost, emod, str(query)) if (ehost and emod) else None

    with _IDX_LOCK:
        conn = sqlite3.connect(db_path)
        try:
            _ensure_tables(conn)
            sql = "SELECT path, start_line, end_line, sym_names, text, vec_json FROM doc_chunks"
            if not include_docs:
                sql += " WHERE path NOT LIKE 'docs://%'"
            rows = conn.execute(sql).fetchall()
        finally:
            conn.close()

    if not rows:
        return []

    chunk_toks = []
    df = {}
    for p, s_ln, e_ln, syms_raw, txt, vec_json in rows:
        toks = _tokens(f"{p} {txt}")
        tf = {}
        for t in toks:
            tf[t] = tf.get(t, 0) + 1
        for t in (exp_set & tf.keys()):
            df[t] = df.get(t, 0) + 1
        chunk_toks.append((p, s_ln, e_ln, syms_raw, txt, vec_json, len(toks), tf))

    n_docs = len(chunk_toks)
    avg_len = sum(c[6] for c in chunk_toks) / max(1, n_docs)
    k1, b = 1.5, 0.75

    best_by_path = {}
    for p, s_ln, e_ln, syms_raw, txt, vec_json, dlen, tf in chunk_toks:
        bm25 = 0.0
        for term in exp_set:
            f = tf.get(term, 0)
            if not f:
                continue
            idf = math.log(1.0 + (n_docs - df.get(term, 0) + 0.5) / (df.get(term, 0) + 0.5))
            weight = 2.0 if term in core_set else 1.2
            bm25 += weight * idf * (f * (k1 + 1.0)) / (f + k1 * (1.0 - b + b * dlen / max(1.0, avg_len)))

        cos_sim = 0.0
        if q_vec and vec_json:
            try:
                cos_sim = _cosine(q_vec, json.loads(vec_json))
            except Exception:
                cos_sim = 0.0

        score = bm25 + (cos_sim * 12.0 if cos_sim > 0.2 else 0.0)
        if score <= 0:
            continue

        # Locate best matching line inside chunk for pinpoint preview
        best_ln = int(s_ln)
        best_ls = -1
        lines = txt.splitlines()
        for off, ln in enumerate(lines):
            low = ln.lower()
            ls = sum(2 if t in core_set else 1 for t in exp_set if t in low)
            if ls > best_ls:
                best_ls = ls
                best_ln = int(s_ln) + off
        lo = max(0, (best_ln - int(s_ln)) - 2)
        hi = min(len(lines), lo + 6)
        snippet = "\n".join(f"{int(s_ln) + k:>4} | {lines[k]}" for k in range(lo, hi))
        try:
            syms = json.loads(syms_raw) if syms_raw else []
        except Exception:
            syms = []

        cand = {
            "path": p,
            "line": best_ln,
            "score": round(score, 2),
            "semantic": bool(q_vec and vec_json),
            "symbols": syms[:4],
            "snippet": snippet[:500],
        }
        prev = best_by_path.get(p)
        if prev is None or cand["score"] > prev["score"]:
            best_by_path[p] = cand

    ranked = sorted(best_by_path.values(), key=lambda x: -x["score"])
    return ranked[:limit]
