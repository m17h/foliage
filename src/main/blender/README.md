# Blender (a program on this computer)

The agent makes 3D models with the user's own Blender through one engine tool,
`mcp__engine__run_blender`, without asking where Blender is or how to run it.
Blender appears in Settings → Connections under "On this computer".

| File | What it does |
| --- | --- |
| `detect.ts` | Finds installations (fake-able `DetectSystem`), verifies each with `--version`, picks the newest supported release |
| `version.ts` | Parses "Blender 4.5.3 LTS", compares, chooses (releases beat alpha/beta) |
| `system.ts` | The real `DetectSystem` (files, folders, running programs without a shell) |
| `service.ts` | Per-user settings (`blender.json` in user data), detection cache, cheap re-checks, the user's own installation |
| `run.ts` | One run end to end: validate, save the script, run, report files, facts and previews |
| `command.ts` | Blender's arguments and clean environment |
| `process.ts` | Child process: output cap, time limit, cancellation, whole-tree kill |
| `output.ts` | Readable output and Python errors pointing at the script's line |
| `outputs.ts` | Project snapshot, produced files, the replace-only-own-files manifest |
| `tool.ts`, `guide.ts`, `reference.ts` | The agent tools, the per-turn guide, the helper reference |
| `adapter.ts`, `index.ts` | Connections program adapter; Electron wiring and the `blender.run` / `blender.status` Engine RPC methods |
| `convert*.ts`, `converter.ts`, `lock.ts` | FBX / OBJ / Collada to .glb (see below) |
| `python/` | `convert.py` (model conversion), `bootstrap.py` (guard rails, scene, script, report), `foliage.py` (the helper; scripts also see it as `age`, its name before the rename to Foliage), `preview.py` (sheets and facts) |

## Detection

Windows: uninstall entries in the registry (HKLM, WOW6432Node, HKCU), every
folder under `Program Files\Blender Foundation` (and per-user
`%LOCALAPPDATA%\Programs`), Steam libraries (`libraryfolders.vdf`), the
Microsoft Store app alias, the `.blend` file association (its
`blender-launcher.exe` maps to `blender.exe`, which keeps its console output),
`PATH`. macOS: `/Applications` and `~/Applications` (any `Blender*.app`),
Spotlight (`mdfind` by bundle id), Steam, `PATH`. Linux: snap, flatpak (system
and user), `/usr/bin`, `/usr/local/bin`, extracted archives in `/opt`, `~` and
`~/Applications`, Steam, `PATH`. Duplicates (same real path) are verified once.

Each candidate runs `blender --version` (no window, no Python, no add-ons,
20 s limit). The newest supported release wins; an alpha or beta only when no
release is installed. Minimum: **4.2 LTS** (`--offline-mode`, the 4.1+ mesh
smoothing API, bone collections, per-action glTF clips; see `shared/blender.ts`).

The result is cached with the executable's size and modification time. Each use
re-checks those (no process); a changed file or a run that fails to start
triggers full detection. While Blender is missing, the agent's turn start looks
again at most every 30 s, so a fresh install is found by itself. A user-chosen
installation replaces detection until they go back to automatic. Nothing is
ever downloaded or installed, and the user's Blender settings are never read
or written.

## A run

`blender --background --factory-startup --offline-mode --disable-autoexec
-noaudio --python-exit-code 3 --python bootstrap.py -- run.json`, working
directory the project, with `BLENDER_USER_*` pointing at an empty engine-owned
profile, Python's user site and startup variables removed, temp files in the
run folder (`<tmp>/foliage/blender/runs/…`, pruned after a day).

`bootstrap.py` installs a Python audit hook before running anything else: no
network, no other programs, writes only to new files in the project (never
`foliage.project.json`, `.foliage/`, `.git/`, and their names from before the
rename to Foliage), to files this same script made
before (unchanged since), and to the run folder. This stops mistakes; it is
not a sandbox (C code inside Blender can still write anywhere, so the run also
compares the project before and after and reports unexpected changes). Then
it starts from an empty scene (or opens/imports the requested project files),
runs the script with `foliage`, `bpy`, `bmesh`, `math`, `random`, `Vector`,
`Euler`, `Matrix` already imported (compiled under the script's project path,
so tracebacks name its lines), re-imports every exported `.glb` into an empty
scene and renders previews with Cycles on the CPU (no GPU needed): a 2×2 sheet
(front, side, back, three-quarter) and 4 frames per clip (at most 4 clips),
plus facts (size in meters, base height, triangles, materials, textures,
bones, clips, file size).

Default time limit 120 s (5–600). The turn's abort signal and the MCP call's
signal both cancel; the whole process tree is killed (`taskkill /T` on
Windows, the process group elsewhere).

## Regenerating

`assets/models/sword.blender.py` makes `assets/models/sword.glb` (and
`sword.blend` with `foliage.save_blend()`). `.foliage/blender.json` records, per
script, the files it produced and their content hash. A run may replace a
file only if the same script made it and it is unchanged since; anything else
existing is never overwritten (export to a new name). A script file that
exists but wasn't written by a run is never replaced either.

## Converting FBX, OBJ and Collada files

The engine shows glTF only, so `.fbx`, `.obj` and `.dae` files in the open
project become a `.glb` beside them through the same Blender, with
`python/convert.py` (no agent script involved):

| File | What it does |
| --- | --- |
| `convert-plan.ts` | Pure planning: output name (`hero.glb`, or `hero.fbx.glb` when `hero.glb` exists and wasn't made from it), up to date or not (size and time, then content hash; an .obj's `.mtl` files count too), a `.glb` changed by hand is kept |
| `convert.ts` | One Blender run for a batch (at most 4 files): same arguments, clean environment and process handling as agent runs; results land in the run folder and are moved into the project after (hard link, so an existing file is never replaced unless it is this conversion's own) |
| `converter.ts` | The background queue: scans a project when it opens, follows the project watcher, waits for Blender, answers "Convert to glTF" and `describe_model` |
| `lock.ts` | One Blender at a time, shared with agent runs (memory, and an agent run's before/after look never sees a conversion's file) |

When: on project open (files never converted, or changed since) and when a
file is added or changed. A `.glb` the user deleted is not made again by
itself; "Convert again" (Assets) or `describe_model` does. Records live in
`.foliage/model-conversions.json` (path, sizes, times and hashes of the
source, its `.mtl` files and the `.glb`, the facts and notes), so reopening
or copying a project doesn't convert again.

In Blender: factory settings, the file's own axes and units (FBX), OBJ as Y
up / -Z forward, cameras and lights dropped, loose static meshes get their
transforms baked in, a model over 150 units across (with a believable size at
1/100) is read as centimeters and scaled to meters (and the reverse for tiny
ones), FBX clip names lose their `Armature|…|BaseLayer` wrapping, textures
not found beside the file are reported. Exported like `foliage.export_glb`
(+Y up, every action a clip, materials and textures embedded). An audit hook
allows writes only in the run folder and the empty profile, and no network
or other programs: the files are treated as untrusted data.

Blender missing: each file says "FBX models need Blender … Settings →
Connections" and converts by itself once Blender is found. The "Blender for
the agent" switch doesn't stop conversions (the user's own files, not the
agent's scripts).

Tested with Blender 4.5.3: a rigged FBX with two clips, an OBJ in
centimeters, a textured OBJ (.mtl + .png), an FBX with embedded texture, and a
rigged Collada file (Blender 5 removed Collada; such a file then reports
that). `FOLIAGE_BLENDER_LIVE=1 FOLIAGE_BLENDER_CONVERT=<folder> npx vitest run src/main/blender/live.test.ts -t convert`
converts every model file of a folder.

## Consent

Blender runs without asking in "Edit automatically" and "Full auto" (the
owner's call: the agent should never have to ask to use Blender). "Ask first"
is the mode where the user approves every action, so it asks for Blender runs
too ("Allow for this conversation" covers every later run in the thread).
Settings → Connections → Blender has "Ask before running Blender scripts"
(off by default) for anyone who wants it back: then "Edit automatically" asks
once per conversation; "Full auto" still never asks. The setting lives in the
user's `blender.json` (version 2; version 1's `allowWithoutAsking` is not
carried over, so existing users stop being asked too). The consent card shows
Blender's version, what the run makes, the script path, and the script on
demand.

## Checks

```sh
npx vitest run src/main/blender
FOLIAGE_BLENDER_LIVE=1 FOLIAGE_BLENDER_SCRIPTS=crate,forest,hero npx vitest run src/main/blender/live.test.ts
FOLIAGE_BLENDER_LIVE=1 FOLIAGE_BLENDER_INSTALLS=1 npx vitest run src/main/blender/live.test.ts -t installation
```

The live test reads scripts from `.shots/blender-live/scripts/<name>.py`.
macOS and Linux detection is tested with fakes only.
