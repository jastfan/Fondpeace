#!/usr/bin/env python3
"""web_search.py - Read-only web search & URL doc reader (SSRF-guarded)."""
import html
import ipaddress
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 HelloGeminiStudio/0.9"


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
        with urllib.request.urlopen(req, timeout=timeout) as r:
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


def fetch_url(url, max_chars=12000, timeout=15):
    """Fetch a public http/https webpage and extract clean readable text."""
    ok, reason = _is_safe_public_url(url)
    if not ok:
        return {"ok": False, "error": reason}
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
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
