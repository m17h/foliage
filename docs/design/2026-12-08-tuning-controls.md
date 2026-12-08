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

## Implementation notes (2026-12-08, branch wt/tuning)

All items 1–13 and the panel design are in. What was built, where, and the calls made on the way.

**Name.** Every user-visible "Sliders" is "Tuning" (panel title and aria label, pill, toolbar
tooltip, View menu, Find, Learn, the kit README's words). The command id `view.sliders`, the file
(`sliders.json`, `foliage.sliders`), `game.sliders` and the tool name `sliders` stay. Find aliases:
sliders, toggles, switches, controls, knobs, tweak (CommandPalette keywords + Learn synonyms and
entries). The Controls screen is untouched. Shortcut: Mod+7 (a command key, shown in the View menu
and the toolbar tooltip).

1. **Every-scene targets.** `scene: "*"` (`EVERY_SCENE`). `fillScenes(doc, everyScene)` gives
   tag/behavior/all/environment targets of sliders the AI makes (the tool, or sliders.json written
   from outside) `"*"`; object targets, targets given a scene, and everything made by hand stay
   pinned. Bases of `"*"` targets are a record keyed `"<scene>#<match>"` (`baseKeyFor`; environment:
   `"<scene>#"`); pinned targets keep their old single/record bases, so old files read and write
   byte-identical (test). Editor: the open scene now, other scene files when a gesture ends (a queue,
   one slider after another, each with the slider as it is then; bases recorded meanwhile are merged
   into later commits by `keepBases`), and a scene opened later takes the values
   (`applyEverySceneTargets`). The scene list comes from the project tree and the file watcher (asking
   the main process for the tree on every move could stall behind other work). Runtime: `"*"` targets
   apply on every scene start (from that scene's own values).
2. **Runtime gaps.** `effect.*` → `EffectPlayback.apply`; `sound.*` changes the component in place
   (no `setData`, no false warning); camera fields refit the view through `host.cameraChanged` (zoom
   / orthoSize, pixels per unit...); one object failing never skips the others (per-object try).
3. **Environment parts.** `ENV_PART_DEFAULTS` (address.ts, used by apply.ts too) covers sky, fog,
   look, indoor, weather, sound, screen, light2d. Scene sound is created silent (automatic off,
   ambience none). Whole-number fields (screen colors, light bands) are rounded (`FieldInfo.int`).
   Note: creating `light2d` switches that scene to 2D light units (as setting it in the Look does).
4. **Panel in Play / paused.** Same placement code (overlay zones) in Play and while paused, it
   registers its zone in both, fits the view's height and scrolls. After every pointer gesture while
   the game runs, focus goes back to the game frame (`giveBackFocus`), so arrow keys move the player;
   keyboard use of the panel keeps focus. While the game runs and the pointer is elsewhere the panel
   is at 55% opacity (the game and its HUD show through); starred controls ("Show while playing",
   `inPlay`) make it a pill in Play that opens on hover. The game's HTML HUD position is not known
   to the editor; the corner, the fade and the pill are how it stays out of the way. Paused: changes
   redraw the paused frame (runtime `needsRender`), checked by the UI scenario.
5. **Toggle + strength.** `toggle: {on, offValue?}` on number sliders; `operandFor` (shared by the
   editor's `planSlider` and the runtime) gives the off value; `drivenValue` is what game code reads.
   Row: switch on the label line, value reads "Off", the track dims (dragging it turns it on). The
   tool: `values: {id: false|true}` flips it, a number turns it on.
6. **Claude.** Wrong behavior parameters list the real ones with labels, ranges, defaults and what 0
   means (`describeParams`). A speed whose 0 means Automatic starts at the middle of the slider's range
   with a note. Switch/color/choice controls made for a setting start at its value. Static warnings
   for transforms on dynamic bodies or behavior-moved objects. The reference (`engine_reference
   ("sliders")`, rewritten) has the kinds, every-scene, the three characters' speed params, bloom
   toggle, filter strength, code-only and button examples, "things that fight a slider" and the verify
   loop; the tool says "Check each new control works…" after every make and reports "IN PLAY: …" fights.
7. **Buttons.** `kind: 'button'` (no value in the file, no targets, no undo); full-width secondary
   button, disabled with a tooltip while the game is not running; works paused (the frame redraws).
   Message `slider-press`; runtime `game.sliders.onPress(id, fn)`; tool `press: [ids]`.
8. **Inspector.** A parameter declared `slider: '<id>'` shows "Follows <label> in Tuning" with the value,
   read only; a click reveals the row (`sliders/Followed.tsx`).
9. **Fights.** The runtime records what it set on live objects (transforms, behavior params as the
   running behavior has them, enabled, sprite/model/body/collider fields) and compares two frames later
   (`afterFrame`); a change is reported once per slider and target (`slider-fought`), with the reason
   (physics body, moving behaviors, code). The row shows it (icon + words); the tool lists it.
10. **Screen filters.** See the README. Contract: `vec4 effect(vec2 uv)`; inputs `tDiffuse`,
    `resolution`, `time`, declared uniforms (number/color/switch); GLSL ES 3.00 via a RawShaderMaterial
    with `#line 1` before the author's code, so compile logs map to the author's lines; each version is
    compiled on its own first (`checkFilterCompiles`), failing ones are never drawn. Drawn by
    `WorldLook.draw` after the whole picture (post stack, 2D compositor or plain path): the picture is
    copied from its framebuffer, then filters ping-pong in order, the last back into it; depth is left
    alone so editor helpers drawn after stay occluded (the viewport now always draws helpers separately
    when filters are on). Editor time is 0 (a still view, like 2D drift); the game passes its clock.
    Editor: `filters/store.ts` (reads `filters/`, follows the watcher, writes throttled, compiles on a
    small WebGL2 context of its own, reports to the Console); the Look's More lists them (on/off, draw
    earlier/later, settings, right-click → Make a slider). Game: `game.look` (`FilterRegistry`): the
    build lists `filters/*.filter.json` (`filterFiles` boot option, exports too); in the editor the
    editor sends them (`set-filters`) at start and on every change. Agent: `filters` / `removeFilters`
    in the `sliders` tool (validated and compiled before writing; nothing written on an error) and
    `engine_reference("filters")` with three compiled examples; the file check knows `*.filter.json`.
    Tool budget: 69,289 of 72,000 (+491 for `sliders`). Filter edits from the Look are written to the
    file but are not undo steps (like other filter-file edits).
11. **Set by the game.** `game.sliders.set` posts `slider-set`; the row shows the game's value with a
    "Game" badge until the user moves it or Play stops. The runtime keeps a code-set value when the
    editor sends sliders for another reason (it used to be overwritten).
12. **Put back** restores other scenes (pinned and every-scene). Undo during a drag: the drag counts
    as the newest change, becomes its own step and is undone; the rest of that gesture is ignored.
    A change of sliders.json from outside during a drag waits for the drag to end, and the editor
    does not save over it meanwhile (two separate steps).
13. **Tests.** `shared/sliders/tuning.test.ts`, `shared/filters/filters.test.ts`,
    `runtime/sliders/sliders.test.ts` (every scene, toggle, buttons, code-set values, camera/effect/
    sound, fights), `runtime/filters.test.ts`, `renderer/src/sliders/store.test.ts` (store, handlers and
    actions), UI scenario 11 in `scripts/ui-tests/scenarios.mjs` (made through the tool, a real drag in
    Play, focus back in the game, pause, the paused frame redrawn).

**Messages (for merging, all in one block of `src/shared/play.ts`):** editor → game `slider-press
{id}` and `set-filters {filters}` (`TuningHostMessage`); game → editor `slider-set {id, value}` and
`slider-fought {id, target, note}` (`TuningGameMessage`), validated in `renderer/src/play/protocol.ts`,
handled in `controller.ts` (`tuningFromGame`, `sendTuningOnReady`, `watchTuning`, `pressSliderButton`)
and `runtime/game.ts` (cases `slider-press`, `set-filters`; `boot.ts` keeps an early `set-filters`).

**Panel design as built.** Rows use the kit `Slider` (extended with `marks`, `trackBackground`,
`onReset`, `dimmed`), `Switch`, `ColorField`, `SegmentedControl`/`Select`, `Button`; value click-to-type;
double-click the track resets; a faint tick marks the default. Groups are collapsible sentence-case
headings remembered per name (`foliage.tuning.group.<name>`). Header: "+" (ask the AI) and "…" (ask, add
a code-only slider/switch/button). Empty state: one line, three chips that fill in the chat, one accent
button. The toolbar button is always there, with a "+" badge while there are no controls. The editor
popover (Edit…) changes name, group, description, kind, range/step/unit, the row switch and its off
value, choice options, "Show while playing", and per setting how it follows and its curve, with
"Ask the AI to change this…". The app has one (dark) theme.
