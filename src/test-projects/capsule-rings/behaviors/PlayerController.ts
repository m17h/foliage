import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * Third-person movement: the "move" action (WASD, arrow keys, left stick)
 * moves the character relative to the camera, "jump" jumps and "sprint" runs
 * faster. Which keys and buttons those are is set in controls.json (the
 * Controls screen), never here. The entity needs a kinematic body and a solid
 * collider (a capsule works best). The controls hint at the bottom of the
 * screen is in the HUD document (ui/hud.ui.json): its "keys" nodes show the
 * key or button the player has for each action, on the device in use.
 */
export default defineBehavior({
  name: 'PlayerController',
  description: 'Lets the player run and jump around. Movement follows the camera direction.',
  params: {
    moveSpeed: { type: 'number', default: 5, min: 0, max: 15, step: 0.1, unit: 'm/s', label: 'Run speed', description: 'How fast the character runs.' },
    sprintMultiplier: {
      type: 'number',
      default: 1.6,
      min: 1,
      max: 3,
      step: 0.05,
      unit: '×',
      label: 'Sprint boost',
      description: 'Run speed is multiplied by this while sprinting.',
    },
    jumpHeight: { type: 'number', default: 1.2, min: 0, max: 5, step: 0.05, unit: 'm', label: 'Jump height', description: 'How high a jump goes.' },
    gravity: {
      type: 'number',
      default: 20,
      min: 1,
      max: 60,
      step: 0.5,
      unit: 'm/s²',
      label: 'Gravity',
      description: 'How strongly the character is pulled down. Higher feels snappier, lower feels floaty.',
    },
    turnSpeed: { type: 'number', default: 720, min: 90, max: 2000, step: 10, unit: '°/s', label: 'Turn speed', description: 'How quickly the character turns to face where it runs.' },
  },

  setup({ entity, params, game }) {
    const character = game.physics.addCharacter(entity, { stepHeight: 0.35, maxSlope: THREE.MathUtils.degToRad(50) })
    const velocity = new THREE.Vector3() // m/s, kept between steps for jumping and falling
    const forward = new THREE.Vector3()
    const right = new THREE.Vector3()
    const UP = new THREE.Vector3(0, 1, 0)

    return {
      fixedUpdate(dt) {
        const input = game.input

        // Camera-relative directions on the ground plane.
        game.camera.getWorldDirection(forward)
        forward.y = 0
        if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1)
        forward.normalize()
        right.crossVectors(forward, UP)

        // Horizontal velocity from the movement input (x = right, y = forward).
        const speed = params.moveSpeed * (input.down('sprint') ? params.sprintMultiplier : 1)
        velocity.x = (right.x * input.move.x + forward.x * input.move.y) * speed
        velocity.z = (right.z * input.move.x + forward.z * input.move.y) * speed

        // Vertical velocity: jump when on the ground, otherwise fall.
        if (character.grounded && input.pressed('jump')) velocity.y = Math.sqrt(2 * params.gravity * params.jumpHeight)
        // On the ground, ground snapping (on by default) keeps the character on slopes and steps;
        // pushing it into the ground instead makes it stall for a step now and then.
        else if (character.grounded) velocity.y = 0
        else velocity.y -= params.gravity * dt
        if (velocity.y > 0 && character.velocity.y <= 0 && !character.grounded) velocity.y = 0 // bumped a ceiling

        character.move(velocity, dt)

        // Turn to face the running direction (-Z is the entity's forward).
        if (input.move.lengthSq() > 0.01) {
          const targetYaw = Math.atan2(-velocity.x, -velocity.z)
          const delta = Math.atan2(Math.sin(targetYaw - entity.rotation.y), Math.cos(targetYaw - entity.rotation.y))
          const maxTurn = THREE.MathUtils.degToRad(params.turnSpeed) * dt
          entity.rotation.y += THREE.MathUtils.clamp(delta, -maxTurn, maxTurn)
        }
      },
    }
  },
})
