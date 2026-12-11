# Headless Blender research prototypes (not wired into the app)

Used for `docs/research/2026-12-10-blender-for-everyone.md`. Keep downloads in a temp folder
outside the repo and delete it afterwards.

| File | What it does |
| --- | --- |
| `run_pipeline.py` | Runs one Foliage Blender script exactly like `src/main/blender/run.ts` (same bootstrap, helpers, `run.json`, arguments, clean environment), with a Blender executable (`--runner blender`) or a Python that has the `bpy` module (`--runner bpy`). Fresh scratch project per run; prints time to script start, script time, preview time, peak memory of the process tree. Needs `psutil`. |
| `bpy_entry.py` | Entry for the `bpy` route: imports `bpy`, factory settings, runs `bootstrap.py`. |
| `compare_glb.py` | How close two .glb files are (bytes / content / numeric / structure / different; triangle re-ordering counts as equal), or two preview PNGs (`--png`). Needs numpy, Pillow. |
| `compare_matrix.py` | Compares every .glb and preview between pairs of runs (`labelA:labelB`). |
| `matrix.sh` | Every runtime × every script, one at a time (paths at the top; `MOT` = a folder with the motion-pack .glbs). |
| `stress.blender.py` | A script touching modifiers, geometry nodes, a texture, shape keys, the builders, FBX/OBJ round trips, `save_blend`. |
| `reimport_check.blender.py` | Brings a model made elsewhere (passed with `--imports`) through Foliage's export checks and previews. |
| `lightweight/` | The Sculta and BoneDry inputs used for the comparison (crate, a body, a caped hero with clips, Foliage's skeleton with a retargeted motion-pack clip). |

Example (Windows, Git Bash):

```sh
T=<temp folder>
uv venv --python 3.13 $T/tools && uv pip install --python $T/tools/Scripts/python.exe psutil numpy pillow
uv venv --python 3.13 $T/bpy53 && uv pip install --python $T/bpy53/Scripts/python.exe bpy==5.3.1
$T/tools/Scripts/python.exe run_pipeline.py --label b525 --runner blender \
  --exe $T/blender-5.2.5-windows-x64/blender.exe --script ../../../src/main/blender/examples/crate.blender.py --out $T/runs
$T/tools/Scripts/python.exe run_pipeline.py --label bpy53 --runner bpy \
  --exe $T/bpy53/Scripts/python.exe --script ../../../src/main/blender/examples/crate.blender.py --out $T/runs
$T/tools/Scripts/python.exe compare_matrix.py $T/runs b525:bpy53
```
