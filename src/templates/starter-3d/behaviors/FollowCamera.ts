import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * Third-person camera: orbits around a target with the "look" action (the
 * mouse after clicking the game, Esc releases it; the right stick), zooms
 * with the wheel, and moves closer when a wall is in the way. Put it on the
 * entity that has the camera component.
 */
export default defineBehavior({
  name: 'FollowCamera',
  description: 'Follows a character from behind. Move the mouse to look around, scroll to zoom.',
  params: {
    target: { type: 'entity', label: 'Follow', description: 'The entity the camera follows.' },
    distance: { type: 'number', default: 6, min: 1, max: 30, step: 0.1, unit: 'm', label: 'Distance', description: 'How far behind the target the camera stays.' },
    lookHeight: { type: 'number', default: 1.2, min: 0, max: 5, step: 0.05, unit: 'm', label: 'Look height', description: 'How far above the target the camera aims.' },
    sensitivity: { type: 'number', default: 0.15, min: 0.02, max: 1, step: 0.01, unit: '°/px', label: 'Turn speed', description: 'How far the camera turns per pixel of mouse (or stick) movement.' },
    smoothing: {
      type: 'number',
      default: 12,
      min: 1,
      max: 30,
      step: 0.5,
      label: 'Follow sharpness',
      description: 'Higher values follow the target more tightly; lower values lag behind smoothly.',
    },
    avoidWalls: { type: 'boolean', default: true, label: 'Avoid walls', description: 'Moves the camera closer when something blocks the view of the target.' },
  },

  setup({ entity, params, game }) {
    const DEG = THREE.MathUtils.DEG2RAD
    const focus = new THREE.Vector3() // smoothed point the camera looks at
    const wanted = new THREE.Vector3()
    const offset = new THREE.Vector3()
    let yaw = 0 // radians around the world Y axis
    let pitch = 0.3 // radians, positive looks down at the target
    let zoom = 1

    return {
      start() {
        // Begin from wherever the camera was placed in the scene.
        const target = params.target
        if (!target) return console.warn('FollowCamera: choose an entity to follow in the "Follow" parameter.')
        target.getWorldPosition(focus).y += params.lookHeight
        offset.subVectors(entity.getWorldPosition(wanted), focus)
        yaw = Math.atan2(offset.x, offset.z)
        pitch = Math.atan2(offset.y, Math.hypot(offset.x, offset.z))
      },

      lateUpdate(dt) {
        const target = params.target
        if (!target) return
        const input = game.input

        // Click to capture the mouse for looking around (a raw code: this is about the mouse itself).
        if (input.pressed('Mouse0') && !input.pointerLocked) input.lockPointer()

        // look is screen pixels (y down) from the mouse or right stick; invert up/down is a player setting in controls.json.
        yaw -= input.look.x * params.sensitivity * DEG
        pitch += input.look.y * params.sensitivity * DEG
        pitch = THREE.MathUtils.clamp(pitch, -20 * DEG, 75 * DEG)
        zoom = THREE.MathUtils.clamp(zoom * Math.exp(input.wheel * 0.001), 0.3, 3)

        // Smoothly follow a point above the target.
        target.getWorldPosition(wanted).y += params.lookHeight
        focus.lerp(wanted, 1 - Math.exp(-params.smoothing * dt))

        // Place the camera on a sphere around the focus point.
        let distance = params.distance * zoom
        offset.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
        if (params.avoidWalls) {
          const hit = game.physics.raycast(focus, offset, distance, { exclude: target })
          if (hit) distance = Math.max(0.3, hit.distance - 0.2)
        }
        entity.position.copy(focus).addScaledVector(offset, distance)
        entity.lookAt(focus)
      },
    }
  },
})
