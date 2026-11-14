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
  the engine reference (how to work in the editor, project layout, scenes,
  behaviors, input, which way to make art: about 20,000 characters); the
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
  Find anything (Mod+K, the search button in the title bar) lists every
  command, everything the Add menus make and every screen, with its shortcut
  and where else it lives. Panels show the common settings first and the rest
  under one "More" per section (`components/ui/More.tsx`); the interface says
  "object" for an entity and "Objects" for the hierarchy (the UI kit's README
  lists the words and rules). Mod+K is caught by the main process
  (`app:shortcut`), so it works from every state, the running game included.
  Add > Playable character (3D) makes a Capsule with Third Person Character,
  a ground if nothing is solid yet, and a following camera, in one undo step;
  in a 2D scene it is the built-in character (see 2D characters below), a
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
- **Play runs the game in the editor.** The project's code is bundled with
  the runtime (esbuild) and served to an isolated page (`age-game://`) shown
  over the viewport. The page has its own origin and no access to the editor
  or to engine IPC. Its logs and errors appear in the Console panel, mapped
  back to project files. While a game plays (started by the user or the
  agent) it keeps running at full speed when the window is covered, hidden
  or minimized; normal background throttling returns as soon as play stops.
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
- **2D scenes have layers.** A 2D scene's `layers` (back to front) each
  have a depth (parallax from where the camera starts), drift, repeat,
  opacity, tint, a mixing mode (17, on display colors) and optionally a
  generated fill (color or gradient wash, mist, clouds, vignette, light
  shafts); objects say which layer they are in (`layer`). Layers can be lit
  by 2D light (the fill light and `light` objects as pools and cones, glowing
  sprites, normal maps made from pixel art automatically; light values read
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
  writes the procedural test models.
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
  parts. Meshes take materials (`builtin:grass`, `*.material.json` files or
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
  the inspector's Effect section scales and recolors them. Particles are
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
  changes reach a running game immediately.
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

## Development notes

- `node scripts/shot.mjs --name <id> [--project <dir> [--template 3d|2d |
  --demo <id>]] [--eval "<js>"]` builds the app into an isolated folder,
  launches it (optionally creating the project from a template or a demo; new
  projects and demo copies made in the app go to
  `.shots/user-data/<id>/projects`, never Documents), runs the JavaScript and
  writes `.shots/<id>.png` and the result to `.shots/<id>.json`. Its builds
  expose the stores as `window.__foliage` (see `src/renderer/src/lib/dev-hooks.ts`;
  `npm run dev` has them too, normal production builds do not).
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
  - the five decoder files for compressed models, inside that engine
    `node_modules`: `three/examples/jsm/libs/draco/draco_wasm_wrapper.js`,
    `draco_decoder.wasm`, `draco_decoder.js` and
    `three/examples/jsm/libs/basis/basis_transcoder.js`,
    `basis_transcoder.wasm` (`src/main/game/decoders.ts`; meshopt needs none);
  - `<resources>/motion-packs/` with the pre-installed animation packs (copy
    `resources/motion-packs` of the repository; see make-motion-packs above).
  The Blender helper (`src/main/blender/python/*.py`) and the paint-script
  sandbox page are bundled into the main process and need nothing extra.
