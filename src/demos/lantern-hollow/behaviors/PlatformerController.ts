import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * Side-view running and jumping. The "move" action runs left and right, the
 * "jump" action jumps. Three tricks make it feel responsive:
 *   - coyote time: you can still jump a moment after running off a ledge
 *   - jump buffering: pressing jump just before landing still jumps
 *   - variable height: letting go of jump early makes a shorter hop
 * The entity needs a kinematic body and a solid collider (a capsule works
 * best), and a sprite sheet with "idle", "run", "jump" and "fall" animations.
 */
export default defineBehavior({
  name: 'PlatformerController',
  description: 'Lets the player run and jump like in a classic platformer, and animates the character.',
  params: {
    runSpeed: { type: 'number', default: 7, min: 1, max: 20, step: 0.1, unit: 'm/s', label: 'Run speed', description: 'Top running speed.', group: 'Running' },
    acceleration: { type: 'number', default: 70, min: 5, max: 200, step: 1, unit: 'm/s²', label: 'Acceleration', description: 'How quickly the character reaches top speed. Lower feels slippery.', group: 'Running' },
    deceleration: { type: 'number', default: 90, min: 5, max: 200, step: 1, unit: 'm/s²', label: 'Stopping', description: 'How quickly the character stops when you let go.', group: 'Running' },
    airControl: { type: 'number', default: 0.7, min: 0, max: 1, step: 0.05, unit: '×', label: 'Air control', description: 'How much you can steer in the air (1 = as on the ground).', group: 'Running' },
    jumpHeight: { type: 'number', default: 3.2, min: 0.5, max: 10, step: 0.1, unit: 'm', label: 'Jump height', description: 'How high a full jump goes.', group: 'Jumping' },
    gravity: { type: 'number', default: 40, min: 5, max: 120, step: 1, unit: 'm/s²', label: 'Gravity', description: 'How strongly the character is pulled down while rising.', group: 'Jumping' },
    fallMultiplier: { type: 'number', default: 1.6, min: 1, max: 4, step: 0.05, unit: '×', label: 'Fall gravity', description: 'Extra gravity while falling, so jumps feel snappy instead of floaty.', group: 'Jumping' },
    jumpCut: { type: 'number', default: 0.45, min: 0, max: 1, step: 0.05, unit: '×', label: 'Short hop', description: 'Upward speed kept when jump is released early. Lower gives more control over jump height.', group: 'Jumping' },
    coyoteTime: { type: 'number', default: 0.1, min: 0, max: 0.3, step: 0.01, unit: 's', label: 'Coyote time', description: 'How long after leaving a ledge you can still jump.', group: 'Jumping' },
    jumpBuffer: { type: 'number', default: 0.12, min: 0, max: 0.3, step: 0.01, unit: 's', label: 'Jump buffer', description: 'How early before landing a jump press still counts.', group: 'Jumping' },
    maxFallSpeed: { type: 'number', default: 20, min: 2, max: 60, step: 0.5, unit: 'm/s', label: 'Max fall speed', description: 'Falling never gets faster than this.', group: 'Jumping' },
    respawnBelow: { type: 'number', default: -12, min: -200, max: 0, step: 0.5, unit: 'm', label: 'Respawn below', description: 'Falling below this height puts the character back at the start.' },
  },

  setup({ entity, params, game }) {
    const character = game.physics.addCharacter(entity, { stepHeight: 0.2, maxSlope: THREE.MathUtils.degToRad(50), snapToGround: 0.2 })
    const velocity = new THREE.Vector3() // m/s, kept between steps
    const start = entity.position.clone()
    let sinceGrounded = Infinity // seconds since the character last stood on ground
    let sinceJumpPressed = Infinity // seconds since jump was pressed
    let jumping = false // rising from a jump (not just walking off a ledge)

    return {
      fixedUpdate(dt) {
        const input = game.input
        sinceGrounded = character.grounded ? 0 : sinceGrounded + dt
        sinceJumpPressed = input.pressed('jump') ? 0 : sinceJumpPressed + dt

        // Run: accelerate towards the wanted speed (less control in the air).
        const wanted = input.move.x * params.runSpeed
        const control = character.grounded ? 1 : params.airControl
        const rate = (Math.abs(wanted) > 0.01 ? params.acceleration : params.deceleration) * control
        const change = wanted - velocity.x
        velocity.x += THREE.MathUtils.clamp(change, -rate * dt, rate * dt)
        // Walls stop horizontal speed.
        if (Math.abs(character.velocity.x) < Math.abs(velocity.x) * 0.5 && Math.abs(velocity.x) > 0.5 && sinceGrounded > 0) velocity.x = character.velocity.x

        // Jump: a buffered press while on the ground, or just after leaving it.
        if (sinceJumpPressed <= params.jumpBuffer && sinceGrounded <= params.coyoteTime && !jumping) {
          velocity.y = Math.sqrt(2 * params.gravity * params.jumpHeight)
          jumping = true
          sinceJumpPressed = Infinity
          sinceGrounded = Infinity
        } else if (character.grounded && velocity.y <= 0) {
          // Ground snapping keeps the character on slopes; pushing it into the ground would make it stutter.
          velocity.y = 0
          jumping = false
        } else {
          // Letting go early cuts the jump short.
          if (jumping && velocity.y > 0 && !input.down('jump')) {
            velocity.y *= params.jumpCut
            jumping = false
          }
          const falling = velocity.y < 0
          velocity.y -= params.gravity * (falling ? params.fallMultiplier : 1) * dt
          velocity.y = Math.max(velocity.y, -params.maxFallSpeed)
        }
        if (velocity.y < 0) jumping = false

        character.move(velocity, dt)
        // Bumped a ceiling: start falling right away.
        if (velocity.y > 0 && character.velocity.y < velocity.y * 0.5) velocity.y = 0

        if (entity.position.y < params.respawnBelow) {
          entity.position.copy(start)
          velocity.set(0, 0, 0)
          game.events.emit('player-respawned')
        }
      },

      update() {
        const sprite = entity.sprite
        if (!sprite) return
        // Face the way the player is pushing (keep facing when standing still).
        if (game.input.move.x < -0.1) sprite.flipX = true
        else if (game.input.move.x > 0.1) sprite.flipX = false

        if (character.grounded && sinceGrounded === 0) {
          const speed = Math.abs(character.velocity.x)
          if (speed > 0.4) {
            sprite.play('run')
            sprite.speed = THREE.MathUtils.clamp(speed / params.runSpeed, 0.5, 1.5) // feet keep up with the ground
          } else {
            sprite.play('idle')
            sprite.speed = 1
          }
        } else {
          sprite.speed = 1
          sprite.play(velocity.y > 0 ? 'jump' : 'fall')
        }
      },

      /** Horizontal speed the character is moving at (m/s, + is right); the camera looks ahead with it. */
      speed: () => character.velocity.x,
    }
  },
})
