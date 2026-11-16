import * as THREE from 'three'
import { defineBehavior, splatRaycast } from 'engine'

/**
 * A camera that follows a character from behind: "look" turns it around
 * (the mouse after clicking the game, Esc releases it; the right stick), the
 * wheel zooms, and it moves in front of walls instead of looking through
 * them (tree crowns of a terrain included). Put it on the entity with the camera component. Without a target it
 * follows the first ThirdPersonCharacter of the scene.
 *
 * This file comes with the engine. To change how it works, copy it into the
 * project's behaviors/ folder (the copy replaces the engine's everywhere).
 */
/**
 * Leafy crowns of the built-in terrain trees, per meter of the tree's scale:
 * from `low` to `high` above its foot, `r0` wide at the bottom and `r1` at
 * the top (to the tips of the outermost branches).
 * Their colliders are trunks only, so the camera checks crowns itself.
 */
const CROWNS: Record<string, { low: number; high: number; r0: number; r1: number }> = {
  pine: { low: 1.5, high: 9, r0: 3.3, r1: 0.5 },
  fir: { low: 1.5, high: 9.5, r0: 2.4, r1: 0.5 },
  oak: { low: 2.8, high: 9, r0: 4, r1: 3 },
  birch: { low: 2.8, high: 9.5, r0: 2.7, r1: 2 },
}
const crownOf = (source: string) => CROWNS[source] ?? (/pine|fir|spruce|conifer/i.test(source) ? CROWNS.pine : /oak|tree|birch|maple|elm/i.test(source) ? CROWNS.oak : null)

/** Angles the camera tries to see past a crown ([pitch, heading] in degrees from where it wants to be), nearest first. */
const DODGES: readonly (readonly [number, number])[] = [
  [-5, 0], [5, 0], [-10, 0], [10, 0], [0, 20], [0, -20], [15, 0], [-15, 0], [10, 20], [10, -20],
  [20, 0], [0, 40], [0, -40], [15, 40], [15, -40], [30, 0], [0, 60], [0, -60], [40, 0],
]

export default defineBehavior({
  name: 'ThirdPersonCamera',
  description: 'Follows a character from behind. Move the mouse to look around, scroll to zoom.',
  category: 'Characters',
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
    // Below this the camera looks at the character's feet; a teleport or respawn lifts it back to the usual angle.
    const LOW = 8 * DEG
    const probe = new THREE.Vector3()
    // How far the camera moved off its pitch and its heading to clear tree crowns (radians), and whether a crown stopped the last check.
    let dip = 0
    let swing = 0
    let crowned = false
    let zoom = 1
    let shown = 0
    let target = params.target
    // Where the character was last frame: a jump much farther than running (a teleport, a respawn)
    // puts the camera straight back behind it instead of gliding through the world.
    const last = new THREE.Vector3()
    let placed = false
    const behind = () => {
      const back = new THREE.Vector3(0, 0, 1).applyQuaternion(target!.getWorldQuaternion(new THREE.Quaternion()))
      if (Math.hypot(back.x, back.z) > 0.01) yaw = Math.atan2(back.x, back.z)
    }

    const find = () => {
      target = params.target ?? game.findByBehavior('ThirdPersonCharacter')[0] ?? game.findByTag('player')[0] ?? null
      return target
    }

    /**
     * How far back the camera can go without its lens inside a tree crown of the
     * terrain (`limit` when it is clear). Needles between it and the character
     * are fine, as in a real forest; a screen full of them is not.
     */
    const crownDistance = (limit: number): number => {
      const terrain = game.terrain
      if (!terrain?.ready) return limit
      const trees = terrain.objectsNear(eye.x, eye.z, limit + 5).filter((o) => crownOf(o.source))
      if (!trees.length) return limit
      const inside = (d: number): boolean => {
        // The lens and the meter in front of it: branches there fill the screen.
        for (let k = 0; k <= 2; k++) if (d - k * 0.5 > 0.4 && insidePoint(d - k * 0.5)) return true
        return false
      }
      const insidePoint = (d: number): boolean => {
        probe.copy(eye).addScaledVector(offset, d)
        for (const o of trees) {
          const c = crownOf(o.source)!
          const h = (probe.y - o.position.y) / o.scale
          if (h < c.low - 0.4 || h > c.high + 0.4) continue
          const r = (c.r0 + ((c.r1 - c.r0) * Math.min(1, Math.max(0, h - c.low) / (c.high - c.low)))) * o.scale + 0.4
          if (Math.hypot(probe.x - o.position.x, probe.z - o.position.z) < r) return true
        }
        return false
      }
      // Never closer than 2.2 m for a crown: a few needles in view beat the character's head filling it.
      const floor = Math.min(limit, 2.2)
      for (let d = limit; d > floor; d -= 0.25) {
        if (!inside(d)) return d
        crowned = true
      }
      return floor
    }

    /** How far back the camera can go at a pitch (sets `offset`): walls through physics, tree crowns by their shape. */
    const clear = (p: number, full: number, y = yaw): number => {
      offset.set(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p))
      crowned = false
      if (!params.avoidWalls) return full
      const hit = game.physics.raycast(eye, offset, full + 0.3, { exclude: target! })
      // A splat's camera mesh: smoother and closed, so the camera glides along captured walls.
      const room = splatRaycast(game, eye, offset, full + 0.3, 'camera')
      const near = Math.min(hit?.distance ?? Infinity, room?.distance ?? Infinity)
      const d = Number.isFinite(near) ? Math.max(0.4, near - 0.3) : full
      return Math.min(d, crownDistance(d))
    }

    return {
      start() {
        if (!find()) return console.warn('ThirdPersonCamera: choose the character to follow in "Follow" (or add a ThirdPersonCharacter to the scene).')
        target!.getWorldPosition(focus).y += params.lookHeight
        offset.subVectors(entity.getWorldPosition(wanted), focus)
        yaw = Math.atan2(offset.x, offset.z)
        pitch = THREE.MathUtils.clamp(Math.atan2(offset.y, Math.hypot(offset.x, offset.z)), params.minPitch * DEG, params.maxPitch * DEG)
        // Placed far from (or right over) what it follows, the character moved after the camera: the usual angle instead.
        const placedAt = offset.length()
        if (pitch < LOW || placedAt > params.distance * 2.5 || placedAt < params.distance * 0.5) pitch = THREE.MathUtils.clamp(0.3, params.minPitch * DEG, params.maxPitch * DEG)
        // Start behind the character, whichever way it faces (its forward is -Z, so behind is +Z);
        // only the height of the camera's placement is kept.
        behind()
        shown = params.distance
        target!.getWorldPosition(last)
        placed = true
      },

      lateUpdate(dt) {
        if ((!target || target.destroyed) && !find()) return
        const input = game.input
        if (params.capturePointer && input.pressed('Mouse0') && !input.pointerLocked) input.lockPointer()
        yaw -= input.look.x * params.sensitivity * DEG
        pitch = THREE.MathUtils.clamp(pitch + input.look.y * params.sensitivity * DEG, params.minPitch * DEG, params.maxPitch * DEG)
        if (params.zoom) zoom = THREE.MathUtils.clamp(zoom * Math.exp(input.wheel * 0.001), 0.3, 3)

        target!.getWorldPosition(wanted)
        const jumped = !placed || wanted.distanceTo(last) > Math.max(3, 40 * dt)
        last.copy(wanted)
        placed = true
        wanted.y += params.lookHeight
        if (jumped) {
          // Teleported or respawned: behind the character at once, at full distance.
          focus.copy(wanted)
          behind()
          if (pitch < LOW) pitch = THREE.MathUtils.clamp(0.3, params.minPitch * DEG, params.maxPitch * DEG)
          shown = params.distance * zoom
        } else focus.lerp(wanted, 1 - Math.exp(-params.smoothing * dt))
        side.set(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(params.shoulder)
        eye.copy(focus).add(side)

        // Walls and tree crowns: come in at once, go back out smoothly.
        const full = params.distance * zoom
        let distance = clear(pitch, full)
        // Next to a tree the camera rises over the crown, drops under it or swings around it (the nearest
        // clear angle) rather than closing in on the character; it eases back once the way is clear.
        let wantPitch = 0
        let wantYaw = 0
        if (crowned && distance < full - 0.01) {
          let best = distance
          const lo = Math.max(params.minPitch * DEG, -12 * DEG)
          const hi = Math.min(params.maxPitch * DEG, 60 * DEG)
          for (const [dp, dy] of DODGES) {
            const p = pitch + dp * DEG
            if (p < lo || p > hi) continue
            const d = clear(p, full, yaw + dy * DEG)
            if (d > best + 0.05) {
              best = d
              wantPitch = dp * DEG
              wantYaw = dy * DEG
            }
            if (d >= full - 0.01) break
          }
        }
        const ease = (now: number, want: number) => (jumped ? want : now + (want - now) * (1 - Math.exp(-(Math.abs(want) > Math.abs(now) ? 10 : 2.5) * dt)))
        dip = ease(dip, wantPitch)
        swing = ease(swing, wantYaw)
        distance = clear(pitch + dip, full, yaw + swing)
        shown = distance < shown ? distance : shown + (distance - shown) * (1 - Math.exp(-4 * dt))
        entity.position.copy(eye).addScaledVector(offset, shown)
        entity.lookAt(eye)
      },
    }
  },
})
