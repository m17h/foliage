# Godot 4.7 vs Foliage: where we still fall short (update)

**Date:** 2026-11-30. **Snapshot:** `eb9486b`. **Follows:** `docs/reviews/2026-11-17/sol-1-godot.md`.
**Method:** Godot's official feature list (docs for 4.7 stable) checked area by area against
Foliage's code. Static reading only: nothing was run, and no Foliage details were sent to any
outside service. "None" means no built-in feature was found; game code written by Claude can
still do more by hand (it has raw three.js and Rapier access).

**Lens (unchanged):** Foliage should not become a smaller Godot. A gap matters when it makes
games worse, stops a non-programmer from changing something by hand, or blocks finishing and
shipping.

---

## 1. Closed since the 17 Nov review

| Gap then | Now | Evidence |
|---|---|---|
| No player saves | One save per game, kept in the .exe's app data, the web page's storage, or per project in Play; broken saves read as "no save" | `runtime/save.ts`, `gameplay/progress.ts`, `game.save` |
| No pause, menus, game over, scene transitions | GameRules: title with Continue, pause (Resume / Restart / How to play), Game Over and Win screens, fades, as card settings | `runtime/builtin/GameRules.ts`, `shared/gameplay/game-rules.ts` |
| Export only desktop | A web folder alongside the desktop build, plus the Windows installer | `shared/export.ts`, `main/export/` |

## 2. Still short from the 17 Nov review (re-checked)

| Gap | Godot has | Foliage today | Impact |
|---|---|---|---|
| **Menu/HUD layout by hand** | Control nodes, containers, anchors, themes, focus navigation | Preset screens with card settings; HUD/dialog themes; custom UI is HTML written in code. No way to drag, resize or restyle a menu | High (finishing) |
| **Sequence/property timeline** | AnimationPlayer: keyframe any property, call methods, play sounds, Bézier curves | Timelines only for character poses and pixel frames. Doors, cutscenes, camera moves and light changes need code | High (polish) |
| **List/table parameters** | `@export` arrays, dictionaries, Resources, Curve | Param types: number, boolean, string, select, color, vec3, entity, key, action, object, sound. No lists, tables or curves, so patrol routes, enemy waves and loot tables can't be edited by hand | High for data-heavy games |
| **Real type checking** | GDScript static types, errors shown in the editor | esbuild strips types; the code check catches syntax only (still in Phase 3) | Medium–High (reliability) |
| **Effects editor** | Particle inspector, curves, gradients | Claude-made effects editable only as JSON (still in Phase 3) | Medium |
| **Why did this happen? / used by** | Remote scene tree, debugger, signal connections view | No event trace during Play, no "used by N objects" view | Medium |

## 3. New: engine-depth gaps the first review didn't cover

### Gameplay systems (these affect game quality most directly)

| Gap | Godot has | Foliage today | Impact |
|---|---|---|---|
| **3D navigation** | NavigationServer: baked navmesh, agents with avoidance (RVO), links for jumps and ladders, runtime rebaking | Grid A* that asks physics cell by cell (`gameplay/nav.ts`, capped at 3000 cells), no avoidance between agents, no jump/drop links. 2D tile maps have their own path search | **High for 3D action.** Arena is the weakest benchmark genre (5.3 vs 5.2), and "one enemy merging into another" was a review finding |
| **Tweens** | `Tween`: chain, parallel, ease any property, callbacks | Only `game.after` / `game.every`; every bounce, pop, slide or fade is easing code Claude writes by hand | Medium–High: the cheapest source of game feel, used by every genre |
| **Paths and curves** | Path2D/3D + PathFollow, Curve resources | MovingPlatform moves back and forth along one offset; no curved routes, rails or patrol paths drawn in the editor | Medium |
| **Physics joints and vehicles** | Hinge, pin, slider, cone, 6DOF joints; arcade VehicleBody; soft bodies; ragdolls | None exposed (Rapier has joints and a vehicle controller; we don't surface them). No ropes, swinging doors, chains, carts, ragdoll deaths | Medium (genre-dependent) |
| **In-game settings** | Typical menus are built from Controls + InputMap remapping + AudioServer buses | Pause menu has no volume, fullscreen or key rebinding. Every shipped game expects at least volume | Medium (finishing) |
| **Touch input** | Touch events, virtual joystick, touch buttons, mouse emulation | None in `runtime/input.ts`, so the web export can't be played on phones. Many itch.io players are on mobile | Medium. **Conflicts with "mobile and touch: not now"**; owner's call |

### Rendering

| Gap | Godot has | Foliage today | Impact |
|---|---|---|---|
| **Global illumination** | Baked lightmaps, VoxelGI, SDFGI, SSIL | None. Lighting is direct light + sky/environment + AO. Interiors and caves look flat next to Godot's | Medium. Foliage already wins on visuals in reviews; matters most for indoor 3D |
| **Reflections** | Reflection probes, SSR | Sky environment map only | Low–Medium |
| **Depth of field, motion blur** | DoF with bokeh | Bloom, AO, ACES/AgX/neutral tone mapping, grade, vignette, dither, FXAA/MSAA, fog: good set, no DoF | Low |
| **Model LOD / occlusion** | Auto mesh LOD, occlusion culling, visibility ranges | Terrain has LOD; repeated props are instanced (`render/crowd.ts`); imported models have no LOD | Low now, Medium for big 3D worlds |
| **2D shadows from walls** | LightOccluder2D hard/soft shadows, 2D SDF GI | 2D lights + normal maps are real; sprite "shadow" is a drop shadow, light isn't blocked by walls | Low–Medium (atmospheric 2D) |
| **Shaders by hand** | Shader language + visual shader editor | Claude can write three.js shaders in code; no shader or material-graph surface for the user | Low for the target user |

### Tooling and pipeline

| Gap | Godot has | Foliage today | Impact |
|---|---|---|---|
| **Seeing the code** | Script editor, debugger (breakpoints, stepping, watch), profiler, remote tree | No code view in the app at all (code files can't be opened from Assets); Play has pause/step and Claude gets snapshots; frame profiler exists | Medium: "you can always understand it" is our promise, and right now code is a black box unless the user opens the folder elsewhere |
| **Model import** | glTF, .blend, FBX, OBJ, Collada directly | glTF only (`MODEL_FILE_EXTENSIONS`); FBX files are listed in Assets but won't load. Blender is wired in, so a convert-on-import step is possible | Low–Medium |
| **Audio routing** | Arbitrary buses, effect chains (reverb, EQ, compressor...), Doppler, mic input | 5 fixed groups with ducking, limiter, muffling, spatial audio | Low |
| **Video playback** | Ogg Theora, Movie Maker mode (record gameplay) | None | Low (intros, trailers) |

### Deliberately deferred (no change suggested)
Multiplayer/networking, native Android/iOS export, XR, localization (`tr()`, CSV/PO, right-to-left),
C#/GDExtension-style native code, plugin system. All sit in the plan's "not now" list.

## 4. Where Foliage is ahead of Godot (keep)
- The AI loop itself: Claude builds, plays, screenshots and checks the game inside the editor;
  hand edits are tracked, merged and protected (Godot's AI is third-party add-ons with setup).
- A gameplay kit Godot doesn't ship: platformer/top-down/third-person characters, enemies,
  health, combat, pickups, doors, checkpoints, game rules, saves. In Godot you write all of these.
- Built-in 3D terrain sculpt/paint/scatter (Godot needs the Terrain3D add-on).
- Project sliders, behavior cards with plain labels, Pixel Studio, layered characters,
  3D-to-pixel bake, the intent-driven animator with motion packs.

## 5. Suggested order (quality first, engine-wide)

1. **Tweens + paths** (S–M): `game.tween(...)` and a Path component with "follow path" on
   MovingPlatform, Patroller, Enemy and cameras. Cheap, lifts feel in every genre, and is the
   base for the sequence timeline later.
2. **3D navmesh with avoidance** (M–L): bake from colliders at scene load and on change, with crowd
   avoidance between enemies. Candidate: recast-navigation-js (MIT, Recast/Detour compiled to WASM).
   Done when arena enemies route around obstacles, don't merge and don't wedge in review runs.
3. **List and table parameters** (M): `list` of numbers/vec3/entities/records on behavior cards,
   with points shown and draggable in the viewport. Unlocks hand-edited routes, waves, loot.
4. **Settings in the pause menu** (S–M): volume per sound group, fullscreen, key rebinding,
   saved with the game's save.
5. **Joints as a component** (M): hinge, rope/distance, fixed, slider from Rapier, with
   gizmos. Then the arcade vehicle controller if a racing/kart prompt needs it.
6. Already planned, still open: menu layout editing, sequence timeline, effects editor,
   type checking, web-only export.
7. Measure before building: GI/lightmaps for interiors and 2D light occluders. Run the
   visual review on an indoor 3D prompt and a night 2D prompt first.
8. Owner decision: touch controls for the web export, given itch.io's mobile players.
