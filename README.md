# Foliage

An AI-first game engine and editor. You describe what you want to a coding
agent; it builds the game in your project folder while you watch and adjust
the world in a live viewport (3D or 2D), press Play to run it right there,
and tune its mechanics with sliders instead of code.

The first supported agent is **Claude Code**, driven through the Claude Agent
SDK using the copy of Claude Code already installed and signed in on your
machine. The engine never handles credentials.

## Running

```sh
npm install
npm run dev        # start the editor with hot reload
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run typecheck` | Type-checks the main process and the renderer |
| `npm test` | Runs the unit tests |
| `npm run build` | Production build into `out/` |
| `npm start` | Runs the production build |
| `npm run verify` | Typecheck, tests and build |

Requirements: Node.js 22.12+ and, for the agent panel, Claude Code
(`claude --version` should work in a terminal).

## How it fits together

```
src/shared     Contracts used by every process: scene format, pure scene
               operations, behaviors, play protocol, IPC channels, agent
               events, engine RPC
src/main       Electron main process: window, project files and watching,
               building and serving the game, the agent host (Claude Code via
               the Agent SDK)
src/preload    Sandboxed bridge exposing the typed IPC surface
src/renderer   The editor UI: shell, viewport (three.js), panels, stores,
               the play controller that hosts the running game
src/runtime    The game runtime (three.js + Rapier physics): what a game is
               made of when it runs. Project code imports it as "engine"
src/templates  The bare project templates (3D game, 2D game): a main scene
               with a camera and a light, nothing else
src/demos      Finished demo games, opened as copies: Ring Runner (a
               third-person ring hunt), Lantern Hollow (a lit pixel-art
               platformer); each folder is a project plus its card picture
```

- **Projects are plain folders.** A project is identified by
  `foliage.project.json`; scenes are `*.scene.json` files, input actions
  live in `controls.json` and plans in `boards/*.board.json`. Game code is
  TypeScript running on the built-in runtime. New projects start from a
  bare template, 3D game or 2D game: set up for that kind of game, with no
  content, code or plan yet. Demos are finished games to play and take
  apart: opening one copies it to `Foliage Projects/Demos/<name>` in
  Documents (a new folder each time; when a copy exists the user chooses
  between opening it and a fresh copy), after which it is an ordinary
  project. Inside the editor the agent's system prompt holds only the core of
  the engine reference (how to work fast in the editor, playbooks with the
  shortest path for common requests, project layout, scenes, game code: about
  13,000 characters, `src/shared/agent-core.ts`); every engine tool is loaded
  from the first turn, and the session leaves out the user's own connectors,
  MCP servers and plugins (`src/main/agent/session-options.ts`); the
  complete reference is `.foliage/ENGINE_GUIDE.md` (rewritten on open when
  the engine changed). The agent reads a section when it needs physics,
  sprites, models, boards or art details with the `engine_reference` tool,
  which also gives the exact fields of tools with large inputs (pixel ops,
  character edits, bake settings...): tool definitions stay small (under
  60,000 characters for all of them, checked by a test), and a wrong field
  is answered with what is allowed there. Projects also carry a short
  `AGENTS.md` for agents working outside the editor.
- **One window, several screens.** The title-bar switcher moves between the
  World (the scene editor and the game), the Plan (Mod+B) and the Controls
  (Mod+6). Screens cover the scene editor but leave the agent panel beside
  them; the sprite sheet editor opens the same way for one image or sheet.
  The world gets the room by default: the bottom dock (Assets, Console)
  starts closed, the AI panel stays narrow until a conversation starts (or
  the user drags it), and View › Hide all panels (F11, or Mod+Shift+F) hides
  every panel and brings the same layout back when pressed again
  (`shell/layout-store.ts`). Find anything (Mod+K, the search button in the title bar) lists every
  command, everything the Add menus make and every screen, with its shortcut
  and where else it lives. Panels show the common settings first and the rest
  under one "More" per section (`components/ui/More.tsx`); the interface says
  "object" for an entity and "Objects" for the hierarchy (the UI kit's README
  lists the words and rules). Mod+K is caught by the main process
  (`app:shortcut`), so it works from every state, the running game included.
  Add > Playable character (3D) makes the built-in hero (`builtin:hero`: a
  rigged, animated character made by the engine's code in `src/shared/hero3d`,
  served to the model loader as if it were a .glb; it moves with the bundled
  motion packs' clips read in place (sword combo, block, roll, hurt, death...;
  its own simpler clips when the packs are missing), a cloak that swings with
  its movement (`src/runtime/render/models/cloak.ts`); colors and gear on its
  Model card, "Use my own model…" swaps in a project model) with Third
  Person Character, a ground if nothing is solid yet, and a following camera (which steers
  around terrain tree crowns through `terrain.objectsNear`), in one undo step;
  in a 2D scene it is the built-in character (see 2D characters below; on a
  tile map the 2D kit knight in the map's look), a
  platformer or top-down by the scene's gravity; shapes added by hand come
  with Collision. Behaviors declare the built-in
  parts they need (`needs: { body, collider }`), which come with them when
  added in the editor, and entity parameters can say what empty means
  (`auto`), shown as "Automatic". The character editor and Pixel Studio have
  "Place in scene".
- **Mechanics are behaviors.** A behavior is a module under the project's
  `behaviors/` folder, written by the agent and attached to entities. It
  declares its tunable parameters, and the inspector shows it as a card with
  plain controls. Parameter edits reach a running game immediately.
  A `list` parameter holds several values or a table of small records (wave
  lists, loot tables, dialogue lines): the card adds, removes, duplicates
  and drag-reorders rows and edits each cell with the usual controls
  (`shared/param-list.ts`, `inspector/ListParam.tsx`); `update_entity`
  replaces a list whole and rejects rows with unknown fields.
- **Play runs the game in the editor.** The project's code is bundled with
  the runtime (esbuild) and served to an isolated page (`age-game://`) shown
  over the viewport. The page has its own origin and no access to the editor
  or to engine IPC. Its logs and errors appear in the Console panel, mapped
  back to project files. While a game plays (started by the user or the
  agent) it keeps running at full speed when the window is covered, hidden
  or minimized; normal background throttling returns as soon as play stops.
- **You can always see the code.** The code view (`panels/code`, a Code tab
  in the bottom dock while a file is open, so the world stays in view) shows
  any code or text file read only: colors (sugar-high), line numbers, find
  (":42" goes to a line), copy, word wrap. It follows the file on disk and
  lights up the lines that just changed while the AI edits. It opens from
  Assets (double-click, "View code"), a behavior card's "View code" (engine
  behaviors show their built-in code), Console errors and stack traces
  (file:line links) and Find. "Ask AI about this" drafts a message naming the
  file and selected lines; "Open in my editor" (`project:openInEditor`) hands
  a project file to VS Code, Cursor or VSCodium at the line, else to a safe
  app (scripts never go to the default app, which could run them).
- **Game code is type-checked against the engine's API.** When a project
  opens, the engine's declarations (emitted from `src/runtime` once per engine
  version, plus three.js, zod and Rapier types) are written into
  `.foliage/types/` with a `tsconfig.json` there; the project's own
  `tsconfig.json` extends it, so VS Code and agents outside the editor see
  the same types. `check_game_code`, the check after Claude writes code
  (or a command changes it) and a line in `play_game` report type errors
  (`params.jumpHieght`, `sprite.plya()`) with file:line, most useful first,
  capped. They never block Play. The user sees them too: after each
  successful build the project is checked once more and the Console lists
  up to 50 as warnings, "Possible mistake in the code", with a clickable
  file:line (`src/main/game/type-console.ts`, the `game:types` event; Claude's
  console lines leave them out, it has its own). Settings: strict, but no strict null checks
  or implicit-any errors (`src/main/game/type-check.ts`). The checker is
  TypeScript 7's native compiler run once per check (about 0.1 s on a demo;
  `engine-types.ts`).
- **2D is a scene mode.** A 2D scene is laid out on the XY plane and edited
  in a flat view with pixel-grid snapping; physics runs on the z = 0 plane
  and Z is only draw order. Sprites are images or sprite sheets
  (`*.sprite.json`: frames, animations, pivot, optional normal map for
  lit pixel art), cut and animated in the sprite sheet editor. Art drawn in
  several directions turns with `entity.sprite.face(x, y)`, and
  `entity.sprite.speedOf('walk')` gives the ground speed (world units per
  second) at which a walk's feet don't slide, for baked sheets and layered
  characters alike.
- **2D characters come ready-made.** Engine behaviors (`src/runtime/builtin`):
  PlatformerCharacter (run, variable jump, ledge grace and early jump,
  optional air jumps, wall slides and jumps, dash; climbs Ladder, lands on
  OneWayPlatform, rides MovingPlatform; respawns below the world; hurt,
  bounce, events), TopDownCharacter (8 or 4 directions or tile by tile,
  run, interact), Patroller (a 2D enemy that turns at walls and ledges,
  chases, hurts, can be stomped) and FollowCamera2D (look-ahead, dead zone,
  level edges, whole-pixel moves, `camera-shake`). They pick the sprite's
  animations by name (`src/shared/character2d/animations.ts`; overridden
  on the card's "Which animation plays when"), keep walks in step with
  `speedOf` and turn the art to face where they go. `builtin:sprout` (with
  `builtin:ground` and `builtin:meadow`) is a character drawn by the
  engine's code, so Add > Playable character in a 2D scene runs on Play
  with no art; "Use my own art…" on its card swaps in a sheet, a layered
  character or a redrawn copy and refits Collision. The AI uses
  `set_up_character` on a sprite and `engine_reference("characters")`;
  game code can reuse the parts (`PlatformerMotor`, `SpriteAnimator2D`...
  from `engine`). See `src/runtime/character2d`, `src/renderer/src/characters2d`.
- **Gameplay comes ready-made too (the gameplay kit).** Engine behaviors for
  what almost every game has, 2D and 3D: fighting on the characters (a sword
  combo with a hit area that follows the facing, shots, a guard, a dodge roll
  or dash that can't be hit at its start; on `primary`, `secondary`, `dodge`),
  Health (teams, a moment of safety, knockback, flash, defeat, drops, coming
  back at the Checkpoint), Enemy (one brain: guard, patrol, wander, sees and
  hears, chases around walls (3D: a navmesh, below; 2D: grid search or the
  tile map's own), melee or ranged, flees,
  goes home, boss bar; the same physics character as the player), Companion,
  Projectile, Hazard, Pickup (counters in `game.inventory`), Door, Switch,
  Chest, Breakable, TriggerArea, Talk and Sign (a dialog box with pages and
  choices), Teleport, CameraZone, Timer, DayNightClock and Hud (hearts or a
  bar, counters, prompts, messages, boss bar; pixel, clean or storybook,
  drawn in the game's UI layer). ScreenStyle sets the look and layout of
  these and of GameRules' screens by hand: a font (system stacks or a
  project font file), text size, own colors, corners, panel see-through,
  border and shadow over the look, and for each part (hearts and counters,
  lives and time, prompts, messages, dialog box, boss bar, how to play,
  title and menu cards) an anchor, a shift in % of the view and a size
  (whole pixels in the pixel look); GameRules adds a subtitle, a title
  picture and its button labels. "Preview screens" on those cards draws
  each screen and the HUD over the viewport with the runtime's own UI code
  (`gameplay/ui-preview.ts`) without playing: click a part, drag it, drag
  its corner; the panel holds the same settings. They are behavior
  settings, so they undo, merge with the AI's edits per setting and ship
  in exports; without ScreenStyle a game draws exactly as before
  (`gameplay/ui-style.ts`, `renderer/src/screens-preview/`). Objects link without code through a `links`
  list ("when on → open the gate") edited on the card under "When this
  happens". While playing in the editor an event trace records what fired,
  each link's result and why one failed ("→ Gate: open ✗ “Gate” was removed
  at 12.3 s"), game events and counters, in a bounded ring (merged repeats,
  ~1 µs per event; exported games record nothing). The Console's Events view
  lists it (selected object only, problems only, names select the object,
  kept after Stop), each link row on a card shows its last result and links
  whose target, event or action is missing, and `play_game` gives Claude the
  same lines, failures first. See `src/shared/event-trace.ts`,
  `src/runtime/trace.ts`, `src/renderer/src/panels/console/EventsView.tsx`.
  Top-down scenes sort by where things stand (`sort2d: "feet"`:
  lower on screen draws in front, by pivot and `sortOffset`; draw order only,
  and 2D physics ignores z). The inspector's Add groups behaviors as
  Characters, Enemies, Things, Rules and HUD; Add › More › Gameplay makes
  the art-free ones. The AI reads `engine_reference("gameplay")`; 2D kit
  objects get their behaviors from `src/shared/gameplay/kit-defaults.ts`.
  See `src/runtime/gameplay`, `src/shared/gameplay`, `src/runtime/render/sprites/stand-sort.ts`.
- **3D walkers use a navmesh and steer as a crowd.** The first 3D walker
  (Enemy, Companion, `NavAgent`) or `game.nav` call bakes a tiled Recast
  navmesh (recast-navigation-js, MIT; its WebAssembly is loaded only then)
  from the static, solid colliders (terrain ground and trees too; triggers,
  moving bodies and water left out), sized for the biggest walker; tiles near
  walkers first, the rest a few ms per frame. Static colliders that appear,
  go, move or become triggers (doors) rebuild only their tiles. Walkers are
  DetourCrowd agents synced to their physics characters each step (the crowd
  plans the velocity, `Mover` still moves them), so they pass each other and
  the player without overlapping or wedging. The grid search stays as the
  fallback (before the bake, if it can't load, off the mesh) and for 2D.
  Exports put Recast (about 0.8 MB) in files of its own next to game.js
  (`engine/*.js`, esbuild code splitting, fetched on first use) and leave
  them out when no scene is 3D (`src/main/export/bundle.ts`, `run.ts`).
  `game.nav`: `path`, `reachable`, `closest`, `randomPoint`. Play menu › Show
  walkable area and `play_game` `capture: "navmesh"` draw it.
  `engine_reference("navigation")`. See `src/runtime/nav`.
- **Routes are drawn in the world (Paths).** A `path` component holds points
  in the object's own space, open or a loop, straight or smooth (centripetal
  Catmull-Rom). Selected, its points have handles in the view (2D and 3D,
  with snapping; Shift moves up and down in 3D); a "+" on each line or past
  an end adds a point, Delete removes the picked one, each an undo step.
  MovingPlatform's "Follows path" (back and forth, round and round, stops at
  points, riders carried), Patroller's "Patrols along", and Enemy's and
  Wanderer's routes follow it, live while playing. Game code reads
  `entity.path` (`pointAt`, `directionAt`, `closest`...) and `PathTravel`.
  Old values under `path` that are not a route stay custom data. 3D physics
  characters (heroes, enemies, anything using `physics.addCharacter`) ride
  whatever moving body they stand on, carried sideways and round when it
  turns (`src/runtime/physics/world.ts`, riding); 2D keeps its own. The AI reads
  `engine_reference("paths")`. See `src/shared/path`, `src/runtime/path.ts`,
  `src/renderer/src/paths`, `src/renderer/src/viewport/engine/path-handles.ts`.
- **Joints hold things together.** A `joint` component (hinge, slider, rope,
  spring, ball, weld) holds an object with a body to another object (`to`)
  or to the world: anchors in each object's own space, the other side
  worked out where they meet at the start unless set, hinge limits, motor
  (speed and a real torque/force) and spring, rope length, collisions
  between the two off by default. Rapier impulse joints are made when a
  scene loads or objects spawn (copies, clones and reusable objects connect
  to their own parts; Duplicate and Paste too), let go when either side is
  destroyed, and are remade when a setting changes during Play. 2D: on the
  plane, hinges around Z; jointed bodies there move freely and are put back
  on the plane after each step, because Rapier's joints misbehave on bodies
  with locked axes. The inspector's Joint section (Add › Joint brings
  Physics with it; a missing target or body is called out with the fix),
  handles for both points with the axis, limit arc and rope line in the
  view, Add › More › Chain and Rope bridge (one undo step, stable with
  characters crossing), `entity.joint` (`angle`, `position`, `motorSpeed`,
  `limits`, `set`, `break`) and `physics.connect`. The AI reads
  `engine_reference("joints")`. See `src/shared/joint`,
  `src/runtime/physics/joints.ts`, `src/renderer/src/joints`,
  `src/renderer/src/viewport/engine/joint-handles.ts`.
- **Things move with tweens.** `game.tween(target, to, options)` eases
  numbers, vectors, rotations (quaternions slerp) and colors over game time
  (pauses with the game, follows `time.scale`; `unscaled` for menus), with a
  standard set of eases, `repeat`/`yoyo`, `from`, `await`, stop/finish/pause;
  `game.chain` and `game.parallel` sequence them with waits and calls. A new
  tween of a value takes it over; tweens drop with their object. Tweens that
  move a body run in the physics steps: kinematic bodies carry riders,
  dynamic and static ones are moved as kinematic until the tween ends. The
  pure curves and "value at time t" timing are in `src/shared/tween` (for
  previews and sequences); the runtime is `src/runtime/tween.ts`. The Door
  behavior opens with it. The AI reads `engine_reference("tweens")`.
- **Scene moments are sequences.** A Sequence object (Add › More ›
  Sequence) holds a `sequence` component: tracks of keys for objects (by
  id, so renaming is safe) — position, rotation, scale, shown, color,
  opacity, light brightness and color — plus lanes for the camera (cut to a
  camera, travel a Path, look at an object), the screen fade, sounds,
  animations, actions (any link action) and waits (a button, an event). A
  key's ease is how the value arrives; before the first key the value
  starts from where the object is. The Sequence tab under the view is a
  compact timeline: drag keys in time (snapped, one undo step per drag),
  move things in the view and press Key (the object goes back, a key holds
  the pose), ease per key, play and scrub. The preview never touches the
  document (the viewport draws a derived copy, `setDocPreview`), so leaving
  the tab shows the scene exactly as it is; it can look through the
  sequence's camera. The Sequence behavior plays it at the start or from
  links (play, restart, stop, skip; started, finished, skipped), can hold
  the player, be skipped with a button and play once. `game.sequence(id)`
  plays, pauses, stops, seeks and loops it in code; bodies move in the
  physics steps like tweens. Missing objects are skipped and shown. Edits
  during Play apply at once (`set-sequence`): a playing sequence goes on at
  the same time with the new keys, keeping the values it started from. The AI's
  update_entity merges per track and refuses to change keys the user set
  by hand (`"hand": true`) unless it says `force`. `engine_reference("sequences")`.
  See `src/shared/sequence`, `src/runtime/sequence.ts`, `src/renderer/src/sequences`.
- **2D scenes have layers.** A 2D scene's `layers` (back to front) each
  have a depth (parallax from where the camera starts), drift, repeat,
  opacity, tint, a mixing mode (17, on display colors) and optionally a
  generated fill (color or gradient wash, mist, clouds, vignette, light
  shafts); objects say which layer they are in (`layer`). Layers can be lit
  by 2D light (the fill light and `light` objects as pools and cones, glowing
  sprites, torch and lava tiles merged per 4 x 4 cells with the map's
  `tileLight` strength (`src/shared/tilemap/lights.ts`), normal maps made from pixel art automatically; light values read
  1 = the art as drawn, marked by `environment.light2d`); sprites can mix,
  glow, cast a soft shadow, have an outline, be recolored and stack extra
  images. A 2D look (grade, bloom, vignette, retro screen effects) and five
  2D moods finish it. One compositor draws it in the editor and in Play,
  always in whole pixels; scenes without `layers` draw exactly as before.
  The Layers button in the viewport toolbar (2D scenes) opens the panel;
  the AI reads `engine_reference("layers")`; game code uses `game.layers`
  and `entity.layer`. See `src/shared/layers2d`, `src/runtime/render/layers2d`
  and `src/renderer/src/layers2d`.
- **Terrain is painted.** A `terrain` component points at
  `terrains/<name>.terrain.json` (size, layers, scatter types, water) and its
  folder of 128 x 128 tiles (heights, paint, ground cover, objects), each
  written atomically with a checksum, so a stroke saves only what it touched.
  Add > Terrain… starts from rolling hills, an island, a river valley,
  mountains or flat ground, already painted and planted. With a terrain
  selected, a rail in the viewport sculpts (raise, smooth, flatten, stamp,
  ramp, set height, roughen, erode), paints layers (height-blended, no
  visible tiling, Auto paints by slope and height) and scatters trees,
  rocks, grass and any model or image; one undo step per stroke, shared
  with the scene's undo. The ground is drawn in CDLOD chunks with
  morphing, objects and grass instanced with wind and fades, and it stands
  in physics as tiled heightfields (plus trunk and rock colliders). The
  built-in ground materials are drawn by the same generators as the engine's
  materials (one family: the rock layer matches scattered rocks), cliffs show
  rock beds and are projected from the sides they face; trees, bushes and
  rocks come in three low-poly variants each (`plants.ts`), grass takes the
  ground's color under each blade, and both vary per instance, let light through against the sun and cross-fade between
  their near and far models; water has depth color, shore foam, wind-driven
  waves, flowing rivers, rain rings and an underwater tint, and reaches the
  horizon, as does a ring of distant land around terrains of 256 m and more
  ("Land beyond the edge" under the terrain's More); ground textures are
  made in a worker and kept in IndexedDB (`ground-cache.ts`), 256 px at Low
  (`src/runtime/terrain/textures.ts`, `water.ts`, `horizon.ts`). Up to
  4096 x 4096 samples (4 km at 1 m, or larger at coarser spacing). The agent
  does the same with `terrain_create`, `terrain_edit` and `terrain_view`
  (maps with coordinates); game code reads `game.terrain`. See
  `src/shared/terrain`, `src/runtime/terrain` and `src/renderer/src/terrain`.
- **Reusable objects are made once and placed many times.** "Save as
  reusable" (an object's menu) writes it with its children, behaviors and
  settings to `assets/objects/<name>.object.json`; copies placed from Assets
  (drag, with a 3D thumbnail), Add or the place brush stay linked: change the
  original ("Edit original" opens it on its own, or "Apply to the original"
  from a copy) and every copy follows, except settings a copy changed itself,
  which are marked on the field ("Use the original's value"). A scene file
  stores a copy as one entity with `copyOf` (file, id, changes); the editor
  and the game expand it into its parts (`<copy id>/<part>`). Copies nest,
  "Unlink" makes ordinary objects, and a renamed or moved file is found again
  by its id. Game code spawns them: `game.spawn('assets/objects/crate')`
  (every object file is read when the game starts); behavior parameters of
  type `object` pick one. A built-in starter kit (crate, barrel, wall, floor,
  door frame, stairs, platform, ramp, fence, torch post, sign; Shapes and
  materials only) is copied into `assets/objects/kit/` when first used.
  Things put down stand on what is under the cursor (terrain, Shapes,
  models); while moving, Shift slides along surfaces, sides snap to nearby
  objects (walls click together) and Alt+drag on the arrows copies; Repeat,
  align, distribute, random turn and size, Drop to ground (End), group (Mod+G),
  lock and the place brush (B) are in the object menu, Tool options and Find.
  The agent uses the files, `place_objects` and `engine_reference("objects")`.
  See `src/shared/objects`, `src/runtime/objects.ts` and `src/renderer/src/world`.
- **3D models are glTF.** A `model` component shows a `.glb` (or a `.gltf`
  with its files; meshopt, Draco and KTX2 compression included) with its
  skeleton and animations, the same in the viewport, Assets thumbnails and
  Play. The same module renders any model off-screen in any pose and view
  into raw buffers (colors, normals, depth, part ids) for pixel-art bakes;
  see `src/runtime/render/models/README.md`. `node scripts/test-models.mjs`
  writes the procedural test models. Heavy meshes without a skeleton get up
  to three simpler versions (meshoptimizer, sharing the original's vertices,
  made once per file after it loads) and each copy draws the simplest one
  whose difference on screen stays under a pixel, with hysteresis; shadows
  use it too (`models/lod.ts`; the model's "Simpler when far away", `lod`).
- **3D worlds have a look.** A 3D scene's `environment` can hold a sky
  (physically inspired, with sun, clouds, stars and moon, or a panorama
  image), fog that matches the horizon, cascaded sun shadows for big worlds
  and a post-processing look (tone mapping, bloom, color grade, ambient
  occlusion, vignette), drawn identically in the viewport and in Play
  (`src/runtime/render/world`). The land's light adapts to a low sun as an
  eye does (`lightAdaptation` in `src/shared/look/atmosphere.ts`), a soft
  fill keeps shade readable in every mood (cool moonlight at night), a closed
  cloud cover spreads the sun, broken clouds cast moving shadows on the
  land, and standing water mirrors the sky. Moods set them all at once (scene settings,
  or the agent's `set_environment`); a Quality choice scales the costly
  parts. Indoor light (`environment.indoor`, Look › More › Indoors, off
  unless set) keeps the sky's light out of rooms and caves: a top-down cover
  map of solid things becomes a small volume of how open the sky is (drawn
  again only when cover moves), each pixel reads it once, and lamps add a
  soft bounce under cover (`render/world/indoor.ts`). Meshes take materials (`builtin:grass`, `*.material.json` files or
  images; `src/shared/material.ts`, `src/runtime/render/materials`).
  Scenes without them render exactly as before.
- **Surfaces are layered.** A material can carry layers (moss, dirt, snow,
  rust, water...) that show where rules say: on top, by slope or height, in
  crevices, on edges, in patches or where painted by hand, settling into
  the cracks of what is below; close-up grain, large-scale variation and
  hidden tiling make big surfaces rich (every built-in but water and glass,
  drawn at real-world scale: a brick about 21 cm long, a board 18 cm wide;
  terrain layers get grain and variation too). Twelve ready-made layered materials
  (`builtin:mossy-stone`, `wet-cobbles`...) come built in, along with moss,
  dirt, mud, gravel, cobbles, leaves, rust, concrete and cracks. Decals are
  objects with a `decal` component that project an image (13 built in) onto
  Shapes, models and terrain, drawn inside their materials so they change
  color, bumps and shine. The `surface` component gives a model's parts
  Foliage materials, holds a Shape's or model's paint mask (the viewport
  brush, one undo step per stroke) and sits rocks and walls in the terrain
  under them. Layer and material edits are steps of the world's undo.
  `setSurfaceWetness(0..1, { rain })` (runtime/render/surfaces/wetness.ts) makes
  every surface wet: darker, glossy, puddles in low flat places, rings in rain.
  The layers list is under the material in the Shape section; Add > Decal,
  or Shift-drop an image on a surface. The agent reads
  `engine_reference("materials")` and sees materials with `material_preview`.
  See `src/shared/surface`, `src/runtime/render/surfaces`,
  `src/renderer/src/surfaces`.
- **Things move in the air.** An `effect` component plays a particle
  effect: a built-in (`builtin:campfire`, explosion, rain splash, magic,
  fireflies... 26 of them) or a project `*.effect.json` (emitters with
  shapes, rates and bursts, forces, ground collision, sub-emitters, ribbons,
  flickering lights; the built-ins are the same format and copy into the
  project with "Make my own from this…"). Add > Effect… shows them moving;
  the inspector's Effect section scales and recolors them, and its
  Particles section edits the effect itself without JSON (rate and bursts,
  lifetime, speed, spread, gravity, size, color and fade over life with
  small curve and gradient controls, the shape it comes from, the look;
  the rest under More), live in the view and in a running game, each change
  an undo step. It says how many objects share the file ("Make a copy for
  this object"), turns a built-in into the project's own copy on the first
  change, and "Start from" a built-in. The AI changes effects with
  `view_effect` `set`, merged, keeping what the user set by hand. Particles are
  simulated on the CPU in typed arrays and drawn instanced, the same in the
  editor (selected effects play; View > Play effects plays all; nothing
  runs while idle) and in Play, smooth in 3D and as pixel art in 2D.
  `environment.weather` (next to the mood) adds rain, heavy rain with
  splashes, snow, leaves, dust or mist around the camera (GPU-only, kept out
  from under roofs by a small top-down height map) and the wind that
  effects, grass and trees follow. Game code: `entity.effect`,
  `game.effects.spawn()`. The AI writes effect files and checks them with
  `view_effect` (a contact sheet over time). See `src/shared/effects`,
  `src/runtime/effects` and `src/renderer/src/effects`.
- **Places and objects can be Gaussian splats (experimental).** Making and
  adding splats is off until the user switches on Settings › Experimental ›
  Gaussian splats (`src/main/app-settings.ts`); while off, Add, Find, Make,
  Learn and the AI (its splat tools, playbook and reference topic) leave them
  out, and projects that already contain splats still open, show and play.
  A `splat` component shows a splat file from the project, as capture and training tools write them: 3DGS
  `.ply` (Brush, Nerfstudio/gsplat, Postshot, Polycam, Luma) and SuperSplat's
  compressed `.ply`, `.spz` versions 1 to 4 (Scaniverse, Marble), `.sog`
  (PlayCanvas/SuperSplat), `.splat`, `.ksplat` and glTF/GLB with
  `KHR_gaussian_splatting`; read by `src/shared/splat/io.ts` (and `formats/`)
  into one in-memory `SplatCloud` (`src/shared/splat/data.ts`), written as
  `.ply`, `.spz` or `.splat`. The file stays as it is on disk: the
  component's `fix` (which axis is up, turn, mirror, real size, base centre
  on the object's origin) stands it right, and `followMood`, `tint`,
  `brightness`, `saturation`, `opacity` and `detail` tune it. Which way is up
  is guessed when a file is placed (`src/shared/splat/orient.ts`: the file's
  own hint, flat splats, light from above, things resting on the ground);
  COLMAP-frame captures can lean or stand upside down, which "Stands the
  wrong way up?" and "Make this a level" fix. Turn and Real size keep the
  splat standing where it stood, from sliders too. Foliage draws splats with
  its own WebGL2 renderer (`src/runtime/render/splats`; three's own splat
  object needs WebGPU), the same in the editor and in Play: a preprocessing
  pass works each splat out once per frame (its shape on screen, its
  view-dependent colour from the file's spherical harmonics, the mood's light
  and fog), then every splat object of a scene draws in one call, sorted by
  distance together in a worker; one-off pictures (thumbnails, mood
  previews, bakes, captures) are sorted for their own camera. Colours pass
  through the inverse of the tone curve so they show as captured, then take
  the mood's light, exposure, fog and grade like everything else; mostly
  opaque splats write depth after their colour (flat ones along their own
  plane, so a floor does not cover the feet standing on it), so water,
  particles, sprites, ambient occlusion and selection outlines sort with
  them. A level-of-detail tree (`src/shared/splat/lod.ts`, ~20% extra
  splats) keeps each Quality level inside its splat budget (Low 1 M without
  view-dependent colour, Medium 2.5 M with its first order, High 6 M with all
  of it). Big files decode in a worker (editor), show a coarse version first
  and go to the GPU a slice per frame; Play receives what the editor already
  decoded and reads the rest itself. Add > More > Splat…, dragging a splat
  file from Assets (real thumbnails) or from the computer into the world,
  the inspector's Splat section and the frame-time
  readout (splats drawn, GPU memory) are the hand path; game code uses
  `entity.splat` (opacity, tint, fades, `dissolve`, `reveal`, `wind`, swap
  `file`). Test content is made by `scripts/make-test-splats.mjs` (no
  third-party splats in the repository). Collision, shaping and making splats
  live next to it (`src/runtime/splats`, `src/renderer/src/splats/make`).
- **Splats become places to play in.** "Make this a level" (the splat's
  "Play in it" section, Find, the AI's `splat.world`) cleans the capture up,
  finds the floor and which way is up (the thinnest axes of flat splats,
  then RANSAC), stands it level with the floor at the object's feet, sizes
  it from its ceiling when the units are clearly off, builds its collision
  and puts a playable character on the floor with the camera inside, in one
  undo step. Collision is built in a worker with progress and Cancel
  (`src/shared/splat/collision`): an opacity field of the Gaussians on
  voxels, floaters found as small solid parts and left out (once on a
  coarse field, then again per chunk: any detached part under ~0.45 m, so
  none is left hanging where characters walk or splits a navmesh), holes
  closed, floors thickened, then surface nets and quadric simplification per chunk
  (a walking mesh and a smoother one for the camera), saved as
  `<name>.collision.json` (settings, floor, light probes' grid) and
  `<name>.collision.bin` next to the splat (a `<name>.collider.glb` that came
  with it is used instead); it is rebuilt by itself when the splat's edits
  or its settings change, and a later change of the fix only moves it. In
  Play it is one Rapier trimesh per chunk (characters, stairs, enemies' path
  finding, projectiles, Drop to ground and the place brush in the editor);
  hand-made blockers, painted-away places and footstep regions are settings.
  Meshes inside a splat are lit by it, per pixel: its light probes (made
  from the splat's own colours, turned into scene light like the splat
  itself and tinted by the mood) become a three.js light probe volume, so a
  character in a warm lamp-lit room is warm and in a dim one dim but
  readable; under a roof the scene's own lights drop to 15%, open to the sky
  the sun stays; faint soft shadows sit under each foot and the body, with a
  long one away from a strong light (`src/runtime/splats/lighting.ts`).
  A collider that came with the splat (`<name>.collider.glb`) is what
  characters walk on; trained captures' fuzzy floors are found with a
  robust plane fit and snapped flat. The shaping tools (crop,
  clean up with before/after, erase, lasso with delete, hide or split off,
  paint away collision, blockers, "this is the floor", real size from two
  points, pivot on the floor, save as a new file, merge) are in the brush
  family and write `<name>.edits.json` (`foliage.splat-edits`, analytic
  shapes in the file's frame, `src/shared/splat/edit-ops.ts`), never the
  file itself. Game code: `splatRaycast`, `splatGround`, `splatLightAt`.
- **Splats are mostly imported** (PLY, SPZ, SOG and more from capture apps:
  Add › Splat…, the main road). **Foliage can also make them three ways.**
  From the project's own content with
  nothing installed: "Turn into a splat…" (Find; an expert tool for vistas,
  not on the Make screen) or the
  AI's `make_splat` photographs objects or the whole scene from planned
  cameras with the viewport's own drawing (no fog, depth too), fuses the
  pictures into flat oriented Gaussians on the surfaces in a worker
  (`src/shared/splat/from-mesh.ts`; optional view-dependent colour), and at
  Good and Best trains that result further with Brush on the same pictures
  (cameras known exactly), prunes it to the true surfaces (no floaters or
  needles) and keeps it only when it looks closer to the source than the
  direct result from eight viewpoints neither was made from; the splat is saved as `assets/splats/<name>.spz`
  with `<name>.collider.glb` of the solid parts, placed where the content
  stood with `followMood: false`, the originals turned off (one undo step;
  moving and playing objects stay). From photos or a video (experimental:
  Find and the AI only, not on Make or Add; right near where the photos were
  taken, smeared elsewhere; pruned against its cameras, and a poor capture is
  reported): "Splat from photos…" trains on this computer with Brush (Apache-2.0), after COLMAP
  works out the cameras when the photos have none; video frames are taken by
  Chromium itself (evenly spaced, the sharpest of each stretch). Foliage
  gets pinned releases of both from their official GitHub pages into its own
  user-data folder, checked against SHA-256 values in the code
  (`src/main/splat/managed.ts`; COLMAP after one OK); a copy the user
  installed is used too. From a prompt: an optional World Labs connection
  (the user's own key, asked before every world; `src/main/splat/worlds`).
  Long work runs as jobs in the main process with progress, preview pictures
  and Stop (`src/main/splat/jobs.ts`). The AI: `make_splat`, `view_splat`
  (pictures plus floor, size, a top-down map and a clear place to stand),
  `splat_world`, `engine_reference("splats")`. See `src/main/splat/README.md`.
- **Things make sound.** A Web Audio engine in the runtime plays the same in
  Play and in exported games: mix groups (effects, ambience, music, voices,
  interface) under a master with ducking and a limiter, 3D sound placed on
  objects (distance, air, panning, muffled behind walls by raycasts; the ears
  are the player character turned like the camera, else the camera), 2D sound
  panned by screen position, at most 16/24/32 voices by Quality (the least
  heard gives way; far loops wait silently), pausing with the game, starting
  on the first input in browsers. Sounds are `builtin:<id>` (about 70, made by
  the engine's synthesizer from recipes: footsteps by surface, impacts,
  pickups, fire, weather, water, nature, magic, interface), project
  `*.sound.json` recipes (or lists of audio files) and wav/mp3/ogg/flac/m4a
  files (long ones stream). A `sound` component plays one at an object (Add >
  Sound…, or drop an audio file in the world or onto an object); scenes'
  `environment.sound` holds the music, the ambience (Automatic follows the
  weather, mood and time of day) and whether effects, weather, terrain shores
  and the engine characters' footsteps make their own sounds. Scenes made
  before sound have no `environment.sound` and stay silent until Scene
  settings > Sound turns it on; new scenes have `"sound": {}`. Nothing plays
  in the editor except previews (play buttons); the speaker in the status bar
  mutes previews and Play. Game code: `game.sound`, `game.music`,
  `entity.sound`; behavior parameters of type `sound` show a picker. The AI
  writes recipes and checks them with `describe_sound` (measurements and a
  spectrogram; `engine_reference("sound")`). See `src/shared/sound`,
  `src/runtime/sound` and `src/renderer/src/sound`.
- **Animations are shared.** A model also plays the animations of libraries
  listed in its `<model>.motion.json`, retargeted to its skeleton (any
  humanoid: the engine's convention, Mixamo, Rigify, VRM... with rest-pose
  correction, hip scaling and foot IK). Animation packs (a .zip of .glb
  files) are installed once per computer, or come with the app
  (`resources/motion-packs`, read-only; see `scripts/make-motion-packs.mjs`),
  and are browsed with previews from the model's Assets menu ("Add
  animations…"), the Model section or the pixel-art screen (a virtualized
  grid; previews are cached per clip and character); using one copies
  just that animation into `assets/motion/<pack>.glb`. The agent does the
  same with `search_motion` and `use_motion`. See `src/shared/motion` and
  `src/main/motion`. Two packs come with the app: the Universal Animation
  Library 1 and 2 (Standard) by [Quaternius](https://quaternius.com), CC0
  (public domain): 86 animations each in place and with root motion, credited
  in the animation browser's "Animation packs" menu.
- **Characters animate themselves.** `entity.model.animator` takes plain
  intent (move velocity, grounded, `do('attack')`, `hit()`, `die()`) and
  blends idle → walk → run → sprint with planted feet, jumps, landings,
  upper-body actions while running and flinches; clips are chosen
  automatically from their names and motion, overridden in
  `<model>.animator.json`. Layers, masks, additive clips, events and root
  motion are on `entity.model.layer()` (`src/runtime/render/models/anim`).
  Engine behaviors (ThirdPersonCharacter, ThirdPersonCamera,
  FirstPersonCharacter, Wanderer; `src/runtime/builtin`) attach like the
  project's own; a project file with the same name replaces one. The Model
  section's Animator area shows what plays in each situation, gets missing
  clips from the animation packs and has "Try it"; the agent does it all
  with `set_up_character`.
- **3D models become pixel art.** "Turn into pixel art…" (a model's Assets
  menu, the Model section) or the agent's `model_to_pixel_art` bakes a model
  and its animations, its own and its libraries', into a directional sprite
  sheet (side, top-down 4/8 directions, isometric) with a normal map and the
  walk speed, from a `*.bake.json` recipe that re-bakes by itself when the
  model, a library or the recipe changes (re-running the model's Blender
  script included). See `src/shared/bake` and `src/renderer/src/bake`.
- **Characters can be layered.** A `*.rig.json` file is a character made of
  parts (head, arms, legs, a held item...) drawn once and animated by numbers
  (key poses, IK for feet, events, shared animation sets). The engine composes
  clean pixel-art frames from it (RotSprite-style rotation, whole-pixel
  joints, outline drawn after turning) into an in-memory sprite sheet, so it
  works anywhere a sheet does; game code can swap parts and find where a part
  is (`entity.sprite.rig`). One flat sprite can be split into such a
  character automatically (agent tool `character_from_image`). Characters
  can face directions (top-down: draw down, up, right and the diagonals,
  mirror the rest); any sprite turns with `sprite.direction` or
  `sprite.face(x, y)`, and "walk" then plays "walk@<direction>".
  The character editor (open a `.rig.json` from Assets or the inspector, or
  File → New Layered Character…) builds and animates them by hand: parts
  tree, posing on the stage (move, turn, reach), a timeline with holds,
  easing and events, craft actions, motion checks and facings, beside the
  agent panel. See `src/renderer/src/panels/character`.
- **Pixel art lives in pixel documents** (`*.pixel.json`: palette with
  ramps, layers, frames, animations, references, saved paint scripts).
  Saving exports the sprite sheet (`*.sprite.json`, PNG, optional normal
  map) that scenes use, and running games pick up the change. Agents draw
  with the `pixel_*` tools (shapes, text grids, clean-up helpers, paint
  scripts run in an isolated sandbox, previews, reference matching); see
  `src/shared/pixel/` and `src/renderer/src/store/pixel.ts`. People draw
  and animate them in the **Pixel Studio** screen (open a `*.pixel.json`
  from Assets, "New pixel art…", or "Edit as pixel art" on an image; a
  sprite sheet image comes in with its frames, from its `*.sprite.json` or,
  after the user confirms it, the sheet editor's automatic cut),
  beside the agent panel and on the same document, so the AI's changes
  appear live and are undoable; see `src/renderer/src/panels/pixel`.
- **Games read actions, not keys.** `controls.json` names the game's
  actions (move, jump, ...) and what triggers them on keyboard, mouse and
  controllers. The Controls screen rebinds them, with a "try it" mode;
  changes reach a running game immediately. Players get their own
  Settings screen in games with GameRules (pause menu and title card:
  volume per group, full screen in exports, key and button rebinding with
  swaps on conflicts and reset); it is `game.settings`
  (`src/runtime/settings.ts`, `gameplay/settings-menu.ts`), kept between
  plays apart from saved progress, and every key hint follows it.
- **Sliders are the project's own controls.** `sliders.json`
  (`foliage.sliders`) holds sliders the AI makes on request ("a slider for
  grass density") or the user makes from any setting (right-click → Make a
  slider for this): a label, a range and what it drives (the scene's look,
  object fields and behavior parameters by object, tag, behavior or kind, 2D layers,
  terrain scatter density and water, material files), each with a mapping
  (set, blend, multiply, add, hue...). Moving one writes those real settings
  (one undo step per drag; heavy ones a few times a second) and a running
  game follows live; removing one keeps the look or puts it back. A driven
  setting shows a small mark; editing it by hand makes that value the
  slider's new starting point. Game code
  reads them (`game.sliders.get('grass')`, `on`, `set`) and behavior
  parameters can follow one (`slider: 'jump'`). The panel floats over the
  world; the AI uses the `sliders` tool and `engine_reference("sliders")`.
  See `src/shared/sliders`, `src/renderer/src/sliders`, `src/runtime/sliders`.
- **Your own files come in through Import…** (Assets panel, File menu,
  the empty-world cue) or by dragging them from the file manager onto
  Assets (into the folder under the pointer; `assets/` at the root) or onto
  the viewport (into `assets/`, then placed like a drop from Assets). The
  main process copies them into the project: never overwriting (a taken name
  becomes "name 2.png"), without copying files already in the project, no
  folders yet, at most 200 files, 200 MB each and 1 GB per import.
- **Objects copy and paste through the clipboard.** Copy, Cut and Paste
  (Mod+C, Mod+X, Mod+V; Paste in place Mod+Shift+V; Edit menu, right-click
  menus, Find) put objects on the system clipboard as text
  (`foliage.clipboard`): they paste where the pointer is, standing on the
  surface under it, in the same scene, another one or another project opened
  later, as one undo step. Copies of reusable objects stay copies (their
  originals travel along and are added to a project that lacks them), and the
  files they use are brought over from the project they came from. See
  `src/renderer/src/world/clipboard.ts`.
- **Scenes sync both ways.** Edits in the editor autosave to the scene file;
  when an agent (or any tool) edits the file, the viewport reloads it as an
  undoable step.
- **What Foliage can do is found where people look.** One list of how-to
  entries (title, one sentence, where it lives, how to start it by hand, the
  request for the AI, the words newcomers use, a picture drawn by the engine)
  feeds the Make screen (title bar: everything you can make, 2D or 3D first,
  each with "Make it" and "Ask the AI", which only fills the chat box), Find's
  answers to questions ("dead cells", "make it rain", "why is it dark"), the
  "?" in each inspector section and screen header (one sentence, a picture,
  "Show me" pointing at the controls in turn, "Ask the AI about this"), and
  the AI panel's suggestions (fitted to the game and the selection) and its
  "Yours to change by hand" line after each turn. Guided flows join places
  for things with several steps: "Pixel character from a 3D model" (a model,
  including a built-in adventurer made by `src/shared/bake/adventurer.ts`, its
  animations, the look with a live bake, baking, made playable) starts from
  Add, a 2D character's "Use my own art…", a model's menu, Find and Make. The
  first run offers a demo, a 2D game and a 3D game, one click each, ending in
  Play. Areas add entries in `src/renderer/src/learn/entries/` (format in
  `src/renderer/src/learn/README.md`).
- **The plan lives on boards.** The Plan screen shows `boards/*.board.json`:
  cards (story beats, quest steps, systems...) with statuses, joined by
  arrows that can branch. The user and the agent both edit them; the agent
  reads a board before building, marks cards built and notes what it made
  and where. Nothing on a board runs.
- **Connections are optional outside services** (Settings, Mod+,). The first
  is PixelLab, an AI pixel art service: with the user's own PixelLab token the
  agent can ask it for detailed characters, animations and tilesets, asking
  before anything spends credits, and bring results in as images and sprite
  sheets. Tokens are per user, encrypted with the system's secure storage in
  the app's user-data folder, never in a project and never shown to the agent.
  Nothing about a connection reaches the agent until one is connected.
- **Programs on this computer are connections too.** Blender (4.2 or newer)
  is found by itself (registry, install folders, Steam, Store, `PATH`; on
  macOS and Linux their usual places) and verified by running it; Settings →
  Connections shows it, can check again or use another installation. The
  agent then makes 3D models with one tool, `run_blender`: a Python script
  with the engine's `foliage` helper runs headlessly in Blender (factory
  settings, offline, writing only inside the project), the script is saved
  next to its model (`assets/models/sword.blender.py` makes `sword.glb`, and
  re-running it replaces only that model's files), and the agent gets preview
  pictures and facts (size in meters, triangles, clips) back. Blender runs
  without asking in "Edit automatically" and "Full auto"; "Ask first" asks,
  as for every action, and Settings → Connections can turn asking back on.
  The same Blender also turns **FBX, OBJ (with its .mtl) and Collada (.dae)
  files** in the project into a `.glb` beside them, in the background
  (animations, skeleton, materials and embedded textures kept; centimeter
  files scaled to meters): when a project opens and whenever such a file is
  added or changed (dropped in, imported, written by Claude), never over a
  file it didn't make. Assets shows how each went ("Convert to glTF" / "Convert
  again", or "Set up Blender…" when it is missing); placing the file places
  its `.glb`; `describe_model` on the file converts it for the agent.
  See `src/main/blender/README.md`.
- **Agents can also drive the live editor** through engine tools
  (`mcp__engine__*`): describe the scene, create/update/delete entities,
  select things and capture the viewport. These go through the same command
  path as your own edits, so they show up instantly and can be undone. They
  can also check the game's code, play and stop the game, read its state and
  console, send it input actions and capture what it shows, so an agent can
  test its own work. Board tools let it read and update the plan.
- **Frames are measured.** The runtime's frame profiler (`src/runtime/perf`)
  adds up CPU time per stage (physics, game code, animation, moving objects,
  shadows, drawing, particles, the look) and, with timer queries, GPU time per
  pass, plus draw calls, triangles and stutters. A click on the fps number
  while playing (or Find: "Frame time") shows it; the game's stats carry it as
  `breakdown`, so the AI's game state has the same numbers. One walk of the
  scene per frame (`render/scan.ts`) recomputes only what moved and gathers
  what shadows, the sun, instancing and lights need; shaders compile in the
  background, several at once (`render/warmup.ts`), before the first frame of
  Play and when new things appear in the editor. Low quality also draws one
  pixel per CSS pixel and lets 6 lights shine at once. The benchmark (big
  worlds, 10,000 objects, busy 2D, demos, a mid-range stand-in) is
  `node .shots/speed/bench.mjs` in a working copy (`.shots` is not committed).

## The name

The engine was called "Agentic Game Engine" until November 2026 (this
repository's folder still has that name). New files use the new names;
everything written before is still read, and migrated in place:

- **Projects**: `agentic.project.json` and `.agentic/` become
  `foliage.project.json` and `.foliage/` the first time a project is opened
  (undone if any step fails, so the project still opens); the `format` ids
  inside files (`agentic.scene` → `foliage.scene`, sprites, boards, rigs,
  controls, pixel documents, bake recipes) are read as the new ones and
  written as such the next time each file is saved. Projects stay where they
  are, including the old default folder `Documents/Agentic Projects`, whose
  demo copies are still found.
- **Settings**: the user-data folder (`<appData>/Agentic Game Engine` →
  `<appData>/Foliage`) is copied over on the first start (recent projects,
  demo copies, window layout, connections, installed animation packs, Blender
  settings), and the editor's localStorage keys (`age.*` → `foliage.*`).
- **Blender scripts** saved in projects keep working: the helper is
  `foliage` now and still answers to `age`.

See `src/shared/naming.ts`, `src/main/project/migrate.ts` and
`src/main/user-data-migration.ts`; `src/main/naming.test.ts` fails if the
old name shows up anywhere else.

## Credits

The animation packs that come with the app are the Universal Animation
Library and Universal Animation Library 2 (Standard) by
[Quaternius](https://quaternius.com), released under CC0 1.0 (public
domain); each pack's own license text ships next to it in
`resources/motion-packs/<pack>/LICENSE.txt`.

Splats from photos use two programs Foliage downloads on first use from
their official releases, keeps in its own folder and runs as separate
processes (never inside Foliage or a project), each with its licence text
next to it: [Brush](https://github.com/ArthurBrussee/brush) 0.3.0 by Arthur
Brussee and contributors, Apache License 2.0; and
[COLMAP](https://colmap.github.io) 4.2.1 by Johannes L. Schönberger and
contributors, BSD 3-Clause, whose official Windows build ships third-party
libraries under their own licences as its authors distribute them (among
them Qt and GMP/MPFR under the LGPL and parts of SuiteSparse under the GPL).

## Development notes

- `node scripts/shot.mjs --name <id> [--project <dir> [--template 3d|2d |
  --demo <id>]] [--eval "<js>"]` builds the app into an isolated folder,
  launches it (optionally creating the project from a template or a demo; new
  projects and demo copies made in the app go to
  `.shots/user-data/<id>/projects`, never Documents), runs the JavaScript and
  writes `.shots/<id>.png` and the result to `.shots/<id>.json`. Its builds
  expose the stores as `window.__foliage` (see `src/renderer/src/lib/dev-hooks.ts`;
  `npm run dev` has them too, normal production builds do not). With
  `FOLIAGE_SHOT_QUIET=1` in its environment the window opens off-screen without
  taking focus and keeps drawing there (capture runs that leave the screen alone).
  `src/main/dev-automation.ts` lists the environment variables behind it,
  including Engine RPC calls (the agent's tool path) without an agent. The
  main process's development seams (that automation, the PixelLab fake,
  other pack and project folders) are compiled out of normal builds
  (`src/main/dev-seams.ts`, `electron.vite.config.ts`).
- `node scripts/runtime-harness.mjs --project <dir>` runs a project on the
  game runtime outside the editor, with scripted input and screenshots.
- `node scripts/test-models.mjs` writes the procedural test models;
  `node scripts/make-bake-models.mjs [--out <folder>]` the models the pixel-art bake
  is checked on.
- `node scripts/make-motion-packs.mjs <UAL1 .zip> <UAL2 .zip>` builds the
  animation packs the app ships pre-installed (Quaternius' Universal
  Animation Library 1 and 2, CC0) into `resources/motion-packs`: animation
  only (no mannequin mesh, unchanged tracks dropped), with each pack's
  license text, clip index and manifest: 5.8 MB (6,052,144 bytes) for 172
  clips (86 animations, each in place and with root motion). The output is
  checked in; re-run it only to change how packs are made.
- `node scripts/make-lantern-hollow-art.mjs` regenerates the Lantern Hollow
  pixel art and sprite sheets (deterministic);
  `node scripts/make-lantern-hollow-rig.mjs` its layered hero and Warden;
  `node scripts/make-topdown-ranger.mjs <folder>` a top-down layered
  character in 8, 4 and isometric directions.
- `RIG_BENCH=1 npx vitest run src/main/rig-dev/bench.test.ts` renders the
  layered-character contact sheets (rotation sweeps, hero comparison, starter
  motions, splits of flat sprites, timings, directions) into `.shots/rig-bench`
  and prints the motion checks.
- `node scripts/agent-smoke.mjs --live` runs a short end-to-end check of the
  agent host against your real Claude Code installation (uses a little of
  your subscription quota).
- Set `location.hash = '#gallery'` in the app to see the UI component gallery.
- **Packaging** (no installer is configured yet). Besides `out/`, a
  packaged app needs, outside the asar archive:
  - `<resources>/engine/` with `runtime/` (src/runtime), `shared/`
    (src/shared) and a `node_modules/` holding three, @dimforge/rapier3d-compat
    and zod: Play bundles game code from these real files
    (`src/main/game/engine-paths.ts`);
  - esbuild with its native binary for the platform, unpacked (it reads
    files directly; it builds the game code);
  - for the type check of game code, in that engine `node_modules`:
    `@types/three`, `@types/webxr`, zod's `.d.ts`/`.d.cts` files and
    `@typescript/typescript-<platform>-<arch>` (TypeScript's native compiler);
  - the five decoder files for compressed models, inside that engine
    `node_modules`: `three/examples/jsm/libs/draco/draco_wasm_wrapper.js`,
    `draco_decoder.wasm`, `draco_decoder.js` and
    `three/examples/jsm/libs/basis/basis_transcoder.js`,
    `basis_transcoder.wasm` (`src/main/game/decoders.ts`; meshopt needs none);
  - `<resources>/motion-packs/` with the pre-installed animation packs (copy
    `resources/motion-packs` of the repository; see make-motion-packs above).
  The Blender helper (`src/main/blender/python/*.py`) and the paint-script
  sandbox page are bundled into the main process and need nothing extra.
