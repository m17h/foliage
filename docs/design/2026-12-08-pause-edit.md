# Pause, point, change, continue: design (BUILD-PLAN 4g)

Written 2026-12-08 from an Opus design pass, with the calls below made by the lead.
This is the spec the implementation chunks follow. Where code disagrees with a detail
here, the code's reality wins; note the difference in your report.

## 0. Decisions

| Question | Decision | Why |
|---|---|---|
| Who does what | The **game page** picks, draws outlines and applies edits. The **editor** owns input, the gizmo, snapping, inspector, undo and saving. | Only the game has the live meshes; the editor has stores, keys and undo. Editor code never ships in exported games; the game page stays isolated. |
| Gizmo | An editor-side transparent canvas over the game frame, reusing `TransformGizmo` (`viewport/engine/gizmo.ts`) and `GizmoDrag` (`gizmoDrag.ts`) with a camera rebuilt from what the game sends. | No hover/drag lag, one gizmo implementation, and the overlay takes all pointer input so clicks never reach the game. |
| Selection and hover outlines | Drawn **in the runtime** with the editor's outline pass moved to `src/runtime/render/selection-outline.ts`, used by both. | Needs live geometry, skinned pose and sprite alpha. |
| Pausing vs editing | **Pausing is editing.** No separate mode: while paused, hover highlights and click selects. | One idea to learn (Procreate principle). |
| Saving | Every edit goes through `sceneStore` (commit/gestures) so the existing autosave writes it. A **document-diff bridge** in `play/controller.ts` turns document changes into live game messages. | `.scene.json` changes never rebuild the game (`isCodeChange` in `src/main/game/builder.ts`), so saving doesn't restart it. Inspector, Objects panel, Claude's `update_entity`, undo and disk reloads all reach the game through one path. |
| Moved-at-runtime rule (owner-approved) | Look/settings edits change saved values. A gizmo move/rotate/scale makes the **new pose the start** for the channels the tool changed. | Owner decision 2026-12-08. |
| Free camera | Yes: "Look around", off by default, on by right-drag / wheel / F / C. Continue always returns to the game camera. | Off-screen and hidden things must be reachable. |
| Menus as data | `ui/*.ui.json` (`foliage.ui`), rendered by a runtime renderer sharing ScreenStyle's theme and placement. Built-in screens stay; "Make it my own" converts one into a document. | One look, one placement model, no competing systems. |

## 1. Architecture

```
Editor page (renderer)                               Game page (age-game://, isolated)
PlayLayer                                            GameRuntime (src/runtime/game.ts)
 ├─ GameView (iframe)                                EditHost (src/runtime/edit/*), made on `edit {on}`
 └─ PausedEdit overlay ── pick / edit-hover /  ───►   · pick.ts: raycast, sprite alpha, UI hit
     · pointer capture     edit-highlight / edit-camera · apply.ts: transforms, components, add/remove
     · gizmo canvas        set-transform / set-components · selection outline
     · CameraController    add-entities / remove-entities · edit camera; view + pose reports
     · UI part handles ◄── pick / edit-hovered / edit-view / poses / edit-applied / edit-ui-rect
sceneStore (doc, undo) ─► controller entity-diff bridge ─► live messages above
                       └► persistence autosave ─► scene file (never restarts the game)
```

The runtime side is a dynamic `import('./edit/host')`, loaded only in editor builds of the game
when the first `edit` message arrives; exported games don't carry it. Every new game→editor
message is validated in `src/renderer/src/play/protocol.ts` with the same capped, bounded zod rules.

### 1.2 Session lifecycle
1. **Pause** (F6 `play.pause`, toolbar button, or agent `play_game pause`): `controller.pause()` posts `pause` then `{type:'edit', on:true}`.
   F5/F6/F7/Shift+F5 pressed while the game frame has focus never reach the editor's window listener (`shell/shortcuts.ts`). Extend `forwardAppShortcuts` in `src/main/index.ts` to forward them as `app:shortcut` (widen `command` in `src/shared/ipc.ts` to `'palette'|'play.toggle'|'play.pause'|'play.step'|'play.restart'`); `Shell.tsx` runs them through `runCommand`.
2. Runtime starts `EditHost`: posts `edit-view` (camera + view size), answers picks, draws outlines on every paused render (the paused branch of `GameRuntime.tick` renders when `needsRender` is set; edits set it).
3. Editor overlay mounts in `PlayLayer` over `GameView` while `status==='paused'`, taking focus from the frame so W/E/R, Delete, Mod+Z go to the editor.
4. **Continue** (F6 or the Continue button): §1.10.
5. **Stop while editing**: `teardown()` ends any open gesture (`sceneStore.endGesture`), closes inline text edits, unmounts the overlay. Nothing is lost.

### 1.3 Picking
`{type:'pick', requestId, x, y, max?: 8}` in CSS px of the game view (overlay = frame size). Answer `{type:'pick', requestId, ui: UiHit|null, hits: PickHit[]}`, front to back, ≤8 distinct objects.

Order: **UI first** (drawn over the world, §5), then world:
- `Raycaster` against visible meshes under `world.root`, sorted with `compareHits`. Move `compareHits` and `alphaAt` into the runtime (`viewport/engine/picking.ts` → `src/runtime/edit/pick-math.ts`; `alphaMask.ts` → `src/runtime/render/sprites/alpha-mask.ts`); the editor imports them from there.
- Sprites hit only on visible pixels (`PICK_ALPHA`). Instancing (`render/crowd.ts`) keeps real meshes, so raycasts are right. Skinned meshes: `computeBoundingSphere()` once per pause. 2D depth layers: reuse `layers2d/picking.ts shiftToDrawn` (move into runtime). Terrain: `game.terrain.raycast`. Skip hidden, inactive, destroyed.
- Hit → object: walk up to the first `userData.entityId` (submeshes, sprite quads, lights, bone attachments). Editor then applies its existing rule `world.selectTarget(id)` (`world/viewport-tools.ts`): part of a copy selects the whole copy first; double-click goes inside. Extract a pure `selectTargetFor(doc, selection, id, whole)` into `world/structure.ts`.
- `PickHit` (in `src/shared/play.ts`): `id, name, chain, behaviors, kind, inScene, point, normal, pose: EntityPose {local (deg), world {position, quaternion, scale}, parent, parentWorld (4×4), sceneParentWorld?, bounds}, madeBy?: SpawnOrigin`.
- Locked objects skipped editor-side (`world.isLocked`). **Alt+click** cycles through what's behind. Hover: `{type:'edit-hover', x, y}`, one in flight, latest wins; runtime updates the hover outline itself and answers `edit-hovered` {name, kind}.

### 1.4 Things the game made while running
`SceneWorld.spawn` (`src/runtime/world.ts`) records `entity.origin: SpawnOrigin`: `by` from `currentOwner()` (`scope.ts`) (behavior instance → entity id/name, behavior name, `behavior.info.source`; else `game.ts`), `template` (`.object.json` path when spawned by path), `param` (owner param whose value equals that path), `clonedFrom`, `tilemap`, `stack` (editor builds only, mapped to file:line by `game:mapStacks`).
Editor: hits with `inScene:false` go to `pauseEditStore.gameSelection` (not `sceneStore.selection`, which prunes unknown ids). Inspector shows **"Made while playing"**: "Arrow, made by **Bow** on **Player** · behaviors/Bow.ts:42", buttons Select Player (opens the Bow card at its `arrow` param) · View code · Ask AI about this; "Made from Arrow (reusable object)" when templated. No gizmo for these. `SnapshotEntity` gains `madeBy` so `play_game` reports show it too.

### 1.5 Outlines, gizmo, camera sync
- `{type:'edit-highlight', selected: string[], ui?: UiRef|null}`; runtime outline pass with editor `THEME` colors, drawn after `view.render` in `GameRuntime.render()` next to `outlines`/`navOverlay`. Captures while editing include it.
- Runtime posts `edit-view {camera: EditCamera {projection, position, quaternion, fov, zoom, near, far, orthoHeight}, size, flat}` on edit start, resize, after `step`, after camera change. Overlay rebuilds an identical camera.
- `PausedEditOverlay` (`src/renderer/src/play/edit/overlay-engine.ts`): own `WebGLRenderer({alpha:true})`, `TransformGizmo`, `GizmoDrag` (narrow its constructor from `CameraController` to `DragCamera = Pick<CameraController,'camera'|'projection'|'rayAt'> & {current:{distance}}`), snapping from `editorStore` (`snapEnabled`, `snapMove/Rotate/Scale`, Ctrl inverts), space from `editorStore.space`; flat 2D uses flat handles and `FlatMove` (`flatMove.ts`). `DragEntity.start`/`parentWorld` from `PickHit.pose`, or `{type:'edit-poses', ids}` → `poses` for multi-select. Off-screen pivot: small edge arrow "Crate ↗ · F to look at it".

### 1.6 Live edits: bridge and runtime
Bridge: in `play/controller.ts`'s `sceneStore.subscribe`, beside `paramChanges/pathChanges/jointChanges/sequenceChanges`, a pure `entityChanges(before, after)` comparing entity refs:
- transform channels that differ → `set-transform {entityId, parent, position?, rotation?, scale?, final}` (`final` false during a gesture, i.e. `sceneStore.gestureBase !== null`)
- `name, enabled, tags, layer`, built-in/kit components (`mesh, sprite, model, light, camera, body, collider, effect, surface, decal, sound, links, uiPlace`) → `set-components {entityId, components:{key: value|null}, name?, enabled?}`
- added entities (duplicate, undo of delete, paste, drop, Claude) → `add-entities {entities}` (ids kept); removed → `remove-entities {ids}`
- `behaviors/path/joint/sequence` keep existing messages. A disk reload touching >200 objects → one batched `set-entities`. Send only when `sceneStore.path` is the scene the game is on (§1.11).

Runtime appliers (`src/runtime/edit/apply.ts` via new `SceneWorld` methods `setTransform`, `setComponents`, `addEntities` (reuse `createAll`), `removeEntities` (reuse `destroyEntity`)):
- Transform: set local channels, `updateMatrixWorld(true)`; for it and descendants with bodies `physics.applyEntityPose(body)` (kinematic next pose, `snap=true`, `rescale` on scale change); dynamic bodies `body.stop()`; characters `syncCharacterStart(body, true)`; joints `world.setJoint(entity, component)`; on `final` `physics.wakeAll()` once. Navmesh tiles rebuild on next step. 2D stays on z=0.
- Components: `mesh` → `applyMeshComponent` (`render/look.ts`), swap geometry on shape change, `materials.get` for named material; `light` → `applyLightComponent`; `sprite` → `SpriteImpl` setters (image, flip, color, opacity, order, lit, billboard, play); `model` → `ModelImpl.file/color/opacity`; `collider` → new public `PhysicsWorld.rebuildCollider(body, component)`; `body` → kind/mass/gravityScale/damping/lockRotation setters (add/remove body = detach/attach); `effect/surface/decal` → rebuild through `surfaces.apply`/`EffectImpl`; `tags` → `world.setTags`.
- What can't apply live (terrain/tilemap file swaps, camera projection…): answer `edit-applied {entityId, later:['terrain']}`; inspector section header shows a small **"Next play"** badge.
- New behavior hook `edited(change: {transform?, params?, components?})` in `src/runtime/api.ts`, called after every editor change to that object (and after `set-params` while editor-paused). ScreenStyle applies its style there (it only does so in `update`/`pausedUpdate` today). MovingPlatform, Patroller, Door, Enemy (home), Spawner, Checkpoint rebase their start. Guide tells Claude to implement `edited` in behaviors that cache a start position.

### 1.7 Saving without a restart
Nothing new is needed beyond keeping these working: scene autosave (`store/persistence.ts`), editor-write tracking (`project/editor-writes.ts`), watcher ignoring the editor's own writes (`savedText`), `isCodeChange` ignoring `.scene.json`.
**Code changes while paused**: today `applyBuild` calls `restartAfterChange()` when the build hash changes. While `status==='paused'`, set `pendingRestart` instead. After Continue the game keeps the old code and PlayLayer shows a pill "Game code changed · Restart (Shift+F5)".
UI documents save through their own store (§6.5) and reach the game via `set-ui-doc`; add `.ui.json` to the controller's `project:fileChanged` filter so Claude's writes arrive as `files-changed`.

### 1.8 Objects that moved while playing
Look/settings → saved values. Gizmo edits write the **local pose after the edit**, changed channels only (`GizmoDrag` already writes only changed fields). Pure `startFromGame(pose, docEntity, docParentPose)` in `src/renderer/src/play/edit/start-pose.ts`: same parent → `pose.local`; reparented by code → `inverse(sceneParentWorld) × newWorld`; document parent missing in game → its saved world matrix from the document; copies/parts `<copy>/<part>` ids → `compact` writes into `copyOf.changes`.
Inspector shows saved values; when the live pose differs (>1 mm / 0.1°) Transform shows "Moved during play · now at 12.3, 0, 4.1" with **Start here** (agent: `update_entity fromGame`).

### 1.9 Undo while paused
Mod+Z → `undoTarget()` as usual; the bridge sends old values. For pause-made transform steps the overlay records the pre-step game pose in `pauseEditMemory: Map<HistoryEntry.id, Map<entityId, localPose>>`; a small `sceneStore.onHistoryMove(entry, 'undo'|'redo')` hook lets the bridge send that pose on undo (so a fallen crate doesn't jump to its start). Cleared on Stop.

### 1.10 Continue
End gestures/inline edits → `edit {on:false}` (runtime drops outlines/hover, restores game camera; `pickCamera()` if the active camera object is gone) → `resume` → `focusPlayFrame()` → pending-restart pill if needed. No extra toasts.

### 1.11 Edge cases
- Game in another scene (`started` reported a different path): track `session.gameScene`; banner "The game is in *Level 2* · **Open it here**" opens that scene without stopping (the controller's "scene changed → stop()" check compares with `gameScene`). Bridge sends only when `sceneStore.path === gameScene`.
- Destroyed at runtime: selectable from Objects; inspector "Not in the game right now (gone while playing)"; edits save; live messages for missing ids ignored.
- Game error / hung: picks time out after 500 ms → bar "The game isn't answering · your changes still save".
- Stop while dragging → `endGesture` keeps the drag as one step.
- Claude editing meanwhile: its calls wait for user drags (`waitForGestureEnd`); its edits reach the paused game through the bridge. `play_game start` restarts as today; overlay closes cleanly.
- Locked objects: not pickable, no gizmo. Step (F7) while editing: runtime re-posts `edit-view` and selected poses.

## 2. Look around (free camera)
Eye button in the edit bar or **C**; right-drag orbit, middle/Shift+right-drag pan, wheel (the editor's exact bindings); **F** frames the selection. Starts at the game camera; orbit target = hit under view center or the selection. The overlay owns a `CameraController` (`viewport/engine/cameraController.ts`) and sends `{type:'edit-camera', camera}`; runtime renders with `editCamera ?? active` (no pixel snapping for it). 2D: flat pan/zoom. Bar shows "Your view · [Game view C]" and a camera badge top-right. Agent: `play_game capture` with `view:{at, from}` while paused.

## 3. What can be edited from the paused game
**Must-have:** click select, hover highlight, Shift+click add, Alt+click cycle, double-click into copies · move/rotate/scale with snapping, local/world, Ctrl inverts snap, Esc cancels drag; 2D direct drag + flat handles · all inspector cards live (Shape, Sprite, Model, Light, Collision/Physics, Effect, Sound, enabled, name, tags, behavior params, Path, Joint, Sequence) · **texture/material swap**: drop from Assets onto the object with the editor's rules (material file on a Shape = its material; Alt-drop image on Shape = material; Alt-drop on sprite = replace image; Alt-drop model = replace model file; Shift-drop image = decal), with a drop hint naming the result ("Alt: paint Crate with grass.png"); refactor `ViewportEngine.onDrop` branches into `world/drop-actions.ts` taking `{target?, point, normal}` · 2D sprite/animation swap · Duplicate (Mod+D), Delete · drag objects/models/images from Assets into the paused game, standing on the runtime hit (`surfaceDropPosition` / `flatDropPosition`) · game UI parts (§5) · Ask AI about this (§7).
**Later:** editing a spawned object's original from the game; "this run only" moves; marquee; edge/surface snapping; place brush.

## 4. UX
- **Entering**: F6, toolbar Pause, or agent. When the game opens its *own* pause menu, PlayLayer shows (first 3 times) "Want to change something? Press F6". Esc never resumes (games use Esc).
- **Unmistakable state**: keep the amber inset frame (`PlayLayer.tsx`), no dimming (colors must be judged true). **Edit bar** top center (overlay zone `bar`, `use-zones.ts`, `floatingSurface`): nothing selected "⏸ Paused · Click anything to change it · [Look around] · [▶ Continue F6]"; selected "⏸ Paused · Crate ▾ · [Ask AI about this] (accent) · [Look around] · [▶ Continue]". Remove the old center "Paused · F6 resumes" hint.
- **Hover**: runtime hover outline + name pill near cursor after 150 ms ("Crate · Shape"; spawned: "Arrow · made while playing"). **Selection**: editor's selection outline + gizmo. UI parts: Preview-screens style (accent outline, corner handle, label pill).
- **Toolbar**: while paused, `ViewportToolbar.tsx` brings back Select/Move/Rotate/Scale (`TOOLS`), snapping + Tool options, Local/World, beside `PlaySessionStatus`. Tools live where they always live; the edit bar holds only state, camera, Continue.
- **Keys** (same as the editor): Q/W/E/R tools (enable in `commands.ts` with `viewportInFront() || pausedEditing()`), X local/world, F frame (starts Look around), C look around/game view (new `play.lookAround`), Delete, Mod+D, Mod+C/V, Mod+Z/Y, Esc deselect, F6 continue, F7 step, Shift+F5 restart, Ctrl invert snap, Alt+click behind, double-click into copy / edit UI text, right-click context menu (Select parent · Duplicate · Delete · Start here · Frame · View code · Ask AI about this). Declare keys in `shell/shortcut-table.ts` (`VIEWPORT_KEYS`, `when: 'The game is paused'`); its tests flag collisions.
- **Inspector**: usual panel; slim note "Changing the paused game · changes are kept" with `HelpButton`; with panels hidden (F11), a "Show settings" pill on first selection.
- **Saved feedback**: bottom-center pill (zone `bottom`), check icon, 2.5 s, merges repeats: "Crate starts here now · Undo", "Saved: Crate's color", "Saved: Start button size", "Saved · shows the next time you play".
- **Learning**: first pause per project (localStorage `foliage.pauseEdit.seen` < 3) center card "Click anything to change it. Your changes are kept." [Got it]; Learn entry `learn/entries/pause-edit.ts` "Change things while you play" with Show me; Find entries ("pause and change", "look around while paused", "start here"); depth (Alt+click, right-drag, double-click text) taught by `hintStore` in the moment.
- **Reuse UI kit** (`src/renderer/src/components/ui/**`, follow its README rules and words; say "object", never "entity"): `Button`, `IconButton` with `shortcut`, `Tooltip`, `Kbd`, `SegmentedControl`, `DropdownMenu`, `ContextMenu`, `Popover`, `Section`, `Field`, `More`, `VectorField`, `ColorField`, `Select`, `InlineText`, `Badge`, `toast` (errors only), `floatingSurface`, `ICON_STROKE`.

## 5. G3: the game's own UI while paused
Game UI is DOM (`game.ui`, `div[data-engine-ui]` with `pointer-events:none`; kit under `[data-gameplay-ui]`, `runtime/gameplay/ui.ts`). Pick: temporarily add a class setting `[data-engine-ui] * {pointer-events:auto !important}`, `document.elementsFromPoint(x,y)`, remove it (synchronous); skip opacity < 0.05; walk up to the first tagged ancestor.
Tags: kit parts `data-ui-part` on `hudBox, statusBox, promptBox, messageBox, dialogBox, bossBox, helpBox`, card `data-ui-part="card"` + `data-ui-screen=<kind>`; `ScreenSpec` gains `choiceParams?: string[]`, `textParams?: {title?, text?, subtitle?}` (GameRules fills them, buttons carry `data-ui-param`); dialog box `data-ui-source` = Talk/Sign object id; `game.addUI` elements `data-ui-owner`, `data-ui-behavior`, `data-ui-index` (from `currentOwner()`); UI documents `data-ui-doc`, `data-ui-node`.
`UiHit {kind:'part'|'node'|'code', label, rect, part?, screen?, choice?, param?, source?, doc?, node?, owner?}`; runtime posts `edit-ui-rect` when the selected element's box changes.
Editing kit parts reuses Preview screens' math (`dropPlace`, `placeContext`, `resizedSize`, `writeStyle`, `previewInputs` from `screens-preview/model.ts`; `makeGesture` from `inspector/edit.ts`) writing ScreenStyle params → `set-params` → `edited` applies while paused. Extract `SettingsPanel` from `ScreensPreview.tsx` into `screens-preview/PartSettings.tsx` for both. Clicked button focuses its GameRules word field; double-click overlays `InlineText` to retype. Dialog box: place/size via ScreenStyle + "What they say: select *Old Man* (Talk card)". Code-made UI: card "Made by ScoreDisplay on Game · behaviors/ScoreDisplay.ts" with View code, Ask AI, **Place and size** via new component `uiPlace: {"ScoreDisplay#0": PartPlace}` applied as CSS `translate`/`scale` (separate from code's `transform`), origin at nearest anchor.

## 6. G4: menus and screens as data
### 6.1 `ui/<name>.ui.json` (`src/shared/ui-doc/format.ts`, zod, `format:"foliage.ui"`, `version:1`)
```jsonc
{ "format": "foliage.ui", "version": 1, "name": "Shop",
  "layer": "screen",          // hud (under menus, no input) | screen (whole view, input) | panel
  "pauses": true, "backdrop": "#0b0814aa",
  "look": "game",             // game = ScreenStyle + game look; or pixel | clean | storybook
  "style": { /* ScreenStyle keys */ },
  "focus": "buy", "back": { "do": "close" },
  "nodes": [
    { "id": "panel", "type": "panel", "place": { "at": "center", "x": 0, "y": 0, "size": 1 }, "width": "40%",
      "children": [
        { "id": "title", "type": "text", "text": "Shop", "style": { "textSize": 1.6, "font": "display" } },
        { "id": "gold", "type": "text", "text": "Gold: {inventory.gold}" },
        { "id": "hp", "type": "bar", "value": "player.health", "max": "player.maxHealth" },
        { "id": "buy", "type": "button", "text": "Buy potion (5)", "visible": "inventory.gold >= 5",
          "action": [{ "do": "event", "name": "buy", "payload": "potion" }, { "do": "sound", "id": "builtin:ui-click" }] },
        { "id": "music", "type": "slider", "value": "settings.volume.music", "action": { "do": "set", "path": "settings.volume.music" } },
        { "id": "close", "type": "button", "text": "Back", "action": { "do": "close" } } ] } ],
  "hand": { "buy": ["text", "place"] } }
```
Node types: `panel, column, row, grid, text, button, image, icon, bar, toggle, slider, choice, list` (repeat over a binding), `spacer`, `keys` (player's key for an action, follows rebinding), kit widgets (`hearts, counters, bossBar, status`), `widget` (registered by code). `place` = ScreenStyle `PartPlace` laid out by `placeBox` (`ui-style.ts`); width/height in % of view or em units; pixel look snaps to whole pixels.
Bindings (read-only paths, never evaluated code): `inventory.<name>[.total]`, `player.health|maxHealth|name`, `rules.lives|time|goal`, `settings.volume.<group>|fullscreen|<key>`, `save.<key>`, `sliders.<id>`, `data.<key>`, `scene.name`, `game.paused`; formats `{t|clock}`, `{x|percent}`, `{x|0.0}`. Conditions: path, comparison with a literal, `!`, `and/or` (`src/shared/ui-doc/bind.ts`).
Actions: `start, continue, resume, restart, quit` (via GameRules when present, else `game.pause/resume/loadScene`), `open {screen}`, `close`, `back`, `scene {path, fade}`, `event {name, payload}` (`game.events.emit`), `set {path, value}`, `toggle {path}`, `rebind {action}`, `sound {id}`.

### 6.2 Runtime
`src/runtime/ui-doc/render.ts`, pure DOM, uses `styledTheme`/`Theme`, `placeBox`, panel-style helpers so it looks like the kit; tags `data-ui-doc`/`data-ui-node`; keyboard/controller focus follows `focus` and GameRules' arrow/pick keys. `game.screens` (attached like `attachSaves`): `open(file, opts)`, `close(file?)`, `toggle`, `isOpen`, `node(file, id)` → `{text, visible, value, style, element}`, `data.set/get`, `on(event, fn)`, `widget(name, render(el, node, ctx) => cleanup)`. **`UiScreen` behavior** (`runtime/builtin/UiScreen.ts`, label "Screen"): `file`, `shows` (always, at start, when paused, by links, on an event), `event`, `pauses`; links gain open/close/toggle. Live: `set-ui-doc {path, doc}` while playing; `files-changed` for Claude's writes.

### 6.3 One system, not two
ScreenStyle stays the project's look for kit parts and documents (`look:"game"`). GameRules keeps deciding *when* (title at start, pause on Esc, win/lose, save/continue) and gains params `titleScreen, pauseScreen, winScreen, loseScreen` (file; empty = built-in). **"Make this screen my own"** (paused card, Preview screens, or Claude `ui_screen from:"title"`) writes a document equal to the built-in card (texts, image, buttons with the same actions/words, place) and sets the param; then the document is the screen and ScreenStyle's `card` place no longer applies to it (inspector says so). Settings stays built-in (`{"do":"open","screen":"builtin:settings"}`). Hud stays the quick HUD; its drawing is factored into kit widgets (`hearts`, `counters`) used by both; "Make the HUD my own" writes `ui/hud.ui.json` and sets Hud's `layout` param. Prompt, message, dialog, boss bar stay kit parts.

### 6.4 Editing by hand
In the paused game: nodes picked as `UiHit{kind:'node'}`; drag top-level node → `place` (`placeForRect`); corner handle → size/width; double-click retypes text; inspector **Screen part** section: Text, Does (plain picker: "Start the game", "Resume", "Open screen…", "Send event…", "Change a setting…"), Shows when (presets + custom), Look (color, background, text size, font, corners), Place (3×3 anchor `Popover` + shift + size). Every hand edit marks the property in `hand`. Without playing: Preview screens lists project UI documents too, drawn by the same renderer with sample values. Assets: `.ui.json` thumbnails, open in Preview screens. Add › More › Screen… offers Menu, Shop, HUD panel, Settings, Dialog templates + a UiScreen object.

### 6.5 Storage
`src/renderer/src/ui-docs/store.ts`: one document per file, undo with history stamps; generalize `terrain/store.ts`'s single `otherHistory` into a registry so UI docs join the world's Mod+Z; save via `project:writeFile` (editor writes tracked); reload on external change (the `boards-sync` pattern); validate in `src/shared/file-check.ts` and its hook, which reports when Claude's write drops `hand` values so Claude restores them.

### 6.6 What Claude is told (`agent-core.ts` playbook + `engine_reference("ui")`)
> **Menus, HUD panels and screens** (shop, inventory, quest log, custom title or pause menu): write `ui/<name>.ui.json` and show it with the Screen behavior or `game.screens.open`. Buttons do actions; texts and bars bind to game state. The user moves, sizes and restyles these by hand, also in the paused game. Keep what they set by hand (`hand`). Use `game.addUI` only for what the format can't show, and then prefer a `widget` inside a UI file. Built-in GameRules and Hud screens are quickest; to change them beyond ScreenStyle, `ui_screen from: "title"`.
A default, not a ban.

## 7. G5: Ask AI about this
Edit bar (accent), context menu, Made-while-playing card, UI part card. `draftAgentRequest(text)` (`shell/agent-handoff.ts`) with exact identity, e.g. `About “Crate” (crate-3) in the paused game · now at 12.3, 0, 4.1 · starts at 2, 0, 1: ` / `About the “Start” button on the title screen (Game rules · Start text): ` / `About an “Arrow” made while playing by Bow on “Player” (behaviors/Bow.ts:42): `. `AgentEditorContext` (`src/shared/agent.ts`) gains `pausedGame?: { scene, selected: [...] | {spawned} | {ui} }` filled by `store/agent-editor-state.ts`. Hand-edit lines labeled "(in the paused game)" in `store/hand-edits.ts`. `play_game capture` shows the outline.

## 8. Agent access (extend tools; one new tool; keep `tool-budget.test.ts` < 60,000 chars)
Pause/continue: `play_game {pause: true|false}` · identify: `play_game {pick:{x,y}}` (fractions) → targets with `madeBy` and UI hits · selection: `select_entities` (+ `ui: "ui/shop.ui.json#buy" | "card"`) · live edits: `update_entity` (live in the paused game) + `fromGame: true` · look around: `play_game {capture:true, view:{at, from}}` · kit UI: `update_entity` on ScreenStyle/GameRules · code UI: `update_entity components.uiPlace` · documents: **new `ui_screen`** `{file, from?, set?: [{node, ...fields}], force?, view?: true}` (merges; refuses hand-set fields unless `force`; `view` returns a picture with sample values, node boxes, lint lines: overflow, off-screen, low contrast) · spawn origins in `play_game` reports. Engine RPC: `game.pause`, `game.pick`, `game.captureView`, `ui.screen`; mapping in `src/main/agent/mapping.ts`, handlers in `src/renderer/src/engine-rpc/`.

## 9. Testing
Unit: `src/runtime/edit/pick.test.ts` (leaf object for submesh/bone attachment, sprite alpha click-through, hidden/destroyed skipped, copy part ids, hit order, DOM→UiHit via `gameplay/ui-fake-dom.ts`), `apply.test.ts` (dynamic teleport+stop, kinematic pose, scale rebuilds collider, children follow, `final` wakes, joint remade, unknown ids ignored, `edited` called, `later`), spawn-origin cases, `play/entity-changes.test.ts`, `start-pose.test.ts`, undo memory, `protocol.test.ts` (new messages capped/bounded), `shared/ui-doc` (round trip, bindings parser rejects code, actions, renderer golden, "make my own" equals built-in), `engine-tools.test.ts`, `tool-budget.test.ts`, shortcut-table tests.
Scripted UI (`scripts/ui-tests/scenarios.mjs`; expose `pauseEdit` in `window.__foliage` via `lib/dev-hooks.ts`): F6 from game focus pauses; click a platform → selected; drag → doc and game match; Stop, Play → starts there; undo while paused → back to game pose; sprite tint live; title card drag → ScreenStyle changes and survives restart; Look around + C back; Ask AI draft names the id; code change while paused doesn't restart; spawned object card names its maker.
Screenshots: `node scripts/shot.mjs` with `--demo ring-runner` / `lantern-hollow`, `FOLIAGE_SHOT_QUIET=1`; check the frame, bar, outline/gizmo alignment, Saved pill by eye.

## 10. Chunks
1. **Runtime edit host + protocol** (L): all new message types in `src/shared/play.ts`, `src/runtime/edit/**`, pick/apply/edit camera, shared selection outline, spawn origins, `edited` hook, UI tagging, `uiPlace` applier, protocol validation, runtime tests.
2. **UI documents** (L): `src/shared/ui-doc/**`, `src/runtime/ui-doc/**`, `UiScreen`, `game.screens`, file check, guide/reference, `ui_screen` tool, "make my own" conversion (pure).
3. **Editor pause-edit session + G5** (L/XL): controller bridge, undo memory, held restart, scene tracking, overlay (gizmo, camera, picks, hover, drops), PlayLayer bar, toolbar, commands/keys, F-key forwarding, inspector additions, Saved pill, hints, Learn/Find, Ask AI, agent context, `play_game pause/pick/view`, `update_entity fromGame`.
4. **Game UI in the paused game** (L): UI handles, kit part move/resize, inline text, `PartSettings`, code-UI place/size, UI-doc store + undo registry, Screen part inspector, Preview screens lists documents, make-my-own buttons, GameRules/Hud params.
5. **Proof and polish** (M): convert demo HUDs to UI documents, UI scenarios, screenshots, README/BUILD-PLAN, the 4g done-check.

## Implementation notes (chunk 1)

Written 2026-12-08 after the game side was built. Where the code differs from the text above:

- **Loading the edit host.** The runtime cannot tell an export from Play by itself, and exports bundle with
  code splitting (a plain `import()` in the runtime would ship as a chunk). So the *generated bundle entry*
  of Play builds passes `loadEditHost: () => import('foliage:runtime-edit')` to `boot()` (`main/game/entry.ts`
  `editHost: true`, resolved to `src/runtime/edit/host.ts` in `resolve.ts`); exports never reference it
  (checked in `export/bundle.test.ts`). `GameRuntime` loads it on the first edit message when `editor=1`,
  queueing messages meanwhile. The seam types are in `src/runtime/edit-link.ts`.
- **Live edits do not need `edit {on}`**: `set-transform`, `set-components`, `add-entities`,
  `remove-entities`, `set-entities` and `pick` work whenever the editor sends them (also while playing);
  hover, outlines, `edit-view` and the Look around camera only while editing is on.
- **Moved files**: `viewport/engine/outline.ts` → `src/runtime/render/selection-outline.ts` (also exports
  `LAYER_SCENE/SELECTED/HOVER`, `OUTLINE_COLORS`, and `outlineRect`, which the editor viewport now uses for
  its scissor rect); `viewport/engine/alphaMask.ts` → `src/runtime/render/sprites/alpha-mask.ts`;
  `compareHits`/`PICK_ALPHA`/`visibleHit`/`hitEntityId` → `src/runtime/edit/pick-math.ts`; the core of
  `layers2d/picking.ts` (`shiftToDrawn`, the hidden/locked layer test) → `src/runtime/render/layers2d/shift.ts`
  (the editor's `layers2d/picking.ts` keeps its API and calls it). The editor's look is unchanged.
- **Outlines in the game** mark meshes with the outline layers only while the outline is drawn and hide
  every scene child but the world's root for its masks (the sky is a screen triangle there). Terrain ground
  is never outlined (too big); its objects are.
- **Picking** leaves out particles, weather and see-through materials (opacity < 0.02); lights and cameras
  have nothing to hit (select them from the Objects panel). Objects whose `locked` component is true (or
  inside one) are skipped even without the editor's `locked` list.
- **`edited` hook** is `edited(change: EditChange)` with `transform` = the local pose *before* (position,
  quaternion, scale), `params` = changed parameter names, `components` = changed keys ("name", "enabled",
  "layer" included). Implemented in ScreenStyle, Hud, GameRules (card words), DayNightClock, MovingPlatform,
  Patroller, Wanderer, Enemy, Door, Switch, Pickup, Breakable, Health, Checkpoint, Spawner (retries; no longer
  gives up its hooks when it has nothing to spawn yet), PlatformerCharacter, ThirdPersonCharacter,
  FirstPersonCharacter. `set-params` calls it only while the editor has the game paused.
- **`set-transform` channels are relative to the scene file's parent** (`parent`, or the last one known).
  When the game hung the object elsewhere, the runtime converts through the world; when the editor changed
  the parent and the game had kept the file's, the game reparents too.
- **Copies in `add-entities`** may come compact (`copyOf` only) or already expanded (root + `<id>/<part>`):
  only unexpanded ones are expanded.
- **`edit-applied {later}`** keys: `terrain`, `tilemap`, `camera` (added, removed or another projection),
  `behaviors` (added or removed), body/collider of terrains and tile maps, and any component whose live
  change failed (a warning says why).
- `uiPlace` lives in `src/shared/gameplay/ui-place.ts`; the applier (`src/runtime/gameplay/ui-place.ts`) runs
  in every game, also exported ones. The inspector does not hide the `uiPlace` key yet (chunk 3/4).

### Final message shapes (`src/shared/play.ts`)

Editor → game: `edit {on, locked?}` · `pick {requestId, x, y, max?, ui?}` · `edit-hover {at: {x, y} | null}` ·
`edit-highlight {selected, ui?: UiRef | null}` · `edit-camera {camera: EditCamera | null}` ·
`edit-poses {requestId, ids}` · `set-transform {entityId, parent?, position?, rotation?, scale?, final}` ·
`set-components {entityId, components, name?, enabled?, layer?}` · `add-entities {entities}` ·
`remove-entities {ids}` · `set-entities {entities, removed?}`.

Game → editor: `pick {requestId, ui: UiHit | null, hits: PickHit[]}` ·
`edit-hovered {at, hit: EditHover | null, ui: UiHit | null}` · `edit-view {camera, size, flat, free}` ·
`poses {requestId | null, poses: {id, pose | null}[]}` · `edit-applied {entityId, later}` ·
`edit-ui-rect {ui: UiRef, rect: UiRect | null}`. `SnapshotEntity.madeBy?: SpawnOrigin` (without `stack`).

Types: `EntityPose {local, world {position, quaternion, scale}, parent, parentWorld, sceneParent?,
sceneParentWorld?, bounds}`, `SpawnOrigin {by: {entityId, entityName, behavior, source?} | null, template?,
param?, clonedFrom?, tilemap?, stack?}`, `PickHit`, `EditHover`, `UiRef`, `UiHit extends UiRef {kind, label,
rect, text?}`, `UiRect`, `EditCamera`, `Mat4`, `Quat`, `PICK_MAX` (8), `EDIT_POSES_MAX` (500).

## Implementation notes (chunk 2: UI documents)

Built on branch `wt/ui-docs`. Modules: `src/shared/ui-doc/` (`format.ts` schema + checks + migration hook,
`bind.ts` paths/templates/conditions, `edit.ts` field-by-field changes and `hand`, `own.ts` "make it my
own", `templates.ts`, `reference.ts` = `engine_reference("ui")`, `rpc.ts`), `src/runtime/ui-doc/` (`render.ts`
`UiDocView`, `theme.ts`, `read.ts` game/sample readers and writes, `screens.ts` `game.screens`, `api.ts`
public types), `src/runtime/gameplay/ui-widgets.ts` (kit drawing shared by the built-in HUD/cards and
documents; the built-in golden snapshot is unchanged), `src/runtime/builtin/UiScreen.ts` (card "Screen"),
`src/main/agent/ui-tools.ts` (`ui_screen`), `src/renderer/src/ui-docs/` (`handlers.ts` for `ui.screen`,
`picture.ts`, `add.ts`), `src/renderer/src/screens-preview/DocPreview.tsx`.

**Final API.** `game.screens`: `open(file, {pauses?, focus?, data?}) → Promise`, `close(file?)`, `toggle`,
`isOpen`, `shown` (bottom to top), `node(file, id) → {id, element, text, visible, value, style}` (setters
override, `null` clears), `data.get/set`, `on(event, fn)`, `widget(name, render)`. Engine side (exported from
`engine` for GameRules): `openRulesScreen(game, file, guard, focus?)`, `setScreenRules(game, rules | null)`,
type `ScreenRules {run(action), read(key), menuSound?}`. Internals: `ScreensImpl.replaceDoc(path, doc)`,
`reload(path)`, `press(file, id, value?)` (tests), `screensOf(game)`; `UiDocView.boxes()`, `element(id)`,
`setOverride(id, …)`, `move/adjust/activate`.

**Deviations from §6 (and why).**
- Node types: added `controls` (the how-to-play row, so "make it my own" keeps the title card's controls);
  `keys` uses field `key` (an action such as `jump` or `move`, or `pick` / `back` / `choose` / `pause` for the menus' keys; `move` falls back to the menus' arrows only when the controls have no move action); text `role`
  (title, subtitle, line, body, small, highlight) instead of per-node styles for the card's typography.
- Actions: added `newGame` and `next` (the title and win cards need them); `open` also takes
  `builtin:help` (GameRules' how to play). `rebind` waits for a keyboard key only (controller buttons stay
  in `builtin:settings`). A `close` or Esc on one of GameRules' cards goes to the rules (pause → resume).
- Paths: besides the listed ones, `rules.timeLeft|text|state|saved|checkpoint|next|title|howToPlay`,
  `player.healthFraction`, `inventory.<name>.icon`, `inventory.items`, `game.device|name`, `scene.path`,
  and `item.*` / `index` in list templates. Formats: `clock`, `percent`, `int`, `upper`, `lower`, `0.0`.
- Styles use ScreenStyle's param names (`textColor`, `panelColor`, `accentColor`, `rounding`…) with
  `textSize` as a multiplier and `panelOpacity` 0..1, plus `align` and `background`; they overlay the theme
  field by field (ScreenStyle's "own colors" is all-or-nothing). Documents also have `sample` (preview
  values) and `hand` uses `"@doc"` for the document's own fields.
- The frame hook: `FrameParts` gained optional `screens` (`frame.ts`, called in normal and paused frames,
  before input edges are cleared); `GameRuntime.screens` is picked up by `runFrame(this, …)`; the test
  harness attaches screens headless (no DOM: state and actions only, `press()` for tests).
- GameRules keeps deciding when; with a file param set it opens the document instead of the kit card (a
  missing or broken file warns and falls back to the built-in card). Settings, How to play and "New
  game?" stay built-in cards. Hud `layout`: the kit draws no hearts/counters but keeps prompts, messages,
  dialogs and the boss bar; GameRules' lives/time readout stays the kit's (`hudShows` doesn't know a
  document's counters, so a collect goal's pill can show beside a document counter).
- `look: "game"` without a Hud or GameRules in the scene: Pixel in 2D, Clean in 3D (as GameRules decides).
- The tool budget in code is 72,000 (not 60,000): `ui_screen` costs 1,260 characters; all tools 70,058.
- `ui_screen view` draws the document off screen in the editor page with the game's renderer and copies
  it into a PNG through an SVG `foreignObject` (project images inlined; a project font file is not loaded
  in the picture). Lint: placed nodes partly outside the view, text wider than its box or its container,
  text contrast below 3:1; checked at the picture's size (960×540), 640×360 and 420×760.
- The hand-kept rule: `checkProjectFile(path, text, before?)` compares with the text before the write
  (`WriteBefore` in `file-check-hook.ts`, filled in the existing PreToolUse hook for Write/Edit/MultiEdit of
  `.ui.json`; 3 lines in `claude.ts`). Shell commands that rewrite a document get the validity check only.
- Add › More gained a "Screens" group of five items (Menu screen, Shop screen, HUD panel, Settings
  screen, Dialog screen) instead of one "Screen…" dialog: each writes `ui/<name>.ui.json` and adds an
  object with the Screen behavior. Preview screens lists the project's documents ("Your screens") and
  draws them read-only with sample values; moving and sizing them by hand is chunk 4.
- The inspector shows the UiScreen card as "Screen" (`BEHAVIOR_TITLES` in `behavior-model.ts`).

**To wire after merge.**
1. `set-ui-doc {path, doc}`: declare it in `src/shared/play.ts` (HostMessage) and its protocol checks, and
   send it from the UI-doc store (chunk 4). The runtime already handles it: `attachScreens` listens to host
   messages and calls `ScreensImpl.replaceDoc(path, doc)` (it validates the document).
2. `files-changed`: the runtime already reloads `.ui.json` paths (its own host listener in
   `attachScreens`); the editor side must forward them: add `.ui.json` to the play controller's
   `project:fileChanged` filter (`play/controller.ts`, untouched here).
3. Nothing else is left out: `game.ts` has the attach (one field + one line in the constructor, marked),
   `api.ts` one `screens` member, `index.ts` one export block.
4. For G3/chunk 4: document roots carry `data-ui-doc=<path>` and nodes `data-ui-node=<id>`;
   `UiDocView.boxes()` gives node rects; hand edits should go through `applySets(doc, sets, { byHand: true })`
   so `hand` is kept; GameRules' document cards are `rules` screens (their buttons call `ScreenRules.run`).

**Verification (this chunk).** typecheck, `lint --quiet`, build: pass. Vitest (4 workers): all pass except
`main/game/builder.test.ts`, `main/export/run.test.ts` and `main/export/bundle.test.ts`, which fail the
same way on a clean checkout of this worktree ("the engine package three could not be loaded": its
`node_modules` is a junction); `main/game/type-check.test.ts` can time out under the full run's load and
passes alone (it also checks the engine declarations, `game.screens` included).

## Implementation notes (chunk 3: the editor session and G5)

Written 2026-12-08 after the editor side was built. Modules, all in `src/renderer/src/play/` unless noted:
`entity-changes.ts` (pure diff → live messages), `edit/bridge.ts` (`LiveBridge`: per-frame coalescing,
final moves, undo overrides), `edit/session.ts` (editing on/off, picks with a 500 ms timeout, hover with
one question in flight, poses, highlight, locked list, "Saved" notes, undo memory hook), `edit/store.ts`
(`pauseEditStore`), `edit/start-pose.ts`, `edit/undo-memory.ts`, `edit/click.ts` (pure click rule),
`edit/view-camera.ts`, `edit/overlay-engine.ts` (`PausedEditOverlay`), `edit/PausedEdit.tsx` (bar, pills,
cards, hover pill, arrow, drop hint, menu host), `edit/ObjectMenu.tsx`, `edit/inspector.tsx`,
`edit/actions.ts` (Start here, maker lookups, Ask AI texts), `edit/teach.ts` (in-the-moment hints),
`edit/handle.ts`, `edit/ui-handles.tsx` (chunk 4's slot), `edit/opener.ts`, `edit/dev.ts`
(`window.__foliage.pauseEdit`). Shared: `world/structure.ts selectTargetFor`, `world/drop-actions.ts`,
`main/app-shortcuts.ts`, `learn/entries/pause-edit.ts`, kit `SectionBadges` (`components/ui/field-mark.tsx`).

**As built, where it differs from the text above**
- **Handles use the game's camera as reported** (`edit-view`), never the Look around controller directly:
  they always sit exactly on the picture the game drew. While orbiting, the handles follow the game's next
  frame (one frame behind the pointer); drags happen with a still camera, so they never lag. The
  `CameraController` only turns input into an `edit-camera`; it gained a `fov` field (the game camera's,
  50 for the editor) so entering Look around never jumps.
- **Poses follow the bridge.** Every `set-transform` the bridge sends also updates `pauseEditStore.poses`
  (`withChannels`, what the game will do), so the handles and the inspector's "Moved during play" move with
  the drag at once; `edit-poses` refreshes the selection after committed changes and selection changes, and
  the game's own `poses` after F7 keep it true.
- **Coalescing** is per object per animation frame while a scene gesture is open; when the gesture ends
  (which changes no document) the bridge sends one `final` move of every channel the drag touched.
  `set-components` also carries `locked`, custom components, and `behaviors` when one was added or removed
  (the game answers `later: ['behaviors']`); parameter edits stay `set-params`.
- **Undo memory** is recorded for drags of the handles only (not for typed inspector values).
  `sceneStore.onHistoryMove(listener)` (`store/scene.ts`) runs just before the document changes in
  undo and redo; the bridge then replaces the undone step's channels with the remembered game pose.
- **The viewport stops drawing while Play covers it** (it still syncs every change): no second render per
  drag step. It draws once when Play stops.
- **F5/F6/F7/Shift+F5 always come from the main process** (`app-shortcuts.ts`): the page never sees those
  key events itself any more (so nothing runs twice); synthetic page events still reach `shortcuts.ts`.
  `runForwardedShortcut` keeps the old rules (an open menu or dialog owns the keyboard, F7 repeats).
- **Commands**: Q/W/E/R/X act while the paused game is in front (`handlesInFront`); F frames the selection in
  the paused game (Look around); new `play.lookAround` (C); Esc also lets go of a spawned object or UI piece.
  Delete, Mod+D, Mod+C/V, Mod+Z/Y were already available while playing. Paste puts things where the
  pointer is in the paused game (`world/clipboard.ts setPastePointSource`). Arrow-key nudges in 2D are not
  done in the paused game.
- **2D drags**: the flat move snaps to the grid (Tool options) but not to other objects (the game does not
  send other objects' bounds). Surface riding and side snapping of `WorldTools` are not used on the paused
  game (they measure the editor's scene, not the game's).
- **Banner "The game is in X · Open it here"** lives in the edit bar's middle, not a separate banner. The
  controller's scene check compares with the scene the game is in.
- **Look badge** sits top right under the bar's row (a camera, "Your camera · C game view"); the bar says
  "Your view" and its button becomes "Game view".
- **First-pause card**: counted globally (`foliage.pauseEdit.seen`, shown until "Got it" or 3 pauses), and it
  goes at the first selection. The "Want to change something? Press F6" prompt when the game opens its own
  pause menu is not done: the editor hears nothing when the game pauses itself.
- **Saved pill** texts: "Crate starts here now / turned like this / this size" for Move/Rotate/Scale steps,
  "Saved: <step>" otherwise, "Saved · shows the next time you play" with `later`; the AI's steps and reloads
  are not noted. One Undo button.
- **Hover**: the pill names what is under the pointer after 150 ms and hides over what is already selected.
  The game's hover outline is the editor viewport's (thin, light); clicking empty sky in a 2D scene selects
  the sky sprite (what the game draws there), as in the viewport.
- **Clicking UI pieces** selects them (`pauseEditStore.ui`): accent box with its name (`ui-handles.tsx`), the
  inspector's "UI part" card shows Screen style's rows for that part and the card's words
  (`PartSettingsBody`, extracted from `ScreensPreview.tsx`), code UI shows "Made by ScoreDisplay on Game" and a
  UI document node shows its file; all have Ask AI. Moving and resizing them is chunk 4.
- **Agent** (by a helper agent; see its notes in the code): RPC `game.pause {pause}`, `game.pick {x, y}`,
  `game.view {at, from?} | {off}`; `play_game` fields `pause`, `pick` (fractions), `view` (with capture; the
  user's view is put back when Look around was off); `update_entity fromGame` (single and in `updates`);
  `pausedGame` in the editor context (`{scene, selected, spawned, ui}`); hand-edit lines end "(in the paused
  game)"; `engine_reference("pause")`. `select_entities` has no `ui` field. Tool budget 70,981 of 72,000;
  `play_game` is at 2,964 of its 3,000.

**For chunk 4 (UI handles, UI documents)**
- The slot is `play/edit/ui-handles.tsx` (`UiHandles`), rendered inside the overlay's container. The
  overlay's canvas is appended after React's children, so handles that take the pointer need `z-20` (or more)
  and `pointer-events-auto`, and should `stopPropagation` on pointerdown. Read `pauseEditStore.ui`,
  `uiRect` (kept up to date by the game's `edit-ui-rect` while selected) and `hover?.ui`.
- Selection: `clickTarget` (`edit/click.ts`) returns `{kind: 'ui', ui}`; the overlay sets
  `pauseEditStore.setState({ ui, uiRect: ui.rect, spawned: null })` and clears the scene selection; the session
  sends `edit-highlight {selected, ui: uiRefOf(ui)}`. Alt+click looks past UI. A double-click handler for
  retyping text does not exist yet (add one in `overlay-engine.ts` for `kind: 'ui'`).
- Inspector: `GameUiCard` in `edit/inspector.tsx` (move `PartSettingsBody` to `screens-preview/PartSettings.tsx`).
  Ask AI: `askAboutUi(ui)` in `edit/actions.ts`. "Saved" note: `noteSaved(text, { undo: true })`.
- The UI-document store the inspector and handles expect (`src/renderer/src/ui-docs/store.ts`): per path
  `get(path) → UiDoc | null`, `apply(path, sets, { byHand: true, label })` (one undo step through
  `applySets`), `beginGesture(path) / updateGesture(path, sets) / endGesture(label)` for drags, joining the
  world's undo through a registry that generalizes `terrain/store.ts`'s `worldUndoTarget` (scene, terrain,
  UI docs ordered by history stamps), saving with `project:writeFile`, and posting `set-ui-doc {path, doc}`
  to the game (declare it in `src/shared/play.ts` and `play/protocol.ts`; the runtime handles it).
- Code UI place: `components.uiPlace` on the owner (`shared/gameplay/ui-place.ts`); the bridge already
  sends it in `set-components` and the custom-data card no longer shows it.

**Known gaps**: 2D arrow-key nudges and object snapping on the paused game; the game's-own-pause-menu
prompt; double-click to retype UI text (chunk 4); the "Moved during play" note also shows for things that
only bob or spin in place (it is true, but noisy for pickups); drops show their hint only for real drags
from Assets (the payload is peeked); spawned objects have no handles ("later" in §3).

## Implementation notes (chunk 4: the game's UI by hand)

Written 2026-12-08. Modules: `src/renderer/src/ui-docs/` `store.ts` + `sync.ts` (UI-document store),
`ui-edit.ts` (what a picked piece is and how a drag writes it), `box-math.ts` (snapping, sizing from the
anchor, a box back to a place), `own-actions.ts` (Make this screen my own), `NodeSettings.tsx` (the
"Screen part" section, `AnchorPicker`); `src/shared/ui-doc/merge.ts` (`keepHandFields`, `revertStep`),
`own.ts` `ownScreenOf` / `ownNodeFor`; `play/edit/ui-handles.tsx`, `ui-drag.ts`, `ui-select.ts`;
`screens-preview/PartSettings.tsx` (`PartSettingsBody` moved here, `MakeOwnRow`), `DocPreview.tsx`
(now editable).

**As built, where it differs from the text above**
- **The whole piece first.** The runtime's `UiHit` gained `outer` (a UI document's top-level node, or the
  built-in card a button or title is on, with its box). A click selects the whole piece; a second click
  inside it selects the part under the pointer (the editor's rule for copies); a double-click goes
  straight to the part and retypes it. Hover outlines and the hover pill show what a click would pick.
- **Handles.** Selection outline + name pill; the size handle sits on the corner across from where the
  piece grows from (its anchor), and sizing is measured from that point so the corner stays under the
  pointer; UI-document nodes also get a width handle. The body is dragged from the overlay's canvas: a
  press on the selected box drags it at once; a press-drag on another piece selects it (whole first)
  and drags it. The box is drawn ahead of the game where the result is exact (built-in parts,
  top-level nodes, code UI); for parts inside a panel the game's box is shown. Esc cancels a drag.
- **Snapping** (Preview screens had none): a box's middle and edges snap to the view's middle and edge
  margins within 6 px, with magenta guides; Ctrl turns it off. It does not follow the 3D snapping
  switch (UI always snaps unless Ctrl is held).
- **Parts inside a panel** (nested nodes) don't move by drag: a note says they follow the layout, and
  the inspector has Order (move up / down). Their corner sets `style.textSize`, their side handle
  `width`. Drag-to-reorder is not done.
- **Built-in parts** write ScreenStyle through the scene (`writeStyle`). When the scene had no
  ScreenStyle, the first hand edit adds it to the GameRules (or Hud) object; the runtime now starts
  ScreenStyle at once when the editor adds it (`LIVE_ADDED_BEHAVIORS` in `runtime/world.ts`); any
  other behavior added while playing still shows "Next play".
- **Make this screen my own** (offer next to the piece, the part's inspector card, Preview screens) is
  one scene step through `commitWithFile` (undo puts the file in the trash, redo writes it back); it
  never writes over an existing file (`ui/title-2.ui.json`); the document is in the store and sent to
  the game (`set-ui-doc`) before the setting names it. GameRules' `edited` shows the card again when
  its file setting changes (also on undo). The selection moves to the same thing in the new document
  (`ownNodeFor`: by the button's words setting; the card → `card`, the HUD → `hud`). The offer sits
  outside the card so it never covers it.
- **The UI-document store**: one document per file, read when first needed; a step per hand edit,
  stamped on the shared clock and in the world's Ctrl+Z through a registry (`addWorldHistory(name,
  history)`; `registerWorldHistory` is the sliders' slot, unchanged behavior). Undo and redo apply only
  what their step changed and nobody changed since (`revertStep`, a three-way merge per field), so
  Claude's later edits stay. A file Claude rewrote is taken with every hand-set field put back
  (`keepHandFields`) and written back when that changed it; a change that arrives during a drag waits
  for its end; a file that went takes its document and steps with it. Saves follow each step; they are
  flushed before Play, before `ui_screen` reads the file (which also ends a drag in that file), when
  the window closes and in `flushEditorSaves`. The controller posts `set-ui-doc` for every changed
  document (also when one is first read: a harmless redraw).
- **Saved notes** for UI: "Ring count stays here now / this size now / this wide now", "“Start” button
  says this now". The edit bar moves to the bottom (into the bottom stack) while the selected piece is
  under it.
- **Inspector**: built-in part → `PartSettingsBody` (a clicked button's or title's words first, marked;
  Make this screen my own); a dialog box → "Select <speaker>"; a document node → "Screen part" (Text,
  Does, Shows, Look with More, Place or Size, Order); code UI → "Made by X on Y · file", View code, and
  "Place and size" (`uiPlace`).
- **Preview screens** edit documents with the same math and the "Screen part" panel; documents are
  listed by their names. Making a card or the HUD one's own there switches the preview to the file;
  "Show it here" when it already is.
- **Agent**: `select_entities` takes `ui` ("ui/shop.ui.json#buy", "hud", "card:title",
  "card:title#startText"); `select_entities` is 595 characters, all tools 71,143 of 72,000;
  `engine_reference("pause")` explains it and the hand edits; the user's UI-document steps reach
  `handEdits` as coarse lines by step label (`turn-edits.ts editorSteps`).

**Known gaps**: drag-to-reorder parts inside a panel; arrow-key nudges for UI pieces; HUD built-in
parts have no tagged pieces inside, so "Make the HUD my own" is offered on the HUD part's card and in
Preview screens rather than from a drag; an open retype field loses its uncommitted words on
Continue; `.ui.json` thumbnails in Assets are not done.

## Review fixes (objects)

Written 2026-12-08 after an independent hands-on review of objects in the paused game, the shared drop
rules and the paused-editing chrome. What changed, by finding:

1. **Things that move by themselves follow a hand move.** Any behavior now follows, including ones that
   never heard of `edited`. While a behavior's `setup` or `start` runs, the world notes when it reads its
   own object's transform through the public getters (`position`, `rotation`, `quaternion`, `scale`,
   `getWorldPosition`, `getWorldQuaternion`; engine helpers such as `addCharacter` go through
   `object3D` and don't count). A final hand move (`setTransform(..., final)`) restarts the instances
   that read their start and have no `edited` hook, in place (`SceneWorld.restartInstance`):
   - `destroy` runs, the instance is disposed (owned listeners, timers and UI go), and the objects it
     spawned during setup/start are destroyed;
   - `setup` and `start` run again with the same live params, in the same slot, and the update lists
     are compacted (nothing runs twice).
   If setup throws, `edit-applied {later: ['behaviors']}` makes the inspector show "Next play" and the
   Saved note says "shows the next time you play". Behaviors with `edited` only hear `edited`. The demos'
   own behaviors implement it and keep their motion going from the new place (Wisp's center, Gem and
   Collectible's base height, Parallax's base). So do ThirdPersonCamera, Companion and Enemy, which
   re-home their Mover (`Mover.rehome()`). FollowCamera2D and TopDownCharacter have an empty one, so a
   restart never wipes their state. The guide's `edited` line and `engine_reference("pause")` say it.
   Tests: `runtime/edit/restart.test.ts`. UI scenario: "Pause and change things that move by
   themselves" (a code-made `Drifter` without `edited`, and Ring 1).
2. **"Start here" finishes.** The 4 cm came from every forced `syncCharacterStart` (each hand move)
   lifting characters out of the ground at once. Hand moves now call `PhysicsWorld.placeCharacter`: the
   body goes exactly where it was put and frees itself at its next move after Continue, as at game
   start. Changing `depenetrate` instead broke stress tests, so it stays. On the editor side:
   - "Moved during play" (`start-pose.ts movedDuringPlay`) uses 3 cm / 1° / 1 %.
   - For objects with behaviors, only a move past their reach counts (0.3 m, or a quarter of their
     size); turns and sizes don't (pickups bob and spin).
   - Where the game stands an object right after its start changed is remembered
     (`pauseEditStore.settled`) and counts as "at its start", so an engine placement offset can never
     loop.
   Tests: `play/edit/start-pose.test.ts`, `play/edit/actions.test.ts`.
3. **Dropping images** (shared drop rules, normal viewport too; `world/placed-art.ts`,
   `placed-art-io.ts`):
   - In a scene with a pixel-perfect camera, a plain image becomes a sprite sheet beside it at the
     scene's pixels per unit with nearest filtering (an 80×16 PNG at 16 px/m is 5 × 1 m). A sheet file
     is written because a plain image draws at 100 px/m, smoothed.
   - An existing `x.sprite.json` (or a sheet in the folder naming the image) is used instead of the raw
     strip.
   - Alt-replacing keeps the pixel scale when old and new art are both pixel art at it (crisp pixels
     win over squeezing). Otherwise it keeps the world size along the longer side, uniformly.
   - Solid-looking images in 2D platformer scenes get Collision ("Match the image"). Animated,
     sparse, very tall, background-layer and pickup or scenery names stay walk-through.
   - Tool options has "Dropped art is solid" (on by default, in 2D and 3D); removing Collision in the
     inspector undoes it for one object.
   - In the paused game, 2D drops land on whole art pixels.
4. **Duplicate while paused** (Mod+D, the object menu: `actions.ts duplicateInPausedGame`) puts each
   copy where its original is in the game, shifted to the view's right by about half its width. That
   is the copy's start, in one undo step, so it is never "Moved during play".
5. **Backdrops.** `PickHit.backdrop` and `EditHover.backdrop` are set by the runtime (`edit/pick.ts
   isBackdrop`): the object's `backdrop` component (or one it hangs from) says so (`false` opts out),
   else its bounds cover 60 % or more of the view (a 7×7 ray grid).
   - A plain click goes through backdrops (`click.ts`). Over nothing else it selects nothing, lets go
     of the selection and says "Alt+click selects Ground" in the toolbar. Alt+click selects them, and
     one already selected stays in reach.
   - The game draws no hover outline and the pill no name for them.
   - The setting is in both object menus as a check item, "Backdrop (clicks go through…)"
     (`world.backdrop` command), and is hidden from the custom-data card.
   - Ring Runner's Ground and Lantern Hollow's Sky, Mountains and Forest have it, as do the grounds
     made by "add playable character" (2D and 3D).
   - The editor viewport is unchanged: there you click to build, and grabbing the ground on purpose is
     common.
6. **Dropped models are solid** by default ("Exact visible shape" for still models, so doors and
   overhangs stay walkable; the automatic capsule for skinned ones; none for tiny or pickup-like
   names), like Shapes from the Add menu. One switch in Tool options turns it off. Solid by default is
   the better choice for non-developers: walking through a house reads as a bug, and the switch and
   the Collision section are easy to find.
7. **Tidy saved values.** "Start here" and paused Duplicate round to centimeters (whole art pixels in
   pixel-art 2D), 0.1° and 0.01 of scale. Drags of the handles go through `tidyDragged`: axes the
   handle moved are tidied (snapped values only lose float noise); axes it didn't move keep the saved
   value when the game has them there, else take the game's. So an X drag no longer writes Y 0.3999,
   and a turn no longer writes Z −0.0027.
8. **Inspector numbers** in a narrow VectorField (`@container/num`, under 64 px) draw a size smaller
   instead of cutting "−0.94" to "−0.9". **Pixel-art scale** snaps to whole steps (1×, 2×, …; never
   below the step) for sprites in scenes with a pixel scale, in the paused game and the viewport (Ctrl
   frees it; `placed-art.ts pixelArtScaleStep`). GizmoDrag's axis scaling never snaps to zero.
9. **No editor chrome over the game's picture.**
   - The edit bar lives in the viewport toolbar's row (`PausedToolbar`): Paused or "Your view", the
     selection's menu, Ask AI, Show settings, Look around.
   - The transport's pause button reads "Continue" while paused (`data-testid=pause-continue`).
   - Right of the transport, `PlayToolbarNotes` shows one note at a time: the Saved note with Undo
     (8 s, and the time stops while the pointer is on it; a newer note replaces it), the hint line,
     the first-pause tip ("Your changes are kept · Got it"), "Want to change something? Press F6"
     while the game's own pause menu is up (the first 3 times; the runtime now posts
     `game-paused`), and "Game code changed · Restart".
   - The Look around badge, the bottom pills and the center card are gone. Over the game there is
     only what follows the pointer (hover pill, drop hint, menu, UI handles) and the edge arrow to an
     off-screen selection.
10. **Hover.** The paused game's hover outline has a dark band and a 2 px light stroke (alpha 0.9; the
    selection stays stronger). The editor viewport's hover is unchanged. The name pill goes at once
    when a drag or drop begins and never comes back from a late answer. Drop hints use friendly names
    and say what Alt does with and without it held.
11. **2D drags stay under the pointer** (`play/edit/flat-snap.ts`): between grid lines the object
    moves by whole art pixels (pixel art) or freely; its edges snap to a grid line only within 8
    screen px, and a guide line shows where. 2D arrow-key nudges work in the paused game (a pixel,
    Shift a grid cell, one undo step "Nudge X"; listed in the shortcut table). A quick 2D drag let go
    before the game answered its pick (picks take 100-200 ms to come back) still moves the object, to
    where it was let go, instead of turning into a click. This also made the 2D UI scenario reliable.
- **Toolbar layout**: while playing, the transport sits at the right end of narrow toolbars (centered
  from 1040 px), so it never shifts when the frame rate or the selection's name changes width.

**Still rough**
- A behavior that caches its start lazily in `update`, or reads `entity.object3D.position` in setup,
  is not detected and still snaps back.
- Backdrop guessing by view coverage can catch a big hall the camera stands in; Alt+click or the
  object menu's Backdrop (off) fixes it.
- The F6 prompt shows whenever game code calls `game.pause()` (GameRules does so only for its pause
  menu; a game's own code may pause for other reasons).
- At narrow viewports (about 800 px) long notes truncate in the toolbar row.
## Review fixes (game UI)

Written 2026-12-08 after an independent hands-on review of chunk 4 (branch `wt/fix-ui`).

**Broken things fixed**
- **Retyping crashed the editor.** `InlineText` ran `onEditingChange` as an effect with an expression body,
  so a callback returning `false` became the effect's cleanup (`destroy_ is not a function`). Braces there
  and in every `onEditingChange={(e) => !e && …}` caller (Layers, Parts, Timeline, Preview screens, the
  paused game). The paused game's overlay and every viewport overlay (Preview screens, world handles,
  terrain, tiles, light handles, Try the character, the sound ring) sit in an `OverlayBoundary`
  (`shell/PanelBoundary.tsx`): an error there shows "… stopped working. Your changes are kept · Try again"
  instead of blanking the editor. Retyped words are kept when the field goes away mid-edit (Continue,
  Stop): `InlineText commitOnUnmount`.
- **Cards stuck at 96 % and 16 px low.** `renderScreen` drew the entrance pose whenever its cache key was
  reset (any setting, look or view change); now only `showScreen` of a card that was not showing does
  (`renderScreen(entering)`). Exported games too; test in `ui-style.test.ts`.
- **Redo lost edits made after "Make this screen my own".** `file-undo.ts` gained `onFileStepMove`
  (called from `onHistoryMove`, before the scene changes) and `replaceFileStepAfter`; the UI-document store's
  `fileRestored` takes the document away / back at once and keeps its own steps (only a file removed from
  outside drops them; a save still in flight can't make a removed file look present). The runtime forgets a
  removed file quietly (`ScreensImpl.reload`), so undo no longer warns in the Console. Tests: store and
  screens.
- **"Make this screen my own" changed the screen.** The document now draws exactly like the card:
  `own.ts` writes the card with `gap: 0` and a spacer before each part carrying the kit's margin (in em of
  the card's font; a spacer hides with its part), the renderer measures its root font like the kit, gives
  top-level boxes `width: max-content` (no wrapping at 50 % of the view), keeps the look's panel font size
  (storybook's 1.05em), sizes buttons `9em` inside their padding, and draws subtitle / controls / small text
  in whole pixels in the pixel look. The built-in card's pixel look now uses whole pixel units for its
  margins, smaller text and the button gap too (it had half pixels: blurry edges), and its buttons say
  `box-sizing: content-box` (the editor's preview had border-box from the page's CSS, so Preview screens
  drew narrower buttons than the game). Golden snapshots updated for that. **Check**:
  `ui-docs/own-compare.ts` draws each built-in card (title, pause, win, game over) beside its own copy in
  pixel, clean and storybook at 960×540, 420×760 and 1600×900 and compares the boxes of the card, the
  title's words, every button and the hint's words (1 px); the UI test runs it (`pauseEdit.compareOwn()`),
  all equal. A unit test checks the spacers. Not equal yet: a title picture smaller than its height setting
  (the document's image is drawn at that height, the card's at most that), and a card taller than the view.
- **Code-made UI's handle.** `sizeSides` uses the same anchor as the drag (`codeAnchor`: the one set, else
  the view corner or edge nearest it); the handle is measured where the piece was before the drag, so it
  never jumps; the inspector's "Grows from" shows that anchor. Test `ui-docs/ui-edit.test.ts`.

**The owner's flow, now 4 steps**: pause → click the button → drag its corner → Continue.
- **A click on a button selects the button** (built-in card choices and document buttons, toggles,
  sliders, choices; `isButtonHit` in `ui-select.ts`); words and parts inside a panel stay whole-first. Why:
  a button reads as a thing of its own and is what people change most; a title reads as part of its card.
  The hovered document is read on hover so its buttons are known at the first click.
- **Dragging a part that follows a layout moves its whole piece** (and selects it): a built-in button, a
  part inside a panel. Drag-to-reorder inside a panel is still not done (Order in the inspector).
- **Sizing a built-in button or words makes the screen one's own on the way**: `ui-drag.ts convertingDrag`
  converts on the first move, sizes the same node of the new document, and folds both into the one scene
  step that wrote the file; Esc undoes the conversion; a click on the handle without a move changes
  nothing. Note: "Made the Title screen your own so this button can change on its own · ui/title.ui.json ·
  Undo". The inspector keeps the explicit "Make this screen my own" and gains a typed **Size** (%) for a
  built-in button (same one-step conversion, `ownAndChange`).
- **Undo of the conversion** moves the selection back to the built-in button, redo to the document's
  (`play/edit/own-in-game.ts`); Preview screens goes back to the built-in screen when its file goes.

**Other changes**
- Preview screens: the game's view is drawn on a stage the size and shape of the viewport, in the space the
  bar and the settings panel leave free (`stageRect`), the world dimmed around it; the panel no longer
  flips sides; folding it puts a "Settings" button in the bar. The hidden built-in layer is hidden with
  opacity (its how-to-play box set its own visibility and showed through, the "smudges" behind the Clean
  dialog). The Screen card (`UiScreen`) has Preview screens, opening its file; a Hud with a layout file does
  too, with a note that its hearts and counters now live in that file. Assets draws `.ui.json` files as
  small pictures (`UiDocThumb`) and double-click opens them in Preview screens.
- Owned HUD: `look: "game"` (the Hud card's Look keeps applying); Hud's Health, Counters, Show totals,
  Where, Health per heart and Health of hide while a layout file is set (`when: {layout: ['']}`). Sample
  counters match the built-in preview (coins 3 / 10, others 1).
- Handles: 24 px hit targets around the small squares; a press just outside the selected piece (a near miss
  of a handle) moves nothing; arrow keys nudge the selected piece 1 px (Shift 10 px), a burst is one undo
  step; the name label sits beside the whole card (else over or under it), never over the next button.
- Words: status bar names the selected UI piece; the inspector lists the title picture and colors under
  "Picture and color", not "Words"; labels 104 px wide ("Game-over color" fits). Ask AI about a UI piece
  names it once, its file (code UI: the behavior's file), what it says and its size and place; the chat's
  file chip is the UI file.
- Looks: smooth vector icons for clean and storybook (hearts with halves, coin, ring, key, gem, star,
  potion, arrow, bomb, apple, scroll, life, clock, sword, flag); the pixel look's font is Tiny5 (OFL,
  inlined in `gameplay/pixel-font.ts`, license in `gameplay/fonts/`); the HUD panel template's health bar
  is labelled and shows only when the player has health.
- Dev hooks: `pauseEdit.compareOwn()`, `pauseEdit.addScreen(id)`; `dev:click` takes `count` (double-click).
- UI tests: the 2D UI scenario now walks the owner's flow (one click on a button, size it, Continue), Esc and
  Enter and Continue in the retype field, one undo / redo of the conversion with no Console warning, and
  runs `compareOwn`. The 2D objects scenario picks a platform that is not under the game's UI. That
  scenario stays timing-sensitive on a busy machine (a pick answered later than the scripted 200 ms drag
  counts as a click; seen on this branch and, with the same pick latencies, on the base commit).

**Known gaps**: drag-to-reorder inside a panel; the image-height difference above; a typed Size for a
built-in button always starts from 100 %.

## Rough edges, round 2

Written 2026-12-08 (branch `wt/rough`), the owner-approved follow-ups to the reviews above.

1. **Guesses are shown, with one click to change them.**
   - *Dropped art* (`world/placed-art.ts guessSpriteSolid` / `guessModelSolid`, both drop routes through
     `ViewportEngine.placeAssets`, the paused game included): strongest signal first: the person's
     remembered choice for the file; Tool options' switch; the scene (only side-view 2D scenes with
     gravity have ground; 3D sprites and top-down scenes are scenery); a 2D scenery layer (parallax not 1,
     or named background, sky, far, foreground, front, decor: `shared/layers2d/scenery.ts`); another
     layer than the player's (a player behavior, or an object called or tagged Player); then the art
     (taller than most of the view, animated, a pickup or scenery name, mostly empty); only then "fills
     its frame". Each guess carries a reason (`ArtReason`). Models: remembered, switch, tiny, names,
     else solid like Shapes. The note says it, the reason is its tooltip, and its one button flips it
     in one undo step ("Ledge is solid · Make it scenery" / "Make it solid"; several: "… and 2 more are
     solid · Make them scenery"; `world/art-guess.ts`). It shows as a pill in the viewport's bottom
     zone (`world/ui/GuessNotes.tsx ArtGuessPill`, zone key `art-guess`) and, in the paused game, among
     the toolbar notes (`PlayToolbarNotes`; the newest of Saved, the drop guess and the backdrop note
     shows, 8 s, held while hovered; the bar's own "Click anything" words step aside while a guess note
     shows). The choice is remembered per file (the sprite's image or sheet, the model file) in
     `.foliage/art.json` (`{format: "foliage.art", version: 1, solid: {path: bool}}`, newest 2000;
     `world/art-choices.ts`; read through the new `project:readDataFile`, because the game protocol
     serves no dot folders). Tool options' hint says so.
   - *Backdrops* (`runtime/edit/pick.ts backdropWhy`): `backdrop` component (`false` wins: the person's
     choice per object), then `marked` (on it or what it hangs from), `ground` (terrain or tile map),
     `layer` (2D scenery layer), `behind` (2D, another layer than the player's), then `cover` (60 % of the
     view). `PickHit`/`EditHover` carry `backdropWhy` (protocol: unknown reasons from a newer game are
     dropped, the hit kept). A plain click that goes through one says "Sky is background, so clicks pass
     through · Make it clickable" (`play/edit/backdrop-note.ts`; tooltip: the reason and "Alt+click
     selects it anyway"); the button writes `backdrop: false` on the object ("Make Sky clickable", one
     undo step, also the object menu's label now) and selects it. Game-made objects get "Select it".
   - Demos and templates: every gameplay object of Lantern Hollow is on the World layer (the player's);
     Sky, Mountains and Forest are marked; Ring Runner is 3D. The 2D template's background and
     foreground layers are scenery for both rules.
2. **Things that snap back after a hand move** (`runtime/hand-moves.ts`, `SceneWorld.watchHandMove`,
   `callWatched`, `restartSnapBacks`): every hand move (`setTransform`) records the object's local pose
   before the move and after it; once the move is final and the game runs, each of the object's behavior
   hooks (`update`, `fixedUpdate`, `lateUpdate`) is measured (its own position change, summed per
   behavior). A behavior whose own writes take the object back by the move's reverse (±30 % of the
   move, at least 4 cm) within 0.5 s of game time and keep it there for 0.2 s (moving on less than a
   fifth of the move) pulled it back; turns (≥ 10°) and sizes (≥ 10 %) count only as a jump back in one
   hook call. Physics never counts (it moves things outside hooks), nor does something walking back
   along the way it was moved (it passes the old place), nor a move undone before Continue. The object
   is put back where it was put (the channels pulled back), the behavior restarts there with
   `restartInstance` (once per move), and the edit host posts `snapped-back {entityId, entityName,
   behavior, source?, restarted}` (`world.onSnapBack`, set only by the edit host, so exports never pay
   more than one null check per hook list). The editor shows a quiet line in the toolbar while the game
   runs ("“Lazy lamp” went back to its old place · restarted its Hoverer where you put it",
   `play/edit/snap-backs.ts`) and Claude's next message gets "Hoverer (behaviors/Hoverer.ts) ignored a
   hand move of "Lazy lamp" (lazy-lamp) in the paused game: …; it was restarted; add edited() to it"
   (`store/hand-edits.ts`). `check_game_code` (`game.check`) gains `notes`: behavior files that look
   like they keep their object's place for later without `edited` (`main/game/kept-start.ts`: a copy of
   `entity.position`/`quaternion`/`rotation`/`scale` or `getWorldPosition` kept in setup or start, or
   taken once in a per-frame hook: `home ??= …`, `if (!home) home = …`; comments and strings ignored);
   every engine and demo behavior passes it. `engine_reference("pause")` says both.
3. **Drag to reorder parts inside a panel** (`ui-docs/reorder.ts`): a selected part of a UI document
   inside a row, column, panel or grid drags among the others: the paused game asks the game where they
   are drawn (new `edit-ui-boxes {requestId, doc, nodes}` → `ui-node-boxes {requestId, boxes}`, at most 64),
   then an accent insertion line (horizontal down a column or panel, vertical across a row or a grid,
   in reading order) and a dashed ghost of the part follow the pointer; let go and it moves there in one
   undo step ("Reorder “to jump” keys", Saved note "… stays here now"), marked `parent` in `hand`; Esc
   goes back. Parts hidden by "shows when" keep their place. Taken out of its container (16 px beyond
   its box) the drag becomes today's: the whole piece moves. A part's first click still selects the
   whole piece, the second the part (then drag). Preview screens does the same with its own boxes (out
   of the panel: the note why). The inspector's Order buttons use the same `moveNodeTo`. The bar names
   a selected document part by its name, not its drawn words ("“to jump” keys", not "Spaceto jump").
4. **The flaky type-check test**: `vitest.config.ts` has two projects: `unit` (everything else) and
   `alone` (`src/main/game/type-check.test.ts`, `sequence.groupOrder: 1`), so the real-compiler checks
   run after the rest, with the machine to themselves; the 20 s timeout and the test's own timing
   assertion stay. Two full runs with `--maxWorkers=4`: the type checks took about 2 s each (8.6 s for
   the first, which writes the engine types), 0 timeouts.

Also: dev automation's `dev:drag` takes `press: false` / `release: false` (a held drag for a picture or
Esc), and the "Saved" check after scenario 14's drag waits for the note instead of reading it at once.

**Tests**: `runtime/edit/restart.test.ts` (lazy start in update, a lerp home read through `object3D`,
ordinary motion, physics, spinning and undone moves left alone, moves while playing, `edited` respected),
`runtime/edit/pick.test.ts` (each backdrop reason, `false` wins), `world/placed-art.test.ts` (the guess
order and reasons), `world/art-guess.test.ts` (note words, one undo step, remembered, read once),
`play/edit/backdrop-note.test.ts`, `ui-docs/reorder.test.ts`, `main/game/kept-start.test.ts`,
`store/hand-edits.test.ts`, `play/protocol.test.ts`. UI scenarios: 12 (2D pause) clicks the sky (note,
Make it clickable, undo) and drops art twice (solid, Make it scenery, remembered for the second drop);
14 adds a lazily-capturing `Hoverer` (restarted at the new place after Continue, the quiet note, Claude's
line); 16 reorders the controls hint's keys (Esc, the real drag, the game's order, hand mark, undo, redo).

**Still rough**
- A behavior that pulls its object back through physics (velocity toward a kept home) or from another
  object's hook is not caught; nor one whose pull back keeps moving (a large bob around the old home).
- The art note names the object as it was named from the file ("stone-ledge is solid").
- Reordering is within one container; moving a part into another panel is not done (Claude, or the file).
- `kept-start` is a reading of the source: a start kept through a helper function or another variable
  name pattern is missed, and a one-off copy in setup used only there is reported.
