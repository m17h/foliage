import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * A third-person character, ready to play: "move" runs relative to the
 * camera, "sprint" runs faster, "jump" jumps (with a little grace after
 * running off a ledge and before landing), "primary" attacks, "dodge"
 * rolls out of the way, "crouch" sneaks. The model animates by itself
 * through its character animator (entity.model.animator): idle, walk, run,
 * sprint, jump, fall, land, attacks on the upper body while running,
 * dodges, hits.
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
  needs: { body: { kind: 'kinematic' }, collider: {} },
  params: {
    runSpeed: { type: 'number', default: 5, min: 0.5, max: 20, step: 0.1, unit: 'm/s', label: 'Run speed', description: 'How fast the character runs with the stick or keys pushed all the way.' },
    sprintSpeed: { type: 'number', default: 8, min: 0.5, max: 30, step: 0.1, unit: 'm/s', label: 'Sprint speed', description: 'How fast it runs while sprint is held.' },
    jumpHeight: { type: 'number', default: 1.2, min: 0, max: 6, step: 0.05, unit: 'm', label: 'Jump height', description: 'How high a jump goes.' },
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
    faceCamera: { type: 'boolean', default: false, label: 'Strafe', description: 'Always face where the camera looks and step sideways (lock-on style) instead of turning toward the movement.', group: 'More' },
    attackAction: { type: 'action', kind: 'button', default: 'primary', label: 'Attack with', group: 'More' },
    dodgeAction: { type: 'action', kind: 'button', default: 'dodge', label: 'Dodge with', group: 'More' },
    interactAction: { type: 'action', kind: 'button', default: 'interact', label: 'Use with', group: 'More' },
    crouchAction: { type: 'action', kind: 'button', default: 'crouch', label: 'Crouch with', description: 'Held to crouch and sneak.', group: 'More' },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`ThirdPersonCharacter: "${entity.name}" needs Collision to walk on things: in the inspector, Add, then Collision (a capsule fits a character).`)
      return {}
    }
    const character = game.physics.addCharacter(entity, { stepHeight: params.stepHeight, maxSlope: THREE.MathUtils.degToRad(params.maxSlope) })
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
    let crouching = false

    const animator = () => entity.model?.animator ?? null

    // The facing, kept here: Euler angles read back from physics may come out as (180°, y, 180°).
    let yaw = Math.atan2(-entity.getForward(rollDir).x, -rollDir.z)
    /** Turns the entity toward a yaw (radians) at the turn speed. */
    const turnTo = (target: number, dt: number, rate = params.turnSpeed) => {
      const delta = Math.atan2(Math.sin(target - yaw), Math.cos(target - yaw))
      const max = THREE.MathUtils.degToRad(rate) * dt
      yaw += THREE.MathUtils.clamp(delta, -max, max)
      entity.rotation.set(0, yaw, 0)
    }

    return {
      /** The velocity the character moves with (m/s, world space). */
      velocity,
      /** Stops reading the player's input (cutscenes, menus); the character still falls and animates. */
      setInputEnabled(enabled: boolean) {
        inputEnabled = enabled
      },

      update() {
        const input = game.input
        const anim = animator()
        if (!anim || !inputEnabled || anim.dead) return
        // Buttons are read every frame so no press is missed.
        if (input.pressed('jump')) sinceJumpPress = 0
        if (params.attackAction && input.pressed(params.attackAction)) anim.do('attack')
        if (params.interactAction && input.pressed(params.interactAction)) anim.do('interact')
        if (params.dodgeAction && input.pressed(params.dodgeAction) && character.grounded && rolling <= 0 && anim.do('roll')) {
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
        const dead = anim?.dead ?? false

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
        } else if (character.grounded && velocity.y <= 0) {
          velocity.y = 0
          jumping = false
        } else velocity.y -= params.gravity * dt
        if (velocity.y > 0 && character.velocity.y <= 0 && !character.grounded && !jumping) velocity.y = 0 // bumped a ceiling

        character.move(velocity, dt)
        if (character.grounded && velocity.y < 0) velocity.y = 0
        if (jumping && character.grounded && velocity.y <= 0) jumping = false

        // Face the movement, or the camera when strafing.
        if (!locked && !dead) {
          if (params.faceCamera) turnTo(Math.atan2(-forward.x, -forward.z), dt)
          else if (wanted.lengthSq() > 0.01) turnTo(Math.atan2(-wanted.x, -wanted.z), dt)
        }

        // Tell the animator what the body does (it picks and blends the clips).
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
