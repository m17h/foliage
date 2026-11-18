import * as THREE from 'three'
import { defineBehavior, splatRaycast, type Entity } from 'engine'

/**
 * A camera that follows a character from behind: "look" turns it around
 * (the mouse after clicking the game, Esc releases it; the right stick), the
 * wheel zooms, and it keeps clear of what is between it and the character:
 * walls and anything solid (a sphere swept from the character, so it never
 * grazes a corner), and what is only drawn, such as roofs, trees and props
 * with no collision, and the tree crowns of a terrain. Pushed close by a
 * wall it rises to look over the character's shoulder, and the character
 * fades out rather than filling the view. It starts where the view is clear
 * (behind the character when it can). Put it on the entity with the camera
 * component. Without a target it follows the first ThirdPersonCharacter of
 * the scene. Objects tagged "camera-ignore" never push it in.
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
/** Pitches (degrees from where it wants to be) it tries when a wall or roof pushes it close: rising over the shoulder first. */
const RISES: readonly (readonly [number, number])[] = [[10, 0], [20, 0], [-8, 0], [30, 0], [45, 0]]
/** Where it may start when the view behind the character is blocked ([pitch, heading] degrees from behind), nearest first. */
const STARTS: readonly (readonly [number, number])[] = [
  [0, 0], [12, 0], [25, 0], [0, 35], [0, -35], [12, 35], [12, -35], [0, 70], [0, -70], [12, 70], [12, -70], [0, 110], [0, -110], [0, 180],
]
/** Characters walk around: they never push the camera in (it would jump about), but their colliders still do when solid. */
const MOVERS = ['ThirdPersonCharacter', 'FirstPersonCharacter', 'Enemy', 'Companion', 'Wanderer', 'Patroller', 'PlatformerCharacter', 'TopDownCharacter']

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
    minPitch: { type: 'number', default: -10, min: -89, max: 0, step: 1, unit: '°', label: 'Lowest angle', description: 'How far below the character the camera may go (negative looks up).', group: 'More' },
    maxPitch: { type: 'number', default: 60, min: 0, max: 89, step: 1, unit: '°', label: 'Highest angle', description: 'How far above the character the camera may go (90 would look straight down).', group: 'More' },
    zoom: { type: 'boolean', default: true, label: 'Wheel zoom', description: 'Scrolling moves the camera closer or farther.', group: 'More' },
    avoidWalls: { type: 'boolean', default: true, label: 'Avoid walls', description: 'Moves the camera closer when something is between it and the character: walls, roofs, trees and props, solid or only drawn.', group: 'More' },
    radius: { type: 'number', default: 0.3, min: 0.05, max: 1, step: 0.05, unit: 'm', label: 'Room around the lens', description: 'How far the camera keeps from walls and objects, so they never cut into the view.', group: 'More' },
    rise: { type: 'boolean', default: true, label: 'Rise when pushed close', description: 'When a wall pushes the camera close, it rises to look over the character’s shoulder.', group: 'More' },
    fadeCharacter: { type: 'boolean', default: true, label: 'Fade the character up close', description: 'Fades the character out when the camera comes very close, instead of filling the view with it.', group: 'More' },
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
    const lowest = () => params.minPitch * DEG
    const highest = () => Math.max(params.minPitch, params.maxPitch) * DEG
    // Below this the camera looks at the character's feet; a teleport or respawn lifts it back to the usual angle.
    const LOW = 8 * DEG
    const usual = () => THREE.MathUtils.clamp(0.3, lowest(), highest())
    const probe = new THREE.Vector3()
    // How far the camera moved off its pitch and its heading to see past a crown or rise over a wall (radians), and whether a crown stopped the last check.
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
    // Frames left in which the start view is chosen again (physics may not have seen every wall on the first).
    let settling = 0
    let settleYaw = 0
    let settlePitch = 0
    const behind = () => {
      const back = new THREE.Vector3(0, 0, 1).applyQuaternion(target!.getWorldQuaternion(new THREE.Quaternion()))
      if (Math.hypot(back.x, back.z) > 0.01) yaw = Math.atan2(back.x, back.z)
    }

    const find = () => {
      target = params.target ?? game.findByBehavior('ThirdPersonCharacter')[0] ?? game.findByTag('player')[0] ?? null
      return target
    }

    // --- what is drawn but not solid: roofs, trees, props without collision --------------------------
    /** Meshes that can block the view, found now and then (objects come and go). */
    let drawn: THREE.Mesh[] = []
    let drawnFor = -1
    let drawnTarget: Entity | null = null
    const sphere = new THREE.Sphere()
    const near: THREE.Mesh[] = []
    const ray = new THREE.Raycaster()
    const hits: THREE.Intersection[] = []
    const across = new THREE.Vector3()
    const up = new THREE.Vector3()
    const from = new THREE.Vector3()
    const ownedBy = (e: Entity, owner: Entity) => {
      for (let x: Entity | null = e; x; x = x.parent) if (x === owner) return true
      return false
    }
    const gather = () => {
      drawn = []
      drawnFor = game.time.elapsed
      drawnTarget = target
      for (const e of game.entities) {
        if (!e.active || e === entity || (target && ownedBy(e, target)) || e.terrain || e.hasTag('camera-ignore')) continue
        if (e.behaviors.some((b) => MOVERS.includes(b))) continue
        const roots: THREE.Object3D[] = []
        if (e.mesh) roots.push(e.mesh)
        if (e.model?.object) roots.push(e.model.object)
        for (const root of roots) {
          root.traverse((o) => {
            const mesh = o as THREE.Mesh
            if (!mesh.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) return
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
            // Glass, water, mist: things you see through do not block the view.
            if (materials.every((m) => !m || !m.visible || (m.transparent && m.opacity < 0.6))) return
            if (!mesh.geometry?.attributes?.position) return
            drawn.push(mesh)
          })
        }
      }
    }
    /** The drawn meshes near the character this frame (their bounds reach within `reach` of the eye). */
    const nearby = (reach: number) => {
      near.length = 0
      if (!params.avoidWalls) return
      if (drawnTarget !== target || game.time.elapsed - drawnFor > 1 || drawnFor < 0) gather()
      for (const mesh of drawn) {
        let visible = true
        for (let o: THREE.Object3D | null = mesh; o; o = o.parent) if (!o.visible) visible = false
        if (!visible) continue
        const geometry = mesh.geometry
        if (!geometry.boundingSphere) geometry.computeBoundingSphere()
        mesh.updateWorldMatrix(true, false)
        sphere.copy(geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld)
        if (sphere.center.distanceTo(eye) - sphere.radius < reach) near.push(mesh)
      }
    }
    /**
     * How far along `dir` from the eye a drawn mesh, or a splat's camera mesh, blocks a lens of the
     * camera's size (`limit` when clear; `rays` 1 checks the middle only).
     */
    const drawnDistance = (dir: THREE.Vector3, limit: number, rays = 5): number => {

      across.set(-dir.z, 0, dir.x)
      if (across.lengthSq() < 1e-6) across.set(1, 0, 0)
      across.normalize()
      up.crossVectors(across, dir).normalize()
      const r = params.radius
      let best = limit
      for (let i = 0; i < rays; i++) {
        from.copy(eye)
        if (i === 1) from.addScaledVector(across, r)
        else if (i === 2) from.addScaledVector(across, -r)
        else if (i === 3) from.addScaledVector(up, r)
        else if (i === 4) from.addScaledVector(up, -r)
        // The middle of the lens reaches `r` ahead of the camera; its rim (the other rays) does not.
        const ahead = i === 0 ? r : 0
        if (near.length) {
          ray.set(from, dir)
          ray.near = 0
          ray.far = best + ahead
          hits.length = 0
          ray.intersectObjects(near, false, hits)
          const hit = hits[0]
          if (hit) best = Math.min(best, Math.max(0, hit.distance - ahead))
        }
        // A captured room's walls and ceiling: smoother and closed, so the camera glides along them.
        const room = splatRaycast(game, from, dir, best + ahead, 'camera')
        if (room) best = Math.min(best, Math.max(0, room.distance - ahead))
      }
      return best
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

    /**
     * How far back the camera can go at a pitch and heading (sets `offset`): solid things through a
     * sphere the size of the lens, drawn things through rays around it, tree crowns by their shape.
     */
    const clear = (p: number, full: number, y = yaw, rays = 5): number => {
      offset.set(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p))
      crowned = false
      if (!params.avoidWalls) return full
      const r = params.radius
      const hit = game.physics.sphereCast(eye, offset, r, full, { exclude: target! })
      // A splat's camera mesh: smoother and closed, so the camera glides along captured walls.
      let d = Math.min(full, hit ? hit.distance : Infinity)
      d = drawnDistance(offset, d, rays)
      d = Math.max(0.3, d - 0.05)
      return Math.min(d, crownDistance(d))
    }

    // --- the character fades when the camera is right next to it ------------------------------------
    // Its model's opacity (drawn see-through with its tint, so a hit flash still shows), or a Shape's own material.
    let fadedOf: Entity | null = null
    // The see-through look is prepared once, while the scene starts (its shaders compile then, not on the first fade).
    let prepared: Entity | null = null
    let preparing = false
    let shape: { material: THREE.Material; transparent: boolean; opacity: number } | null = null
    const unfade = () => {
      const was = fadedOf
      fadedOf = null
      if (!was || was.destroyed) {
        shape = null
        return
      }
      if (was.model) was.model.opacity = 1
      if (shape) {
        shape.material.transparent = shape.transparent
        shape.material.opacity = shape.opacity
        shape.material.visible = true
        shape.material.needsUpdate = true
        shape = null
      }
    }
    const fade = (alpha: number) => {
      if (!params.fadeCharacter || !target || target.destroyed) alpha = 1
      if (preparing && target?.model) {
        preparing = false
        if (alpha >= 0.999 && fadedOf !== target) target.model.opacity = 1
      }
      if (params.fadeCharacter && target?.model?.ready && prepared !== target && alpha >= 0.999 && !fadedOf) {
        prepared = target
        preparing = true
        target.model.opacity = 0.999
        return
      }
      if (fadedOf && fadedOf !== target) unfade()
      if (alpha >= 0.999) {
        if (fadedOf) unfade()
        return
      }
      fadedOf = target
      if (target!.model) target!.model.opacity = alpha
      else if (target!.mesh) {
        const material = target!.mesh.material as THREE.Material
        if (!shape || shape.material !== material) {
          shape = { material, transparent: material.transparent, opacity: material.opacity }
          material.transparent = true
          material.needsUpdate = true
        }
        material.opacity = shape.opacity * alpha
        material.visible = alpha > 0.01
      }
    }
    const body = new THREE.Vector3()
    /** 1 when the camera is clear of the character, down to 0 when it is inside its body. */
    const visibility = (): number => {
      target!.getWorldPosition(body)
      const cam = entity.getWorldPosition(probe)
      const top = body.y + params.lookHeight + 0.3
      const y = THREE.MathUtils.clamp(cam.y, body.y + 0.2, top)
      const gap = Math.hypot(cam.x - body.x, cam.y - y, cam.z - body.z) - 0.35
      const alpha = THREE.MathUtils.clamp((gap - 0.1) / 0.6, 0, 1)
      // Barely there is worse than gone: a faint ghost right at the lens shows its inside layers.
      return alpha < 0.3 ? 0 : alpha
    }

    /** Room enough behind the character for a good view (a couple of meters at head height is fine). */
    const roomy = (full: number) => Math.min(full - 0.01, Math.max(1.6, full * 0.3))
    /** The view to start from: behind the character when there is room, else the nearest angle with room (or the most). */
    const pickStart = () => {
      const full = params.distance * zoom
      const baseYaw = settleYaw
      const basePitch = settlePitch
      let best = -1
      let bestPitch = basePitch
      let bestYaw = baseYaw
      for (const [dp, dy] of STARTS) {
        const p = THREE.MathUtils.clamp(basePitch + dp * DEG, lowest(), highest())
        const d = clear(p, full, baseYaw + dy * DEG)
        if (d > best + 0.25) {
          best = d
          bestPitch = p
          bestYaw = baseYaw + dy * DEG
        }
        if (d >= roomy(full)) break
      }
      pitch = bestPitch
      yaw = bestYaw
      dip = 0
      swing = 0
    }

    return {
      start() {
        if (!find()) return console.warn('ThirdPersonCamera: choose the character to follow in "Follow" (or add a ThirdPersonCharacter to the scene).')
        target!.getWorldPosition(focus).y += params.lookHeight
        offset.subVectors(entity.getWorldPosition(wanted), focus)
        yaw = Math.atan2(offset.x, offset.z)
        pitch = THREE.MathUtils.clamp(Math.atan2(offset.y, Math.hypot(offset.x, offset.z)), lowest(), highest())
        // Placed far from (or right over) what it follows, the character moved after the camera: the usual angle instead.
        const placedAt = offset.length()
        if (pitch < LOW || placedAt > params.distance * 2.5 || placedAt < params.distance * 0.5) pitch = usual()
        // Start behind the character, whichever way it faces (its forward is -Z, so behind is +Z);
        // only the height of the camera's placement is kept.
        behind()
        shown = params.distance
        target!.getWorldPosition(last)
        placed = false
      },

      lateUpdate(dt) {
        if ((!target || target.destroyed) && !find()) return
        const input = game.input
        if (params.capturePointer && input.pressed('Mouse0') && !input.pointerLocked) input.lockPointer()
        yaw -= input.look.x * params.sensitivity * DEG
        pitch = THREE.MathUtils.clamp(pitch + input.look.y * params.sensitivity * DEG, lowest(), highest())
        if (params.zoom) zoom = THREE.MathUtils.clamp(zoom * Math.exp(input.wheel * 0.001), 0.3, 3)

        target!.getWorldPosition(wanted)
        const jumped = !placed || wanted.distanceTo(last) > Math.max(3, 40 * dt)
        last.copy(wanted)
        wanted.y += params.lookHeight
        const full = params.distance * zoom
        if (jumped) {
          // The first frame, a teleport or a respawn: behind the character at once, at full distance, from where the view is clear.
          if (placed) behind()
          if (pitch < LOW) pitch = usual()
          focus.copy(wanted)
          settling = 3
          settleYaw = yaw
          settlePitch = pitch
        } else focus.lerp(wanted, 1 - Math.exp(-params.smoothing * dt))
        placed = true
        side.set(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(params.shoulder)
        eye.copy(focus).add(side)
        nearby(full + params.radius + 1)
        if (settling > 0) {
          settling--
          pickStart()
          shown = full
        }

        // Walls, drawn things and tree crowns: come in at once, go back out smoothly.
        let distance = clear(pitch, full)
        // Next to a tree the camera rises over the crown, drops under it or swings around it (the nearest
        // clear angle) rather than closing in on the character; pushed close by a wall or under a roof it
        // rises over the shoulder. It eases back once the way is clear.
        let wantPitch = 0
        let wantYaw = 0
        const cramped = params.rise && distance < roomy(full)
        if ((crowned || cramped) && distance < full - 0.01) {
          let best = distance
          const lo = Math.max(lowest(), -12 * DEG)
          const hi = Math.min(highest(), 60 * DEG)
          for (const [dp, dy] of crowned ? DODGES : RISES) {
            const p = pitch + dp * DEG
            if (p < lo || p > hi) continue
            const d = clear(p, full, yaw + dy * DEG, 1)
            // Only worth moving for a real gain (no wandering for a few centimeters). Against a wall, only for a real
            // view over the shoulder: rising to look down from right above the head shows nothing but the ground.
            if (d > best + (crowned ? 0.25 : 0.1) && (crowned || d >= Math.min(full, 1))) {
              best = d
              wantPitch = dp * DEG
              wantYaw = dy * DEG
            }
            if (d >= full - 0.01) break
          }
        }
        const ease = (now: number, want: number) => (jumped ? want : now + (want - now) * (1 - Math.exp(-(Math.abs(want) > Math.abs(now) ? 8 : 2.5) * dt)))
        dip = ease(dip, wantPitch)
        swing = ease(swing, wantYaw)
        distance = clear(THREE.MathUtils.clamp(pitch + dip, lowest() - 12 * DEG, Math.max(highest(), 60 * DEG)), full, yaw + swing)
        shown = distance < shown ? distance : shown + (distance - shown) * (1 - Math.exp(-4 * dt))
        entity.position.copy(eye).addScaledVector(offset, shown)
        entity.lookAt(eye)
        fade(visibility())
      },

      destroy() {
        unfade()
      },
    }
  },
})
