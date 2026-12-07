"""SlipVault - Slippi replay manager. Local backend (Python standard library only).

Serves the web UI, reads replay folders, launches Slippi Dolphin, renders MP4s
(Dolphin frame dump + ffmpeg), and proxies start.gg API calls.
"""
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zipfile
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_NAME = "SlipVault"
APP_VERSION = "1.4.1"
FROZEN = getattr(sys, "frozen", False)  # running as a PyInstaller-built SlipVault.exe
HERE = getattr(sys, "_MEIPASS", None) or os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
APPDATA = os.environ.get("APPDATA") or os.path.expanduser("~")
DATA = os.path.join(APPDATA, APP_NAME)
os.makedirs(DATA, exist_ok=True)
CONFIG_FILE = os.path.join(DATA, "config.json")
INDEX_FILE = os.path.join(DATA, "index.json")
USERDATA_FILE = os.path.join(DATA, "userdata.json")
TOOLS = os.path.join(DATA, "tools")
TOKEN = secrets.token_hex(16)
NO_WINDOW = 0x08000000 if os.name == "nt" else 0

_lock = threading.RLock()
last_ping = time.time()


# ---------------------------------------------------------------- config
def documents_dir():
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            buf = ctypes.create_unicode_buffer(wintypes.MAX_PATH)
            ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf)  # CSIDL_PERSONAL
            if buf.value:
                return buf.value
        except Exception:
            pass
    return os.path.join(os.path.expanduser("~"), "Documents")


def launcher_settings():
    p = os.path.join(APPDATA, "Slippi Launcher", "Settings")
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f).get("settings", {})
    except Exception:
        return {}


def detect_defaults():
    ls = launcher_settings()
    replay_dir = ls.get("rootSlpPath") or os.path.join(documents_dir(), "Slippi")
    dirs = [replay_dir]
    extra = ls.get("extraSlpPaths") or []
    playback = os.path.join(APPDATA, "Slippi Launcher", "playback", "Slippi Dolphin.exe")
    videos = os.path.join(os.path.expanduser("~"), "Videos", APP_NAME)
    return {
        "replayDirs": [d for d in dirs + extra if d],
        "dolphinPath": playback if os.path.exists(playback) else "",
        "isoPath": ls.get("isoPath") or "",
        "outputDir": videos,
    }


DEFAULT_CONFIG = {
    "replayDirs": [],
    "dolphinPath": "",
    "isoPath": "",
    "outputDir": "",
    "ffmpegPath": "",
    "myCodes": [],
    "myNames": [],
    "startggToken": "",
    "hideShortGames": True,
    "shortGameSeconds": 30,
    "render": {"resolution": 2, "bitrate": 12000, "widescreen": False, "turbo": False, "hideHud": False},
}


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    os.replace(tmp, path)


def get_config():
    cfg = dict(DEFAULT_CONFIG)
    cfg["render"] = dict(DEFAULT_CONFIG["render"])
    saved = load_json(CONFIG_FILE, None)
    if saved is None:
        cfg.update(detect_defaults())
        save_json(CONFIG_FILE, cfg)
    else:
        render = saved.get("render") or {}
        cfg.update(saved)
        cfg["render"] = {**DEFAULT_CONFIG["render"], **render}
    return cfg


def find_ffmpeg(cfg=None):
    cfg = cfg or get_config()
    cands = [cfg.get("ffmpegPath") or "", os.path.join(TOOLS, "ffmpeg.exe"), shutil.which("ffmpeg") or ""]
    for c in cands:
        if c and os.path.exists(c):
            return c
    return ""


def find_ffprobe(ffmpeg):
    if not ffmpeg:
        return ""
    p = os.path.join(os.path.dirname(ffmpeg), "ffprobe.exe" if os.name == "nt" else "ffprobe")
    return p if os.path.exists(p) else (shutil.which("ffprobe") or "")


def allowed_path(path):
    """Only .slp files inside the configured replay folders (or explicitly opened files) may be read."""
    if not path or not path.lower().endswith(".slp"):
        return False
    real = os.path.realpath(path)
    cfg = get_config()
    for d in cfg.get("replayDirs", []) + cfg.get("extraFiles", []):
        try:
            rd = os.path.realpath(d)
            if real == rd or real.startswith(rd.rstrip("\\/") + os.sep):
                return True
        except Exception:
            pass
    return False


# ---------------------------------------------------------------- stock icons
# Stock icons are read at runtime from the user's own Slippi Launcher install (its app.asar bundle),
# so no game artwork ships with SlipVault itself.
STOCK = {"loaded": False, "asar": None, "base": 0, "files": {}, "cache": {}}


def _asar_open(path):
    import struct
    with open(path, "rb") as f:
        _, hsize, _, jlen = struct.unpack("<IIII", f.read(16))
        header = json.loads(f.read(jlen))
    return header, 8 + hsize


def _asar_node(header, inner):
    node = header
    for part in inner.strip("/").split("/"):
        node = node.get("files", {}).get(part)
        if node is None:
            return None
    return node


def load_stock_icons():
    with _lock:
        if STOCK["loaded"]:
            return
        STOCK["loaded"] = True
        local = os.environ.get("LOCALAPPDATA", "")
        cands = [os.path.join(local, "Programs", n, "resources", "app.asar") for n in ("Slippi Launcher", "slippi-launcher")]
        asar = next((c for c in cands if os.path.exists(c)), None)
        if not asar:
            return
        try:
            header, base = _asar_open(asar)
            js = _asar_node(header, "dist/renderer/renderer.js")
            if not js:
                return
            with open(asar, "rb") as f:
                f.seek(base + int(js["offset"]))
                src = f.read(js["size"]).decode("utf-8", "replace")
            ctx = {(int(c), int(k)): mid for c, k, mid in re.findall(r'"\./(\d+)/(\d+)/stock\.png":(\d+)', src)}
            mods = dict(re.findall(r'[,{](\d+)\(\w+,\w+,\w+\)\{"use strict";\w+\.exports=\w+\.p\+"([0-9a-f]+\.png)"\}', src))
            for key, mid in ctx.items():
                name = mods.get(mid)
                node = name and _asar_node(header, "dist/renderer/" + name)
                if node and not node.get("unpacked"):
                    STOCK["files"][key] = (int(node["offset"]), int(node["size"]))
            STOCK["asar"], STOCK["base"] = asar, base
        except Exception:
            STOCK["files"] = {}


def stock_icon(char, costume):
    load_stock_icons()
    key = (char, costume) if (char, costume) in STOCK["files"] else (char, 0)
    if key not in STOCK["files"]:
        return None
    if key not in STOCK["cache"]:
        off, size = STOCK["files"][key]
        with open(STOCK["asar"], "rb") as f:
            f.seek(STOCK["base"] + off)
            STOCK["cache"][key] = f.read(size)
    return STOCK["cache"][key]


# ---------------------------------------------------------------- scanning
def scan_files():
    cfg = get_config()
    out = []
    seen = set()
    for d in cfg.get("replayDirs", []):
        if not os.path.isdir(d):
            continue
        for root, _dirs, files in os.walk(d):
            for fn in files:
                if not fn.lower().endswith(".slp"):
                    continue
                p = os.path.join(root, fn)
                key = os.path.normcase(os.path.realpath(p))
                if key in seen:
                    continue
                seen.add(key)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                out.append({"path": p, "size": st.st_size, "mtime": int(st.st_mtime * 1000)})
    return out


# ---------------------------------------------------------------- tournament replays (Lucky Stats)
# Sets reported from a console USB drive are hosted on Lucky Stats, which start.gg links to from the
# set's VOD link. Lucky Stats only serves the files to signed-in users, so SlipVault opens the set's
# page in the user's browser and picks up whatever they download from there.
LS_TEST_DIR = os.environ.get("SLIPVAULT_TEST_DOWNLOADS", "")  # dev testing: watch this folder, don't open a browser


def downloads_dir():
    if LS_TEST_DIR:
        return LS_TEST_DIR
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            class GUID(ctypes.Structure):
                _fields_ = [("a", wintypes.DWORD), ("b", wintypes.WORD), ("c", wintypes.WORD), ("d", ctypes.c_ubyte * 8)]
            fid = GUID(0x374DE290, 0x123F, 0x4565, (ctypes.c_ubyte * 8)(0x91, 0x64, 0x39, 0xC4, 0x92, 0x5E, 0x46, 0x7B))
            p = ctypes.c_wchar_p()
            if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(fid), 0, None, ctypes.byref(p)) == 0:
                v = p.value
                ctypes.windll.ole32.CoTaskMemFree(p)
                if v:
                    return v
        except Exception:
            pass
    return os.path.join(os.path.expanduser("~"), "Downloads")


def tournament_dir():
    dirs = [d for d in get_config().get("replayDirs", []) if d]
    if not dirs:
        raise RuntimeError("Set a replay folder in Settings first: tournament replays are saved inside it.")
    return os.path.join(dirs[0], "Tournament sets")


LS_LOCK = threading.RLock()
LS_PENDING = {}    # start.gg set id -> a set waiting for its replays (see ls_start)
LS_META = {}       # Lucky Stats set id -> {"t": when fetched, "meta": metadata or None}
LS_SUMMARY = {}    # (path, size, mtime) -> the replays in that download (None if it can't be read)
LS_SEEN = {}       # download path -> size at the last look, to tell when a file has finished writing
LS_USED = set()    # downloads already imported this session
LS_UNMATCHED = {}  # download path -> why it wasn't imported
LS_ACTIVITY = [0.0]  # when a download last appeared or grew
LS_QUIET = 5       # seconds without new files before a set that's missing games is imported anyway
_PARTIAL = (".crdownload", ".part", ".tmp", ".download", ".partial")

# Lucky Stats uses start.gg's Melee character ids; replays use the game's own (external) ids
SGG_CHAR = {1: 5, 2: 0, 3: 1, 4: 22, 5: 20, 6: 2, 7: 25, 8: 14, 9: 15, 10: 4, 11: 6, 12: 7, 13: 8, 14: 9, 15: 10,
            16: 3, 17: 11, 18: 12, 19: 24, 20: 13, 21: 23, 22: 16, 23: 19, 24: 17, 25: 21, 26: 18}
LS_STAGE = {"fountainofdreams": 2, "pokemonstadium": 3, "yoshisstory": 8, "dreamland": 28, "dreamlandn64": 28,
            "battlefield": 31, "finaldestination": 32}


def _norm(s):
    import unicodedata
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", s.lower())


def slp_info(data):
    """Stage and the character on each port, read from a replay's Game Start event."""
    try:
        i = data.find(b"raw[$U#l")
        if i < 0:
            return None
        p = i + 12
        if data[p] != 0x35:
            return None
        n = data[p + 1]
        sizes = {data[k]: int.from_bytes(data[k + 1:k + 3], "big") for k in range(p + 2, p + 1 + n, 3)}
        q = p + 1 + n
        if data[q] != 0x36 or 0x36 not in sizes:
            return None
        gs = data[q + 1:q + 1 + sizes[0x36]]
        ports = {}
        for k in range(4):
            if gs[0x65 + 0x24 * k] in (0, 1):  # human or CPU
                ports[k + 1] = gs[0x64 + 0x24 * k]
        return {"stage": int.from_bytes(gs[0x12:0x14], "big"), "ports": ports}
    except (IndexError, ValueError):
        return None


def ls_metadata(ls_id):
    test = os.environ.get("SLIPVAULT_TEST_META")  # dev testing: read <folder>\<id>.json instead
    if test:
        with open(os.path.join(test, f"{int(ls_id)}.json"), encoding="utf-8") as f:
            return json.load(f)
    req = urllib.request.Request(f"https://luckystats.gg/api/replays/set/{int(ls_id)}/metadata", headers={"User-Agent": "SlipVault/" + APP_VERSION})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


def _ls_meta(ls_id):
    """Cached set metadata. A failed fetch (Lucky Stats rate-limits) is retried at most every 15 s."""
    m = LS_META.get(ls_id)
    if m and (m["meta"] or time.time() - m["t"] < 15):
        return m["meta"]
    try:
        meta = ls_metadata(ls_id)
    except Exception:
        meta = None
    LS_META[ls_id] = {"t": time.time(), "meta": meta}
    return meta


def _ls_games(meta):
    """The set's games as Lucky Stats lists them: number, stage and, for each port, (entrant id, character)."""
    players = (meta or {}).get("players") or []
    out = []
    for g in (meta or {}).get("games") or []:
        if g.get("isPlayable") is False:
            continue
        rp = g.get("replayPorts") or {}
        keys = ["p1", "p2"]
        first = set(players[0].get("replayPorts") or []) if players else set()
        if first and first == set(rp.get("p2") or []) and first != set(rp.get("p1") or []):
            keys.reverse()
        chars = {str(c.get("entrantId")): c.get("characterId") for c in g.get("characters") or []}
        ports = {}
        for key, pl in zip(keys, players[:2]):
            ent = str(pl.get("entrantId"))
            pp = rp.get(key) or pl.get("replayPorts") or []
            for port in pp:
                ports[int(port)] = (ent, SGG_CHAR.get(chars.get(ent)) if len(pp) == 1 else None)
        out.append({"n": g.get("gameNumber"), "stage": LS_STAGE.get(_norm(g.get("stageName"))), "ports": ports})
    return out


def _fits(info, g, strict=False):
    """Could this replay be that game of the set? strict: the stage and every character must be known and match."""
    if not info or not g["ports"] or set(info["ports"]) != set(g["ports"]):
        return False
    if g["stage"] is None:
        if strict:
            return False
    elif info["stage"] != g["stage"]:
        return False
    for port, (_ent, ch) in g["ports"].items():
        if ch is None:
            if strict:
                return False
        elif not (ch == info["ports"][port] or {ch, info["ports"][port]} == {18, 19}):  # Zelda/Sheik count as one
            return False
    return True


def _ls_read(path):
    """The replays in a download, as [(zip member or None, bytes)]."""
    if path.lower().endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            return [(i.filename, z.read(i)) for i in sorted(z.infolist(), key=lambda i: i.filename)
                    if not i.is_dir() and i.filename.lower().endswith(".slp")]
    with open(path, "rb") as f:
        return [(None, f.read())]


def _ls_summary(path, st):
    key = (path, st.st_size, st.st_mtime)
    if key not in LS_SUMMARY:
        try:
            if st.st_size > 500 * 1024 * 1024:
                raise OSError("too big")
            LS_SUMMARY[key] = [{"src": path, "member": m, "info": slp_info(d), "sha": hashlib.sha1(d).hexdigest()} for m, d in _ls_read(path)]
        except (OSError, zipfile.BadZipFile, RuntimeError, ValueError):
            LS_SUMMARY[key] = None
    return LS_SUMMARY[key]


def ls_start(sgg, ls_id, folder, after=None):
    """Wait for a set's replays. Downloads already in the Downloads folder count too; if they hold the whole set,
    nothing is opened. Otherwise the set's Lucky Stats page opens in the browser for the user to click Download."""
    folder = os.path.join(*[safe_name(x) for x in str(folder or sgg).replace("\\", "/").split("/") if x.strip()][:3] or [str(sgg)])
    tournament_dir()  # fail early if there's nowhere to put the files
    ls = str(int(ls_id))
    now = time.time()
    with LS_LOCK:
        meta = _ls_meta(ls)
        p = {"ls": ls, "folder": folder, "since": now - 2, "after": float(after) - 3600 if after else now - 30 * 86400,
             "meta": meta, "games": _ls_games(meta), "files": [], "got": [], "fresh": False, "changed": 0, "result": None}
        LS_PENDING[str(sgg)] = p  # replaces an earlier wait for the same set
        _ls_pass()
        found, complete = len(p["got"]), _ls_complete(p)
    if not complete and not LS_TEST_DIR:
        url = f"https://luckystats.gg/set/{ls}"
        if os.name == "nt":
            os.startfile(url)
        else:
            import webbrowser
            webbrowser.open(url)
    return {"found": found, "opened": not complete, "expected": len(p["games"]) or None}


def _ls_complete(p):
    return bool(p["games"]) and {g["n"] for g in p["got"]} >= {g["n"] for g in p["games"]}


def _ls_pick(st, games, waiting):
    """Which waiting set a download belongs to: every replay in it has to fit one of the set's games.
    Downloads from before the wait started only count when they match the set exactly."""
    best, best_score = None, 0
    for p in waiting:
        if st.st_mtime < p["after"]:
            continue
        fresh = st.st_mtime >= p["since"]
        if p["games"]:
            if not all(any(_fits(g["info"], m, strict=not fresh) for m in p["games"]) for g in games):
                continue
            score = 3 if fresh else 2
        elif fresh:
            score = 1  # no metadata to check against: a new download goes to the set being waited for
        else:
            continue
        score += p["since"] / 1e11  # ties go to the set started last
        if score > best_score:
            best, best_score = p, score
    return best


def _ls_take(p, path, games, fresh):
    p["files"].append(path)
    p["fresh"] = p["fresh"] or fresh
    p["changed"] = time.time()
    for g in games:
        if any(x["sha"] == g["sha"] for x in p["got"]):
            continue  # the same game downloaded twice
        taken = {x["n"] for x in p["got"]}
        m = next((m for m in p["games"] if m["n"] not in taken and _fits(g["info"], m)), None)
        p["got"].append(dict(g, n=m["n"] if m else None, ports={str(k): v[0] for k, v in m["ports"].items()} if m else {}))


def _ls_pass():
    """Look at the Downloads folder once and hand new replays to the sets waiting for them."""
    waiting = [p for p in LS_PENDING.values() if not p["result"]]
    if not waiting:
        return False
    now = time.time()
    for p in waiting:
        if not p["meta"]:
            p["meta"] = _ls_meta(p["ls"])
            p["games"] = _ls_games(p["meta"])
    dl = downloads_dir()
    try:
        names = os.listdir(dl)
    except OSError:
        names = []
    busy = False
    oldest = min(p["after"] for p in waiting)
    first_since = min(p["since"] for p in waiting)
    files = []
    for n in names:
        full = os.path.join(dl, n)
        try:
            st = os.stat(full)
        except OSError:
            continue
        if st.st_mtime < oldest or not os.path.isfile(full):
            continue
        low = n.lower()
        if low.endswith(_PARTIAL):
            busy = busy or now - st.st_mtime < 120  # leftovers from a failed download don't count
            continue
        if not low.endswith((".slp", ".zip")) or full in LS_USED or any(full in p["files"] for p in waiting):
            continue
        if now - st.st_mtime < 10 and LS_SEEN.get(full) != st.st_size:
            LS_SEEN[full] = st.st_size  # still being written: look again next time
            LS_ACTIVITY[0] = now
            busy = True
            continue
        files.append((st.st_mtime, full, st))
    for _t, full, st in sorted(files):
        games = _ls_summary(full, st)
        fresh = st.st_mtime >= first_since
        if not games:
            if fresh:
                LS_UNMATCHED[full] = "couldn't be read" if games is None else "has no Slippi replays in it"
            continue
        p = _ls_pick(st, games, waiting)
        if p:
            LS_UNMATCHED.pop(full, None)
            _ls_take(p, full, games, st.st_mtime >= p["since"])
        elif fresh:
            LS_UNMATCHED[full] = "doesn't match the " + ("set" if len(waiting) == 1 else "sets") + " SlipVault is waiting for"
    for p in waiting:
        quiet = p["fresh"] and not busy and now - max(p["changed"], LS_ACTIVITY[0]) >= LS_QUIET
        if p["got"] and (_ls_complete(p) or quiet):
            _ls_finish(p)
    return busy


def _ls_finish(p):
    """Copy the set's games into the Tournament sets folder (or point at copies already in the library)."""
    try:
        dest = os.path.join(tournament_dir(), p["folder"])
        label = os.path.basename(p["folder"])
        by_size = {}
        for f in scan_files():
            by_size.setdefault(f["size"], []).append(f["path"])
        datas = {}
        out = []
        for g in sorted(p["got"], key=lambda x: (x["n"] is None, x["n"] or 0)):
            if g["src"] not in datas:
                datas[g["src"]] = dict(_ls_read(g["src"]))
            data = datas[g["src"]][g["member"]]
            path = None
            for cand in by_size.get(len(data), []):
                try:
                    with open(cand, "rb") as f:
                        if hashlib.sha1(f.read()).hexdigest() == g["sha"]:
                            path = cand
                            break
                except OSError:
                    pass
            reused = path is not None
            if not reused:
                # unique names: tags are keyed by file name, and console replays are often all called Game_<date>.slp
                stem = f"Game {g['n']} - {label}" if g["n"] else os.path.splitext(os.path.basename(g["member"] or g["src"]))[0]
                os.makedirs(dest, exist_ok=True)
                path = unique_path(os.path.join(dest, safe_name(f"{stem} [LS {p['ls']}]") + ".slp"))
                with open(path, "wb") as f:
                    f.write(data)
            out.append({"path": path, "n": g["n"], "ports": g["ports"], "new": not reused})
        LS_USED.update(p["files"])
        p["result"] = {"status": "done", "games": out, "paths": [g["path"] for g in out], "complete": _ls_complete(p),
                       "expected": len(p["games"]) or None, "meta": p["meta"]}
    except Exception as e:
        p["result"] = {"status": "error", "error": str(e)}


def ls_poll():
    with LS_LOCK:
        busy = _ls_pass()
        sets = {}
        for sgg, p in LS_PENDING.items():
            sets[sgg] = p["result"] or {"status": "waiting", "downloading": busy, "found": len(p["got"]),
                                        "expected": len(p["games"]) or None, "meta": bool(p["meta"])}
        return {"sets": sets, "unmatched": [{"name": os.path.basename(k), "why": v} for k, v in LS_UNMATCHED.items()]}


def ls_cancel(sgg):
    with LS_LOCK:
        LS_PENDING.pop(str(sgg), None)
        if not any(not p["result"] for p in LS_PENDING.values()):
            LS_UNMATCHED.clear()


# ---------------------------------------------------------------- dolphin
def write_comm(data):
    p = os.path.join(DATA, "comm", f"{uuid.uuid4().hex}.json")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f)
    return p


def launch_playback(paths, start_frame=None):
    cfg = get_config()
    dolphin, iso = cfg.get("dolphinPath"), cfg.get("isoPath")
    if not dolphin or not os.path.exists(dolphin):
        raise RuntimeError("Slippi playback Dolphin not found. Set it in Settings.")
    if not iso or not os.path.exists(iso):
        raise RuntimeError("Melee ISO not found. Set it in Settings.")
    if len(paths) == 1:
        comm = {"mode": "normal", "replay": paths[0], "isRealTimeMode": False, "commandId": uuid.uuid4().hex}
        if start_frame is not None:
            comm["startFrame"] = int(start_frame)
    else:
        comm = {"mode": "queue", "replay": "", "isRealTimeMode": False, "commandId": uuid.uuid4().hex,
                "queue": [{"path": p} for p in paths]}
    cp = write_comm(comm)
    subprocess.Popen([dolphin, "-i", cp, "-e", iso], cwd=os.path.dirname(dolphin))


def ini_set(path, section, values):
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except FileNotFoundError:
        lines = []
    sec_start = None
    for i, ln in enumerate(lines):
        if ln.strip() == f"[{section}]":
            sec_start = i
            break
    if sec_start is None:
        lines.append(f"[{section}]")
        sec_start = len(lines) - 1
    sec_end = len(lines)
    for i in range(sec_start + 1, len(lines)):
        if lines[i].startswith("["):
            sec_end = i
            break
    remaining = dict(values)
    for i in range(sec_start + 1, sec_end):
        m = re.match(r"\s*([^=]+?)\s*=", lines[i])
        if m and m.group(1) in remaining:
            lines[i] = f"{m.group(1)} = {remaining.pop(m.group(1))}"
    for k, v in remaining.items():
        lines.insert(sec_end, f"{k} = {v}")
        sec_end += 1
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def prepare_render_user(cfg, slot=0):
    dolphin = cfg["dolphinPath"]
    src_user = os.path.join(os.path.dirname(dolphin), "User")
    dst = os.path.join(DATA, f"render-user-{slot}")
    if os.path.isdir(dst):
        # refresh config from the user's playback dolphin each time (keeps gecko codes etc. in sync)
        shutil.rmtree(os.path.join(dst, "Config"), ignore_errors=True)
        shutil.rmtree(os.path.join(dst, "GameSettings"), ignore_errors=True)
    if os.path.isdir(src_user):
        shutil.copytree(src_user, dst, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("Dump", "Cache", "Logs", "ScreenShots", "StateSaves", "Shaders"))
    os.makedirs(os.path.join(dst, "Config"), exist_ok=True)
    r = cfg.get("render", {})
    dini = os.path.join(dst, "Config", "Dolphin.ini")
    ini_set(dini, "Movie", {"DumpFrames": "True", "DumpFramesSilent": "True"})
    ini_set(dini, "DSP", {"DumpAudio": "True", "DumpAudioSilent": "True", "Backend": "No audio output"})
    ini_set(dini, "Core", {"EmulationSpeed": "0.00000000" if r.get("turbo") else "1.00000000"})
    ini_set(dini, "Display", {"Fullscreen": "False", "RenderToMain": "True"})
    ini_set(dini, "Interface", {"ShowToolbar": "False", "ShowStatusbar": "False", "ConfirmStop": "False", "OnScreenDisplayMessages": "False"})
    gfx = os.path.join(dst, "Config", "GFX.ini")
    ini_set(gfx, "Settings", {
        "EFBScale": str({1: 2, 2: 4, 3: 6}.get(int(r.get("resolution", 2)), 4)),
        "InternalResolutionFrameDumps": "True",
        "UseFFV1": "False",
        "DumpFormat": "avi",
        "BitrateKbps": str(int(r.get("bitrate", 12000))),
        "AspectRatio": "1" if r.get("widescreen") else "0",
        "wideScreenHack": "True" if r.get("widescreen") else "False",
        "ShowFPS": "False", "ShowInputDisplay": "False",
    })
    ini_set(gfx, "Hardware", {"VSync": "False"})
    for sub in ("Dump/Frames", "Dump/Audio"):
        d = os.path.join(dst, sub)
        shutil.rmtree(d, ignore_errors=True)
        os.makedirs(d, exist_ok=True)
    return dst


def probe_duration(ffprobe, path):
    if not ffprobe:
        return None
    try:
        out = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                             capture_output=True, text=True, timeout=60, creationflags=NO_WINDOW).stdout.strip()
        return float(out)
    except Exception:
        return None


# ---------------------------------------------------------------- jobs
class Jobs:
    def __init__(self):
        self.items = []
        self.cv = threading.Condition()
        self.current_proc = None
        threading.Thread(target=self.worker, daemon=True).start()

    def add(self, job):
        job.update({"id": uuid.uuid4().hex[:10], "status": "queued", "progress": 0.0, "message": "", "created": time.time()})
        with self.cv:
            self.items.append(job)
            self.cv.notify()
        return job["id"]

    def list(self):
        with self.cv:
            return [{k: v for k, v in j.items() if not k.startswith("_")} for j in self.items]

    def active(self):
        with self.cv:
            return any(j["status"] in ("queued", "running") for j in self.items)

    def cancel(self, jid):
        with self.cv:
            for j in self.items:
                if j["id"] == jid and j["status"] in ("queued", "running"):
                    j["status"] = "cancelled"
                    if self.current_proc and j.get("_running"):
                        try:
                            self.current_proc.kill()
                        except Exception:
                            pass

    def clear(self):
        with self.cv:
            self.items = [j for j in self.items if j["status"] in ("queued", "running")]

    def worker(self):
        while True:
            with self.cv:
                job = next((j for j in self.items if j["status"] == "queued"), None)
                if not job:
                    self.cv.wait(timeout=2)
                    continue
                job["status"] = "running"
                job["_running"] = True
            try:
                self.run(job)
                if job["status"] == "running":
                    job["status"] = "done"
                    job["progress"] = 1.0
            except Exception as e:  # noqa
                if job["status"] != "cancelled":
                    job["status"] = "error"
                    job["message"] = str(e)
            finally:
                job["_running"] = False
                self.current_proc = None

    def run(self, job):
        cfg = get_config()
        ffmpeg = find_ffmpeg(cfg)
        if not ffmpeg:
            raise RuntimeError("ffmpeg is required for MP4 export. Install it from Settings.")
        out_dir = cfg.get("outputDir") or os.path.join(os.path.expanduser("~"), "Videos", APP_NAME)
        os.makedirs(out_dir, exist_ok=True)
        parts = []
        segs = job["segments"]
        for si, seg in enumerate(segs):
            if job["status"] == "cancelled":
                return
            job["message"] = f"Rendering {si + 1}/{len(segs)} in Dolphinâ€¦"
            part = os.path.join(DATA, "render-tmp", f"{job['id']}_{si}.mp4")
            os.makedirs(os.path.dirname(part), exist_ok=True)
            self.render_segment(job, cfg, ffmpeg, seg, part, si, len(segs))
            parts.append(part)
        if job["status"] == "cancelled":
            return
        name = safe_name(job.get("name") or "replay") + ".mp4"
        dest = unique_path(os.path.join(out_dir, name))
        if len(parts) == 1:
            shutil.move(parts[0], dest)
        else:
            job["message"] = "Joining clipsâ€¦"
            lst = os.path.join(DATA, "render-tmp", f"{job['id']}_list.txt")
            with open(lst, "w", encoding="utf-8") as f:
                for p in parts:
                    f.write("file '" + p.replace("\\", "/").replace("'", "'\\''") + "'\n")
            r = subprocess.run([ffmpeg, "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", dest],
                               capture_output=True, text=True, creationflags=NO_WINDOW)
            if r.returncode != 0:
                raise RuntimeError("ffmpeg concat failed: " + r.stderr[-400:])
            for p in parts:
                try:
                    os.remove(p)
                except OSError:
                    pass
        job["output"] = dest
        job["message"] = "Saved " + os.path.basename(dest)

    def render_segment(self, job, cfg, ffmpeg, seg, out, si, total):
        dolphin, iso = cfg.get("dolphinPath"), cfg.get("isoPath")
        if not dolphin or not os.path.exists(dolphin):
            raise RuntimeError("Slippi playback Dolphin not found (Settings).")
        if not iso or not os.path.exists(iso):
            raise RuntimeError("Melee ISO not found (Settings).")
        user = prepare_render_user(cfg)
        start = seg.get("startFrame")
        end = seg.get("endFrame")
        comm = {"mode": "normal", "replay": seg["path"], "isRealTimeMode": False, "commandId": uuid.uuid4().hex,
                "outputOverlayFiles": False}
        if start is not None:
            comm["startFrame"] = int(start)
        if end is not None:
            comm["endFrame"] = int(end)
        cp = write_comm(comm)
        cmd = [dolphin, "-u", user, "-i", cp, "-b", "-e", iso, "--cout"]
        proc = subprocess.Popen(cmd, cwd=os.path.dirname(dolphin), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, errors="replace", bufsize=1)
        self.current_proc = proc
        game_end = end
        first = start if start is not None else -123
        cur = first
        deadline = time.time() + 60 * 30
        try:
            for line in proc.stdout:
                if job["status"] == "cancelled":
                    break
                line = line.strip()
                m = re.match(r"\[(\w+)\]\s*(-?\d+)?", line)
                if not m:
                    continue
                tag, num = m.group(1), m.group(2)
                if tag == "GAME_END_FRAME" and num is not None and end is None:
                    game_end = int(num)
                elif tag == "PLAYBACK_END_FRAME" and num is not None and end is None:
                    game_end = int(num)
                elif tag == "CURRENT_FRAME" and num is not None:
                    cur = int(num)
                    if game_end:
                        frac = max(0.0, min(1.0, (cur - first) / max(1, game_end - first)))
                        job["progress"] = (si + frac * 0.95) / total
                    if game_end is not None and cur >= game_end:
                        break
                elif tag == "NO_GAME":
                    break
                if time.time() > deadline:
                    break
        finally:
            try:
                proc.kill()
            except Exception:
                pass
            proc.wait(timeout=20)
        if job["status"] == "cancelled":
            return
        time.sleep(0.5)
        frames_dir = os.path.join(user, "Dump", "Frames")
        audio_dir = os.path.join(user, "Dump", "Audio")
        vids = sorted([os.path.join(frames_dir, f) for f in os.listdir(frames_dir) if f.lower().endswith(".avi")])
        if not vids:
            raise RuntimeError("Dolphin did not produce a frame dump. Check the ISO/Dolphin paths, or open the replay in Dolphin once to make sure it plays.")
        # Melee writes sound effects to dspdump.wav and streamed music to dtkdump.wav
        audios = [os.path.join(audio_dir, n) for n in ("dspdump.wav", "dtkdump.wav")]
        audios = [a for a in audios if os.path.exists(a) and os.path.getsize(a) > 1000]
        has_audio = bool(audios)
        job["message"] = f"Encoding MP4 {si + 1}/{total}â€¦"
        ffprobe = find_ffprobe(ffmpeg)
        cmd = [ffmpeg, "-y"]
        if len(vids) > 1:
            lst = os.path.join(frames_dir, "list.txt")
            with open(lst, "w", encoding="utf-8") as f:
                for v in vids:
                    f.write("file '" + v.replace("\\", "/") + "'\n")
            cmd += ["-f", "concat", "-safe", "0", "-i", lst]
            vdur = sum(filter(None, (probe_duration(ffprobe, v) for v in vids))) or None
        else:
            cmd += ["-i", vids[0]]
            vdur = probe_duration(ffprobe, vids[0])
        for audio in audios:
            adur = probe_duration(ffprobe, audio)
            offset = (adur - vdur) if (adur and vdur and adur > vdur) else 0
            if offset > 0.01:
                cmd += ["-ss", f"{offset:.3f}"]
            cmd += ["-i", audio]
        if len(audios) == 2:
            cmd += ["-filter_complex", "[1:a]aresample=48000[s];[2:a]aresample=48000[m];[s][m]amix=inputs=2:duration=longest:normalize=0[a]",
                    "-map", "0:v:0", "-map", "[a]", "-c:a", "aac", "-b:a", "192k"]
        elif audios:
            cmd += ["-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "192k"]
        else:
            cmd += ["-map", "0:v:0"]
        cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-movflags", "+faststart", "-shortest", out]
        r = subprocess.run(cmd, capture_output=True, text=True, errors="replace", creationflags=NO_WINDOW)
        if r.returncode != 0:
            raise RuntimeError("ffmpeg failed: " + r.stderr[-500:])
        job["progress"] = (si + 1) / total


def safe_name(s):
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", s).strip().rstrip(".")
    return s[:150] or "replay"


def unique_path(p):
    if not os.path.exists(p):
        return p
    base, ext = os.path.splitext(p)
    i = 2
    while os.path.exists(f"{base} ({i}){ext}"):
        i += 1
    return f"{base} ({i}){ext}"


JOBS = Jobs()

# ---------------------------------------------------------------- ffmpeg install
FFMPEG_URL = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
ffmpeg_install = {"status": "idle", "progress": 0.0, "message": ""}


def install_ffmpeg():
    st = ffmpeg_install
    st.update(status="downloading", progress=0.0, message="Downloading ffmpegâ€¦")
    try:
        os.makedirs(TOOLS, exist_ok=True)
        zpath = os.path.join(TOOLS, "ffmpeg.zip")
        req = urllib.request.Request(FFMPEG_URL, headers={"User-Agent": "SlipVault/" + APP_VERSION})
        with urllib.request.urlopen(req, timeout=60) as r, open(zpath, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            done = 0
            while True:
                chunk = r.read(1 << 16)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if total:
                    st["progress"] = done / total
        st.update(status="extracting", message="Extractingâ€¦")
        with zipfile.ZipFile(zpath) as z:
            for name in z.namelist():
                base = os.path.basename(name).lower()
                if base in ("ffmpeg.exe", "ffprobe.exe"):
                    with z.open(name) as src, open(os.path.join(TOOLS, base), "wb") as dst:
                        shutil.copyfileobj(src, dst)
        os.remove(zpath)
        st.update(status="done", progress=1.0, message="ffmpeg installed")
    except Exception as e:
        st.update(status="error", message=str(e))


# ---------------------------------------------------------------- Melee ISO (3D viewer assets)
# The 3D viewer reads character models and animations straight from the user's own disc image.
# Plain .iso/.gcm only: a GameCube disc's file system table (FST) maps names to byte ranges.
_iso_cache = {"key": None, "files": None, "info": None}
ISO_NAME_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,40}$")


def iso_index():
    cfg = get_config()
    path = cfg.get("isoPath") or ""
    if not path or not os.path.isfile(path):
        raise RuntimeError("No Melee ISO set. Choose it in Settings → Melee ISO.")
    st = os.stat(path)
    key = (path, st.st_size, st.st_mtime)
    if _iso_cache["key"] == key:
        return path, _iso_cache["files"], _iso_cache["info"]
    with open(path, "rb") as f:
        head = f.read(0x440)
        game_id = head[0:6].decode("ascii", "replace")
        if game_id[:3] != "GAL":
            ext = os.path.splitext(path)[1].lower()
            if ext in (".ciso", ".gcz", ".rvz", ".wia", ".nkit"):
                raise RuntimeError(f"Compressed disc images ({ext}) aren't supported by the 3D viewer. Point Settings → Melee ISO at a plain .iso.")
            raise RuntimeError("That file doesn't look like a Super Smash Bros. Melee disc image.")
        rev = head[7]
        dol_off, fst_off, fst_size = (int.from_bytes(head[o:o + 4], "big") for o in (0x420, 0x424, 0x428))
        f.seek(fst_off)
        fst = f.read(fst_size)
        f.seek(dol_off)
        dh = f.read(0x100)
    n = int.from_bytes(fst[8:12], "big")
    strings = fst[n * 12:]
    files = {}

    def name_at(o):
        e = strings.index(b"\0", o)
        return strings[o:e].decode("ascii", "replace")

    # Walk the FST; only keep root-level files plus full paths for the rest.
    dirs = [(0, n, "")]
    i = 1
    while i < n:
        while dirs and i >= dirs[-1][1]:
            dirs.pop()
        e = fst[i * 12:i * 12 + 12]
        is_dir = e[0] == 1
        nm = name_at(int.from_bytes(e[1:4], "big"))
        prefix = dirs[-1][2] if dirs else ""
        if is_dir:
            dirs.append((i, int.from_bytes(e[8:12], "big"), prefix + nm + "/"))
        else:
            files[prefix + nm] = (int.from_bytes(e[4:8], "big"), int.from_bytes(e[8:12], "big"))
        i += 1
    # main.dol: its size is the end of its furthest section
    secs = [(int.from_bytes(dh[o * 4:o * 4 + 4], "big"), int.from_bytes(dh[0x90 + o * 4:0x94 + o * 4], "big")) for o in range(18)]
    files["main.dol"] = (dol_off, max(a + b for a, b in secs if a))
    info = {"gameId": game_id, "revision": rev, "files": len(files), "path": path}
    _iso_cache.update(key=key, files=files, info=info)
    return path, files, info


def iso_read(name):
    path, files, _ = iso_index()
    if not ISO_NAME_RE.match(name) or name not in files:
        raise FileNotFoundError(name)
    off, size = files[name]
    with open(path, "rb") as f:
        f.seek(off)
        return f.read(size)


# ---------------------------------------------------------------- self-update
UPDATE_REPO = "jimmydonkeykong/SlipVault"
UPDATE_API = f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest"
update_state = {"status": "idle", "progress": 0.0, "message": "", "latest": None, "checked": 0}


def version_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", v or "")[:3]) or (0,)


def check_update(force=False):
    """Ask GitHub for the latest release. Cached for 10 minutes."""
    st = update_state
    if not force and st["latest"] and time.time() - st["checked"] < 600:
        return st["latest"]
    req = urllib.request.Request(UPDATE_API, headers={"User-Agent": "SlipVault/" + APP_VERSION, "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        rel = json.load(r)
    tag = rel.get("tag_name") or ""
    asset = next((a for a in rel.get("assets") or [] if a.get("name", "").lower().endswith(".exe")), None)
    info = {
        "current": APP_VERSION, "latest": tag.lstrip("vV"), "newer": version_tuple(tag) > version_tuple(APP_VERSION),
        "name": rel.get("name") or tag, "notes": rel.get("body") or "", "published": rel.get("published_at"), "url": rel.get("html_url"),
        "assetUrl": asset and asset.get("browser_download_url"), "assetSize": asset and asset.get("size"),
        "canInstall": bool(FROZEN and asset),
    }
    st.update(latest=info, checked=time.time())
    return info


def update_paths():
    exe = os.path.abspath(sys.executable)
    return exe, os.path.join(os.path.dirname(exe), "SlipVault.update.exe")


def download_update():
    st = update_state
    st.update(status="downloading", progress=0.0, message="Downloading updateâ€¦")
    try:
        info = check_update()
        if not info.get("canInstall") or not info.get("newer"):
            raise RuntimeError("No installable update available.")
        _, new = update_paths()
        req = urllib.request.Request(info["assetUrl"], headers={"User-Agent": "SlipVault/" + APP_VERSION})
        with urllib.request.urlopen(req, timeout=60) as r, open(new, "wb") as f:
            total = int(r.headers.get("Content-Length") or info.get("assetSize") or 0)
            done = 0
            while True:
                chunk = r.read(1 << 16)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if total:
                    st["progress"] = done / total
        with open(new, "rb") as f:
            magic = f.read(2)
        size = os.path.getsize(new)
        if magic != b"MZ" or (info.get("assetSize") and size != info["assetSize"]):
            os.remove(new)
            raise RuntimeError("The downloaded file is incomplete or isn't a Windows program.")
        st.update(status="ready", progress=1.0, message=f"Version {info['latest']} is ready to install.")
    except Exception as e:
        st.update(status="error", message=str(e))


def apply_update():
    """Swap in the downloaded exe after this process exits, then relaunch. A tiny batch file does the swap
    because Windows won't let a running exe be replaced; it retries until the old exe is unlocked."""
    exe, new = update_paths()
    if not os.path.exists(new):
        raise RuntimeError("No downloaded update to install.")
    script = os.path.join(tempfile.gettempdir(), f"slipvault-update-{uuid.uuid4().hex[:8]}.cmd")
    with open(script, "w", encoding="mbcs" if os.name == "nt" else "utf-8") as f:
        f.write(
            "@echo off\r\n"
            "set n=0\r\n"
            ":retry\r\n"
            f'move /y "{new}" "{exe}" >nul 2>&1 && goto launch\r\n'
            "set /a n+=1\r\n"
            "if %n% geq 60 goto launch\r\n"
            "ping -n 2 127.0.0.1 >nul\r\n"
            "goto retry\r\n"
            ":launch\r\n"
            f'start "" "{exe}"\r\n'
            '(goto) 2>nul & del "%~f0"\r\n'
        )
    # The relaunched exe must start as a brand-new instance: without this, PyInstaller's onefile bootloader
    # sees the variables it set for this process and tries to reuse our (soon deleted) unpack folder.
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("_PYI_", "_MEIPASS"))}
    env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    DETACHED = 0x00000008
    subprocess.Popen(["cmd", "/c", script], creationflags=NO_WINDOW | DETACHED, close_fds=True, cwd=os.path.dirname(exe), env=env)
    threading.Thread(target=lambda: (time.sleep(0.5), os._exit(0)), daemon=True).start()


# ---------------------------------------------------------------- dialogs
def pick(kind, title="", filetypes=None):
    """Native file/folder picker in a child process (keeps the server responsive).
    The child is this same program started with --pick (works for both server.py and SlipVault.exe)."""
    args = json.dumps({"kind": kind, "title": title, "filetypes": filetypes or []})
    fd, out = tempfile.mkstemp(prefix="slipvault-pick-", suffix=".json")
    os.close(fd)
    if FROZEN:
        cmd = [sys.executable, "--pick", args, out]
    else:
        cmd = [sys.executable, os.path.abspath(__file__), "--pick", args, out]
    try:
        subprocess.run(cmd, creationflags=NO_WINDOW)
        with open(out, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return ""
    finally:
        try:
            os.remove(out)
        except OSError:
            pass


def pick_child(args_json, out):
    """Runs in the --pick child process: show the dialog, write the choice to `out`."""
    import tkinter
    import tkinter.filedialog as fd
    a = json.loads(args_json)
    root = tkinter.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    ft = [tuple(x) for x in a["filetypes"]] or [("All files", "*.*")]
    if a["kind"] == "folder":
        p = fd.askdirectory(title=a["title"])
    elif a["kind"] == "files":
        p = list(fd.askopenfilenames(title=a["title"], filetypes=ft))
    else:
        p = fd.askopenfilename(title=a["title"], filetypes=ft)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(p or "", f)


# ---------------------------------------------------------------- http
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def send(self, code, body=b"", ctype="application/json", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        extra = extra or {}
        self.send_header("Cache-Control", extra.pop("Cache-Control", "no-store"))
        for k, v in extra.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        # Read once and cache: every POST body must be consumed, or its bytes would be parsed as the
        # start of the next request on this keep-alive connection.
        if getattr(self, "_body", None) is None:
            n = int(self.headers.get("Content-Length") or 0)
            self._body = self.rfile.read(n) if n else b""
        return self._body

    def jbody(self):
        b = self.body()
        return json.loads(b) if b else {}

    def authed(self):
        return self.headers.get("X-Token") == TOKEN

    def do_GET(self):
        global last_ping
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        path = u.path
        m = re.match(r"^/stock/(\d+)/(\d+)\.png$", path)
        if m:
            data = stock_icon(int(m.group(1)), int(m.group(2)))
            if data is None:
                return self.send(404, "no icon", "text/plain")
            return self.send(200, data, "image/png", {"Cache-Control": "max-age=86400"})
        if not path.startswith("/api/"):
            return self.static(path)
        if not self.authed():
            return self.send(403, {"error": "forbidden"})
        try:
            if path == "/api/ping":
                last_ping = time.time()
                return self.send(200, {"ok": True, "jobs": JOBS.active()})
            if path == "/api/state":
                cfg = get_config()
                ff = find_ffmpeg(cfg)
                load_stock_icons()
                return self.send(200, {"config": cfg, "ffmpeg": ff, "stockIcons": len(STOCK["files"]), "ffmpegInstall": ffmpeg_install, "version": APP_VERSION,
                                       "defaults": detect_defaults(), "dataDir": DATA})
            if path == "/api/scan":
                return self.send(200, scan_files())
            if path == "/api/index":
                data = b"[]"
                if os.path.exists(INDEX_FILE):
                    with open(INDEX_FILE, "rb") as f:
                        data = f.read()
                return self.send(200, data)
            if path == "/api/userdata":
                return self.send(200, load_json(USERDATA_FILE, {}))
            if path == "/api/file":
                p = q.get("path", [""])[0]
                if not allowed_path(p) or not os.path.exists(p):
                    return self.send(404, {"error": "not found"})
                with open(p, "rb") as f:
                    data = f.read()
                return self.send(200, data, "application/octet-stream")
            if path == "/api/jobs":
                return self.send(200, JOBS.list())
            if path == "/api/update/check":
                try:
                    info = check_update(force=q.get("force", ["0"])[0] == "1")
                except Exception as e:
                    return self.send(502, {"error": f"Couldn't reach GitHub: {e}"})
                return self.send(200, {**info, "state": update_state["status"], "frozen": FROZEN})
            if path == "/api/iso/info":
                try:
                    _, _, info = iso_index()
                    return self.send(200, {"ok": True, **info})
                except Exception as e:
                    return self.send(200, {"ok": False, "error": str(e)})
            if path == "/api/iso/file":
                name = q.get("name", [""])[0]
                try:
                    data = iso_read(name)
                except FileNotFoundError:
                    return self.send(404, {"error": f"{name} is not on the disc"})
                return self.send(200, data, "application/octet-stream", {"Cache-Control": "private, max-age=3600"})
            if path == "/api/update/status":
                return self.send(200, {k: v for k, v in update_state.items() if k != "latest"})
            if path == "/api/ls/poll":
                return self.send(200, ls_poll())
            return self.send(404, {"error": "unknown"})
        except Exception as e:
            return self.send(500, {"error": str(e)})

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        path = u.path
        q = urllib.parse.parse_qs(u.query)
        self._body = None
        self.body()
        if not self.authed():
            return self.send(403, {"error": "forbidden"})
        try:
            if path == "/api/config":
                data = self.jbody()
                with _lock:
                    cfg = get_config()
                    cfg.update(data)
                    save_json(CONFIG_FILE, cfg)
                return self.send(200, cfg)
            if path == "/api/index":
                data = self.body()
                json.loads(data)  # validate
                with _lock:
                    with open(INDEX_FILE + ".tmp", "wb") as f:
                        f.write(data)
                    os.replace(INDEX_FILE + ".tmp", INDEX_FILE)
                return self.send(200, {"ok": True})
            if path == "/api/userdata":
                data = self.jbody()
                with _lock:
                    save_json(USERDATA_FILE, data)
                return self.send(200, {"ok": True})
            if path == "/api/play":
                d = self.jbody()
                launch_playback(d.get("paths") or [], d.get("startFrame"))
                return self.send(200, {"ok": True})
            if path == "/api/export":
                d = self.jbody()
                ids = [JOBS.add({"name": j.get("name"), "segments": j["segments"], "title": j.get("title", "")}) for j in d.get("jobs", [])]
                return self.send(200, {"ids": ids})
            if path == "/api/jobs/cancel":
                JOBS.cancel(self.jbody().get("id"))
                return self.send(200, {"ok": True})
            if path == "/api/jobs/clear":
                JOBS.clear()
                return self.send(200, {"ok": True})
            if path == "/api/save-video":
                name = safe_name(q.get("name", ["clip"])[0])
                ext = q.get("ext", ["mp4"])[0]
                if ext not in ("mp4", "webm"):
                    ext = "mp4"
                data = self.body()
                cfg = get_config()
                out_dir = cfg.get("outputDir") or os.path.join(os.path.expanduser("~"), "Videos", APP_NAME)
                os.makedirs(out_dir, exist_ok=True)
                ff = find_ffmpeg(cfg)
                if ext == "webm" and ff:
                    tmp = os.path.join(DATA, "render-tmp", uuid.uuid4().hex + ".webm")
                    os.makedirs(os.path.dirname(tmp), exist_ok=True)
                    with open(tmp, "wb") as f:
                        f.write(data)
                    dest = unique_path(os.path.join(out_dir, name + ".mp4"))
                    r = subprocess.run([ff, "-y", "-i", tmp, "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", dest],
                                       capture_output=True, text=True, creationflags=NO_WINDOW)
                    os.remove(tmp)
                    if r.returncode != 0:
                        raise RuntimeError("ffmpeg failed: " + r.stderr[-300:])
                else:
                    dest = unique_path(os.path.join(out_dir, f"{name}.{ext}"))
                    with open(dest, "wb") as f:
                        f.write(data)
                return self.send(200, {"path": dest})
            if path == "/api/reveal":
                p = self.jbody().get("path", "")
                if os.path.isdir(p):
                    os.startfile(p)
                elif os.path.exists(p):
                    subprocess.Popen(["explorer", "/select,", os.path.normpath(p)])
                return self.send(200, {"ok": True})
            if path == "/api/open-output":
                cfg = get_config()
                d = cfg.get("outputDir")
                os.makedirs(d, exist_ok=True)
                os.startfile(d)
                return self.send(200, {"ok": True})
            if path == "/api/pick":
                d = self.jbody()
                return self.send(200, {"path": pick(d.get("kind", "file"), d.get("title", ""), d.get("filetypes"))})
            if path == "/api/ffmpeg/install":
                if ffmpeg_install["status"] not in ("downloading", "extracting"):
                    threading.Thread(target=install_ffmpeg, daemon=True).start()
                return self.send(200, {"ok": True})
            if path == "/api/startgg":
                d = self.jbody()
                cfg = get_config()
                token = cfg.get("startggToken", "")
                if not token:
                    return self.send(400, {"error": "No start.gg token set (Settings)."})
                req = urllib.request.Request(
                    "https://api.start.gg/gql/alpha",
                    data=json.dumps({"query": d.get("query"), "variables": d.get("variables") or {}}).encode(),
                    headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "SlipVault/" + APP_VERSION},
                )
                try:
                    with urllib.request.urlopen(req, timeout=30) as r:
                        return self.send(200, r.read())
                except urllib.error.HTTPError as e:
                    return self.send(e.code, {"error": f"start.gg HTTP {e.code}: {e.read()[:300].decode(errors='replace')}"})
            if path == "/api/ls/start":
                d = self.jbody()
                r = ls_start(d.get("sgg"), d.get("ls"), d.get("folder"), d.get("after"))
                return self.send(200, dict(r, ok=True, downloads=downloads_dir()))
            if path == "/api/ls/cancel":
                ls_cancel(self.jbody().get("sgg"))
                return self.send(200, {"ok": True})
            if path == "/api/update/download":
                if update_state["status"] != "downloading":
                    threading.Thread(target=download_update, daemon=True).start()
                return self.send(200, {"ok": True})
            if path == "/api/update/apply":
                if JOBS.active():
                    return self.send(409, {"error": "An export is still running. Wait for it to finish (or cancel it), then install."})
                apply_update()
                return self.send(200, {"ok": True})
            if path == "/api/quit":
                threading.Thread(target=lambda: (time.sleep(0.3), os._exit(0)), daemon=True).start()
                return self.send(200, {"ok": True})
            return self.send(404, {"error": "unknown"})
        except Exception as e:
            return self.send(500, {"error": str(e)})

    def static(self, path):
        if path == "/":
            path = "/index.html"
        full = os.path.realpath(os.path.join(WEB, path.lstrip("/")))
        if not full.startswith(os.path.realpath(WEB)) or not os.path.isfile(full):
            return self.send(404, "not found", "text/plain")
        ext = os.path.splitext(full)[1].lower()
        ctype = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                 ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json"}.get(ext, "application/octet-stream")
        with open(full, "rb") as f:
            data = f.read()
        if ext == ".html":
            data = data.replace(b"__TOKEN__", TOKEN.encode())
        return self.send(200, data, ctype)


def watchdog(timeout):
    while True:
        time.sleep(10)
        if time.time() - last_ping > timeout and not JOBS.active():
            os._exit(0)


def serve(port=0):
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    httpd.daemon_threads = True
    return httpd


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--pick":
        pick_child(sys.argv[2], sys.argv[3])
        sys.exit(0)
    srv = serve(int(os.environ.get("SLIPVAULT_PORT", "8765")))
    print(f"SlipVault running at http://127.0.0.1:{srv.server_address[1]}/")
    srv.serve_forever()
