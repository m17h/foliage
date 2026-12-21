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
import { assignClips, type AnimatorFile } from '@shared/animator'
import { AnimRig } from './anim/rig'
import { ClipSampler, Pose } from './anim/sampler'
import { partScene } from './parts'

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
  /** The character animator's overrides from `<model>.animator.json` (null without the file). */
  animatorFile: AnimatorFile | null = null
  /** A bone holding a blade along its +Z that clips for empty hands should keep pointing down (the built-in hero's sword hand), or null. */
  bladeBone: string | null = null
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
  private standing: Box3 | null = null
  private disposed = false
  /** Parts shown on their own, by key (they share this model's geometry and materials). */
  private readonly partCache = new Map<string, ModelTemplate | null>()
  private readonly shared: boolean

  /** `shared`: the geometry and materials belong to another template, which disposes them. */
  constructor(source: ModelTemplateSource, shared = false) {
    this.shared = shared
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

  /**
   * One part of the model as a model of its own (`model.part`), in the file's
   * coordinates; null when there is no such part, or the model has a skeleton
   * (its parts move with its bones).
   */
  part(key: string): ModelTemplate | null {
    if (!key) return this
    let part = this.partCache.get(key)
    if (part === undefined) {
      const scene = this.skinned || this.disposed ? null : partScene(this.scene, key)
      part = scene ? new ModelTemplate({ scene, animations: [], info: this.info }, true) : null
      this.partCache.set(key, part)
    }
    return part
  }

  /** A new copy of the model's objects (own bones and skeletons, shared geometry and materials). */
  instantiate(): Object3D {
    if (this.disposed) throw new Error('This model was unloaded.')
    return cloneSkinned(this.scene)
  }

  /**
   * Bounds of the model standing as a character stands (file coordinates;
   * cached): the first frame of its standing (idle) clip when it has one,
   * otherwise the rest pose with the arms let down (a T-pose's arms don't
   * count, only the shoulders). Characters' automatic colliders fit this, so
   * a T-posed file doesn't get a capsule as wide as its arm span. Models
   * without a skeleton: the rest bounds.
   */
  standingBounds(target = new Box3()): Box3 {
    if (this.standing) return target.copy(this.standing)
    let box = this.bounds.clone()
    if (this.skinned && !this.disposed) {
      try {
        box = this.measureStanding() ?? box
      } catch {
        // The rest bounds are a safe answer.
      }
    }
    this.standing = box
    return target.copy(box)
  }

  /** The clip a character stands with (its animator's "Standing"), or null. */
  standingClip(): string | null {
    if (!this.skinned) return null
    const names = this.clipInfo.map((c) => ({ name: c.name, duration: c.duration, available: true }))
    return assignClips(names, this.animatorFile, ['idle']).clips.idle[0] ?? null
  }

  private measureStanding(): Box3 | null {
    const slots = this.motion?.mapping.slots ?? {}
    const armRoots = ['upperarm_l', 'upperarm_r'].map((n) => slots[n]).filter((n): n is string => !!n)
    const legRoots = ['thigh_l', 'thigh_r'].map((n) => slots[n]).filter((n): n is string => !!n)
    if (armRoots.length < 2) return null
    const instance = this.instantiate()
    // The standing clip's first frame, when there is one.
    const idle = this.standingClip()
    const clip = idle ? this.clip(idle, true) : null
    if (clip) {
      // The engine's own sampler: tracks for bones this model lacks (fingers) are skipped quietly.
      const rig = new AnimRig(instance, this.motion?.mapping ?? null)
      const pose = new ClipSampler(clip, rig).sample(0, new Pose(rig.count))
      rig.nodes.forEach((node, i) => {
        node.position.fromArray(pose.t, i * 3)
        node.quaternion.fromArray(pose.r, i * 4)
        node.scale.fromArray(pose.s, i * 3)
      })
    }
    instance.updateMatrixWorld(true)
    // Width and depth: the trunk (not the arms, which swing and stick out in a T-pose, nor the legs, which
    // stride) plus the shoulders and a hanging arm's thickness. Height: the whole body but the arms.
    const arm = new Set<string>()
    for (const root of armRoots) instance.getObjectByName(root)?.traverse((o) => o.name && arm.add(o.name))
    const leg = new Set<string>()
    for (const root of legRoots) instance.getObjectByName(root)?.traverse((o) => o.name && leg.add(o.name))
    const box = new Box3()
    const trunk = new Box3()
    instance.traverse((object) => {
      const mesh = object as SkinnedMesh
      if (!mesh.isMesh) return
      const position = mesh.geometry.getAttribute('position')
      const index = mesh.geometry.getAttribute('skinIndex')
      const weight = mesh.geometry.getAttribute('skinWeight')
      const bones = mesh.isSkinnedMesh ? mesh.skeleton.bones : null
      if (!position) return
      const stride = Math.max(1, Math.floor(position.count / BOUNDS_VERTEX_BUDGET))
      for (let i = 0; i < position.count; i += stride) {
        if (bones && index && weight) {
          let best = 0
          let bw = -1
          for (let k = 0; k < 4; k++) {
            const w = weight.getComponent(i, k)
            if (w > bw) {
              bw = w
              best = index.getComponent(i, k)
            }
          }
          const name = bones[best]?.name ?? ''
          if (arm.has(name)) continue
          mesh.getVertexPosition(i, _v).applyMatrix4(mesh.matrixWorld)
          box.expandByPoint(_v)
          if (!leg.has(name)) trunk.expandByPoint(_v)
          continue
        }
        mesh.getVertexPosition(i, _v)
        box.expandByPoint(_v.applyMatrix4(mesh.matrixWorld))
        trunk.expandByPoint(_v)
      }
    })
    if (!trunk.isEmpty()) {
      box.min.x = trunk.min.x
      box.max.x = trunk.max.x
      box.min.z = trunk.min.z
      box.max.z = trunk.max.z
    }
    if (!box.isEmpty()) {
      const height = box.max.y - box.min.y
      for (const root of armRoots) {
        const shoulder = instance.getObjectByName(root)!.getWorldPosition(_v)
        box.expandByPoint(_v.set(shoulder.x + Math.sign(shoulder.x || 1) * height * 0.04, box.min.y + height * 0.5, shoulder.z))
      }
    }
    return box.isEmpty() ? null : box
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
    for (const part of this.partCache.values()) part?.dispose()
    if (this.shared) return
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
