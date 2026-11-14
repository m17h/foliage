/**
 * World matrices without recomputing what did not move, and one walk of the
 * scene per frame instead of one per consumer.
 *
 * three.js recomputes every object's local and world matrix on every
 * `updateMatrixWorld()`, and the renderer calls it again inside each
 * `render()`. Most objects of a big scene stand still. `updateWorldMatrices`
 * does what three does (same matrices, same order, same rules for
 * `matrixAutoUpdate`, `matrixWorldAutoUpdate` and `matrixWorldNeedsUpdate`),
 * but remembers the position, rotation, scale and parent each object's
 * matrix was made from and skips objects (and their children) where none of
 * them changed. Writes to `position`, `quaternion`, `rotation` and `scale`
 * are seen the next time, wherever they come from. Objects with their own
 * `updateMatrixWorld` (cameras, terrain roots) are left to it.
 *
 * Each recomputed world matrix bumps the object's `matrixVersion`, so
 * consumers can tell what moved (physics syncing fixed bodies, shadow
 * bounds, instanced copies) without comparing matrices.
 *
 * `SceneScan.update` also gathers what the frame's consumers used to find
 * with their own `traverseVisible` (visible meshes and lights), in the same
 * order, and a signature that changes when the set of visible things does.
 */
import { Object3D, type DirectionalLight, type Light, type Mesh } from 'three'

const baseUpdate = Object3D.prototype.updateMatrixWorld

/** Installed on scenes by useFastMatrices; counts as three's own here. */
const fastUpdate = function (this: Object3D, force?: boolean): void {
  updateWorldMatrices(this, force ?? false)
}

/** Updates itself by rules of its own (a camera's inverse, a terrain root): left to them. */
const ownRules = (o: Object3D) => o.updateMatrixWorld !== baseUpdate && o.updateMatrixWorld !== fastUpdate

/** Fields kept on tracked objects (hidden from the public types). */
interface Tracked extends Object3D {
  /** Position xyz, quaternion xyzw, scale xyz the local matrix was composed from. */
  __pose?: Float64Array
  /** Parent the world matrix was made under. */
  __poseParent?: Object3D | null
  /** Bumped each time the world matrix is recomputed. */
  matrixVersion?: number
}

/** Stats of the last walk (for the profiler and tests). */
export const walkStats = { visited: 0, recomputed: 0 }

/** Version of an object's world matrix (changes whenever it is recomputed by a walk); -1 when not tracked. */
export function matrixVersion(object: Object3D): number {
  return (object as Tracked).matrixVersion ?? -1
}

function poseChanged(o: Tracked): boolean {
  const pose = o.__pose
  if (!pose || o.__poseParent !== o.parent || (o as { pivot?: unknown }).pivot) return true
  const p = o.position
  // The quaternion's own fields (its x/y/z/w are getters).
  const q = o.quaternion as unknown as { _x: number; _y: number; _z: number; _w: number }
  const s = o.scale
  return pose[0] !== p.x || pose[1] !== p.y || pose[2] !== p.z || pose[3] !== q._x || pose[4] !== q._y || pose[5] !== q._z || pose[6] !== q._w || pose[7] !== s.x || pose[8] !== s.y || pose[9] !== s.z
}

function remember(o: Tracked): void {
  const pose = (o.__pose ??= new Float64Array(10))
  const p = o.position
  const q = o.quaternion
  const s = o.scale
  pose[0] = p.x
  pose[1] = p.y
  pose[2] = p.z
  pose[3] = q.x
  pose[4] = q.y
  pose[5] = q.z
  pose[6] = q.w
  pose[7] = s.x
  pose[8] = s.y
  pose[9] = s.z
  o.__poseParent = o.parent
}

/** Marks a subtree that three updated by itself as changed (its own updateMatrixWorld ran). */
function bumpAll(o: Tracked): void {
  o.matrixVersion = (o.matrixVersion ?? 0) + 1
  o.__pose = undefined
  const children = o.children
  for (let i = 0; i < children.length; i++) bumpAll(children[i] as Tracked)
}

function walk(o: Tracked, force: boolean): void {
  if (ownRules(o)) {
    // Its own rules (a camera's inverse, a terrain root): let it update itself and its children.
    o.updateMatrixWorld(force)
    bumpAll(o)
    return
  }
  if (!o.matrixAutoUpdate) {
    // A matrix set by hand: three applies it every frame (its root always changes), and so do we. Few objects do this.
    force = true
  } else if (poseChanged(o)) {
    o.updateMatrix()
    remember(o)
  }
  if (o.matrixWorldNeedsUpdate || force) {
    if (o.matrixWorldAutoUpdate === true) {
      const parent = o.parent
      if (parent === null) o.matrixWorld.copy(o.matrix)
      else o.matrixWorld.multiplyMatrices(parent.matrixWorld, o.matrix)
      o.matrixVersion = (o.matrixVersion ?? 0) + 1
      walkStats.recomputed++
    }
    o.matrixWorldNeedsUpdate = false
    force = true
  }
  const children = o.children
  for (let i = 0, l = children.length; i < l; i++) walk(children[i] as Tracked, force)
}

/** `root.updateMatrixWorld(force)`, skipping what did not change. */
export function updateWorldMatrices(root: Object3D, force = false): void {
  walkStats.visited = 0
  walkStats.recomputed = 0
  walk(root as Tracked, force)
}

let chainStamp = 0

/** Starts a round of `updateChain` calls (ancestors shared by several objects are checked once per round). */
export function beginChains(): void {
  chainStamp++
}

/**
 * Brings one object's world matrix up to date, and its ancestors' up to `root`
 * (excluded, assumed current), by the same rules as the walk; the rest of the
 * scene is not visited (physics needs only its bodies). Children of anything
 * recomputed here are marked so the next walk recomputes them too. Returns
 * true when the object's world matrix changed.
 */
export function updateChain(object: Object3D, root: Object3D): boolean {
  const o = object as Tracked & { __chainStamp?: number; __chainChanged?: boolean }
  if (o.__chainStamp === chainStamp) return o.__chainChanged === true
  o.__chainStamp = chainStamp
  const parent = o.parent
  let changed = false
  if (parent && parent !== root) {
    if (ownRules(parent)) {
      // Its own rules (a camera, a terrain root): update the way three does and assume it changed.
      parent.updateWorldMatrix(true, false)
      changed = true
    } else changed = updateChain(parent, root)
  }
  if (ownRules(o)) {
    o.updateWorldMatrix(false, false)
    o.__chainChanged = true
    return true
  }
  if (!o.matrixAutoUpdate) changed = true
  else if (poseChanged(o)) {
    o.updateMatrix()
    remember(o)
  }
  if (o.matrixWorldNeedsUpdate || changed) {
    if (o.matrixWorldAutoUpdate === true) {
      if (parent === null) o.matrixWorld.copy(o.matrix)
      else o.matrixWorld.multiplyMatrices(parent.matrixWorld, o.matrix)
      o.matrixVersion = (o.matrixVersion ?? 0) + 1
    }
    o.matrixWorldNeedsUpdate = false
    changed = true
    // Its other children follow at the next walk.
    const children = o.children
    for (let i = 0; i < children.length; i++) children[i]!.matrixWorldNeedsUpdate = true
  }
  o.__chainChanged = changed
  return changed
}

/**
 * Makes `scene.updateMatrixWorld()` (which WebGLRenderer calls inside every
 * render) skip what did not change. Only this scene object changes; nothing
 * global is patched.
 */
export function useFastMatrices(scene: Object3D): void {
  scene.updateMatrixWorld = fastUpdate
}

/** What a frame needs to know about the visible scene, gathered in one walk. */
export class SceneScan {
  /** Visible meshes (every ancestor visible), in scene order. */
  readonly meshes: Mesh[] = []
  /** Visible directional lights, in scene order. */
  readonly directional: DirectionalLight[] = []
  /** Visible point and spot lights, in scene order. */
  readonly pointAndSpot: Light[] = []
  /** Every visible light (ambient and hemisphere included), in scene order. */
  readonly lights: Light[] = []
  /** Changes when the visible objects change (added, removed, shown, hidden, reparented). */
  signature = 0
  /** World matrices recomputed by this walk. */
  moved = 0
  /** Objects visited. */
  objects = 0
  private sig = 0
  private visited = 0
  private skip: Object3D | null = null

  /** Updates world matrices of `root` (as updateWorldMatrices) and gathers the visible meshes and lights. `skip` is left out (with its children). */
  update(root: Object3D, skip: Object3D | null = null): void {
    this.meshes.length = 0
    this.directional.length = 0
    this.pointAndSpot.length = 0
    this.lights.length = 0
    this.sig = 0
    this.skip = skip
    this.visited = 0
    walkStats.recomputed = 0
    this.visit(root as Tracked, false, true, 1)
    this.signature = this.sig
    this.moved = walkStats.recomputed
    this.objects = this.visited
  }

  private visit(o: Tracked, force: boolean, visible: boolean, depth: number): void {
    if (o === this.skip) return
    this.visited++
    visible = visible && o.visible
    if (ownRules(o)) {
      o.updateMatrixWorld(force)
      bumpAll(o)
      if (visible) this.gather(o, depth)
      return
    }
    if (!o.matrixAutoUpdate) {
      // A matrix set by hand: three applies it every frame (its root always changes), and so do we. Few objects do this.
      force = true
    } else if (poseChanged(o)) {
      o.updateMatrix()
      remember(o)
    }
    if (o.matrixWorldNeedsUpdate || force) {
      if (o.matrixWorldAutoUpdate === true) {
        const parent = o.parent
        if (parent === null) o.matrixWorld.copy(o.matrix)
        else o.matrixWorld.multiplyMatrices(parent.matrixWorld, o.matrix)
        o.matrixVersion = (o.matrixVersion ?? 0) + 1
        walkStats.recomputed++
      }
      o.matrixWorldNeedsUpdate = false
      force = true
    }
    if (visible) this.collect(o, depth)
    const children = o.children
    for (let i = 0, l = children.length; i < l; i++) this.visit(children[i] as Tracked, force, visible, depth + 1)
  }

  private collect(o: Object3D, depth: number): void {
    // Visible objects and where they sit: any change to the set changes the signature.
    // Kept within small integers (no number boxed per object).
    this.sig = (Math.imul(this.sig ^ o.id, 0x01000193) + depth) & 0x3fffffff
    if ((o as Mesh).isMesh) {
      this.meshes.push(o as Mesh)
      return
    }
    if (!(o as Light).isLight) return
    this.lights.push(o as Light)
    if ((o as DirectionalLight).isDirectionalLight) this.directional.push(o as DirectionalLight)
    else if ((o as Light & { isPointLight?: boolean }).isPointLight || (o as Light & { isSpotLight?: boolean }).isSpotLight) this.pointAndSpot.push(o as Light)
  }

  /** A subtree updated by its own rules: gather its visible things without touching matrices. */
  private gather(o: Object3D, depth: number): void {
    if (o === this.skip || !o.visible) return
    this.collect(o, depth)
    const children = o.children
    for (let i = 0; i < children.length; i++) this.gather(children[i]!, depth + 1)
  }
}
