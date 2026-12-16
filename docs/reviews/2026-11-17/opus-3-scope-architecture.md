# Foliage: scope, architecture, quality and missing fundamentals

Reviewer: opus-3 (scope and architecture). Date: 2026-11-17. Repo state: `master` at `0b7f014`, clean working tree. The "uncommitted" checkpoint, lock, export and tool-merge work is already committed in `0b7f014`.

## Verdict

Foliage is a well-engineered codebase built to the wrong shape. The core is good: a runtime that runs the same in the editor and in Play, live two-way scene sync, engine tools that go through the editor's undo path, a lock guard, a restore point for each Claude reply, and one-click export. Plain Claude in a terminal cannot do any of that, so the engine does beat "no engine". That core is about 60–70k of the roughly 246k non-test lines. Most of the rest is **content and editor features that compete with each other and with Claude itself**:

- four separate 2D art editors (about 48k lines);
- an experimental splat stack (21k lines) still wired into the core;
- a planning board where "nothing runs" (7k lines plus 5k characters of tool definitions sent every turn);
- three ways to make a 2D character, plus PixelLab as a fourth.

Meanwhile a finished game still cannot **save progress**, show a **title screen or pause menu** built without code, **pause itself** when exported, or run on **touch** devices. The editor itself has **no installer or packaging**, so it cannot reach users.

The code itself is disciplined:

- strict TypeScript with `noUncheckedIndexedAccess`;
- 30 `any`s in about 246k lines and zero TODOs;
- clean process layering;
- typecheck passes;
- 1,900 of 1,915 tests pass.

It was written at an unreviewable pace, though: about 278k lines in 5 days, with three commits of 54–73k insertions. The 52.8k lines of UI have **zero tests**. That UI is the "simple, effective UI for non-programmers", the very thing the vision depends on.

**Bottom line:** freeze features and cut or hide about 50k lines. Spend the next cycle on game fundamentals, packaging and UI tests. Otherwise one developer plus AI will drown in upkeep: every new engine feature already touches 7–9 places.

---

## 1. Numbers

| What | Value | Evidence |
|---|---|---|
| Tracked TS/TSX files | 1,417 (223 test files) | `git ls-files` |
| TS/TSX lines | 277,953 total; about 31k in tests | per-file `wc -l` |
| Non-test code by process | renderer 106,659 · shared 68,695 · runtime 53,976 · main 16,822 | same |
| UI (`.tsx`) | 236 files, 52,841 lines, **0 tests** | `vitest.config.ts` only includes `src/**/*.test.ts`, `environment: 'node'` |
| History | 10 commits, 2026-11-12 → 2026-11-16 | `git log` |
| Largest commits | 700698d +72,711 · b08fe01 +58,971 · 3d1f58d +54,387 · eecfe93 +34,148 · 2c5645e +31,568 | `git log --shortstat` |
| `npm test` | **1 failed**, 1,900 passed, 14 skipped (218 of 223 files passed, 4 skipped) in 33.9 s | see §4.11 |
| `npm run typecheck` | passes (exit 0) | |
| AI tool definitions per turn | 53 tools, **68,196 chars** (about 17k tokens); 50 tools / 66,267 chars with splats off | measured with `TOOL_SIZES=` on `src/main/agent/tool-budget.test.ts` |
| AI reference text kept in `.ts` files | about 268k chars (`agent-guide.ts` 43.9k, `pixel/reference.ts` 35.3k, `kit2d` topic 20.4k, `gameplay` topic 20.3k) | `wc -c` |

## 2. Feature inventory with cost and verdict

Lines are non-test TS/TSX, grouped by path keyword (first match wins, so buckets are approximate). "Tests" means test lines (test files).

| Feature | Code lines | Tests | Vision fit | Recommendation |
|---|---:|---|---|---|
| **Gaussian splats** (shared/splat, runtime/render/splats, runtime/splats, renderer/splats, main/splat incl. Brush/COLMAP downloads and World Labs) | **20,760** | 2,001 (10) | Scope creep | **Cut from the main build** (branch or plugin). Hiding it doesn't remove the cost: 53 non-splat files still mention splats, incl. `runtime/world.ts` (40 hits), `runtime/game.ts` (21), `viewport/engine/sceneSync.ts` (23), `ViewportEngine.ts` (19). |
| **Pixel Studio** (shared/pixel 12.6k, panels/pixel 7.1k, main/pixel sandbox) | **20,175** | 1,501 (12) | AI side is core-ish; the hand editor is scope creep | **Simplify.** Keep the `pixel_*` document format and AI tools. Cut the hand editor down to touch-up (recolor, erase, move, resize). An Aseprite clone doesn't serve "user moves, resizes, tweaks numbers". The 9 `pixel_*` tools also cost about 20k chars of every turn's context. |
| **Layered characters / rig editor** (shared/rig 5.7k, panels/character 6.3k, animator) | **13,428** | 1,441 (6) | Scope creep for the hand UI | **Hide behind Experimental** or simplify to "pick parts, pick animation set, tune speed". A posing stage plus a timeline with holds, easing and events (`Timeline.tsx` 972, `Stage.tsx` 825) is a pro animation tool. |
| **Terrain** (sculpt, paint, scatter, water, CDLOD, distant land) | **11,504** | 777 (7) | Nice-to-have (3D open worlds) | **Keep, freeze.** Good quality, but very deep (erosion, distant-land ring, 4 km worlds). No more features. |
| **Tile maps** | **10,053** | 562 (4) | Core for 2D | **Keep.** `tilemap/generate.ts` (989) and `tilemap/art` (2k, procedural art) are the fat; freeze them. |
| **3D-to-pixel bake** (shared/bake, renderer/bake, BakeScreen) | **7,639** | 748 (2) | Nice-to-have | **Simplify.** Keep `model_to_pixel_art` for the AI. The 800-line `BakeScreen.tsx` plus the guided "PixelFlow" is a fourth art editor. |
| **Sprite sheet editor** | **7,206** | 1,098 (8) | Needed (cut sheets) | **Merge** with Pixel Studio into one "Art" screen. |
| **Boards / Plan** | **7,277** | 1,001 (10) | Nice-to-have at best | **Simplify drastically.** README: "Nothing on a board runs." `BoardCanvas.tsx` alone is 1,332 lines, and 4 board tools cost 5,137 chars per turn. A `PLAN.md` checklist the AI reads would do 90% of it. |
| **Effects + weather** | **7,826** | 314 (3) | Core-ish (games need particles) | **Keep, freeze.** `effects/library.ts` 1,273 and `weather.ts` 906. Coverage is thin. |
| **Sound** (Web Audio mixer, about 70 synthesized built-ins, synth, recipes) | **6,601** | 346 (2) | Core (games need sound); the synth is a luxury | **Keep the mixer and file playback; freeze the synthesizer** (`synth.ts` 861, `library.ts` 738). |
| **Layered surfaces / decals** | **6,456** | 392 (3) | Nice-to-have | **Freeze.** A realistic layered material system (moss in crevices, wetness, 13 decals) is AAA look-dev, not a non-programmer need. |
| **World building** (placing, snapping, clipboard, viewport tools, reusable objects) | 6,591 (+1,335 shared/objects) | 180 (2) + 289 (3) | **Core** (this is "moving things by hand") | **Keep, invest in tests.** `world/viewport-tools.ts` (984) is the hand-control heart and has almost no tests. |
| **2D layers** (17 blend modes, 2D lighting, generated fills, 2D look) | **5,996** | 395 (2) | Nice-to-have | **Simplify.** Parallax plus lighting are core. 17 blend modes and retro screen effects are not. `compositor.ts` (1,410) is the 2nd-largest file. |
| **2D kit** (kit2d, item art) | 5,699 | 367 (1) | Core-ish (ready-made content) | **Keep.** |
| **Built-in behaviors** (31 in `runtime/builtin`) | 4,845 | 0 direct; covered by `gameplay-kit.test.ts`, `character*.test.ts` | **Core** (what Claude would rewrite each time) | **Keep.** Biggest value against plain Claude. Add direct tests per behavior. |
| **Learn / Make screen / guided flows** | 4,622 (+1,051 entries) | 428 (4) | Nice-to-have | **Simplify.** Make, Find answers, "?" sections, AI suggestions and "Yours to change" all overlap. Keep one surface (Find plus "?"). |
| **Sliders** | 4,474 | 488 (2) | **Core** (the vision says "sliders") | **Keep.** `renderer/src/sliders` (2,399 lines) has 0 tests. |
| **Controls / input rebinding (editor)** | 4,385 | 636 (3) | Core | **Keep.** |
| **Gameplay kit** (Health, Enemy brain, HUD, dialog, links) | 3,392 | 624 (3) | **Core** | **Keep.** Grow it toward the missing fundamentals (§3). |
| **Connections** (PixelLab, token store, download/land) | 3,070 | 512 (5) | Nice-to-have, optional | **Keep but freeze.** PixelLab is a fourth 2D-character route. |
| **3D models / hero3d / motion packs / 3D animator** | 3,061 + 1,013 + 6,745 | 790 + 101 + 1,205 | **Core for 3D** | **Keep.** The shipped CC0 packs and retargeting add real value. |
| **Agent host** (session, tools, checkpoints, locks, file checks) | 6,261 | 1,727 (18) | **Core** | **Keep.** Best-tested area. See §4 for performance and race issues. |
| **Engine RPC** | 2,829 | 505 (4) | **Core** | Keep. |
| **Export** (Windows/macOS/Linux Electron shell, web folder, icons, resedit) | 2,426 | 830 (7) | **Core** | Keep. See §3 for limits. |
| **Blender connection** (`run_blender`) | 1,831 | 723 (6) | Core-ish (the AI's best path to real 3D assets) | **Keep.** Small, well-tested, high value. |
| **3D look / moods / atmosphere** (shared/look, render/world) | about 3,300 | 329 (2) | Nice-to-have | Freeze. |
| **Viewport** (`viewport/engine`, sceneSync) | 9,003 | 741 (9) | Core | **Refactor** (§4.4). |
| **Inspector** | 5,909 | 322 (2) | Core | Keep; add UI tests. |
| **Shell / UI kit** | 6,317 / 5,386 | 280 / 86 | Core | Keep; `Gallery.tsx` (942 lines) is dev-only gallery weight. |

**Redundancy clusters (the real scope problem):**
- **2D art editors:** Pixel Studio, Sprite Sheet editor, Character (rig) editor and Bake screen. That is 20.2k + 7.2k + 13.4k + 7.6k ≈ **48k lines**, four screens, four undo histories.
- **Ways to get a 2D character:** built-in `sprout`, draw in Pixel Studio, layered rig, `character_from_image`, bake a 3D model, PixelLab. That is six routes, and the AI's guide has to explain all of them.
- **"Help" surfaces:** Make screen, Find answers, per-section "?", AI suggestions, "Yours to change by hand" line, guided flows (README lines 325–341).

## 3. Missing game fundamentals (ranked; each checked in `src/runtime`)

1. **Saving player progress: absent.**
   - The `Game` interface (`src/runtime/api.ts:874-960`) has no save or load.
   - The runtime's only storage use is the terrain texture cache (`src/runtime/terrain/ground-cache.ts:37`).
   - `game.inventory` is "kept for the whole run" in memory (`src/runtime/game.ts:420`).
   - The `Checkpoint` behavior only respawns within a session.
   - Every exported game forgets everything on quit.
   - *Fix:* `game.save(slot, data)` and `game.load(slot)`, backed by the export shell's userData and by localStorage on the web. Add a "Save point" gameplay behavior and an autosave option in the inspector.
2. **Menus and screens: absent.**
   - UI is a raw `HTMLElement` plus `addUI(html string)` (`api.ts:916`).
   - The gameplay UI admits it: "so a menu builder can grow from them" (`src/runtime/gameplay/ui.ts:14`).
   - There is no title screen, pause menu, settings menu, game-over or win screen, credits, or loading screen.
   - Worse for the vision: none of this can be **edited by hand**, because it is code only.
   - *Fix:* a `Screen` scene or behavior kit (title, pause, options with volume, controls and quality, game over), laid out with inspector fields and sliders.
3. **Pause in an exported game: missing.**
   - Pause exists only as a host message from the editor (`src/runtime/game.ts:668-675`), which also pauses sound.
   - The export README says that in exports "`Host` sends nothing".
   - Game code can only set `time.scale = 0` (`api.ts:834`), which leaves the sound system running.
   - *Fix:* public `game.pause()`, `game.resume()` and `game.paused`.
4. **Scene transitions and persistence across scenes: minimal.**
   - `loadScene` calls `effects.clear()` and `world.destroyAll()` with no transition (`game.ts:537-545`).
   - There is no fade or loading screen, and no way to keep an entity (the player, music) across scenes. Only `inventory` survives.
   - *Fix:* `loadScene(path, { transition, keep: [entities] })`.
5. **The editor can't be shipped.**
   - README line 473: "**Packaging** (no installer is configured yet)."
   - `package.json` has no electron-builder or forge, and nothing for signing or auto-update.
   - The export pipeline itself expects "electron-builder `extraResources`" for `game-runtime/` (`src/main/export/README.md`).
   - *Fix:* electron-builder config, NSIS/DMG, signing and an update channel. This blocks everything else.
6. **Touch and mobile: absent.**
   - Input listens only to keyboard, mouse, wheel and pointer-lock (`src/runtime/input.ts:653-661`). There are no touch or pointer handlers.
   - A web export exists but is unplayable on phones.
   - *Fix:* virtual stick and buttons mapped to actions in `controls.json`.
7. **Rebinding by players: absent.**
   - The Controls screen rebinds in the editor. The runtime `Input` has no rebind API (no `rebind` or `setBinding` in `input.ts`, `controls.ts`, `bindings.ts`), and settings only come from `controls.json`.
   - *Fix:* `input.rebind(action, binding)` plus a stock "Controls" options page.
8. **Localization: absent.** No locale or string tables. HUD, Talk and Sign text is literal.
9. **Graphics settings and low-end performance: partial.**
   - Quality low, medium or high exists and can be set (`runtime/sky-control.ts:17`).
   - Nothing detects hardware, adapts to frame rate, or exposes resolution scale to players.
   - The feature set (cascaded shadows, splats up to 6M, weather, SSAO, 2D compositor with 17 blend modes) leans toward high-end machines.
10. **Distribution limits.**
    - Exports build only for the OS you run on, unsigned (export README "Limits").
    - Each game ships a full Electron runtime.
    - No Steam, achievements or crash reporting.
    - Exported games block the network (`connect-src 'self' data: blob:` in `src/main/game/protocol.ts:32`). That's a deliberate choice, but it rules out leaderboards and online play.
11. **Accessibility: absent.** No subtitles or caption tracks, colour-blind options, text scaling or hold-to-toggle.
12. **Cutscenes and sequencing: absent.** Talk dialogs only. Nothing moves the camera or actors along a timed sequence.

What *is* covered well:
- an audio mix with groups, ducking and a limiter (`sound/api.ts:89`);
- gamepads with a layout per device (`input.ts:20-136`);
- action-based input;
- grid path finding for enemies;
- HUD and dialog;
- in-session checkpoints;
- export with icon and name.

## 4. Architecture and quality problems (ranked, each with a fix)

1. **Development pace makes review impossible.**
   - About 278k lines in 5 days, with commits of +72,711 / +58,971 / +54,387.
   - `git bisect` is useless at that granularity, and no one, human or AI, has reviewed these diffs as a whole.
   - *Fix:* one feature per commit, under about 2k lines each, with a short design note. Put a freeze on new areas until §3 is done.
2. **The product's UI has no tests.**
   - 236 `.tsx` files (52,841 lines) and zero component or end-to-end tests: vitest only runs `*.test.ts` in the `node` environment.
   - The hand-control core is untested apart from scripts: `world/viewport-tools.ts` (984), `sliders/store.ts` (746), `panels/inspector` (5.9k code, 322 test lines on pure models only).
   - Screenshot scripts exist (`scripts/shot.mjs`) but are not assertions in CI.
   - *Fix:* Playwright for Electron covering about 10 journeys: new project, AI turn (mocked agent), move/resize/undo, slider, Play, export.
3. **No linter, while the code is full of linter pragmas.**
   - There are 33 `eslint-disable` comments (29× `react-hooks/exhaustive-deps`), but ESLint isn't installed (`package.json`), so hook-dependency bugs go unchecked in 52k lines of React.
   - No CI config either (`.github/` absent).
   - *Fix:* ESLint with `react-hooks`, plus a CI workflow running `npm run verify`.
4. **`ViewportEngine.ts` is a god class.**
   - 2,866 lines, about 92 methods, 69 imports. Every feature (splats, terrain, tile maps, 2D layers, effects, surfaces) is wired in by hand.
   - `sceneSync.ts` (751) does the same for syncing.
   - *Fix:* each viewport feature registers through a plugin interface (`attach(scene)`, `sync(entity)`, `pick()`, `dispose()`).
5. **Feature tangling with no plugin seam.**
   - Splats are "hidden", but 53 non-splat files still reference them.
   - Adding any feature means touching, by hand:
     - the runtime component;
     - the viewport;
     - an inspector section;
     - an agent tool and its tool budget;
     - a reference topic and the guide;
     - Learn entries;
     - slider targets;
     - the export plan;
     - Find and Add items.
   - That is why the codebase grows 50k lines per commit.
   - *Fix:* a feature registry (component schema, viewport plugin, inspector section, tools, reference topic, learn entries, export rules). Then Experimental becomes "don't register", and a cut becomes deleting one folder.
6. **Many separate undo histories plus a file-level undo.**
   - At least 10 modules keep their own history: `store/scene.ts`, `terrain/store.ts`, `sliders/store.ts`, `world/library.ts`, `store/boards.ts`, `store/controls.ts`, `store/pixel.ts`, `store/rig.ts`, `panels/sprites/history.ts`, `BakeScreen.tsx`.
   - They are stitched together by a shared clock (`store/history-stamp.ts`).
   - On top of that sits a whole-project "Undo Claude's changes" built on content-addressed checkpoints (`main/agent/checkpoints.ts`, 583 lines).
   - Users face two undo models: Ctrl+Z in memory and a file restore. Their interaction (Ctrl+Z after restoring) is hard to reason about.
   - *Fix:* one history service with typed undo targets, and a clear UI rule on how Ctrl+Z and "Undo Claude's changes" relate.
7. **Two writers on one JSON file.**
   - The editor rewrites the whole scene 250 ms after each edit (`store/persistence.ts:18`) while Claude can Write, Edit or `sed` the same file. Last writer wins, recovered by "External change" undo steps (`persistence.ts:5-9`).
   - The new lock guard keeps the pre-command bytes of locked scenes and **puts them back whole** after a shell command touches a locked thing (`main/agent/shell-file-check.ts:114-138`), while holding editor file events.
   - So if the user edits that scene in the editor during a long shell command, the put-back also reverts the user's edits.
   - *Fix:* while the editor is open, route Claude's scene changes only through engine RPC (deny raw Write and Edit on `*.scene.json`), or compare against the editor's last write before putting back.
8. **Full project scans on every agent action.**
   - Each Bash or PowerShell call lists up to 50,000 entries before and after (`shell-file-check.ts:35`).
   - Each reply makes a whole-project checkpoint before and after: up to 100,000 files, 40 checkpoints and 2 GB per project in user data, files ≤64 MB (`checkpoints.ts:209-211`, `agent/index.ts:21,60`).
   - Terrain worlds (tile folders) and splats make this slow and disk-hungry, and the cost is invisible to users.
   - *Fix:* reuse the project watcher's change set instead of rescanning, show checkpoint disk use in Settings, and consider git (projects already get a `.gitignore`, `main/project/templates.ts:82`) instead of a home-made object store.
9. **Agent context tax.**
   - 68,196 chars of tool definitions (53 tools) plus about 13k chars of core prompt on every turn.
   - The budget test has been raised repeatedly (60k → 70k → 79k → 72k; comments in `tool-budget.test.ts:17-29`).
   - 2D-only tools (9 `pixel_*`, tile maps, bake) load in 3D projects and the reverse.
   - *Fix:* tool groups by project mode (2D/3D) and by enabled features, plus a `load_tools(group)` meta-tool.
10. **About 268k chars of AI reference text kept by hand inside `.ts` files.**
    - The text is checked in part by `guide-examples.test.ts`, but behaviour descriptions drift silently.
    - *Fix:* generate the parameter tables from behavior and component schemas, and keep only prose by hand.
11. **Flaky test.**
    - `src/main/project/service.test.ts:310` ("caps the returned tree at 5000 entries") timed out at its own 15 s limit in the full run (16.3 s).
    - It passes alone in 3.7 s. It writes 5,001 files and is sensitive to machine load (other reviewers' processes were running).
    - *Fix:* use the global 20 s timeout, or mock the file system.
12. **Dev-only weight in shipped code.** `components/ui/Gallery.tsx` (942 lines, reached via `#gallery`) and the `learn` previews add bundle size and upkeep. The dev seams themselves are stripped properly (`electron.vite.config.ts`).

**What's architecturally right (keep it this way):**
- Process layering is clean. `src/shared` imports nothing from runtime, renderer or main. `src/runtime` imports nothing from renderer or main. `src/main` imports neither. All checked by grep.
- The editor viewport reuses the runtime (138 `@runtime` imports), so editor and Play draw the same way.
- Almost no orphan files: only test-only helpers and entry points have no importers.
- Strict TS and very little `any`.
- The play page is sandboxed with its own origin and CSP.

## 5. Maintainability for one developer plus AI

- **Where the upkeep sits:**
  - the renderer (106.7k lines, half of it untested TSX);
  - the four art editors (about 48k);
  - splats (20.8k);
  - hand-kept AI reference prose (about 268k chars).
- **The cost of a change grows with the feature count.** Each engine capability exists in 7–9 places: runtime, viewport, inspector, tool, reference, guide, Learn, sliders, export. Each new feature adds to the cost of every future change.
- **The AI can write it but can't keep it consistent.** Without UI tests and a linter, regressions in hand control (the thing the user explicitly wants) will be caught by users, not by `npm test`.
- **Sustainable?** Only with a freeze plus cuts. At today's breadth, one person can keep it alive but not polished. Polish (feel, UI clarity, reliability) is exactly what decides "better than plain Claude" for non-programmers.

## Top 5 recommendations (in order)

1. **Freeze and cut.**
   - Move splats out of the main build into a branch or plugin (−20.8k lines and 53 touch points).
   - Shrink Boards to a markdown plan the AI reads (−7k lines, −5.1k chars per turn).
   - Merge Pixel Studio, Sprite Sheet editor, Character editor and Bake screen into one "Art" screen with touch-up-level hand tools, and keep the AI tools behind it.
   - Freeze terrain, surfaces, 2D layers, sound synth, effects and Learn at current scope.
2. **Build the missing game fundamentals as gameplay-kit pieces the user can edit by hand:**
   - save and load with slots;
   - `game.pause()`;
   - scene transitions with kept entities;
   - stock Title, Pause, Options (volume, controls rebinding, quality) and Game Over screens;
   - touch controls.

   These matter more to "ship a game" than any remaining feature.
3. **Make Foliage installable:** electron-builder config, installer, signing, auto-update, and the `extraResources` (engine, motion packs, `game-runtime/`) that export already assumes.
4. **Test where the product lives:**
   - Playwright-for-Electron journeys with a mocked agent;
   - ESLint with `react-hooks`;
   - CI running `npm run verify`;
   - a fix for the flaky `service.test.ts:310`.
5. **Introduce a feature registry and split `ViewportEngine.ts`.** Each feature then registers its component, viewport plugin, inspector section, tools, reference topic and Learn entries. Load AI tool groups per project mode to cut the 68k-char per-turn tool tax. Then "Experimental" and "cut" each become a one-line change.
