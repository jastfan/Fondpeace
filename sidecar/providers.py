#!/usr/bin/env python3
"""providers.py - Multi-Provider LLM Gateway, 9Router/OpenRouter/Local Auto-Router (zero pip installs).
Supports 27 providers with live /models discovery, disk cache, live provider testing, and auto-failover.
"""
import concurrent.futures, json, os, re, socket, threading, time, urllib.error, urllib.parse, urllib.request
import gemini as g

SELF_DIR = os.path.dirname(os.path.abspath(__file__))
STATE_DIR = os.environ.get("FONDPEACE_STATE_DIR") or os.environ.get("HELLOGEMINI_STATE_DIR") or SELF_DIR
ENV_PATH = os.path.join(STATE_DIR, ".env")
MODELS_CACHE_PATH = os.path.join(STATE_DIR, ".provider_models_cache.json")
_LOCK = threading.Lock()

PROVIDER_SPECS = {
    "gemini": {
        "name": "Google Gemini (Free Tier)", "kind": "gemini", "free": True, "no_key": False,
        "env_prefixes": ["GEMINI", "GOOGLE"],
        "fast_models": list(g.PREFERRED_MODELS), "smart_models": list(g.SMART_MODELS),
    },
    "9router": {
        "name": "9Router (Local Multi-AI Proxy)", "kind": "local_openai", "free": True, "no_key": True,
        "url": "http://127.0.0.1:20128", "models_path": "/v1/models", "chat_path": "/v1/chat/completions",
        "env_prefixes": ["NINE_ROUTER", "ROUTER9"], "host_env": ["NINE_ROUTER_HOST", "ROUTER9_HOST"],
        "fast_models": [], "smart_models": [],
    },
    "openrouter": {
        "name": "OpenRouter (400+ Models / :free)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://openrouter.ai/api/v1/chat/completions",
        "models_url": "https://openrouter.ai/api/v1/models", "public_models": True,
        "env_prefixes": ["OPENROUTER"],
        "fast_models": ["deepseek/deepseek-chat-v3-0324:free", "qwen/qwen-2.5-coder-32b-instruct:free"],
        "smart_models": ["deepseek/deepseek-r1:free", "anthropic/claude-3.5-sonnet", "openai/gpt-4.1"],
    },
    "pollinations": {
        "name": "Pollinations AI (Zero-Key Free)", "kind": "openai", "free": True, "no_key": True,
        "url": "https://text.pollinations.ai/openai",
        "models_url": "https://text.pollinations.ai/models", "public_models": True,
        "env_prefixes": ["POLLINATIONS"],
        "fast_models": ["openai-fast"], "smart_models": ["openai-fast"],
    },
    "groq": {
        "name": "Groq (Free & Ultra-Fast)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://api.groq.com/openai/v1/chat/completions",
        "models_url": "https://api.groq.com/openai/v1/models",
        "env_prefixes": ["GROQ"],
        "fast_models": ["llama-3.1-8b-instant", "llama-3.3-70b-versatile"],
        "smart_models": ["llama-3.3-70b-versatile", "qwen-qwq-32b"],
    },
    "cerebras": {
        "name": "Cerebras (Free 1M/day)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://api.cerebras.ai/v1/chat/completions",
        "models_url": "https://api.cerebras.ai/v1/models",
        "env_prefixes": ["CEREBRAS"],
        "fast_models": ["llama3.1-8b", "llama-3.3-70b"], "smart_models": ["llama-3.3-70b", "qwen-3-32b"],
    },
    "sambanova": {
        "name": "SambaNova (Free Tier)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://api.sambanova.ai/v1/chat/completions",
        "models_url": "https://api.sambanova.ai/v1/models",
        "env_prefixes": ["SAMBANOVA"],
        "fast_models": ["Meta-Llama-3.3-70B-Instruct", "Qwen2.5-Coder-32B-Instruct"],
        "smart_models": ["DeepSeek-R1-Distill-Llama-70B", "Meta-Llama-3.3-70B-Instruct"],
    },
    "github": {
        "name": "GitHub Models (Free Tier)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://models.inference.ai.azure.com/chat/completions",
        "env_prefixes": ["GITHUB"], "env_exact": ["GITHUB_TOKEN"],
        "fast_models": ["gpt-4o-mini", "Meta-Llama-3.3-70B-Instruct"], "smart_models": ["gpt-4o", "DeepSeek-R1"],
    },
    "huggingface": {
        "name": "HuggingFace Router (Free)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://router.huggingface.co/v1/chat/completions",
        "models_url": "https://router.huggingface.co/v1/models",
        "env_prefixes": ["HF", "HUGGINGFACE"], "env_exact": ["HF_TOKEN", "HUGGINGFACE_API_KEY"],
        "fast_models": ["Qwen/Qwen2.5-Coder-32B-Instruct", "meta-llama/Llama-3.3-70B-Instruct"],
        "smart_models": ["deepseek-ai/DeepSeek-R1", "Qwen/Qwen2.5-Coder-32B-Instruct"],
    },
    "nvidia": {
        "name": "NVIDIA NIM (Free Credits)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://integrate.api.nvidia.com/v1/chat/completions",
        "models_url": "https://integrate.api.nvidia.com/v1/models",
        "env_prefixes": ["NVIDIA"],
        "fast_models": ["qwen/qwen2.5-coder-32b-instruct", "meta/llama-3.3-70b-instruct"],
        "smart_models": ["deepseek-ai/deepseek-r1", "qwen/qwen2.5-coder-32b-instruct"],
    },
    "chutes": {
        "name": "Chutes AI (Free / Serverless)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://llm.chutes.ai/v1/chat/completions",
        "models_url": "https://llm.chutes.ai/v1/models",
        "env_prefixes": ["CHUTES"],
        "fast_models": ["deepseek-ai/DeepSeek-V3-0324", "Qwen/Qwen2.5-Coder-32B-Instruct"],
        "smart_models": ["deepseek-ai/DeepSeek-R1"],
    },
    "siliconflow": {
        "name": "SiliconFlow (Free + Paid)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://api.siliconflow.cn/v1/chat/completions",
        "models_url": "https://api.siliconflow.cn/v1/models",
        "env_prefixes": ["SILICONFLOW"],
        "fast_models": ["Qwen/Qwen2.5-Coder-32B-Instruct", "deepseek-ai/DeepSeek-V3"],
        "smart_models": ["deepseek-ai/DeepSeek-R1"],
    },
    "deepinfra": {
        "name": "DeepInfra", "kind": "openai", "free": False, "no_key": False,
        "url": "https://api.deepinfra.com/v1/openai/chat/completions",
        "models_url": "https://api.deepinfra.com/v1/openai/models",
        "env_prefixes": ["DEEPINFRA"],
        "fast_models": ["Qwen/Qwen2.5-Coder-32B-Instruct", "meta-llama/Llama-3.3-70B-Instruct"],
        "smart_models": ["deepseek-ai/DeepSeek-R1"],
    },
    "novita": {
        "name": "Novita AI", "kind": "openai", "free": False, "no_key": False,
        "url": "https://api.novita.ai/v3/openai/chat/completions",
        "models_url": "https://api.novita.ai/v3/openai/models",
        "env_prefixes": ["NOVITA"],
        "fast_models": ["deepseek/deepseek-v3-0324", "qwen/qwen-2.5-coder-32b-instruct"],
        "smart_models": ["deepseek/deepseek-r1"],
    },
    "mistral": {
        "name": "Mistral / Codestral", "kind": "openai", "free": True, "no_key": False,
        "url": "https://api.mistral.ai/v1/chat/completions",
        "models_url": "https://api.mistral.ai/v1/models",
        "env_prefixes": ["MISTRAL"],
        "fast_models": ["codestral-latest", "mistral-small-latest"],
        "smart_models": ["mistral-large-latest", "codestral-latest"],
    },
    "fireworks": {
        "name": "Fireworks AI", "kind": "openai", "free": True, "no_key": False,
        "url": "https://api.fireworks.ai/inference/v1/chat/completions",
        "models_url": "https://api.fireworks.ai/inference/v1/models",
        "env_prefixes": ["FIREWORKS"],
        "fast_models": ["accounts/fireworks/models/qwen2p5-coder-32b-instruct"],
        "smart_models": ["accounts/fireworks/models/deepseek-v3"],
    },
    "cohere": {
        "name": "Cohere (Free Trial)", "kind": "openai", "free": True, "no_key": False,
        "url": "https://api.cohere.com/compatibility/v1/chat/completions",
        "env_prefixes": ["COHERE"],
        "fast_models": ["command-a-03-2025", "command-r"], "smart_models": ["command-r-plus"],
    },
    "openai": {
        "name": "OpenAI", "kind": "openai", "free": False, "no_key": False,
        "url": "https://api.openai.com/v1/chat/completions",
        "models_url": "https://api.openai.com/v1/models",
        "env_prefixes": ["OPENAI"],
        "fast_models": ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano"],
        "smart_models": ["gpt-4.1", "gpt-4o", "o3-mini", "o4-mini"],
    },
    "anthropic": {
        "name": "Anthropic Claude", "kind": "anthropic", "free": False, "no_key": False,
        "url": "https://api.anthropic.com/v1/messages",
        "env_prefixes": ["ANTHROPIC", "CLAUDE"],
        "fast_models": ["claude-3-5-haiku-latest", "claude-3-5-haiku-20241022"],
        "smart_models": ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest"],
    },
    "deepseek": {
        "name": "DeepSeek", "kind": "openai", "free": False, "no_key": False,
        "url": "https://api.deepseek.com/v1/chat/completions",
        "models_url": "https://api.deepseek.com/v1/models",
        "env_prefixes": ["DEEPSEEK"],
        "fast_models": ["deepseek-chat"], "smart_models": ["deepseek-reasoner", "deepseek-chat"],
    },
    "xai": {
        "name": "xAI Grok", "kind": "openai", "free": False, "no_key": False,
        "url": "https://api.x.ai/v1/chat/completions",
        "models_url": "https://api.x.ai/v1/models",
        "env_prefixes": ["XAI", "GROK"],
        "fast_models": ["grok-3-mini-fast", "grok-3-mini"], "smart_models": ["grok-3-fast", "grok-3"],
    },
    "together": {
        "name": "Together AI", "kind": "openai", "free": False, "no_key": False,
        "url": "https://api.together.xyz/v1/chat/completions",
        "models_url": "https://api.together.xyz/v1/models",
        "env_prefixes": ["TOGETHER"],
        "fast_models": ["Qwen/Qwen2.5-Coder-32B-Instruct"], "smart_models": ["deepseek-ai/DeepSeek-R1"],
    },
    "perplexity": {
        "name": "Perplexity Sonar", "kind": "openai", "free": False, "no_key": False,
        "url": "https://api.perplexity.ai/chat/completions",
        "env_prefixes": ["PERPLEXITY", "PPLX"],
        "fast_models": ["sonar", "sonar-pro"], "smart_models": ["sonar-reasoning-pro", "sonar-pro"],
    },
    "litellm": {
        "name": "LiteLLM / OneAPI Proxy", "kind": "local_openai", "free": True, "no_key": True,
        "url": "http://127.0.0.1:4000", "models_path": "/v1/models", "chat_path": "/v1/chat/completions",
        "env_prefixes": ["LITELLM"], "host_env": ["LITELLM_HOST"],
        "fast_models": [], "smart_models": [],
    },
    "ollama": {
        "name": "Ollama (Local Free)", "kind": "ollama", "free": True, "no_key": True,
        "url": "http://127.0.0.1:11434", "models_path": "/api/tags", "chat_path": "/v1/chat/completions",
        "env_prefixes": ["OLLAMA"], "host_env": ["OLLAMA_HOST"],
        "fast_models": [], "smart_models": [],
    },
    "lmstudio": {
        "name": "LM Studio (Local Free)", "kind": "local_openai", "free": True, "no_key": True,
        "url": "http://127.0.0.1:1234", "models_path": "/v1/models", "chat_path": "/v1/chat/completions",
        "env_prefixes": ["LMSTUDIO"], "host_env": ["LMSTUDIO_HOST"],
        "fast_models": [], "smart_models": [],
    },
    "custom": {
        "name": "Custom OpenAI-Compatible", "kind": "custom", "free": False, "no_key": False,
        "url": "", "env_prefixes": ["CUSTOM"], "fast_models": [], "smart_models": [],
    },
}

AUTO_ORDER = list(PROVIDER_SPECS.keys())

PSTATE = {
    "keys": {},
    "live_models": {},     # provider -> list of live discovered model ids
    "no_tools_models": {}, # provider -> list of model ids without tool-calling support
    "local_up": {},        # provider -> bool
    "cooldown": {},
    "rr": {},
    "last_usage": {},
    "last_error": "",
}


def last_error():
    with _LOCK:
        return str(PSTATE.get("last_error") or "")


def _set_last_error(msg):
    with _LOCK:
        PSTATE["last_error"] = str(msg or "")


def _unq(v):
    return str(v or "").strip().strip('"').strip("'").strip()


def _no_dotenv():
    return (os.environ.get("FONDPEACE_NO_DOTENV") or os.environ.get("HELLOGEMINI_NO_DOTENV")) == "1"


def _mask(k):
    if _no_dotenv():
        return "SecretStorage"
    if not k or len(k) < 8:
        return "***"
    return f"{k[:4]}…{k[-4:]}"


def _read_env_dict():
    if _no_dotenv():
        return dict(os.environ)
    vals = {}
    for folder in (SELF_DIR, os.getcwd()):
        p = os.path.join(folder, ".env")
        if not os.path.isfile(p):
            continue
        with open(p, "r", encoding="utf-8-sig", errors="replace") as f:
            for line in f:
                ln = line.strip()
                if not ln or ln.startswith("#") or "=" not in ln:
                    continue
                k, v = ln.split("=", 1)
                k = k.replace("export ", "").strip()
                vals[k] = _unq(v)
                os.environ.setdefault(k, vals[k])
    for k, v in os.environ.items():
        if k not in vals:
            vals[k] = v
    return vals


def _filter_chat_models(ids, embed_ids=None):
    embed_set = set(embed_ids or ())
    chat_ids = [
        mid for mid in (ids or [])
        if mid not in embed_set
        and not any(tok in str(mid).lower() for tok in ("embed", "bge-", "e5-", "nomic-embed", "mxbai-embed", "mmproj"))
    ]
    return chat_ids or list(ids or [])


def _load_models_cache():
    if os.path.isfile(MODELS_CACHE_PATH):
        try:
            with open(MODELS_CACHE_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    cached_models = {
                        k: _filter_chat_models(v)
                        for k, v in (data.get("models") or {}).items()
                        if isinstance(v, list)
                    }
                    with _LOCK:
                        PSTATE["live_models"].update(cached_models)
                        PSTATE["no_tools_models"].update(data.get("no_tools") or {})
        except Exception:
            pass


def _save_models_cache():
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        with _LOCK:
            payload = {
                "ts": time.time(),
                "models": dict(PSTATE["live_models"]),
                "no_tools": dict(PSTATE["no_tools_models"]),
            }
        with open(MODELS_CACHE_PATH, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
    except Exception:
        pass


_load_models_cache()


def _local_host(pid, env):
    spec = PROVIDER_SPECS[pid]
    for hk in (spec.get("host_env") or []):
        if env.get(hk):
            raw = _unq(env[hk]).rstrip("/")
            raw = re.sub(r"^(https?://)localhost(?=(:|/|$))", r"\g<1>127.0.0.1", raw, flags=re.I)
            if spec["kind"] == "local_openai":
                raw = re.sub(r"/v1(?:/chat/completions)?$", "", raw)
            else:
                raw = re.sub(r"/api(?:/tags)?$", "", raw)
            return raw
    return spec["url"].rstrip("/")


def _openrouter_urls(env):
    raw = _unq((env or {}).get("OPENROUTER_API_BASE") or "https://openrouter.ai/api/v1").rstrip("/")
    if not raw:
        raw = "https://openrouter.ai/api/v1"
    if raw.endswith("/chat/completions"):
        return raw, raw[:-len("/chat/completions")] + "/models"
    return raw + "/chat/completions", raw + "/models"


def _custom_urls(base):
    b = _unq(base).rstrip("/")
    if not b:
        return "", ""
    b = re.sub(r"^(https?://)localhost(?=(:|/|$))", r"\g<1>127.0.0.1", b, flags=re.I)
    if b.endswith("/chat/completions"):
        return b, b[:-len("/chat/completions")] + "/models"
    return b + "/chat/completions", b + "/models"


def _port_open(url, timeout=0.15):
    try:
        u = urllib.parse.urlparse(url)
        host = u.hostname or "127.0.0.1"
        port = u.port or (443 if u.scheme == "https" else 80)
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def _fetch_models_catalog(url, key="", timeout=3.5):
    headers = {"User-Agent": "FondPeace-Studio/1.0"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = json.load(r)
    items = []
    if isinstance(data, dict):
        if "data" in data and isinstance(data["data"], list):
            items = data["data"]
        elif "models" in data and isinstance(data["models"], list):
            items = data["models"]
    elif isinstance(data, list):
        items = data
    ids, no_tools, embed_ids = [], [], set()
    for m in items:
        if isinstance(m, dict):
            mid = m.get("id") or m.get("name")
            if not mid:
                continue
            ids.append(mid)
            if "embed" in str(m.get("type") or "").lower():
                embed_ids.add(mid)
            sp = m.get("supported_parameters")
            if isinstance(sp, list) and "tools" not in sp:
                no_tools.append(mid)
        elif m:
            ids.append(str(m))
    return _filter_chat_models(ids, embed_ids), no_tools


def _fetch_models_url(url, key="", timeout=2.5):
    return _fetch_models_catalog(url, key=key, timeout=timeout)[0]


def sync_provider_models(pid=None, timeout=4.0):
    """Fetch live model catalogs from providers (/models or /api/tags) and cache them."""
    env = _read_env_dict()
    targets = [pid] if pid else AUTO_ORDER
    synced = {}
    for p in targets:
        spec = PROVIDER_SPECS.get(p)
        if not spec or p == "gemini":
            continue
        keys = PSTATE["keys"].get(p, [])
        key = keys[0] if keys else ""
        try:
            if spec["kind"] in ("local_openai", "ollama"):
                host = _local_host(p, env)
                if not _port_open(host, timeout=0.15):
                    raise OSError("local port closed")
                murl = host + spec["models_path"]
                ids, no_tools = _fetch_models_catalog(murl, key=key, timeout=2.5)
                with _LOCK:
                    PSTATE["local_up"][p] = True
                    PSTATE["live_models"][p] = ids
                    PSTATE["no_tools_models"][p] = no_tools
                synced[p] = len(ids)
            elif p == "custom":
                _, models_url = _custom_urls(env.get("CUSTOM_API_BASE"))
                if models_url:
                    ids, no_tools = _fetch_models_catalog(models_url, key=key, timeout=timeout)
                    with _LOCK:
                        PSTATE["live_models"][p] = ids
                        PSTATE["no_tools_models"][p] = no_tools
                    synced[p] = len(ids)
            elif p == "openrouter":
                _, models_url = _openrouter_urls(env)
                ids, no_tools = _fetch_models_catalog(models_url, key=key, timeout=max(timeout, 4.0))
                no_tools_set = set(no_tools)
                free_tools = [i for i in ids if ":free" in i and i not in no_tools_set]
                free_plain = [i for i in ids if ":free" in i and i in no_tools_set]
                paid_ids = [i for i in ids if ":free" not in i]
                ids = free_tools + free_plain + paid_ids
                if ids:
                    with _LOCK:
                        PSTATE["live_models"][p] = ids
                        PSTATE["no_tools_models"][p] = no_tools
                    synced[p] = len(ids)
            elif spec.get("models_url") and (key or spec.get("public_models")):
                ids, no_tools = _fetch_models_catalog(spec["models_url"], key=key, timeout=timeout)
                if ids:
                    with _LOCK:
                        PSTATE["live_models"][p] = ids
                        PSTATE["no_tools_models"][p] = no_tools
                    synced[p] = len(ids)
        except Exception:
            if spec["kind"] in ("local_openai", "ollama"):
                with _LOCK:
                    PSTATE["local_up"][p] = False
    if synced:
        _save_models_cache()
    return synced


def refresh_providers(check_local=True):
    env = _read_env_dict()
    keys_map = {pid: [] for pid in PROVIDER_SPECS}

    for pid, spec in PROVIDER_SPECS.items():
        if pid == "gemini":
            keys_map["gemini"] = [k["key"] for k in g.usable_keys()] or list(g.ENV_KEYS)
            continue
        if pid == "pollinations":
            continue
        prefixes = spec["env_prefixes"]
        exact = set(spec.get("env_exact") or [])
        rx = re.compile(r"^(" + "|".join(prefixes) + r")_API_KEYS?(_?\d+)?$", re.I)
        for ek, ev in env.items():
            if rx.match(ek) or ek in exact:
                for part in re.split(r"[,;\s]+", _unq(ev)):
                    part = _unq(part)
                    if part and part not in keys_map[pid]:
                        keys_map[pid].append(part)

    with _LOCK:
        PSTATE["keys"] = keys_map

    if check_local:
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            list(ex.map(lambda lp: sync_provider_models(lp, timeout=1.0), ("9router", "litellm", "ollama", "lmstudio")))
        threading.Thread(
            target=lambda: [sync_provider_models(pub, timeout=3.0) for pub in ("openrouter", "pollinations") if not PSTATE["live_models"].get(pub)],
            daemon=True,
        ).start()
    return keys_map


def save_env_key(var_name, value):
    if (os.environ.get("FONDPEACE_NO_DOTENV_WRITE") or os.environ.get("HELLOGEMINI_NO_DOTENV_WRITE")) == "1":
        return False, "Use Studio SecretStorage (in-memory only; .env write disabled)"
    var_name = re.sub(r"[^A-Za-z0-9_]", "", str(var_name or "").strip().upper())
    val = _unq(value)
    if not var_name or not val:
        return False, "Variable name aur value dono chahiye"

    lines = []
    if os.path.isfile(ENV_PATH):
        with open(ENV_PATH, "r", encoding="utf-8-sig", errors="replace") as f:
            lines = f.read().splitlines()

    updated = False
    new_lines = []
    for ln in lines:
        s = ln.strip()
        if s and not s.startswith("#") and "=" in s and s.split("=", 1)[0].strip() == var_name:
            new_lines.append(f"{var_name}={val}")
            updated = True
        else:
            new_lines.append(ln)
    if not updated:
        new_lines.append(f"{var_name}={val}")

    with open(ENV_PATH, "w", encoding="utf-8") as f:
        f.write("\n".join(new_lines) + "\n")

    os.environ[var_name] = val
    if var_name.startswith(("GEMINI", "GOOGLE")):
        g._add_keys(val)
        with g._LOCK:
            g.STATE["ready"] = False
        g.setup()
    refresh_providers(check_local=True)
    for pid, spec in PROVIDER_SPECS.items():
        if any(var_name.startswith(px) for px in spec["env_prefixes"]):
            sync_provider_models(pid, timeout=3.0)
    return True, f"{var_name} saved ({_mask(val)})"


def provider_models(pid, tier="fast"):
    env = _read_env_dict()
    if pid == "gemini":
        if tier == "smart":
            return list(dict.fromkeys(g.SMART_MODELS + g.STATE.get("models", [])))
        return list(g.STATE.get("models") or g.PREFERRED_MODELS)
    live = list(PSTATE["live_models"].get(pid) or [])
    if pid == "custom":
        cm = _unq(env.get("CUSTOM_MODEL"))
        custom = [m.strip() for m in cm.split(",") if m.strip()] if cm else []
        return list(dict.fromkeys(custom + live)) or ["gpt-4o-mini"]
    spec = PROVIDER_SPECS.get(pid, {})
    env_m = _unq(env.get(f"{pid.upper()}_MODEL"))
    custom = [m.strip() for m in env_m.split(",") if m.strip()] if env_m else []
    if pid in ("openrouter", "ollama", "lmstudio") and live:
        return list(dict.fromkeys(custom + _filter_chat_models(live)))
    base = spec.get("smart_models" if tier == "smart" else "fast_models", [])
    return list(dict.fromkeys(custom + _filter_chat_models(live) + list(base)))


def list_providers_status():
    if not PSTATE["keys"]:
        refresh_providers(check_local=True)
    env = _read_env_dict()
    out = []
    for pid in AUTO_ORDER:
        spec = PROVIDER_SPECS[pid]
        if pid == "gemini":
            active = len(g.usable_keys())
            ready = active > 0
        elif pid == "pollinations":
            active, ready = 1, True
        elif spec["kind"] in ("local_openai", "ollama"):
            up = bool(PSTATE["local_up"].get(pid))
            mods = PSTATE["live_models"].get(pid) or []
            ready = up and len(mods) > 0
            active = 1 if up else 0
        elif pid == "custom":
            base = _unq(env.get("CUSTOM_API_BASE"))
            ready, active = bool(base), (1 if base else 0)
        else:
            ks = PSTATE["keys"].get(pid, [])
            active, ready = len(ks), len(ks) > 0

        env_var = (spec.get("env_exact") or [f"{spec['env_prefixes'][0]}_API_KEY"])[0]
        if pid == "custom":
            env_var = "CUSTOM_API_BASE"
        elif spec.get("host_env"):
            env_var = spec["host_env"][0]

        fast_m = provider_models(pid, "fast")
        smart_m = provider_models(pid, "smart")
        lim = 250 if pid == "openrouter" else 120
        no_tools = sorted(PSTATE["no_tools_models"].get(pid) or [])
        out.append({
            "id": pid, "name": spec["name"], "free": bool(spec.get("free")), "no_key": bool(spec.get("no_key")),
            "ready": ready, "active_keys": active, "model_count": len(fast_m),
            "fast_models": fast_m[:lim], "smart_models": smart_m[:lim],
            "no_tools_models": no_tools, "env_var": env_var,
        })
    return out


def _http_json(url, headers, body, timeout=30):
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": {"message": raw[:400]}}
    except Exception as e:
        return 0, {"error": {"message": str(e)}}


def _to_openai_tools(gemini_decls):
    if not gemini_decls:
        return None
    return [{
        "type": "function",
        "function": {
            "name": d["name"],
            "description": d.get("description", ""),
            "parameters": d.get("parameters", {"type": "object", "properties": {}}),
        },
    } for d in gemini_decls]


def _call_openai_compat(pid, url, key, model, prompt, system, *, temperature=0.2, max_out=8192, response_mime="application/json", tools=None, on_chunk=None, images=None):
    headers = {"Content-Type": "application/json", "User-Agent": "FondPeace-Studio/1.0"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    if pid == "openrouter":
        headers["HTTP-Referer"] = "http://127.0.0.1:8765"
        headers["X-Title"] = "FondPeace Studio"

    messages = [{"role": "system", "content": system}]
    if isinstance(prompt, list):
        for item in prompt:
            role = "assistant" if item.get("role") == "model" else "user"
            txt = "".join(p.get("text", "") for p in (item.get("parts") or []))
            messages.append({"role": role, "content": txt})
    else:
        if images:
            content_parts = [{"type": "text", "text": str(prompt)}]
            for img in images:
                if isinstance(img, dict) and img.get("data_b64"):
                    mime = img.get("mime", "image/png")
                    content_parts.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{img['data_b64']}"}})
            messages.append({"role": "user", "content": content_parts})
        else:
            messages.append({"role": "user", "content": str(prompt)})

    spec_p = PROVIDER_SPECS.get(pid, {})
    is_local_p = spec_p.get("kind") in ("local_openai", "ollama", "custom")
    req_timeout = max(g.TIMEOUT, 180) if is_local_p else g.TIMEOUT

    body = {"model": model, "messages": messages, "temperature": temperature, "max_tokens": min(int(max_out or 8192), 16384)}
    if tools and pid in ("openai", "groq", "openrouter", "deepseek", "mistral", "xai", "github", "9router", "litellm", "ollama", "lmstudio"):
        body["tools"] = _to_openai_tools(tools)
        body["tool_choice"] = "auto"
    elif response_mime == "application/json" and pid in ("openai", "groq", "deepseek", "mistral", "openrouter", "xai", "cerebras", "9router", "ollama", "lmstudio", "custom"):
        body["response_format"] = {"type": "json_object"}

    prompt_chars = sum(len(str(m.get("content") or "")) for m in messages)
    t0 = time.time()
    if on_chunk and not tools:
        body["stream"] = True
        if pid != "pollinations":
            body["stream_options"] = {"include_usage": True}
        try:
            req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=req_timeout) as r:
                chunks, usage_obj = [], {}
                for raw in r:
                    ln = raw.decode("utf-8", "ignore").strip()
                    if not ln.startswith("data: "):
                        continue
                    pl = ln[6:].strip()
                    if pl == "[DONE]":
                        break
                    try:
                        ev = json.loads(pl)
                    except Exception:
                        continue
                    if ev.get("usage"):
                        usage_obj = ev["usage"]
                    delta = ((ev.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""
                    if delta:
                        chunks.append(delta)
                        try:
                            on_chunk(delta)
                        except Exception:
                            pass
                secs = time.time() - t0
                txt = "".join(chunks).strip()
                if txt:
                    p_tok = int(usage_obj.get("prompt_tokens") or 0) or max(1, prompt_chars // 4)
                    o_tok = int(usage_obj.get("completion_tokens") or 0) or max(1, len(txt) // 4)
                    usage = {
                        "provider": pid, "model": model, "key": _mask(key) if key else "free/local",
                        "secs": round(secs, 2),
                        "prompt": p_tok,
                        "output": o_tok,
                        "thoughts": 0, "cached": 0,
                    }
                    return txt, 200, "", usage
        except Exception:
            body.pop("stream", None)
            body.pop("stream_options", None)

    code, data = _http_json(url, headers, body, timeout=req_timeout)
    secs = time.time() - t0
    if code == 400 and ("response_format" in body or "tools" in body):
        body.pop("response_format", None)
        body.pop("tools", None)
        body.pop("tool_choice", None)
        t0 = time.time()
        code, data = _http_json(url, headers, body, timeout=req_timeout)
        secs = time.time() - t0

    if code != 200:
        msg = (data.get("error") or {}).get("message") or str(data)[:200]
        return None, code, msg, secs

    choices = data.get("choices") or []
    msg_obj = (choices[0].get("message") or {}) if choices else {}
    tcalls = msg_obj.get("tool_calls") or []
    if tcalls:
        actions = []
        for tc in tcalls:
            fn = tc.get("function") or {}
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except Exception:
                args = {}
            if isinstance(args, dict):
                actions.append({"action": fn.get("name"), **args})
        text = json.dumps({"actions": actions}) if len(actions) > 1 else (json.dumps(actions[0]) if actions else "")
    else:
        text = (msg_obj.get("content") or "").strip()

    u = data.get("usage") or {}
    p_tok = int(u.get("prompt_tokens") or 0) or (max(1, prompt_chars // 4) if text else 0)
    o_tok = int(u.get("completion_tokens") or 0) or (max(1, len(text) // 4) if text else 0)
    usage = {
        "provider": pid, "model": model, "key": _mask(key) if key else "free/local",
        "secs": round(secs, 2),
        "prompt": p_tok,
        "output": o_tok,
        "thoughts": 0, "cached": 0,
    }
    return text, 200, "", usage


def _call_anthropic(key, model, prompt, system, *, temperature=0.2, max_out=8192, images=None, on_chunk=None):
    headers = {"Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01"}
    if isinstance(prompt, list):
        msgs = [
            {"role": "assistant" if it.get("role") == "model" else "user",
             "content": "".join(p.get("text", "") for p in (it.get("parts") or []))}
            for it in prompt
        ]
    elif images:
        parts = [{"type": "text", "text": str(prompt)}]
        for img in images:
            if isinstance(img, dict) and img.get("data_b64"):
                parts.append({"type": "image", "source": {"type": "base64", "media_type": img.get("mime", "image/png"), "data": img["data_b64"]}})
        msgs = [{"role": "user", "content": parts}]
    else:
        msgs = [{"role": "user", "content": str(prompt)}]
    body = {"model": model, "system": system, "messages": msgs, "temperature": temperature, "max_tokens": min(int(max_out or 8192), 8192)}
    t0 = time.time()
    if on_chunk:
        stream_body = {**body, "stream": True}
        try:
            req = urllib.request.Request(PROVIDER_SPECS["anthropic"]["url"], data=json.dumps(stream_body).encode("utf-8"), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=g.TIMEOUT) as r:
                chunks, in_tok, out_tok = [], 0, 0
                for raw in r:
                    ln = raw.decode("utf-8", "ignore").strip()
                    if not ln.startswith("data: "):
                        continue
                    pl = ln[6:].strip()
                    if not pl or pl == "[DONE]":
                        continue
                    try:
                        ev = json.loads(pl)
                    except Exception:
                        continue
                    etype = ev.get("type")
                    if etype == "message_start":
                        u = (ev.get("message") or {}).get("usage") or {}
                        in_tok = int(u.get("input_tokens") or in_tok)
                    elif etype == "message_delta":
                        u = ev.get("usage") or {}
                        out_tok = int(u.get("output_tokens") or out_tok)
                    elif etype == "content_block_delta":
                        delta = (ev.get("delta") or {}).get("text") or ""
                        if delta:
                            chunks.append(delta)
                            try:
                                on_chunk(delta)
                            except Exception:
                                pass
                secs = time.time() - t0
                txt = "".join(chunks).strip()
                if txt:
                    usage = {
                        "provider": "anthropic", "model": model, "key": _mask(key), "secs": round(secs, 2),
                        "prompt": in_tok, "output": out_tok, "thoughts": 0, "cached": 0,
                    }
                    return txt, 200, "", usage
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", "ignore")
            try:
                data = json.loads(raw)
            except Exception:
                data = {"error": {"message": raw[:400]}}
            msg = (data.get("error") or {}).get("message") or str(data)[:200]
            return None, e.code, msg, round(time.time() - t0, 2)
        except Exception:
            pass
    code, data = _http_json(PROVIDER_SPECS["anthropic"]["url"], headers, body, timeout=g.TIMEOUT)
    secs = time.time() - t0
    if code != 200:
        msg = (data.get("error") or {}).get("message") or str(data)[:200]
        return None, code, msg, secs
    blocks = data.get("content") or []
    text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()
    u = data.get("usage") or {}
    usage = {
        "provider": "anthropic", "model": model, "key": _mask(key), "secs": round(secs, 2),
        "prompt": int(u.get("input_tokens") or 0), "output": int(u.get("output_tokens") or 0),
        "thoughts": 0, "cached": 0,
    }
    return text, 200, "", usage


def _record_external_usage(usage):
    with g._LOCK:
        g.STATE["usage"]["calls"] += 1
        g.STATE["usage"]["prompt"] += usage.get("prompt", 0)
        g.STATE["usage"]["output"] += usage.get("output", 0)
        g.STATE["usage"]["last"] = usage
    with _LOCK:
        PSTATE["last_usage"] = usage


def test_provider(pid, model=None):
    """Send a real live ping to a provider and return latency + response."""
    t0 = time.time()
    txt = call_llm(
        'Reply ONLY with {"ok":true}',
        'Reply ONLY with JSON {"ok":true}.',
        provider=pid, tier="fast", prefer_model=model, max_out=64,
    )
    u = g.last_usage() or {}
    if txt:
        return {"ok": True, "provider": pid, "model": u.get("model", model or "auto"),
                "secs": round(time.time() - t0, 2), "reply": txt[:120]}
    return {"ok": False, "provider": pid, "secs": round(time.time() - t0, 2),
            "error": last_error() or "No working key or endpoint reachable"}


def call_llm(prompt, system, *, provider="auto", tier="fast", prefer_model=None,
             response_mime="application/json", temperature=0.2, max_out=None, tools=None, on_chunk=None, images=None):
    _set_last_error("")
    if not PSTATE["keys"]:
        refresh_providers(check_local=True)

    prov = str(provider or "auto").strip().lower()
    env = _read_env_dict()
    candidates = [prov] if prov != "auto" else []
    if prov == "auto":
        for pid in AUTO_ORDER:
            spec = PROVIDER_SPECS[pid]
            if pid == "gemini" and g.usable_keys():
                candidates.append("gemini")
            elif spec["kind"] in ("local_openai", "ollama") and PSTATE["local_up"].get(pid) and PSTATE["live_models"].get(pid):
                candidates.append(pid)
            elif pid == "custom" and env.get("CUSTOM_API_BASE"):
                candidates.append("custom")
            elif pid == "pollinations":
                candidates.append("pollinations")
            elif PSTATE["keys"].get(pid):
                candidates.append(pid)

    if not candidates:
        _set_last_error("No LLM provider configured or running. Set an API key in SecretStorage or start LM Studio / Ollama.")
        print("❌ Koi bhi LLM provider configured nahi hai.")
        return None

    errors_seen = []
    for pid in candidates:
        if pid == "gemini":
            if not g.ENV_KEYS:
                errors_seen.append("gemini: No GEMINI_API_KEY configured in SecretStorage")
                continue
            txt = g.call_gemini(
                prompt, system, tier=tier, prefer_model=prefer_model,
                response_mime=response_mime, temperature=temperature, max_out=max_out, tools=tools, on_chunk=on_chunk, images=images
            )
            if txt:
                with g._LOCK:
                    if g.STATE["usage"]["last"]:
                        g.STATE["usage"]["last"]["provider"] = "gemini"
                return txt
            errors_seen.append("gemini: All models/keys failed or quota limited")
            continue

        spec = PROVIDER_SPECS.get(pid)
        if not spec:
            errors_seen.append(f"Unknown provider '{pid}'")
            continue
        if spec["kind"] in ("local_openai", "ollama") and (not PSTATE["local_up"].get(pid) or not PSTATE["live_models"].get(pid)):
            sync_provider_models(pid, timeout=1.5)
        models = provider_models(pid, tier=tier)
        if prefer_model and prefer_model not in ("auto", "fast", "smart"):
            models = [prefer_model] + [m for m in models if m != prefer_model]
        if not models:
            if spec["kind"] in ("local_openai", "ollama"):
                host = _local_host(pid, env)
                errors_seen.append(f"{pid}: No models discovered at {host} (is {spec['name']} running with a loaded model?)")
            else:
                errors_seen.append(f"{pid}: No model configured")
            continue

        keys = PSTATE["keys"].get(pid, [])
        if (spec["kind"] in ("local_openai", "ollama", "custom") or pid == "pollinations") and not keys:
            keys = [""]
        if not keys:
            ev_name = (spec.get("env_exact") or [f"{spec['env_prefixes'][0]}_API_KEY"])[0]
            errors_seen.append(f"{pid}: No {ev_name} saved in SecretStorage")
            continue

        if spec["kind"] in ("local_openai", "ollama"):
            url = _local_host(pid, env) + spec["chat_path"]
        elif pid == "openrouter":
            url, _ = _openrouter_urls(env)
        elif pid == "custom":
            url, _ = _custom_urls(env.get("CUSTOM_API_BASE"))
            if not url:
                errors_seen.append("custom: Base URL (CUSTOM_API_BASE) is not configured")
                continue
        else:
            url = spec.get("url")

        rr = PSTATE["rr"].get(pid, 0)
        rot_keys = keys[rr % len(keys):] + keys[:rr % len(keys)]
        now = time.time()

        for m in models[:6]:
            for k in rot_keys:
                if PSTATE["cooldown"].get((pid, k, m), 0) > now:
                    continue
                print(f"   🚀 [{pid}] {m} ko bheja ({_mask(k) if k else 'free/local'})")
                if pid == "anthropic":
                    txt, code, err, info = _call_anthropic(k, m, prompt, system, temperature=temperature, max_out=max_out, images=images, on_chunk=on_chunk)
                else:
                    txt, code, err, info = _call_openai_compat(
                        pid, url, k, m, prompt, system,
                        temperature=temperature, max_out=max_out, response_mime=response_mime, tools=tools, on_chunk=on_chunk, images=images
                    )
                if txt:
                    print(f"   ✔ [{pid}] {m} ne {info['secs']}s me jawab diya")
                    _record_external_usage(info)
                    with _LOCK:
                        PSTATE["rr"][pid] = rr + 1
                    return txt
                cd = 90 if code == 429 else 45
                with _LOCK:
                    PSTATE["cooldown"][(pid, k, m)] = time.time() + cd
                err_txt = str(err)
                if spec["kind"] in ("local_openai", "ollama") and ("10061" in err_txt or "refused" in err_txt.lower() or "timed out" in err_txt.lower()):
                    host_disp = _local_host(pid, env)
                    err_txt = f"{spec['name']} server not reachable at {host_disp} (start server with a loaded model)."
                errors_seen.append(f"{pid}/{m}: {code or 'network'} {err_txt[:160]}")
                print(f"   ✗ [{pid}] {m}: {code} {err_txt[:90]}")
    _set_last_error(errors_seen[-1] if errors_seen else "No reachable provider succeeded")
    return None
