#!/usr/bin/env python3
"""web_search.py - Read-only web search & URL doc reader (SSRF-guarded)."""
import html
import ipaddress
import json
import re
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 FondPeaceStudio/1.0"


def _ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


class _TextExtractor(HTMLParser):
    SKIP_TAGS = {"script", "style", "noscript", "svg", "iframe", "template"}

    def __init__(self):
        super().__init__()
        self._skip = 0
        self._in_title = False
        self.title = ""
        self.parts = []

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self._skip += 1
        elif t == "title":
            self._in_title = True
        elif t in ("p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "pre", "blockquote"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        t = tag.lower()
        if t in self.SKIP_TAGS and self._skip > 0:
            self._skip -= 1
        elif t == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._skip > 0:
            return
        if self._in_title:
            self.title += data
        self.parts.append(data)


class _DdgLiteParser(HTMLParser):
    """Parse DuckDuckGo Lite HTML cleanly without external HTML packages."""

    def __init__(self):
        super().__init__()
        self.results = []
        self._cur = None
        self._cap_title = False
        self._cap_snip = False

    def handle_starttag(self, tag, attrs):
        am = dict(attrs)
        cls = am.get("class", "")
        if tag == "a" and "result-link" in cls:
            href = am.get("href", "")
            parsed = urllib.parse.urlparse(href)
            qs = urllib.parse.parse_qs(parsed.query)
            if "uddg" in qs and qs["uddg"]:
                href = urllib.parse.unquote(qs["uddg"][0])
            self._cur = {"title": "", "url": href, "snippet": ""}
            self._cap_title = True
        elif tag == "td" and "result-snippet" in cls and self._cur is not None:
            self._cap_snip = True

    def handle_endtag(self, tag):
        if tag == "a" and self._cap_title:
            self._cap_title = False
        elif tag == "td" and self._cap_snip:
            self._cap_snip = False
            if self._cur and self._cur.get("url"):
                self.results.append({
                    "title": re.sub(r"\s+", " ", self._cur["title"]).strip(),
                    "url": self._cur["url"],
                    "snippet": re.sub(r"\s+", " ", self._cur["snippet"]).strip(),
                })
            self._cur = None

    def handle_data(self, data):
        if self._cur is None:
            return
        if self._cap_title:
            self._cur["title"] += data
        elif self._cap_snip:
            self._cur["snippet"] += data


def _is_safe_public_url(url):
    p = urllib.parse.urlparse(str(url or "").strip())
    if p.scheme not in ("http", "https") or not p.hostname:
        return False, "Only http:// and https:// URLs are allowed."
    host = p.hostname.lower()
    if host in ("localhost", "ip6-localhost") or host.endswith(".local"):
        return False, "Blocked local/private hostname for fetch_url."
    try:
        for res in socket.getaddrinfo(host, None):
            ip_str = res[4][0].split("%", 1)[0]
            ip = ipaddress.ip_address(ip_str)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
                return False, f"Blocked non-public IP address ({ip_str}) for SSRF protection."
    except Exception:
        pass
    return True, ""


def search_web(query, domain="", max_results=8, timeout=15):
    """Search public web results via DuckDuckGo Lite + fallback Instant Answer JSON."""
    q = str(query or "").strip()
    if not q:
        return {"ok": False, "error": "web_search requires a non-empty query.", "results": []}
    if domain:
        q = f"site:{str(domain).strip()} {q}"

    data = urllib.parse.urlencode({"q": q}).encode("utf-8")
    req = urllib.request.Request(
        "https://lite.duckduckgo.com/lite/",
        data=data,
        headers={"User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as r:
            body = r.read(1_200_000).decode("utf-8", "replace")
        parser = _DdgLiteParser()
        parser.feed(body)
        rows = [r for r in parser.results if r["url"].startswith(("http://", "https://"))][:max(1, min(int(max_results or 8), 12))]
        if rows:
            return {"ok": True, "query": q, "results": rows}
    except Exception as e:
        err_msg = str(e)
    else:
        err_msg = "No web results returned (or rate-limited)."

    return {"ok": False, "error": f"Web search failed: {err_msg}", "query": q, "results": []}


class _StructuredPageParser(HTMLParser):
    """Extracts headings, links, meta tags, JSON-LD, tables, and CSS/tag snippets cleanly."""
    SKIP_TAGS = {"script", "style", "noscript", "svg", "iframe", "template"}

    def __init__(self, base_url):
        super().__init__()
        self.base_url = base_url
        self._skip = 0
        self._in_script = False
        self._script_type = ""
        self._script_buf = []
        self._in_title = False
        self.title = ""
        self.meta = {}
        self.json_ld = []
        self.headings = []
        self.links = []
        self.tables = []
        self._cur_heading = None
        self._cur_link = None
        self._cur_table = None
        self._cur_row = None
        self._cur_cell = None
        self.parts = []

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        am = dict(attrs)
        if t == "script":
            self._skip += 1
            self._in_script = True
            self._script_type = str(am.get("type") or "").lower()
            self._script_buf = []
            return
        if t in self.SKIP_TAGS:
            self._skip += 1
            return
        if t == "meta":
            k = (am.get("name") or am.get("property") or "").strip().lower()
            v = (am.get("content") or "").strip()
            if k and v and k not in self.meta:
                self.meta[k] = v[:500]
            return
        if t == "title":
            self._in_title = True
        elif t in ("h1", "h2", "h3", "h4"):
            self._cur_heading = {"level": t, "text": []}
            self.parts.append("\n")
        elif t == "a" and am.get("href"):
            href = urllib.parse.urljoin(self.base_url, am["href"].strip())
            self._cur_link = {"url": href, "text": []}
        elif t == "table":
            self._cur_table = []
        elif t == "tr" and self._cur_table is not None:
            self._cur_row = []
        elif t in ("th", "td") and self._cur_row is not None:
            self._cur_cell = []
        elif t in ("p", "div", "br", "li", "tr", "pre", "blockquote"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        t = tag.lower()
        if t == "script":
            if self._skip > 0:
                self._skip -= 1
            if self._in_script and "ld+json" in self._script_type:
                raw_j = "".join(self._script_buf).strip()
                if raw_j:
                    try:
                        self.json_ld.append(json.loads(raw_j))
                    except Exception:
                        pass
            self._in_script = False
            self._script_buf = []
            return
        if t in self.SKIP_TAGS and self._skip > 0:
            self._skip -= 1
            return
        if t == "title":
            self._in_title = False
        elif t in ("h1", "h2", "h3", "h4") and self._cur_heading is not None:
            txt = re.sub(r"\s+", " ", html.unescape("".join(self._cur_heading["text"]))).strip()
            if txt:
                self.headings.append({"level": self._cur_heading["level"], "text": txt[:200]})
            self._cur_heading = None
        elif t == "a" and self._cur_link is not None:
            txt = re.sub(r"\s+", " ", html.unescape("".join(self._cur_link["text"]))).strip()
            if self._cur_link["url"].startswith(("http://", "https://")):
                self.links.append({"text": txt[:140] or self._cur_link["url"], "url": self._cur_link["url"]})
            self._cur_link = None
        elif t in ("th", "td") and self._cur_cell is not None and self._cur_row is not None:
            cell = re.sub(r"\s+", " ", html.unescape("".join(self._cur_cell))).strip()
            self._cur_row.append(cell[:220])
            self._cur_cell = None
        elif t == "tr" and self._cur_row is not None and self._cur_table is not None:
            if any(c for c in self._cur_row):
                self._cur_table.append(self._cur_row)
            self._cur_row = None
        elif t == "table" and self._cur_table is not None:
            if self._cur_table:
                self.tables.append(self._cur_table[:60])
            self._cur_table = None

    def handle_data(self, data):
        if self._in_script:
            if "ld+json" in self._script_type:
                self._script_buf.append(data)
            return
        if self._skip > 0:
            return
        if self._in_title:
            self.title += data
        if self._cur_heading is not None:
            self._cur_heading["text"].append(data)
        if self._cur_link is not None:
            self._cur_link["text"].append(data)
        if self._cur_cell is not None:
            self._cur_cell.append(data)
        self.parts.append(data)


def scrape_url(url, *, link_filter="", max_pages=1, same_domain=True, max_chars=16000, timeout=15):
    """Structured public web scraper: extracts text, headings, tables, links, meta, and JSON-LD (optional multi-page crawl)."""
    start_url = str(url or "").strip()
    ok, reason = _is_safe_public_url(start_url)
    if not ok:
        return {"ok": False, "error": reason}

    from collections import deque

    base_host = (urllib.parse.urlparse(start_url).hostname or "").lower()
    cap_pages = max(1, min(int(max_pages or 1), 8))
    visited = set()
    queue = deque([start_url])
    pages = []
    lf = str(link_filter or "").strip().lower()

    while queue and len(pages) < cap_pages:
        cur_url = queue.popleft().split("#", 1)[0]
        if cur_url in visited:
            continue
        visited.add(cur_url)
        ok_u, why_u = _is_safe_public_url(cur_url)
        if not ok_u:
            continue
        req = urllib.request.Request(cur_url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as r:
                ctype = str(r.headers.get("Content-Type") or "").lower()
                raw = r.read(1_800_000).decode("utf-8", "replace")
        except Exception as e:
            if len(pages) == 0:
                return {"ok": False, "error": f"Scrape failed for {cur_url}: {e}"}
            continue

        if "json" in ctype or ctype.startswith("text/plain"):
            pages.append({
                "url": cur_url,
                "title": cur_url,
                "text": raw.strip()[:max_chars],
                "headings": [],
                "tables": [],
                "links": [],
                "meta": {},
                "json_ld": [],
            })
            continue

        parser = _StructuredPageParser(cur_url)
        parser.feed(raw)
        title = re.sub(r"\s+", " ", html.unescape(parser.title)).strip() or cur_url
        joined = html.unescape("".join(parser.parts))
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in joined.splitlines()]
        clean_text = "\n".join(ln for ln in lines if ln)

        seen_l = set()
        uniq_links = []
        for lk in parser.links:
            u = lk["url"].split("#", 1)[0]
            if u in seen_l:
                continue
            seen_l.add(u)
            if lf and lf not in u.lower() and lf not in lk["text"].lower():
                continue
            uniq_links.append(lk)
            if cap_pages > 1 and len(pages) + len(queue) < cap_pages * 3:
                h_next = (urllib.parse.urlparse(u).hostname or "").lower()
                if not same_domain or h_next == base_host:
                    if u not in visited:
                        queue.append(u)

        pages.append({
            "url": cur_url,
            "title": title,
            "meta": parser.meta,
            "headings": parser.headings[:40],
            "tables": parser.tables[:8],
            "links": uniq_links[:80],
            "json_ld": parser.json_ld[:5],
            "text": clean_text[: max(2500, max_chars // cap_pages)],
        })

    if not pages:
        return {"ok": False, "error": f"No pages scraped from {start_url}"}
    return {"ok": True, "start_url": start_url, "pages": pages}


def fetch_url(url, max_chars=12000, timeout=15):
    """Fetch a public http/https webpage and extract clean readable text."""
    ok, reason = _is_safe_public_url(url)
    if not ok:
        return {"ok": False, "error": reason}
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as r:
            ctype = str(r.headers.get("Content-Type") or "").lower()
            raw = r.read(1_500_000).decode("utf-8", "replace")
        if "json" in ctype or ctype.startswith("text/plain") or "markdown" in ctype:
            clean = raw.strip()
            title = url
        else:
            ext = _TextExtractor()
            ext.feed(raw)
            title = re.sub(r"\s+", " ", html.unescape(ext.title)).strip() or url
            joined = html.unescape("".join(ext.parts))
            lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in joined.splitlines()]
            clean = "\n".join(ln for ln in lines if ln)
        orig_len = len(clean)
        if orig_len > max_chars:
            clean = clean[:max_chars] + f"\n\n... [Truncated: showed {max_chars} of {orig_len} chars]"
        return {"ok": True, "url": url, "title": title, "text": clean}
    except urllib.error.HTTPError as e:
        return {"ok": False, "error": f"HTTP {e.code} fetching {url}"}
    except Exception as e:
        return {"ok": False, "error": f"Fetch failed: {e}"}
