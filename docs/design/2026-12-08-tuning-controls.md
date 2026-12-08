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

## Review fixes (2026-12-08, branch wt/fix-tuning)

From an independent hands-on review of Tuning, screen filters and the agent paths around them.

1. **`play_game` never restarts a paused game unasked.** Without `mode`, a game that runs or is
   paused is acted on as it is (`capture` is a picture of it, input plays it); it starts only when
   stopped or when start fields (scene, restart, waitMs) are given (`playGameAs` asks `game.state`
   first). The answer says "The game was already paused, so this acted on it as it is (not
   restarted)…", and a start that does restart a paused game says "The user had paused the game: it
   was restarted from the beginning, so what they paused is gone." `engine_reference("pause")` says
   the same. Re-run: game time 3.753 s before and after a `capture: true` of the paused game, still
   paused, picture attached.
2. **Button presses report what ran.** The game answers `slider-press` with `slider-pressed {id,
   handlers, failed}` (`TuningGameMessage`); `pressSliderButton` waits for it (1.5 s). The tool
   says "Pressed respawn: 2 game.sliders.onPress handlers ran" (with failures) or "Pressed respawn, but
   NOTHING in the game listens: add game.sliders.onPress(…)"; the picture of the game is attached
   only when handlers ran (`slider-tools.ts`).
3. **Rewriting a filter keeps its controls.** A filter written as a whole (the tool's `filters`, or
   its file changed from outside) gets the values its controls drive (`followControls` in
   `sliders/store.ts`; the filters store's `setFilterFollow` hook), so the control stays `set`; the
   answer says "crt: amount follows the CRT control (1), so the file has the control's value". Hand
   edits in the Look still re-anchor as before.
4. **Hand edits of a driven value move the slider.** `anchorTarget`: a `set`/`blend` target whose
   matches all have the same value now, on a slider with one target (and its switch on), moves the
   slider there and keeps its mapping (`Anchor.value`, `range` widened when outside; not with `to`,
   whose ends are part of the mapping). When matches differ, the target becomes `add` with `from:
   "set"` (new optional field, old files unaffected); the row says "Mixed" (italic, tooltip) instead
   of a number that isn't true, a typed value or Reset (and the tool's `values`) sets them all again
   (`unmixedTarget`), and when they agree again it goes back to `set` by itself. Offsets are rounded
   (no more -0.30000000000000004). Re-run: Run speed 14 → typed 9 → slider 9, `set`; moved to 2 →
   real speed 2, row "2.0 m/s".
5. **Driven mark for every-scene targets.** `drivenIndex` treats `scene: "*"` as this scene.
6. **Sliders for a behavior whose code is building.** The handler waits for the newest build's
   behaviors (`behaviorsSettled`, then up to 6 s for a behavior the open scene uses); a target whose
   behavior is still unknown says "Not known yet: "Hover"'s settings aren't known yet (its code is
   still building…)", and the tool then builds (`game.check`) and tries once more. A behavior that
   did not load says why, from the Console ("needs a setup function…"). Re-run: right after opening
   Ring Runner, `moveSpeed` slider made in 3.8 s at 5; right after writing a new behavior, made in
   5.2 s at its default; a broken one answered in 6.2 s with its load error.
7. **Verify advice covers movement and timing**: the reference and the make answer say: looks →
   pictures (filters: `play_game` capture); speeds and timing → `play_game` with the same input at
   both ends, compare distances or times.
8. **Screen filters stay out of the editing viewport by default.** (Fork.) They draw in Play and the
   paused game; "Show screen filters" (the view button's menu, View › Viewport, Find; app-wide,
   `filters/view.ts`) previews them while editing, with a tooltip that handles can be off with a
   bending filter. The Look's filter list says where they show and flips it; a one-time toast when a
   filter changes while hidden; `capture_viewport` notes hidden filters and points to `play_game`
   capture. Picking through arbitrary GLSL is not attempted (the toggle says so).
9. **Playable character finds ground under its feet.** (Fork.) `shell/ground-under.ts`: an object
   with solid, non-dynamic, enabled collision whose world box covers the spawn's x/z (x in 2D) with
   its top 20 m below to 0.6 m above (boxes through parents from the document; drawn bounds for
   models and sprites); terrains and tile maps as before; on a thick floor the character stands on
   top. 3D and 2D platformers. Re-run: fresh 3D, Add Cube, Playable character → Ground added,
   character stays at y 0.02.
10. **UI hand marks per key.** (Fork.) `hand` marks the key changed (`style.textSize`); `place` and
    `sample` stay whole; old whole marks (`["style"]`) still protect every key (setting, merging, file
    check); `ui_screen` refusals name each key ("style.textSize on buy-potion") and say the rest
    changed. The change is in `shared/ui-doc/edit.ts` (`applySets` with `byHand`, `handMarked`,
    `describeRefused`), `merge.ts`, the file check, and the refusal text in `ui-docs/handlers.ts`.
11. **Tool answers.** Filter entries without `fragment` change an existing filter (`{"id": "crt",
    "uniforms": {"amount": 0.6}}`), uniforms may be written short (number, switch, color), and
    mistakes under `filters` point to `engine_reference("filters")` (`compactTool` `topics`). GLSL
    errors quote the line before too, with "line 5 may be missing a ";"" for syntax errors. A call
    lists only the controls it changed plus a count. "Other scene files were updated" only when there
    are others. Calls the SDK refuses before a tool runs (`ui_screen({})`) are explained in plain
    words (`slimToolListing` wraps `tools/call`). `plainWords` (shared/naming.ts) keeps acronyms and
    2D/3D ("Follow camera 2D", "HUD bar"); event-trace and object kinds use it.
12. **Edit popover and made-by-hand sliders.** A slider made from one object's setting is named
    after it ("Crate color", "Hero run speed"; `sliderLabelFor`); a color offers "Make a hue slider
    for this", "Make a brightness slider for this" and "Make a color control for this". The popover's
    open state lives in the panel store, so changing Group keeps it open; Group is an input with the
    kit's dropdown; "What it drives" wraps (and has a tooltip); the footer is "Reset to <value>" and a
    quiet "Remove ▾" menu ("Remove, keep how it looks now" / "Remove and put back how it was") with
    Undo in the toast.
13. **Panel in Play stays off the bottom band.** Opened in a bottom corner while the game runs, it
    stands above the bottom 14% (64–120 px) where games keep their hints, with an invisible bridge so
    hovering from the pill does not close it. (The game's own HUD rectangles are still not known to
    the editor.)
14. **Words.** "Glow" everywhere a user sees bloom (panel chip, editor hint, reference example: label
    "Glow", the guide mentions look.bloom); 2D games get "Camera zoom" instead of "Fog amount" on the
    empty panel; reference example 2 has `"value": 0.4`.

Tool budget: 71,172 of 72,000 (play_game 2,992).

## Game and Here views (2026-12-08, branch wt/tuning-views)

The owner: "for the tuning panel, that's exactly what I mean where you swap views." Plus: typing
values, and the control kind that fits each setting.

**Two views, one panel.** A `Game | Here` switch (kit `SegmentedControl`) under the header. Which
view a control belongs to is worked out from its targets (`shared/sliders/views.ts`), so no new
field and old `sliders.json` files sort themselves:
- *Game*: targets for every scene (`"*"`), screen filters, material files, terrain files other
  than the open scene's, code-only controls and buttons. **A control with targets of both kinds
  counts as Game** (it changes the whole game, so that is where people look for it).
- *Here*: every target is pinned to a scene (one object, the scene's look, its layers, its own
  terrain). Controls pinned to another scene are listed in Game under "Other scenes" (collapsible),
  so nothing is ever out of sight.
- *Here with a selection*: the selected object's name, the controls that drive it (game-wide ones
  too, with a small globe mark), then one-click suggestions, then "Ask AI for a control for <name>"
  (drafts the chat), then the rest of this scene's controls ("This scene"). Nothing selected: this
  scene's controls and a one-line hint. In the paused game Here follows the paused-game selection
  (it is the scene store's selection).
- The switch is remembered (`foliage.tuning.view`), never changes on selection; a dot on "Here"
  says the selection has controls or suggestions. When the AI makes or changes a control the panel
  shows the view it is in (Here keeps a control that drives the selection).
- In Play the starred pill shows starred controls of both views, as before.

**Suggestions** (`sliders/suggest.ts`), general for any object: the settings each behavior shows
first on its card (the inspector's own first view: ungrouped first three, or named non-"More"
groups; numbers, on/off, lists, colors, short words; at most three per behavior), then light
brightness, the object's color (sprite, shape or light) and its size; at most four. Settings a
control already drives and parameters that follow a control in code (`slider:`) are left out.
"Add to Tuning" is `makeSliderFor` (the control starts where the setting is; nothing moves).

**Moving between views.** The row's menu (and right-click) has "Use across the game…" (Here →
Game) and "Only here" (Game → Here); dragging a row's name onto the other segment does the same
(a pointer drag with a small chip, so it works over the game too; the segment lights up).
- Widening asks one question in a popover anchored to the row, listing only what makes sense
  (`widenChoices`): "This <name> only" (now: closes), "Every <Crate>" (copies of the same reusable
  object, new target kind `copies:<file>`), "Everything with <Behavior>" (the behavior whose
  setting it is, else each behavior the object has, at most three), "Everything tagged <tag>",
  "Every <light/sprite/shape…>", "In every scene" (scene-wide targets: the look, a tag); each with
  how many objects of this scene it reaches. One answer applies at once without the popover.
  Object targets of the chosen group become that group in every scene; scene-pinned targets
  become `"*"`; old bases go (new ones are recorded per scene). A label named after the one object
  ("Player run speed") drops the name ("Run speed").
- Narrowing pins entity targets to the selected objects they match (`object:<id>` in this scene),
  else every scene-wide target to this scene. Controls with file targets (filters, materials) or no
  targets cannot be "only here" (the item is hidden; a drag says why).
- Both keep the value and are **one undo step**; the targets the control lets go of are put back
  first (`rescoped` steps in `sliders/store.ts`: `transition` puts back the removed targets, in
  other scene files too, then applies the new ones), so undo/redo are exact in every scene (test).

**Kinds that fit, and typing.**
- New kind **text** (`kind: 'text'`, a string up to 200 characters, `set` targets): an inline
  field on the row (Enter or leaving sets it, Esc puts it back). "Make a … for this" picks what
  fits: numbers → slider, on/off → switch, lists → choice, colors → the color control first (hue
  and brightness sliders beside it), words → text (behavior string parameters now offer it).
  `game.sliders.get` gives the words. Runtime, tool, reference and editor (Kind: Text) know it.
- **Vectors (x/y/z) were skipped**: a control's value is one number, switch, word or color
  (`SliderValueSchema`); an x/y/z control would need a new value shape in the file, the runtime,
  the protocol and every mapping. Per-axis sliders and the size multiplier already cover it.
- Every number row's value is a small field: it shows its border under the pointer or with focus;
  click or Enter types ("7", "7 m/s", "1,5": the unit is ignored), Esc cancels, arrow keys and the
  wheel nudge it while it has focus (Shift ten steps; a burst is one undo step). A typed value past
  either end widens the range to hold it (blend ends carried on so nothing else moves; refused for
  colors and curves, which say "Kept inside …") and the row says so for a moment ("Range is now
  2–20 m/s"). Enter commits directly (the blur after it may never come when the row re-renders).

**Claude.** The `sliders` tool description says in one sentence how the panel files controls
(+115 characters; tool budget 71,287 of 72,000); `engine_reference("sliders")` explains the two
views and lists the kinds with when to use each, and `copies:` targets. Controls made with
game-wide targets land in Game by themselves; the tool's answer says which view each control is
in ("· Game view", "· Here view (this scene)").

**The game's HUD (#4).** In Play in the editor the runtime walks its UI layer about three times a
second (`runtime/hud-boxes.ts`: elements that draw something, shown and not faded; boxes over 40%
of the view are backdrops and are looked into; rounded to 4 px; at most 40, biggest first; at most
600 elements per walk) and sends **`ui-boxes {boxes: UiBox[], size}`** (game → editor, new; in
`GameMessage` of `shared/play.ts` next to the Tuning block, validated in `play/protocol.ts`,
handled in `controller.ts` → `sliders/hud.ts`) only when they changed. The panel and the starred
pill, while playing and paused, then take the place that hides the least HUD (`placeAvoidingHud`:
each corner, and offsets just past boxes along that corner's side; cost = how much HUD is hidden,
where a fully hidden piece counts 1 whatever its size, plus a little for distance and for leaving
the remembered corner). A corner the user dragged it to (`cornerChosen`) is kept; when it would
hide more than a sliver of HUD the panel slides along that side just far enough. Hysteresis: the
current place stays unless a new one is clearly better; nothing moves while the pointer is over
it; offsets slide (CSS transition), a corner change fades in. Without a report (older game pages)
the old bottom-band lift applies. Screenshots: Lantern Hollow with the panel dragged top right
slides under the lives counter; Ring Runner's panel stands above the key hints.

**Tests.** `shared/sliders/views.test.ts` (sorting, choices, widen/narrow rewrites),
`renderer/src/sliders/hud.test.ts` (placement, hysteresis, chosen corner),
`runtime/hud-boxes.test.ts`, store tests (widen across scenes with undo/redo, narrow with put back,
typed values widening, text controls), runtime (copies, text), protocol (`ui-boxes`), and UI
scenario 12 (Lantern Hollow: select the player, Here, add the Run speed suggestion, type "11 m/s",
Use across the game → Everything with PlatformerCharacter, the row in Game, a second scene's file
and the scene opened both at 11).
