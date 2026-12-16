#!/usr/bin/env python3
"""resource_guard.py - RAM / worker budget guards for 5.9 GB Windows hosts."""
import ctypes
import os


def get_memory_status():
    """Return physical total/available RAM in GB and safe worker concurrency bounds."""
    total_gb = 0.0
    avail_gb = 0.0
    if os.name == "nt":
        class _MEMSTAT(ctypes.Structure):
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
        st = _MEMSTAT()
        st.dwLength = ctypes.sizeof(st)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            total_gb = round(st.ullTotalPhys / (1024 ** 3), 2)
            avail_gb = round(st.ullAvailPhys / (1024 ** 3), 2)
    else:
        try:
            kv = {}
            with open("/proc/meminfo", encoding="utf-8", errors="ignore") as f:
                for ln in f:
                    if ":" in ln:
                        k, v = ln.split(":", 1)
                        kv[k.strip()] = int(v.strip().split()[0])
            total_gb = round(kv.get("MemTotal", 0) / (1024 ** 2), 2)
            avail_gb = round((kv.get("MemAvailable") or kv.get("MemFree", 0)) / (1024 ** 2), 2)
        except Exception:
            pass

    tight = (total_gb > 0 and total_gb <= 6.5 and avail_gb < 1.35) or (avail_gb > 0 and avail_gb < 1.0)
    warn = ""
    if tight:
        warn = (
            f"Low free RAM ({avail_gb:.2f} GB free of {total_gb:.2f} GB): "
            "throttling background worktrees & embedding batches to 1 worker."
        )
    return {
        "total_ram_gb": total_gb,
        "avail_ram_gb": avail_gb,
        "low_ram": tight,
        "max_parallel_workers": 1 if tight else 2,
        "embed_batch_cap": 120 if tight else 300,
        "warning": warn,
    }
