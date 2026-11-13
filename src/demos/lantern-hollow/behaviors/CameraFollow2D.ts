import * as THREE from 'three'
import { defineBehavior } from 'engine'

/**
 * Side-view camera: follows a target smoothly, looks ahead in the direction
 * it is running so the player sees what is coming, ignores small hops
 * (vertical dead zone), and can keep the view inside the level so nothing
 * past its edges shows. Put it on the entity with the (orthographic) camera
 * component.
 */

/**
 * Camera center along one axis that keeps a view reaching `half` to each
 * side inside [min, max]. A level smaller than the view is centered.
 */
export function clampView(center: number, half: number, min: number, max: number): number {
  if (max - min <= 2 * half) return (min + max) / 2
  return THREE.MathUtils.clamp(center, min + half, max - half)
}

/** Half the visible width and height in world units at `distance` from the camera (what the window shows right now). */
export function viewHalfSize(camera: THREE.Camera, distance: number, target = new THREE.Vector2()): THREE.Vector2 {
  if (camera instanceof THREE.OrthographicCamera) {
    return target.set((camera.right - camera.left) / 2 / camera.zoom, (camera.top - camera.bottom) / 2 / camera.zoom)
  }
  if (camera instanceof THREE.PerspectiveCamera) {
    const half = (Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.abs(distance)) / camera.zoom
    return target.set(half * camera.aspect, half)
  }
  return target.set(0, 0)
}

export default defineBehavior({
  name: 'CameraFollow2D',
  description: 'Follows the player smoothly and looks ahead in the direction they run.',
  params: {
    target: { type: 'entity', label: 'Follow', description: 'The entity the camera follows.' },
    offset: { type: 'vec3', default: [0, 1.5, 0], label: 'Offset', description: 'Where the camera aims relative to the target (meters; Z is ignored).' },
    smoothing: { type: 'number', default: 6, min: 1, max: 30, step: 0.5, label: 'Follow sharpness', description: 'Higher follows more tightly; lower lags behind more smoothly.' },
    lookAhead: { type: 'number', default: 2.5, min: 0, max: 8, step: 0.1, unit: 'm', label: 'Look ahead', description: 'How far ahead of a running target the camera aims.' },
    lookAheadSmoothing: { type: 'number', default: 2, min: 0.5, max: 10, step: 0.1, label: 'Look-ahead sharpness', description: 'How quickly the look-ahead swings around when the target turns.' },
    deadZone: { type: 'number', default: 1, min: 0, max: 4, step: 0.1, unit: 'm', label: 'Vertical dead zone', description: 'The camera does not move up or down while the target stays this close to its aim (hops do not shake the view).' },
    useBounds: { type: 'boolean', default: false, label: 'Stay inside the level', group: 'Level edges', description: 'Keeps the whole view inside the edges below, so nothing past the level shows, whatever the window size. A level smaller than the view is centered.' },
    minX: { type: 'number', default: -50, min: -1000, max: 1000, step: 0.5, unit: 'm', label: 'Left edge', group: 'Level edges', description: 'The view never shows anything left of this.' },
    maxX: { type: 'number', default: 50, min: -1000, max: 1000, step: 0.5, unit: 'm', label: 'Right edge', group: 'Level edges', description: 'The view never shows anything right of this.' },
    minY: { type: 'number', default: -5, min: -1000, max: 1000, step: 0.5, unit: 'm', label: 'Bottom edge', group: 'Level edges', description: 'The view never shows anything below this.' },
    maxY: { type: 'number', default: 30, min: -1000, max: 1000, step: 0.5, unit: 'm', label: 'Top edge', group: 'Level edges', description: 'The view never shows anything above this.' },
  },

  setup({ entity, params, game }) {
    const goal = new THREE.Vector3()
    const half = new THREE.Vector2()
    const eye = new THREE.Vector3()
    let ahead = 0 // current look-ahead in meters, + is right
    let aimY = 0
    let lastX = 0

    /** Moves the camera to (x, y), keeping the view inside the level edges when asked. */
    const place = (x: number, y: number) => {
      if (params.useBounds) {
        // Measured every frame: the window (and with pixel-perfect cameras the zoom) can change any time.
        viewHalfSize(entity.camera ?? game.camera, entity.getWorldPosition(eye).z, half) // distance to the z = 0 game plane
        x = clampView(x, half.x, params.minX, params.maxX)
        y = clampView(y, half.y, params.minY, params.maxY)
      }
      entity.position.x = x
      entity.position.y = y
    }

    return {
      start() {
        const target = params.target
        if (!target) return console.warn('CameraFollow2D: choose an entity to follow in the "Follow" parameter.')
        target.getWorldPosition(goal).add(params.offset)
        aimY = goal.y
        lastX = goal.x
        place(goal.x, goal.y)
      },

      lateUpdate(dt) {
        const target = params.target
        if (!target || dt <= 0) return
        target.getWorldPosition(goal).add(params.offset)

        // Look ahead the way the target faces while it moves.
        const velocityX = (goal.x - lastX) / dt
        lastX = goal.x
        const facing = target.sprite?.flipX ? -1 : 1
        const wantedAhead = Math.abs(velocityX) > 0.5 ? Math.sign(velocityX) * params.lookAhead : facing * params.lookAhead * 0.5
        ahead += (wantedAhead - ahead) * (1 - Math.exp(-params.lookAheadSmoothing * dt))

        // Only follow vertically once the target leaves the dead zone.
        if (goal.y > aimY + params.deadZone) aimY = goal.y - params.deadZone
        else if (goal.y < aimY - params.deadZone) aimY = goal.y + params.deadZone

        const blend = 1 - Math.exp(-params.smoothing * dt)
        place(entity.position.x + (goal.x + ahead - entity.position.x) * blend, entity.position.y + (aimY - entity.position.y) * blend)
      },
    }
  },
})
