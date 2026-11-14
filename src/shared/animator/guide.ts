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
→ stop). Check in play with \`send_game_input\` and \`get_game_state\` (each
entity's animator: state, action, clips with weights).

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
  buttons. \`entity.get(ThirdPersonCharacter)\`: \`velocity\`, \`setInputEnabled(b)\`.
- \`ThirdPersonCamera\` (on the camera): follows the player (or \`target\`),
  \`look\` orbits, wheel zooms, comes in front of walls.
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
attack late in the previous one continues the combo). \`hit()\` flinches the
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
game time.`
