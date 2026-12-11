# Blender for everyone: lightweight engines, headless Blender, bundling

Research with prototypes, 2026-12-10. Nothing in the product changed; prototypes are in
`scripts/research/headless-blender/` and are not wired into the app.

## In short

- **The "headless Blender for agents" the owner heard about is Sculta** (first called Forma,
  github.com/wrong-nebula/sculta, 8 days old, 17k stars), plus sister tools from the same author:
  **BoneDry** (rigging, cloth, animation), **Jolteon** (rendering), **Hullyeah** (mesh cleanup).
  They are real, tiny (1–2 MB) and very fast (0.2 s, 15–90 MB of memory against Blender's 1–10 s
  and 230–540 MB). **They are not as capable as Blender for what Foliage does, so they don't meet
  the bar.** Sculta drops image textures, UVs, vertex colors, skeletons and animation on import and
  exports none of them. Neither tool can run a single one of Claude's existing Blender scripts. No
  FBX import, no `.blend`, no geometry nodes. Both are a week old, written by one person, with
  self-reported benchmarks.
- **Blender itself, run headless, is the answer, and it reproduces today's results.** The same
  scripts (the owner's hero with motion packs and simulated cape, the forest kit, the crate, the
  simple hero, and a stress script with modifiers, geometry nodes, a texture, shape keys, the
  builders, FBX and OBJ round trips) gave **identical .glb files (float noise ≤ 2.4e-7 m) and
  identical-looking previews** with: portable Blender 4.5.17, 5.2.5 LTS and 5.3.1, the `bpy`
  Python module (4.5.17 and 5.3.1), and a trimmed CPU-only portable build. Blender 4.5 → 5.x
  changes only the order of animation channels (same values), small UV shifts on bevels and the
  PNG encoding of the palette texture.
- **Recommendation:** Foliage gets its own Blender. It's the official portable build of
  **Blender 5.2 LTS** (supported to July 2028), downloaded by Foliage the first time a 3D model is
  needed: about **390 MB download** (Windows zip; 346 MB macOS dmg), **656 MB on disk after Foliage
  removes the GPU-only and debug files** (Windows). It's checksum-pinned, resumable and offline
  afterwards. It runs exactly the way Foliage runs Blender today, and there's no Blender process
  when nothing is running. Users never need to know it is Blender: the composer chip goes, Claude
  just makes 3D models. Settings → 3D tools keeps "Use my own Blender" a click away. Not the `bpy`
  module: same results, but it needs a Python runtime too, has more moving parts and saves nothing.
  Not inside the installer: it would add ~400 MB for everyone, make Foliage the distributor of a GPL
  binary, and on macOS force re-signing Blender for notarization.

## 1. What exists

### Lightweight, agent-oriented engines (checked first, as the owner asked)

| Project | What it is | Status (2026-12-10) | License |
| --- | --- | --- | --- |
| **Sculta** (ex-Forma), wrong-nebula/sculta | Pure-Rust polyhedral CAD-style modeling engine with its own pipe language ("Sculta-Pipe"), CLI, WASM, MCP server, 4-view studio renderer | Created 2026-12-02, v0.4.6 (6 releases in 5 days), 17.4k stars, 1.4k forks, 213 open issues, one author. Native binaries for Linux only; Windows/macOS through npm `sculta-3d` (WASM on Node) or `cargo build` | GPL-3.0-or-later |
| **BoneDry**, wrong-nebula/bonedry | Pure-Rust rigging, skinning, cloth (XPBD), procedural animation, retargeting, glTF/USD/Godot/Spine export | Created 2026-12-04, v0.2.0, 93 stars; binaries for Windows, macOS (arm64 and x86_64), Linux; not code-signed | MIT |
| **Jolteon**, wrong-nebula/jolteon | Pure-Rust headless renderer (CPU, optional Metal/Vulkan) | Created 2026-12-04, no releases (build from source) | MIT |
| **Hullyeah**, wrong-nebula/hullyeah | Mesh conditioning, decimation, UV atlas, convex hulls | Created 2026-12-03, v0.4.0 | not stated (NOASSERTION) |
| `send2cloud/Blender4agent` | A fork of Sculta under a "headless Blender" name | 0 stars, not maintained | — |
| fake-bpy-module, bpy-bridge | Type stubs / a bridge to a running Blender: not a runtime | — | — |

A wide search found no other runtime that executes the Blender Python API without Blender, and no
official stripped "headless" Blender build (Blender's `WITH_HEADLESS` CMake option exists but there
are no official builds of it). The comparisons in Sculta's README ("953 MB, 1.3 s, 223 MB") are
consistent with what I measured for a Blender run without previews (below).

### Blender itself

| Option | Versions and platforms | Size |
| --- | --- | --- |
| Official portable build (zip / tar.xz / dmg), `download.blender.org/release` and mirrors, `.sha256` per release, HTTP range requests (resumable) | 5.2.5 LTS (2026-11-24; LTS to July 2028), 5.3.1 (2026-12-08). Windows x64 and arm64, macOS **arm64 only** (Intel Macs dropped in 5.0), Linux x64. 4.5.17 LTS still has macOS Intel | 5.2.5: Windows zip 406 MB → 916 MB on disk; macOS arm64 dmg 346 MB; Windows arm64 zip 274 MB |
| `bpy` on PyPI ("Blender as a Python module", official, GPL-3.0) | 5.1–5.3 need **Python 3.13 exactly** (cp313); 4.2–5.0 need Python 3.11. Wheels: Windows x64/arm64, macOS arm64 (5.3: macOS 13+), Linux x64; macOS x86_64 only up to 4.5 | 5.3.1 Windows wheel 356 MB → 684 MB installed (+ numpy etc.: 735 MB venv) + a Python runtime |
| Trimmed portable build (Foliage deletes debug symbols, GPU kernels, translations, pip/Cython after unpacking) | Same as the official build | 5.2.5 Windows: **656 MB** on disk (302 MB if re-zipped) |

What `bpy` lacks compared with the program: no window (irrelevant here), some command-line options
have no equivalent (`--threads`, `--log`), signal handlers aren't installed (no crash log), one
`.blend` at a time per process, it starts as if `--factory-startup` were given
([Blender as a Python Module](https://docs.blender.org/api/5.3/info_advanced_blender_as_bpy.html)).
None of that matters for Foliage's runs, but it does need a matching CPython that Foliage would have
to ship and keep in step.

## 2. Same results? (measured on this Windows PC)

### Setup

`scripts/research/headless-blender/run_pipeline.py` runs a script exactly like
`src/main/blender/run.ts`: the same `bootstrap.py`, `foliage.py`, `builders.py`, `preview.py`, the
same `run.json`, arguments and clean environment, a fresh scratch project per run. It measures time
to script start, script time, preview time and peak memory of the whole process tree. For the `bpy`
module, `bpy_entry.py` imports `bpy`, applies factory settings and runs the same bootstrap.
`compare_glb.py` compares .glb files: byte-identical, identical apart from the exporter's version
string, numerically equal (≤ 1e-5), or structurally different. It treats a re-ordering of the same
triangles as equal (see "run to run" below). Previews are compared pixel by pixel.

Scripts:

| Script | What it covers |
| --- | --- |
| `crate` (src/main/blender/examples) | boxes with bevels, join, materials |
| `forest` | palette texture, several models from one script |
| `simple_hero` (examples/hero) | `foliage.humanoid`, binding, Idle/Walk clips |
| `owner_hero` (newtest's `hero.blender.py`, **read only**, copied) | imports the two motion-pack .glbs, retargets 12 clips with slotted actions, Python-simulated cape baked into bones, 14 meshes, 2088 animation channels |
| `stress` (new) | bevel, exact boolean, subdivision, mirror, solidify, array, geometry nodes, a 16 px image texture with closest filtering, smart UV project, shape keys with an animated value, `character()` with armour/helmet/sword/shield/cloak, `building()`, `tree()`, FBX export with baked animation and re-import, OBJ export and re-import, `save_blend()` |

### Results: outputs

| Pair | crate | forest | simple hero | owner hero | stress |
| --- | --- | --- | --- | --- | --- |
| Same program twice (5.3.1) | ≤ 6e-8 | bytes | ≤ 6e-8 | ≤ 6e-8 | ≤ 1.2e-7 |
| **Portable 4.5.17 vs `bpy` 4.5.17** | ≤ 1.8e-7 | bytes | ≤ 2.4e-7 | ≤ 1.2e-7 | ≤ 1.8e-7 |
| **Portable 5.3.1 vs `bpy` 5.3.1** | ≤ 6e-8 | bytes | ≤ 6e-8 | ≤ 6e-8 | ≤ 1.2e-7 |
| **Portable 5.3.1 vs trimmed 5.3.1** | ≤ 6e-8 | bytes | bytes | ≤ 6e-8 | ≤ 3e-8 |
| **Portable 5.2.5 LTS vs trimmed 5.2.5** | ≤ 6e-8 | bytes | ≤ 6e-8 | ≤ 3e-8 | ≤ 6e-8 |
| 5.2.5 vs 5.3.1 | ≤ 6e-8 | texture PNG bytes | same content | ≤ 6e-8 | one mesh name |
| Installed 4.5.3 vs portable 4.5.17 | ≤ 1.2e-7 | same content | ≤ 2.4e-7 | ≤ 1.8e-7 | ≤ 1.8e-7 |
| Installed 4.5.3 vs 5.x | UVs on bevels move up to 0.016 | palette PNG re-encoded (same pixels in renders) | channel order | channel order; values identical | channel order, UVs, mesh naming |

(Numbers are the largest difference of any value in any accessor, in meters for positions;
"bytes" = byte-identical files.)

- **Run to run, even the same program isn't byte-identical** for skinned or morphed meshes:
  Blender's glTF exporter writes their triangles in a different order each run (same triangles).
  Everything else is equal to float noise. So "identical" here means identical up to what Blender
  itself repeats.
- **Previews:** in every pair, no preview pixel differs by more than 16/255 (worst 0.001 % of pixels,
  4.5 vs 5.x). Cycles' noise makes them not byte-equal.
- **4.5 → 5.x**, checked channel by channel for the owner's hero: all 2088 channels exist in both,
  with the same key counts and the same values (quaternion sign aware). Only their order in the file
  differs. Vertex counts and bounding boxes are equal. Collada import is gone in 5.x, which
  `convert.py` already handles.
- **The bundled-Blender owner hero** (5.3.1 portable) renders exactly like the one in newtest.

### Results: time and memory (seconds and peak MB of the process tree, previews included)

| Runtime | crate | forest | simple hero | owner hero | stress | startup to script (median) |
| --- | --- | --- | --- | --- | --- | --- |
| Installed 4.5.3 | 2.0 / 382 | 4.5 / 400 | 3.3 / 393 | 9.1 / 476 | 6.8 / 444 | 0.32 s |
| Portable 4.5.17 | 2.7 / 397 | 5.5 / 400 | 3.3 / 406 | 9.8 / 487 | 7.5 / 443 | 0.69 s (first runs) |
| Portable 5.3.1 | 3.1 / 440 | 5.9 / 432 | 3.4 / 452 | 9.0 / 541 | 7.0 / 477 | 0.75 s (first runs) |
| Portable 5.3.1, 2nd pass | 2.1 / 426 | 4.9 / 432 | 3.5 / 451 | 10.2 / 542 | 7.5 / 474 | 0.39 s |
| Trimmed 5.3.1 | 3.3 / 440 | 4.7 / 434 | 3.3 / 451 | 11.2 / 541 | 6.9 / 496 | 0.39 s |
| Portable 5.2.5 LTS | 3.3 / 446 | 6.6 / 439 | 3.5 / 445 | 9.1 / 541 | 7.1 / 475 | 0.46 s |
| `bpy` 4.5.17 | 2.7 / 380 | 4.7 / 375 | 3.3 / 377 | 8.9 / 427 | 7.1 / 395 | 0.53 s |
| `bpy` 5.3.1 | 2.1 / 406 | 5.4 / 408 | 3.5 / 406 | 11.7 / 464 | 8.7 / 430 | 0.69 s |
| Sculta (WASM on Node), crate only | 0.23 / 92 | — | — | — | — | — |
| BoneDry (native), hero with cape and 3 clips | 0.16 / 15 | — | — | — | — | — |

- Without previews a Blender run is **1.0–1.4 s and ~235 MB** (trimmed 5.2.5 and `bpy` 5.3.1 alike,
  crate). Most of the time and memory goes into the Cycles preview sheets Claude looks at.
- The first runs after unpacking take 1–2 s longer (Windows Defender scans the new files once).
- `bpy` uses 10–15 % less memory and is no faster.
- Blender is a separate process per run: **nothing stays in memory between runs**, and `lock.ts`
  already keeps it to one at a time.
- An exit crash I first saw with `bpy` 4.5 came from my entry script ending with `os._exit()`; with a
  normal exit both `bpy` versions end cleanly. It's a reminder that the module route has its own
  sharp edges.

### The lightweight engines against the same jobs

| What Foliage needs | Sculta | BoneDry | Blender (any route above) |
| --- | --- | --- | --- |
| Run Claude's existing `.blender.py` scripts (every project so far, `foliage` helper, builders) | no (own language) | no (own language) | yes, identical results |
| Primitives, bevel, booleans, subdivision, mirror, array, solidify, lathe/loft | yes, strong (watertight CAD kernel) | primitive parts only | yes |
| Free-form meshes (bmesh, arbitrary vertices and faces), geometry nodes | partial (`sheet`, `loft`); no node system | no | yes |
| Image textures, painted/palette textures, UVs, vertex colors | **no**: solid PBR colors only; imported UVs dropped; LSCM unwrap without images | no | yes |
| Skeleton with Foliage's bone names | no | yes (I built it with `bone(...)`) but **no bone roll**: rest orientations differ from the motion packs (e.g. `upperarm_l` (−0.01, 0, −0.71, 0.71) vs (0.18, 0.68, −0.18, 0.68)), so library clips go through the runtime retargeter instead of playing as made | yes, same as the packs |
| Skinning | no | yes (automatic voxel/CoR weights) | yes (Claude's rigid binding or weights) |
| Clips | no | procedural (walk, run, idle, slash…) and one retargeted clip per call from a .glb; I got a plausible Idle from the motion pack | yes, any keyframes; the owner hero bakes 12 pack clips |
| Cloth | no | yes (as morph targets) | yes (the hero bakes it into bones) |
| glTF export with skins and several clips | geometry only | yes (checked: 16 joints, 3 clips, morph cape; imports into Blender and passes Foliage's checks) | yes |
| FBX / OBJ / Collada → glTF (Foliage's conversion) | OBJ/STL/GLB geometry only | GLB/BVH | FBX, OBJ (Collada until 4.5) |
| `.blend` save/open | export only, through a Blender bridge (needs Blender) | no | yes |
| Previews | 4-view studio PNG in ms | 8-frame contact sheet | Foliage's Cycles sheets and facts |
| Character quality reached in a test | crate: as good as Blender's. Character: CAD-like parts | a clay mannequin; a Sculta body skinned with a plausible retargeted idle | the owner's hero |

**Verdict:** Sculta is a genuinely good fast tool for hard-surface props, and BoneDry is
surprisingly broad. Together they still miss textures, UVs, FBX, free-form modeling and every
existing script, and they're a week old. Switching would make Claude's models worse and break
existing projects, against the owner's rules (quality first, never lose work). They aren't
"fully capable as Blender". Worth checking again in 6 months: watch for image textures and UVs in
Sculta, FBX import, stable releases from more than one maintainer, and signed Windows/macOS
binaries.

### Not tested here, and how to check

- **macOS** (no Mac available): run the same harness on an Apple Silicon Mac (Blender 5.2.5 arm64
  dmg, copied out with `hdiutil attach -nobrowse -readonly` + `ditto`) and on an Intel Mac (4.5.17
  x64 dmg): `python run_pipeline.py --runner blender --exe …/Blender.app/Contents/MacOS/Blender`,
  then `compare_matrix.py` against the Windows outputs. Also check that an app copied out of the
  dmg by Foliage (no quarantine flag) starts without a Gatekeeper prompt, and that its signature
  still verifies (`codesign --verify --deep`). On macOS, files must not be deleted from the signed
  bundle (that breaks its seal), so there is no trimming on Mac.
- Windows arm64 and Linux builds: not run (same harness).
- Sculta's native binary on Windows (only WASM tested; Linux-only binaries are published).

## 3. How to ship it

| | Inside the installer | **One-click download on first need (recommended)** |
| --- | --- | --- |
| Download for everyone | +~300–400 MB on every Foliage download, needed or not | only people who make 3D models; ~390 MB once (18 s at this PC's speed; ~65 s at 50 Mbit/s; ~5.5 min at 10 Mbit/s) |
| Disk | +656 MB (Win, trimmed) for everyone | same, only when used |
| Legal | Foliage conveys a GPL binary: license text + source offer next to it (GPLv3 §6) | Blender Foundation's mirrors deliver it to the user; Foliage still shows the license and source link (courtesy, and needed if Foliage ever hosts a copy) |
| macOS | Blender inside Foliage.app must be re-signed with Foliage's Developer ID, hardened runtime and Blender's JIT/library-validation entitlements before notarization | Blender.app keeps Blender Foundation's own signature and notarization; stored under Application Support |
| Updates | tied to Foliage releases | Foliage pins a version + checksum per release, fetches the new one in the background, swaps only after verification |
| Offline | works offline from the start | works offline after the first download; "Download now" in Settings for people who know they'll be offline |

**Details for the download** (`app.getPath('userData')/blender/<version>/`):
- Pinned per platform in Foliage's code: version, file name, size, **SHA-256 kept in Foliage**
  (not just fetched next to the file), mirror list (download.blender.org, then official mirrors;
  all support range requests, so a `.part` file resumes).
- Windows: unzip with the built-in `tar.exe` (Windows 10+) or a small permissive zip library, then
  delete the trim list (`blender.pdb`, `5.2/scripts/addons_core/cycles/lib` GPU kernels,
  `5.2/datafiles/locale`, `OpenImageDenoise_device_{hip,cuda,sycl}.dll`, `pip`, `Cython`; **not**
  `cycles_kernel_oneapi_aot.dll`, which blender.exe needs to start). `blender.exe` keeps Blender
  Foundation's Authenticode signature (verified "Valid"). Node/Electron downloads carry no
  Mark-of-the-Web, so SmartScreen doesn't prompt; Defender scans the files once (first runs ~1–2 s
  slower).
- macOS: `hdiutil attach -nobrowse -readonly -mountpoint <tmp>`, `ditto Blender.app`, detach; no
  trimming; Intel Macs get 4.5.17 LTS (supported to about mid-2027; scripts verified on 4.5).
- Verify with `blender --version` (the existing `verify()`), then rename into place atomically;
  keep the previous version until the new one has run once.
- Progress, pause/cancel, and a plain error with "Try again" on a checksum mismatch, a full disk or
  no network.

**Which Blender wins.** The built-in one, by default, for everyone new: same results on every
machine, one API version for Claude's guide, updates Foliage has tested. People who choose their
own in Settings keep it (any supported install, 4.2+). **Existing users** who already have Blender
keep using it after the update (the migration records their current choice), and Settings offers
the built-in one. A per-script record of the Blender version that made each model
(`.foliage/blender.json`) lets Foliage explain small differences after a version change.

**Resource use, kept low.** A separate process only while running (0 MB idle); one run at a time
(`lock.ts`); the trimmed install (−260 MB disk on Windows); previews only when Claude asks for them
(already `previews: false`). A long-lived Blender server would save ~0.4 s per run but hold ~230 MB
all the time: not worth it.

## 4. License

- **Blender** is GNU GPL "version 2 of the License, or (at your option) any later version"; the
  binaries include libraries that are compatible with GPL 3 or later, so a binary is effectively
  distributed under GPLv3 (`copyright.txt` in every Blender download; license texts in `license/`).
  Blender's position: "The work you create with Blender is your sole property" (models made are the
  user's) ([blender.org/about/license](https://www.blender.org/about/license/)).
- **Foliage's own code stays non-GPL** as long as it talks to Blender only as a separate program:
  start it with arguments, exchange files, read its output. GPLv3 §5 ("aggregate"): "Inclusion of a
  covered work in an aggregate does not cause this License to apply to the other parts of the
  aggregate." The FSF FAQ treats command-line arguments, pipes and plain fork/exec as communication
  between separate programs (GPL FAQ: MereAggregation, GPLPlugins; gnu.org refused the automated
  fetch, so I read the wording in quoted copies and the license text bundled with Blender). That's
  exactly how Foliage runs Blender today and would keep running the built-in one.
- **Foliage's Python helpers** (`src/main/blender/python/*.py`) run *inside* Blender and call the
  Blender Python API. Blender says such scripts, when published, have to be under a GPL-compatible
  license ([blender.org FAQ](https://www.blender.org/support/faq/); the Extensions platform requires
  GPL-3.0-or-later for add-ons:
  [Extension licenses](https://docs.blender.org/manual/en/dev/extensions/licenses.html)). Foliage
  already ships these files, with or without bundling. **Action: mark them
  `SPDX-License-Identifier: GPL-3.0-or-later` (or GPL-2.0-or-later) and list them as such in the
  app's licenses page.** They stay separate files and don't pull Foliage's TypeScript under the GPL.
- **The `bpy` module route** puts Blender into a Python process Foliage would ship and start;
  Foliage's helpers inside it are covered as above. CPython itself is PSF-licensed
  (GPL-compatible). Nothing extra for Foliage's Electron code, but Foliage would then convey the
  wheel itself (GPLv3 §6 applies).
- **When Foliage conveys Blender** (installer, or its own download host): GPLv3 §6(d) lets the
  source sit "on a different server (operated by you or a third party) … provided you maintain
  clear directions next to the object code saying where to find the Corresponding Source". For an
  unmodified official build that is the matching official source tarball
  (`download.blender.org/source/blender-5.2.5.tar.xz`, present on the mirrors). Trimming files
  after download is done on the user's machine and doesn't change what was conveyed. If Foliage
  ever hosted a *trimmed* zip, keep the build unmodified apart from removed files, and still point
  to that tarball plus the trim list.
- **Downloading from blender.org on the user's behalf**: the Blender Foundation conveys the program
  to the user; Foliage doesn't distribute it. Still show the license, because it's right and cheap.
- **Show the user** (Settings → 3D tools → "About Blender" and the app's open-source licenses page):
  "Foliage makes 3D models with Blender, free and open-source software by the Blender Foundation,
  licensed under the GNU GPL. Its source code: blender.org/download/source. The models you make are
  yours." With the full GPL text and Blender's `license/license.md` (third-party libraries).
- **The lightweight engines:** Sculta is GPL-3.0-or-later. Loading its WASM inside Foliage's own
  Electron process would combine it with Foliage's code; running it as a separate program would
  not. BoneDry and Jolteon are MIT; Hullyeah states no license.

## 5. Recommendation and plan

**Ship Blender 5.2 LTS as Foliage's own 3D tool, downloaded on first need, official portable build,
trimmed on Windows, used exactly like today's Blender.** It is the only option that keeps every
result Claude has produced (proven identical), handles textures, rigs, clips, cloth, FBX and
`.blend`, and costs nothing while idle.

### What users see and read, per outcome

**A. Built-in Blender (this recommendation).**
- The composer's Blender chip goes. Making 3D models simply works; the first time, the chat shows
  one progress row: "Getting Foliage's 3D tools ready: 390 MB, once (about a minute)" with Cancel.
  Claude's turn waits for it, and FBX/OBJ conversion in Assets says the same and continues by itself.
- Words in the product: "3D tools" and "3D models", not "Blender", except in Settings and the licenses.
- Settings → **3D tools** (replaces the Blender card under Connections → On this computer):
  - Simple: "3D tools: ready (Blender 5.2 LTS, built in) · 656 MB" with **Download now** /
    **Remove** depending on state, and the download progress when running.
  - More: **Use my own Blender** (detected installations listed, or "Choose…"; any 4.2+), **Back to
    built-in**, **Ask before running 3D scripts** (the existing consent setting), "Let Claude make 3D
    models" (the existing on/off), "About Blender and its license".
- Claude's guide (`guide.ts`): one "3D models" section: "Make 3D models with
  `mcp__engine__run_blender` (Blender 5.2 LTS API). If the 3D tools are still downloading, the tool
  waits; never ask the user to install anything." The "not installed: tell them to install Blender
  from blender.org" text goes. The "turned off" and "broken" states stay, in plain words pointing
  at Settings → 3D tools.

**B. If a lightweight engine had won** (not the case now): the same, with every mention of Blender
gone from the product. Settings → 3D tools → More → "Use Blender for scripts" for people who want
it. Claude's guide would teach the new language and keep Blender for converting old scripts.

**C. If nothing were good enough to ship** (the fallback): bundle Blender anyway (A) is better than
asking people to install it. If the owner still prefers not to: the chip stays; the "Blender not
found" card gets one button, "Get Blender (free)", which opens blender.org's download page; Foliage
finds it by itself afterwards (it already does, within 30 s). The guide keeps today's wording.

### Implementation (for BUILD-PLAN; not started)

1. `src/shared/blender.ts`: a pinned table per platform/arch (version, URL path, size, SHA-256,
   trim list); a new `'built-in'` source; choice `'built-in' | 'automatic' | <path>`.
2. `src/main/blender/managed.ts` (new): download (range resume, mirrors, checksum), unpack
   (Windows zip, macOS dmg), trim, verify, atomic install, prune old versions, progress events;
   all behind a fake-able system like `DetectSystem`.
3. `service.ts`: resolution order (user's choice, else built-in; existing users migrated to keep
   their installed Blender); status `downloading` with progress; `blender.json` version 3.
4. `tool.ts` / `run.ts` / `converter.ts`: wait for an ongoing or needed download instead of failing;
   the run's time limit starts after it.
5. `index.ts`, `shared/engine-rpc.ts`, `shared/ipc.ts`: download/cancel/remove RPCs and progress.
6. UI: `panels/connections/ProgramCard.tsx` → a "3D tools" settings section; remove Blender from
   `ConnectionsChip`; wording in `PermissionCard.tsx`, `ConvertModelBar.tsx`, `lib/model-conversions.ts`,
   `learn/entries/core.ts`, `learn/flows/PixelFlow.tsx`, `CommandPalette.tsx`; licenses page.
7. `guide.ts` and `shared/agent-guide.ts`: the new section; drop "install Blender".
8. `python/*.py`: SPDX GPL headers.
9. Tests: unit (resume, checksum mismatch, mirror fallback, disk full, cancel, offline, migration,
   resolution order, guide text per state); live (`FOLIAGE_BLENDER_LIVE=1` with the built-in
   install); a UI scenario (first 3D request on a clean profile → progress → model); and this
   research matrix (`run_pipeline.py` + `compare_glb.py`) as the check before bumping the pinned
   version: every demo and template script must stay identical up to float noise.

### Risks

- **Download size** on slow or metered connections (390 MB): mitigated by "Download now" in
  Settings, resume and clear progress; an offline installer variant can come later (no new
  installers until the owner asks).
- **macOS untested here**: the dmg route, Gatekeeper behaviour of a copied notarized app and the
  arm64 numbers need a Mac run before release. Intel Macs depend on 4.5 LTS until it ends (~mid-2027).
- **Version changes** alter small details (channel order, bevel UVs, texture bytes) when a model is
  regenerated on a new Blender. Pinning plus the matrix check keeps this deliberate.
- **Disk**: 656 MB (Windows, measured); macOS untrimmed, not measured (likely near the Windows
  untrimmed 916 MB); shown in Settings with Remove.
- **Antivirus**: unsigned DLLs inside Blender; Defender scanned them once without complaint here;
  other products could quarantine; a clear error plus "Use my own Blender" covers it.
- **Mirrors/Cloudflare**: `download.blender.org` answered automated requests with a challenge
  (403) today; the official mirrors worked. Keep several mirrors and pin checksums.
- **The lightweight engines** move fast; re-evaluate in mid-2027 against the table above.

## Sources

- Sculta: [github.com/wrong-nebula/sculta](https://github.com/wrong-nebula/sculta) (README; format
  matrix in `docs/reference/language-and-formats.md`: "Image textures … Dropped / Not exported";
  "Skeletons, skin weights, morph targets, animations … Dropped / Not exported"; ROADMAP: rigging
  and animation out of core scope), npm `sculta-3d` 0.4.6
- BoneDry: [github.com/wrong-nebula/bonedry](https://github.com/wrong-nebula/bonedry) (README,
  SKILL.md, examples), release v0.2.0 (SHA256SUMS verified); Jolteon
  [github.com/wrong-nebula/jolteon](https://github.com/wrong-nebula/jolteon); Hullyeah
  [github.com/wrong-nebula/hullyeah](https://github.com/wrong-nebula/hullyeah)
- Coverage of Forma/Sculta: [codesource.io](https://codesource.io/blog/forma-architecture-pure-rust-headless-3d-engine-ai-agents),
  [asadwebs.com ("Claims, Checked")](https://asadwebs.com/blog/forma-rust-blender-rewrite-ai-agents),
  [3druck.com](https://3druck.com/en/programs/formas-new-tool-is-intended-to-save-ai-agents-from-having-to-use-blender-for-3d-modeling-29166576/)
- Blender releases and checksums: download.blender.org/release (mirrors
  ftp.nluug.nl/pub/graphics/blender/release, mirrors.ocf.berkeley.edu/blender/release); 5.2.5
  Windows x64 zip SHA-256 `1fad54a6…bb29a`, macOS arm64 dmg `3703b832…fbdf4`
- [Blender 5.2 LTS](https://www.blender.org/releases/5-2/) (released 2026-07-14, supported to July 2028)
- [Removal of macOS Intel builds in Blender 5.0](https://devtalk.blender.org/t/deprecation-and-removal-of-macos-intel-builds-in-blender-5-0/38835)
- [bpy on PyPI](https://pypi.org/project/bpy/) (versions, wheels, Python requirement, sizes from the JSON API)
- [Blender as a Python Module](https://docs.blender.org/api/5.3/info_advanced_blender_as_bpy.html)
- [Blender license](https://www.blender.org/about/license/), [Blender FAQ](https://www.blender.org/support/faq/),
  [Extension licenses](https://docs.blender.org/manual/en/dev/extensions/licenses.html)
- GNU GPL v3 §5 and §6 (text in Blender's `license/spdx/GPL-3.0-or-later.txt`);
  [GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html) (MereAggregation, GPLPlugins)
- blender.org, docs.blender.org and gnu.org answered automated requests with a challenge (403)
  today, so their wording here comes from search excerpts of those pages and from the license
  files inside the Blender download; quotes from GPLv3 are from that bundled text.

## Reproducing

`scripts/research/headless-blender/README.md`.
