"""Local Model Hub backend for HelloGemini Studio.

Provides Hugging Face GGUF discovery, hardware RAM/VRAM/disk fit analysis,
server detection, and download/load/unload/delete orchestration across
Ollama and LM Studio without copying any proprietary code or assets.
"""

from concurrent.futures import ThreadPoolExecutor
import ctypes
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

HF_API_BASE = "https://huggingface.co"
HF_SEARCH_URL = HF_API_BASE + "/api/models"
UA_HEADER = "HelloGemini-ModelHub/0.6"

TOOL_MODEL_HINTS = (
    "qwen2.5", "qwen3", "llama-3.1", "llama3.1", "llama-3.2", "llama3.2",
    "llama-3.3", "llama3.3", "mistral", "mixtral", "hermes", "functionary",
    "tool", "command-r", "granite-3", "firefunction", "deepseek-v3",
)
VISION_MODEL_HINTS = ("vision", "-vl", "_vl", "llava", "pixtral", "moondream", "minicpm-v")
REASONING_MODEL_HINTS = ("deepseek-r1", "qwq", "thinking", "reason", "-r1")

QUANT_BPP = {
    "IQ2_XXS": 0.28, "IQ2_XS": 0.31, "Q2_K": 0.36, "IQ3_XS": 0.42,
    "Q3_K_S": 0.44, "Q3_K_M": 0.49, "Q3_K_L": 0.53,
    "IQ4_XS": 0.55, "Q4_0": 0.58, "Q4_K_S": 0.60, "Q4_K_M": 0.64,
    "Q5_0": 0.70, "Q5_K_S": 0.72, "Q5_K_M": 0.75,
    "Q6_K": 0.86, "Q8_0": 1.10, "F16": 2.05, "FP16": 2.05, "BF16": 2.05,
}
KNOWN_OLLAMA_TAGS = {
    "qwen2.5-0.5b-instruct": "qwen2.5:0.5b",
    "qwen2.5-1.5b-instruct": "qwen2.5:1.5b",
    "qwen2.5-3b-instruct": "qwen2.5:3b",
    "qwen2.5-7b-instruct": "qwen2.5:7b",
    "qwen2.5-coder-0.5b-instruct": "qwen2.5-coder:0.5b",
    "qwen2.5-coder-1.5b-instruct": "qwen2.5-coder:1.5b",
    "qwen2.5-coder-3b-instruct": "qwen2.5-coder:3b",
    "qwen2.5-coder-7b-instruct": "qwen2.5-coder:7b",
    "llama-3.2-1b-instruct": "llama3.2:1b",
    "llama-3.2-3b-instruct": "llama3.2:3b",
    "smollm2-135m-instruct": "smollm2:135m",
    "smollm2-360m-instruct": "smollm2:360m",
    "smollm2-1.7b-instruct": "smollm2:1.7b",
    "gemma-2-2b-it": "gemma2:2b",
    "phi-3-mini-4k-instruct": "phi3:mini",
    "qwen3-0.6b": "qwen3:0.6b",
    "qwen3-1.7b": "qwen3:1.7b",
    "qwen3-4b": "qwen3:4b",
}

_DL_LOCK = threading.Lock()
_DOWNLOADS = {}
_DL_CANCEL = {}
_CACHE_LOCK = threading.Lock()
_SEARCH_CACHE = {}


def _redact_home(text):
    home = os.path.expanduser("~")
    s = str(text or "")
    if home and len(home) > 3:
        s = s.replace(home, "~").replace(home.replace("\\", "/"), "~")
    return s


def _get_system_memory():
    total_b = 0
    avail_b = 0
    if sys.platform == "win32":
        class MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]
        st = MEMORYSTATUSEX()
        st.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            total_b = int(st.ullTotalPhys)
            avail_b = int(st.ullAvailPhys)
    elif os.path.isfile("/proc/meminfo"):
        try:
            with open("/proc/meminfo", encoding="utf-8", errors="ignore") as f:
                for ln in f:
                    if ln.startswith("MemTotal:"):
                        total_b = int(ln.split()[1]) * 1024
                    elif ln.startswith("MemAvailable:"):
                        avail_b = int(ln.split()[1]) * 1024
        except Exception:
            pass
    return total_b, avail_b


def _get_gpu_info():
    nvsmi = shutil.which("nvidia-smi")
    if not nvsmi:
        return None, 0
    try:
        r = subprocess.run(
            [nvsmi, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=4,
            creationflags=0x08000000 if sys.platform == "win32" else 0,
        )
        if r.returncode == 0 and r.stdout.strip():
            line = r.stdout.strip().splitlines()[0]
            parts = [p.strip() for p in line.split(",", 1)]
            name = parts[0]
            vram_mb = int(float(parts[1])) if len(parts) > 1 else 0
            return name, vram_mb * 1024 * 1024
    except Exception:
        pass
    return None, 0


def _lmstudio_models_dir():
    home = os.path.expanduser("~")
    candidates = [
        os.path.join(home, ".lmstudio", "models"),
        os.path.join(home, ".cache", "lm-studio", "models"),
    ]
    for p in candidates:
        if os.path.isdir(p):
            return p
    return candidates[0]


def _find_lms_cli():
    w = shutil.which("lms")
    if w:
        return w
    home = os.path.expanduser("~")
    for cand in (
        os.path.join(home, ".lmstudio", "bin", "lms.exe"),
        os.path.join(home, ".cache", "lm-studio", "bin", "lms.exe"),
        os.path.join(home, ".lmstudio", "bin", "lms"),
    ):
        if os.path.isfile(cand):
            return cand
    return None


def _find_ollama_cli():
    w = shutil.which("ollama")
    if w:
        return w
    cand = os.path.expandvars(r"%LOCALAPPDATA%\Programs\Ollama\ollama.exe")
    return cand if os.path.isfile(cand) else None


def get_hardware_specs():
    total_b, avail_b = _get_system_memory()
    gpu_name, vram_b = _get_gpu_info()
    target_disk = _lmstudio_models_dir()
    probe = target_disk if os.path.isdir(target_disk) else os.path.expanduser("~")
    du = shutil.disk_usage(probe)
    # Safe model weight budget leaves OS + IDE headroom (~28% of RAM or VRAM)
    ram_budget_b = int(total_b * 0.72) if total_b else 4 * 1024**3
    eff_budget_b = vram_b if vram_b >= 2 * 1024**3 else ram_budget_b
    return {
        "total_ram_bytes": total_b,
        "free_ram_bytes": avail_b,
        "total_ram_gb": round(total_b / (1024**3), 2) if total_b else 0,
        "free_ram_gb": round(avail_b / (1024**3), 2) if avail_b else 0,
        "gpu_name": gpu_name or "CPU / Integrated",
        "vram_gb": round(vram_b / (1024**3), 2) if vram_b else 0,
        "budget_gb": round(eff_budget_b / (1024**3), 2),
        "disk_free_bytes": int(du.free),
        "disk_free_gb": round(du.free / (1024**3), 1),
        "cpu_count": os.cpu_count() or 2,
    }


def _http_json(url, method="GET", body=None, timeout=12):
    headers = {"User-Agent": UA_HEADER}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode("utf-8", "replace")
            return r.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        return e.code, {"error": _redact_home(raw[:300] or str(e))}
    except Exception as e:
        return 0, {"error": _redact_home(str(e))}


def _normalize_ollama_host(env=None):
    raw = str((env or os.environ).get("OLLAMA_HOST") or "http://127.0.0.1:11434").strip().rstrip("/")
    return re.sub(r"^(https?://)localhost(?=(:|/|$))", r"\g<1>127.0.0.1", raw, flags=re.I)


def _normalize_lmstudio_host(env=None):
    raw = str((env or os.environ).get("LMSTUDIO_HOST") or "http://127.0.0.1:1234").strip().rstrip("/")
    raw = re.sub(r"/v1(?:/chat/completions)?$", "", raw)
    return re.sub(r"^(https?://)localhost(?=(:|/|$))", r"\g<1>127.0.0.1", raw, flags=re.I)


def _extract_params_b(text):
    m = re.search(r"(?:^|[-_/: ])(\d+(?:\.\d+)?)([BM])(?:[-_/:. ]|$)", str(text or ""), re.I)
    if not m:
        return None
    val = float(m.group(1))
    unit = m.group(2).upper()
    if unit == "M":
        val = val / 1000.0
    if 0.05 <= val <= 1000:
        return round(val, 3)
    return None


def _extract_quant(filename):
    m = re.search(r"(I?Q\d+(?:_[A-Z0-9]+)*|FP16|BF16|F16)", str(filename or ""), re.I)
    return m.group(1).upper() if m else "GGUF"


def _estimate_size_bytes(params_b, quant="Q4_K_M"):
    if not params_b:
        return 0
    bpp = QUANT_BPP.get(str(quant).upper(), 0.64)
    return int(params_b * bpp * (1024**3))


def assess_fit(size_bytes, params_b, hw):
    budget_gb = float(hw.get("budget_gb") or 4.3)
    if size_bytes and size_bytes > 0:
        est_mem_gb = (size_bytes / (1024**3)) * 1.18 + 0.35
    elif params_b:
        est_mem_gb = (_estimate_size_bytes(params_b, "Q4_K_M") / (1024**3)) * 1.18 + 0.35
    else:
        return {"status": "unknown", "label": "Size unknown", "est_mem_gb": 0}
    est_mem_gb = round(est_mem_gb, 2)
    if est_mem_gb <= budget_gb * 0.85:
        return {"status": "fits", "label": f"Fits ({est_mem_gb} GB est)", "est_mem_gb": est_mem_gb}
    if est_mem_gb <= budget_gb * 1.05:
        return {"status": "tight", "label": f"Tight fit ({est_mem_gb} GB est)", "est_mem_gb": est_mem_gb}
    return {"status": "too_large", "label": f"Too large ({est_mem_gb} GB > {budget_gb} GB budget)", "est_mem_gb": est_mem_gb}


def _detect_capabilities(model_id, tags=None):
    low = (str(model_id or "") + " " + " ".join(str(t) for t in (tags or []))).lower()
    caps = []
    if any(h in low for h in TOOL_MODEL_HINTS):
        caps.append("tools")
    if any(h in low for h in VISION_MODEL_HINTS):
        caps.append("vision")
    if any(h in low for h in REASONING_MODEL_HINTS):
        caps.append("reasoning")
    return caps


def _suggest_ollama_tag(repo_id, default_quant="Q4_K_M"):
    base = str(repo_id or "").split("/")[-1].lower()
    clean = re.sub(r"-gguf$", "", base)
    if clean in KNOWN_OLLAMA_TAGS:
        return KNOWN_OLLAMA_TAGS[clean]
    q = str(default_quant or "Q4_K_M").upper()
    return f"hf.co/{repo_id}:{q}"


def search_hf_gguf(query, limit=16, fit_only=False):
    q = str(query or "").strip() or "qwen2.5"
    cache_key = (q.lower(), int(limit))
    hw = get_hardware_specs()
    items = None

    with _CACHE_LOCK:
        cached = _SEARCH_CACHE.get(cache_key)
        if cached and (time.time() - cached["ts"] < 180):
            items = cached["items"]

    if items is None:
        qs = urllib.parse.urlencode({
            "search": q,
            "filter": "gguf",
            "sort": "downloads",
            "direction": "-1",
            "limit": min(30, max(5, int(limit))),
            "full": "true",
        })
        code, data = _http_json(f"{HF_SEARCH_URL}?{qs}", timeout=12)
        if code == 429:
            return {"ok": False, "error": "Hugging Face rate limit reached (HTTP 429). Wait 30s and retry.", "items": [], "hardware": hw}
        if code != 200 or not isinstance(data, list):
            err = (data or {}).get("error") if isinstance(data, dict) else f"HTTP {code}"
            return {"ok": False, "error": f"Hugging Face search failed: {err or 'network unreachable'}", "items": [], "hardware": hw}

        parsed = []
        for m in data:
            repo_id = str(m.get("id") or "")
            if not repo_id:
                continue
            author = str(m.get("author") or repo_id.split("/")[0])
            tags = list(m.get("tags") or [])
            params_b = _extract_params_b(repo_id)
            gguf_files = [str(s.get("rfilename") or "") for s in (m.get("siblings") or []) if str(s.get("rfilename") or "").lower().endswith(".gguf")]
            quants = []
            seen_q = set()
            for fn in gguf_files:
                ql = _extract_quant(fn)
                if ql not in seen_q:
                    seen_q.add(ql)
                    quants.append({"quant": ql, "filename": fn, "est_bytes": _estimate_size_bytes(params_b, ql)})
            pref_quant = next((x["quant"] for x in quants if "Q4_K_M" in x["quant"]), quants[0]["quant"] if quants else "Q4_K_M")
            pref_file = next((x["filename"] for x in quants if x["quant"] == pref_quant), gguf_files[0] if gguf_files else "")
            est_bytes = _estimate_size_bytes(params_b, pref_quant)
            caps = _detect_capabilities(repo_id, tags)
            fit = assess_fit(est_bytes, params_b, hw)
            parsed.append({
                "id": repo_id,
                "name": repo_id.split("/")[-1],
                "author": author,
                "params_b": params_b,
                "params_label": f"{params_b}B" if params_b else "?",
                "small_local_warn": bool(params_b is not None and params_b <= 4.0),
                "quant": pref_quant,
                "default_file": pref_file,
                "quants": quants[:10],
                "est_bytes": est_bytes,
                "est_gb": round(est_bytes / (1024**3), 2) if est_bytes else 0,
                "downloads": int(m.get("downloads") or 0),
                "likes": int(m.get("likes") or 0),
                "capabilities": caps,
                "tool_capable": "tools" in caps,
                "fit": fit,
                "ollama_tag": _suggest_ollama_tag(repo_id, pref_quant),
            })

        with _CACHE_LOCK:
            _SEARCH_CACHE[cache_key] = {"ts": time.time(), "items": parsed}
        items = parsed

    out = list(items)
    if fit_only:
        out = [x for x in out if x["fit"]["status"] in ("fits", "tight")]
    # Requirement 6: sort tool-capable models first, then fits-on-device, then downloads
    fit_rank = {"fits": 0, "tight": 1, "unknown": 2, "too_large": 3}
    out.sort(key=lambda x: (0 if x["tool_capable"] else 1, fit_rank.get(x["fit"]["status"], 2), -x["downloads"]))
    return {"ok": True, "items": out, "hardware": hw}


def list_repo_gguf_files(repo_id):
    clean = str(repo_id or "").strip().strip("/")
    if not re.match(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$", clean):
        return {"ok": False, "error": "Invalid Hugging Face repo ID", "files": []}
    url = f"{HF_API_BASE}/api/models/{clean}/tree/main"
    code, data = _http_json(url, timeout=12)
    if code == 429:
        return {"ok": False, "error": "Hugging Face rate limit reached (HTTP 429).", "files": []}
    if code != 200 or not isinstance(data, list):
        err = (data or {}).get("error") if isinstance(data, dict) else f"HTTP {code}"
        return {"ok": False, "error": f"Could not inspect repo files: {err}", "files": []}

    hw = get_hardware_specs()
    params_b = _extract_params_b(clean)
    files = []
    for entry in data:
        path = str(entry.get("path") or "")
        if not path.lower().endswith(".gguf"):
            continue
        size_b = int(entry.get("size") or (entry.get("lfs") or {}).get("size") or 0)
        sha256 = str((entry.get("lfs") or {}).get("oid") or "").strip()
        quant = _extract_quant(path)
        files.append({
            "filename": path,
            "quant": quant,
            "size_bytes": size_b,
            "size_gb": round(size_b / (1024**3), 2) if size_b else 0,
            "sha256": sha256,
            "fit": assess_fit(size_b, params_b, hw),
            "ollama_tag": _suggest_ollama_tag(clean, quant),
        })
    files.sort(key=lambda x: (0 if x["fit"]["status"] == "fits" else 1 if x["fit"]["status"] == "tight" else 2, x["size_bytes"]))
    return {"ok": True, "repo": clean, "files": files, "hardware": hw}


def _scan_lmstudio_local_ggufs():
    root = _lmstudio_models_dir()
    found = []
    if not os.path.isdir(root):
        return found
    for rp, _, files in os.walk(root):
        for fn in files:
            if not fn.lower().endswith(".gguf"):
                continue
            fp = os.path.join(rp, fn)
            rel = os.path.relpath(fp, root).replace("\\", "/")
            try:
                sz = os.path.getsize(fp)
            except OSError:
                sz = 0
            found.append({"id": rel, "name": fn, "size": sz, "path_rel": rel, "backend": "lmstudio", "loaded": False})
    return found


def _lms_run_json(args, timeout=8):
    lms = _find_lms_cli()
    if not lms:
        return None
    try:
        r = subprocess.run(
            [lms] + list(args) + ["--json"],
            capture_output=True, text=True, timeout=timeout,
            creationflags=0x08000000 if sys.platform == "win32" else 0,
        )
        if r.returncode == 0 and r.stdout.strip():
            return json.loads(r.stdout)
    except Exception:
        pass
    return None


def get_hub_status(env=None):
    ol_host = _normalize_ollama_host(env)
    lm_host = _normalize_lmstudio_host(env)
    ol_cli = _find_ollama_cli()
    lms_cli = _find_lms_cli()

    # Probe hardware, Ollama, LM Studio REST, and lms CLI concurrently so cold startup stays fast (~5s vs ~16s)
    with ThreadPoolExecutor(max_workers=5) as pool:
        f_hw = pool.submit(get_hardware_specs)
        f_ol_tags = pool.submit(_http_json, f"{ol_host}/api/tags", "GET", None, 1.2)
        f_lm_v1 = pool.submit(_http_json, f"{lm_host}/v1/models", "GET", None, 1.2)
        f_lms_ps = pool.submit(_lms_run_json, ["ps"], 7)
        f_lms_ls = pool.submit(_lms_run_json, ["ls"], 7)

        hw = f_hw.result()
        code_t, tags_d = f_ol_tags.result()
        code_lm, lm_v1 = f_lm_v1.result()
        lms_ps = f_lms_ps.result()
        lms_ls = f_lms_ls.result()

    # 1. Ollama status + tags + loaded
    ol_running = False
    ol_loaded = set()
    ol_models = []
    if code_t == 200 and isinstance(tags_d, dict):
        ol_running = True
        code_p, ps_d = _http_json(f"{ol_host}/api/ps", timeout=1.2)
        if code_p == 200 and isinstance(ps_d, dict):
            for pm in ps_d.get("models") or []:
                nm = str(pm.get("name") or pm.get("model") or "")
                if nm:
                    ol_loaded.add(nm)
        for m in tags_d.get("models") or []:
            nm = str(m.get("name") or "")
            if not nm:
                continue
            sz = int(m.get("size") or 0)
            pb = _extract_params_b(nm)
            caps = _detect_capabilities(nm, [((m.get("details") or {}).get("family") or "")])
            ol_models.append({
                "id": nm,
                "name": nm,
                "backend": "ollama",
                "size_bytes": sz,
                "size_gb": round(sz / (1024**3), 2) if sz else 0,
                "loaded": nm in ol_loaded,
                "params_b": pb,
                "small_local_warn": bool(pb is not None and pb <= 4.0),
                "tool_capable": "tools" in caps,
                "capabilities": caps,
                "fit": assess_fit(sz, pb, hw),
            })

    # 2. LM Studio status + loaded + local GGUFs
    lm_running = False
    lm_loaded = set()
    lm_models = []
    if code_lm == 200 and isinstance(lm_v1, dict):
        lm_running = True
        for m in lm_v1.get("data") or []:
            mid = str(m.get("id") or "")
            if mid:
                lm_loaded.add(mid)
    if isinstance(lms_ps, list):
        for pm in lms_ps:
            pid = str(pm.get("identifier") or pm.get("path") or pm.get("modelKey") or "")
            if pid:
                lm_loaded.add(pid)
                lm_running = True
    seen_lm = set()
    if isinstance(lms_ls, list):
        for item in lms_ls:
            mtype = str(item.get("type") or "").lower()
            if mtype == "embedding":
                continue
            mid = str(item.get("modelKey") or item.get("path") or item.get("displayName") or "")
            if not mid or mid in seen_lm:
                continue
            seen_lm.add(mid)
            sz = int(item.get("sizeBytes") or 0)
            pb = _extract_params_b(mid)
            caps = _detect_capabilities(mid, [str(item.get("architecture") or "")])
            is_loaded = mid in lm_loaded or str(item.get("path") or "") in lm_loaded
            lm_models.append({
                "id": mid,
                "name": str(item.get("displayName") or mid),
                "backend": "lmstudio",
                "size_bytes": sz,
                "size_gb": round(sz / (1024**3), 2) if sz else 0,
                "loaded": is_loaded,
                "params_b": pb,
                "small_local_warn": bool(pb is not None and pb <= 4.0),
                "tool_capable": "tools" in caps or bool(item.get("trainedForToolUse")),
                "capabilities": caps,
                "fit": assess_fit(sz, pb, hw),
            })

    # Include locally downloaded GGUFs if LMS CLI wasn't returned / empty
    if not lm_models:
        for gg in _scan_lmstudio_local_ggufs():
            pb = _extract_params_b(gg["id"])
            caps = _detect_capabilities(gg["id"])
            lm_models.append({
                "id": gg["path_rel"],
                "name": gg["name"],
                "backend": "lmstudio",
                "size_bytes": gg["size"],
                "size_gb": round(gg["size"] / (1024**3), 2) if gg["size"] else 0,
                "loaded": gg["id"] in lm_loaded or gg["name"] in lm_loaded,
                "params_b": pb,
                "small_local_warn": bool(pb is not None and pb <= 4.0),
                "tool_capable": "tools" in caps,
                "capabilities": caps,
                "fit": assess_fit(gg["size"], pb, hw),
            })

    all_installed = ol_models + lm_models
    all_installed.sort(key=lambda x: (0 if x["tool_capable"] else 1, 0 if x["loaded"] else 1, x["name"].lower()))

    return {
        "ok": True,
        "hardware": hw,
        "backends": {
            "ollama": {
                "installed": bool(ol_cli or ol_running),
                "running": ol_running,
                "host": ol_host,
                "install_url": "https://ollama.com/download",
                "start_hint": "ollama serve",
            },
            "lmstudio": {
                "installed": bool(lms_cli or lm_running or os.path.isdir(_lmstudio_models_dir())),
                "running": lm_running,
                "has_lms_cli": bool(lms_cli),
                "host": lm_host,
                "install_url": "https://lmstudio.ai",
                "start_hint": "lms server start (or enable Local Server in LM Studio)",
            },
        },
        "installed": all_installed,
        "downloads": list_downloads(),
    }


def list_downloads():
    with _DL_LOCK:
        return [dict(v) for v in _DOWNLOADS.values()]


def cancel_download(job_id):
    jid = str(job_id or "").strip()
    with _DL_LOCK:
        ev = _DL_CANCEL.get(jid)
        job = _DOWNLOADS.get(jid)
        if not ev or not job:
            return False, "Download job not found."
        ev.set()
        job["status"] = "cancelling"
        return True, "Cancelling download..."


def _emit_job(hooks, job):
    if hooks:
        try:
            hooks.emit("hub_download", dict(job))
        except Exception:
            pass


def start_download(opts, hooks=None, env=None):
    backend = str(opts.get("backend") or "ollama").strip().lower()
    if backend not in ("ollama", "lmstudio"):
        return False, {"error": "Unsupported backend; choose 'ollama' or 'lmstudio'."}

    hw = get_hardware_specs()
    est_bytes = int(opts.get("expected_bytes") or 0)
    force_fit = bool(opts.get("confirm_large"))
    fit = assess_fit(est_bytes, _extract_params_b(opts.get("model") or opts.get("repo") or ""), hw)
    if fit["status"] == "too_large" and not force_fit:
        return False, {
            "needs_confirm": True,
            "error": f"Model exceeds safe memory budget for this {hw['total_ram_gb']} GB device ({fit['label']}). Confirm to force download anyway.",
        }
    if est_bytes > 0 and hw["disk_free_bytes"] < (est_bytes + 512 * 1024 * 1024):
        need_gb = round((est_bytes + 512 * 1024 * 1024) / (1024**3), 2)
        return False, {"error": f"Insufficient disk space: need ~{need_gb} GB free, only {hw['disk_free_gb']} GB available."}

    job_id = f"dl-{int(time.time() * 1000)}"
    cancel_ev = threading.Event()

    if backend == "ollama":
        model_tag = str(opts.get("model") or "").strip()
        if not model_tag or not re.match(r"^[A-Za-z0-9._:/-]+$", model_tag):
            return False, {"error": "Valid Ollama model tag required (e.g. qwen2.5:1.5b)."}
        ol_host = _normalize_ollama_host(env)
        code, _ = _http_json(f"{ol_host}/api/tags", timeout=2.0)
        if code != 200:
            return False, {"error": "Ollama server is not running on 11434. Start it with 'ollama serve' or install from https://ollama.com/download."}
        label = model_tag
    else:
        repo = str(opts.get("repo") or "").strip().strip("/")
        filename = str(opts.get("filename") or "").strip().lstrip("/")
        if not re.match(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$", repo) or not filename or ".." in filename or not filename.lower().endswith(".gguf"):
            return False, {"error": "Valid Hugging Face repo and .gguf filename required."}
        label = f"{repo}/{os.path.basename(filename)}"

    job = {
        "id": job_id,
        "backend": backend,
        "label": label,
        "status": "starting",
        "percent": 0,
        "completed": 0,
        "total": est_bytes,
        "detail": "Starting download...",
        "error": "",
    }
    with _DL_LOCK:
        _DOWNLOADS[job_id] = job
        _DL_CANCEL[job_id] = cancel_ev
        if len(_DOWNLOADS) > 20:
            oldest = list(_DOWNLOADS.keys())[:-12]
            for k in oldest:
                if _DOWNLOADS[k]["status"] in ("done", "error", "cancelled"):
                    _DOWNLOADS.pop(k, None)
                    _DL_CANCEL.pop(k, None)

    _emit_job(hooks, job)

    def _run_ollama_pull():
        ol_host = _normalize_ollama_host(env)
        try:
            payload = json.dumps({"model": opts["model"], "stream": True}).encode("utf-8")
            req = urllib.request.Request(f"{ol_host}/api/pull", data=payload, headers={"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(req, timeout=1800) as r:
                for raw in r:
                    if cancel_ev.is_set():
                        job["status"] = "cancelled"
                        job["detail"] = "Download cancelled (partial layers kept by Ollama for resume)."
                        _emit_job(hooks, job)
                        return
                    line = raw.decode("utf-8", "ignore").strip()
                    if not line:
                        continue
                    try:
                        ev = json.loads(line)
                    except Exception:
                        continue
                    if ev.get("error"):
                        raise RuntimeError(str(ev["error"]))
                    st = str(ev.get("status") or "pulling")
                    tot = int(ev.get("total") or job.get("total") or 0)
                    comp = int(ev.get("completed") or 0)
                    pct = min(100, int((comp * 100) / tot)) if tot > 0 else job.get("percent", 0)
                    job.update({
                        "status": "downloading",
                        "percent": pct,
                        "completed": comp,
                        "total": tot,
                        "detail": st,
                    })
                    _emit_job(hooks, job)
            job.update({"status": "done", "percent": 100, "detail": f"Ready: {opts['model']}"})
            _emit_job(hooks, job)
        except urllib.error.HTTPError as e:
            raw_err = e.read().decode("utf-8", "ignore")
            job.update({"status": "error", "error": _redact_home(f"HTTP {e.code}: {raw_err[:220]}"), "detail": "Failed"})
            _emit_job(hooks, job)
        except Exception as e:
            if cancel_ev.is_set():
                job.update({"status": "cancelled", "detail": "Cancelled (resume supported on retry)."})
            else:
                msg = _redact_home(str(e))
                if "429" in msg:
                    msg = "Rate limited during download. Please wait and resume."
                job.update({"status": "error", "error": msg, "detail": "Failed"})
            _emit_job(hooks, job)

    def _run_gguf_download():
        repo = str(opts["repo"]).strip().strip("/")
        filename = str(opts["filename"]).strip().lstrip("/")
        expected_sha = str(opts.get("sha256") or "").strip().lower()
        base_dir = os.path.realpath(_lmstudio_models_dir())
        author_dir, repo_name = repo.split("/", 1)
        safe_sub = os.path.join(base_dir, re.sub(r"[^A-Za-z0-9._-]", "_", author_dir), re.sub(r"[^A-Za-z0-9._-]", "_", repo_name))
        os.makedirs(safe_sub, exist_ok=True)
        dest_file = os.path.realpath(os.path.join(safe_sub, os.path.basename(filename)))
        if not dest_file.startswith(base_dir + os.sep):
            job.update({"status": "error", "error": "Unsafe model destination path."})
            _emit_job(hooks, job)
            return
        part_file = dest_file + ".part"
        dl_url = f"{HF_API_BASE}/{repo}/resolve/main/{urllib.parse.quote(filename)}"
        try:
            existing = os.path.getsize(part_file) if os.path.isfile(part_file) else 0
            headers = {"User-Agent": UA_HEADER}
            if existing > 0:
                headers["Range"] = f"bytes={existing}-"
            req = urllib.request.Request(dl_url, headers=headers)
            with urllib.request.urlopen(req, timeout=1800) as r:
                if r.status == 200 and existing > 0:
                    existing = 0
                c_len = int(r.headers.get("Content-Length") or 0)
                tot = existing + c_len if c_len else est_bytes
                mode = "ab" if existing > 0 and r.status == 206 else "wb"
                done_bytes = existing if mode == "ab" else 0
                last_emit = 0.0
                with open(part_file, mode) as out_f:
                    while True:
                        if cancel_ev.is_set():
                            job.update({"status": "cancelled", "completed": done_bytes, "detail": "Paused (.part saved for resume)"})
                            _emit_job(hooks, job)
                            return
                        chunk = r.read(262144)
                        if not chunk:
                            break
                        out_f.write(chunk)
                        done_bytes += len(chunk)
                        now = time.time()
                        if now - last_emit >= 0.4:
                            last_emit = now
                            pct = min(99, int((done_bytes * 100) / tot)) if tot > 0 else 0
                            job.update({"status": "downloading", "completed": done_bytes, "total": tot, "percent": pct, "detail": f"Downloading GGUF ({pct}%)"})
                            _emit_job(hooks, job)
            if expected_sha and len(expected_sha) == 64:
                job.update({"status": "verifying", "detail": "Verifying SHA-256 checksum..."})
                _emit_job(hooks, job)
                h = hashlib.sha256()
                with open(part_file, "rb") as vf:
                    while True:
                        blk = vf.read(1048576)
                        if not blk:
                            break
                        h.update(blk)
                got_sha = h.hexdigest().lower()
                if got_sha != expected_sha:
                    os.remove(part_file)
                    raise RuntimeError(f"Checksum verification failed (expected {expected_sha[:12]}..., got {got_sha[:12]}...)")
            os.replace(part_file, dest_file)
            job.update({"status": "done", "percent": 100, "completed": os.path.getsize(dest_file), "detail": f"Saved GGUF ({author_dir}/{repo_name}/{os.path.basename(filename)})"})
            _emit_job(hooks, job)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                msg = "Hugging Face rate limit (HTTP 429). Retry shortly."
            else:
                msg = f"HTTP {e.code} downloading GGUF."
            job.update({"status": "error", "error": msg, "detail": "Failed"})
            _emit_job(hooks, job)
        except Exception as e:
            job.update({"status": "error", "error": _redact_home(str(e)), "detail": "Failed"})
            _emit_job(hooks, job)

    target = _run_ollama_pull if backend == "ollama" else _run_gguf_download
    threading.Thread(target=target, daemon=True).start()
    return True, {"job": dict(job)}


def load_or_unload_model(backend, model_id, load=True, env=None):
    bk = str(backend or "ollama").strip().lower()
    mid = str(model_id or "").strip()
    if not mid:
        return False, "Model identifier required."

    if bk == "ollama":
        ol_host = _normalize_ollama_host(env)
        keep_alive = "10m" if load else 0
        code, data = _http_json(
            f"{ol_host}/api/generate",
            method="POST",
            body={"model": mid, "prompt": "", "stream": False, "keep_alive": keep_alive},
            timeout=90 if load else 10,
        )
        if code == 200:
            return True, f"Ollama model '{mid}' {'loaded in memory' if load else 'unloaded'}."
        err = (data or {}).get("error") if isinstance(data, dict) else f"HTTP {code}"
        return False, f"Ollama {'load' if load else 'unload'} failed: {err}"

    if bk == "lmstudio":
        lms = _find_lms_cli()
        if not lms:
            return False, "LM Studio CLI ('lms') not found. Load/unload models directly in LM Studio or install LMS CLI."
        cmd = [lms, "load", mid, "-y"] if load else [lms, "unload", mid]
        try:
            r = subprocess.run(
                cmd, capture_output=True, text=True, timeout=60,
                creationflags=0x08000000 if sys.platform == "win32" else 0,
            )
            out = _redact_home((r.stdout + r.stderr).strip())
            if r.returncode == 0:
                return True, out or f"LM Studio model '{mid}' {'loaded' if load else 'unloaded'}."
            return False, out or f"lms exited with code {r.returncode}"
        except Exception as e:
            return False, _redact_home(str(e))

    return False, f"Unsupported backend '{bk}'"


def delete_installed_model(backend, model_id, env=None):
    bk = str(backend or "ollama").strip().lower()
    mid = str(model_id or "").strip()
    if not mid or ".." in mid:
        return False, "Valid model identifier required."

    if bk == "ollama":
        ol_host = _normalize_ollama_host(env)
        code, data = _http_json(f"{ol_host}/api/delete", method="DELETE", body={"model": mid}, timeout=20)
        if code == 200:
            return True, f"Deleted Ollama model '{mid}'."
        err = (data or {}).get("error") if isinstance(data, dict) else f"HTTP {code}"
        return False, f"Ollama delete failed: {err}"

    if bk == "lmstudio":
        base_dir = os.path.realpath(_lmstudio_models_dir())
        cand = os.path.realpath(os.path.join(base_dir, mid.replace("/", os.sep)))
        if cand.startswith(base_dir + os.sep) and os.path.isfile(cand) and cand.lower().endswith(".gguf"):
            os.remove(cand)
            return True, f"Deleted local GGUF '{mid}'."
        lms = _find_lms_cli()
        if lms:
            r = subprocess.run([lms, "ls", "--json"], capture_output=True, text=True, timeout=10,
                               creationflags=0x08000000 if sys.platform == "win32" else 0)
            if r.returncode == 0 and r.stdout.strip():
                try:
                    for item in json.loads(r.stdout):
                        if mid in (item.get("modelKey"), item.get("path"), item.get("displayName")):
                            p_rel = str(item.get("path") or "")
                            full = os.path.realpath(os.path.join(base_dir, p_rel.replace("/", os.sep)))
                            if full.startswith(base_dir + os.sep) and os.path.isfile(full):
                                os.remove(full)
                                return True, f"Deleted LM Studio GGUF '{p_rel}'."
                            if os.path.isdir(full) and full.startswith(base_dir + os.sep):
                                shutil.rmtree(full)
                                return True, f"Deleted LM Studio model folder '{p_rel}'."
                except Exception:
                    pass
        return False, f"Model file '{mid}' not found under LM Studio models directory."

    return False, f"Unsupported backend '{bk}'"
