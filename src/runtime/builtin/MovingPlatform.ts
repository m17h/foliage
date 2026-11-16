import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * A platform that moves back and forth between where it starts and a point
 * some distance away, easing at the ends and waiting a moment there.
 * Characters standing on it ride along (the engine's 2D characters do this
 * by themselves). Put it on an object with Collision.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'MovingPlatform',
  description: 'Moves back and forth and carries whoever stands on it.',
  category: 'Things',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  params: {
    move: { type: 'vec3', default: [4, 0, 0], label: 'Moves by', description: 'Where it goes from its start, in meters (x right, y up).' },
    speed: { type: 'number', default: 2, min: 0.05, max: 30, step: 0.05, unit: 'm/s', label: 'Speed' },
    wait: { type: 'number', default: 0.5, min: 0, max: 20, step: 0.1, unit: 's', label: 'Waits at the ends', group: 'More' },
  },

  setup({ entity, params }) {
    const start = entity.position.clone()
    const offset = new THREE.Vector3()
    let t = 0 // 0..1 along the way
    let direction = 1
    let waiting = 0

    return {
      fixedUpdate(dt) {
        const mx = params.move.x
        const my = params.move.y
        const mz = params.move.z
        const length = Math.hypot(mx, my, mz)
        if (length < 1e-4) return
        if (waiting > 0) {
          waiting -= dt
          return
        }
        t += (direction * params.speed * dt) / length
        if (t >= 1 || t <= 0) {
          t = Math.min(1, Math.max(0, t))
          direction = -direction
          waiting = params.wait
        }
        // Ease in and out at the ends.
        const eased = t * t * (3 - 2 * t)
        offset.set(mx, my, mz).multiplyScalar(eased)
        entity.position.copy(start).add(offset)
      },
    }
  },
})
