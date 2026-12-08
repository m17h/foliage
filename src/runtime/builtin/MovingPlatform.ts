import * as THREE from 'three'
import { defineBehavior, PathTravel, type Entity } from 'engine'

/**
 * A platform that moves back and forth between where it starts and a point
 * some distance away, easing at the ends and waiting a moment there; or,
 * given a Path object, rides along that path: back and forth along an open
 * path, round and round a loop, stopping at its points if you like.
 * Characters standing on it ride along (the engine's 2D characters do this
 * by themselves). Put it on an object with Collision.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
export default defineBehavior({
  name: 'MovingPlatform',
  description: 'Moves back and forth, or along a path, and carries whoever stands on it.',
  category: 'Things',
  needs: { body: { kind: 'kinematic' }, collider: {} },
  params: {
    move: { type: 'vec3', default: [4, 0, 0], label: 'Moves by', description: 'Where it goes from its start, in meters (x right, y up). Not used while it follows a path.' },
    path: { type: 'entity', pick: 'path', label: 'Follows path', description: 'A Path object to ride along instead (it starts at the point of the path nearest to it). Empty: back and forth by "Moves by".' },
    speed: { type: 'number', default: 2, min: 0.05, max: 30, step: 0.05, unit: 'm/s', label: 'Speed' },
    wait: { type: 'number', default: 0.5, min: 0, max: 20, step: 0.1, unit: 's', label: 'Waits at the ends', group: 'More' },
    travel: {
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'pingpong', label: 'Back and forth' },
        { value: 'loop', label: 'Round and round' },
      ],
      label: 'Along the path',
      description: 'Automatic: round and round a loop, back and forth along an open path. Round and round on an open path goes straight back to its start.',
      group: 'More',
    },
    stopAtPoints: { type: 'boolean', default: false, label: 'Stops at every point', description: 'Following a path: waits at each of its points, not only at the ends.', group: 'More' },
  },

  setup({ entity, params }) {
    const start = entity.position.clone()
    const offset = new THREE.Vector3()
    let t = 0 // 0..1 along the way
    let direction = 1
    let waiting = 0
    // Following a path.
    const travel = new PathTravel()
    let following: Entity | null = null
    const spot = new THREE.Vector3()

    const followPath = (route: Entity, dt: number) => {
      const path = route.path!
      travel.travel = params.travel as 'auto' | 'pingpong' | 'loop'
      travel.stopAtPoints = params.stopAtPoints
      if (following !== route) {
        // A new path (or the first): get on it where it is nearest.
        following = route
        travel.start(path, entity.getWorldPosition(spot))
      }
      travel.step(path, dt, params.speed, params.wait)
      travel.position(path, spot)
      // The path is in world space; the platform's position is its parent's.
      if (entity.parent) entity.parent.object3D.worldToLocal(spot)
      entity.position.copy(spot)
    }

    return {
      /** Moved by hand (the editor's paused game): it goes back and forth from where it was put. */
      edited(change) {
        if (!change.transform) return
        following = null
        start.copy(entity.position)
        t = 0
        direction = 1
        waiting = 0
      },
      /** The path it follows now, or null. */
      get following() {
        return following
      },
      fixedUpdate(dt) {
        const route = params.path
        if (route && route.path && !route.destroyed) {
          followPath(route, dt)
          return
        }
        if (following) {
          // Its path was taken away: back and forth from where it is now.
          following = null
          start.copy(entity.position)
          t = 0
          direction = 1
        }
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
