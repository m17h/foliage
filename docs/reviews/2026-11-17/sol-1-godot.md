# Godot 4.x vs Foliage: an AI-first engine review

**Research date:** 17 November 2026  
**Repository snapshot:** `9452693` (tracked worktree clean at inspection).  
**Decision lens:** a non-programmer directs an agent to build the game, then retains practical creative control through the world, inspector and purpose-built controls.

## Key findings

1. **Do not turn Foliage into a smaller Godot. Borrow Godot's contract between code and editable data, not its entire interface.** Foliage already has this contract in behavior parameter metadata, live values, reusable object overrides and project sliders. Its next advantage should be that *everything the agent builds* receives a useful hand-editing surface—not merely that it can be changed by asking again.
2. **The largest gaps are completion workflows:** editable menus/HUD layout, durable player saves, a general scene/property animation timeline, and target-aware publishing. None should be confused with an absence of runtime UI, checkpoints, character animation or export: all four already have significant foundations.
3. **Several tempting recommendations would duplicate existing work.** Foliage has 2D/3D gizmos, snapping, multi-edit, linked reusable objects with overrides, no-code event/action links, tags, terrain sculpt/paint/scatter, tile painting/autotiling/pathfinding, spatial audio and mixing groups, animation retargeting, playtest tools, frame profiling, AI locks and per-reply restore points.
4. **Godot's durable strengths are composability, inspectability and short feedback loops.** Scenes can be tested as units; resources separate reusable data from behavior; exported values remain designer-facing. Experienced users praise responsiveness and modularity. These are product principles Foliage can adopt without exposing node classes or requiring GDScript. [Scene instances][G08], [Resources][G07], [studio experience][C04].
5. **An embedded agent is no longer a moat.** Godot's third-party tools already cover live scene operations, script repair, screenshots, synthetic inputs and, in some cases, explicit tests. Foliage's differentiator must be a coherent agent/human authoring model with understandable results, reliable verification and protected creative decisions—not tool count. [Godot AI][A04], [GDAI MCP][A05].
6. **Keep browser-first advantages, but describe the trade-offs honestly.** Foliage exports an Electron desktop package and optionally a static web folder; it does not currently export native Android/iOS packages. Its input bindings are desktop-oriented. Being built with web technology does not by itself establish mobile readiness.

### Scope, method and confidence

Read `README.md`, skimmed `src/`, and inspected the implementation files cited below. Research used only generic public queries and public Godot/tool URLs; no project name, owner information, local path or source content was sent in searches or URLs. The repository was read-only. No app, game, Claude session, build, test suite or export was run. Conclusions about functionality are **static-code findings**, not observed usability or performance results.

Godot's official archive lists **4.7.2 stable, released 18 August 2026**, and **4.8 beta3, released 9 November 2026**. This review uses stable 4.x capabilities and distinguishes older testimony from current documentation. Release notes checked include 4.5 and 4.7. A fetch of the 4.6 feature page failed, so no detailed 4.6 feature claim relies on that page. [Release archive][G01], [4.5 release][G02], [4.7 release][G03].

Current release notes reinforce the direction rather than a wholesale redesign: 4.7 adds inspector-section copy/paste, better remote-inspector folding and a 2D scene painter; 4.5 introduced experimental Control screen-reader support. Small discoverability and consistency improvements matter even in a mature engine. [4.7 notes][G03], [4.5 notes][G02].

“Equivalent” below means equivalent for the named workflow, not equal maturity, scale, performance or compatibility. “None found” means no first-class implementation found in the inspected contracts and paths; arbitrary project TypeScript can implement additional features.

### What Foliage actually contains

- `src/shared/`: Zod/data contracts, scene operations, behavior metadata, object definitions, sliders, controls, rendering/asset formats and engine RPC.
- `src/main/`: Electron host, project files/watchers, agent SDK integration, Blender/services, asset jobs, game bundling and export.
- `src/preload/`: typed editor IPC bridge.
- `src/renderer/src/`: React editor, world viewport, inspector, hierarchy, assets, specialist art/animation screens, stores, contextual learning and agent panel.
- `src/runtime/`: game/world lifecycle, three.js rendering, Rapier physics, input, behavior lifecycle, animation, terrain/tilemaps, effects, audio, gameplay/UI.
- `src/templates/`: bare 2D/3D starts. `src/demos/`: finished Ring Runner and Lantern Hollow projects.
- `resources/`, `scripts/`: bundled motion packs and development/content tooling. Existing build/output folders are not evidence that exports or tests pass today.

Projects are plain folders: `foliage.project.json`, `*.scene.json`, behavior TypeScript, `controls.json`, `sliders.json`, asset files and plan boards. The editor and game share substantial rendering/data code; Play is an isolated page, not the editor itself.

## Godot vs Foliage comparison table

**Severity:** **High** = blocks an important create–tune–finish–ship workflow; **Medium** = substantial friction or narrower capability; **Low** = polish/specialist gap; **None/advantage** = preserve and verify rather than rebuild. Platform/genre-dependent severity is stated explicitly.

| Capability | Godot 4.x | Foliage: status and code evidence | Gap and severity |
|---|---|---|---|
| 3D direct manipulation | Axis/plane move, rotate/scale, local/world space, selection, locking, ruler and configurable snapping. [3D editor][G04] | **Equivalent core.** Custom constant-screen-size gizmo, camera-aligned handle treatment and drag math: `src/renderer/src/viewport/engine/gizmo.ts:146`, `gizmoDrag.ts`; world/local and move/rotation/scale snap settings: `src/renderer/src/store/editor.ts`. | Do not propose basic gizmos again. Inspect pivot ergonomics, overlap picking and numerical precision in a later hands-on study. **Low/unverified polish**, not an established major deficit. |
| 2D manipulation and snapping | Dedicated 2D workspace, pivot manipulation, pixel/grid/smart snapping and guides. [2D editor][G05] | **Equivalent common transforms, narrower specialist UX.** Flat X/Y handles and Z rotation in `gizmo.ts`; edge/center/grid snapping and guides in `snap2d.ts`; pixel/world grid options in `store/editor.ts`. | No general Control-layout canvas or scene-wide pivot workflow identified. Do not confuse sprite-sheet pivots with a full layout tool. **Medium** for UI-heavy work; **Low** for basic placement. |
| Inspector and multi-object editing | Searchable property inspector, resource nesting, tooltips, favorites and value scrubbing. [Inspector][G06] | **Strong equivalent, some weaker navigation.** Slice-subscribed multi-selection sections, mixed values, reset marks, descriptions, grouped/conditional behavior cards: `panels/inspector/index.tsx`, `ParamControl.tsx:192`, `BehaviorCard.tsx:160`. | No equivalent inspector-wide property filter/favorites/navigation history identified in its panel. Global Find and project sliders solve adjacent needs. **Medium** as generated cards grow. |
| Code exposes tunable values | `@export`, ranges, enums, groups, tooltips, arrays and Resource/Node references form the designer interface. [Exports][G09] | **Equivalent for common values; narrower type system.** `src/shared/behavior.ts:29`, `src/runtime/api.ts`: number, bool, string/select/color, vec3, entity/action/object/sound/key; labels, units, ranges, groups, conditions and automatic references. | Missing generic nested records/arrays/custom-resource parameter types in the contract inspected. A designer cannot edit an arbitrary inventory/reward table through this schema. **Medium**, **High** for data-heavy genres. |
| Project-level creative controls | Inspector exposes individual properties; scripts/plugins can build higher-level tools. [Exports][G09] | **Foliage advantage in built-in workflow.** A slider can target many objects/tags/behaviors, environment, layers, terrain or material fields with mapping/curves: `src/shared/sliders/format.ts`, `src/renderer/src/sliders/store.ts:395`, `actions.ts`, `driven.ts`. | Preserve this; add conflict and influence explanation instead of reverting to a giant property list. **None/advantage**. |
| Runtime tuning | Remote inspection and editing; editor/runtime state distinction remains important. [4.7 remote inspector improvements][G03] | **Strong equivalent for declared parameters.** `src/runtime/params.ts:22` updates the same parameter object; `src/renderer/src/play/controller.ts` sends parameter changes; `src/runtime/sliders/index.ts` applies live targets. | Code that caches a parameter during setup may not respond as intended. No universal guarantee that every setting is live. Show “live / restart required / editor default” explicitly. **Medium**. |
| Scene tree and composition | Hierarchical nodes; scenes are reusable units, not just levels. [Instancing][G08] | **Equivalent core with a different object model.** Flat JSON entity list plus parent IDs, integrity checks and component data: `src/shared/scene.ts:325–448`; searchable virtualized hierarchy with reparent/reorder: `panels/hierarchy/index.tsx`; runtime `world.ts`. | Keep “Objects” terminology and multiple behaviors per object. Need explainable dependency/reference tools as projects grow, not a node-class migration. **Low–Medium**. |
| Instancing/reusable objects | Packed scenes create linked instances with editable properties. [Instancing][G08] | **Real equivalent, not just duplicate.** `src/shared/objects/format.ts:65` defines `copyOf`, stable IDs, per-setting changes and removed parts; expansion/nesting in `objects/link.ts`; `src/runtime/objects.ts:16`; inspector marks in `world/ui/CopyMarks.tsx`. | Source changes propagate except overridden values; apply/revert/unlink already exist in `world/actions.ts`. No reason to add a second prefab system. Larger inheritance/variant and reference-refactor workflows still need evaluation. **Low**. |
| Resources/reusable data | Shared typed Resources, built-in or external, editable in a common inspector. [Resources][G07] | **Partial equivalent, weaker unification.** Materials, sounds, rigs, animators, objects, terrain and tilemaps are typed files. Material creation/editing: `panels/inspector/material-files.tsx`; contracts: `src/shared/material.ts`, `sound/`, `objects/`. | No general custom-resource authoring/parameter system or project-wide “used by / make independent / shared with N” experience identified. **Medium**; sharing mistakes threaten creative control. |
| Signals/event links | First-class signals decouple emitters and receivers; GUI connections and code are both available. [Signals][G10] | **Equivalent common designer workflow; less typed/debuggable.** Behavior `events/actions` in `behavior.ts:94`; declarative `links` in `src/shared/gameplay/links.ts`; `LinksList.tsx`; dispatch in `src/runtime/gameplay/kit.ts:311+`; global Events in `src/runtime/api.ts:839`. | String event/action IDs and broad payloads are not a typed signal contract. Need trace, broken-link checks and compatible payloads. **Medium**, not “no signals.” |
| Groups/tags | Groups support membership queries and group-wide operations. [Groups][G11] | **Equivalent lookup/bulk-edit intent, narrower administration.** `TagsSection.tsx`, `Entity.tags`, `findByTag` in runtime API/world; tag-addressed slider targets. | No matching project-wide group catalog/descriptions or first-class group-call GUI identified. Agent can generate loops; prioritize discoverability and traceability. **Low–Medium**. |
| Tile painting/layers/terrains | Current workflow uses TileMapLayer + TileSet, patterns, terrain connections and tile metadata. Legacy TileMap is deprecated. [TileMapLayer workflow][G12], [TileSet][G13], [deprecation][G14] | **Strong equivalent for square-grid games.** Chunked semantic cells, up to 8 map layers, 4096×4096 limits: `src/shared/tilemap/format.ts`; paint/rect/fill/pick/stamp/copy: `tilemap/painter.ts:20`; autotiling: `shared/tilemap/autotile.ts`. | Foliage stores terrain intent rather than only a chosen picture—good for AI editing. Broader tile authoring remains narrower; see next row. **None** for basic painting; **Medium** outside its supported model. |
| TileSet shape/data authoring | TileSet supports non-square layouts, collision/occlusion/navigation shapes, scene tiles and custom metadata. [TileSet][G13] | **Weaker specialized breadth, not absent collision/navigation.** `shared/tilemap/imported.ts` imports grid sheets and blob47/corner16 autotiles. Semantic blocks, slopes, one-way surfaces, ladders, hazards and costs: `query.ts`, `format.ts`; runtime `tilemap/api.ts` includes pathfinding and dynamic terrain changes. | No equivalent arbitrary per-tile polygon/nav/occlusion authoring or hex/isometric grid contract found. Do not claim there is no pathfinding. **Medium**; **High only for genres needing those layouts**. |
| 3D landscape tools | Core Godot's ecosystem commonly uses terrain add-ons such as Terrain3D, rather than the 2D terrain/autotile system. [Terrain3D][G15], [4.4.1 studio account][C04] | **Foliage built-in workflow advantage.** Sculpt/paint/scatter tools in `renderer/src/terrain/tools.ts`, `brush-controller.ts:49`; chunked data `shared/terrain/format.ts`; rendering/physics `runtime/terrain/`. | Do not import Godot's add-on setup burden or confuse 2D “terrains” with 3D landscapes. Quality, memory and large-world reliability were not measured. **None/advantage in integration**, not a benchmark win. |
| General animation/cinematics | AnimationPlayer keyframes almost any inspector property and supports several track types. [AnimationPlayer][G16] | **No first-class general equivalent found.** Existing timelines edit layered character poses and pixel frames: `panels/character/timeline/Timeline.tsx`, `panels/pixel/Timeline.tsx`; scene/animator contracts have no generic scene-property tracks. | Menus, moving doors, camera cuts, lighting sequences and authored cutscenes still require generated behavior code or specialized systems. **High** for hand-authored polish. |
| Character blending/state animation | AnimationTree supplies blend spaces, filters and state-machine transitions using AnimationPlayer clips. [AnimationTree][G17] | **Strong opinionated equivalent; less general.** Intent-driven animator, root motion, masks/layers/additive blending in `src/runtime/animator.ts`, `runtime/render/models/anim/`; situations/actions in `shared/animator/format.ts`; UI `panels/animator/AnimatorArea.tsx`. | “Walk/run/jump/attack” is already easier than wiring a generic graph. Arbitrary creature/mechanical state blends and transition visualization remain narrower. **Medium** for custom systems, not a reason to replace the existing animator. |
| Menus and HUD authoring | Control nodes, containers, anchors, reusable scenes and focus navigation provide visual UI authoring. [Containers][G18], [UI focus][G19] | **Runtime exists; visual designer much weaker/absent.** `game.addUI` in `src/runtime/game.ts:504`; `api.ts:917`; preset HUD/dialog themes in `runtime/gameplay/ui.ts:174`, `dialog.ts`, `builtin/Hud.ts`. Demos construct HTML/CSS in behaviors. | No general menu/layout document + editor identified. Agent-generated HTML is not equivalent to dragging, resizing and inspecting menu elements. **High**. |
| UI accessibility/input | Controls have focus behavior and keyboard/controller neighbors. 4.5 introduced experimental screen-reader integration. [UI focus][G19], [4.5][G02] | **Partial.** Browser DOM is a useful base; built-in dialog supports clicks and game actions. Custom UI goes through raw HTML/HTMLElement. | No common game-menu focus, controller navigation, localization/overflow or accessibility validation contract found. DOM semantics help only if generation preserves them. **High** for broadly shippable menus. |
| Audio buses/mixing | Flexible bus routing, processors and VU meters. [Audio buses][G20] | **Substantial equivalent runtime, weaker mixer authoring.** Five fixed groups `shared/sound/format.ts:41`; master/ducking/limiter/spatialization/muffling/virtual voices in `runtime/sound/engine.ts`, `mixer.ts`; scene ambience/music controls `shared/sound/scene.ts`, editor `renderer/src/sound/`. | Not “no audio buses.” Missing arbitrary routable bus/effect chains and a comparable visual mixer/meter workflow. **Medium** for sound design; **Low** for simple games. |
| Durable player saves | Writable `user://`, FileAccess/JSON/ConfigFile; game-specific persistence logic still must be designed. [Saving games][G21], [Data paths][G22] | **None found as an engine save service.** Inventory/checkpoint state is a WeakMap attached to the current Game: `runtime/gameplay/kit.ts:17–28,296`. Runtime sliders `set` explicitly are not saved. Shell has its own user-data directory, but no save-slot runtime API identified. | Editor autosave, asset caches, respawn checkpoints and agent restore points are **not saved-game support**. Browser storage can be coded manually. **High** for progression games. |
| Export to desktop/web | Platform presets + matching export templates; resource/export control. [Export pipeline][G23] | **Real equivalent for local desktop + web, weaker release pipeline.** `src/main/export/README.md`, `bundle.ts`, `run.ts`, `plan.ts`, `shell/main.ts`; minified runtime game, copied assets/decoders/packs, ZIP and optional web folder. | Host OS only, unsigned Windows, ad-hoc/unnotarized macOS (README says untested), no ZIP64. Electron runtime packaging prerequisites remain. **Medium–High** for distribution. |
| Browser parity | WebAssembly/WebGL2 Compatibility path, distinct from native renderers. [Web export][G24] | **Architectural advantage, unverified breadth.** three.js/browser runtime reused in Play, standalone Electron and web bundle; `main/export/bundle.ts`, `runtime/boot.ts`. | Fewer engine-language/renderer discontinuities, but still WebGL/WASM loading, GPU/memory budgets, audio unlock, storage and browser differences. No browser/device compatibility matrix demonstrated here. **Medium–High**, project-dependent. |
| Native mobile / touch | Native Android/iOS exports exist; platform SDK/signing requirements remain. [Android][G25], [iOS][G26] | **None for native packages; weaker input foundation.** `src/shared/export.ts:14` only win32/darwin/linux; `src/runtime/input.ts:599` binds keyboard/mouse/wheel/pointer lock and gamepads, not a complete touch-action layer. | Web reach is not an APK/AAB/iOS pipeline or multi-touch gameplay UX. **High if mobile is a promise**; otherwise explicitly defer it. |
| Agent edit–run–observe loop | Third-party MCPs/plugins can inspect, edit, run, capture and simulate input; some expose tests. [Godot AI tests][A06] | **Strong equivalent already built in.** `src/main/agent/play-test.ts:60` combines input steps, watched entities, logs and picture; `renderer/src/engine-rpc/` shares commands with the editor; `runtime/perf/` supplies frame-stage evidence. | Need reusable assertions/regression suites rather than more screenshot-only automation. **Medium–High reliability priority**, not a missing tool bridge. |
| Undo and protected human choices | Native editor undo; AI protections depend on the particular integration. [Orca plugin][A09] | **Strong Foliage foundation.** `main/agent/checkpoints.ts` and `claude.ts` provide per-turn restore points; `shared/scene-locks.ts`, `main/agent/scene-lock-guard.ts`, `renderer/src/engine-rpc/locks.ts` protect objects/layers, including direct file/shell changes. | Existing protection is broader than viewport selection locks. Extend to semantic/field-level intent and previews; retain disclosed recovery limits. **None at foundation; Medium for refinement**. |
| Onboarding | Extensive docs/demos; concepts still require learning. [Instancing][G08], [beginner reports][C01] | **Strong tailored direction.** Make/Find/contextual help, “Ask AI” drafts, guided flows and demos: `src/renderer/src/learn/README.md`, `learn/entries/`, `learn/flows/`, `src/shared/agent-core.ts`. | Need measured first-session success, agent setup/recovery and clear finish/publish guidance. The README is not usability evidence. **Medium**. |

### The crucial designer-data contract

A direct comparison of `@export` and Foliage shows that the product is **not missing “export variables.”**

Godot example, illustrating a documented pattern:

```gdscript
@export_range(1.0, 12.0, 0.25) var jump_height: float = 3.0
```

Foliage's corresponding pattern, expressed as a hypothetical behavior declaration:

```ts
params: {
  jumpHeight: {
    type: 'number', default: 3, min: 1, max: 12, step: 0.25,
    unit: 'm', label: 'Jump height',
    description: 'How high the character jumps.'
  }
}
```

The same principle applies: code declares meaning, default and edit constraints; scene data stores the designer's overrides. Godot has broader exported types; Foliage adds plain labels, conditional visibility, automatic reference explanations, dependency insertion and direct project-slider binding. [Godot exported properties][G09]. Local evidence: `shared/behavior.ts`, `runtime/api.ts`, `ParamControl.tsx`, `BehaviorCard.tsx`.

The existing path is unusually good:

1. Agent/project code exports a `defineBehavior` definition.
2. `src/runtime/behaviors.ts` collects and validates metadata; `renderer/src/play/controller.ts` evaluates successful builds in a separate inspection frame.
3. The inspector renders typed controls, not a raw JSON blob. It retains unused saved values and last-good metadata when code changes or fails (`BehaviorCard.tsx`, `store/play.ts`).
4. `createLiveParams` maintains stable live parameter objects. A parameter that follows a project slider resolves from that slider.
5. Sliders write real target settings; `sliders/store.ts` supports drag grouping and re-anchoring after hand edits. Runtime changes through `game.sliders.set` last only for that run.

**The remaining design problem is coverage and semantics.** The agent can still bury important values in closures, write raw custom data with no meaningful UI, cache a once-read parameter, or replace a parameter key without migrating overrides. Add enforcement and guidance around this existing contract, rather than another inspector abstraction.


## Things to adopt, adapted for AI-first

### 1. Make “editable after generation” a release requirement — highest priority

**Adopt the principle behind exported properties, not a programmer-oriented property catalog.** Every generated mechanic should identify its user-facing controls, references, events and save state. Add a generated-system checklist to the existing engine guide/playbooks:

- Which values describe creative intent and should be hand-tunable?
- Which changes apply live, and which require a restart/rebuild?
- What happens when a reference is missing?
- Which values are shared across copies, and which belong to this copy?
- What state must survive scene transitions and quitting?
- What simple playtest demonstrates that the behavior works?

Use the existing `BehaviorInfo`, `ParamSpec`, links and sliders. Add stable parameter identities/rename migrations, structured lists/records, explicit live/restart semantics and validation messages. Keep advanced fields under More.

**Acceptance test:** ask for an enemy with a patrol route and loot table; afterward, a non-programmer can change its route, rewards and aggression without a new agent turn, and an agent revision preserves those choices.

### 2. Add an editable game-UI document and canvas — highest product gap

Godot's important lesson is that menus are *authorable game content*, not just strings emitted by code. Its layout and focus systems are capable, but beginners often struggle with the relationship between containers, anchors and manual positioning. [Containers][G18], [UI discussion][C07].

Foliage should keep HTML/CSS rendering, not reimplement Godot Control internally:

- Introduce a small versioned UI format: stable element IDs, text/image/button/bar/list/stack/grid, layout constraints, theme tokens, bindings and actions.
- Provide title, pause, settings, inventory and save-slot templates. Reuse the current HUD/dialog building blocks.
- Let the agent compose those documents. Let the user click visible elements, edit text, resize, drag ordering, adjust spacing and choose layout presets.
- Make layout-controlled positioning explicit: “This row arranges its buttons; change order or gap,” rather than silently snapping a dragged child back.
- Bind buttons to engine actions, named behavior actions, sliders or scene transitions—not arbitrary inline JavaScript by default.
- Include keyboard/controller focus, visible focus, modal input capture, accessible names, safe areas and long-text previews from the start.
- Preserve an advanced custom-HTML escape hatch, while marking that subtree as code-owned unless it registers an editing schema.

**Acceptance test:** generate a pause menu, then change its label, button order, alignment, music slider and controller focus by hand; verify it at narrow and wide aspect ratios and in the exported game. Neither editor React components nor a hard-coded DOM HUD currently satisfy this.

### 3. Provide a real save/settings service — highest runtime gap

Godot supplies storage primitives and a serialization pattern, **not an automatic save-any-game solution**. [Saving games][G21]. Its `user://` abstraction is a useful lesson: player data must be distinct from read-only project assets, and the web backend uses IndexedDB. [Data paths][G22].

Recommended Foliage design:

- `game.save` / `game.settings` with project/game identity, versioned slots, async success/failure, preview metadata and a clear “clear test saves” UI.
- A declared persistence schema per behavior/system: serialize/restore hooks for code-owned state and an explicit set of fields for data-owned state.
- Save inventory, scene, checkpoint, health, completed quests, opened doors and spawned/destroyed object identity only when declared.
- Handle migrations and missing content, partial/corrupt saves, defaults and recovery. Never blindly serialize three.js/Rapier objects or behavior closures.
- Namespace browser storage per game and distinguish editor test saves from shipped-player saves. Desktop can use a bounded shell bridge or a browser-backed implementation; do not give project game code general filesystem access.
- Support exporting/importing save data where appropriate; do not promise browser storage survives site-data clearing/private browsing.

**Acceptance test:** collect a key, open a gate, quit, relaunch, Continue, then update the game and load the old save. Test failures and browser storage denial as well as the happy path.

**Important distinction:** `main/agent/checkpoints.ts` already protects *authoring files*. `builtin/Checkpoint.ts` implements *respawn during a run*. Neither is this player-save feature.

### 4. Add a small general property/cue timeline — high priority

Borrow AnimationPlayer's broad property coverage and scrubbable timing; avoid beginning with a vast animation graph. [AnimationPlayer][G16].

Build a “Sequence” surface around stable object/property addresses, potentially reusing slider addressing:

- Position/rotation/scale, camera, light/color, visibility, UI and sound cues.
- Keyframe current state, ease, duration, loop, start/stop and reversible editor preview.
- Agent instructions such as “open this door over half a second” should produce an editable sequence asset where appropriate.
- References should survive names changing; missing targets must be visible.
- Show who owns a property when a sequence, slider, physics body and behavior could all drive it.
- Keep existing character rigs, imported motion, intent animator and retargeting. They solve a different problem and should feed sequence clips rather than be replaced.

**Acceptance test:** generate a short camera move with a fade, door opening and sound; adjust timing and framing without touching TypeScript.

### 5. Unify resource and dependency visibility — medium priority, high leverage

Godot demonstrates the value of reusable typed data, but its sharing semantics are a recurrent trap. A 2025 forum example describes activating one TNT crate affecting every crate; the resolution distinguishes editor Make Unique from per-scene resource localization. A 2026 beginner thread also shows documentation/version confusion around resource uniqueness. [Shared resource example][C02], [2026 uniqueness confusion][C03].

Foliage already has project-owned files and explicit `copyOf.changes`. Build on them:

- “Used by 12 objects / 3 scenes,” “Change all” and “Make this one independent.”
- “Why does this value have this value?” showing original, instance override, slider mapping and runtime driver.
- Safe rename/move with reference repair, previews and validation.
- Typed custom data assets—enemy archetypes, item tables, quest definitions—editable as simple cards/tables rather than raw custom component JSON.
- Whole-project reference health for missing sounds, object parts, behavior references and links.

Do **not** equate today's file pickers/material editor with a complete general Resource system; equally, do not claim Foliage lacks reusable data.

### 6. Expose event causality, not signal plumbing — medium priority

Keep the existing “When this happens” links. Add:

- Compatible input/output value schemas and target/action validation.
- A readable “Switch → Gate → Sound” view generated from actual links.
- During Play, last fired event, receiver, action result and failure reason.
- Click-to-reveal objects and filters by selected object/tag.
- Explicit unknown event/action warnings after agent code changes.
- Optional break-on-event or “trigger once” testing, without requiring users to learn a debugger.

Godot's first-class signals motivate reliable contracts; Foliage can present causal sentences rather than forcing manual method hookups. [Signals][G10].

### 7. Make shipping a guided workflow — high priority before mobile claims

Preserve current export work: the runtime is bundled without editor IPC/agent dependency, export plans filter files, packs carry licenses, and the desktop shell restricts outbound requests. Evidence: `main/export/README.md`, `plan.ts`, `bundle.ts`, `shell/main.ts`.

Add target profiles and a preflight report covering:

- missing/dynamically referenced assets, unsupported APIs and browser audio start;
- first-download bytes, largest assets, memory/GPU budget and startup time;
- touch/gamepad/menu focus and responsive UI;
- save/readback verification, codecs/fonts and model decoders;
- signing/notarization status, third-party licenses and generated-asset provenance;
- build/run smoke results from the **export**, not only from Play.

Godot's template/preset pipeline is worth adopting as predictable targets and prerequisite detection, not as a wall of platform settings. [Exporting projects][G23]. Foliage's export UI should clearly distinguish **desktop ZIP**, **web folder**, **hosted share link** and **native mobile package**; only the first two are present here.

#### Web/mobile: the actual trade-offs

**Godot web:** current docs specify WebAssembly + WebGL2 and the Compatibility renderer; Forward+/Mobile renderer paths are not available there, and Godot 4 C# web export is unsupported. Single-threaded export, available since 4.3 and now the default, avoids the isolation headers associated with SharedArrayBuffer but loses threading/performance. Web Audio Sample playback trades low latency for missing effects/procedural features; Stream mode restores features at a latency cost. Native mobile generally performs better. [Web export][G24].

**Godot native mobile:** Android requires JDK/SDK tooling and release signing; Play distribution uses AAB/Gradle workflow. iOS export requires macOS/Xcode, templates, bundle/team setup and Apple signing workflow. A menu saying “iOS” does not remove these requirements. [Android][G25], [iOS][G26].

**Foliage:** a web-native TypeScript runtime should reduce renderer/language discontinuities between editor Play and a browser deployment. That is an architectural inference, **not evidence of smaller downloads or higher mobile performance**. It still runs Rapier WASM and a WebGL renderer; browsers still differ. Its desktop package carries Electron; no size comparison was measured. Input code is mouse/keyboard/gamepad-oriented, so mobile needs multitouch action mapping, virtual controls, safe areas, lifecycle pause/resume and real-device budgets before a native wrapper is useful.

For now, make desktop/web excellent and state mobile scope explicitly. If mobile is essential, prove a small game on representative Android and iOS devices before committing to either browser/PWA distribution, a native web-view shell, or another runtime strategy. Do not recommend wholesale migration to Godot merely to acquire an export button.

### 8. Turn playtest evidence into reliable acceptance checks — high leverage

Foliage is already ahead of file-only assistants: `main/agent/play-test.ts` can start Play, hold named actions, watch entities, return logs and capture the result. A specific static-code concern is that its `failed` flag is set for failed startup or thrown operations, but **nonzero runtime error counts in returned states are reported, not automatically converted into test failure** (`play-test.ts:60–91`). Nor are a screenshot and a moved position proof that a mechanic is correct.

Build an assertion layer:

- “jump gains at least X height,” “door opens after switch,” “counter increments once,” “pause stops physics but leaves menu active”;
- explicit zero-test/zero-assertion detection and failure on unexpected runtime errors;
- test scenes/fixtures, bounded time, cleanup and repeatable random seeds;
- saved input traces tied to project revisions;
- export smoke tests that reopen saves and exercise menu focus;
- frame-time budgets with tolerances instead of an unsupported “optimized” claim.

Godot AI's test framework already distinguishes assertions, skips, load errors and zero-assertion failures. That is a more useful benchmark than how many editor operations an MCP lists. [Godot AI testing][A06].

### What onboarding research says to preserve and avoid

The evidence is qualitative, not a survey establishing prevalence:

- **Scene/node identity:** newcomers can struggle with the idea that a character, UI component and level all use the same scene concept. Foliage should retain its simpler task/object vocabulary while showing originals and copies clearly. [2026 first-game account][C01].
- **Invisible shared state:** resources can make a local-looking edit affect multiple instances; Make Unique and Local to Scene are distinct concepts. Show scope and consequences in ordinary language. [2025 crate example][C02].
- **Layout ownership:** beginners may fight manual positions that a container owns. Godot's own documentation explains that containers control their children's positions. Make this constraint visible when the user drags. [Containers][G18], [UI users][C07].
- **Tile setup and tutorial drift:** choosing the correct atlas/terrain data before painting, and using tutorials from another release, add friction. The January 2026 autotiling question and February uniqueness thread are concrete examples, not reasons to discard these systems. [Autotiling question][C08], [tutorial confusion][C03].
- **Cross-object wiring:** an incorrectly loaded script versus scene can leave expected child nodes missing. A February 2026 forum case resolved a null UI reference by autoloading the scene, not just its script. Foliage can avoid asking users to understand that distinction by generating/validating composition. [Scene-versus-script example][C11].

What experienced users praise most is not the number of knobs: it is **lightweight startup, responsive iteration, reusable composition and the ability to test units of a game**. The studio account praises those qualities but also reports limits in a specific 4.4.1 MMO evaluation; neither praise nor criticism establishes today's universal performance. [Studio account][C04].

Foliage already has contextual Help, guided flows, demos and agent suggestions. The next study should observe a non-programmer completing a whole loop—create, play, tune by hand, save progress, reopen, export—without an engineer translating errors. Record where they must return to chat because a generated object has no usable editing surface.

### A sensible implementation order

1. **Finish the core loop:** generated-system editable contract, robust test outcomes, safe parameter migrations.
2. **Finish games:** menu/UI documents, save/settings service, reliable desktop/web preflight.
3. **Unlock authored polish:** general sequences, resource/dependency and event-causality views.
4. **Broaden deliberately:** specialist tile geometry, unusual animation graphs, custom audio routing, native mobile only after target demand/validation.

Avoid a long feature-parity backlog whose completion would make the interface harder for the intended user.

## Things NOT to copy

1. **Do not make “choose the correct node class” the start of creation.** Keep “playable character,” “door,” “HUD” and “make a level” as tasks. Internally sophisticated structure is fine; exposing it must be optional.
2. **Do not confuse a reusable object with a level in the user's vocabulary.** Godot's “a scene can be anything” is powerful but initially surprising, as a recent first-game account illustrates. Foliage's World/Objects/reusable-original language is a good simplification. [First-game account][C01].
3. **Do not copy the full inheritance-organized inspector.** Preserve common-first cards, More, labels and helpful defaults. Borrow search, favorites, descriptions, reset and provenance without displaying every engine field.
4. **Do not copy implicit shared-resource mutation.** Preserve sharing for performance and reuse; make its scope visible before applying changes. An “all copies” decision should be understandable, not an accidental consequence of nested resource identity.
5. **Do not require users to wire AnimationPlayer + AnimationTree before a character can walk.** Foliage's situations/intent/motion packs already remove this labor. Keep a general timeline as an authored-polish option.
6. **Do not copy TileSet setup tax or outdated TileMap tutorials.** Current Godot uses TileMapLayer; terrain peering-bit setup is powerful but newcomers report confusion. Foliage should keep ready-to-paint semantic terrain and improve import diagnostics, not require everyone to assign bit masks. [TileMap deprecation][G14], [autotiling beginner thread][C08].
7. **Do not copy layout controls that appear to ignore the user without explaining why.** Container layout is useful; silently defeating a drag is not. Offer explicit “in a row / free position / anchored” modes.
8. **Do not make scripting or a generic visual-programming graph mandatory.** A non-programmer should learn game concepts and consequences, not event-bus architecture. Boards are planning documents today; do not silently turn them into an execution graph.
9. **Do not inherit external MCP setup as the normal onboarding flow.** Foliage already has the agent inside the app; a user should not need Node/Python servers, port setup and JSON client configuration just to make a door.
10. **Do not copy a desktop editor's platform assumptions into browser/mobile promises.** Native export, browser deployment and accessible touch UI are separate deliverables.
11. **Do not equate hiding complexity with removing control.** Agent-owned arbitrary HTML, hardcoded thresholds and invisible runtime-only objects can be *less editable* than Godot. Simplicity must preserve the ability to locate and change intent.

A useful research warning: the CHI 2025 Pronto study found that combining behavior and scene interaction could accelerate editing and perceived progress, but Godot's separate views could feel more structured/reliable, and its documentation helped beginners. This is an exploratory comparison, not evidence that every single-view tool is superior. Foliage should reduce context switching while keeping structure, searchable knowledge and reusable definitions. [Primary study][C05].

## Where Foliage can leapfrog

These are opportunities to out-integrate Godot's default workflow—not claims that Godot plugins or forks can never implement them.

### A. Deliver a game-specific creative dashboard with every generated system

Today project sliders already connect broad creative controls to real settings. Extend this into a generated “Your game” surface: jumping, challenge, pacing, enemy density, atmosphere and sound balance, each with named presets, bounds, explanations and before/after previews.

The leap is not more sliders. It is **maintained semantic bindings**: when the agent refactors the implementation, “jump height” retains its identity, intended behavior and tests. Numeric sliders alone cannot represent routes, tables, menus or conversations; these need the structured editors described above.

### B. Protect the user's intent at field and region level

Whole-object/layer locks and file-aware guards already exist; do not add them as if missing. Extend protection to decisions such as:

- keep this silhouette, position or animation timing;
- preserve this menu layout while changing its art;
- repaint the forest except this clearing;
- change enemy behavior without replacing the hand-tuned collision.

Show proposed changes against these constraints, ask on conflict, and enforce them through both file edits and engine operations. Combine the existing checkpoints with semantic diffs: “six enemy speeds changed; your hero and hand-painted path are unchanged.”

Current restore limitations matter: `main/agent/checkpoints.ts` excludes dependencies/builds and oversized files; the agent README documents a 64 MB per-file copy threshold, retention limits and later-edit warnings. It is recovery infrastructure, not an unlimited transactional sandbox.

### C. Make every visible result explainable

Click a surprising object and ask “Why is this happening?” The answer should come from actual engine state:

- currently playing clip and why it was selected;
- who last wrote this value;
- which slider/sequence/behavior drives it;
- event chain that opened a gate;
- sound voice/muffling/priority state;
- referenced original and per-copy overrides.

Foliage already has snapshots, animation state, profiler data, declared metadata and links. Join them into a causal inspector; do not rely on an LLM guessing from a screenshot.

### D. Convert play into reusable evidence

Let the user record “what I did” and mark “this should work.” The agent translates that into named-action traces and assertions, then shows the evidence after changes. The current `play_game` tool and synthetic-input path are the foundation.

Human taste remains human: the agent can check that a jump lands, a gate opens and menus work; it cannot establish that the game is fun. Offer candidate variations and short A/B play sessions instead of pretending a successful tool call proves quality.

### E. Generate assets as editable recipes, not dead outputs

Existing pixel documents, layered rigs, bake recipes, material layers, procedural sounds and saved Blender scripts already support this direction (`shared/pixel/`, `shared/rig/`, `shared/bake/`, `shared/surface/`, `shared/sound/`, `main/blender/`).

Extend the same model to levels, menus and sequences: provenance, recipe, editable parameters, dependencies and reproducible regeneration. Preserve hand-painted/hand-posed overrides during regeneration. Keep service costs, rights/license uncertainty and external execution visible; do not present all AI-produced assets as legally interchangeable.

### F. Turn the plan into a verified delivery record

Boards already connect tasks, statuses and implementation notes; they do not execute. Add “implemented in,” exposed controls and acceptance evidence links. A task is not complete just because the agent marked it built. Let the user jump from the plan to the world object, UI element, sequence or test.

### G. Make finishing as easy as starting

A “Ready to share?” mode could run the appropriate preflight, explain the largest risks, build the selected output and verify the built game. This is a more durable differentiator for non-programmers than another asset generator. It should never publish, spend service credits or change signing credentials without explicit user action/approval.


## The Godot AI ecosystem and what it teaches

### The baseline has moved from autocomplete to editor agents

Godot's default editor and its AI ecosystem are different things. A May–June 2026 proposal discussion rejected official ACP/MCP integration as a core priority and pointed to the add-on surface. The Foundation's June 2026 contribution-policy announcement concerns code/text submitted **to the engine project**; it is not a ban on making Godot games with AI. [Core integration discussion][A13], [Foundation policy][A14].

The ecosystem contains several distinct architectures. Feature claims below come from the tool authors' documentation/source, not an independent benchmark. Maintenance, supported versions and exact tool sets can change.

| Tool/family | How it works and what it exposes | Useful lesson / limitation |
|---|---|---|
| **Godot Copilot — minosvasilias** | Editor add-on requests code completions at the caret using OpenAI APIs. Its README describes useful function/boilerplate generation and warns about mixed Godot syntax and hallucinated methods. [Repository][A01] | This is the older completion-helper model, **not** an autonomous scene-building agent. The README names old models/training cutoffs; treat those warnings as historical, not a 2026 model ranking. |
| **AI Copilot — unxsist** | A different, current in-editor agent plugin: multi-round file/scene operations, run/debug feedback, provider selection and local-compatible endpoints. [Author's Asset Store listing][A02] | “Copilot” is not a unique product identity. Inspect actual capabilities instead of relying on a name. |
| **Coding-Solo/godot-mcp** | TypeScript/Node MCP server. Simple tasks use Godot CLI; complex scene operations invoke bundled `godot_operations.gd` with JSON parameters. Includes launch/run/stop, output, scene/node operations and UID utilities. [README][A03] | Useful baseline for file/headless-assisted workflows. Do not attribute live editor screenshot/input features from unrelated forks to the baseline repository. |
| **ee0pdt/Godot-MCP** | Godot editor add-on plus external MCP bridge; documents two-way project/script/node/scene access. Architecture describes a WebSocket connection into the editor. [README][A07], [Architecture][A16] | Live editor context avoids some disk/editor divergence, but installation, enabled add-on, client configuration and connection state remain user-facing prerequisites. |
| **hi-godot/godot-ai (“Godot AI”)** | Current README specifies Godot 4.7+, a Python server, authenticated HTTP plus a loopback WebSocket editor plugin, reached through a stdio attach client. Advertises 46 tools/120+ operations, GDScript validation/hot reload and rich editor operations. [README][A04] | Strong evidence that broad scene-authoring tools and a feedback loop are available without a Godot fork. Its C# support is text-only, not .NET build/compiler diagnostics. Author-reported install/tool-call counts are not success-rate evidence. |
| **GDAI MCP** | Paid third-party editor bridge; advertises scene/resource/script edits, parser/debugger information, screenshots and input simulation from MCP clients. [Vendor documentation][A05] | The whole edit–run–see loop is already a marketed Godot workflow. A 2025 “comparison” thread is explicitly by its creator; commenters challenge its promotional framing. Do not use it as a neutral ranking or repeat old claims that competitors lack today's features. [Discussion][C09] |
| **Orca Engine — orca-gamedev, formerly Simplifine** | A **Godot fork** with integrated agent tools, project/context indexing, scene/node operations, signal inspection, code generation and asset-generation integration. [Source/README][A08] | A concrete AI-first Godot-derived tool exists. Its author claims broad project understanding; this review establishes implementation scope, not quality or commercial maturity. Forks also take on upstream compatibility/rebase work. |
| **Orca — cold-atom/Orca** | A **separate EditorPlugin**, not the Orca Engine fork. It emphasizes read-only planning, reviewed/hash-bound edits, stale/unsaved-state checks, reversions and bounded runtime workflows, with hosted/BYOK/local options. [Repository][A09] | Safety, fresh context and recovery are product features. The similarly named projects must not be merged into one product description. |
| **Ziva** | Godot plugin/agent with local MCP mode. Its listing advertises project edits, assets, playtesting and web sharing, with managed and BYOK options. [Author's listing][A10] | Integrated asset generation and publishing are already competitive promises. These are vendor claims, not verified assurance of art quality, multiplayer reliability or one-click shipping. |

This review does not attempt an exhaustive catalog. Gameplay behavior-tree systems and runtime LLM/NPC frameworks are a different “AI” category from tools that help author a game.

### What people say works—and what fails

**Works in bounded, supervised tasks.** A late-2025 reliability discussion contains users reporting useful scene/content/tool creation with Claude and successful periodic Windows/web deploys. Other users prefer to construct the scene scaffolding themselves and let an agent write logic. One useful report says agents must be explicitly asked to write UI into scene files rather than only generate runtime code—otherwise the resulting controls are not editable in the editor. These are anecdotes, not comparative model tests. [User discussion][C06].

That last point is directly relevant to Foliage: an agent generating a working DOM menu is not enough if the user cannot select and tune it. The authoring representation matters as much as code correctness.

**The same discussion reports friction:** invented/incorrect UIDs, inability to read editor errors, repeated handoff to the human for scene wiring and mixing APIs across Godot versions. Users disagree on how severe this is. It is evidence of failure modes and workflow variability, not proof that current agents universally fail. [User discussion][C06].

**2026 community sentiment is divided.** A Godot moderation thread criticizes nonexistent APIs, bad repairs and novices unable to diagnose generated code; experienced commenters also report strong results when they supervise scope and architecture. The lesson is not “users must become programmers.” An AI-first engine must supply the structure, checks and recoverable controls that those experienced users otherwise provide. [Community debate][C10].

**Tool-level failures can masquerade as agent reasoning failures.** Coding-Solo issue #102 reports malformed UID-resave paths and false-positive success; #106 requests launch errors be returned to the agent; #84 reports a stuck connection. These are issue reports—not reproductions performed here or proof that every current installation remains broken. They nevertheless identify why “command returned” is weaker than “requested state is verified.” [UID issue][A11], [launch-error issue][A12], [connection issue][A15].

**The better direction is explicit verification.** Godot AI now documents an agent-callable test runner with assertions, parse/load errors, cleanup, skips and zero-assertion checks. That is materially beyond generating a screenshot. [Testing docs][A06].

### Implications specifically for Foliage

1. **Preserve its integrated command path.** `renderer/src/engine-rpc/editor-handlers.ts` runs the same command registry as human Find; it also refuses user-owned project/settings operations. This avoids asking the user to perform routine editor mechanics.
2. **Keep the engine reference/version close to tools.** `shared/agent-core.ts`, `main/agent/reference-tool.ts` and `guide-file.ts` are useful antidotes to stale generic model knowledge. Do not assume TypeScript alone eliminates version drift.
3. **Prefer outcome-based tools over “149 operations” marketing.** The existing `play_game` compound task and compact schemas reflect this well. Add coverage metrics and assertions, not an uncontrolled tool list.
4. **Separate creative approval from execution safety.** Current project locks, checkpoint recovery and permission modes are real strengths. Extend semantic review instead of making every harmless field edit an interruption.
5. **Make generated content first-class and durable.** Require editable schemas/documents, stable IDs, migrations and save/export tests. This is where an intentionally designed engine can be substantially smoother than a powerful traditional editor with a chat dock.
6. **Treat context accuracy as infrastructure.** Track current selection, unsaved state, linked-original versions, active scene and running-game revision. Ask the model to operate against fresh, machine-readable facts; do not leave all synchronization to prose.
7. **Differentiate on finished user outcomes.** Measure time from idea to first playable, percentage of generated systems editable without a follow-up prompt, preservation of hand edits, successful restart/load, and successful target export. These would be proposed product measures, not observed results of this review.

## Sources

All public sources were accessed during this review. Stable documentation is rolling; pin an engine version when implementing against it. Community posts are qualitative reports, often with selection bias. Tool READMEs and store listings are primary statements of design/capabilities, not independent quality evaluations. No public source describes Foliage; every Foliage statement above is based on the local repository.

### Official Godot documentation and release notes

- [Godot official release archive][G01] — current stable/prerelease dates.
- [Godot 4.5 release notes][G02] — accessibility/diagnostic improvements; experimental screen-reader support.
- [Godot 4.7 release notes][G03] — current editor refinements, remote inspector, scene painting and animation UX.
- [Introduction to 3D/editor manipulation][G04].
- [Introduction to 2D/editor manipulation][G05].
- [Inspector Dock][G06].
- [Resources][G07].
- [Creating instances][G08].
- [GDScript exported properties][G09].
- [Using signals][G10].
- [Groups][G11].
- [Using TileMaps/TileMapLayer][G12].
- [Using TileSets/terrain setup][G13].
- [TileMap class/deprecation notice][G14].
- [Terrain3D repository][G15] — community terrain add-on, not core Godot documentation.
- [Animation features/AnimationPlayer][G16].
- [Using AnimationTree][G17].
- [Using Containers][G18].
- [Keyboard/controller navigation and focus][G19].
- [Audio buses][G20].
- [Saving games][G21].
- [File paths and persistent user data][G22].
- [Exporting projects/templates/presets][G23].
- [Exporting for the Web][G24].
- [Exporting for Android][G25].
- [Exporting for iOS][G26].

### Community experience and critique

- [Recent first-game experience: conceptual scene/node hurdle and positive iteration experience][C01] — personal report, 2026.
- [Reusable 3D objects: resource sharing across TNT crates][C02] — Godot Forum, April 2025.
- [Can't Make Unique while following the instancing tutorial][C03] — Godot Forum, February 2026; mixed explanations/version confusion, not a universal bug verdict.
- [CipSoft developer's Godot 4.4.1 MMO-tech-demo account][C04] — March 2026; experienced praise and limitations. Version/hardware-specific, not a claim about 4.7 scalability.
- [Krebs et al., All in One: Rapid Game Prototyping in a Single View, CHI 2025][C05] — primary exploratory study comparing Pronto/Godot.
- [How to make AI agents work reliably with Godot?][C06] — mixed user reports, late-2025 discussion with later replies.
- [Is Godot UI very complicated?][C07] — older ongoing discussion; qualitative pain/praise, not a 4.7 regression report.
- [Beginner question: understanding autotiling setup][C08] — January 2026, Godot 4.5.1.
- [GDAI creator's comparison thread and community response][C09] — 2025-origin promotional discussion.
- [Community debate about AI/game-making posts][C10] — 2026; sharply mixed attitudes and experience.
- [Autoload scene-versus-script null-reference example][C11] — Godot Forum, February 2026.

### Godot AI tools and primary issue evidence

- [minosvasilias/godot-copilot README][A01] — older completion helper.
- [unxsist AI Copilot listing][A02] — distinct agent plugin.
- [Coding-Solo/godot-mcp README][A03].
- [hi-godot/godot-ai README][A04].
- [GDAI MCP vendor documentation][A05].
- [Godot AI test framework documentation][A06].
- [ee0pdt/Godot-MCP README][A07].
- [orca-gamedev/orca-engine README][A08] — fork.
- [cold-atom/Orca repository][A09] — separate plugin.
- [Ziva author listing][A10].
- [Coding-Solo issue #102: UID resave/false-positive success report][A11].
- [Coding-Solo issue #106: return launch errors to AI][A12].
- [Official proposal discussion: ACP/core AI integration][A13].
- [Godot Foundation: Changes to our Contribution Policies, 30 June 2026][A14].
- [Coding-Solo issue #84: connection report][A15].
- [ee0pdt architecture documentation][A16].

### Local evidence and verification boundary

Most consequential findings can be rechecked without launching the app:

- **Tunable data:** `src/shared/behavior.ts`, `src/runtime/api.ts`, `params.ts`, `behaviors.ts`; inspector `ParamControl.tsx`, `BehaviorCard.tsx`, `behavior-model.ts`; `src/renderer/src/sliders/`, `src/shared/sliders/`, `src/runtime/sliders/`.
- **Scene/reuse:** `src/shared/scene.ts`, `src/shared/objects/format.ts`, `objects/link.ts`, `src/runtime/objects.ts`, `world.ts`, `src/renderer/src/world/actions.ts`, `world/ui/CopyMarks.tsx`.
- **Direct editing:** `src/renderer/src/viewport/engine/gizmo.ts`, `gizmoDrag.ts`, `snap2d.ts`, `src/renderer/src/store/editor.ts`, `panels/hierarchy/index.tsx`.
- **Tile/terrain:** `src/shared/tilemap/format.ts`, `imported.ts`, `autotile.ts`, `query.ts`; `src/runtime/tilemap/api.ts`; `src/renderer/src/tilemap/painter.ts`; `src/shared/terrain/format.ts`, `src/renderer/src/terrain/tools.ts`, `brush-controller.ts`.
- **Events/groups:** `src/shared/gameplay/links.ts`, `src/runtime/gameplay/kit.ts`, `src/runtime/api.ts`, `src/renderer/src/panels/inspector/LinksList.tsx`, `TagsSection.tsx`.
- **Animation:** `src/shared/animator/format.ts`, `src/runtime/animator.ts`, `src/runtime/render/models/anim/`, `src/renderer/src/panels/animator/AnimatorArea.tsx`, character/pixel timeline files.
- **UI/save boundary:** `src/runtime/game.ts:504`, `src/runtime/api.ts:917`, `src/runtime/gameplay/ui.ts`, `dialog.ts`, `kit.ts`, `src/runtime/builtin/Hud.ts`, `Checkpoint.ts`, `src/runtime/input.ts:599`; both demos' HUD behaviors.
- **Audio:** `src/shared/sound/format.ts`, `scene.ts`, `src/runtime/sound/engine.ts`, `mixer.ts`, `src/renderer/src/sound/`.
- **Export:** `src/shared/export.ts`, `src/main/export/README.md`, `run.ts`, `bundle.ts`, `plan.ts`, `manifest.ts`, `shell/main.ts`; `src/renderer/src/export/`.
- **Agent/recovery:** `src/main/agent/README.md`, `play-test.ts`, `checkpoints.ts`, `claude.ts`, `scene-lock-guard.ts`, `src/shared/scene-locks.ts`, `src/renderer/src/engine-rpc/editor-handlers.ts`, `locks.ts`.
- **Discovery/onboarding:** `src/renderer/src/learn/README.md`, `learn/entries/`, `learn/flows/`, `src/shared/agent-core.ts`.

Recommended follow-up verification—not performed here: a scripted manual-editing study and test matrix for a menu-heavy 2D game, a small 3D game, reopening saves, regenerating assets with hand overrides, and desktop/web exports. Do not interpret file existence, test filenames or this static review as a passing test result.

[G01]: https://godotengine.org/download/archive/
[G02]: https://godotengine.org/releases/4.5/
[G03]: https://godotengine.org/releases/4.7/
[G04]: https://docs.godotengine.org/en/stable/tutorials/3d/introduction_to_3d.html
[G05]: https://docs.godotengine.org/en/stable/tutorials/2d/introduction_to_2d.html
[G06]: https://docs.godotengine.org/en/stable/tutorials/editor/inspector_dock.html
[G07]: https://docs.godotengine.org/en/stable/tutorials/scripting/resources.html
[G08]: https://docs.godotengine.org/en/stable/getting_started/step_by_step/instancing.html
[G09]: https://docs.godotengine.org/en/stable/tutorials/scripting/gdscript/gdscript_exports.html
[G10]: https://docs.godotengine.org/en/stable/getting_started/step_by_step/signals.html
[G11]: https://docs.godotengine.org/en/stable/tutorials/scripting/groups.html
[G12]: https://docs.godotengine.org/en/stable/tutorials/2d/using_tilemaps.html
[G13]: https://docs.godotengine.org/en/stable/tutorials/2d/using_tilesets.html
[G14]: https://docs.godotengine.org/en/stable/classes/class_tilemap.html
[G15]: https://github.com/TokisanGames/Terrain3D
[G16]: https://docs.godotengine.org/en/stable/tutorials/animation/introduction.html
[G17]: https://docs.godotengine.org/en/stable/tutorials/animation/animation_tree.html
[G18]: https://docs.godotengine.org/en/stable/tutorials/ui/gui_containers.html
[G19]: https://docs.godotengine.org/en/stable/tutorials/ui/gui_navigation.html
[G20]: https://docs.godotengine.org/en/stable/tutorials/audio/audio_buses.html
[G21]: https://docs.godotengine.org/en/stable/tutorials/io/saving_games.html
[G22]: https://docs.godotengine.org/en/stable/tutorials/io/data_paths.html
[G23]: https://docs.godotengine.org/en/stable/tutorials/export/exporting_projects.html
[G24]: https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_web.html
[G25]: https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_android.html
[G26]: https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_ios.html

[C01]: https://www.reddit.com/r/godot/comments/1v2ioeo/i_made_my_first_game_with_godot_here_are_a_few/
[C02]: https://forum.godotengine.org/t/reusable-3d-objects/109480
[C03]: https://forum.godotengine.org/t/cant-make-unique-while-following-instancing-tutorial/132261
[C04]: https://forum.godotengine.org/t/our-experience-building-an-mmo-tech-demo-with-godot-4-4-1-net-c/134348
[C05]: https://hpi.uni-potsdam.de/hirschfeld/publications/media/KrebsBeckmannGeierGrendaRamsonHirschfeld_AllInOneRapidGamePrototypingInASingleView_AcmDL.pdf
[C06]: https://www.reddit.com/r/aigamedev/comments/1p2uwp9/how_to_make_ai_agents_work_reliably_with_godot/
[C07]: https://www.reddit.com/r/godot/comments/1cs4qsl/is_it_me_or_godot_ui_is_very_complicated/
[C08]: https://forum.godotengine.org/t/beginner-question-understanding-autotiling-setup-in-godot/130673
[C09]: https://www.reddit.com/r/godot/comments/1n79i4x/a_comparison_of_godot_mcp_servers_gdai_mcp/
[C10]: https://www.reddit.com/r/godot/comments/1sgt4gf/mods_please_address_the_can_ai_make_godot_games/
[C11]: https://forum.godotengine.org/t/cannot-call-connect-on-null-value-tween-not-working-color-rect-is-null/132884

[A01]: https://github.com/minosvasilias/godot-copilot
[A02]: https://store.godotengine.org/asset/unxsist/ai-copilot/
[A03]: https://github.com/Coding-Solo/godot-mcp
[A04]: https://github.com/hi-godot/godot-ai
[A05]: https://gdaimcp.com/
[A06]: https://github.com/hi-godot/godot-ai/blob/main/docs/testing.md
[A07]: https://github.com/ee0pdt/Godot-MCP
[A08]: https://github.com/orca-gamedev/orca-engine
[A09]: https://github.com/cold-atom/Orca
[A10]: https://store.godotengine.org/asset/ziva/ziva/
[A11]: https://github.com/Coding-Solo/godot-mcp/issues/102
[A12]: https://github.com/Coding-Solo/godot-mcp/issues/106
[A13]: https://github.com/godotengine/godot-proposals/discussions/14918
[A14]: https://godotengine.org/article/contribution-policy-2026/
[A15]: https://github.com/Coding-Solo/godot-mcp/issues/84
[A16]: https://github.com/ee0pdt/Godot-MCP/blob/main/docs/architecture.md

