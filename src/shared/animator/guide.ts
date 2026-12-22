/** The "characters" section of the engine reference (engine_reference topic, ENGINE_GUIDE.md). */
export const CHARACTERS_GUIDE = `## Characters that move like game characters

A character model on a humanoid skeleton (the engine's, Mixamo, Rigify,
VRM...) becomes playable with one call: \`set_up_character({ entity })\`
copies the animations it lacks from the installed packs (only those clips,
into \`assets/motion/\`), gives the entity a kinematic body, a capsule fitted
to the model and an engine behavior, and lets the scene camera follow it.
\`as\`: \`third-person\` (default), \`first-person\`, \`npc\`, or \`none\` (animations
only). \`clips\` changes what plays in a situation by name, pack clip or
description: \`{ "attack": "heavy two-handed swing", "roll": "" }\`; \`preview\`
returns a contact sheet (stand → walk → run → sprint → jump → attack → hit
→ stop). Check in play with \`play_game\` \`input\` and \`watch\`, or the full report
of \`play_game({mode: "running"})\` (each entity's animator: state, action,
clips with weights).

**The built-in hero** (\`builtin:hero\`; for quick tests, or when the user
wants it) is a 3D character made by the engine's code, no file needed: a rigged adventurer (tunic, cloak, sword) on
the engine skeleton. It moves with the bundled animation packs' clips (read
in place, nothing copied): idle, walk, run (Jog_Fwd_Loop), sprint, jump,
fall, land, a three-swing sword combo (Sword_Regular_A/B/C) for "attack",
Hit_Chest/Hit_Head, Death01, Roll, Spell_Simple_Shoot for "cast", and the
actions \`do("block")\` (Sword_Block), \`do("dash")\`, \`do("throw")\`, \`do("heavy")\`;
without the packs it has its own simpler clips. Its cloak swings with its
movement and the sword stays in hand in every clip. Add
> Playable character (\`editor_command("add:playable-character")\`) uses it.
As a model component: \`{ "file": "builtin:hero", "anchor": "bottom" }\`;
colors and gear ride in the path (hex without #): \`builtin:hero?cloth=3a6ea5&
cloak=b0302f&hair=5a3420&skin=e9b48e&pants=4a3b30&boots=3a2a22&cape=0&sword=0&
hairstyle=long\` (only what differs). Its Model card changes them, and "Use
my own model…" swaps in a project model (behaviors stay).

Engine behaviors (attach them like the project's own; a project file with
the same name replaces one, and \`eject: true\`, or "Customize this
behavior" on its card, copies its code into \`behaviors/\` to change it; the
card then says "Customized in this project"). Characters get a capsule
fitted to their standing pose (not a T-pose's arm span) and stand in their
Standing clip in the editor:

- \`ThirdPersonCharacter\`: \`move\` runs relative to the camera, \`sprint\`,
  \`jump\` (ledge grace, early jump), \`primary\` attacks, \`dodge\` rolls,
  \`interact\` uses, \`crouch\` sneaks; turns toward the movement or strafes
  (\`faceCamera\`). Card: Run speed, Sprint speed, Jump height; More: turn
  speed, acceleration, air control, gravity, dodge distance, slopes, steps,
  buttons. Falling off the world (nothing below) brings it back at the
  checkpoint or its start (\`fallRespawn\` m, 0 never).
  \`entity.get(ThirdPersonCharacter)\`: \`velocity\`, \`setInputEnabled(b)\`, \`respawn()\`.
- \`ThirdPersonCamera\` (on the camera): follows the player (or \`target\`),
  \`look\` orbits, wheel zooms, never looks from inside a wall (swept from inside
  the hero), fades leaves, bushes, props with no collision (or on a thin trunk)
  and other characters while they are in the way (\`fadeBlockers\`, faded to
  \`fadedOpacity\`; tag "camera-ignore" to skip one), steers around terrain tree
  crowns, rises over the shoulder near a wall or swings round beside the hero
  when that is not enough, fades the hero when it comes very close
  (\`model.opacity\`), starts where the view is clear; tilts between \`minPitch\`
  -10° and \`maxPitch\` 60° by default.
- \`AngleCamera\` (on the camera, instead of ThirdPersonCamera): 2.5D,
  isometric-style and top-down 3D. Follows the player from a fixed angle above
  (\`pitch\` 45°: 90 straight down, about 30-35 classic isometric, 45-60 most
  2.5D games; \`heading\` 0 looks north, 45 the isometric diagonal),
  \`height\` m of world from the top to the bottom of the screen (any window;
  orthographic cameras zoom, perspective ones move), eases after the hero and
  looks ahead of the run; \`turnAction\` turns the view in \`turnStep\` steps;
  buildings and props with collision that hide the hero are drawn
  see-through (\`fadeBlockers\`, \`fadedOpacity\`).
  To keep the view inside a level, set \`useBounds: true\` and give
  \`minX\`, \`maxX\`, \`minZ\` and \`maxZ\` in world meters.
  Bounds yield to keep the target in view. They assume level ground and are
  approximate in perspective. Check the corners after a turn or resize.
  ThirdPersonCharacter moves along it (up is up on screen). An orthographic
  camera (\`projection: "orthographic"\`) suits the pixel look (environment
  \`pixels\`): it is snapped to the art-pixel grid, so edges never crawl.
  \`set_up_character\` \`camera: "angled"\` puts it on.
- \`FirstPersonCharacter\`: look, walk, sprint, jump, attack; head bob in step;
  the camera rides at eye height; hides the model's head.
- \`Wanderer\`: wanders around its start; \`mode\` "chase" also chases and
  attacks the player within \`sight\`; \`.hit()\`, \`.die()\`.

### The character animator

\`entity.model.animator\` turns intent into animation, no graph: tell it how
the body moves each frame and what it does; it picks, blends and layers the
clips. A complete character of your own (an entity with a model, a
kinematic body and a collider):

\`\`\`ts
import * as THREE from 'three'
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Brawler',
  params: { speed: { type: 'number', default: 4, min: 0, max: 12, unit: 'm/s', label: 'Speed' } },
  setup({ entity, params, game }) {
    const character = game.physics.addCharacter(entity)
    const velocity = new THREE.Vector3()
    return {
      fixedUpdate(dt) {
        const anim = entity.model!.animator
        const move = game.input.move
        velocity.x = anim.locked ? 0 : move.x * params.speed
        velocity.z = anim.locked ? 0 : -move.y * params.speed
        velocity.y = character.grounded ? 0 : velocity.y - 20 * dt
        character.move(velocity, dt)
        if (velocity.x || velocity.z) entity.rotation.y = Math.atan2(-velocity.x, -velocity.z)
        anim.move(character.velocity)       // world m/s: idle → walk → run, feet planted
        anim.grounded = character.grounded
        anim.verticalSpeed = velocity.y     // + jumping, - falling (call anim.jump() on take-off)
        if (game.input.pressed('primary')) anim.do('attack')   // upper body while moving
      },
    }
  },
})
\`\`\`

\`do(action, { speed?, body?: 'auto' | 'upper' | 'full', onEnd? })\`: 'attack',
'roll', 'cast', 'interact' or an action of the animator file; false when
there is no clip or something more important plays (death 9, heavy hit 4,
roll 3, attack and cast 2, others 1; a press is remembered 0.3 s; the same
attack late in the previous one continues the combo). \`hold('block', on)\`
holds an action at its pose while \`on\` (a raised guard). \`hit()\` flinches the
upper body (the legs keep going), \`hit({ heavy: true })\` stops everything;
\`die()\`, \`revive()\`. Read: \`state\` ('idle', 'walk', 'run', 'sprint',
'crouch', 'sneak', 'jump', 'fall', 'land', 'swim', 'dead'), \`action\`,
\`locked\` (don't steer: rolling, heavy hit, dead), \`dead\`,
\`speedOf('walk' | 'run' | 'sprint')\` (m/s at which the feet don't slide),
\`clips\` (situation → clips chosen), \`warnings\`, \`weights()\`.
Events: \`entity.model.on('footstep' | 'hit' | 'jump' | 'land' | '*', (e) => ...)\`
(\`e.foot\` for footsteps; "hit" is an attack's strike, estimated from the
fastest hand unless the file sets it).

Clips are chosen automatically from names and facts ("Walk_Loop" walks,
"Jog_Fwd_Loop" runs, "Sword_Regular_A/B/C" attack in turn). Overrides live
in \`<model>.animator.json\` next to the model (the inspector's Animator area
and \`set_up_character\` write it):

\`\`\`json
{ "clips": { "attack": ["Sword_Regular_A", "Sword_Regular_B"], "roll": "", "wave": "Wave" },
  "actions": { "wave": { "body": "upper" }, "roll": { "rootMotion": true } },
  "events": { "Sword_Regular_A": { "hit": 0.25 } }, "speeds": { "run": 5.5 }, "fade": 0.2 }
\`\`\`

Situations: idle, walk, run, sprint, jump, fall, land, attack, hit, death,
roll, crouch, sneak, cast, interact, swimIdle, swim, walkBack, strafeLeft,
strafeRight. Other names are your own actions (\`do('wave')\`).

### Layers (for your own animation code)

\`entity.model.layer(name, { mask, mode, weight })\` plays over the base:
\`mask\` 'upperBody', 'lowerBody', 'arms', 'leftArm', 'rightArm', 'head',
'spine', 'full' or bone names (derived from any humanoid); \`mode\`
'additive' adds a clip's change from its first frame (breathing, aim,
flinch). A layer: \`play(clip, { fade, curve, loop, speed, from, then:
'return' | 'hold', rootMotion, onFinish })\`, \`blend({ Walk: 0.7, Run: 0.3 })\`
(cycles kept in step), \`weight\`, \`fadeTo(w, s)\`, \`lowerBody\` (how much the
legs follow), \`stop(fade)\`. \`entity.model.blend(...)\` is the base layer's.
Root motion: play with \`rootMotion: true\` and move the character by
\`entity.model.rootMotion()\` (world meters this frame). Everything runs on
game time.

### 2D characters (sprites)

A sprite becomes a character with the engine's 2D behaviors (attach like
your own; \`set_up_character\` on a sprite does it all: kinematic body,
capsule fitted to the art, behavior, "player" tag, camera; or
\`editor_command("add:playable-character", { as?: "platformer" | "top-down" })\`
makes one with the built-in art, ground if nothing is solid, and the camera).
Kind by default: the scene's gravity (falls: platformer; none: top-down).

- **PlatformerCharacter**: \`runSpeed\` 6.5, \`jumpHeight\` 3 (held; a tap
  hops: \`jumpCut\`), \`airJumps\` (1 = double jump), \`acceleration\`,
  \`deceleration\`, \`airControl\`, \`gravity\` 40, \`fallMultiplier\` 1.6,
  \`coyoteTime\` 0.12, \`jumpBuffer\` 0.12, \`maxFallSpeed\`, \`wallJump\`
  (slides and jumps off walls), \`wallSlideSpeed\`, \`dashSpeed\` (0 none,
  \`dashAction\` 'dodge'), \`climbSpeed\`, \`respawnBelow\` -15, \`safeAfterHit\`,
  \`footsteps\`, \`stepVolume\`, \`dust\`. It climbs objects with **Ladder** (a
  trigger), stands on **OneWayPlatform** from above (jumps up through; down +
  jump drops), rides **MovingPlatform** (\`move\` [x, y, 0], \`speed\`,
  \`wait\`) and walks slopes. API: \`entity.get('PlatformerCharacter')\`:
  \`hurt({ from })\` (knockback, blinks), \`bounce(height)\`, \`respawn()\`,
  \`velocity\`, \`state\` ('ground' 'air' 'wall' 'climb' 'dash'),
  \`setInputEnabled(b)\`, \`on('jump' | 'land' | 'footstep' | 'hurt' |
  'respawn' | 'air-jump' | 'wall-jump' | 'dash' | 'climb', fn)\`. Game events:
  \`player-hurt\`, \`player-respawned\`.
- **TopDownCharacter**: \`walkSpeed\` 3.5, \`directions\` '8' | '4' | 'grid'
  (tile by tile, \`tileSize\`), \`runSpeed\` (\`runAction\` 'sprint'),
  \`acceleration\`, \`deceleration\`, \`interactAction\` 'interact' (calls
  \`interact(by)\` on the behaviors of what is in front, \`reach\`; event
  \`interact\` { entity, target }), \`facing\`, \`inFront()\`, \`hurt()\`.
- **Patroller** (2D enemy): \`mode\` 'patrol' | 'chase', \`walkSpeed\`,
  \`chaseSpeed\`, \`distance\` (0: turns only at walls and ledges),
  \`turnAtLedges\`, \`sight\`, \`hurts\` (touching hurts the player),
  \`stompable\` (landing on it defeats it: event \`enemy-defeated\`), \`axis\`
  ('x' | 'y', top-down). \`defeat()\`.
- **FollowCamera2D** (on the camera; Follow automatic finds the player):
  \`smoothing\`, \`lookAhead\`, \`deadZone\`, \`offset\`, \`pixelSnap\` (moves
  in whole screen pixels: no shimmer), \`useBounds\` + \`minX\` \`maxX\`
  \`minY\` \`maxY\`. Shake: \`game.events.emit('camera-shake', { strength: 0.3,
  seconds: 0.4 })\` or \`.get('FollowCamera2D').shake()\`.

Animations are chosen by the names the art already has (generous: "walk",
"Walking", "move_down", "walk-s", "WalkUp", "run@left"; sheets with
\`directions\` turn with "walk@down"; names with down/up/side/left/right are
used per facing, a missing side mirrored); walks and runs play at the speed
\`sprite.speedOf\` gives so feet don't slide; art without animations just
flips. Override per situation with the behavior's \`play…\` settings (an
animation name, "-" for none): \`playIdle\`, \`playWalk\`, \`playRun\`,
\`playJump\`, \`playFall\`, \`playLand\`, \`playClimb\`, \`playWallSlide\`,
\`playDash\`, \`playHurt\` (top-down also \`playInteract\`; Patroller
\`playDie\`); \`set_up_character\` clips map onto them. Built-in art:
\`builtin:sprout\` (side view and down/up/side facings, 20 x 22 px at 16 px
per meter: capsule size [0.62, 0.92, 0.62], offset [0, 0.47, 0]),
\`builtin:ground\` (24 m of grass, top edge at its position; give it a box
collider size [24, 1.8, 1], offset [0, -0.9, 0]), \`builtin:meadow\`
(top-down floor). Game code reuses the parts: \`import { PlatformerMotor,
TopDownMotor, SpriteAnimator2D, planAnimations } from 'engine'\`.

\`\`\`json
{ "id": "player", "name": "Player", "transform": { "position": [0, 0, 0] },
  "components": { "sprite": { "image": "builtin:sprout", "animation": "idle", "order": 10 }, "body": { "kind": "kinematic" },
    "collider": { "shape": "capsule", "size": [0.62, 0.92, 0.62], "offset": [0, 0.47, 0] }, "tags": ["player"],
    "behaviors": { "PlatformerCharacter": { "airJumps": 1, "playRun": "sprint" } } } }
\`\`\``
