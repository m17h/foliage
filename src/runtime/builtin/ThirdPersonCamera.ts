import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * A camera that follows a character from behind: "look" turns it around
 * (the mouse after clicking the game, Esc releases it; the right stick), the
 * wheel zooms, and it moves in front of walls instead of looking through
 * them. Put it on the entity with the camera component. Without a target it
 * follows the first ThirdPersonCharacter of the scene.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'ThirdPersonCamera',
  description: 'Follows a character from behind. Move the mouse to look around, scroll to zoom.',
  params: {
    target: { type: 'entity', label: 'Follow', description: 'The character to follow (empty: the player character).', auto: { behaviors: ['ThirdPersonCharacter'], tag: 'player' } },
    distance: { type: 'number', default: 5, min: 1, max: 30, step: 0.1, unit: 'm', label: 'Distance', description: 'How far behind the character the camera stays.' },
    lookHeight: { type: 'number', default: 1.5, min: 0, max: 5, step: 0.05, unit: 'm', label: 'Look height', description: 'How far above the character’s feet the camera aims.' },
    sensitivity: { type: 'number', default: 0.15, min: 0.02, max: 1, step: 0.01, unit: '°/px', label: 'Turn speed', description: 'How far the camera turns per pixel of mouse (or stick) movement.', group: 'More' },
    smoothing: { type: 'number', default: 14, min: 1, max: 40, step: 0.5, label: 'Follow sharpness', description: 'Higher follows the character tightly; lower lags behind smoothly.', group: 'More' },
    shoulder: { type: 'number', default: 0, min: -2, max: 2, step: 0.05, unit: 'm', label: 'Shoulder offset', description: 'Moves the view to the side (over-the-shoulder).', group: 'More' },
    minPitch: { type: 'number', default: -25, min: -89, max: 0, step: 1, unit: '°', label: 'Lowest angle', description: 'How far below the character the camera may go (negative looks up).', group: 'More' },
    maxPitch: { type: 'number', default: 70, min: 0, max: 89, step: 1, unit: '°', label: 'Highest angle', description: 'How far above the character the camera may go.', group: 'More' },
    zoom: { type: 'boolean', default: true, label: 'Wheel zoom', description: 'Scrolling moves the camera closer or farther.', group: 'More' },
    avoidWalls: { type: 'boolean', default: true, label: 'Avoid walls', description: 'Moves the camera closer when something is between it and the character.', group: 'More' },
    capturePointer: { type: 'boolean', default: true, label: 'Capture the mouse', description: 'A click in the game hides the cursor so the mouse turns the camera (Esc gives it back).', group: 'More' },
  },

  setup({ entity, params, game }) {
    const DEG = THREE.MathUtils.DEG2RAD
    const focus = new THREE.Vector3()
    const wanted = new THREE.Vector3()
    const offset = new THREE.Vector3()
    const side = new THREE.Vector3()
    const eye = new THREE.Vector3()
    let yaw = 0
    let pitch = 0.3
    let zoom = 1
    let shown = 0
    let target = params.target

    const find = () => {
      target = params.target ?? game.findByBehavior('ThirdPersonCharacter')[0] ?? game.findByTag('player')[0] ?? null
      return target
    }

    return {
      start() {
        if (!find()) return console.warn('ThirdPersonCamera: choose the character to follow in "Follow" (or add a ThirdPersonCharacter to the scene).')
        target!.getWorldPosition(focus).y += params.lookHeight
        offset.subVectors(entity.getWorldPosition(wanted), focus)
        yaw = Math.atan2(offset.x, offset.z)
        pitch = THREE.MathUtils.clamp(Math.atan2(offset.y, Math.hypot(offset.x, offset.z)), params.minPitch * DEG, params.maxPitch * DEG)
        // Start behind the character, whichever way it faces (its forward is -Z, so behind is +Z);
        // only the height of the camera's placement is kept.
        const back = new THREE.Vector3(0, 0, 1).applyQuaternion(target!.getWorldQuaternion(new THREE.Quaternion()))
        if (Math.hypot(back.x, back.z) > 0.01) yaw = Math.atan2(back.x, back.z)
        shown = params.distance
      },

      lateUpdate(dt) {
        if ((!target || target.destroyed) && !find()) return
        const input = game.input
        if (params.capturePointer && input.pressed('Mouse0') && !input.pointerLocked) input.lockPointer()
        yaw -= input.look.x * params.sensitivity * DEG
        pitch = THREE.MathUtils.clamp(pitch + input.look.y * params.sensitivity * DEG, params.minPitch * DEG, params.maxPitch * DEG)
        if (params.zoom) zoom = THREE.MathUtils.clamp(zoom * Math.exp(input.wheel * 0.001), 0.3, 3)

        target!.getWorldPosition(wanted).y += params.lookHeight
        focus.lerp(wanted, 1 - Math.exp(-params.smoothing * dt))
        offset.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
        side.set(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(params.shoulder)
        eye.copy(focus).add(side)

        // Walls: come in at once, go back out smoothly.
        let distance = params.distance * zoom
        if (params.avoidWalls) {
          const hit = game.physics.raycast(eye, offset, distance + 0.3, { exclude: target! })
          if (hit) distance = Math.max(0.4, hit.distance - 0.3)
        }
        shown = distance < shown ? distance : shown + (distance - shown) * (1 - Math.exp(-4 * dt))
        entity.position.copy(eye).addScaledVector(offset, shown)
        entity.lookAt(eye)
      },
    }
  },
})
