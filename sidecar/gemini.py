#!/usr/bin/env python3
"""
gemini.py - Gemini auto-editor for your project folder. No pip installs. Terminal only.

.env (next to this script) - add as many keys as you like, any of these styles:
    GEMINI_API_KEY_1=AQ.xxxxxxxx
    GEMINI_API_KEY_2=AQ.yyyyyyyy
    GEMINI_API_KEY_3=AQ.zzzzzzzz
  or one line, comma separated:   GEMINI_API_KEYS=AQ.aaa,AQ.bbb,AQ.ccc
  or just paste keys one per line.
  Optional: GEMINI_MODEL=gemini-3.6-flash   (pins model(s); comma separated; leave out = auto)

On start every key is tested. Bad keys are skipped (and shown). If a key/model is busy,
slow or out of quota, the next key/model is used immediately - no waiting around.

Run:
    python gemini.py                  # interactive terminal
    python gemini.py "task"           # one task, then exit
    python gemini.py --ask "task"     # confirm each file before writing
    python gemini.py -f app.js "task" # only look at specific files

Commands inside the terminal: check | files | undo | exit

Safety: .env / secrets are never sent. .gitignore + .aiignore are respected (node_modules,
.git, venv, build, binaries, lockfiles skipped). Every change is backed up in .ai_backup/
(`undo`). Python/JSON/JS syntax is checked after edits and auto-fixed. If a file is STILL
broken after the auto-fix rounds, it is automatically restored to the old working version.
gemini.py itself is never edited (it is only read if your task mentions "gemini").
Env: AI_MAX_CHARS (context budget per request, default 400000)
"""
import os, sys, re, json, time, shutil, fnmatch, difflib, subprocess, threading, queue
import urllib.request, urllib.error, urllib.parse

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

SELF = os.path.abspath(__file__)
ROOT = os.path.dirname(SELF)
STATE_DIR = os.environ.get("FONDPEACE_STATE_DIR") or os.environ.get("HELLOGEMINI_STATE_DIR") or ROOT
BASE = "https://generativelanguage.googleapis.com/v1beta"
CACHE = os.path.join(STATE_DIR, ".ai_cache.json")
BACKUP = os.path.join(STATE_DIR, ".ai_backup")

MAX_SEND = int(os.environ.get("AI_MAX_CHARS", "400000"))  # ~100k tokens of code per request
MAX_FILE = 300_000      # skip single files bigger than this
MAX_FIX = 2             # auto-fix rounds after a failed edit / syntax error
MAX_OUT = 65536         # max output tokens per reply (so big files do not get cut in the middle)
TIMEOUT = 25            # max seconds for ONE request (avoids 30-90s stalls on busy endpoints)
HEDGE_AFTER = 8         # no reply after this many seconds -> try next key/model in parallel
MAX_PARALLEL = 2        # gentle hedging: 1 request when fast, max 2 in flight only if slow
ROUNDS = 2              # if EVERYTHING is busy: wait a bit and run the whole list again
PREFERRED_MODELS = [    # Fast, non-stalling models prioritized first (inspired by FondPeaceRepos)
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    "gemini-3.7-flash",
]
SMART_MODELS = [        # Deeper reasoning tier for complex debugging / multi-file planning
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.7-flash",
    "gemini-flash-latest",
    "gemini-2.5-pro",
    "gemini-3.5-flash-lite",
]
FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.1-flash-lite"]
AUTH_MODES = ["header", "query", "bearer"]

SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "env", "dist", "build",
             ".next", ".nuxt", ".idea", ".vscode", "target", "out", ".ai_backup", ".agent_logs",
             ".cache", "coverage", ".pytest_cache", ".mypy_cache", ".gradle", "vendor", "bower_components"}
SKIP_FILES = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock", "Cargo.lock",
              "composer.lock", ".ai_cache.json", ".provider_models_cache.json", ".agent_index.db", ".workspaces.json", ".DS_Store", "Thumbs.db"}
SKIP_EXT = {".pem", ".key", ".p12", ".pfx", ".crt", ".cer", ".pyc", ".exe", ".dll", ".so",
            ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".pdf", ".zip", ".gz",
            ".tar", ".rar", ".7z", ".mp4", ".mp3", ".wav", ".mov", ".woff", ".woff2", ".ttf",
            ".eot", ".bin", ".db", ".sqlite", ".log", ".map", ".min.js", ".min.css", ".psd"}

SYSTEM = """You are an autonomous coding agent working directly inside the user's project folder.
The user will NOT edit any file manually - YOU make all the changes.
You get the project's files and a request. Reply ONLY with JSON in this shape:
{"explanation": "short summary of what you changed and why",
 "files": [
   {"path": "rel/path.ext", "edits": [{"find": "exact existing text", "replace": "new text"}]},
   {"path": "rel/new_file.ext", "content": "FULL file content"}
 ]}
Rules:
- For EXISTING files prefer "edits". Each "find" must be copied EXACTLY (same spaces, indentation,
  line breaks) from the current file and must appear exactly ONCE in that file - include a few
  surrounding lines to make it unique. Several edits per file are fine.
- Use "content" (complete file) only for NEW files, or when rewriting most of a file.
- Every edit must leave the file syntactically valid: all brackets, parentheses, quotes and
  triple-quoted strings must be closed. When a "find" starts a multi-line construct, the "replace"
  must include the whole construct.
- If asked to check / review / fix / improve the project: actually find real problems (bugs, broken
  imports, typos, missing files, wrong paths, security issues, dead code that breaks things) and FIX
  them. Do not just list problems. Do not ask questions - make sensible assumptions.
- Make focused changes. Do not reformat or touch unrelated code. Never touch .env or secrets and
  never hardcode secrets.
- A file marked READ-ONLY (gemini.py, the tool itself) must never be edited; you may read it to
  describe the project accurately.
- If the user only asks a question, return an empty "files" list and answer in "explanation".
- Write the explanation in the same language the user used (Hinglish is fine)."""

SELECT_SYSTEM = """You help choose which project files to read for a task.
You get a list of files with their sizes (in characters) and the task.
Reply ONLY with JSON: {"read": ["path1", "path2", ...]}
Pick the files you actually need (entry points, configs, core logic, files named in the task).
Stay within the given character budget. Use the exact paths from the list."""

STATE = {"ready": False, "keys": [], "models": [], "busy": {}, "quota": {}, "quota_reason": {},
         "dead": set(), "times": [], "model_times": {}, "ignored_by": {}, "rr": 0,
         "usage": {"calls": 0, "prompt": 0, "output": 0, "thoughts": 0, "cached": 0, "last": {}}}
_LOCK = threading.Lock()
_SETUP_LOCK = threading.Lock()

# ---------- .env (collects EVERY api key, duplicates allowed) ----------
ENV_KEYS = []
KEY_NAME = re.compile(r"^(GEMINI|GOOGLE)_API_KEYS?(_?\d+)?$|^GEMINI_KEYS?(_?\d+)?$", re.I)


def _unq(v):
    return v.strip().strip('"').strip("'").strip()


def _add_keys(value):
    for part in re.split(r"[,;\s]+", _unq(value)):
        part = _unq(part)
        if part and part not in ENV_KEYS:
            ENV_KEYS.append(part)


def load_env():
    if (os.environ.get("FONDPEACE_NO_DOTENV") or os.environ.get("HELLOGEMINI_NO_DOTENV")) != "1":
        seen = []
        for folder in (ROOT, os.getcwd()):
            p = os.path.join(folder, ".env")
            if p in seen or not os.path.isfile(p):
                continue
            seen.append(p)
            with open(p, "r", encoding="utf-8-sig") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#"):
                        continue
                    if "=" not in line:  # a bare pasted key on its own line
                        if re.fullmatch(r"(AQ\.|AIza)[A-Za-z0-9_.\-]{20,}", line):
                            _add_keys(line)
                        continue
                    k, v = line.split("=", 1)
                    k = k.replace("export ", "").strip()
                    os.environ[k] = _unq(v)
                    if KEY_NAME.match(k):
                        _add_keys(v)
    for name, val in list(os.environ.items()):
        if KEY_NAME.match(name):
            _add_keys(val)


def reload_env_keys():
    ENV_KEYS.clear()
    with _LOCK:
        STATE["ready"] = False
        STATE["keys"] = []
        STATE["models"] = []
        STATE["quota"] = {}
        STATE["quota_reason"] = {}
        STATE["busy"] = {}
        STATE["dead"] = set()
    load_env()


load_env()


# ---------- http ----------
def http(method, url, key, mode, body=None, timeout=TIMEOUT):
    headers = {"Content-Type": "application/json"}
    if mode == "header":
        headers["x-goog-api-key"] = key
    elif mode == "bearer":
        headers["Authorization"] = "Bearer " + key
    elif mode == "query":
        url += ("&" if "?" in url else "?") + "key=" + urllib.parse.quote(key)
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": {"message": raw[:300]}}
    except Exception as e:
        return 0, {"error": {"message": str(e)}}


def err_msg(data):
    e = (data or {}).get("error", {})
    reason = ""
    for d in e.get("details", []) or []:
        if isinstance(d, dict) and d.get("reason"):
            reason = f" [{d['reason']}]"
    return (e.get("message", "") or "")[:160].replace("\n", " ") + reason


def load_cache():
    try:
        with open(CACHE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_cache(model, secs):
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        prev = load_cache()
        old_times = prev.get("times") if prev.get("model") == model else []
        times = (old_times or [])[-4:] + [round(secs, 1)]
        model_times = prev.get("model_times") or {}
        mt = (model_times.get(model) or [])[-4:] + [round(secs, 1)]
        model_times[model] = mt
        STATE["times"] = times
        STATE["model_times"][model] = mt
        with open(CACHE, "w", encoding="utf-8") as f:
            json.dump({"model": model, "times": times, "model_times": model_times}, f)
    except Exception:
        pass


def record_usage(model, key_label, secs, data):
    u = (data or {}).get("usageMetadata") or {}
    last = {
        "model": model,
        "key": key_label,
        "secs": round(secs, 2),
        "prompt": int(u.get("promptTokenCount") or 0),
        "output": int(u.get("candidatesTokenCount") or 0),
        "thoughts": int(u.get("thoughtsTokenCount") or 0),
        "cached": int(u.get("cachedContentTokenCount") or 0),
    }
    with _LOCK:
        st = STATE["usage"]
        st["calls"] += 1
        st["prompt"] += last["prompt"]
        st["output"] += last["output"]
        st["thoughts"] += last["thoughts"]
        st["cached"] += last["cached"]
        st["last"] = last


def last_usage():
    with _LOCK:
        return dict(STATE["usage"].get("last") or {})


def usage_summary():
    with _LOCK:
        return dict(STATE["usage"])


def avg_time(model=None):
    if model:
        mt = STATE.get("model_times", {}).get(model)
        if mt:
            return sum(mt) / len(mt)
    t = STATE.get("times") or []
    return sum(t) / len(t) if t else None


# ---------- keys + models ----------
BAD = ("embedding", "tts", "image", "live", "audio", "imagen", "veo", "aqa", "robotics",
       "computer-use", "native-audio", "learnlm", "gemma", "vision", "deep-research")


def pick_models(models):
    pref_idx = {name: i for i, name in enumerate(PREFERRED_MODELS)}
    ranked = []
    for m in models:
        name = m.get("name", "").replace("models/", "")
        if "generateContent" not in m.get("supportedGenerationMethods", []):
            continue
        if any(b in name for b in BAD):
            continue
        if name in pref_idx:
            ranked.append(((0, pref_idx[name], 0, 0, name), name))
            continue
        mt = re.match(r"gemini-(\d+(?:\.\d+)?)-(flash|pro)(-lite)?", name)
        if not mt:
            continue
        ver, kind, lite = float(mt.group(1)), mt.group(2), bool(mt.group(3))
        preview = any(x in name for x in ("preview", "exp", "latest"))
        # Prefer stable flash/lite over bleeding-edge heavy versions (e.g. 3.8+) or slow pro
        heavy = ver >= 3.7
        ranked.append(((1, heavy, kind != "flash", preview, not lite, -ver, name), name))
    ranked.sort()
    return [n for _, n in ranked][:10]


def _check_key(k):
    for mode in AUTH_MODES:
        st, data = http("GET", f"{BASE}/models?pageSize=200", k["key"], mode, timeout=15)
        k["status"], k["why"] = st, err_msg(data)
        if st == 200:
            k["mode"], k["ok"] = mode, True
            k["models"] = pick_models(data.get("models", []))
            return
    # 400/401/403 = the key itself is bad. Anything else (network, 5xx) = unknown, keep it.
    k["ok"] = False if k["status"] in (400, 401, 403) else None


def setup():
    with _SETUP_LOCK:
        if STATE["ready"]:
            return
        if not STATE["models"] and ENV_KEYS:
            STATE["models"] = list(PREFERRED_MODELS)
        no_dotenv = (os.environ.get("FONDPEACE_NO_DOTENV") or os.environ.get("HELLOGEMINI_NO_DOTENV")) == "1"
        keys = [{"key": key, "label": f"key{i}" if no_dotenv else f"key{i} …{key[-4:]}", "mode": None, "ok": None,
                 "status": 0, "why": "", "models": []} for i, key in enumerate(ENV_KEYS, 1)]
        ths = [threading.Thread(target=_check_key, args=(k,), daemon=True) for k in keys]
        for t in ths:
            t.start()
        for t in ths:
            t.join(timeout=8)
        STATE["keys"] = keys
        cache = load_cache()
        cached_times = cache.get("times") or []
        cached_model = cache.get("model")
        cached_fast = bool(cached_model and cached_times and (sum(cached_times) / len(cached_times)) <= 8.0)
        STATE["times"] = cached_times if cached_fast else []
        STATE["model_times"] = dict(cache.get("model_times") or {})
        found = []
        pref_idx = {name: i for i, name in enumerate(PREFERRED_MODELS)}
        for k in keys:
            for m in k["models"]:
                if m not in found:
                    found.append(m)
        found.sort(key=lambda m: (0, pref_idx[m]) if m in pref_idx else (1, 0))
        pinned = os.environ.get("GEMINI_MODEL", "").strip()
        models = []
        if pinned:
            models = [m.strip() for m in re.split(r"[,;]", pinned) if m.strip()]
        else:
            lead = [cached_model] if (cached_fast and (cached_model in found or not found)) else []
            for m in lead + found + FALLBACK_MODELS:
                if m and m not in models:
                    models.append(m)
        STATE["models"] = models
        STATE["ready"] = True


def usable_keys():
    return [k for k in STATE["keys"] if k["ok"] is not False]


def _parse_429(data):
    """Classify 429 into ('rpm'|'rpd'|'disabled', cooldown_seconds) using RetryInfo & QuotaFailure."""
    err = (data or {}).get("error", {}) or {}
    msg = str(err.get("message", ""))
    details = err.get("details", []) or []
    retry_sec = 0.0
    is_daily = False
    is_zero = "limit: 0" in msg.lower()
    for d in details:
        if not isinstance(d, dict):
            continue
        dtype = str(d.get("@type", ""))
        if "RetryInfo" in dtype:
            m = re.search(r"([\d.]+)\s*s", str(d.get("retryDelay", "")))
            if m:
                retry_sec = float(m.group(1))
        elif "QuotaFailure" in dtype:
            for v in d.get("violations", []) or []:
                if not isinstance(v, dict):
                    continue
                qid = str(v.get("quotaId", ""))
                desc = str(v.get("description", "")).lower()
                if "PerDay" in qid or "per day" in desc:
                    is_daily = True
    if not retry_sec:
        m = re.search(r"retry in ([\d.]+)\s*s", msg, flags=re.I)
        if m:
            retry_sec = float(m.group(1))
    if is_daily or retry_sec > 65.0:
        return "rpd", min(max(retry_sec or 900.0, 120.0), 1800.0)
    if is_zero:
        return "disabled", 1800.0
    return "rpm", min(max(retry_sec or 15.0, 8.0), 65.0)


def plan(rnd, tier="fast", prefer_model=None):
    """Round-robin rotated (key, model) list. Supports 'fast' vs 'smart' escalation tiers."""
    now = time.time()
    with _LOCK:
        if rnd > 1:
            STATE["busy"].clear()
            for km in [km for km, r in STATE["quota_reason"].items() if r == "rpm"]:
                STATE["quota"].pop(km, None)
                STATE["quota_reason"].pop(km, None)
        keys = usable_keys()
        if keys:
            off = STATE["rr"] % len(keys)
            keys = keys[off:] + keys[:off]
        base_models = [m for m in STATE["models"] if m not in STATE["dead"]]
        if prefer_model and prefer_model not in STATE["dead"]:
            models = [prefer_model] + [m for m in base_models if m != prefer_model]
        elif tier == "smart" and not os.environ.get("GEMINI_MODEL", "").strip():
            smart_idx = {m: i for i, m in enumerate(SMART_MODELS)}
            models = sorted(base_models, key=lambda m: (0, smart_idx[m]) if m in smart_idx else (1, 0))
            for sm in SMART_MODELS:
                if sm not in models and sm not in STATE["dead"]:
                    models.append(sm)
        else:
            models = base_models

        def build(mode):
            out = []
            for m in models:
                if mode == "strict" and STATE["busy"].get(m, 0) > now:
                    continue
                for k in keys:
                    km = (k["key"], m)
                    if mode == "strict" and STATE["quota"].get(km, 0) > now:
                        continue
                    if mode == "soft" and STATE["quota_reason"].get(km) == "disabled":
                        continue
                    out.append((k, m))
            return out

        return build("strict") or build("soft") or build("all")


# ---------- talking to Gemini ----------
def extract_text(data):
    try:
        parts = data["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
    except Exception:
        return ""


def extract_tool_calls(data):
    """Extracts native Gemini functionCall parts when tools=[functionDeclarations] is used."""
    calls = []
    try:
        for p in data["candidates"][0]["content"]["parts"]:
            if isinstance(p, dict) and "functionCall" in p:
                fc = p["functionCall"] or {}
                calls.append({"name": fc.get("name", ""), "args": fc.get("args") or {}})
    except Exception:
        pass
    return calls


def _stream_gemini_http(url, key, mode, body, timeout=TIMEOUT, on_chunk=None):
    headers = {"Content-Type": "application/json"}
    if mode == "header":
        headers["x-goog-api-key"] = key
    elif mode == "bearer":
        headers["Authorization"] = "Bearer " + key
    elif mode == "query":
        url += ("&" if "?" in url else "?") + "key=" + urllib.parse.quote(key)
    data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            full_text, tool_calls, last_usage_meta = [], [], {}
            for raw in r:
                ln = raw.decode("utf-8", "ignore").strip()
                if not ln.startswith("data: "):
                    continue
                payload = ln[6:].strip()
                if not payload or payload == "[DONE]":
                    continue
                try:
                    ev = json.loads(payload)
                except Exception:
                    continue
                if "usageMetadata" in ev:
                    last_usage_meta = ev["usageMetadata"]
                for cand in (ev.get("candidates") or []):
                    for p in ((cand.get("content") or {}).get("parts") or []):
                        if "functionCall" in p:
                            fc = p["functionCall"] or {}
                            tool_calls.append({"name": fc.get("name", ""), "args": fc.get("args") or {}})
                        elif "text" in p and not p.get("thought"):
                            ch = p["text"]
                            if ch:
                                full_text.append(ch)
                                if on_chunk:
                                    try:
                                        on_chunk(ch)
                                    except Exception:
                                        pass
            merged = {"candidates": [{"content": {"parts": []}}], "usageMetadata": last_usage_meta}
            if full_text:
                merged["candidates"][0]["content"]["parts"].append({"text": "".join(full_text)})
            for tc in tool_calls:
                merged["candidates"][0]["content"]["parts"].append({"functionCall": tc})
            return r.status, merged
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": {"message": raw[:400]}}
    except Exception as e:
        return 0, {"error": {"message": str(e)}}


def _attempt(k, model, body, out_q, on_chunk=None):
    url = f"{BASE}/models/{model}:streamGenerateContent?alt=sse" if on_chunk else f"{BASE}/models/{model}:generateContent"
    modes = [k["mode"]] if k.get("mode") else AUTH_MODES
    st, data = 0, {}
    t_req = time.time()
    for mode in modes:
        if on_chunk:
            st, data = _stream_gemini_http(url, k["key"], mode, body, timeout=TIMEOUT, on_chunk=on_chunk)
        else:
            st, data = http("POST", url, k["key"], mode, body, timeout=TIMEOUT)
        if st not in (401, 403):
            k["mode"] = mode
            break
    out_q.put((k, model, st, data, time.time() - t_req))


def _round(body, rnd, tier="fast", prefer_model=None, on_chunk=None):
    """One pass over rotated (key, model) combos with diversity hedging. Returns (text, transient)."""
    combos = plan(rnd, tier=tier, prefer_model=prefer_model)
    if not combos:
        return None, False
    out_q = queue.Queue()
    s = {"in_flight": set(), "pending": 0, "at": 0.0, "shown": False}
    transient = False
    t0 = beat = time.time()

    def pop_next(prefer_diverse=False):
        if prefer_diverse and s["in_flight"]:
            active_models = {m for _, m in s["in_flight"]}
            active_keys = {k for k, _ in s["in_flight"]}
            for i, (k, m) in enumerate(combos):
                if m not in active_models and k["key"] not in active_keys:
                    return combos.pop(i)
            for i, (k, m) in enumerate(combos):
                if m not in active_models:
                    return combos.pop(i)
        return combos.pop(0)

    def launch(prefer_diverse=False):
        k, model = pop_next(prefer_diverse=prefer_diverse)
        s["in_flight"].add((k["key"], model))
        s["pending"] += 1
        s["at"] = time.time()
        extra = ""
        a = avg_time(model)
        if a and not s["shown"]:
            extra = f" (pichli baar ~{a:.0f}s laga tha)"
        s["shown"] = True
        print(f"   🚀 {model} ko bheja [{k['label']}]{extra}")
        threading.Thread(target=_attempt, args=(k, model, body, out_q, on_chunk), daemon=True).start()

    launch()
    while s["pending"] > 0 or combos:
        if s["pending"] == 0:
            launch()
            continue
        try:
            k, model, code, data, req_secs = out_q.get(timeout=1)
        except queue.Empty:
            now = time.time()
            if combos and s["pending"] < MAX_PARALLEL and now - s["at"] >= HEDGE_AFTER:
                print(f"   ⏩ {int(now - s['at'])}s se jawab nahi aaya -> saath me doosra model/key bhi try kar raha hu")
                launch(prefer_diverse=True)
            elif now - beat >= 5:
                beat = now
                print(f"   ⏳ {int(now - t0)}s ho gaye, {s['pending']} request jawab soch rahi hai...")
            continue
        s["pending"] -= 1
        s["in_flight"].discard((k["key"], model))
        if code == 200:
            tcalls = extract_tool_calls(data)
            text = extract_text(data)
            if tcalls:
                text = json.dumps({"actions": [{"action": c["name"], **c["args"]} for c in tcalls]}) if len(tcalls) > 1 else json.dumps({"action": tcalls[0]["name"], **tcalls[0]["args"]})
            if text:
                secs = time.time() - t0
                print(f"   ✔ {model} [{k['label']}] ne {secs:.0f}s me jawab diya")
                record_usage(model, k["label"], req_secs, data)
                with _LOCK:
                    STATE["rr"] += 1
                    STATE["quota"].pop((k["key"], model), None)
                    STATE["quota_reason"].pop((k["key"], model), None)
                    STATE["busy"].pop(model, None)
                    if (tier == "fast" and not prefer_model and req_secs <= 8.0
                            and STATE["models"] and STATE["models"][0] != model and model in STATE["models"]):
                        STATE["models"].remove(model)
                        STATE["models"].insert(0, model)
                save_cache(model, req_secs)
                return text, transient
            code, msg = 200, "empty/blocked reply"
        else:
            msg = err_msg(data)
        low = msg.lower()
        with _LOCK:
            if code in (401, 403) or (code == 400 and ("api key" in low or "api_key" in low or "permission" in low)):
                k["ok"] = False
                k["why"] = msg
                note = f"key reject ({code}) - ab ye key skip hogi"
            elif code == 429:
                reason, cd = _parse_429(data)
                STATE["quota"][(k["key"], model)] = time.time() + cd
                STATE["quota_reason"][(k["key"], model)] = reason
                transient = True
                note = f"quota ({reason.upper()}, {cd:.0f}s cooldown) - agli key/model"
            elif code in (0, 500, 502, 503, 504):
                STATE["busy"][model] = time.time() + (45 if code == 0 else 90)
                transient = True
                note = "busy/timeout - agla model"
            elif code == 404 or (code == 400 and ("model" in low or "not supported" in low or "not found" in low)):
                STATE["dead"].add(model)
                note = "ye model nahi chalega - skip"
            elif code == 400:
                STATE["quota"][(k["key"], model)] = time.time() + 180
                note = "request 400 - agla model/key"
            else:
                note = "agla try"
        print(f"   ✗ {model} [{k['label']}]: {code} {msg[:80]} -> {note}")
    return None, transient


def call_gemini(prompt, system, *, tier="fast", prefer_model=None, response_mime="application/json",
                temperature=0.2, max_out=None, tools=None, on_chunk=None, images=None):
    setup()
    if not usable_keys():
        auth_help()
        return None
    if isinstance(prompt, list):
        contents = prompt
    else:
        parts = [{"text": str(prompt)}]
        for img in (images or []):
            if isinstance(img, dict) and img.get("data_b64"):
                parts.append({"inlineData": {"mimeType": img.get("mime", "image/png"), "data": img["data_b64"]}})
        contents = [{"role": "user", "parts": parts}]
    gen_cfg = {"temperature": temperature, "maxOutputTokens": max_out or MAX_OUT}
    if response_mime and not tools:
        gen_cfg["responseMimeType"] = response_mime
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": contents,
        "generationConfig": gen_cfg,
    }
    if tools:
        body["tools"] = [{"functionDeclarations": tools}]
    for rnd in range(1, ROUNDS + 1):
        text, transient = _round(body, rnd, tier=tier, prefer_model=prefer_model, on_chunk=on_chunk)
        if text:
            return text
        if not usable_keys():
            auth_help()
            return None
        if not transient or rnd == ROUNDS:
            break
        wait = 5 * rnd
        print(f"   🔁 Sab keys/models abhi busy ya limit par hain. {wait}s baad poori list dobara try karunga "
              f"(round {rnd + 1}/{ROUNDS})...")
        time.sleep(wait)
    print("\n❌ Sab keys aur models fail ho gaye.")
    print("   503/timeout = Google busy (thodi der baad try karo), 429 = free quota khatam (aur keys add karo).")
    return None


def auth_help():
    print("\n❌ Koi bhi API key kaam nahi kar rahi.")
    for k in STATE["keys"]:
        print(f"   {k['label']}: {k['status']} {k['why'][:90]}")
    print("   .env me aise keys daalo (jitni chaho):")
    print("       GEMINI_API_KEY_1=AQ.xxxx")
    print("       GEMINI_API_KEY_2=AQ.yyyy")
    print("   Ya AI Studio se nayi key banao: https://aistudio.google.com/apikey")


# ---------- ignore rules ----------
def load_ignore():
    pats = []
    for name in (".gitignore", ".aiignore"):
        p = os.path.join(ROOT, name)
        if not os.path.isfile(p):
            continue
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#"):
                    pats.append(line)
    return pats


def ignored(rel, is_dir, pats):
    """Returns the pattern that ignores this path (or None). Later rules win; ! re-includes."""
    parts = rel.split("/")
    hit = None
    for raw in pats:
        neg = raw.startswith("!")
        pat = raw[1:] if neg else raw
        dir_only = pat.endswith("/")
        pt = pat.rstrip("/")
        anchored = pt.startswith("/") or "/" in pt
        pt = pt.lstrip("/")
        if not pt or (dir_only and not is_dir):
            continue
        if anchored:
            m = fnmatch.fnmatch(rel, pt) or fnmatch.fnmatch(rel, pt + "/*")
        else:
            m = any(fnmatch.fnmatch(part, pt) for part in parts)
        if m:
            hit = None if neg else raw
    return hit


# ---------- file io ----------
def read_text(p):
    with open(p, "r", encoding="utf-8", errors="ignore", newline="") as f:
        raw = f.read()
    return raw.replace("\r\n", "\n"), "\r\n" in raw


def write_text(p, txt, crlf):
    os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\r\n" if crlf else "\n") as f:
        f.write(txt)


def is_secret(full, root=None):
    base_root = root or ROOT
    try:
        rel = os.path.relpath(full, base_root).replace("\\", "/")
    except ValueError:
        rel = full.replace("\\", "/")
    parts = [p.lower() for p in full.replace("\\", "/").split("/")]
    base = os.path.basename(full).lower()
    return (base.startswith(".env") or ".git" in parts or ".ai_backup" in parts
            or ".agent_logs" in parts or rel.startswith(".ai_backup")
            or base in ("credentials.json", "id_rsa", "id_ed25519", ".npmrc", ".pypirc")
            or os.path.splitext(base)[1] in (".pem", ".key", ".p12", ".pfx"))


def protected(full):
    """Never written to: secrets, and this tool itself."""
    return is_secret(full) or os.path.abspath(full) == SELF


def collect_files(only=None, use_ignore=True, include_self=False):
    pats = load_ignore() if use_ignore else []
    STATE["ignored_by"] = by = {}
    files, skipped, paths = {}, [], []
    if only:
        paths = [p if os.path.isabs(p) else os.path.join(ROOT, p) for p in only]
    else:
        for root, dirs, names in os.walk(ROOT):
            rr = os.path.relpath(root, ROOT).replace("\\", "/")
            rr = "" if rr == "." else rr
            keep = []
            for d in dirs:
                if d in SKIP_DIRS:
                    continue
                hit = ignored((rr + "/" + d).lstrip("/"), True, pats)
                if hit:
                    by[hit] = by.get(hit, 0) + 1
                    continue
                keep.append(d)
            dirs[:] = keep
            for n in names:
                rel = (rr + "/" + n).lstrip("/")
                hit = ignored(rel, False, pats)
                if hit:
                    by[hit] = by.get(hit, 0) + 1
                    continue
                paths.append(os.path.join(root, n))
    for p in paths[:5000]:
        n = os.path.basename(p)
        rel = os.path.relpath(p, ROOT).replace("\\", "/")
        full = os.path.abspath(p)
        if is_secret(full) or n in SKIP_FILES:
            continue
        if full == SELF and not include_self:
            continue
        low = n.lower()
        if any(low.endswith(e) for e in SKIP_EXT):
            continue
        try:
            if os.path.getsize(p) > MAX_FILE:
                skipped.append((rel, "too big"))
                continue
            with open(p, "rb") as f:
                raw = f.read()
            if b"\x00" in raw:
                skipped.append((rel, "binary"))
                continue
            files[rel] = raw.decode("utf-8").replace("\r\n", "\n")
        except UnicodeDecodeError:
            skipped.append((rel, "not utf-8 text"))
        except Exception:
            continue
    return files, skipped


def explain_ignored():
    by = STATE.get("ignored_by", {})
    if by:
        top = ", ".join(f"{k} ({v})" for k, v in sorted(by.items(), key=lambda x: -x[1])[:5])
        print(f"   .gitignore/.aiignore ne ye ignore kiya: {top}")


def fallback_collect(only, include_self=False):
    if STATE.get("ignored_by"):
        print("⚠ .gitignore/.aiignore ne saari files ignore kar di.")
        explain_ignored()
        print("   .gitignore ignore karke dobara dekh raha hu...")
        files, _ = collect_files(only, use_ignore=False, include_self=include_self)
        if files:
            print(f"   {len(files)} files mili (sirf built-in skip rules lage)")
            return files
    print("ℹ Is folder me koi readable code file nahi mili - sirf chat jaisa jawab dunga.")
    return {}


def check_health(deep=False):
    print("\n🔎 Health check")
    print(f"  Folder: {ROOT}")
    if not ENV_KEYS:
        print("  ✗ .env me koi API key nahi mili. Aise likho:\n      GEMINI_API_KEY_1=AQ.xxxx\n      GEMINI_API_KEY_2=AQ.yyyy")
        return False
    print(f"  {len(ENV_KEYS)} key(s) test kar raha hu...")
    setup()
    good = 0
    for k in STATE["keys"]:
        if k["ok"]:
            good += 1
            print(f"  ✔ {k['label']}: valid ({len(k['models'])} models)")
        elif k["ok"] is None:
            good += 1
            print(f"  ? {k['label']}: pakka nahi ({k['status']} {k['why'][:70]}) - try karunga")
        else:
            print(f"  ✗ {k['label']}: {k['status']} {k['why'][:80]}  -> ye key skip hogi")
            print(f"      key ki lambai={len(k['key'])}, shuru ke 3 akshar='{k['key'][:3]}' "
                  f"(key1 se compare karo: lambai={len(STATE['keys'][0]['key'])}, "
                  f"shuru='{STATE['keys'][0]['key'][:3]}')")
    print(f"  🔑 {good}/{len(STATE['keys'])} keys kaam ki hain")
    if STATE["models"]:
        print(f"  🤖 Models (order): {', '.join(STATE['models'][:4])}{' ...' if len(STATE['models']) > 4 else ''}")
    if len(STATE["keys"]) == 1:
        print("  💡 Tip: .env me GEMINI_API_KEY_2=..., GEMINI_API_KEY_3=... aur daal do. Ek busy ho to doosri chalegi.")
    ok = good > 0
    if deep and ok:
        print("  ⏳ Model se test message bhej raha hu...")
        text = call_gemini('Reply with JSON: {"explanation": "OK", "files": []}', SYSTEM)
        ok = bool(text)
        print("  ✔ Gemini jawab de raha hai" if ok else "  ✗ Gemini se jawab nahi mila (upar dekho)")
    elif ok:
        print("  ℹ Model test skip (jaldi start ho). Poora test: 'check' likho.")
    files, skipped = collect_files()
    if not files:
        explain_ignored()
    print(f"  📂 {len(files)} files readable ({sum(len(c) for c in files.values()):,} chars), "
          f"{len(skipped)} skipped")
    if ok and files:
        print("  ✅ Sab theek hai. Ab task likho.")
    elif ok:
        print("  ⚠ Keys theek hain, par files nahi mili. Chat ya nayi file banwa sakte ho.")
    return ok


def show_files(only=None):
    files, skipped = collect_files(only)
    if not files:
        explain_ignored()
    total = sum(len(c) for c in files.values())
    print(f"\n{len(files)} files, {total:,} chars (budget per request: {MAX_SEND:,})")
    for p, c in sorted(files.items(), key=lambda x: -len(x[1]))[:40]:
        print(f"  {len(c):>9,}  {p}")
    if len(files) > 40:
        print(f"  ... +{len(files) - 40} more")
    if skipped:
        print(f"skipped {len(skipped)}: " + ", ".join(f"{p} ({r})" for p, r in skipped[:8]))
    print("Tip: kuch aur hatana ho to .aiignore file banao (same format as .gitignore).")


# ---------- context selection ----------
def parse_json(text):
    text = re.sub(r"^```(?:json)?|```$", "", (text or "").strip(), flags=re.M).strip()
    for strict in (True, False):  # strict=False tolerates raw newlines inside strings
        try:
            return json.loads(text, strict=strict)
        except Exception:
            pass
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        a, b = text.find(open_ch), text.rfind(close_ch)
        if a != -1 and b > a:
            try:
                return json.loads(text[a:b + 1], strict=False)
            except Exception:
                pass
    return None


def pick_context(task, files):
    total = sum(len(c) for c in files.values())
    if total <= MAX_SEND:
        return list(files)
    print(f"      Project bada hai ({total:,} chars) - pehle Gemini se poochta hu kaun si files chahiye...")
    tree = "\n".join(f"{p} ({len(c)})" for p, c in sorted(files.items())[:3000])
    text = call_gemini(f"FILES:\n{tree}\n\nTASK: {task}\n\nBudget: about {MAX_SEND} characters total.",
                       SELECT_SYSTEM)
    data = parse_json(text)
    chosen = [p for p in (data or {}).get("read", []) if p in files]
    if not chosen:
        chosen = sorted(files, key=lambda p: len(files[p]))
    out, used = [], 0
    for p in chosen:
        if used + len(files[p]) <= MAX_SEND:
            out.append(p)
            used += len(files[p])
    print(f"      {len(out)} / {len(files)} files chuni ({used:,} chars)")
    return out


def build_prompt(task, selected, all_paths, past, feedback):
    parts = []
    for rel in selected:
        p = os.path.join(ROOT, rel)
        if os.path.isfile(p):
            tag = " (READ-ONLY: this is the tool itself)" if os.path.abspath(p) == SELF else ""
            parts.append(f"\n=== {rel}{tag} ===\n{read_text(p)[0]}\n")
    tree = "\n".join(sorted(all_paths)[:500])
    prev = ""
    if past:
        prev = "\nEARLIER IN THIS SESSION:\n" + "\n".join(f"- user: {q}\n  you: {a}" for q, a in past[-6:])
    return (f"PROJECT FILE LIST:\n{tree}\n\nFILE CONTENTS:{''.join(parts)}{prev}"
            f"\n\nREQUEST: {task}{feedback}")


# ---------- applying edits ----------
def apply_changes(result, ask, run):
    changed, errors = [], []
    stamp = run["stamp"]
    for f in result.get("files") or []:
        rel = (f.get("path") or "").replace("\\", "/").lstrip("/")
        full = os.path.abspath(os.path.join(ROOT, rel))
        if not rel or not full.startswith(ROOT + os.sep) or protected(full):
            why = " (ye tool khud hai, edit nahi hota)" if full == SELF else ""
            print(f"      [blocked: {rel}{why}]")
            continue
        existed = os.path.isfile(full)
        old, crlf = read_text(full) if existed else ("", False)
        if f.get("edits"):
            if not existed:
                errors.append(f"{rel}: file does not exist - use \"content\" to create it")
                continue
            new, bad = old, False
            for i, e in enumerate(f["edits"], 1):
                find, rep = e.get("find", ""), e.get("replace", "")
                n = new.count(find) if find else 0
                if n != 1:
                    why = "is empty" if not find else ("not found" if n == 0 else f"matches {n} times")
                    errors.append(f"{rel}: edit #{i} 'find' text {why}. Copy it EXACTLY from the "
                                  f"current file and make it unique. Text was: {find[:70]!r}")
                    bad = True
                    break
                new = new.replace(find, rep, 1)
            if bad:
                continue
        elif "content" in f:
            new = f["content"]
        else:
            continue
        if existed and new == old:
            continue
        diff = list(difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm=""))
        add = sum(1 for d in diff if d.startswith("+") and not d.startswith("+++"))
        rem = sum(1 for d in diff if d.startswith("-") and not d.startswith("---"))
        if ask:
            print("\n" + "\n".join(diff[:120]))
            if input(f"Apply {rel}? [y/N] ").strip().lower() != "y":
                continue
        if rel not in run["orig"]:
            run["orig"][rel] = existed
            if existed:
                bk = os.path.join(BACKUP, stamp, rel)
                os.makedirs(os.path.dirname(bk), exist_ok=True)
                shutil.copy2(full, bk)
        write_text(full, new, crlf)
        changed.append(rel)
        print(f"      ✔ {rel} ({'new' if not existed else f'+{add} -{rem}'})")
    return changed, errors


def check_syntax_text(rel, txt):
    """Validate proposed file content in memory without modifying disk."""
    ext = os.path.splitext(rel)[1].lower()
    base = os.path.basename(rel).lower()
    probs = []
    try:
        if ext == ".py":
            compile(txt, rel, "exec")
        elif ext == ".json" and not base.startswith(("tsconfig", "jsconfig")):
            json.loads(txt)
    except SyntaxError as e:
        probs.append(f"{rel}: SyntaxError at line {e.lineno}: {e.msg}")
    except json.JSONDecodeError as e:
        probs.append(f"{rel}: invalid JSON: {e}")
    except Exception:
        pass
    return probs


def check_syntax(rels, root=None):
    base_root = root or ROOT
    probs = []
    for rel in rels:
        p = os.path.join(base_root, rel)
        if not os.path.isfile(p):
            continue
        ext = os.path.splitext(rel)[1].lower()
        base = os.path.basename(rel).lower()
        try:
            txt = read_text(p)[0]
            if ext == ".py":
                compile(txt, rel, "exec")
            elif ext == ".json" and not base.startswith(("tsconfig", "jsconfig")):
                json.loads(txt)
            elif ext in (".js", ".mjs", ".cjs") and shutil.which("node"):
                r = subprocess.run(["node", "--check", p], capture_output=True, text=True, timeout=30)
                if r.returncode:
                    probs.append(f"{rel}: {r.stderr.strip()[:300]}")
        except SyntaxError as e:
            probs.append(f"{rel}: SyntaxError at line {e.lineno}: {e.msg}")
        except json.JSONDecodeError as e:
            probs.append(f"{rel}: invalid JSON: {e}")
        except Exception:
            pass
    return probs


def broken_files(rels):
    """Relative paths of files that still fail the syntax check."""
    out = []
    for pr in check_syntax(rels):
        rel = pr.split(": ", 1)[0]
        if rel in rels and rel not in out:
            out.append(rel)
    return out


def rollback_broken(run):
    """Files that are still syntactically broken -> put the old working version back."""
    for rel in broken_files(list(run["orig"])):
        full = os.path.join(ROOT, rel)
        bk = os.path.join(BACKUP, run["stamp"], rel)
        if run["orig"].get(rel) and os.path.exists(bk):
            shutil.copy2(bk, full)
            print(f"↩ {rel} toota hua tha -> purana working version wapas rakh diya")
        elif not run["orig"].get(rel) and os.path.exists(full):
            os.remove(full)
            print(f"↩ {rel} (nayi file) toot gayi thi -> hata di")
        run["orig"].pop(rel, None)


def undo(state):
    run = state.get("last")
    if not run:
        print("Undo ke liye kuch nahi hai.")
        return
    for rel, existed in run["orig"].items():
        full = os.path.join(ROOT, rel)
        bk = os.path.join(BACKUP, run["stamp"], rel)
        if existed and os.path.exists(bk):
            shutil.copy2(bk, full)
            print(f"↩ restored {rel}")
        elif not existed and os.path.exists(full):
            os.remove(full)
            print(f"↩ removed new file {rel}")
    state["last"] = None


# ---------- one task, with live steps ----------
def work(task, only, ask, past, state):
    T0 = time.time()
    print("📋 Plan: [1] files padhna -> [2] Gemini se edits lena -> [3] apply karna -> "
          "[4] syntax check (galti mili to auto-fix)")
    print("[1/4] 📂 Project files padh raha hu...")
    inc_self = os.path.splitext(os.path.basename(SELF))[0].lower() in task.lower()
    files, _ = collect_files(only, include_self=inc_self)
    if not files:
        files = fallback_collect(only, include_self=inc_self)
    selected = pick_context(task, files) if files else []
    sent = sum(len(files[p]) for p in selected)
    print(f"      ✔ {len(selected)} files, {sent:,} chars bhejunga ({time.time() - T0:.1f}s)")
    pre = check_syntax(selected)
    if pre:
        print("      ⚠ Ye files pehle se toti hui hain:", ", ".join(p.split(":")[0] for p in pre))
        task += ("\n\nNOTE: these files ALREADY have syntax errors, fix them. Do NOT use 'edits' for them, "
                 "return the COMPLETE fixed file in 'content':\n- " + "\n- ".join(pre))
    run = {"stamp": time.strftime("%Y%m%d-%H%M%S"), "orig": {}}
    feedback, problems, did_anything = "", [], False
    for attempt in range(MAX_FIX + 1):
        if attempt == 0:
            print("[2/4] 🚀 Gemini se jawab maang raha hu...")
        else:
            print(f"[auto-fix {attempt}/{MAX_FIX}] 🔧 Problem Gemini ko bhej ke fix maang raha hu...")
        text = call_gemini(build_prompt(task, selected, list(files), past, feedback), SYSTEM)
        if not text:
            break
        result = parse_json(text)
        if result is None:
            print("      ⚠ reply adhura/invalid tha -> dobara maang raha hu")
            feedback = ("\n\nYour previous reply was not valid/complete JSON. Reply again with valid "
                        "JSON only, and use small 'edits' instead of full file contents.")
            continue
        expl = result.get("explanation", "")
        print("\n" + expl + "\n")
        if attempt == 0:
            past.append((task, expl[:300]))
        print("[3/4] ✍️  Changes apply kar raha hu...")
        changed, errors = apply_changes(result, ask, run)
        did_anything = did_anything or bool(changed)
        for r in changed:
            if r not in selected:
                selected.append(r)
        print("[4/4] 🔍 Syntax check kar raha hu...")
        # check every file touched in this run, not only the ones changed in this attempt
        problems = errors + check_syntax(list(run["orig"]))
        if not problems:
            print("      ✔ sab theek")
            break
        print("      ⚠ problem mili, auto-fix chalega:")
        for pr in problems:
            print("        -", pr[:200])
        feedback = ("\n\nYOUR PREVIOUS ATTEMPT WAS APPLIED TO DISK BUT HAD PROBLEMS (the file contents "
                    "above are the CURRENT state):\n- " + "\n- ".join(problems) +
                    "\nFix these now with new edits against the CURRENT contents.")
        if any("find' text" in p for p in problems):
            feedback += ("\nFor every file whose 'find' failed, do NOT use 'edits' again. "
                         "Return the COMPLETE file in 'content' instead.")
    if problems:
        rollback_broken(run)
        print("\n⚠ Kuch problems bachi thi. Jo files toot gayi thi wo purane working version par "
              "wapas kar di. Task thoda chhota karke dobara do.")
    if run["orig"]:
        state["last"] = run
        print(f"✅ Khatam: {len(run['orig'])} file(s) badli, total {time.time() - T0:.0f}s")
    elif not did_anything:
        print(f"(koi file change nahi hui) - total {time.time() - T0:.0f}s")


def main():
    if not ENV_KEYS:
        sys.exit(f"Koi API key nahi mili. {ROOT} me .env banao:\n"
                 "    GEMINI_API_KEY_1=AQ.xxxx\n    GEMINI_API_KEY_2=AQ.yyyy   (jitni chaho)")
    args = sys.argv[1:]
    ask = "--ask" in args
    args = [a for a in args if a not in ("--ask", "--cli")]
    only = []
    while "-f" in args:
        i = args.index("-f")
        only.append(args[i + 1])
        del args[i:i + 2]
    past, state = [], {}
    if args:
        work(" ".join(args), only or None, ask, past, state)
        return
    check_health()
    print("\nTask likho + Enter.  'check' = poora test | 'files' = kya bhejega | 'undo' = wapas | 'exit' = bahar")
    while True:
        try:
            q = input("\n> ").strip()
        except (KeyboardInterrupt, EOFError):
            break
        if not q:
            continue
        cmd = q.lower()
        if cmd in ("exit", "quit"):
            break
        if cmd == "undo":
            undo(state)
        elif cmd == "files":
            show_files(only or None)
        elif cmd == "check":
            check_health(deep=True)
        else:
            try:
                work(q, only or None, ask, past, state)
            except KeyboardInterrupt:
                print("\n⛔ Cancel kiya.")


if __name__ == "__main__":
    main()