/**
 * Reference text handed to coding agents: written into new projects as
 * AGENTS.md and appended to the agent's system prompt by the agent host.
 * Keep it accurate to `scene.ts` and the runtime (`src/runtime`) — agents
 * treat it as the spec.
 */
import { PROJECT_MANIFEST_FILE } from './project'
import { ENTITY_PRESETS } from './scene-ops'
import { BODY_KINDS, COLLIDER_SHAPES, LIGHT_KINDS, MESH_SHAPES, SCENE_FORMAT, SCENE_VERSION } from './scene'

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
- Every field except \`id\` has a default, so minimal entities are valid.
- Colors are hex strings (\`"#rrggbb"\`).

Built-in components:

- \`mesh\`: \`shape\` (${MESH_SHAPES.map((s) => `\`${s}\``).join(', ')}), \`color\`,
  \`metalness\` 0-1, \`roughness\` 0-1, \`castShadow\`, \`receiveShadow\`.
  Primitives are 1 unit in size and centered on their origin (a \`plane\` is a
  1x1 quad lying flat on XZ; scale it to make ground).
- \`light\`: \`kind\` (${LIGHT_KINDS.map((s) => `\`${s}\``).join(', ')}), \`color\`, \`intensity\`,
  \`range\` (point/spot), \`angle\` (spot: the full cone angle in degrees),
  \`castShadow\`. Directional and spot lights shine along the entity's local
  -Z axis. Intensities are physically based: roughly 1-3 for a directional
  sun, 5-50 for point and spot lights a few meters from what they light.
- \`camera\`: \`projection\` (\`perspective\` | \`orthographic\`), \`fov\`,
  \`orthoSize\`, \`near\`, \`far\`. Cameras look along local -Z. The game
  renders from the first enabled camera.
- \`body\` (physics; simulated only while playing): \`kind\` (${list(BODY_KINDS)};
  default dynamic = moved by physics, kinematic = moved by code and pushes
  others, static = never moves), \`mass\` kg (1), \`gravityScale\` (1),
  \`linearDamping\` (0), \`angularDamping\` (0.05), \`lockRotation\` (false).
- \`collider\`: \`shape\` (${list(COLLIDER_SHAPES)}; default auto), \`size\`,
  \`offset\` [x, y, z], \`friction\` (0.5), \`bounciness\` 0-1 (0), \`trigger\`
  (false). \`auto\` fits the entity's mesh exactly (without a mesh: a box of
  \`size\`). \`size\`: box = full width, height, depth; sphere = [diameter];
  capsule and cylinder = [diameter, total height]. \`mesh\` = the exact
  triangles, static and kinematic bodies only. Colliders scale with the
  entity. A collider without a \`body\` is static. Triggers detect overlaps;
  nothing collides with them.
- \`behaviors\`: game code attached to the entity, behavior name -> parameter
  overrides: \`"behaviors": { "Spinner": { "speed": 180 } }\`. Store only
  values that differ from the behavior's defaults (\`{}\` = all defaults).
  Order is execution order.

Any other key under \`components\` is custom game data, preserved exactly as
written (e.g. \`"health": { "max": 100 }\`). \`"tags": ["enemy", ...]\` holds
tags that game code can search for.`

export const ENGINE_TOOLS_GUIDE = `## Working inside the engine

You are running inside Agentic Game Engine, an AI-first game editor. The user
is looking at a live 3D viewport of the open scene next to this conversation.

You have two ways to change the scene; use whichever fits:

1. **Engine tools** (\`mcp__engine__*\`) act on the live editor: describe the
   scene, create/update/delete entities, change the selection, and capture a
   screenshot of the viewport. Changes appear instantly and the user can undo
   them. Prefer these for small, targeted scene edits and whenever you want to
   see the result (\`capture_viewport\`).
2. **Editing scene files** directly is better for large or bulk changes.

Entity presets for \`create_entity\`: ${ENTITY_PRESETS.map((p) => `\`${p}\``).join(', ')}.

After visual changes, capture the viewport to check your work when it
matters. Keep replies short: the user can see the scene.

### Testing game code

The game runs inside the editor. Close the loop yourself after changing code
(\`behaviors/\`, \`game.ts\`):

1. \`check_game_code\` builds it and lists syntax and import errors with
   file:line. Fix them all first.
2. \`play_game\` starts (or restarts) the game from the saved scene and
   returns \`ok\`/\`error\` plus its first console lines.
3. Verify the result: \`get_game_state\` (entity positions and velocities,
   console lines with file:line), \`send_game_input\` to play-test with keys
   and mouse, \`capture_game\` to see exactly what the user sees.
4. Fix and repeat; \`stop_game\` when you are done testing.

While the game is running, saved code changes restart it automatically and
behavior parameter edits apply live. \`list_behaviors\` shows the behaviors
and parameters the editor offers the user.`

export const PROJECT_LAYOUT_GUIDE = `## Project layout

- \`${PROJECT_MANIFEST_FILE}\` — project manifest (name, main scene).
- \`scenes/\` — scene files (\`*.scene.json\`).
- \`behaviors/\` — game mechanics, one TypeScript behavior per file.
- \`game.ts\` — optional entry for game-wide systems.
- \`assets/\` — models, textures, audio and other source assets.
- Game code is TypeScript on the engine's runtime (see Game code). Helper
  modules can live anywhere and are imported with relative paths.`

export const GAME_CODE_GUIDE = `## Game code

Games are TypeScript on the engine's runtime (three.js rendering, Rapier
physics). Pressing Play bundles the project; build errors show in the
editor console. Imports: \`'engine'\`, \`'three'\` (and \`three/addons/...\`),
\`'@dimforge/rapier3d-compat'\`, and relative project files. No npm packages,
Node APIs or network.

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
    let turns = 0                        // private state lives in the closure
    return {
      update(dt) { entity.rotation.y += THREE.MathUtils.degToRad(params.speed) * dt },
      spinCount: () => turns,            // extra members are a public API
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
counts, colors, keys) with a plain-language \`label\`, a one-sentence
\`description\`, a \`unit\` and realistic \`min\`/\`max\` so sliders are useful.
Optional \`group\` puts related ones under a heading. Types and runtime values:

- \`number\` (\`default\`, \`min\`, \`max\`, \`step\`, \`unit\`) -> number
- \`boolean\` -> boolean; \`string\` (\`multiline\`) -> string
- \`select\` (\`options: ['easy', 'hard']\` or \`[{ value, label }]\`) -> the value
- \`color\` (\`'#rrggbb'\`) -> string, e.g. \`material.color.set(params.tint)\`
- \`vec3\` (\`default: [0, 1, 0]\`) -> \`THREE.Vector3\`
- \`entity\` (no default) -> \`Entity | null\`; stored in scenes as an entity id
- \`key\` (\`default: 'Space'\`; \`KeyboardEvent.code\` or \`'Mouse0'\`) -> string

\`params\` is live: values change in place while the user drags a slider during
play, so read \`params.x\` where you use it. Never assign to \`params\`.

### Entity

\`id\`, \`name\`, \`enabled\` (settable; disabled = hidden, no physics, no hooks),
\`active\`, \`destroyed\`, \`parent\`, \`children\`, \`setParent(entity | null)\`.
\`object3D\` (THREE.Group; add custom three.js objects here), \`mesh\` (own
MeshStandardMaterial, safe to change), \`light\`, \`camera\`.
\`position\`, \`rotation\` (Euler, radians), \`quaternion\`, \`scale\`: local to the
parent. \`getWorldPosition(v?)\`, \`getWorldQuaternion(q?)\`, \`getForward(v?)\`
(world -Z), \`lookAt(point | entity)\` (points -Z at it; do not use three's
\`object3D.lookAt\`, which points +Z).
\`body\`, \`collider\` (see Physics). \`data(key)\` / \`setData(key, value)\` for custom
components, \`tags\`, \`hasTag\`, \`addTag\`, \`removeTag\`. \`behaviors\` (names),
\`get(behavior)\`, \`destroy()\` (with children), \`clone(options?)\`.

### Game

- \`time\`: \`delta\`, \`fixedDelta\`, \`elapsed\`, \`frame\`, \`scale\` (settable; 0
  freezes physics, update still runs), \`unscaledDelta\`.
- \`input\`: \`down(code)\`, \`pressed(code)\` / \`released(code)\` (this frame; in
  fixedUpdate since the last step), \`move\` (Vector2: x right, y forward;
  WASD, arrows, left stick), \`look\` (Vector2 pixels this frame: mouse while
  the pointer is locked, right stick), \`wheel\`, \`pointer\`, \`pointerNdc\`,
  \`lockPointer()\` (call right after a click: \`pressed('Mouse0')\`),
  \`unlockPointer()\`, \`pointerLocked\`, \`gamepad\`. Codes: \`'KeyW'\`, \`'Space'\`,
  \`'ShiftLeft'\`, \`'Mouse0'\`-\`'Mouse2'\`, \`'GamepadA'\`, \`'GamepadB'\`, \`'GamepadX'\`,
  \`'GamepadY'\`, \`'GamepadLB'\`, \`'GamepadRB'\`, \`'GamepadLT'\`, \`'GamepadRT'\`,
  \`'GamepadStart'\`, \`'GamepadUp'\` ...
- Entities: \`entities\`, \`getEntity(id)\`, \`findByName(name)\`, \`findByTag(tag)\`,
  \`findByBehavior(Behavior | name)\`, \`spawn(spec | entity, { parent, position,
  rotation }?)\` (spec = scene-file entity format with optional \`children\`;
  returns the entity after its behaviors ran setup and start).
- \`events.on(name, fn)\` / \`once\` / \`emit(name, payload)\`: messages between
  behaviors. \`after(seconds, fn)\`, \`every(seconds, fn)\` on game time; both
  return a cancel function.
- \`ui\`: HTML layer over the game; \`addUI(html | element)\` adds to it. It
  ignores the mouse; set \`pointer-events: auto\` on buttons.
- \`camera\`, \`setCamera(entity | THREE camera)\`, \`scene\` (THREE.Scene),
  \`renderer\`, \`loadScene(path)\`, \`url('assets/x.glb')\` for loaders,
  \`physics\`, \`projectName\`, \`scenePath\`.
- \`console.log\` / \`warn\` / \`error\` show in the editor console.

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
\`{ entity, point, normal, distance } | null\`, \`overlapSphere(center, radius)\`,
\`overlapBox(center, size, rotation?)\` -> entities, \`world\` and \`RAPIER\` for
joints and anything else. Contacts with static colliders are reported for
dynamic and kinematic bodies only.

Characters: give the entity \`"body": { "kind": "kinematic" }\` and a solid
collider (capsule), then \`game.physics.addCharacter(entity, { stepHeight,
maxSlope (radians), snapToGround, pushBodies }?)\`. It handles walls, slopes,
steps and pushing; you supply velocity and gravity:

\`\`\`ts
setup({ entity, params, game }) {
  const character = game.physics.addCharacter(entity)
  const velocity = new THREE.Vector3()
  return {
    fixedUpdate(dt) {
      velocity.x = game.input.move.x * params.speed
      velocity.z = -game.input.move.y * params.speed
      if (character.grounded) velocity.y = game.input.pressed('Space') ? params.jumpSpeed : -1
      else velocity.y -= params.gravity * dt
      character.move(velocity, dt)   // once per fixedUpdate; also: character.velocity
    },
  }
}
\`\`\`

### More examples

\`\`\`ts
// Pickup: the entity has "collider": { "trigger": true }; the player is tagged "player".
onTriggerEnter(other) {
  if (!other.hasTag('player')) return
  game.events.emit('coin-collected', { value: params.value })
  entity.destroy()
}

// Spawn a projectile in front of the entity.
const bullet = game.spawn({
  name: 'Bullet',
  components: { mesh: { shape: 'sphere', color: '#ffdd55' }, body: { gravityScale: 0 }, collider: {}, behaviors: { Bullet: {} } },
}, { position: entity.getWorldPosition(new THREE.Vector3()).addScaledVector(entity.getForward(), 1) })
bullet.scale.setScalar(0.2)
bullet.body!.velocity.copy(entity.getForward()).multiplyScalar(params.bulletSpeed)

// HUD label, removed with the entity.
const label = game.addUI('<div style="position:absolute; top:16px; right:16px; font-size:20px"></div>')
game.events.on('coin-collected', (e) => { coins += e.value; label.textContent = 'Coins: ' + coins })

// Raycast down to find the ground under the entity.
const hit = game.physics.raycast(entity.getWorldPosition(origin), DOWN, 50, { exclude: entity })
if (hit) shadowMarker.position.copy(hit.point)
\`\`\`

A disabled entity in the scene makes a good template: \`findByName('Enemy
Template').clone({ position })\` then set \`enabled = true\` on the copy.

### Common mistakes

- Degrees at runtime (\`rotation.y = 90\`): use radians.
- New \`THREE.Vector3()\` every frame: create once in setup.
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
- \`lockPointer()\` without a click first (browsers refuse it).`

/** Content of the AGENTS.md written into new projects. */
export function buildProjectAgentsFile(projectName: string): string {
  return `# ${projectName}

This is an Agentic Game Engine project. It is built and edited by coding
agents working alongside the user in the engine's editor.

${PROJECT_LAYOUT_GUIDE}

${SCENE_FORMAT_GUIDE}

${GAME_CODE_GUIDE}
`
}
