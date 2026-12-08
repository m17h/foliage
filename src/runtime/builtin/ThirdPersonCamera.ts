import * as THREE from 'three'
import { defineBehavior, type Entity } from 'engine'

/**
 * A camera that follows a character from behind: "look" turns it around
 * (the mouse after clicking the game, Esc releases it; the right stick), the
 * wheel zooms, and it keeps clear of what is between it and the character:
 * walls and anything solid (a sphere swept from inside the character, so it
 * never grazes a corner nor starts in a wall the character leans on), and
 * drawn walls and roofs, and the tree crowns of a terrain. Leaves, bushes and
 * props that are only drawn (or barely solid, like a crown on a thin trunk)
 * fade out while they are in the way instead of pulling it in. Pushed close
 * by a wall it rises to look over the character's shoulder, or swings round
 * beside it when rising is not enough, and the character fades out rather
 * than filling the view. It starts where the view is clear (behind the
 * character when it can). Put it on the entity with the camera component.
 * Without a target it follows the first ThirdPersonCharacter of the scene.
 * Objects tagged "camera-ignore" never push it in nor fade.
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
/**
 * Where it tries to go ([pitch, heading] in degrees from where it wants to be) when a wall or roof pushes it
 * close: rising over the shoulder first (or ducking under a low ceiling), then round beside the character (a wall
 * it was turned into).
 */
const RISES: readonly (readonly [number, number])[] = [
  [10, 0], [20, 0], [-8, 0], [30, 0], [45, 0], [-16, 0], [-26, 0],
  [5, 35], [5, -35], [20, 35], [20, -35], [5, 70], [5, -70], [20, 70], [20, -70], [5, 110], [5, -110], [15, 150], [15, -150], [15, 180],
]
/** What moving off the wanted view costs (meters of view given up per radian): rising is cheap, swinging round dearer. */
const RISE_COST = 0.5
const SWING_COST = 0.6
/** Drawn things wider than this (half their width, m) count as walls even with no collision: fading them would empty the view. */
const FADE_MAX = 5
/** Thinner than this (its thinnest size over the next) a drawn thing is a slab: a wall, a roof, a fence, not a bush. */
const SLAB = 0.3
/** Closer than this (m) the character is faded out of the way: worth swinging round for. */
const SEEN = 1.2
/** Faster than this (m/s) the character counts as running: the camera holds on to the way round it took. */
const RUNNING = 1.5
/** How long the way back out stays clear before the camera eases back (s). */
const HOLD = 0.3
/** How far the near plane's corners reach from the lens (m): nothing solid comes closer. */
const NEAR = 0.15
/** Rapier's shape type number for a capsule. */
const RAPIER_CAPSULE = 2
/** The closest the camera comes to the point it looks at (m). */
const MIN_GAP = 0.05
/** Where it may start when the view behind the character is blocked ([pitch, heading] degrees from behind), nearest first. */
const STARTS: readonly (readonly [number, number])[] = [
  [0, 0], [12, 0], [25, 0], [0, 35], [0, -35], [12, 35], [12, -35], [0, 70], [0, -70], [12, 70], [12, -70], [0, 110], [0, -110], [0, 180],
]
/**
 * Characters walk around: their drawn bodies never push the camera in (it would jump about). With "Fade what is in
 * the way" their colliders do not either: one between the camera and the character, or at the lens, fades instead.
 */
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
    avoidWalls: { type: 'boolean', default: true, label: 'Avoid walls', description: 'Moves the camera closer when something is between it and the character: walls, roofs and anything solid, or drawn as a wall.', group: 'More' },
    radius: { type: 'number', default: 0.3, min: 0.05, max: 1, step: 0.05, unit: 'm', label: 'Room around the lens', description: 'How far the camera keeps from walls and objects, so they never cut into the view (less where the character stands closer to a wall).', group: 'More' },
    fadeBlockers: { type: 'boolean', default: true, label: 'Fade what is in the way', description: 'Bushes, leaves and props that are only drawn (or barely solid, like a tree on a thin trunk) fade out while they are between the camera and the character, instead of pulling the camera in. Off: the camera moves in front of them.', group: 'More' },
    fadedOpacity: { type: 'number', default: 0.25, min: 0, max: 0.9, step: 0.05, label: 'Faded to', description: 'How solid something in the way is drawn while it is faded (0 hides it; the camera inside it always hides it).', group: 'More' },
    rise: { type: 'boolean', default: true, label: 'Rise or swing round when pushed close', description: 'When a wall pushes the camera close, it rises to look over the character’s shoulder, or swings round beside it when rising is not enough.', group: 'More' },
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
    // The way out of a cramped spot taken last frame (radians off pitch and heading).
    let tookPitch = 0
    let tookYaw = 0
    let crowned = false
    let zoom = 1
    let shown = 0
    // How long the way out has been clear (s).
    let clearFor = 0
    let pace = 0
    // How long the usual view (no rise, no way round) has had room (s).
    let clearBehind = 0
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

    // --- what is drawn: walls and roofs push the camera in, leaves and props fade ---------------------
    /**
     * Meshes that can block the view, found now and then (objects come and go): `drawn` push the camera
     * in like walls; `decor` (only drawn, or barely solid) fade while they are in the way.
     */
    let drawn: THREE.Mesh[] = []
    let decor: THREE.Mesh[] = []
    /** The entity a decor mesh fades with. */
    const decorOwner = new Map<THREE.Mesh, Entity>()
    let drawnFor = -1
    /** Other characters with solid colliders, which the camera fades rather than avoids (with "Fade what is in the way"). */
    const movers: Entity[] = []
    /** What the camera's sweeps go through: the character it follows, and those. */
    let ignore: Entity[] = []
    let drawnTarget: Entity | null = null
    const sphere = new THREE.Sphere()
    const near: THREE.Mesh[] = []
    const nearDecor: THREE.Mesh[] = []
    const ray = new THREE.Raycaster()
    const hits: THREE.Intersection[] = []
    const across = new THREE.Vector3()
    const up = new THREE.Vector3()
    const from = new THREE.Vector3()
    const bounds = new THREE.Box3()
    const size = new THREE.Vector3()
    const ownedBy = (e: Entity, owner: Entity) => {
      for (let x: Entity | null = e; x; x = x.parent) if (x === owner) return true
      return false
    }
    /** Whether an entity's drawn bounds are mostly air for its collider (decided once per entity). */
    const decorEntities = new WeakMap<Entity, boolean>()
    const isDecor = (e: Entity, roots: readonly THREE.Object3D[]): boolean => {
      const known = decorEntities.get(e)
      if (known !== undefined) return known
      bounds.makeEmpty()
      for (const root of roots) bounds.expandByObject(root)
      bounds.getSize(size)
      let decorative = false
      // A slab (a wall, a roof, an awning, a fence) is a wall even when only drawn: the camera stays in front of it.
      const [thin, middle] = [size.x, size.y, size.z].sort((a, b) => a - b)
      if (!bounds.isEmpty() && Math.max(size.x, size.z) / 2 <= FADE_MAX && thin! >= SLAB * middle!) {
        const solid = e.collider && !e.collider.trigger ? e.collider : null
        if (!solid) decorative = true
        else if (solid.shape !== 'mesh' && solid.shape !== 'hull') {
          // How much of what is drawn its collider fills: a crown on a thin trunk is mostly air.
          let inside = 0
          let count = 0
          for (let i = 0; i < 4; i++)
            for (let j = 0; j < 4; j++)
              for (let k = 0; k < 4; k++) {
                const p = { x: bounds.min.x + size.x * ((i + 0.5) / 4), y: bounds.min.y + size.y * ((j + 0.5) / 4), z: bounds.min.z + size.z * ((k + 0.5) / 4) }
                count++
                if (solid.raw.containsPoint(p)) inside++
              }
          decorative = inside / count < 0.3
        }
      }
      // Only remembered once the model is in: a placeholder box says nothing about the model.
      if (!e.model || e.model.ready) decorEntities.set(e, decorative)
      return decorative
    }
    const gather = () => {
      drawn = []
      decor = []
      movers.length = 0
      decorOwner.clear()
      drawnFor = game.time.elapsed
      drawnTarget = target
      for (const e of game.entities) {
        if (!e.active || e === entity || (target && ownedBy(e, target)) || e.terrain || e.hasTag('camera-ignore')) continue
        if (e.behaviors.some((b) => MOVERS.includes(b))) {
          if (params.fadeBlockers && e.collider && !e.collider.trigger) movers.push(e)
          continue
        }
        const roots: THREE.Object3D[] = []
        if (e.mesh) roots.push(e.mesh)
        if (e.model?.object) roots.push(e.model.object)
        if (!roots.length) continue
        const fades = params.fadeBlockers && isDecor(e, roots)
        for (const root of roots) {
          root.traverse((o) => {
            const mesh = o as THREE.Mesh
            if (!mesh.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) return
            if (!mesh.geometry?.attributes?.position) return
            if (fades) {
              decor.push(mesh)
              decorOwner.set(mesh, e)
              return
            }
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
            // Glass, water, mist: things you see through do not block the view.
            if (materials.every((m) => !m || !m.visible || (m.transparent && m.opacity < 0.6))) return
            drawn.push(mesh)
          })
        }
      }
    }
    const shownMesh = (mesh: THREE.Object3D) => {
      for (let o: THREE.Object3D | null = mesh; o; o = o.parent) if (!o.visible) return false
      return true
    }
    /** The drawn meshes near the character this frame (their bounds reach within `reach` of the eye). */
    const nearby = (reach: number) => {
      near.length = 0
      nearDecor.length = 0
      if (!params.avoidWalls && !params.fadeBlockers) return
      if (drawnTarget !== target || game.time.elapsed - drawnFor > 1 || drawnFor < 0) gather()
      for (const list of [drawn, decor]) {
        for (const mesh of list) {
          // (Decor fades through its materials, so a faded bush is still followed here.)
          if (!shownMesh(mesh)) continue
          const geometry = mesh.geometry
          if (!geometry.boundingSphere) geometry.computeBoundingSphere()
          mesh.updateWorldMatrix(true, false)
          sphere.copy(geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld)
          if (sphere.center.distanceTo(eye) - sphere.radius < reach) (list === drawn ? near : nearDecor).push(mesh)
        }
      }
      if (!params.avoidWalls) near.length = 0
    }
    /**
     * How far along `dir` from the eye a drawn mesh blocks a lens of the
     * camera's size (`limit` when clear; `rays` 1 checks the middle only).
     */
    const drawnDistance = (dir: THREE.Vector3, limit: number, rays = 5): number => {
      across.set(-dir.z, 0, dir.x)
      if (across.lengthSq() < 1e-6) across.set(1, 0, 0)
      across.normalize()
      up.crossVectors(across, dir).normalize()
      const r = lens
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
      const hit = game.physics.sphereCast(eye, offset, lens, full, { exclude: ignore })
      let d = Math.min(full, hit ? hit.distance : Infinity)
      d = drawnDistance(offset, d, rays)
      // No floor: a wall right behind the eye keeps the camera right at it (the eye's own room is clear),
      // never behind that wall.
      d = Math.max(Math.min(MIN_GAP, lens), d - 0.05)
      return Math.min(d, crownDistance(d))
    }

    // --- the point the camera looks at, and the room around it ---------------------------------------
    /** Room around the lens this frame: the setting, or less where the eye itself has less (a character leaning on a wall). */
    let lens = params.radius
    const base = new THREE.Vector3()
    const aim = new THREE.Vector3()
    /**
     * Keeps the eye (where the camera looks from and is swept from) out of walls: swept from inside the
     * character's own collider (always clear) up to the head and shoulder, so a character pressed into a
     * corner, under a low ceiling, or lagged behind round a corner never puts it inside one.
     */
    const safeEye = () => {
      lens = params.radius
      if (!params.avoidWalls || !target) return
      const solid = target.collider && !target.collider.trigger ? target.collider : null
      if (solid) {
        const c = solid.raw.translation()
        base.set(c.x, c.y, c.z)
      } else {
        target.getWorldPosition(base)
        base.y += Math.min(params.lookHeight, 0.9)
      }
      // A character squeezed into a corner, or turning beside a wall (its collider can swing into it), can stand
      // partly inside the wall: the sweep starts from the nearest point with room around it.
      const room = Math.min(0.2, params.radius)
      for (let i = 0; i < 3; i++) {
        let moved = false
        for (const e of game.physics.overlapSphere(base, room, { exclude: ignore })) {
          const projection = e.collider?.raw.projectPoint(base, false)
          if (!projection) continue
          probe.set(projection.point.x - base.x, projection.point.y - base.y, projection.point.z - base.z)
          const gap = probe.length()
          if (gap < 1e-6) continue
          // Inside: out through the nearest face; outside but too near: away from it.
          if (projection.isInside) base.addScaledVector(probe, (gap + room + 0.02) / gap)
          else base.addScaledVector(probe, -(room + 0.02 - gap) / gap)
          moved = true
        }
        if (!moved) break
      }
      // Up to the head first (a ceiling stops it), then across to it (a wall stops it, at the head's height).
      aim.copy(eye)
      eye.copy(base)
      for (let leg = 0; leg < 2; leg++) {
        if (leg === 0) probe.set(0, aim.y - eye.y, 0)
        else probe.set(aim.x - eye.x, 0, aim.z - eye.z)
        const length = probe.length()
        if (length < 1e-4) continue
        probe.divideScalar(length)
        const hit = game.physics.sphereCast(eye, probe, room, length, { exclude: ignore })
        eye.addScaledVector(probe, hit ? Math.max(0, hit.distance - 0.02) : length)
      }
      // A sweep that starts touching a wall cannot tell which way is out: start it as large as the eye has room.
      for (let i = 0; i < 4 && game.physics.overlapSphere(eye, lens, { exclude: ignore }).length; i++) lens *= 0.6
      lens = Math.max(lens, 0.04)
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

    // --- leaves, bushes and props in the way fade ---------------------------------------------------
    // A model fades through its opacity (and comes back to what the game had set); a Shape through a copy of its
    // material, so others sharing the material stay solid.
    interface Faded {
      alpha: number
      /** The model's opacity before (or the game's own, when it changed it meanwhile) and what the camera last set. */
      base: number
      set: number
      material: THREE.MeshStandardMaterial | null
      copy: THREE.MeshStandardMaterial | null
    }
    const faded = new Map<Entity, Faded>()
    const blocking = new Map<Entity, number>()
    const lensAt = new THREE.Vector3()
    const sight = new THREE.Vector3()
    const point = new THREE.Vector3()
    const box = new THREE.Box3()
    const normal = new THREE.Matrix3()
    const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)]
    /** Whether `at` is inside a mesh drawn from inside too (most rays from it leave through faces facing away). */
    const insideMesh = (mesh: THREE.Mesh, at: THREE.Vector3): boolean => {
      normal.getNormalMatrix(mesh.matrixWorld)
      let out = 0
      for (const dir of AXES) {
        ray.set(at, dir)
        ray.near = 0
        ray.far = 30
        hits.length = 0
        mesh.raycast(ray, hits)
        let first: THREE.Intersection | null = null
        for (const h of hits) if (!first || h.distance < first.distance) first = h
        if (first?.face && sight.copy(first.face.normal).applyMatrix3(normal).dot(dir) > 0) out++
      }
      return out >= 4
    }
    const axisA = new THREE.Vector3()
    const axisB = new THREE.Vector3()
    const gapP = new THREE.Vector3()
    const gapQ = new THREE.Vector3()
    /** The shortest distance between segments a0-a1 and b0-b1. */
    const segmentGap = (a0: THREE.Vector3, a1: THREE.Vector3, b0: THREE.Vector3, b1: THREE.Vector3): number => {
      const ux = a1.x - a0.x, uy = a1.y - a0.y, uz = a1.z - a0.z
      const vx = b1.x - b0.x, vy = b1.y - b0.y, vz = b1.z - b0.z
      const wx = a0.x - b0.x, wy = a0.y - b0.y, wz = a0.z - b0.z
      const a = ux * ux + uy * uy + uz * uz
      const b = ux * vx + uy * vy + uz * vz
      const c = vx * vx + vy * vy + vz * vz
      const d = ux * wx + uy * wy + uz * wz
      const e = vx * wx + vy * wy + vz * wz
      const den = a * c - b * b
      let sc = den > 1e-9 ? THREE.MathUtils.clamp((b * e - c * d) / den, 0, 1) : 0
      let tc = c > 1e-9 ? THREE.MathUtils.clamp((a * sc + e) / c, 0, 1) : 0
      if (a > 1e-9) sc = THREE.MathUtils.clamp((tc * b - d) / a, 0, 1)
      if (c > 1e-9) tc = THREE.MathUtils.clamp((sc * b + e) / c, 0, 1)
      gapP.set(a0.x + ux * sc, a0.y + uy * sc, a0.z + uz * sc)
      gapQ.set(b0.x + vx * tc, b0.y + vy * tc, b0.z + vz * tc)
      return gapP.distanceTo(gapQ)
    }
    const want = (e: Entity | undefined, alpha: number) => {
      if (e) blocking.set(e, Math.min(blocking.get(e) ?? 1, alpha))
    }
    const apply = (e: Entity, f: Faded) => {
      if (e.model) {
        // The game set its own opacity meanwhile (a ghost, a blink): that is the solid look now.
        if (Math.abs(e.model.opacity - f.set) > 1e-3) f.base = e.model.opacity
        f.set = f.base * f.alpha
        e.model.opacity = f.set
      }
      const mesh = e.mesh
      if (mesh) {
        if (!f.copy || mesh.material !== f.copy) {
          f.copy?.dispose()
          f.material = mesh.material
          f.copy = mesh.material.clone()
          f.copy.transparent = true
          mesh.material = f.copy
        }
        f.copy.opacity = f.material!.opacity * f.alpha
        f.copy.visible = f.material!.visible && f.alpha > 0.01
      }
    }
    const restore = (e: Entity, f: Faded) => {
      if (e.destroyed) return f.copy?.dispose()
      if (e.model && Math.abs(e.model.opacity - f.set) <= 1e-3) e.model.opacity = f.base
      if (e.mesh && f.copy && e.mesh.material === f.copy) e.mesh.material = f.material!
      f.copy?.dispose()
    }
    /** Fades what is in the way this frame, and brings back what no longer is. */
    const fadeBlockers = (dt: number) => {
      blocking.clear()
      if (params.fadeBlockers && (nearDecor.length || movers.length) && target) {
        entity.getWorldPosition(lensAt)
        target.getWorldPosition(body)
        // Between the lens and the character's head, middle and knees.
        for (let k = 0; k < 3; k++) {
          if (k === 0) point.copy(eye)
          else point.copy(body).setY(body.y + (k === 1 ? Math.max(0.5, params.lookHeight * 0.6) : 0.35))
          sight.subVectors(point, lensAt)
          const length = sight.length()
          if (length < 0.05) continue
          ray.set(lensAt, sight.divideScalar(length))
          ray.near = 0
          ray.far = length - 0.02
          hits.length = 0
          ray.intersectObjects(nearDecor, false, hits)
          for (const h of hits) want(decorOwner.get(h.object as THREE.Mesh), params.fadedOpacity)
        }
        // Other characters: their bodies (collider capsules) across the view, or at the lens.
        for (const e of movers) {
          if (e.destroyed || !e.active || !e.collider) continue
          const raw = e.collider.raw
          const c = raw.translation()
          const radius = raw.shape.type === RAPIER_CAPSULE ? (raw.shape as unknown as { radius: number }).radius : 0.4
          const half = raw.shape.type === RAPIER_CAPSULE ? (raw.shape as unknown as { halfHeight: number }).halfHeight : 0.5
          axisA.set(c.x, c.y - half, c.z)
          axisB.set(c.x, c.y + half, c.z)
          if (segmentGap(axisA, axisB, lensAt, lensAt) < radius + NEAR + 0.1) {
            want(e, 0)
            continue
          }
          for (let k = 0; k < 2; k++) {
            point.copy(body).setY(body.y + (k === 0 ? params.lookHeight : Math.max(0.5, params.lookHeight * 0.6)))
            if (segmentGap(axisA, axisB, lensAt, point) < radius) want(e, params.fadedOpacity)
          }
        }
        // Around the lens: under a crown, or inside a bush (then it is hidden, its inside is not worth seeing).
        for (const mesh of nearDecor) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
          box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld).expandByScalar(0.15)
          if (!box.containsPoint(lensAt)) continue
          want(decorOwner.get(mesh), insideMesh(mesh, lensAt) ? 0 : params.fadedOpacity)
        }
      }
      for (const e of blocking.keys()) if (!faded.has(e) && !e.destroyed) faded.set(e, { alpha: 1, base: e.model?.opacity ?? 1, set: e.model?.opacity ?? 1, material: null, copy: null })
      for (const [e, f] of faded) {
        if (e.destroyed) {
          restore(e, f)
          faded.delete(e)
          continue
        }
        const goal = blocking.get(e) ?? 1
        // Out of the way quickly, back gently.
        f.alpha += (goal - f.alpha) * (1 - Math.exp(-(goal < f.alpha ? 14 : 3) * dt))
        if (goal >= 1 && f.alpha > 0.99) {
          restore(e, f)
          faded.delete(e)
        } else apply(e, f)
      }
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

    /** Takes the angle and height of where it is placed (at the start, and when moved by hand). */
    const placeFromHere = () => {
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
    }

    return {
      start() {
        if (!find()) return console.warn('ThirdPersonCamera: choose the character to follow in "Follow" (or add a ThirdPersonCharacter to the scene).')
        placeFromHere()
      },

      /** Moved or turned by hand (the editor's paused game): it looks from there, as it would at the start. */
      edited(change) {
        if (change.transform && target && !target.destroyed) placeFromHere()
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
        // How fast it runs (m/s on the ground, smoothed): turning the camera round under a running character would
        // turn its controls too.
        if (!jumped && dt > 0) pace += (Math.hypot(wanted.x - last.x, wanted.z - last.z) / dt - pace) * (1 - Math.exp(-8 * dt))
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
        ignore = movers.length ? [target!, ...movers] : [target!]
        safeEye()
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
        // rises over the shoulder (ducks under a low ceiling), or swings round beside the character when
        // that is not enough to see it. It eases back once the way is clear.
        let wantPitch = 0
        let wantYaw = 0
        const cramped = params.rise && distance < roomy(full)
        const lo = Math.max(lowest(), -12 * DEG)
        const hi = Math.min(highest(), 60 * DEG)
        if (crowned && distance < full - 0.01) {
          let best = distance
          for (const [dp, dy] of DODGES) {
            const p = pitch + dp * DEG
            if (p < lo || p > hi) continue
            const d = clear(p, full, yaw + dy * DEG, 1)
            // Only worth moving for a real gain (no wandering for a few centimeters).
            if (d > best + 0.25) {
              best = d
              wantPitch = dp * DEG
              wantYaw = dy * DEG
            }
            if (d >= full - 0.01) break
          }
        } else if (cramped) {
          // The ways out that give a real view of the character (more than staying), ranked by the view (up to a
          // few meters: more is a bonus, not a must) less how far each moves off the wanted view; the way taken last
          // frame gets a little extra, so it never hops between two.
          const enough = Math.max(roomy(full), Math.min(full, 3))
          const usable = Math.max(Math.min(full, 1.2), distance + 0.25)
          const worth = (d: number, dp: number, dy: number) =>
            Math.min(d, enough) - RISE_COST * Math.abs(dp) * DEG - SWING_COST * Math.abs(dy) * DEG + (dp * DEG === tookPitch && dy * DEG === tookYaw ? (pace < RUNNING ? 0.3 : 1.5) : 0)
          // Round beside the character only when rising is not enough to see it (or already round): not for a
          // trunk or a post passing behind.
          const round = distance < SEEN || tookYaw !== 0
          let best = -Infinity
          for (const [dp, dy] of RISES) {
            const p = pitch + dp * DEG
            if (p < lo || p > hi || (dy && !round)) continue
            const d = clear(p, full, yaw + dy * DEG, 1)
            if (d < usable) continue
            const w = worth(d, dp, dy)
            if (w > best) {
              best = w
              wantPitch = dp * DEG
              wantYaw = dy * DEG
            }
          }
        }
        // Running with the camera round beside it, it stays round until the usual view has been clear a moment: the
        // controls follow the camera, so turning back at once would turn the run, and the run would turn it again.
        clearBehind = cramped ? 0 : clearBehind + dt
        if (!crowned && !cramped && tookYaw !== 0 && pace >= RUNNING && clearBehind < 1) {
          wantPitch = tookPitch
          wantYaw = tookYaw
        }
        tookPitch = wantPitch
        tookYaw = wantYaw
        // Out of the way at 8, back at 2.5; either way quickly while the character is too close to be seen (the view
        // it is in, or the one it would ease through, is blocked).
        const close = distance < SEEN || shown < SEEN
        const ease = (now: number, want: number) => (jumped ? want : now + (want - now) * (1 - Math.exp(-(close ? 16 : Math.abs(want) > Math.abs(now) ? 8 : 2.5) * dt)))
        dip = ease(dip, wantPitch)
        swing = ease(swing, wantYaw)
        distance = clear(THREE.MathUtils.clamp(pitch + dip, lowest() - 12 * DEG, Math.max(highest(), 60 * DEG)), full, yaw + swing)
        // In at once (never into a wall); back out once the way has been clear a moment, so passing trunks and posts
        // one after another do not pump the view in and out.
        clearFor = distance > shown + 0.05 ? clearFor + dt : 0
        if (distance < shown || jumped) shown = distance
        // (Too close to see the character, it never waits: out quickly to where it shows.)
        else if (shown < SEEN) shown += (distance - shown) * (1 - Math.exp(-12 * dt))
        else if (clearFor > HOLD) shown += (distance - shown) * (1 - Math.exp(-4 * dt))
        entity.position.copy(eye).addScaledVector(offset, shown)
        // Last word: whatever moved into the way since the sweep (a door, an enemy stepping behind), the lens and its near
        // plane are never left inside something solid; it comes straight in toward the eye until they are clear.
        if (params.avoidWalls) {
          for (let i = 0; i < 8 && shown > MIN_GAP && game.physics.overlapSphere(entity.position, Math.min(NEAR, lens), { exclude: ignore }).length; i++) {
            shown = Math.max(MIN_GAP, shown * 0.7 - 0.02)
            entity.position.copy(eye).addScaledVector(offset, shown)
          }
        }
        entity.lookAt(eye)
        fade(visibility())
        fadeBlockers(dt)
      },

      destroy() {
        unfade()
        for (const [e, f] of faded) restore(e, f)
        faded.clear()
      },
    }
  },
})
