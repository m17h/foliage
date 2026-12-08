# Tuning: the project's own controls (sliders, switches, choices, colors, buttons)

Written 2026-12-08 from an Opus audit of `src/shared/sliders`, `src/renderer/src/sliders`,
`src/runtime/sliders`, the `sliders` agent tool and `engine_reference("sliders")`.

## Owner's goal
"A user can ask for a slider or toggle or control of some sort that is totally custom, that
Claude builds into Foliage in a specific section. Maybe they want to add a post-processing
filter, or have a slider for player run speed, and they can just get Claude to make it and
adjust it on the fly. We need to make sure that system really works well." Must look great,
be easy for non-developers, and work while playing and in the paused game (pause-edit, 4g).

## Decisions (lead, 2026-12-08)
- **The panel is called "Tuning"** in the interface (it holds sliders, switches, choices, colors
  and buttons, so "Sliders" undersold it). Find/Learn aliases: sliders, toggles, switches,
  controls, knobs, tweak. File format (`sliders.json`, `foliage.sliders`), the code API
  (`game.sliders`) and the agent tool name `sliders` stay, for compatibility; the tool's
  description and guide say "Tuning panel". Don't confuse with the existing **Controls** screen
  (input actions, Mod+6), which keeps its name.
- **Every-scene by default** for game-wide targets (see 1).
- **Custom screen filters are in scope** (the owner's own example), item 10.

## Audit summary
Solid core: number/switch/color/choice kinds work end to end; careful address validation with
helpful errors; one undo step per call; hand-edit rebasing; good reference examples. Gaps:
- Scene targets are pinned to the scene they were made in (`fillScenes`, `store.ts:~301`;
  runtime skips other scenes `runtime/sliders/index.ts:~274`), so "run speed" dies in level 2.
- Runtime ignores `effect.*` (read once at creation, `effects/runtime.ts`); `sound.*` works but
  throws a false warning and the throw aborts tag/all loops (`index.ts:~518`); `camera.orthoSize`
  not handled (`index.ts:~500`).
- `screen.*` (2D retro effects), `light2d`, `weather`, `indoor`, `sound` env sections fail when the
  scene lacks the section (defaults only for sky/fog/look: `address.ts:~308`, `apply.ts:~85`).
- No button kind; no toggle+strength; no custom filter API (game code has no frame access).
- Panel in Play: no max height (`SlidersPanel.tsx:~135`); keeps focus after drag so arrow keys
  move the slider not the player; ignores overlay zones (covers HUD); toolbar button hidden when
  no sliders exist.
- Inspector doesn't show params that follow a slider (`slider:` in specs isn't read by the renderer).
- `game.sliders.set` from code doesn't reach the panel. "Put back" ignores other scenes.
- Claude: param-name errors don't list real params; guide lacks examples for the characters'
  speed params (TopDown 0 = Automatic), bloom/vignette/screen effects, game-wide values, things
  that fight a slider; **no verify loop**.
- Tests missing for store, handlers, actions, panel, multi-scene, runtime effect/sound/camera.

## Plan (all items are in scope; 1–10 must-have)
1. **Every-scene targets** (L): `scene: "*"` (default for `tag:`/`behavior:`/`all:`/environment
   when Claude makes them; object-id targets stay pinned). Runtime applies them in any scene. Editor
   applies to the open scene and patches other scene files when a drag ends (not per tick). Bases keyed
   `scene#id`. Migration: existing pinned targets keep working as they are. Files:
   `src/shared/sliders/address.ts`, `apply.ts`, `src/renderer/src/sliders/store.ts`,
   `src/runtime/sliders/index.ts`, `src/renderer/src/sliders/driven.ts`.
2. **Runtime gaps** (M): live `effect` updates (rebuild/update `EffectImpl`), `sound` in place with
   no false warning, camera `orthoSize` and other camera fields, per-object try/catch so one failure
   never skips the rest. `src/runtime/sliders/index.ts`, `src/runtime/effects/runtime.ts`.
3. **Env sections without defaults** (S): `screen`, `light2d`, `weather`, `indoor`, `sound` get part
   defaults (both places) and are created by `applyToScene`.
4. **Panel during Play / paused** (S–M): max height with scroll; return focus to the game after a
   drag/switch/choice (`focusPlayFrame` in `src/renderer/src/play/frames.ts`); arrow keys never move
   a slider while playing unless the slider has focus by deliberate keyboard navigation; respect overlay
   zones (`use-zones.ts`) so it doesn't cover the game's HUD; works and redraws in the paused game.
5. **Toggle + strength** (M): number slider gains `toggle?: {on: boolean, offValue?: number}`; when off
   targets get the operand at `offValue` (default min). Same logic in `planSlider` (`shared/sliders/apply.ts`)
   and `SlidersImpl.value` (`runtime/sliders/index.ts`). Row: switch on the label line, track dimmed off.
6. **Claude reliability** (S–M): param-name errors list real params with labels; reference examples for
   the three characters' speeds (TopDown 0 = Automatic: a slider made from Automatic starts at a sensible
   real value, not 0), bloom/vignette/2D screen effects, game-wide values (`slider:` params, code-only
   sliders), "things that fight a slider"; a **verify loop** in the guide and the tool: after making a
   control, move it to each end with `values`, capture (`capture_viewport` / `play_game capture`), confirm a
   visible change, move back. Static warnings in the tool for transforms on physics bodies or objects moved
   by behaviors. `src/shared/sliders/apply.ts`, `reference.ts`, `src/renderer/src/sliders/handlers.ts`.
7. **Button kind** (M): `kind:'button'`, no targets, no saved value, no undo; full-width secondary button
   active while playing (and while paused: it runs on Continue or immediately? → runs immediately, the
   paused frame redraws); editor→game `{type:'slider-press', id}`; runtime `game.sliders.onPress(id, fn)`;
   reference examples ("Respawn player", "Spawn 10 enemies").
8. **Inspector shows params that follow a control** (S): driven mark, read-only, "Follows Run speed in
   Tuning" with a click that opens the panel at that row. `panels/inspector/ParamControl.tsx`.
9. **"Something keeps changing this" detection** (M): after applying, the game checks the value a frame
   later; if game code overwrote it, the panel row shows a small warning with the reason and the tool
   reports it to Claude so it can fix the code (e.g. read params live).
10. **Custom screen filters** (L): a public post-processing extension for game code and data:
    `filters/<name>.filter.json` (`foliage.filter`: GLSL fragment body with the engine's documented inputs
    `tDiffuse`, `uv`, `resolution`, `time`, plus declared uniforms with ranges) and
    `game.look.addFilter(id, {fragment, uniforms})`, drawn after the built-in look in both 3D and 2D, in
    the editor viewport and in Play identically, in a defined order. New slider target `filter:<id>`
    for `enabled` and `uniforms.<name>`. Compile errors are reported to the Console and to Claude with
    line numbers, and a failing filter is skipped, never a black screen. Agent: a small addition to an
    existing tool or a new compact one, within the tool budget; guide + reference with 2–3 example filters
    (e.g. CRT curve, pixelate, color halftone). The editor can list, enable/disable and reorder filters
    (Look section of the environment card).
11. **`game.sliders.set` reflected in the panel** (S–M) as a temporary "set by the game" value.
12. **Put back for other scenes**; undo during a drag kept separate from file changes (S).
13. **Tests** for all of the above plus `store.ts`, `handlers.ts`, `actions.ts`, and a UI scenario:
    make a control, drag it in Play, pause, see the frame redraw.

## Panel design
- **Entry points**: toolbar button always present (with a "+" badge when empty) and a shortcut (declare
  in `shell/shortcut-table.ts`); header has an always-visible "+" ("Ask the AI for a control") beside "…".
- **Empty state**: one line ("Sliders, switches and buttons for tuning your game"), three example chips
  that prefill the chat ("Player run speed", "Bloom on/off", "Fog amount"), one accent button.
- **Rows, simple first**: number: label left, value right (single click to type), full-width track below
  using the kit `Slider` (not a hand-rolled track), faint default tick, double-click track to reset;
  switch and color: one line, control on the right; choice: segmented (≤3 short) else dropdown;
  toggle+strength: switch on the label line, track dimmed when off; button: full-width secondary button.
- **Problems**: small warning icon + text, not color alone. Descriptions as tooltip.
- **Sections**: groups as collapsible sentence-case sections ("Player", "World", "Look", "Game"),
  remembered open state; Claude picks the group.
- **Depth** behind "…"/Edit: kind, mappings, curve, options, targets, plus an accent
  "Ask the AI to change this…". The editor popover should be able to change kind, mapping, curve and
  choice options, not only range.
- **Play and paused**: same panel, fits the view height, returns focus to the game. Optional per-control
  "Show while playing" star: in Play only starred controls show as a compact pill that expands on hover;
  while paused everything shows.
- Follow the UI kit README (`src/renderer/src/components/ui/**`): sentence case, kit components, words.
