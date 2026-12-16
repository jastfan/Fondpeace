#!/usr/bin/env python3
"""browser_agent.py - Interactive headless browser controller via pure-Python Chrome DevTools Protocol."""
import atexit
import base64
import hashlib
import json
import os
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.parse
import urllib.request


def find_browser_exe():
    for name in ("msedge", "chrome", "google-chrome", "chromium", "chromium-browser"):
        p = shutil.which(name)
        if p:
            return p
    for p in (
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ):
        if os.path.isfile(p):
            return p
    return None


class _MiniWebSocket:
    """Minimal RFC-6455 client WebSocket over stdlib socket for Chrome DevTools Protocol."""

    def __init__(self, ws_url, timeout=15):
        u = urllib.parse.urlparse(ws_url)
        host = u.hostname or "127.0.0.1"
        port = u.port or 80
        path = u.path or "/"
        if u.query:
            path += "?" + u.query
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        ).encode("ascii")
        self.sock.sendall(req)
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("WebSocket handshake closed")
            buf += chunk
        if b"101" not in buf.split(b"\r\n", 1)[0]:
            raise RuntimeError("WebSocket upgrade failed")
        self.extra = buf.split(b"\r\n\r\n", 1)[1]

    def _recv_exact(self, n):
        chunks = []
        rem = n
        if self.extra:
            take = min(len(self.extra), rem)
            chunks.append(self.extra[:take])
            self.extra = self.extra[take:]
            rem -= take
        while rem > 0:
            chunk = self.sock.recv(rem)
            if not chunk:
                raise RuntimeError("WebSocket EOF")
            chunks.append(chunk)
            rem -= len(chunk)
        return b"".join(chunks)

    def send_text(self, txt):
        payload = txt.encode("utf-8")
        mask = os.urandom(4)
        header = bytearray([0x81])
        ln = len(payload)
        if ln < 126:
            header.append(0x80 | ln)
        elif ln < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", ln))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", ln))
        header.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def recv_text(self):
        while True:
            b1, b2 = self._recv_exact(2)
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            ln = b2 & 0x7F
            if ln == 126:
                ln = struct.unpack("!H", self._recv_exact(2))[0]
            elif ln == 127:
                ln = struct.unpack("!Q", self._recv_exact(8))[0]
            mask = self._recv_exact(4) if masked else None
            data = self._recv_exact(ln)
            if mask:
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
            if opcode == 0x8:
                raise RuntimeError("WebSocket closed")
            if opcode == 0x9:
                # Ping -> Pong
                pong_mask = os.urandom(4)
                hdr = bytes([0x8A, 0x80 | len(data)]) + pong_mask
                self.sock.sendall(hdr + bytes(b ^ pong_mask[i % 4] for i, b in enumerate(data)))
                continue
            if opcode in (0x1, 0x2, 0x0):
                return data.decode("utf-8", "replace")

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass


class BrowserSession:
    """Interactive persistent headless Chromium/Edge session with DOM actions & console capture."""

    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.profile_dir = None
        self.port = None
        self.ws = None
        self.cmd_id = 0
        self.console_logs = []
        self.page_errors = []

    def _ensure_started(self):
        if self.proc and self.proc.poll() is None and self.ws:
            return
        self.close()
        exe = find_browser_exe()
        if not exe:
            raise RuntimeError("No Chrome or Edge executable found on PATH.")
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        prof = tempfile.mkdtemp(prefix="hg_cdp_")
        cmd = [
            exe,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            f"--remote-debugging-port={port}",
            f"--user-data-dir={prof}",
            "--window-size=1280,820",
            "--no-first-run",
            "--no-default-browser-check",
            "about:blank",
        ]
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 18
        ws_url = None
        while time.time() < deadline:
            try:
                raw = urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=1.5).read()
                tabs = json.loads(raw.decode("utf-8"))
                page_tab = next((t for t in tabs if t.get("type") == "page" and t.get("webSocketDebuggerUrl")), None)
                if page_tab:
                    ws_url = page_tab["webSocketDebuggerUrl"]
                    break
            except Exception:
                time.sleep(0.25)
        if not ws_url:
            try:
                proc.kill()
            except Exception:
                pass
            raise RuntimeError("Headless browser CDP endpoint failed to start.")
        self.proc = proc
        self.profile_dir = prof
        self.port = port
        self.ws = _MiniWebSocket(ws_url, timeout=20)
        self.console_logs = []
        self.page_errors = []
        self._cdp("Page.enable")
        self._cdp("Runtime.enable")

    def _cdp(self, method, params=None):
        self.cmd_id += 1
        cid = self.cmd_id
        self.ws.send_text(json.dumps({"id": cid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv_text())
            if "method" in msg and "id" not in msg:
                mname = msg["method"]
                p = msg.get("params") or {}
                if mname == "Runtime.consoleAPICalled":
                    args = p.get("args") or []
                    txt = " ".join(str(a.get("value") or a.get("description") or "") for a in args).strip()
                    if txt:
                        self.console_logs.append(f"[{p.get('type', 'log')}] {txt[:300]}")
                        self.console_logs = self.console_logs[-80:]
                elif mname == "Runtime.exceptionThrown":
                    det = ((p.get("exceptionDetails") or {}).get("exception") or {}).get("description") or str((p.get("exceptionDetails") or {}).get("text") or "exception")
                    self.page_errors.append(str(det)[:400])
                    self.page_errors = self.page_errors[-40:]
                continue
            if msg.get("id") == cid:
                if "error" in msg:
                    raise RuntimeError(str(msg["error"]))
                return msg.get("result") or {}

    def _eval_js(self, expr):
        r = self._cdp("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})
        if r.get("exceptionDetails"):
            ex = (r["exceptionDetails"].get("exception") or {}).get("description") or "JS exception"
            raise RuntimeError(ex)
        return (r.get("result") or {}).get("value")

    def run_action(self, act_opts, save_screenshot_fn=None):
        with self.lock:
            op = str(act_opts.get("op") or act_opts.get("sub") or "goto").strip().lower()
            if op == "close":
                self.close()
                return "Browser session closed."
            self._ensure_started()

            if op == "goto":
                url = str(act_opts.get("url") or "").strip()
                if not url.startswith(("http://", "https://")):
                    return "ERROR: browser goto requires http:// or https:// URL."
                self.console_logs.clear()
                self.page_errors.clear()
                self._cdp("Page.navigate", {"url": url})
                time.sleep(float(act_opts.get("wait_sec") or 0.9))
                info = self._eval_js("({title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').slice(0, 4000)})")
                return json.dumps({"ok": True, "op": "goto", **(info or {}), "console": self.console_logs[-10:], "errors": self.page_errors[-10:]}, ensure_ascii=False)

            if op == "click":
                sel = str(act_opts.get("selector") or "").strip()
                if not sel:
                    return "ERROR: browser click requires 'selector'."
                res = self._eval_js(
                    f"(() => {{ const el = document.querySelector({json.dumps(sel)}); "
                    "if (!el) return {ok:false, error:'Element not found'}; "
                    "el.scrollIntoView({block:'center'}); el.click(); "
                    "return {ok:true, tag: el.tagName, text: (el.innerText||'').slice(0,120)}; })()"
                )
                time.sleep(0.4)
                return json.dumps({**(res or {}), "console": self.console_logs[-8:], "errors": self.page_errors[-8:]}, ensure_ascii=False)

            if op == "fill":
                sel = str(act_opts.get("selector") or "").strip()
                val = str(act_opts.get("value") or "")
                if not sel:
                    return "ERROR: browser fill requires 'selector'."
                res = self._eval_js(
                    f"(() => {{ const el = document.querySelector({json.dumps(sel)}); "
                    "if (!el) return {ok:false, error:'Input element not found'}; "
                    f"el.focus(); el.value = {json.dumps(val)}; "
                    "el.dispatchEvent(new Event('input', {bubbles:true})); "
                    "el.dispatchEvent(new Event('change', {bubbles:true})); "
                    "return {ok:true}; })()"
                )
                return json.dumps(res or {"ok": False}, ensure_ascii=False)

            if op == "text":
                sel = str(act_opts.get("selector") or "body").strip()
                txt = self._eval_js(f"((document.querySelector({json.dumps(sel)}) || {{}}).innerText || '').slice(0, 8000)")
                return str(txt or "(empty)")

            if op == "eval":
                code = str(act_opts.get("script") or act_opts.get("code") or "").strip()
                if not code:
                    return "ERROR: browser eval requires 'script'."
                val = self._eval_js(code)
                return json.dumps({"ok": True, "value": val, "errors": self.page_errors[-6:]}, ensure_ascii=False)

            if op == "console":
                return json.dumps({"console": self.console_logs[-30:], "errors": self.page_errors[-20:]}, ensure_ascii=False)

            if op == "screenshot":
                shot = self._cdp("Page.captureScreenshot", {"format": "png"})
                b64 = shot.get("data") or ""
                if not b64:
                    return "ERROR: CDP Page.captureScreenshot returned no data."
                raw = base64.b64decode(b64)
                out_rel = str(act_opts.get("path") or "browser_shot.png").strip()
                if save_screenshot_fn:
                    msg = save_screenshot_fn(out_rel, raw)
                    return msg
                return f"Captured {len(raw)} PNG bytes."

            if op == "inspect_ui":
                url = str(act_opts.get("url") or "").strip()
                if url:
                    if not url.startswith(("http://", "https://")):
                        return "ERROR: inspect_ui requires http:// or https:// URL."
                    self.console_logs.clear()
                    self.page_errors.clear()
                    self._cdp("Page.navigate", {"url": url})
                    time.sleep(float(act_opts.get("wait_sec") or 0.9))
                diag = self._eval_js(
                    """(() => {
                        const issues = [];
                        const vw = window.innerWidth, vh = window.innerHeight;
                        if (document.documentElement.scrollWidth > vw + 2) {
                            issues.push(`Horizontal overflow: scrollWidth=${document.documentElement.scrollWidth}px > viewport=${vw}px`);
                        }
                        const items = Array.from(document.querySelectorAll('button,a,input,h1,h2,div[id],span[id]')).slice(0, 60);
                        const boxes = [];
                        for (const el of items) {
                            const r = el.getBoundingClientRect();
                            if (r.width === 0 && r.height === 0) continue;
                            const st = getComputedStyle(el);
                            if (st.display === 'none' || st.visibility === 'hidden') continue;
                            if (r.right > vw + 2 || r.left < -2) {
                                issues.push(`Offscreen/clipped element <${el.tagName.toLowerCase()}#${el.id||''}> left=${Math.round(r.left)} right=${Math.round(r.right)} viewport=${vw}`);
                            }
                            if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 4) {
                                issues.push(`Clipped button text in <button#${el.id||''}> (${el.scrollWidth}px > ${el.clientWidth}px)`);
                            }
                            if (st.color === st.backgroundColor && st.backgroundColor !== 'rgba(0, 0, 0, 0)') {
                                issues.push(`Zero contrast: text color equals background on <${el.tagName.toLowerCase()}#${el.id||''}>`);
                            }
                            boxes.push({tag: el.tagName.toLowerCase(), id: el.id || '', r});
                        }
                        for (const img of document.querySelectorAll('img')) {
                            if (img.complete && img.naturalWidth === 0) issues.push(`Broken image: ${img.getAttribute('src') || ''}`);
                        }
                        return {
                            title: document.title,
                            url: location.href,
                            viewport: {w: vw, h: vh},
                            issues: issues.slice(0, 20),
                            text: (document.body ? document.body.innerText : '').slice(0, 2000),
                        };
                    })()"""
                )
                shot = self._cdp("Page.captureScreenshot", {"format": "png"})
                b64 = shot.get("data") or ""
                saved_msg = ""
                if b64 and save_screenshot_fn:
                    saved_msg = save_screenshot_fn(str(act_opts.get("path") or "preview_bug.png").strip(), base64.b64decode(b64))
                return json.dumps({
                    "ok": True,
                    "op": "inspect_ui",
                    "screenshot": saved_msg,
                    "console": self.console_logs[-12:],
                    "page_errors": self.page_errors[-12:],
                    **(diag or {}),
                }, ensure_ascii=False)

            return f"ERROR: Unknown browser op '{op}'. Supported: goto, click, fill, text, eval, console, screenshot, inspect_ui, close."

    def close(self):
        if self.ws:
            self.ws.close()
            self.ws = None
        if self.proc:
            try:
                if self.proc.poll() is None:
                    if os.name == "nt":
                        subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.proc.pid)], capture_output=True)
                    else:
                        self.proc.kill()
            except Exception:
                pass
            self.proc = None
        if self.profile_dir:
            shutil.rmtree(self.profile_dir, ignore_errors=True)
            self.profile_dir = None


SESSION = BrowserSession()
atexit.register(SESSION.close)
