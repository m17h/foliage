/**
 * Reference text handed to coding agents: written into new projects as
 * AGENTS.md and appended to the agent's system prompt by the agent host.
 * Keep it accurate to `scene.ts` and the runtime (`src/runtime`) — agents
 * treat it as the spec.
 */
import { ART_DIRECTION_GUIDE } from './art-direction'
import { PIXEL_GUIDE } from './pixel/guide'
import { RIG_GUIDE } from './rig/guide'
import { BAKE_GUIDE } from './bake/guide'
import { LOOK_GUIDE } from './look/guide'
import { LAYERS_GUIDE } from './layers2d/guide'
import { WATER_GUIDE } from './water/guide'
import { MAX_CYCLE_COLORS, MAX_CYCLE_TABLE, MAX_CYCLES } from './color-cycle'
import { SHADOWS_2D_GUIDE } from './layers2d/shadows-guide'
import { WIND_GUIDE } from './sway-guide'
import { EFFECTS_FIELDS_GUIDE, EFFECTS_GUIDE, EFFECTS_LIBRARY_GUIDE } from './effects/guide'
import { OBJECTS_GUIDE } from './objects/guide'
import { CHARACTERS_GUIDE } from './animator/guide'
import { SOUND_GUIDE } from './sound/guide'
import { SLIDERS_REFERENCE } from './sliders/reference'
import { CODE_CORE, LAYOUT_CORE, MAKING_GUIDE, REFERENCE_INDEX_CORE, SCENE_CORE, SYSTEMS_GUIDE, TOOL_NOTES_GUIDE, WORKING_GUIDE } from './agent-core'
import { MAKING_STEPS_GUIDE } from './making-guide'
import { BOARD_STATUSES, BOARD_SUFFIX, BOARDS_DIR } from './board'
import { CONTROLS_FILE, CONTROLS_FORMAT, CONTROLS_VERSION, DEFAULT_CONTROLS } from './controls'
import { PROJECT_DATA_DIR, PROJECT_MANIFEST_FILE } from './project'
import { BODY_KINDS, COLLIDER_SHAPES, LIGHT_KINDS, MESH_SHAPES, SCENE_FORMAT, SCENE_VERSION } from './scene'
import { DEFAULT_PIXELS_PER_UNIT, SPRITE_FORMAT, SPRITE_VERSION } from './sprite'

const list = (values: readonly string[]) => values.map((s) => `\`${s}\``).join(', ')

export const SCENE_FORMAT_GUIDE = `## Scene files

Scenes are JSON files ending in \`.scene.json\`. The editor watches them: when
you save a scene file the viewport updates immediately, and edits the user
makes in the editor are written back to the same file. Always re-read a scene
file before editing it, because the user may have changed it.

\`\`\`json
{
  "format": "${SCENE_FORMAT}",
  "version": ${SCENE_VERSION},
  "name": "Main",
  "mode": "3d",
  "gravity": [0, -9.81, 0],
  "environment": {
    "background": "#15171c",
    "ambientColor": "#ffffff",
    "ambientIntensity": 0.35
  },
  "entities": [
    {
      "id": "player",
      "name": "Player",
      "parent": null,
      "enabled": true,
      "transform": {
        "position": [0, 1, 0],
        "rotation": [0, 45, 0],
        "scale": [1, 1, 1]
      },
      "components": {
        "mesh": { "shape": "capsule", "color": "#4f8cff" },
        "health": { "max": 100 }
      }
    }
  ]
}
\`\`\`

Rules:

- Units are meters, **Y is up**, the coordinate system is right-handed
  (-Z is forward). \`rotation\` is XYZ Euler angles in **degrees**.
- \`entities\` is a flat list. Hierarchy comes from \`parent\` (an entity id, or
  \`null\` for root). Sibling order is the order in the array. Transforms are
  local to the parent.
- \`id\` must be unique in the scene and stable; other data refers to it. Any
  non-empty string works — prefer short readable ids for important entities.
- \`mode\`: \`3d\` (default) or \`2d\` (see 2D scenes). \`gravity\`: m/s².
- Every field except \`id\` has a default, so minimal entities are valid.
- Colors are hex strings (\`"#rrggbb"\`).
- 3D scenes look like a place with a \`mood\` (sky, sun, fog, color grade):
  \`set_environment({ environment: { mood: "golden-hour" } })\`; read \`look\`
  before changing \`environment.sky\`, \`fog\` or \`look\` by hand.

Built-in components:

- \`mesh\`: \`shape\` (${MESH_SHAPES.map((s) => `\`${s}\``).join(', ')}), \`color\`,
  \`metalness\` 0-1, \`roughness\` 0-1, \`castShadow\`, \`receiveShadow\`,
  \`material\` (\`"builtin:grass"\`, stone, wood, water, glass...; a
  \`*.material.json\`; or an image path). Rich looks: ready-made layered
  materials (\`"builtin:mossy-stone"\`...), layers, decals: \`materials\`.
  Primitives are 1 unit in size and centered on their origin (a \`plane\` is a
  1x1 quad lying flat on XZ; scale it to make ground).
- \`sprite\`: a flat image on the entity's local XY plane, facing +Z. \`image\`
  (a .png/.jpg/.webp/.gif or a \`*.sprite.json\` sheet), \`frame\` (index or
  name) shown when no animation plays, \`animation\` with \`autoplay\`,
  \`speed\` (1), \`color\` tint, \`opacity\`, \`flipX\`/\`flipY\`, \`order\`
  (among sprites at the same Z, higher in front), \`lit\` (true: shaded by the
  lights with the sheet's normal map; only lit sprites cast and receive
  shadows), \`billboard\` (\`none\`, \`camera\`, \`upright\`: turns only around
  Y, for 2.5D), \`dissolve\` { amount 0-1, edgeColor, edgeWidth, pattern }
  (eaten away in whole art pixels with a glowing edge; engine_reference
  "effects"), \`sway\` { amount, anchor bottom|top|whole, touch, stiffness,
  speed, rustle } (plants and hanging things move with the wind and bend
  when things pass; engine_reference "wind"). Size = frame pixels / \`pixelsPerUnit\` x entity scale.
  Sprites draw back to front by Z, then \`order\`; opaque meshes hide sprites
  behind them.
- \`model\`: a glTF 3D model (\`.glb\`, or \`.gltf\` with its files): \`file\`,
  \`animation\` (a clip name; empty = rest pose) with \`autoplay\`, \`loop\`,
  \`speed\`, \`height\` (meters to scale it to; 0 = as authored), \`anchor\`
  (\`file\`, \`bottom\`: feet on the entity origin, \`center\`), \`color\` tint,
  \`castShadow\`, \`receiveShadow\`, \`inPlace\` (true: walk cycles stay over the
  entity), \`lod\` (default on: heavy models without a skeleton draw simpler
  versions far away, switched under a pixel of difference; \`false\` keeps
  every triangle). Its front faces the entity's -Z. \`describe_model\` lists clip and
  bone names. A model also plays the clips of the animation libraries in
  its sidecar \`<model>.motion.json\` (\`{ "libraries": ["assets/motion/x.glb"] }\`),
  retargeted to its skeleton (see Shared motion). FBX, OBJ (with its .mtl)
  and Collada (.dae) files in the project become a \`.glb\` beside them
  through Foliage's 3D tools (Blender) by themselves (clips,
  skeleton, materials and textures kept; centimeter files scaled to
  meters); \`describe_model\` on the source converts it now and names the
  \`.glb\` to use.
- \`light\`: \`kind\` (${LIGHT_KINDS.map((s) => `\`${s}\``).join(', ')}), \`color\`, \`intensity\`,
  \`range\` (point/spot), \`angle\` (spot: the full cone angle in degrees),
  \`castShadow\` (3D; 2D shadows are \`shadows\`, topic \`layers\`). Directional and spot lights shine along the entity's local
  -Z axis. Intensities are physically based: roughly 1-3 for a directional
  sun, 5-50 for point and spot lights a few meters from what they light.
- \`camera\`: \`projection\` (\`perspective\` | \`orthographic\`), \`fov\`,
  \`orthoSize\` (orthographic: half the visible height, width follows the
  window), \`near\`, \`far\`, \`pixelPerfect\` and \`pixelsPerUnit\` (16; see 2D
  scenes), \`pixelArtMotion\` (pixel-perfect only, off by default: a retro
  style where sprites step in whole art pixels). Cameras look along local -Z. The game renders from the first
  enabled camera.
- \`body\` (physics; simulated only while playing): \`kind\` (${list(BODY_KINDS)};
  default dynamic = moved by physics, kinematic = moved by code and pushes
  others, static = never moves), \`mass\` kg (1), \`gravityScale\` (1),
  \`linearDamping\` (0), \`angularDamping\` (0.05), \`lockRotation\` (false).
- \`joint\`: a hinge, slider, rope, spring, ball joint or weld holding this
  body to another object (\`to\`) or the world (engine_reference("joints")).
- \`collider\`: \`shape\` (${list(COLLIDER_SHAPES)}; default auto), \`size\`,
  \`offset\` [x, y, z], \`friction\` (0.5), \`bounciness\` 0-1 (0), \`trigger\`
  (false). \`auto\` fits the entity's mesh exactly; a model gets a capsule
  (skinned) or box around it, a sprite a box around what it draws in its
  idle pose (not the empty frame around it; 0.5 m deep), a 2D kit sprite
  the kit's own collision (a side-view hero: a 0.5 x 1.5 m capsule); otherwise a
  box of \`size\`. \`size\` is always [x, y, z]: box = full
  width, height, depth; sphere = diameter first; capsule and cylinder =
  diameter, total height first. \`mesh\` = the exact
  triangles, static and kinematic bodies only. Colliders scale with the
  entity. A collider without a \`body\` is static. Triggers detect overlaps;
  nothing collides with them.
- \`behaviors\`: game code attached to the entity, behavior name -> parameter
  overrides: \`"behaviors": { "Spinner": { "speed": 180 } }\`. Store only
  values that differ from the behavior's defaults (\`{}\` = all defaults).
  Order is execution order.
- \`path\`: a route the user drags in the view: \`points\` (local [x, y, z]),
  \`closed\` (false), \`curve\` (\`straight\`/\`smooth\`). Followers and
  \`entity.path\`: \`paths\`.
- \`sequence\`: a timeline the user retimes: \`tracks\` of keys for objects'
  position, rotation, light, color, the camera, sounds, actions
  (engine_reference("sequences")); the Sequence behavior plays it.

Any other key under \`components\` is custom game data, preserved exactly as
written (e.g. \`"health": { "max": 100 }\`). \`"tags": ["enemy", ...]\` holds
tags that game code can search for.

### Sprite sheets

\`<name>.sprite.json\` next to its image cuts it into frames and animations
(image paths are relative to the sheet's folder):

\`\`\`json
{ "format": "${SPRITE_FORMAT}", "version": ${SPRITE_VERSION}, "image": "hero.png", "normalMap": "hero_n.png",
  "pixelsPerUnit": 16, "filter": "pixel", "pivot": [0.5, 0],
  "frames": { "type": "grid", "frameWidth": 24, "frameHeight": 24 },
  "animations": { "run": { "frames": [4, 5, 6, 7], "fps": 12 }, "hit": { "frames": [8, 9], "fps": 10, "loop": false } } }
\`\`\`

- \`filter\`: \`pixel\` (crisp pixel art) or \`smooth\` (default, painted art).
  \`pixelsPerUnit\` (${DEFAULT_PIXELS_PER_UNIT}): pixel art uses its tile size. \`pivot\`: the frame point on
  the entity position, [0, 0] bottom-left, [0.5, 0.5] center (default),
  [0.5, 0] feet.
- Grid frames are numbered left to right, top to bottom from 0 (\`margin\`,
  \`spacing\`, \`count\` optional). Or hand-placed:
  \`{ "type": "list", "frames": [{ "name": "idle", "x": 0, "y": 0, "width": 24, "height": 24, "pivot": [0.5, 0] }] }\`
  (pixels, top-left origin; animations may use the names). Without \`frames\`
  the whole image is frame 0.
- Animations: \`frames\` (indices or names), \`fps\` (10), \`loop\` (true).
- \`normalMap\`: same layout, OpenGL style (green = up), used by lit sprites.
- A sprite pointing at a plain image gets one frame, ${DEFAULT_PIXELS_PER_UNIT} px per unit, smooth,
  centered.
- Color cycling (water, lava, runes, belts without extra frames): \`"cycles"\`
  on a sheet (Pixel Studio writes it from ramps marked to cycle) or on a
  sprite component (any image, imported PNGs too). At most ${MAX_CYCLES} cycles and ${MAX_CYCLE_TABLE}
  colors in all act on one sprite or tile map (the sheet's or tileset's and
  its own together; one cycle up to ${MAX_CYCLE_COLORS} colors); past that the rest are left
  out with a warning in the game's console:
  \`{ "name": "water", "colors": ["#1d3f73", "#2f6fb0", "#5aa7e0"], "speed": 8, "mode": "loop", "unevenness": 0, "smooth": false, "tolerance": 2, "on": true }\`.
  Pixels of a listed color show the colors after it in turn (\`speed\` steps
  per second of game time), so a pattern drawn in the colors in order flows
  from the first color's pixels toward the last's; \`back-and-forth\` pulses
  (runes, breathing lava), \`unevenness\` 0-1 makes fire irregular, \`smooth\`
  blends (painted art), \`tolerance\` (0-64, default 2 = exact pixel-art
  colors) widens the match for imported or compressed art. Tile maps take
  the same \`cycles\` in the map file. Check with \`play_game\` captures a
  moment apart, or \`pixel_view\` mode \`cycles\` for pixel documents.

### 2D scenes

\`"mode": "2d"\`: content lives on the XY plane (X right, Y up), seen along -Z
by an orthographic camera (rotation [0, 0, 0], e.g. at z = 50). **Physics runs
on the z = 0 plane: Z (and collider depth) never affects collisions, it is
only draw order (larger Z in front).** A player at z = 0.5 lands on a platform
at z = -2. Bodies move only along X/Y and turn only around Z; raycasts and
overlaps are projected onto the plane. Scene \`"gravity"\` (m/s², default
[0, -9.81, 0]; [0, 0, 0] for top-down games) sets \`physics.gravity\`.

Pixel art: give the camera \`"pixelPerfect": true\` and the sheets'
\`pixelsPerUnit\`. Every art pixel then covers a whole number of screen pixels
(the largest zoom that still shows \`2 * orthoSize\` units vertically, so in
between window sizes a little more is visible) and \`pixel\` sprites snap to
screen pixels: no blur or shimmer. Keep entity scales whole numbers.
FollowCamera2D steps with the player it follows, so the player holds still
on screen. \`"pixelArtMotion": true\` on the camera (only when the user wants
that retro look) makes pixel sprites move in whole art pixels instead.`

export const PROJECT_LAYOUT_GUIDE = `## Project layout

- \`${PROJECT_MANIFEST_FILE}\` — project manifest (name, main scene).
- \`scenes/\` — scene files (\`*.scene.json\`).
- \`${CONTROLS_FILE}\` — the game's input actions and what triggers them (see Input).
- \`behaviors/\` — game mechanics, one TypeScript behavior per file.
- \`game.ts\` — optional entry for game-wide systems.
- \`assets/\` — models, textures, audio, \`*.material.json\`, \`*.effect.json\`;
  reusable objects in \`assets/objects/\` (\`*.object.json\`).
- \`terrains/\` — terrains; \`sliders.json\` — the Tuning panel's controls;
  \`filters/\` — screen filters (\`*.filter.json\`); \`data/\` — game data: tables (\`*.data.json\`)
  and inventories (\`*.inventory.json\`), topic \`data\`;
  \`boards/\` — plan boards (\`*.board.json\`).
- Game code is TypeScript on the engine's runtime (see Game code). Helper
  modules can live anywhere and are imported with relative paths.
- A new project starts empty: the main scene holds only a camera
  (\`main-camera\`) and a light, \`behaviors/\` and \`assets/\` are empty. Build
  what the user asks, with art made for this game.`

export const GAME_CODE_GUIDE = `## Game code

Games are TypeScript on the engine's runtime (three.js rendering, Rapier
physics). Pressing Play bundles the project; build errors show in the
editor console. Imports: \`'engine'\`, \`'three'\` (and \`three/addons/...\`),
\`'@dimforge/rapier3d-compat'\`, and relative project files. No Node APIs or network.
Packages: \`install_packages({ packages: ["simplex-noise"] })\` adds npm packages
(the user is asked), then import them by name; they are bundled into Play and
exports. Never run npm yourself: the computer may not have it. Look in the engine
first (tweens, pathfinding, physics, particles, UI and saving are built in),
pick small, maintained packages with a free license, and tell the user what you added.

Type checking: \`tsconfig.json\` points at the engine's types in
\`.foliage/types/\`, so \`check_game_code\`, the check after each write and
editors report a misspelled method or parameter (\`params.jumpHieght\`) or a
wrong argument with file and line. Type errors don't stop Play, but they are
almost always real bugs: fix them. Strict null checks are off by default.

- \`behaviors/<Name>.ts\`: \`export default defineBehavior({ ... })\`, one per file.
- \`game.ts\` (optional): \`export default defineGame((game) => { ... })\` runs
  once before the first scene (game-wide systems); may be async and may
  return a cleanup function. Its subscriptions survive scene changes.

**Runtime units: angles are RADIANS and vectors are \`THREE.Vector3\` /
\`THREE.Quaternion\`** (scene files use degrees and arrays). Meters, seconds,
kilograms. Y is up, -Z is forward. Convert with \`THREE.MathUtils.degToRad\`.

### Behaviors

\`\`\`ts
import * as THREE from 'three'
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Spinner',                       // the key used in scene files
  description: 'Spins the object around its vertical axis.',
  params: {
    speed: { type: 'number', default: 90, min: 0, max: 720, unit: '°/s', label: 'Speed', description: 'How fast it spins.' },
  },
  setup({ entity, params, game }) {
    let spun = 0                         // private state lives in the closure
    return {
      update(dt) {
        const step = THREE.MathUtils.degToRad(params.speed) * dt
        entity.rotation.y += step
        spun += step
      },
      turns: () => spun / (2 * Math.PI),  // extra members are a public API
    }
  },
})
\`\`\`

Attach it in a scene file: \`"behaviors": { "Spinner": {} }\`. \`setup\` runs
once when the entity is created; keep state in local variables and create
reusable vectors there (no allocations per frame). Return any of these hooks
(dt in seconds):

- \`start()\` after every behavior in the scene ran setup: look up others here.
- \`fixedUpdate(dt)\` 60 times per second before physics: movement, forces,
  \`character.move\`, velocities.
- \`update(dt)\` every frame: gameplay, input, animation, UI.
- \`lateUpdate(dt)\` every frame after physics: cameras.
- \`onCollisionEnter(other)\`, \`onCollisionExit(other)\`,
  \`onTriggerEnter(other)\`, \`onTriggerExit(other)\`: both entities get them.
- \`destroy()\` when the entity or its scene goes away.
- \`edited(change)\` when the user changes the object by hand in the paused game
  (\`change.transform\`: moved, with its pose before; \`change.params\`,
  \`change.components\`). A behavior that keeps where its object starts (setup
  reads \`entity.position\`: a center, home or base) must implement it and take
  the new place there; without it, a hand move restarts the behavior (its state
  resets).

Other returned members are a public API: \`other.get(Health)?.damage(10)\`
(\`import Health from './Health'\` gives types) or \`other.get('Health')\`;
null when absent. Hooks do not run while the entity is disabled. If a hook
throws, the error is reported with the behavior and entity and that behavior
stops on that entity; the rest of the game keeps running. \`game.events.on\`,
\`game.after\`, \`game.every\` and \`game.addUI\` made by a behavior are undone
automatically when its entity is destroyed; undo anything else in \`destroy\`.

### Parameters

The user tunes behaviors through their parameters in the editor, never the
code, so expose every value a designer would tweak (speeds, heights, times,
counts, colors) with a plain-language \`label\`, a one-sentence
\`description\`, a \`unit\` and realistic \`min\`/\`max\` so sliders are useful.
Optional \`group\` puts related ones under a heading (\`group: 'More'\` folds
rarely tuned ones away). A behavior that needs built-in parts declares them,
e.g. \`needs: { body: { kind: 'kinematic' }, collider: {} }\`: adding it in the
editor adds the missing ones. Types and runtime values:

- \`number\` (\`default\`, \`min\`, \`max\`, \`step\`, \`unit\`) -> number
- \`boolean\` -> boolean; \`string\` (\`multiline\`) -> string
- \`select\` (\`options: ['easy', 'hard']\` or \`[{ value, label }]\`) -> the value
- \`color\` (\`'#rrggbb'\`) -> string, e.g. \`material.color.set(params.tint)\`
- \`vec3\` (\`default: [0, 1, 0]\`) -> \`THREE.Vector3\`
- \`entity\` (no default) -> \`Entity | null\`; stored in scenes as an entity id
  (add \`auto: { behaviors: ['ThirdPersonCharacter'], tag: 'player' }\` when your
  code finds one itself if empty: the editor shows "Automatic" and its name)
- \`action\` (\`default: 'jump'\`, optional \`kind: 'button' | 'direction' |
  'amount'\`) -> an input action id the user picks, typed for its kind:
  \`input.pressed(params.fireAction)\`. Only when the user should choose it.
- \`effect\` (\`default: 'dust-puff'\`, a built-in id, \`builtin:<id>\` or an
  \`effects/*.effect.json\` path; \`''\` for none) -> string:
  \`if (params.hitEffect) game.effects.spawn(params.hitEffect, position)\`. The
  card shows the effect picker (moving pictures, the project's own effects,
  "Make my own from this"). Use it for every effect a designer might swap,
  never a plain \`string\`. Likewise \`sound\` (\`game.sound.play(params.x)\`)
  and \`object\` (a reusable object path: \`game.spawn(params.x)\`).
- \`list\`: several values the user adds, removes, reorders and edits on the
  card (wave lists, loot tables, shop items, dialogue lines, sounds to pick
  from). \`item: { type: 'sound' }\` -> \`readonly string[]\`; \`fields\` makes a
  table whose rows are records:
  \`waves: { type: 'list', label: 'Waves', itemLabel: 'Wave', max: 20,
  fields: { enemy: { type: 'object' }, count: { type: 'number', default: 3,
  min: 1, max: 50 }, gap: { type: 'number', default: 2, min: 0, max: 30, unit:
  's' } }, default: [{ enemy: 'assets/objects/slime.object.json', count: 5 }] }\`
  -> \`readonly { enemy: string; count: number; gap: number }[]\`. Items and
  fields are the simple types above (not lists); their \`default\` is what a new
  item gets and fills fields a row leaves out. \`min\`/\`max\` limit the count.
  Items are live too (the same array changes in place; vec3 items are
  Vector3s, entity items Entities). Prefer a list over numbered params
  (\`enemy1\`, \`enemy2\`...) whenever the count may change. In scenes a list is
  a JSON array; \`update_entity\` replaces a list whole (send every item), and
  a row with an unknown field is rejected with the allowed fields. A saved
  value that is not a list reads as the default and is kept until edited.

\`params\` is live: values change in place while the user drags a slider during
play, so read \`params.x\` where you use it. Never assign to \`params\`.

### Entity

\`id\`, \`name\`, \`enabled\` (settable; disabled = hidden, no physics, no hooks),
\`active\`, \`destroyed\`, \`parent\`, \`children\`, \`setParent(entity | null)\`.
\`object3D\` (THREE.Group; add custom three.js objects here), \`mesh\` (own
MeshStandardMaterial, safe to change), \`light\`, \`camera\`, \`sprite\` (see
Sprites), \`model\` (see 3D models). Noise in a shader of your own: \`latticeHash(cell)\`
(in \`<common>\`) is a whole cell's random number; \`fract(sin(dot(...)))\` leaves hard squares
on some graphics cards.
\`position\`, \`rotation\` (Euler, radians), \`quaternion\`, \`scale\`: local to the
parent. \`getWorldPosition(v?)\`, \`getWorldQuaternion(q?)\`, \`getForward(v?)\`
(world -Z), \`getRight(v?)\` (+X), \`getUp(v?)\` (+Y), \`lookAt(point | entity)\`
(points -Z at it; do not use three's \`object3D.lookAt\`, which points +Z).
\`body\`, \`collider\` (see Physics). \`data(key)\` / \`setData(key, value)\` for custom
components, \`tags\`, \`hasTag\`, \`addTag\`, \`removeTag\`. \`behaviors\` (names),
\`get(behavior)\`, \`destroy()\` (with children), \`clone(options?)\`.

### Game

- \`time\`: \`delta\`, \`fixedDelta\`, \`elapsed\`, \`frame\`, \`scale\` (settable; 0
  freezes physics, update still runs), \`unscaledDelta\`.
- \`input\`: see Input.
- Entities: \`entities\`, \`getEntity(id)\`, \`findByName(name)\`, \`findByTag(tag)\`,
  \`findByBehavior(Behavior | name)\`, \`spawn(spec | entity | 'assets/objects/x',
  { parent, position, rotation }?)\` (spec = scene-file entity format with
  optional \`children\`; returns the entity after its behaviors ran setup and
  start). Also \`sliders\`, \`look\` (screen filters: topic \`filters\`), \`effects\`, \`terrain\`, \`layers\`, \`sky\` (topics).
- \`events.on(name, fn)\` / \`once\` / \`emit(name, payload)\`: messages between
  behaviors. \`after(seconds, fn)\`, \`every(seconds, fn)\` on game time; both
  return a cancel function.
- \`tween(target, to, { seconds, ease, repeat, yoyo, from })\`, \`chain(steps)\`,
  \`parallel(steps)\`: eased changes of numbers, vectors, rotations and colors
  on game time (pops, bobs, fades, doors; topic \`tweens\`).
- \`ui\`: HTML layer over the game; \`addUI(html | element)\` adds to it. It
  ignores the mouse; set \`pointer-events: auto\` on buttons.
- \`camera\`, \`setCamera(entity | THREE camera)\`, \`scene\` (THREE.Scene),
  \`renderer\`, \`onDraw((frame) => { frame.view(camera?, rect?) ... })\` to draw the
  frame yourself (split screen, minimaps, portals, own render passes or a whole renderer of your own), \`loadScene(path, { transition: 'iris' | true | { kind, color, out, in, ... } }?)\`
  (the scene's own transition with another kind, or options; \`{ fade: true }\` still works; the new scene
  shows once built; topic \`gameplay\` "Scene transitions"; a gray picture's path or your own drawing works as a kind too), \`await addScene(path, { position }?)\` (another scene's objects beside the running ones, under one returned object to \`destroy()\`: rooms and chunks that stream in), \`preload(names)\` (effects, objects, pictures, sounds your code will make by name, ready before first use: no stall), \`transition.out(kind?)\` / \`in()\` to cover
  the view yourself, \`url('assets/x.glb')\` for loaders,
  \`physics\`, \`projectName\`, \`scenePath\`, \`sceneMode\` ('3d' | '2d'),
  \`pointerToWorld(v?, planeZ = 0)\` (the world point under the pointer on the
  plane z = planeZ: aiming and clicking in 2D).
- Pause: \`pause()\`, \`resume()\`, \`paused\`. Paused, game time stands still (no
  physics, timers or \`update\`), the world goes quiet, the mouse is let go; only
  the hook \`pausedUpdate(dt)\` runs (real seconds), for a menu of your own; keys
  pressed meanwhile are forgotten on resume. GameRules' pause menu does all
  this by itself on the pause action (its \`pauseMenu\` "auto" steps aside when
  your code reads "pause", Escape or GamepadStart).
- Saves: \`save.set(key, value)\` / \`get(key, fallback)\` / \`remove(key)\` keep plain
  data with the save; \`save.write()\` saves now (scene, checkpoint, lives,
  inventory, pickups taken, chests and doors opened, and the values);
  \`save.continue()\` loads it back; \`save.clear()\`; \`save.exists\`,
  \`hasProgress\`. GameRules saves by itself (\`save\`; Continue on its title card).
  Exported games keep it for the player (browser storage of the game's window,
  or the web page); the editor's Play keeps its own per project.
- Settings: the player's own, kept between plays apart from the save (a new
  game keeps them). GameRules has a Settings screen (pause menu and title card:
  volumes, full screen, rebinding; its \`settings\` turns it off), so the quick
  route is to use it. For a menu of your own: \`settings.volume(group)\` /
  \`setVolume(group, v)\` (master, music, effects, ambience, voices, interface);
  \`fullscreenAvailable\`, \`fullscreen\`, \`setFullscreen(on)\` (exports only; a
  web page needs a key press or click first); \`controls()\` lists rows
  { action, way?, label, keyboard, gamepad }; \`rebind(action, code, way?)\`
  swaps with whoever had the key and returns { ok, message } to show;
  \`resetControls()\`, \`reset()\`; \`get\`/\`set\` keep your own values (subtitles,
  screen shake). Hints (\`input.hint\`, how to play) follow the new keys.
- \`console.log\` / \`warn\` / \`error\` show in the editor console.

### Input

Game code reads named **actions**, never keys. \`${CONTROLS_FILE}\` says which
keys, mouse buttons, controller buttons and sticks trigger each action; the
user rebinds them on the Controls screen, and keyboard, mouse and any
controller work with no extra code. **Do not hard-code keys.** Every project
starts with ${list(DEFAULT_CONTROLS.actions.map((a) => a.id))} (also the
defaults when the file is missing). \`game.input\`:

- Buttons: \`down('jump')\` held; \`pressed('jump')\` / \`released('jump')\` this
  frame (in fixedUpdate: since the last step, never missed or doubled).
- \`direction('move')\` -> Vector2, x right, y forward/up, length <= 1.
  Directions bound to the mouse (\`look\`) are screen pixels since the last
  frame like mouse movement (x right, y DOWN; the right stick too). The mouse
  counts only while locked: \`lockPointer()\` right after a click
  (\`pressed('Mouse0')\`). Shorthands: \`input.move\`, \`input.look\`.
- \`amount('throttle')\` -> -1..1.
- Prompts: \`hint('jump')\` -> "Space", "A" or "Cross": what the device in use
  (\`device\`: 'keyboard' | 'gamepad') calls it. Set prompt text in \`update\`
  so it switches when the player picks up a controller.
- Rumble: \`vibrate(strength 0..1, seconds)\`; harmless without a controller.

To add an action, add it to the \`actions\` of \`${CONTROLS_FILE}\` (re-read the
file, keep what is there) or ask the user to add it on the Controls screen:

\`\`\`json
{ "format": "${CONTROLS_FORMAT}", "version": ${CONTROLS_VERSION}, "settings": { ... }, "actions": [ ...,
  { "kind": "button", "id": "dash", "label": "Dash", "description": "Quick burst forward.", "bindings": ["KeyQ", "GamepadB"] },
  { "kind": "direction", "id": "aim", "label": "Aim", "bindings": [{ "type": "mouse" }, { "type": "stick", "stick": "right" }] },
  { "kind": "amount", "id": "throttle", "label": "Throttle", "bindings": [{ "type": "keys", "positive": "KeyW", "negative": "KeyS" }, { "type": "stick", "stick": "left", "axis": "y" }] }
] }
\`\`\`

Ids are camelCase. Direction bindings: \`keys\` (\`up\`, \`down\`, \`left\`,
\`right\`), \`stick\`, \`dpad\`, \`mouse\`; amount: \`keys\` (\`positive\`, optional
\`negative\`), \`stick\` + \`axis\`, \`wheel\`. Give each action a keyboard and a
controller binding. \`settings\` (dead zone, mouse sensitivity, invert look,
vibration) are the player's: leave them. Codes: \`KeyboardEvent.code\`
("KeyQ", "Space", "ShiftLeft"), "Mouse0"-"Mouse2" (left, middle, right), and
"Gamepad" + A (bottom face button), B, X, Y, LB, RB, LT, RT, Back, Start, LS,
RS (stick clicks), Up, Down, Left, Right (D-pad). The button functions also
take a raw code (\`down('KeyW')\`) for the rare case that needs one physical
key. Raw mouse: \`wheel\`, \`pointer\`, \`pointerNdc\`, \`pointerLocked\`,
\`unlockPointer()\`. \`gamepad\` is the controller in use.

### Physics

Dynamic bodies are moved by physics: push them with \`body.velocity\` (a
Vector3 you can change in place), \`applyImpulse\`, \`applyForce\` (per fixed
step), \`applyTorqueImpulse\`; setting a dynamic entity's transform teleports
it. Kinematic and static bodies follow their entity's transform. Entities
with a body are drawn smoothly between physics steps: in \`update\` and
\`lateUpdate\` their transform is that smoothed pose (follow it with cameras),
in \`fixedUpdate\` it is the exact simulation. Move bodies in \`fixedUpdate\`;
a transform written anywhere else, or \`body.teleport()\`, jumps. Body also
has \`kind\`, \`mass\`, \`gravityScale\`, \`linearDamping\`, \`angularDamping\`,
\`lockRotation\`, \`teleport(position, rotation?)\`, \`stop()\`, \`sleeping\`,
\`wakeUp()\`, \`raw\` (Rapier). Collider: \`shape\`, \`trigger\`, \`friction\`,
\`bounciness\`, \`raw\`. \`game.physics\`: \`gravity\` (Vector3, default 0, -9.81, 0),
\`raycast(origin, direction, maxDistance?, { exclude, includeTriggers }?)\` ->
\`{ entity, point, normal, distance } | null\`, \`sphereCast(origin, direction,
radius, maxDistance?)\` (the same for a swept ball: a thick ray), \`overlapSphere(center, radius)\`,
\`overlapBox(center, size, rotation?)\`, \`overlapPoint(point)\` -> entities
(all take \`{ exclude, includeTriggers }\`; queries see colliders from the
first physics step on), \`connect(entity, { kind, to, ... })\` (a joint, like
the \`joint\` component; \`entity.joint\` to steer it: engine_reference("joints")),
\`world\` and \`RAPIER\` for anything else.
Contacts with static colliders are reported for dynamic and kinematic bodies
only. In 2D scenes all of this happens on the z = 0 plane (see 2D scenes).

Characters: give the entity \`"body": { "kind": "kinematic" }\` and a solid
collider (capsule), then \`game.physics.addCharacter(entity, { stepHeight,
maxSlope (radians), snapToGround, pushBodies }?)\`. It handles walls, slopes,
steps and pushing; you supply velocity and gravity. A complete player that
runs and jumps, \`behaviors/PlayerController.ts\`:

\`\`\`ts
import * as THREE from 'three'
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'PlayerController',
  description: 'Runs with the move action and jumps with the jump action.',
  params: {
    speed: { type: 'number', default: 5, min: 0, max: 15, unit: 'm/s', label: 'Run speed', description: 'How fast the player runs.' },
    jumpHeight: { type: 'number', default: 1.2, min: 0, max: 5, unit: 'm', label: 'Jump height', description: 'How high a jump goes.' },
    gravity: { type: 'number', default: 20, min: 1, max: 60, unit: 'm/s²', label: 'Gravity', description: 'Higher feels snappier, lower floatier.' },
  },
  setup({ entity, params, game }) {
    const character = game.physics.addCharacter(entity)   // 2D side view: addCharacter(entity, { snapToGround: 0.2 })
    const velocity = new THREE.Vector3()
    return {
      fixedUpdate(dt) {
        velocity.x = game.input.move.x * params.speed
        velocity.z = -game.input.move.y * params.speed      // forward is -Z; in 2D leave z at 0
        // On the ground keep y at 0 (snapToGround holds it on slopes); pushing into the ground stutters.
        if (character.grounded) velocity.y = game.input.pressed('jump') ? Math.sqrt(2 * params.gravity * params.jumpHeight) : 0
        else velocity.y -= params.gravity * dt
        character.move(velocity, dt)   // once per fixedUpdate; also: character.velocity
      },
    }
  },
})
\`\`\`

In the scene: the player, and something to stand on (any entity with a
collider). A capsule mesh is 1 m tall before scaling:

\`\`\`json
{ "id": "player", "name": "Player", "transform": { "position": [0, 0.8, 0], "scale": [0.8, 1.6, 0.8] },
  "components": { "mesh": { "shape": "capsule", "color": "#ff7a59" }, "body": { "kind": "kinematic" }, "collider": {},
    "tags": ["player"], "behaviors": { "PlayerController": {} } } },
{ "id": "ground", "name": "Ground", "transform": { "scale": [30, 1, 30] },
  "components": { "mesh": { "shape": "plane", "color": "#3a3f4a" }, "collider": {} } }
\`\`\`

### Sprites and 2D

\`entity.sprite\` (null without a \`sprite\` component) has the component's
fields as live properties (\`image\` loads another image or sheet, \`frame\`
stops the animation) plus \`play(name, { restart, loop, onFinish }?)\`
(repeating the playing animation does nothing, so call it every frame; false
if the sheet has no such animation), \`stop()\`, \`animation\`, \`playing\`,
\`finished\` (a one-shot animation ended), \`time\` (seconds into it,
settable), \`animations\`, \`frameCount\`, \`ready\`, \`error\`, \`width\`/\`height\`
(world units), \`object\` (the mesh; its material is shared, do not change it).
Animations run on game time (pause, \`time.scale\`); \`clone()\` keeps changes.
Art drawn in several directions (baked sheets, layered characters):
\`face(x, y)\` turns toward a vector (x right, y up; no flicker between two
facings) and returns the facing, \`direction\` sets one by name, \`directions\`
lists them; \`play('walk')\` then shows "walk@<facing>". **\`speedOf(name?)\`**:
the ground speed in world units per second (with \`speed\` and the entity's
scale) at which that walk or run's feet don't slide, 0 when the art has none;
move at it while the animation plays. \`cycles\` controls the sprite's color
cycles (sheet's and own, on game time): \`pause()\`, \`resume()\`, \`playing\`,
\`speed\` (multiplier), \`time\` (settable, to put sprites out of step),
\`names\`, \`enable(name, on?)\`.

2D conventions: \`input.move.y\` is up; angles are \`rotation.z\` (radians,
counter-clockwise); face left/right with \`flipX\`; "forward" of a ship drawn
pointing up is \`getUp()\`. A player character is the engine's
PlatformerCharacter or TopDownCharacter (\`engine_reference("characters")\`;
\`set_up_character\`, or \`editor_command("add:playable-character")\` for one
with ground and a following camera); without art yet its sprite image is
\`builtin:sprout\`, a built-in animated character. Your own controller is the
PlayerController above with \`addCharacter(entity, { snapToGround: 0.2 })\` and
\`velocity.z\` left at 0; with a sheet whose pivot is at the feet, offset the
capsule up by half its height. Ground is a wide box (or tiles) with a collider:

\`\`\`json
{ "id": "player", "name": "Player", "transform": { "position": [0, 0, 0] },
  "components": { "sprite": { "image": "assets/hero.sprite.json", "animation": "idle" }, "body": { "kind": "kinematic" },
    "collider": { "shape": "capsule", "size": [0.7, 1.3, 0.7], "offset": [0, 0.65, 0] }, "tags": ["player"], "behaviors": { "PlayerController": {} } } },
{ "id": "ground", "name": "Ground", "transform": { "position": [0, -1, 0], "scale": [20, 2, 1] },
  "components": { "mesh": { "shape": "box", "color": "#3a3f4a" }, "collider": {} } }
\`\`\`

Animate from a sheet with idle/run/jump/fall animations (add \`update\` to the
PlayerController):

\`\`\`ts
update() {
  const sprite = entity.sprite!
  if (game.input.move.x !== 0) sprite.flipX = game.input.move.x < 0
  if (!character.grounded) sprite.play(velocity.y > 0 ? 'jump' : 'fall')
  else sprite.play(Math.abs(character.velocity.x) > 0.1 ? 'run' : 'idle')
},
\`\`\`

Top-down: scene \`"gravity": [0, 0, 0]\`, and set both axes:
\`velocity.set(move.x, move.y, 0).multiplyScalar(params.speed)\`. A walker for
art with "walk" and "idle" in several directions, moving at the art's own
stride:

\`\`\`ts
import * as THREE from 'three'
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Walker',
  description: 'Walks where the move input points, facing that way.',
  params: {
    speed: { type: 'number', default: 1.5, min: 0, max: 10, unit: 'm/s', label: 'Speed', description: 'Used when the art has no stride of its own.' },
  },
  setup({ entity, params, game }) {
    const step = new THREE.Vector3()
    return {
      update(dt) {
        const sprite = entity.sprite!
        const move = game.input.move
        if (move.lengthSq() < 0.01) return void sprite.play('idle')
        sprite.face(move.x, move.y)
        sprite.play('walk')
        step.set(move.x, move.y, 0).normalize().multiplyScalar((sprite.speedOf('walk') || params.speed) * dt)
        entity.position.add(step)
      },
    }
  },
})
\`\`\`

### 3D models

\`entity.model\` (null without a \`model\` component): \`play(name, { fade, loop,
speed, restart, onFinish }?)\` blends from the current clip (repeating the
playing clip does nothing; it loops unless \`loop: false\`, which holds the
last frame), \`stop()\`, \`rest()\`, \`animation\`, \`animations\`, \`clips\`
(name, duration), \`time\`, \`duration\`, \`playing\`, \`finished\`, \`speed\`,
\`color\`, \`file\`, \`ready\`, \`error\`, \`size\`, \`bones\`, \`bone(name)\`
(THREE.Object3D), \`boneWorldPosition(name, v?)\`, \`attach(entity, bone)\` /
\`detach(entity)\` (the entity follows the bone: a sword in a hand),
\`object\`. Clips run on game time. A model character is the PlayerController
above with \`"model": { "file": "assets/hero.glb", "anchor": "bottom" }\`
instead of the mesh and scale (\`"collider": {}\` fits a capsule), plus:

\`\`\`ts
update() {
  const model = entity.model!
  if (!character.grounded) model.play('Jump', { loop: false })
  else model.play(character.velocity.lengthSq() > 0.5 ? 'Run' : 'Idle', { fade: 0.15 })
  if (velocity.x !== 0 || velocity.z !== 0) entity.rotation.y = Math.atan2(-velocity.x, -velocity.z)   // face where it runs
},
\`\`\`

### Shared motion

Animations made once play on any humanoid. Find clips by description with
\`search_motion\` ("heavy two-handed swing", "walk left", "idle loop"; it
searches the model's libraries and the motion packs installed on this
computer and returns facts: loops, speed, stride, hands busy), then
\`use_motion\` with the result's \`clip\` (it copies pack clips into
\`assets/motion/\` and lists them in the model's sidecar); play it by name.
Build characters on the engine's skeleton so clips need no mapping:
\`root\` › \`pelvis\` › \`spine_01\`-\`spine_03\` › \`neck_01\` › \`Head\`; from
\`spine_03\`: \`clavicle_l\` › \`upperarm_l\` › \`lowerarm_l\` › \`hand_l\`; from
\`pelvis\`: \`thigh_l\` › \`calf_l\` › \`foot_l\` › \`ball_l\` (and \`_r\`); T-pose,
facing +Z, meters (Blender's \`foliage.humanoid()\` makes exactly this). Other
skeletons (Mixamo, Rigify, VRM...) are mapped automatically;
\`describe_model\` reports what is not ("left arm not mapped").

### Terrain

Outdoor ground is a terrain (a \`terrain\` component pointing at
\`terrains/<name>.terrain.json\`): sculpted, painted with ground layers,
planted with trees, rocks and grass, with water, in the editor by brushes
or by \`terrain_create\`, \`terrain_edit\` and \`terrain_view\` (fields and how to
work: \`engine_reference("terrain")\`). Characters and bodies stand on it.
Game code reads it: \`game.terrain?.heightAt(x, z)\` (put things on the
ground), \`normalAt\`, \`slopeAt\`, \`layerAt(x, z)\` ("grass", "mud": footstep
sounds, slower on mud), \`raycast(origin, direction)\`, \`objectsNear(x, z,
radius, type?)\`, \`waterLevel\`, \`isUnderwater(point)\`. Never edit the tile
files in a terrain's folder by hand.

### Pickups and a counter

\`\`\`ts
import { defineBehavior } from 'engine'   // at the top of both files

// behaviors/Coin.ts. The coin entity needs "collider": { "trigger": true }; the player is tagged "player".
export default defineBehavior({
  name: 'Coin',
  description: 'Collected when the player touches it.',
  params: { value: { type: 'number', default: 1, min: 1, max: 100, label: 'Value', description: 'Added to the count when collected.' } },
  setup({ entity, params, game }) {
    return {
      onTriggerEnter(other) {
        if (!other.hasTag('player')) return
        game.events.emit('coin-collected', { value: params.value })
        entity.destroy()
      },
    }
  },
})

// behaviors/CoinCounter.ts. On one entity, e.g. an empty "Game" entity: { "id": "game", "components": { "behaviors": { "CoinCounter": {} } } }
export default defineBehavior({
  name: 'CoinCounter',
  description: 'Shows how many coins the player has collected.',
  setup({ game }) {
    let coins = 0
    const label = game.addUI('<div style="position:absolute; top:16px; left:16px; font-size:20px; color:#fff">Coins: 0</div>')
    game.events.on('coin-collected', (e: { value: number }) => { coins += e.value; label.textContent = 'Coins: ' + coins })
  },
})
\`\`\`

A coin in the scene: \`{ "id": "coin-1", "name": "Coin", "transform": { "position": [2, 0.5, 0] },
"components": { "mesh": { "shape": "cylinder", "color": "#ffc23d" }, "collider": { "trigger": true },
"behaviors": { "Coin": {} } } }\`.

### More examples

\`\`\`ts
// Spawn a projectile in front of the entity.
const bullet = game.spawn({
  name: 'Bullet',
  components: { mesh: { shape: 'sphere', color: '#ffdd55' }, body: { gravityScale: 0 }, collider: {}, behaviors: { Bullet: {} } },
}, { position: entity.getWorldPosition(new THREE.Vector3()).addScaledVector(entity.getForward(), 1) })
bullet.scale.setScalar(0.2)
bullet.body!.velocity.copy(entity.getForward()).multiplyScalar(params.bulletSpeed)

// Raycast down to find the ground under the entity.
const hit = game.physics.raycast(entity.getWorldPosition(origin), DOWN, 50, { exclude: entity })
if (hit) shadowMarker.position.copy(hit.point)
\`\`\`

A disabled entity in the scene makes a good template: \`findByName('Enemy
Template').clone({ position })\` then set \`enabled = true\` on the copy.

### Common mistakes

- Degrees at runtime (\`rotation.y = 90\`), a new \`THREE.Vector3()\` every
  frame, hard-coded keys (\`down('Space')\`, \`key\` parameters) instead of
  actions, \`lockPointer()\` without a click first.
- Moving a dynamic body by setting its position every frame (it teleports
  and ignores collisions): change \`velocity\` or apply forces. Move characters
  with \`character.move\`, not \`position\`.
- Pickups without \`"trigger": true\`, or two static entities expected to
  trigger each other.
- Hard-coded tuning numbers instead of parameters; parameter values stored
  in scenes that equal the defaults.
- A scene's behavior key that does not match the behavior's \`name\`, or two
  behaviors with the same name.
- Keeping references to destroyed entities: check \`entity.destroyed\`.
- 2D: separating colliders by Z (all collide on the z = 0 plane), scaling
  pixel art by fractions, or changing a sprite's shared material.`

export const BOARD_GUIDE = `## Plan boards

The game's plan lives on boards (\`${BOARDS_DIR}/*${BOARD_SUFFIX}\`): cards, one idea
each in plain words (a story beat, quest step, system, place, to-do), joined
by arrows in the order things happen; a card with several labelled arrows
branches ("if the player has the key" / "otherwise"). Statuses: ${BOARD_STATUSES.map((s) => `\`${s}\``).join(', ')}
(needs changes: its \`feedback\` says what). Boards are the game's memory
between conversations. Nothing on them runs; they describe intent.

- Before building what a board describes, read it (\`read_board\`).
  \`<editor-context>\` names the board the user has open and the cards they
  selected; "this card" means those.
- Building a card: set it \`building\`, then \`set_card_status\` \`built\` with
  a short note of what you made and where, plus links (\`scene:<path>\`,
  \`entity:<id>[@<scene>]\`, \`behavior:<Name>\`, \`file:<path>\`). For
  \`changes\` cards, do what \`feedback\` says, then mark them built again.
  Never mark cards built that you did not build.
- When the user describes a plan bigger than one change (a cutscene, a quest,
  several systems), offer to put it on a board, or do it when asked
  (\`create_board\` / \`edit_board\`: new cards \`idea\`, short titles,
  details in text, arrows in order, conditions as arrow labels).
- Prefer the board tools to editing board files: the user sees the change
  live and can undo it. Editing a file by hand, cards need only \`id\`,
  \`title\`, \`text\`, \`status\`; leave \`layout\` alone (unplaced cards are
  placed automatically). Don't rearrange the user's board unless asked.`

/**
 * The art sections (sent on demand, with the tools that need them).
 */
export { PIXEL_GUIDE }
export { RIG_GUIDE }
export { BAKE_GUIDE }

/**
 * Where the engine keeps the complete reference inside a project: read on
 * demand by the agent in the editor (its system prompt holds only the core,
 * see `buildAgentSystemGuide`) and by agents working outside the editor.
 * Written when a project is created and rewritten when it is opened and
 * differs, so it always matches the engine version.
 */
export const ENGINE_GUIDE_FILE = `${PROJECT_DATA_DIR}/ENGINE_GUIDE.md`

/** Sections of a guide by heading ("### Physics" -> "Physics"); the text before the first one is "". */
function sectionsOf(guide: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of guide.split(/\n(?=### )/)) {
    const end = part.indexOf('\n')
    out.set(part.startsWith('### ') ? part.slice(4, end < 0 ? undefined : end).trim() : '', part)
  }
  return out
}
function pick(guide: string, headings: string[]): string {
  const sections = sectionsOf(guide)
  return headings
    .map((h) => {
      const text = sections.get(h)
      if (text === undefined) throw new Error(`The agent guide has no section "${h}".`)
      return text
    })
    .join('\n')
}

/** Sections of the reference the agent reads on demand (\`engine_reference(topic)\`, or ENGINE_GUIDE_FILE). */
export const GUIDE_TOPICS: Record<string, string> = {
  physics: pick(GAME_CODE_GUIDE, ['Physics']),
  sprites: pick(GAME_CODE_GUIDE, ['Sprites and 2D']) + '\n\n' + pick(SCENE_FORMAT_GUIDE, ['Sprite sheets']),
  models: pick(GAME_CODE_GUIDE, ['3D models', 'Shared motion']),
  examples: pick(GAME_CODE_GUIDE, ['Pickups and a counter', 'More examples']),
  boards: BOARD_GUIDE,
  'pixel-art': PIXEL_GUIDE,
  'layered-characters': RIG_GUIDE,
  'pixel-art-from-3d': BAKE_GUIDE,
  look: LOOK_GUIDE,
  'art-direction': ART_DIRECTION_GUIDE,
  making: MAKING_STEPS_GUIDE,
  layers: LAYERS_GUIDE,
  'light2d-shadows': SHADOWS_2D_GUIDE,
  wind: WIND_GUIDE,
  water: WATER_GUIDE,
  effects: EFFECTS_GUIDE,
  'effects-fields': EFFECTS_FIELDS_GUIDE,
  'effects-library': EFFECTS_LIBRARY_GUIDE,
  characters: CHARACTERS_GUIDE,
  objects: OBJECTS_GUIDE,
  sound: SOUND_GUIDE,
  // The full texts the per-turn core condenses (agent-core.ts).
  code: pick(GAME_CODE_GUIDE, ['', 'Behaviors', 'Parameters', 'Entity', 'Game', 'Input', 'Common mistakes']),
  scenes: pick(SCENE_FORMAT_GUIDE, ['', '2D scenes']),
}

/** How the agent reaches everything not in its instructions (the per-turn core's index, agent-core.ts). */
export const REFERENCE_INDEX = REFERENCE_INDEX_CORE

/**
 * What the agent host appends to the system prompt of every turn: how to work
 * in the editor, the project layout, the scene format and the core of game
 * code. Everything else is read on demand from ENGINE_GUIDE_FILE (see
 * REFERENCE_INDEX), so the per-turn text stays small.
 */
export function buildAgentSystemGuide(): string {
  return [WORKING_GUIDE, MAKING_GUIDE, TOOL_NOTES_GUIDE, SYSTEMS_GUIDE, REFERENCE_INDEX, LAYOUT_CORE, SCENE_CORE, CODE_CORE].join('\n\n')
}

/** Content of `ENGINE_GUIDE_FILE`: the complete engine reference. */
export function buildEngineGuideFile(extra: readonly string[] = []): string {
  return `# Foliage engine reference

Written by the engine and refreshed whenever the project is opened in it:
do not edit (changes are overwritten). Sections: Project layout; Scene files
(Sprite sheets, 2D scenes); The look of 3D worlds (Materials and textures); 2D
layers; Shadows from 2D light; Wind and touch; 2D water; Effects and weather;
Built-in effects; Game code (Behaviors, Parameters, Entity, Game, Input,
Physics, Sprites and 2D, 3D models, Shared motion, examples, Common mistakes);
Plan boards; Pixel art; Layered characters; Pixel art from 3D models;
Art direction; Making things; Characters; Reusable objects; Sliders; Sound; then the terrain and layered
materials references, sound as code (read it first for music and effects), and music.

${PROJECT_LAYOUT_GUIDE}

${SCENE_FORMAT_GUIDE}

${LOOK_GUIDE}

${LAYERS_GUIDE}

${SHADOWS_2D_GUIDE}

${WIND_GUIDE}

${WATER_GUIDE}

${EFFECTS_GUIDE}

${EFFECTS_FIELDS_GUIDE}

${EFFECTS_LIBRARY_GUIDE}

${GAME_CODE_GUIDE}

${BOARD_GUIDE}

${PIXEL_GUIDE}

${RIG_GUIDE}

${BAKE_GUIDE}

${ART_DIRECTION_GUIDE}

${MAKING_STEPS_GUIDE}

${CHARACTERS_GUIDE}

${OBJECTS_GUIDE}

${SLIDERS_REFERENCE}

${SOUND_GUIDE}
${extra.map((text) => `
${text}
`).join('')}`
}

/**
 * Content of the AGENTS.md written into new projects (CLAUDE.md imports it).
 * Kept short and without imports: inside the editor the core of the reference is
 * in the agent's system prompt and the rest is read on demand.
 */
export function buildProjectAgentsFile(projectName: string): string {
  return `# ${projectName}

This is a Foliage project: a game made by coding agents working
alongside the user in the engine's editor, written as TypeScript behaviors
on the engine's runtime (three.js rendering, Rapier physics).

- \`${PROJECT_MANIFEST_FILE}\`: project manifest (name, main scene)
- \`scenes/\`: scenes (\`*.scene.json\`); \`behaviors/\`: game code, one behavior per file
- \`${CONTROLS_FILE}\`: input actions; \`${BOARDS_DIR}/\`: plan boards; \`assets/\`: images and other assets

When working on this project outside the engine's editor, read the full
engine reference first: ${ENGINE_GUIDE_FILE} (scene format, runtime API,
input, physics, sprites, plan boards). \`tsconfig.json\` gives editors the
engine's types (in \`${PROJECT_DATA_DIR}/types/\`, written when the editor opens the
project), so type errors in game code show before the game runs.
`
}
