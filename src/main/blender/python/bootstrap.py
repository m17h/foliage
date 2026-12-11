# SPDX-License-Identifier: GPL-3.0-or-later
# Part of Foliage. Runs inside Blender and uses its Python API, so, like Blender, it is free
# software under the GNU General Public License, version 3 or later.
# Runs inside Blender (blender --background --python bootstrap.py -- run.json).
#
# 1. Installs guard rails (a Python audit hook): no network, no other
#    programs, and writes only inside the project (new files, or files this
#    same script made before) and this run's own folder. They stop mistakes;
#    they are not a sandbox (the user consents to running the script).
# 2. Starts from an empty scene (or opens / imports the requested files).
# 3. Runs the agent's script with the `foliage` helper (also `age`, its name
#    before the rename to Foliage, for scripts saved earlier) and bpy already imported,
#    so tracebacks point at the script's own lines.
# 4. Renders preview sheets of every exported model and records its facts.
# 5. Writes run report JSON for the engine. Output on stdout is just logging.
import builtins
import json
import os
import sys
import time
import traceback

T0 = time.time()
# Blender ignores PYTHONUNBUFFERED: flush every line so output before a hang or crash isn't lost.
try:
    sys.stdout.reconfigure(line_buffering=True)
    sys.stderr.reconfigure(line_buffering=True)
except Exception:
    pass
CFG = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))
REPORT = {
    "startedAt": T0 * 1000,
    "scriptStartedAt": None,
    "scriptEndedAt": None,
    "error": None,
    "exports": [],
    "saved": [],
    "imports": [],
    "warnings": [],
    "blocked": [],
    "models": [],
    "previewError": None,
    "blender": None,
}


def write_report():
    with open(CFG["report"], "w", encoding="utf-8") as f:
        json.dump(REPORT, f)


# --- guard rails --------------------------------------------------------------

def _norm(path):
    try:
        path = os.fsdecode(path)
    except Exception:
        return None
    return os.path.normcase(os.path.realpath(os.path.abspath(path)))


PROJECT = _norm(CFG["project"])
WRITABLE_ROOTS = [r for r in (_norm(p) for p in CFG["writableRoots"]) if r]
REPLACEABLE = set(filter(None, (_norm(p) for p in CFG["replaceable"])))
PROTECTED = [r for r in (_norm(os.path.join(CFG["project"], p)) for p in CFG["protected"]) if r]


def _inside(path, root):
    return path == root or path.startswith(root.rstrip(os.sep) + os.sep)


def allowed_write(path):
    """New files anywhere in the project (except engine files), files this script made before, and the run folder."""
    p = _norm(path)
    if p is None:
        return False
    if any(_inside(p, r) for r in WRITABLE_ROOTS):
        return True
    if not _inside(p, PROJECT) or p == PROJECT:
        return False
    if any(_inside(p, r) for r in PROTECTED):
        return False
    if os.path.isfile(p):
        return p in REPLACEABLE
    return True


def _rel(path):
    p = _norm(path) or str(path)
    return os.path.relpath(p, PROJECT).replace("\\", "/") if _inside(p, PROJECT) else p


def _refuse(kind, detail):
    REPORT["blocked"].append(f"{kind}: {detail}"[:300])
    raise PermissionError(f"Blocked by the engine: {kind} ({detail}). Blender scripts here can only write new files inside the project, or files this same script made before, and can't use the network or start other programs.")


_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC


def _hook(event, args):
    if event == "open":
        path, mode, flags = (list(args) + [None, None, None])[:3]
        if isinstance(path, int) or path is None:
            return
        writes = (isinstance(mode, str) and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & _WRITE_FLAGS)
        if writes and not allowed_write(path):
            p = _norm(path) or str(path)
            why = "it already exists and this script did not make it" if _inside(p, PROJECT) and os.path.exists(p) else "it is outside the project"
            _refuse("writing " + _rel(path), why)
    elif event in ("os.remove", "os.rmdir", "os.truncate", "shutil.rmtree", "os.chmod", "os.utime"):
        path = args[0] if args else None
        if path is not None and not isinstance(path, int) and not allowed_write(path):
            _refuse(event.split(".")[-1] + " " + _rel(path), "not a file this script may change")
    elif event in ("os.rename", "shutil.move", "shutil.copyfile", "os.link", "os.symlink"):
        src, dst = (list(args) + [None, None])[:2]
        if event in ("os.rename", "shutil.move") and src is not None and not isinstance(src, int) and not allowed_write(src):
            _refuse("moving " + _rel(src), "not a file this script may change")
        if dst is not None and not isinstance(dst, int) and not allowed_write(dst):
            _refuse("writing " + _rel(dst), "not a place this script may write")
    elif event == "os.mkdir":
        path = args[0] if args else None
        if path is not None and not isinstance(path, int) and not allowed_write(path):
            _refuse("creating folder " + _rel(path), "it is outside the project")
    elif event in ("socket.connect", "socket.getaddrinfo", "socket.sendto", "socket.bind", "urllib.Request"):
        _refuse("network access", event)
    elif event in ("subprocess.Popen", "os.system", "os.exec", "os.spawn", "os.posix_spawn", "os.startfile", "os.fork", "webbrowser.open"):
        _refuse("starting another program", event)


# Blender ignores PYTHONDONTWRITEBYTECODE; never try to write .pyc files into Blender's folder.
sys.dont_write_bytecode = True
sys.addaudithook(_hook)

# --- scene and script -----------------------------------------------------------

sys.path.insert(0, CFG["lib"])
import bpy  # noqa: E402

REPORT["blender"] = bpy.app.version_string
try:
    bpy.context.preferences.filepaths.save_version = 0  # no "model.blend1" backups
except Exception:
    pass

import foliage  # noqa: E402

foliage._init(CFG, REPORT, allowed_write)

SCRIPT_NAME = CFG["scriptRel"]


def frames_for(tb, source_lines):
    frames = []
    for fr in traceback.extract_tb(tb):
        if fr.filename == SCRIPT_NAME:
            code = source_lines[fr.lineno - 1].strip() if fr.lineno and 0 < fr.lineno <= len(source_lines) else (fr.line or "")
            frames.append({"file": SCRIPT_NAME, "line": fr.lineno, "func": fr.name, "code": code})
        elif os.path.basename(fr.filename) in ("foliage.py", "builders.py"):
            frames.append({"file": "foliage helper", "line": fr.lineno, "func": fr.name, "code": fr.line or ""})
    return frames


def describe_error(exc, source_lines):
    info = {"type": type(exc).__name__, "message": str(exc)[:2000], "line": None, "code": None, "frames": []}
    if isinstance(exc, SyntaxError) and exc.filename == SCRIPT_NAME:
        info["line"] = exc.lineno
        info["code"] = (exc.text or "").rstrip("\n")
        info["message"] = exc.msg
        info["column"] = exc.offset
        return info
    info["frames"] = frames_for(exc.__traceback__, source_lines)[-6:]
    own = [f for f in info["frames"] if f["file"] == SCRIPT_NAME]
    if own:
        info["line"] = own[-1]["line"]
        info["code"] = own[-1]["code"]
    else:
        info["internal"] = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__)[-6:])[-3000:]
    return info


source = ""
try:
    with open(CFG["script"], encoding="utf-8") as f:
        source = f.read()
except Exception as exc:  # noqa: BLE001
    REPORT["error"] = {"type": type(exc).__name__, "message": f"The script could not be read: {exc}", "line": None, "code": None, "frames": []}

lines = source.splitlines()
if REPORT["error"] is None:
    try:
        foliage._prepare_scene(CFG.get("open"), CFG.get("imports") or [])
    except Exception as exc:  # noqa: BLE001
        REPORT["error"] = {"type": type(exc).__name__, "message": f"Opening the input files failed: {exc}", "line": None, "code": None, "frames": frames_for(exc.__traceback__, lines)}

if REPORT["error"] is None:
    import bmesh  # noqa: E402
    import math  # noqa: E402
    import random  # noqa: E402
    import mathutils  # noqa: E402

    scope = {
        "__name__": "__main__", "__file__": CFG["script"], "__builtins__": builtins,
        "bpy": bpy, "bmesh": bmesh, "math": math, "random": random, "mathutils": mathutils,
        "Vector": mathutils.Vector, "Euler": mathutils.Euler, "Matrix": mathutils.Matrix, "foliage": foliage,
        # The helper's name before the rename to Foliage: scripts saved in projects earlier still run.
        "age": foliage,
    }
    print("\x1eFOLIAGE-SCRIPT-START", flush=True)
    REPORT["scriptStartedAt"] = time.time() * 1000
    try:
        exec(compile(source, SCRIPT_NAME, "exec"), scope)
    except SystemExit:
        pass
    except BaseException as exc:  # noqa: BLE001
        REPORT["error"] = describe_error(exc, lines)
    REPORT["scriptEndedAt"] = time.time() * 1000
    sys.stdout.flush()
    print("\x1eFOLIAGE-SCRIPT-END", flush=True)

write_report()

if CFG.get("previews") and REPORT["exports"]:
    try:
        import preview  # noqa: E402

        preview.run(CFG, REPORT, write_report)
    except BaseException as exc:  # noqa: BLE001
        REPORT["previewError"] = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__)[-4:])[-2000:]

REPORT["endedAt"] = time.time() * 1000
write_report()
sys.stdout.flush()
