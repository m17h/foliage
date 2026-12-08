import * as THREE from 'three'
import { defineBehavior, checkpointOf, FallGuard, fire, playerFell } from 'engine'

/**
 * A first-person character: "look" turns the head (the mouse after clicking
 * the game, the right stick), "move" walks where it looks, "sprint" runs,
 * "jump" jumps, "primary" attacks (the arms show it when the model has an
 * attack). The view bobs in step with the walk. Put it on the player with a
 * solid collider; the scene's camera rides at eye height (or choose one).
 * Falling off the world (nothing below) brings it back at the last
 * checkpoint, or where it started.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'FirstPersonCharacter',
  description: 'Walk, look around and jump through the character’s own eyes.',
  category: 'Characters',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  events: [{ name: 'respawn', label: 'Comes back after a fall' }],
  actions: [{ name: 'respawn', label: 'Start over' }],
  params: {
    walkSpeed: { type: 'number', default: 4, min: 0.5, max: 20, step: 0.1, unit: 'm/s', label: 'Walk speed' },
    sprintSpeed: { type: 'number', default: 7, min: 0.5, max: 30, step: 0.1, unit: 'm/s', label: 'Sprint speed' },
    jumpHeight: { type: 'number', default: 1, min: 0, max: 6, step: 0.05, unit: 'm', label: 'Jump height' },
    sensitivity: { type: 'number', default: 0.12, min: 0.02, max: 1, step: 0.01, unit: '°/px', label: 'Look speed', description: 'How far the view turns per pixel of mouse (or stick) movement.' },
    camera: { type: 'entity', label: 'Camera', description: 'The camera to look through (empty: the scene’s camera).', group: 'More', auto: { component: 'camera' } },
    eyeHeight: { type: 'number', default: 1.65, min: 0.2, max: 4, step: 0.01, unit: 'm', label: 'Eye height', description: 'How high above the feet the eyes are.', group: 'More' },
    headBob: { type: 'number', default: 0.04, min: 0, max: 0.2, step: 0.005, unit: 'm', label: 'Head bob', description: 'How much the view moves with each step (0 keeps it still).', group: 'More' },
    stepLength: { type: 'number', default: 0.8, min: 0.2, max: 3, step: 0.05, unit: 'm', label: 'Step length', description: 'Distance per step, for the bob (the walk animation’s own steps are used when there is one).', group: 'More' },
    acceleration: { type: 'number', default: 50, min: 1, max: 200, step: 1, unit: 'm/s²', label: 'Acceleration', group: 'More' },
    gravity: { type: 'number', default: 22, min: 1, max: 80, step: 0.5, unit: 'm/s²', label: 'Gravity', group: 'More' },
    slipAround: { type: 'number', default: 0.9, min: 0, max: 2, step: 0.05, unit: 'm', zero: 'Never', label: 'Slip round obstacles', description: 'Running nearly head-on into something a sidestep this wide clears (a post, a crate, a door frame), it slips round it instead of stopping dead. Walls and corners still stop it. 0: never.', group: 'More' },
    standOnCharacters: { type: 'boolean', default: false, label: 'Stand on characters', description: 'Lets it stand and jump on other characters’ heads. Off, it slides off them (enemies pressed against a wall can’t be climbed like a ladder).', group: 'More' },
    fallRespawn: { type: 'number', default: 8, min: 0, max: 500, step: 0.5, unit: 'm', zero: 'Never', label: 'Respawn after a fall of', description: 'Falling this far off the world (off an edge, with no ground below) brings it back at the last checkpoint, or where it started. 0: never.', group: 'More' },
    hideHead: { type: 'boolean', default: true, label: 'Hide own head', description: 'Hides the model’s head so it does not block the view.', group: 'More' },
    attackAction: { type: 'action', kind: 'button', default: 'primary', label: 'Attack with', group: 'More' },
    footsteps: { type: 'boolean', default: true, label: 'Step sounds', description: 'Steps, jumps and landings make sounds that match the ground in scenes whose sound is automatic.', group: 'More' },
    stepVolume: { type: 'number', default: 1, min: 0, max: 2, step: 0.05, label: 'Step volume', description: 'How loud the steps, jumps and landings are.', group: 'More' },
  },

  setup({ entity, params, game }) {
    if (!entity.collider) {
      console.warn(`FirstPersonCharacter: "${entity.name}" needs Collision to walk on things: in the inspector, Add, then Collision (a capsule fits a character).`)
      return {}
    }
    const DEG = THREE.MathUtils.DEG2RAD
    const character = game.physics.addCharacter(entity, { stepHeight: 0.35, maxSlope: 50 * DEG, slipAround: params.slipAround, standOnCharacters: params.standOnCharacters })
    const velocity = new THREE.Vector3()
    const wanted = new THREE.Vector3()
    const forward = new THREE.Vector3()
    const right = new THREE.Vector3()
    const flat = new THREE.Vector3()
    const eye = new THREE.Vector3()
    const look = new THREE.Euler(0, 0, 0, 'YXZ')
    const turn = new THREE.Quaternion()
    const parentTurn = new THREE.Quaternion()
    let pitch = 0
    // The facing, kept here: Euler angles read back from physics may come out as (180°, y, 180°).
    let yaw = Math.atan2(-entity.getForward(forward).x, -forward.z)
    let bob = 0
    // Step sounds land with the bob: one each time it reaches the bottom (scenes with automatic sound).
    const feet = new THREE.Vector3()
    let lastStep = 0
    let airborne = 0
    const sounds = () => params.footsteps && game.sound.automatic

    // Footsteps of the walk animation keep the bob in step with the feet: a step lands at the bottom of the bob.
    if (entity.model) entity.model.on('footstep', () => (bob += (Math.round(bob / Math.PI) * Math.PI - bob) * 0.5))

    // Where it comes back after falling off the world (no checkpoint reached).
    const startAt = entity.getWorldPosition(new THREE.Vector3())
    let startYaw = yaw
    const fall = new FallGuard(game, entity)
    /** Back at the last checkpoint (or where it started), standing still. */
    const respawn = () => {
      const back = checkpointOf(game)
      if (entity.body) entity.body.teleport(back ?? startAt)
      else entity.position.copy(back ?? startAt)
      if (!back) {
        yaw = startYaw
        pitch = 0
        entity.rotation.set(0, yaw, 0)
      }
      velocity.set(0, 0, 0)
      fall.reset()
      fire(game, entity, 'respawn')
      game.events.emit('player-respawned', { entity })
    }

    return {
      /** Moved or turned by hand (the editor's paused game): it comes back there, looking that way, standing still. */
      edited(change) {
        if (!change.transform) return
        entity.getWorldPosition(startAt)
        const forward = entity.getForward(new THREE.Vector3())
        yaw = Math.atan2(-forward.x, -forward.z)
        startYaw = yaw
        velocity.set(0, 0, 0)
        fall.reset()
      },
      /** Puts it back at the last checkpoint (or where it started). Falling off the world does this by itself. */
      respawn,
      update() {
        const input = game.input
        if (input.pressed('Mouse0') && !input.pointerLocked) input.lockPointer()
        yaw -= input.look.x * params.sensitivity * DEG
        entity.rotation.set(0, yaw, 0)
        pitch = THREE.MathUtils.clamp(pitch - input.look.y * params.sensitivity * DEG, -85 * DEG, 85 * DEG)
        if (params.attackAction && input.pressed(params.attackAction)) entity.model?.animator.do('attack', { body: 'upper' })
      },

      fixedUpdate(dt) {
        const input = game.input
        entity.getForward(forward).setY(0).normalize()
        right.crossVectors(forward, THREE.Object3D.DEFAULT_UP)
        const top = input.down('sprint') ? params.sprintSpeed : params.walkSpeed
        wanted.copy(right).multiplyScalar(input.move.x).addScaledVector(forward, input.move.y)
        if (wanted.lengthSq() > 1) wanted.normalize()
        wanted.multiplyScalar(top)
        const dx = wanted.x - velocity.x
        const dz = wanted.z - velocity.z
        const change = Math.hypot(dx, dz)
        const step = Math.min(change, params.acceleration * (character.grounded ? 1 : 0.3) * dt)
        if (change > 1e-6) {
          velocity.x += (dx / change) * step
          velocity.z += (dz / change) * step
        }
        if (character.grounded && input.pressed('jump')) {
          velocity.y = Math.sqrt(2 * params.gravity * params.jumpHeight)
          entity.model?.animator.jump()
          if (sounds()) game.sound.play('jump', { at: entity, volume: 0.7 * params.stepVolume })
        } else if (character.grounded && velocity.y <= 0) velocity.y = 0
        else velocity.y -= params.gravity * dt
        const falling = -velocity.y
        character.move(velocity, dt)
        if (fall.check(character.grounded, params.fallRespawn, dt)) {
          // A fall costs a life with Game rules (its last: game over, shown once it is back).
          playerFell(game, entity)
          return respawn()
        }
        // Fell through the ground (a glitch): put back on top, without its fall speed.
        if (fall.takeRescued()) velocity.set(0, 0, 0)
        if (!character.grounded) airborne += dt
        else {
          if (airborne > 0.28 && sounds()) {
            entity.getWorldPosition(feet)
            const hard = Math.min(1.3, 0.45 + falling / 14)
            game.sound.play('land', { at: feet, volume: hard * params.stepVolume })
            game.sound.footstep(feet, { volume: hard * 0.8 * params.stepVolume, by: entity })
          }
          airborne = 0
        }
        const anim = entity.model?.animator
        if (anim) {
          flat.set(character.velocity.x, 0, character.velocity.z)
          anim.move(flat)
          anim.grounded = character.grounded
          anim.verticalSpeed = velocity.y
        }
      },

      lateUpdate(dt) {
        // Animations set the head's pose every frame: hide it after them.
        if (params.hideHead && entity.model?.ready) entity.model.bone('Head')?.scale.setScalar(0.001)
        const speed = Math.hypot(character.velocity.x, character.velocity.z)
        // Bob: one up-and-down per step.
        if (character.grounded) bob += (speed / Math.max(0.2, params.stepLength)) * Math.PI * dt
        const steps = Math.floor(bob / Math.PI)
        if (steps !== lastStep) {
          lastStep = steps
          if (character.grounded && speed > 0.5 && sounds()) {
            entity.getWorldPosition(feet)
            game.sound.footstep(feet, { volume: (speed > params.walkSpeed * 1.2 ? 1.1 : 0.85) * params.stepVolume, by: entity })
          }
        }
        const amount = character.grounded ? Math.min(1, speed / params.walkSpeed) * params.headBob : 0
        entity.getWorldPosition(eye)
        eye.y += params.eyeHeight + Math.abs(Math.sin(bob)) * amount - amount * 0.5
        look.set(pitch, yaw, 0)
        turn.setFromEuler(look)
        // The chosen camera entity, or the one the game renders through (its entity when it has one).
        const shown = game.camera
        const object = params.camera && !params.camera.destroyed ? params.camera.object3D : shown.parent?.userData.entityId ? shown.parent : shown
        const parent = object.parent
        if (parent) {
          parent.updateWorldMatrix(true, false)
          parent.worldToLocal(eye)
          parent.getWorldQuaternion(parentTurn).invert()
          turn.premultiply(parentTurn)
        }
        object.position.copy(eye)
        object.quaternion.copy(turn)
      },
    }
  },
})
