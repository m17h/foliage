import * as THREE from 'three'
import { defineBehavior, CharacterActions, checkpointOf, FallGuard, FIGHT_PARAMS, fire, gameplayUI, playerFell, healthOf, usableInFront, usableOf, type FightValues, type HurtEvent } from 'engine'

// Fighting on its card (its roll is its dodge; it keeps its own "Attack with").
const { dodge: _dodge, dodgeDistance: _dd, dodgeTime: _dt, dodgeSafe: _ds, dodgeAction: _da, attackAction: _aa, ...FIGHT } = FIGHT_PARAMS

/**
 * A third-person character, ready to play: "move" runs relative to the
 * camera, "sprint" runs faster, "jump" jumps (with a little grace after
 * running off a ledge and before landing), "primary" attacks, "dodge"
 * rolls out of the way, "crouch" sneaks. The model animates by itself
 * through its character animator (entity.model.animator): idle, walk, run,
 * sprint, jump, fall, land, attacks on the upper body while running,
 * dodges, hits.
 *
 * Falling off the world (off a terrain's or an arena's edge, nothing below)
 * brings it back at the last checkpoint, or where it started ("Respawn
 * after a fall of"; 0 turns that off).
 *
 * The entity needs a solid collider (a capsule fits a character); its body
 * becomes kinematic. Other behaviors reach it with
 * `entity.get(ThirdPersonCharacter)` (velocity, setInputEnabled...).
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'ThirdPersonCharacter',
  description: 'A character the player runs, jumps, attacks and dodges with. Movement follows the camera.',
  category: 'Characters',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  events: [
    { name: 'attack', label: 'Attacks' },
    { name: 'shoot', label: 'Shoots' },
    { name: 'respawn', label: 'Comes back after a fall' },
  ],
  actions: [
    { name: 'freeze', label: 'Stop the player’s control' },
    { name: 'unfreeze', label: 'Give control back' },
    { name: 'respawn', label: 'Start over' },
  ],
  params: {
    runSpeed: { type: 'number', default: 5, min: 0.5, max: 20, step: 0.1, unit: 'm/s', label: 'Run speed', description: 'How fast the character runs with the stick or keys pushed all the way.' },
    sprintSpeed: { type: 'number', default: 8, min: 0.5, max: 30, step: 0.1, unit: 'm/s', label: 'Sprint speed', description: 'How fast it runs while sprint is held.' },
    jumpHeight: { type: 'number', default: 1.2, min: 0, max: 6, step: 0.05, unit: 'm', label: 'Jump height', description: 'How high a jump goes.' },
    ...FIGHT,
    swingTime: { ...FIGHT_PARAMS.swingTime, default: 0.5 },
    rollSafe: { type: 'number', default: 0.35, min: 0, max: 2, step: 0.01, unit: 's', label: 'Safe while rolling', description: 'How long at the start of a dodge it can’t be hurt.', group: 'More' },
    turnSpeed: { type: 'number', default: 720, min: 60, max: 2000, step: 10, unit: '°/s', label: 'Turn speed', description: 'How quickly the character turns to face where it runs.', group: 'More' },
    acceleration: { type: 'number', default: 40, min: 1, max: 200, step: 1, unit: 'm/s²', label: 'Acceleration', description: 'How quickly it gets up to speed and stops. Lower feels heavier.', group: 'More' },
    airControl: { type: 'number', default: 0.4, min: 0, max: 1, step: 0.05, label: 'Air control', description: 'How much it can steer in the air (0 none, 1 as on the ground).', group: 'More' },
    gravity: { type: 'number', default: 22, min: 1, max: 80, step: 0.5, unit: 'm/s²', label: 'Gravity', description: 'How strongly it falls. Higher feels snappier.', group: 'More' },
    coyoteTime: { type: 'number', default: 0.12, min: 0, max: 0.5, step: 0.01, unit: 's', label: 'Ledge grace', description: 'A jump still works this long after running off a ledge.', group: 'More' },
    jumpBuffer: { type: 'number', default: 0.15, min: 0, max: 0.5, step: 0.01, unit: 's', label: 'Early jump', description: 'A jump pressed this long before landing happens on landing.', group: 'More' },
    rollDistance: { type: 'number', default: 4, min: 0, max: 15, step: 0.1, unit: 'm', label: 'Dodge distance', description: 'How far a dodge carries the character.', group: 'More' },
    crouchSpeed: { type: 'number', default: 2, min: 0.2, max: 10, step: 0.1, unit: 'm/s', label: 'Sneak speed', description: 'How fast it moves while crouching.', group: 'More' },
    maxSlope: { type: 'number', default: 50, min: 5, max: 85, step: 1, unit: '°', label: 'Steepest slope', description: 'The steepest ground it can walk up.', group: 'More' },
    stepHeight: { type: 'number', default: 0.35, min: 0, max: 1.5, step: 0.05, unit: 'm', label: 'Step height', description: 'The highest step it climbs without jumping.', group: 'More' },
    slipAround: { type: 'number', default: 0.9, min: 0, max: 2, step: 0.05, unit: 'm', zero: 'Never', label: 'Slip round obstacles', description: 'Running nearly head-on into something a sidestep this wide clears (a post, a crate, a door frame), it slips round it instead of stopping dead. Walls and corners still stop it. 0: never.', group: 'More' },
    standOnCharacters: { type: 'boolean', default: false, label: 'Stand on characters', description: 'Lets it stand and jump on other characters’ heads. Off, it slides off them (enemies pressed against a wall can’t be climbed like a ladder).', group: 'More' },
    fallRespawn: { type: 'number', default: 8, min: 0, max: 500, step: 0.5, unit: 'm', zero: 'Never', label: 'Respawn after a fall of', description: 'Falling this far off the world (off an edge, with no ground below) brings it back at the last checkpoint, or where it started. 0: never.', group: 'More' },
    faceCamera: { type: 'boolean', default: false, label: 'Strafe', description: 'Always face where the camera looks and step sideways (lock-on style) instead of turning toward the movement.', group: 'More' },
    attackAction: { type: 'action', kind: 'button', default: 'primary', label: 'Attack with', group: 'More' },
    dodgeAction: { type: 'action', kind: 'button', default: 'dodge', label: 'Dodge with', group: 'More' },
    interactAction: { type: 'action', kind: 'button', default: 'interact', label: 'Use with', group: 'More' },
    crouchAction: { type: 'action', kind: 'button', default: 'crouch', label: 'Crouch with', description: 'Held to crouch and sneak.', group: 'More' },
    footstepDust: { type: 'boolean', default: true, label: 'Footstep dust', description: 'A small puff under each step on dusty ground (dirt, sand, gravel, paths) and snow of a terrain; nothing on other surfaces.', group: 'More' },
    footsteps: { type: 'boolean', default: true, label: 'Step sounds', description: 'Steps, jumps and landings make sounds that match the ground (grass, stone, wood, water...) in scenes whose sound is automatic.', group: 'More' },
    stepVolume: { type: 'number', default: 1, min: 0, max: 2, step: 0.05, label: 'Step volume', description: 'How loud the steps, jumps and landings are.', group: 'More' },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`ThirdPersonCharacter: "${entity.name}" needs Collision to walk on things: in the inspector, Add, then Collision (a capsule fits a character).`)
      return {}
    }
    const character = game.physics.addCharacter(entity, { stepHeight: params.stepHeight, maxSlope: THREE.MathUtils.degToRad(params.maxSlope), slipAround: params.slipAround, standOnCharacters: params.standOnCharacters })
    const UP = new THREE.Vector3(0, 1, 0)
    const velocity = new THREE.Vector3()
    const wanted = new THREE.Vector3()
    const forward = new THREE.Vector3()
    const right = new THREE.Vector3()
    const rollDir = new THREE.Vector3()
    const root = new THREE.Vector3()
    let sinceGround = 0
    let sinceJumpPress = Infinity
    let jumping = false
    let rolling = 0
    let inputEnabled = true
    const useFrom = new THREE.Vector3()
    const useDir = new THREE.Vector3()
    const useTurn = new THREE.Quaternion()
    let crouching = false
    // Where it comes back after falling off the world (no checkpoint reached).
    const startAt = entity.getWorldPosition(new THREE.Vector3())
    const startTurn = entity.getWorldQuaternion(new THREE.Quaternion())
    const fall = new FallGuard(game, entity)

    // Fighting: swings that hit (a combo through the animator), shots, the block; Health hits stagger it.
    const center = new THREE.Vector3()
    const actions = new CharacterActions(
      {
        game,
        entity,
        plane: '3d',
        facing: (out) => entity.getForward(out).setY(0).normalize(),
        body: (c) => {
          entity.getWorldPosition(c)
          c.y += 0.9
          return { height: 1.8, halfWidth: 0.4 }
        },
        speed: () => params.runSpeed,
      },
      () => ({ ...(params as unknown as FightValues), dodge: false, dodgeDistance: 0, dodgeTime: 0.3, dodgeSafe: 0, dodgeAction: '' }),
    )
    let listening = false
    const listen = () => {
      const health = healthOf(entity)
      if (!health || listening) return
      listening = true
      health.on('hurt', (info: HurtEvent) => {
        actions.cancel()
        entity.model?.animator.hit({ heavy: info.knockback > 1.2 })
        if (info.knockback > 0) {
          velocity.x += info.push.x * 5 * info.knockback
          velocity.z += info.push.z * 5 * info.knockback
        }
        game.events.emit('player-hurt', { entity })
      })
    }
    void center

    const animator = () => entity.model?.animator ?? null

    // Footstep dust (effects): only on terrain paint that is dusty (or snow), so it never looks wrong on floors.
    // Animated models puff on their footstep events; characters without one, every stride of ground covered.
    const stepAt = new THREE.Vector3()
    let lastStep = -1
    let lastEvent = -10
    let stride = 0
    const dusty = /dirt|sand|gravel|path|dust|soil|desert|road|trail|dry/
    const footBone = (side: 'left' | 'right' | null): string | null => {
      if (!side || !entity.model) return null
      const want = side === 'left' ? /foot.?l|foot_l|left.?foot|l.?foot/i : /foot.?r|foot_r|right.?foot|r.?foot/i
      return entity.model.bones.find((b) => want.test(b)) ?? null
    }
    const puff = (side: 'left' | 'right' | null) => {
      if (!params.footstepDust || !character.grounded || velocity.lengthSq() < 1.5 || game.time.elapsed - lastStep < 0.12) return
      const terrain = game.terrain
      if (!terrain) return
      const bone = footBone(side)
      if (!(bone && entity.model?.boneWorldPosition(bone, stepAt))) entity.getWorldPosition(stepAt)
      const layer = terrain.layerAt(stepAt.x, stepAt.z).toLowerCase()
      const snow = layer.includes('snow')
      if (!snow && !dusty.test(layer)) return
      if (terrain.isUnderwater(stepAt)) return
      lastStep = game.time.elapsed
      stepAt.y = terrain.heightAt(stepAt.x, stepAt.z)
      const fast = velocity.length() > params.runSpeed * 1.2
      game.effects.spawn(snow ? 'snow-puff' : 'footstep-dust', stepAt, { size: snow ? 0.45 : fast ? 1.25 : 1, amount: fast ? 1.3 : 1, light: false })
    }
    // Step sounds (scenes with automatic sound): the ground under the foot picks the sound (game.sound.footstep).
    const soundAt = new THREE.Vector3()
    let lastSound = -1
    let soundStride = 0
    const stepSound = (side: 'left' | 'right' | null) => {
      if (!params.footsteps || !game.sound.automatic || !character.grounded) return
      const speed = Math.hypot(velocity.x, velocity.z)
      if (speed < 0.5 || game.time.elapsed - lastSound < 0.16) return
      lastSound = game.time.elapsed
      const bone = footBone(side)
      if (!(bone && entity.model?.boneWorldPosition(bone, soundAt))) entity.getWorldPosition(soundAt)
      const loud = crouching ? 0.4 : speed > params.runSpeed * 1.2 ? 1.15 : speed < params.runSpeed * 0.5 ? 0.65 : 0.9
      game.sound.footstep(soundAt, { volume: loud * params.stepVolume, by: entity })
    }
    if (entity.model) {
      entity.model.on('footstep', (event) => {
        lastEvent = game.time.elapsed
        puff(event.foot)
        stepSound(event.foot)
      })
    }
    /** Without footstep events (no animated model): a puff and a step every stride. */
    const strideDust = (dt: number) => {
      if (game.time.elapsed - lastEvent < 1.5 || !character.grounded) return
      const moved = Math.hypot(velocity.x, velocity.z) * dt
      stride += moved
      soundStride += moved
      if (stride >= 0.8) {
        stride = 0
        puff(null)
      }
      // A step is longer the faster it runs.
      if (soundStride >= 0.55 + 0.12 * Math.hypot(velocity.x, velocity.z)) {
        soundStride = 0
        stepSound(null)
      }
    }
    /** Jumping and landing make a sound too (a landing in water splashes). */
    let airborne = 0
    let fallSpeed = 0
    const jumpSound = () => {
      if (params.footsteps && game.sound.automatic) game.sound.play('jump', { at: entity, volume: 0.8 * params.stepVolume })
    }
    const landing = (dt: number) => {
      if (!character.grounded) {
        airborne += dt
        fallSpeed = Math.max(fallSpeed, -velocity.y)
        return
      }
      if (airborne > 0.28 && params.footsteps && game.sound.automatic) {
        entity.getWorldPosition(soundAt)
        const hard = Math.min(1.3, 0.45 + fallSpeed / 14)
        const surface = game.sound.surfaceAt(soundAt)
        if (surface === 'water') game.sound.play('splash', { at: soundAt, volume: hard * 0.7 * params.stepVolume })
        else {
          game.sound.play('land', { at: soundAt, volume: hard * params.stepVolume })
          game.sound.footstep(soundAt, { volume: hard * 0.8 * params.stepVolume, by: entity })
        }
      }
      airborne = 0
      fallSpeed = 0
    }

    // The facing, kept here: Euler angles read back from physics may come out as (180°, y, 180°).
    let yaw = Math.atan2(-entity.getForward(rollDir).x, -rollDir.z)
    /** Turns the entity toward a yaw (radians) at the turn speed. */
    const turnTo = (target: number, dt: number, rate = params.turnSpeed) => {
      const delta = Math.atan2(Math.sin(target - yaw), Math.cos(target - yaw))
      const max = THREE.MathUtils.degToRad(rate) * dt
      yaw += THREE.MathUtils.clamp(delta, -max, max)
      entity.rotation.set(0, yaw, 0)
    }

    /** Back at the last checkpoint (or where it started), standing still. */
    const respawn = () => {
      const back = checkpointOf(game)
      const at = back ?? startAt
      if (entity.body) entity.body.teleport(at, back ? undefined : startTurn)
      else entity.position.copy(at)
      if (!back) yaw = Math.atan2(-entity.getForward(rollDir).x, -rollDir.z)
      velocity.set(0, 0, 0)
      rolling = 0
      jumping = false
      sinceGround = 0
      fall.reset()
      fire(game, entity, 'respawn')
      game.events.emit('player-respawned', { entity })
    }

    return {
      /** Moved or turned by hand (the editor's paused game): it comes back there, facing that way, standing still. */
      edited(change) {
        if (!change.transform) return
        entity.getWorldPosition(startAt)
        entity.getWorldQuaternion(startTurn)
        yaw = Math.atan2(-entity.getForward(rollDir).x, -rollDir.z)
        velocity.set(0, 0, 0)
        fall.reset()
      },
      /** The velocity the character moves with (m/s, world space). */
      velocity,
      /** Puts it back at the last checkpoint (or where it started). Falling off the world does this by itself. */
      respawn,
      /** Stops reading the player's input (cutscenes, menus); the character still falls and animates. */
      setInputEnabled(enabled: boolean) {
        inputEnabled = enabled
        if (!enabled) actions.cancel()
      },
      /** Its fighting: `state`, `attack()`, `shoot()` (see engine_reference "gameplay"). */
      actions,
      freeze() {
        inputEnabled = false
        actions.cancel()
      },
      unfreeze() {
        inputEnabled = true
      },
      start() {
        listen()
      },

      update() {
        const input = game.input
        const anim = animator()
        // Buttons are read every frame so no press is missed (jumping works without an animated model too).
        if (inputEnabled && !anim?.dead && input.pressed('jump')) sinceJumpPress = 0
        // Using things in front (doors, chests, signs, levers, people): a prompt, and the button.
        let used = false
        if (params.interactAction && inputEnabled && !anim?.dead && !healthOf(entity)?.defeated && !gameplayUI(game).dialogOpen) {
          entity.getWorldPosition(useFrom).y += 0.9
          useDir.set(0, 0, -1).applyQuaternion(entity.getWorldQuaternion(useTurn)).setY(0)
          const thing = usableInFront(game, entity, useFrom, useDir, 1.6)
          const uses = usableOf(thing, entity)
          const text = uses.find((u) => u.text)?.text
          if (text) {
            gameplayUI(game).prompt(text, params.interactAction)
            gameplayUI(game).tick()
          }
          if (input.pressed(params.interactAction)) {
            for (const u of uses) u.api.interact(entity)
            game.events.emit('interact', { entity, target: thing })
            used = true
          }
        }
        if (!anim || !inputEnabled || anim.dead || healthOf(entity)?.defeated || gameplayUI(game).dialogOpen) return
        if (used) anim.do('interact')
        if (params.dodgeAction && input.pressed(params.dodgeAction) && character.grounded && rolling <= 0 && anim.do('roll')) {
          actions.cancel()
          healthOf(entity)?.makeSafe(params.rollSafe)
          // Dodge where the stick points (or straight ahead), facing it at once.
          rollDir.copy(wanted).setY(0)
          if (rollDir.lengthSq() < 1e-4) entity.getForward(rollDir).setY(0)
          rollDir.normalize()
          yaw = Math.atan2(-rollDir.x, -rollDir.z)
          entity.rotation.set(0, yaw, 0)
          rolling = 1
        }
        crouching = !!params.crouchAction && input.down(params.crouchAction)
      },

      fixedUpdate(dt) {
        const input = game.input
        const anim = animator()
        listen()
        const dead = (anim?.dead ?? false) || !!healthOf(entity)?.defeated
        // Swings and shots: each swing of the combo plays the animator's next attack.
        const fighting = inputEnabled && !dead && rolling <= 0 && !gameplayUI(game).dialogOpen
        if (fighting && params.attackAction && params.attack !== 'none' && params.attack !== 'ranged' && input.pressed(params.attackAction)) actions.attack()
        if (fighting && (params.attack === 'ranged' || params.attack === 'both')) {
          const shootWith = params.attack === 'both' ? params.shootAction : params.attackAction
          if (shootWith && input.pressed(shootWith)) actions.shoot()
        }
        actions.setBlocking(fighting && params.block && !actions.combo.attacking && !!params.blockAction && input.down(params.blockAction))
        // The guard pose (a "block" clip, such as Sword_Block) held while blocking.
        anim?.hold('block', actions.blocking)
        actions.step(dt, wanted, false)
        for (const e of actions.events) {
          if (e.kind === 'swing') anim?.do('attack', { speed: Math.max(0.5, Math.min(2, 0.5 / Math.max(0.1, params.swingTime))) })
          if (e.kind === 'shoot') anim?.do('cast')
        }
        if (actions.state === 'attack' && !anim) {
          // Without an animated model the swing still steps forward a little.
        }

        // Camera-relative directions on the ground.
        game.camera.getWorldDirection(forward)
        forward.y = 0
        if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1)
        forward.normalize()
        right.crossVectors(forward, UP)
        const move = inputEnabled && !dead ? input.move : null
        wanted.set(0, 0, 0)
        if (move) wanted.copy(right).multiplyScalar(move.x).addScaledVector(forward, move.y)
        const amount = Math.min(1, wanted.length())

        // Target speed: run, sprint or sneak, scaled by how far the stick is pushed.
        const sprinting = inputEnabled && input.down('sprint') && !crouching
        const top = crouching ? params.crouchSpeed : sprinting ? params.sprintSpeed : params.runSpeed
        const locked = anim?.locked ?? false
        sinceGround = character.grounded ? 0 : sinceGround + dt
        sinceJumpPress += dt

        if (rolling > 0 && anim && anim.action === 'roll') {
          // A dodge carries the character along its direction (or by the clip's own root motion).
          const motion = entity.model!.rootMotion(root)
          if (motion.lengthSq() > 1e-8) velocity.set(motion.x / dt, velocity.y, motion.z / dt)
          else {
            const speed = params.rollDistance / Math.max(0.3, entity.model!.layer('action').duration)
            velocity.x = rollDir.x * speed
            velocity.z = rollDir.z * speed
          }
        } else {
          rolling = 0
          if (!locked && amount > 0.01) wanted.multiplyScalar(top)
          else wanted.set(0, 0, 0)
          const accel = params.acceleration * (character.grounded ? 1 : params.airControl)
          // Move the horizontal velocity toward the wanted one.
          const dx = wanted.x - velocity.x
          const dz = wanted.z - velocity.z
          const change = Math.hypot(dx, dz)
          const step = Math.min(change, accel * dt)
          if (change > 1e-6) {
            velocity.x += (dx / change) * step
            velocity.z += (dz / change) * step
          }
        }

        // Jump: on the ground, or just after leaving it; pressed now or just before landing.
        const canJump = !dead && !locked && inputEnabled && sinceGround <= params.coyoteTime && !jumping
        if (canJump && sinceJumpPress <= Math.max(params.jumpBuffer, dt)) {
          velocity.y = Math.sqrt(2 * params.gravity * params.jumpHeight)
          jumping = true
          sinceJumpPress = Infinity
          sinceGround = params.coyoteTime + 1
          anim?.jump()
          jumpSound()
        } else if (character.grounded && velocity.y <= 0) {
          velocity.y = 0
          jumping = false
        } else velocity.y -= params.gravity * dt
        if (velocity.y > 0 && character.velocity.y <= 0 && !character.grounded && !jumping) velocity.y = 0 // bumped a ceiling

        character.move(velocity, dt)
        if (character.grounded && velocity.y < 0) velocity.y = 0
        if (jumping && character.grounded && velocity.y <= 0) jumping = false
        if (fall.check(character.grounded, params.fallRespawn, dt)) {
          // A fall costs a life with Game rules (its last: game over, shown once it is back).
          playerFell(game, entity)
          return respawn()
        }
        // Fell through the ground (a glitch): put back on top, without its fall speed.
        if (fall.takeRescued()) velocity.set(0, 0, 0)

        // Face the movement, or the camera when strafing.
        if (!locked && !dead) {
          if (params.faceCamera) turnTo(Math.atan2(-forward.x, -forward.z), dt)
          else if (wanted.lengthSq() > 0.01) turnTo(Math.atan2(-wanted.x, -wanted.z), dt)
        }

        // Tell the animator what the body does (it picks and blends the clips).
        strideDust(dt)
        landing(dt)
        if (anim) {
          const achieved = character.velocity
          root.set(achieved.x, 0, achieved.z)
          anim.move(root)
          anim.grounded = character.grounded
          anim.verticalSpeed = velocity.y
          anim.crouching = crouching
        }
      },
    }
  },
})
