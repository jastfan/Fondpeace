#!/usr/bin/env python3
"""smart_apply.py - AST/structure-aware snippet merger (read-only -> safe diff) + BM25 codebase search."""
import ast
import difflib
import math
import os
import re
import sqlite3

import providers


def _split_ident_tokens(text):
    parts = re.findall(r"[A-Za-z_][A-Za-z0-9_]{1,64}", str(text or ""))
    out = []
    for p in parts:
        out.append(p.lower())
        for sub in re.split(r"[_\-]+", p):
            if len(sub) >= 2:
                out.append(sub.lower())
            # Split camelCase
            for cm in re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+", sub):
                if len(cm) >= 2:
                    out.append(cm.lower())
    return out


def infer_target_file(hint_text, code_lang, open_rel, workspace_files):
    """Guess target workspace-relative path from markdown/code header or active editor."""
    files_set = {f.replace("\\", "/") for f in (workspace_files or [])}
    files_low = {f.lower(): f for f in files_set}
    # Explicit comment at line 1 like `# calc.py` or `// src/app.ts`
    for m in re.finditer(r"([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8})", str(hint_text or "")):
        cand = re.sub(r"^(?:\./)+", "", m.group(1).replace("\\", "/")).lstrip("/")
        if cand in files_set:
            return cand
        if cand.lower() in files_low:
            return files_low[cand.lower()]
        by_base = [f for f in files_set if f.lower().endswith("/" + cand.lower()) or f.lower() == cand.lower()]
        if len(by_base) == 1:
            return by_base[0]
    if open_rel:
        norm = str(open_rel).replace("\\", "/")
        if norm in files_set or norm.lower() in files_low:
            return files_low.get(norm.lower(), norm)
        return norm
    return ""


def _ast_merge_python(old_text, snippet_text):
    """Merge top-level Python def/async def/class blocks cleanly in-place via AST line spans."""
    try:
        old_tree = ast.parse(old_text)
        snip_tree = ast.parse(snippet_text)
    except SyntaxError:
        return None
    snip_defs = [
        n for n in snip_tree.body
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
    ]
    # Only run structural merge if snippet primarily consists of top-level defs/classes
    if not snip_defs or len(snip_defs) != len(snip_tree.body):
        return None

    old_lines = old_text.splitlines(keepends=True)
    snip_lines = snippet_text.splitlines(keepends=True)
    old_map = {}
    for n in old_tree.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            old_map[n.name] = (n.lineno - 1, n.end_lineno)

    replacements = []
    appends = []
    for node in snip_defs:
        s0 = (node.decorator_list[0].lineno - 1) if node.decorator_list else (node.lineno - 1)
        s1 = node.end_lineno
        block = "".join(snip_lines[s0:s1])
        if not block.endswith("\n"):
            block += "\n"
        if node.name in old_map:
            o0, o1 = old_map[node.name]
            replacements.append((o0, o1, block))
        else:
            appends.append(block)

    if not replacements and not appends:
        return None

    out = list(old_lines)
    for o0, o1, blk in sorted(replacements, key=lambda x: -x[0]):
        out[o0:o1] = [blk]
    merged = "".join(out)
    if appends:
        if merged and not merged.endswith("\n\n"):
            merged = merged.rstrip("\n") + "\n\n"
        merged += "\n".join(a.rstrip("\n") for a in appends) + "\n"
    try:
        ast.parse(merged)
    except SyntaxError:
        return None
    return merged


def _brace_merge_js_ts(old_text, snippet_text):
    """Structural top-level function/class splice for JS/TS/Go/Rust/Java snippets."""
    fn_rx = re.compile(r"^[ \t]*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|def|fn)\s+([A-Za-z_][A-Za-z0-9_]*)\b", re.M)
    snip_matches = list(fn_rx.finditer(snippet_text))
    if len(snip_matches) != 1:
        return None
    name = snip_matches[0].group(1)
    target_rx = re.compile(rf"^[ \t]*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class)\s+{re.escape(name)}\b", re.M)
    m = target_rx.search(old_text)
    if not m:
        return None
    start = m.start()
    brace_pos = old_text.find("{", m.end())
    if brace_pos == -1:
        return None
    depth, end = 0, None
    for i in range(brace_pos, len(old_text)):
        ch = old_text[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                end = i + 1
                break
    if end is None:
        return None
    snip_clean = snippet_text.strip()
    return old_text[:start] + snip_clean + old_text[end:]


def smart_merge_snippet(rel_path, old_content, snippet, provider="auto", prefer_model=None):
    """Intelligently merge a chat code block into old_content using AST/brace structure or fast LLM."""
    old_norm = str(old_content or "").replace("\r\n", "\n")
    snip_norm = str(snippet or "").replace("\r\n", "\n")
    if not snip_norm.strip():
        return {"ok": False, "error": "Empty code snippet."}
    if not old_norm.strip():
        new_txt = snip_norm if snip_norm.endswith("\n") else snip_norm + "\n"
        diff_lines = list(difflib.unified_diff([], new_txt.splitlines(), f"a/{rel_path}", f"b/{rel_path}", lineterm=""))
        return {"ok": True, "method": "create", "new_content": new_txt, "diff_text": "\n".join(diff_lines[:160]), "add": len(new_txt.splitlines()), "rem": 0}

    merged, method = None, ""
    if rel_path.lower().endswith(".py"):
        merged = _ast_merge_python(old_norm, snip_norm)
        if merged is not None:
            method = "python_ast_merge"

    if merged is None and rel_path.lower().endswith((".js", ".ts", ".jsx", ".tsx")):
        merged = _brace_merge_js_ts(old_norm, snip_norm)
        if merged is not None:
            method = "brace_block_merge"

    # Tier 3: Optional fast LLM intelligent merge when non-trivial partial snippet is applied
    if merged is None and len(old_norm) <= 40000:
        prompt = (
            f"FILE: {rel_path}\n\nCURRENT CONTENT:\n```\n{old_norm}\n```\n\n"
            f"SNIPPET TO INTEGRATE:\n```\n{snip_norm}\n```\n\n"
            "Merge the snippet cleanly into CURRENT CONTENT preserving unrelated code. Reply ONLY with the complete updated file text inside NO markdown fences."
        )
        ans = providers.call_llm(
            prompt,
            "You are a precise code merger. Output ONLY the complete updated source file text without markdown backticks or explanation.",
            provider=provider,
            tier="fast",
            prefer_model=prefer_model,
            response_mime=None,
            temperature=0.0,
            max_out=8192,
        )
        if ans and len(ans.strip()) > 10:
            cleaned = re.sub(r"^```[A-Za-z0-9_-]*\n|\n```$", "", ans.strip())
            if not cleaned.endswith("\n"):
                cleaned += "\n"
            merged = cleaned
            method = "llm_smart_merge"

    if merged is None:
        return {"ok": False, "error": "Could not deterministically match snippet block; fall back to selection insert."}

    diff_lines = list(difflib.unified_diff(old_norm.splitlines(), merged.splitlines(), f"a/{rel_path}", f"b/{rel_path}", lineterm=""))
    add = sum(1 for d in diff_lines if d.startswith("+") and not d.startswith("+++"))
    rem = sum(1 for d in diff_lines if d.startswith("-") and not d.startswith("---"))
    return {
        "ok": True,
        "method": method,
        "new_content": merged,
        "diff_text": "\n".join(diff_lines[:160]),
        "add": add,
        "rem": rem,
    }


def bm25_codebase_search(query, rel_files, read_fn, db_path=None, limit=15):
    """Ranked BM25 + symbol-boosted workspace codebase retrieval (pure Python stdlib)."""
    q_terms = _split_ident_tokens(query)
    if not q_terms:
        return []
    q_set = set(q_terms)

    sym_hits = {}
    if db_path and os.path.isfile(db_path):
        try:
            conn = sqlite3.connect(db_path)
            for term in list(q_set)[:6]:
                for path, sym, ln in conn.execute(
                    "SELECT path, name, line FROM symbols WHERE lower(name) LIKE ? LIMIT 50",
                    (f"%{term}%",),
                ).fetchall():
                    sym_hits.setdefault(path, []).append((sym, int(ln or 1)))
            conn.close()
        except Exception:
            pass

    docs = []
    df = {}
    for rel in rel_files[:450]:
        try:
            txt = read_fn(rel)
        except Exception:
            continue
        if not txt or "\x00" in txt[:512]:
            continue
        toks = _split_ident_tokens(rel + " " + txt[:35000])
        if not toks:
            continue
        tf = {}
        for t in toks:
            tf[t] = tf.get(t, 0) + 1
        for t in (q_set & tf.keys()):
            df[t] = df.get(t, 0) + 1
        docs.append((rel, txt, len(toks), tf))

    if not docs:
        return []
    avg_len = sum(d[2] for d in docs) / len(docs)
    n_docs = len(docs)
    k1, b = 1.5, 0.75

    scored = []
    for rel, txt, dlen, tf in docs:
        score = 0.0
        for term in q_set:
            f = tf.get(term, 0)
            if not f:
                continue
            idf = math.log(1.0 + (n_docs - df.get(term, 0) + 0.5) / (df.get(term, 0) + 0.5))
            score += idf * (f * (k1 + 1.0)) / (f + k1 * (1.0 - b + b * dlen / max(1.0, avg_len)))
        if rel in sym_hits:
            score += 2.5 * min(3, len(sym_hits[rel]))
        if score <= 0:
            continue
        # Find best matching line for snippet preview
        best_ln = (sym_hits[rel][0][1] if rel in sym_hits else 1)
        lines = txt.splitlines()
        best_line_score = -1
        for idx, line in enumerate(lines[:1500], 1):
            low = line.lower()
            ls = sum(1 for t in q_set if t in low)
            if ls > best_line_score:
                best_line_score = ls
                best_ln = idx
        lo = max(0, best_ln - 2)
        hi = min(len(lines), best_ln + 3)
        snippet = "\n".join(f"{ln_no:>4} | {lines[ln_no - 1]}" for ln_no in range(lo + 1, hi + 1))
        scored.append({
            "path": rel,
            "line": best_ln,
            "score": round(score, 2),
            "symbols": [s[0] for s in sym_hits.get(rel, [])[:4]],
            "snippet": snippet[:500],
        })

    scored.sort(key=lambda x: -x["score"])
    return scored[:limit]
