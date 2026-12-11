"""Research prototype (not wired into the app).

Runs one Foliage Blender script exactly the way src/main/blender/run.ts does (same
bootstrap.py, foliage.py, builders.py, preview.py, run.json, arguments and clean
environment), with either a Blender executable or a Python that has the `bpy` module,
and measures wall time, time to the script start, and peak memory of the process tree.

  python run_pipeline.py --label b45 --runner blender --exe <blender.exe> \
      --script <file.blender.py> [--imports a.glb,b.glb] --out <folder> [--repo <foliage repo>]
  python run_pipeline.py --label bpy53 --runner bpy --exe <venv python.exe> ...

Each run gets a fresh scratch project under --out (script and imports copied in), so
runs never see each other's outputs. Prints one JSON line with the measurements.
Needs psutil.
"""
import argparse
import json
import os
import shutil
import subprocess
import threading
import time

import psutil

HERE = os.path.dirname(os.path.abspath(__file__))
DROP_PREFIXES = ("PYTHON", "ELECTRON_", "BLENDER_", "CONDA_")
DROP_EXACT = {"NODE_OPTIONS", "NODE_INSPECT_RESUME_ON_START", "CLAUDECODE", "OCIO", "VIRTUAL_ENV"}


def clean_env(run_dir, profile):
    env = {k: v for k, v in os.environ.items() if not (k.upper().startswith(DROP_PREFIXES) or k.upper() in DROP_EXACT)}
    tmp = os.path.join(run_dir, "tmp")
    env.update({
        "BLENDER_USER_CONFIG": os.path.join(profile, "config"),
        "BLENDER_USER_SCRIPTS": os.path.join(profile, "scripts"),
        "BLENDER_USER_DATAFILES": os.path.join(profile, "datafiles"),
        "BLENDER_USER_EXTENSIONS": os.path.join(profile, "extensions"),
        "BLENDER_USER_RESOURCES": os.path.join(profile, "resources"),
        "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1",
        "TEMP": tmp, "TMP": tmp, "TMPDIR": tmp,
    })
    return env


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--label", required=True)
    ap.add_argument("--runner", choices=["blender", "bpy"], required=True)
    ap.add_argument("--exe", required=True)
    ap.add_argument("--script", required=True)
    ap.add_argument("--imports", default="")
    ap.add_argument("--out", required=True)
    ap.add_argument("--repo", default=os.path.abspath(os.path.join(HERE, "..", "..", "..")))
    ap.add_argument("--timeout", type=float, default=600)
    ap.add_argument("--no-previews", action="store_true")
    ap.add_argument("--entry", default=os.path.join(HERE, "bpy_entry.py"), help="bpy runner: the entry script")
    a = ap.parse_args()

    stem = os.path.basename(a.script).replace(".blender.py", "").replace(".py", "")
    base = os.path.abspath(os.path.join(a.out, f"{stem}--{a.label}"))
    shutil.rmtree(base, ignore_errors=True)
    project = os.path.join(base, "project")
    run_dir = os.path.join(base, "run")
    lib = os.path.join(run_dir, "lib")
    profile = os.path.join(base, "profile")
    for d in (os.path.join(project, "assets", "models"), lib, os.path.join(run_dir, "tmp"), os.path.join(run_dir, "previews"),
              *[os.path.join(profile, s) for s in ("config", "scripts", "datafiles", "extensions", "resources")]):
        os.makedirs(d, exist_ok=True)
    with open(os.path.join(project, "foliage.project.json"), "w") as f:
        json.dump({"name": "research", "version": 1}, f)
    script_rel = f"assets/models/{stem}.blender.py"
    shutil.copyfile(a.script, os.path.join(project, script_rel))
    imports = []
    for item in filter(None, a.imports.split(",")):
        rel = "assets/motion/" + os.path.basename(item)
        os.makedirs(os.path.join(project, "assets", "motion"), exist_ok=True)
        shutil.copyfile(item, os.path.join(project, rel))
        imports.append(os.path.join(project, rel))
    for name in ("bootstrap.py", "foliage.py", "preview.py", "builders.py"):
        shutil.copyfile(os.path.join(a.repo, "src", "main", "blender", "python", name), os.path.join(lib, name))
    report = os.path.join(run_dir, "report.json")
    cfg = {
        "project": project, "script": os.path.join(project, script_rel), "scriptRel": script_rel, "stem": stem, "lib": lib,
        "report": report, "previewDir": os.path.join(run_dir, "previews"), "previews": not a.no_previews,
        "open": None, "imports": imports, "writableRoots": [run_dir, profile], "replaceable": [],
        "protected": ["foliage.project.json", ".foliage", ".git", "age.project.json", ".age"],
    }
    config = os.path.join(run_dir, "run.json")
    with open(config, "w", encoding="utf-8") as f:
        json.dump(cfg, f)

    bootstrap = os.path.join(lib, "bootstrap.py")
    if a.runner == "blender":
        cmd = [a.exe, "--background", "--factory-startup", "--offline-mode", "--disable-autoexec", "-noaudio",
               "--python-exit-code", "3", "--python", bootstrap, "--", config]
    else:
        cmd = [a.exe, "-I", a.entry, "--", config]

    t0 = time.perf_counter()
    proc = subprocess.Popen(cmd, cwd=project, env=clean_env(run_dir, profile), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    ps = psutil.Process(proc.pid)
    marks = {}
    lines = []

    def reader():
        for raw in proc.stdout:
            line = raw.decode("utf-8", "replace")
            lines.append(line)
            if "FOLIAGE-SCRIPT-START" in line:
                marks["script_start"] = time.perf_counter() - t0
            if "FOLIAGE-SCRIPT-END" in line:
                marks["script_end"] = time.perf_counter() - t0

    th = threading.Thread(target=reader, daemon=True)
    th.start()
    peak = 0
    while proc.poll() is None:
        try:
            procs = [ps] + ps.children(recursive=True)
            peak = max(peak, sum(p.memory_info().rss for p in procs if p.is_running()))
        except psutil.Error:
            pass
        if time.perf_counter() - t0 > a.timeout:
            for p in [ps] + ps.children(recursive=True):
                try:
                    p.kill()
                except psutil.Error:
                    pass
            break
        time.sleep(0.02)
    proc.wait()
    th.join(5)
    total = time.perf_counter() - t0

    rep = None
    try:
        with open(report, encoding="utf-8") as f:
            rep = json.load(f)
    except Exception:  # noqa: BLE001
        pass
    with open(os.path.join(base, "log.txt"), "w", encoding="utf-8") as f:
        f.writelines(lines)
    exports = [os.path.join(project, e["path"]) for e in (rep or {}).get("exports", [])]
    result = {
        "label": a.label, "script": stem, "exit": proc.returncode, "seconds": round(total, 2),
        "startup_s": round(marks["script_start"], 2) if "script_start" in marks else None,
        "script_s": round(marks["script_end"] - marks["script_start"], 2) if "script_end" in marks and "script_start" in marks else None,
        "preview_s": round(total - marks["script_end"], 2) if "script_end" in marks else None,
        "peak_mb": round(peak / 1e6), "blender": (rep or {}).get("blender"),
        "error": (rep or {}).get("error"), "previewError": (rep or {}).get("previewError"),
        "warnings": (rep or {}).get("warnings"), "blocked": (rep or {}).get("blocked"),
        "exports": [os.path.relpath(e, project).replace("\\", "/") for e in exports],
        "previews": [p["file"] for m in (rep or {}).get("models", []) for p in m.get("previews", [])],
        "facts": [m.get("facts") for m in (rep or {}).get("models", [])],
        "base": base,
    }
    with open(os.path.join(base, "result.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, indent=1)
    slim = {k: result[k] for k in ("label", "script", "exit", "seconds", "startup_s", "script_s", "preview_s", "peak_mb", "blender", "exports")}
    slim["error"] = (result["error"] or {}).get("message") if result["error"] else None
    slim["previewError"] = (result["previewError"] or "")[-300:] or None
    print(json.dumps(slim))


if __name__ == "__main__":
    main()
