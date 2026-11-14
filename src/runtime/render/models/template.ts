/**
 * A loaded model, ready to be shown by any number of entities without
 * parsing the file again. `instantiate()` clones the scene graph (skinned
 * meshes get their own skeleton bound to their own bones, via three's
 * SkeletonUtils) while every copy shares the same geometries, materials and
 * textures. The template itself is never drawn.
 *
 * Cameras and lights stored in the file are removed (scenes use their own
 * camera and light entities). Skinned meshes are never frustum culled: their
 * bounds change with the animation, and characters are few.
 */
import {
  AnimationMixer,
  Box3,
  Mesh,
  Vector3,
  type AnimationClip,
  type BufferGeometry,
  type Material,
  type Object3D,
  type SkinnedMesh,
  type Texture,
} from 'three'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import { findClip, makeInPlace, skeletonRoots, type ClipInfo } from './animation'
import type { GltfInfo } from './gltf-info'
import type { ModelMotion, MotionClipInfo } from './motion'

export interface ModelTemplateSource {
  /** The file's default scene as three.js objects. */
  scene: Object3D
  animations: AnimationClip[]
  info: GltfInfo
}

/** Triangles of a model in its own coordinates (rest pose), for `mesh` colliders and hulls. */
export interface ModelTriangles {
  vertices: Float32Array
  indices: Uint32Array
}

const _v = new Vector3()
/** Vertices read per mesh when sampling animated bounds; denser meshes are subsampled. */
const BOUNDS_VERTEX_BUDGET = 20000

export class ModelTemplate {
  readonly scene: Object3D
  /** The file's own clips. */
  readonly clips: readonly AnimationClip[]
  /** The file's own clips with durations. */
  readonly ownClipInfo: readonly ClipInfo[]
  /**
   * Animation libraries the model uses (its `.motion.json` sidecar), or null.
   * Their clips play, preview and bake like the file's own.
   */
  motion: ModelMotion | null = null
  readonly info: GltfInfo
  /** Bounds of the rest pose in the file's coordinates (skinning applied). */
  readonly bounds = new Box3()
  /** Has at least one skinned mesh. */
  readonly skinned: boolean
  /** Topmost bones of its skeletons (where root motion lives). */
  readonly roots: readonly string[]
  /** Bone names (three's spelling), in hierarchy order. */
  readonly bones: readonly string[]
  /** Named objects (bones and nodes) by name. */
  readonly names: readonly string[]
  private readonly inPlace = new Map<AnimationClip, AnimationClip>()
  private triangles: ModelTriangles | null = null
  private disposed = false

  constructor(source: ModelTemplateSource) {
    const scene = source.scene
    // Cameras and lights of the file are not used.
    const extras: Object3D[] = []
    scene.traverse((object) => {
      if ((object as { isCamera?: boolean }).isCamera || (object as { isLight?: boolean }).isLight) extras.push(object)
    })
    for (const object of extras) object.removeFromParent()
    let skinned = false
    const bones: string[] = []
    const names: string[] = []
    scene.traverse((object) => {
      if (object.name) names.push(object.name)
      if ((object as { isBone?: boolean }).isBone && object.name) bones.push(object.name)
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      if ((mesh as SkinnedMesh).isSkinnedMesh) {
        skinned = true
        mesh.frustumCulled = false
      }
      const geometry = mesh.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    })
    this.scene = scene
    this.clips = source.animations
    this.ownClipInfo = source.animations.map((clip) => ({ name: clip.name, duration: Math.round(clip.duration * 1000) / 1000 }))
    this.info = source.info
    this.skinned = skinned
    this.bones = bones
    this.names = names
    this.roots = skeletonRoots(scene)
    scene.updateMatrixWorld(true)
    // Precise: vertex positions with skinning applied (the rest pose), not the bind-pose boxes.
    this.bounds.setFromObject(scene, true)
  }

  /** Every clip the model can play: its own, then those of its libraries (with `source`). */
  get clipInfo(): readonly (ClipInfo | MotionClipInfo)[] {
    const library = this.motion?.clipInfo
    return library?.length ? [...this.ownClipInfo, ...library] : this.ownClipInfo
  }

  /** Uses a model's libraries (set by the loader before the model is shown). */
  attachMotion(motion: ModelMotion | null): void {
    this.motion = motion
  }

  /** The clip exists (own or from a library; exact name or ignoring case). */
  hasClip(name: string): boolean {
    return findClip(this.clips, name) !== null || !!this.motion?.sourceOf(name)
  }

  /**
   * A clip by name (see findClip), the model's own first, then its libraries'
   * (retargeted onto this skeleton on first use). With `inPlace`, the copy
   * without horizontal root motion.
   */
  clip(name: string, inPlace: boolean): AnimationClip | null {
    const clip = findClip(this.clips, name) ?? this.motion?.clip(name) ?? null
    if (!clip || !inPlace) return clip
    let copy = this.inPlace.get(clip)
    if (!copy) {
      copy = makeInPlace(clip, this.roots)
      this.inPlace.set(clip, copy)
    }
    return copy
  }

  /** A new copy of the model's objects (own bones and skeletons, shared geometry and materials). */
  instantiate(): Object3D {
    if (this.disposed) throw new Error('This model was unloaded.')
    return cloneSkinned(this.scene)
  }

  /** Every triangle of the rest pose, merged, in the file's coordinates. Cached. */
  collisionTriangles(): ModelTriangles {
    if (this.triangles) return this.triangles
    const positions: number[] = []
    const indices: number[] = []
    this.scene.updateMatrixWorld(true)
    this.scene.traverse((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh || (mesh as { isLine?: boolean }).isLine) return
      const geometry = mesh.geometry as BufferGeometry
      const position = geometry.getAttribute('position')
      if (!position) return
      const base = positions.length / 3
      for (let i = 0; i < position.count; i++) {
        mesh.getVertexPosition(i, _v)
        _v.applyMatrix4(mesh.matrixWorld)
        positions.push(_v.x, _v.y, _v.z)
      }
      const index = geometry.getIndex()
      const groups = geometry.drawRange
      if (index) {
        const end = Math.min(index.count, groups.start + groups.count)
        for (let i = groups.start; i + 2 < end; i += 3) indices.push(base + index.getX(i), base + index.getX(i + 1), base + index.getX(i + 2))
      } else {
        for (let i = 0; i + 2 < position.count; i += 3) indices.push(base + i, base + i + 1, base + i + 2)
      }
    })
    this.triangles = { vertices: new Float32Array(positions), indices: new Uint32Array(indices) }
    return this.triangles
  }

  /**
   * Bounds of the model over animations, in the file's coordinates: the rest
   * pose plus `samples` evenly spaced poses of each clip (both ends included).
   * Used to frame every frame of a bake identically.
   */
  animatedBounds(clipNames: readonly string[] | 'all', options: { samples?: number; inPlace?: boolean } = {}, target = new Box3()): Box3 {
    target.copy(this.bounds)
    const clips = (clipNames === 'all' ? this.clips.map((c) => c.name) : clipNames)
      .map((name) => this.clip(name, options.inPlace ?? true))
      .filter((clip): clip is AnimationClip => clip !== null)
    if (clips.length === 0) return target
    const instance = this.instantiate()
    const mixer = new AnimationMixer(instance)
    const samples = Math.max(2, Math.round(options.samples ?? 12))
    for (const clip of clips) {
      const action = mixer.clipAction(clip)
      action.play()
      for (let i = 0; i < samples; i++) {
        const time = (clip.duration * i) / (samples - 1)
        // Just short of the end: a looping clip at exactly its duration wraps to 0.
        mixer.setTime(Math.min(time, Math.max(0, clip.duration - 1e-4)))
        instance.updateMatrixWorld(true)
        expandByVertices(instance, target)
      }
      action.stop()
      mixer.uncacheAction(clip)
    }
    mixer.uncacheRoot(instance)
    return target
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const geometries = new Set<BufferGeometry>()
    const materials = new Set<Material>()
    this.scene.traverse((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      geometries.add(mesh.geometry)
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material)
      ;(mesh as SkinnedMesh).skeleton?.dispose()
    })
    const textures = new Set<Texture>()
    for (const material of materials) {
      for (const value of Object.values(material)) if ((value as Texture | null)?.isTexture) textures.add(value as Texture)
      material.dispose()
    }
    for (const texture of textures) texture.dispose()
    for (const geometry of geometries) geometry.dispose()
  }
}

/** Grows `box` by the posed vertices of every mesh under `root` (world matrices must be current). */
export function expandByVertices(root: Object3D, box: Box3): Box3 {
  root.traverseVisible((object) => {
    const mesh = object as Mesh
    if (!mesh.isMesh) return
    const position = mesh.geometry.getAttribute('position')
    if (!position) return
    const stride = Math.max(1, Math.floor(position.count / BOUNDS_VERTEX_BUDGET))
    for (let i = 0; i < position.count; i += stride) {
      mesh.getVertexPosition(i, _v)
      box.expandByPoint(_v.applyMatrix4(mesh.matrixWorld))
    }
  })
  return box
}
