/**
 * What the bake reads from a model's skeleton, outside the renderer: where
 * the face is and which way it looks, which bones are feet, which parts are
 * long and thin (blades, staffs, thin limbs) and where their ends are. A
 * `Poser` poses its own copy of the model at any clip time; `project` maps
 * model points to frame pixels with exactly the renderer's camera (the same
 * placement, model turn, Y scale, pitch, pixels per meter and pivot), so
 * marks drawn from it land on the rendered pixels.
 */
import { AnimationMixer, Matrix4, Quaternion, Vector3, type AnimationClip, type Bone, type BufferGeometry, type Object3D, type SkinnedMesh } from 'three'
import type { ModelTemplate } from '@runtime/render/models'

export interface ThinBone {
  bone: string
  /** Ends of the part in bind (world) space. */
  a: Vector3
  b: Vector3
  /** Length and thickness in meters (geometry of the vertices it carries). */
  length: number
  thickness: number
}

export interface RigFacts {
  head: string | null
  /** Eye points in bind space (left, right) and the head's forward axis in its own space. */
  eyes: [Vector3, Vector3] | null
  headForwardLocal: Vector3 | null
  feet: string[]
  /** Long thin parts by bone name. */
  thin: Map<string, ThinBone>
}

const HEAD = /^(.*[^a-z])?head$/i
const FOOT = /foot|toe|ankle/i

/** Reads a template once (bind pose geometry per bone). */
export function rigFacts(template: ModelTemplate): RigFacts {
  const scene = template.scene
  scene.updateMatrixWorld(true)
  const bones: Bone[] = []
  scene.traverse((o) => {
    if ((o as Bone).isBone) bones.push(o as Bone)
  })
  const head = bones.find((b) => b.name === 'Head') ?? bones.find((b) => HEAD.test(b.name.replace(/[._\-\s]/g, '')) && !/end|top|nub/i.test(b.name)) ?? null
  const feet = bones.filter((b) => FOOT.test(b.name) && !/end|nub/i.test(b.name)).map((b) => b.name)
  // Vertices per bone (strongest weight), in bind world space.
  const perBone = new Map<string, Vector3[]>()
  const v = new Vector3()
  scene.traverse((o) => {
    const mesh = o as SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    const g = mesh.geometry as BufferGeometry
    const pos = g.getAttribute('position')
    const idx = g.getAttribute('skinIndex')
    const wts = g.getAttribute('skinWeight')
    if (!pos || !idx || !wts) return
    const step = Math.max(1, Math.floor(pos.count / 20000))
    for (let i = 0; i < pos.count; i += step) {
      let best = 0
      let bw = -1
      for (let k = 0; k < 4; k++) {
        const w = wts.getComponent(i, k)
        if (w > bw) {
          bw = w
          best = idx.getComponent(i, k)
        }
      }
      const bone = mesh.skeleton.bones[best]
      if (!bone) continue
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix)
      const list = perBone.get(bone.name) ?? []
      list.push(v.clone())
      perBone.set(bone.name, list)
    }
  })
  // Long thin parts: principal axis of the bone's vertices.
  const thin = new Map<string, ThinBone>()
  for (const [name, pts] of perBone) {
    if (pts.length < 8) continue
    const c = new Vector3()
    for (const p of pts) c.add(p)
    c.divideScalar(pts.length)
    const axis = principalAxis(pts, c)
    let lo = Infinity
    let hi = -Infinity
    let wide = 0
    const d = new Vector3()
    for (const p of pts) {
      d.subVectors(p, c)
      const t = d.dot(axis)
      lo = Math.min(lo, t)
      hi = Math.max(hi, t)
      wide = Math.max(wide, d.sub(axis.clone().multiplyScalar(t)).length())
    }
    const length = hi - lo
    const thickness = wide * 2
    if (length < 0.05) continue
    thin.set(name, { bone: name, a: c.clone().addScaledVector(axis, lo), b: c.clone().addScaledVector(axis, hi), length, thickness })
  }
  // Eyes: on the front of the head's vertices, 45% up, 22% out from the middle.
  let eyes: [Vector3, Vector3] | null = null
  let headForwardLocal: Vector3 | null = null
  if (head) {
    const pts = perBone.get(head.name) ?? []
    if (pts.length >= 8) {
      const min = new Vector3(Infinity, Infinity, Infinity)
      const max = new Vector3(-Infinity, -Infinity, -Infinity)
      for (const p of pts) {
        min.min(p)
        max.max(p)
      }
      const y = min.y + (max.y - min.y) * 0.45
      const cx = (min.x + max.x) / 2
      const dx = (max.x - min.x) * 0.2
      eyes = [new Vector3(cx + dx, y, max.z), new Vector3(cx - dx, y, max.z)]
      // The model's front (+Z) in the head's own axes at rest.
      const q = head.getWorldQuaternion(new Quaternion()).invert()
      headForwardLocal = new Vector3(0, 0, 1).applyQuaternion(q)
    }
  }
  return { head: head?.name ?? null, eyes, headForwardLocal, feet, thin }
}

function principalAxis(pts: readonly Vector3[], c: Vector3): Vector3 {
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0
  for (const p of pts) {
    const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z
    xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z
  }
  let v = new Vector3(1, 1, 1).normalize()
  for (let k = 0; k < 24; k++) {
    const n = new Vector3(xx * v.x + xy * v.y + xz * v.z, xy * v.x + yy * v.y + yz * v.z, xz * v.x + yz * v.y + zz * v.z)
    if (n.lengthSq() < 1e-12) break
    v = n.normalize()
  }
  return v
}

/** Poses a private copy of a model; skinning matrices per bone. */
export class Poser {
  readonly instance: Object3D
  private readonly mixer: AnimationMixer
  private readonly bones = new Map<string, Bone>()
  private readonly boneInverse = new Map<string, Matrix4>()

  constructor(template: ModelTemplate) {
    this.instance = template.instantiate()
    this.mixer = new AnimationMixer(this.instance)
    this.instance.traverse((o) => {
      const mesh = o as SkinnedMesh
      if (mesh.isSkinnedMesh) mesh.skeleton.bones.forEach((b, i) => this.boneInverse.set(b.name, mesh.skeleton.boneInverses[i]!))
      if ((o as Bone).isBone) this.bones.set(o.name, o as Bone)
    })
  }

  pose(clip: AnimationClip | null, time: number): void {
    this.mixer.stopAllAction()
    this.mixer.update(0)
    if (clip) {
      const action = this.mixer.clipAction(clip)
      action.reset()
      action.play()
      action.time = Math.min(Math.max(0, time), Math.max(0, clip.duration - 1e-4))
      action.paused = false
      this.mixer.update(0)
    }
    this.instance.updateMatrixWorld(true)
  }

  /** A bind-space point carried by a bone, in posed model (file) space. */
  posed(bone: string, bind: Vector3, out = new Vector3()): Vector3 | null {
    const b = this.bones.get(bone)
    const inv = this.boneInverse.get(bone)
    if (!b || !inv) return null
    return out.copy(bind).applyMatrix4(inv).applyMatrix4(b.matrixWorld)
  }

  boneWorld(bone: string, out = new Vector3()): Vector3 | null {
    const b = this.bones.get(bone)
    return b ? b.getWorldPosition(out) : null
  }

  boneQuaternion(bone: string): Quaternion | null {
    const b = this.bones.get(bone)
    return b ? b.getWorldQuaternion(new Quaternion()) : null
  }

  dispose(): void {
    this.mixer.stopAllAction()
    this.mixer.uncacheRoot(this.instance)
  }
}

export interface Projection {
  /** Placement of the model (file space -> entity space): uniform scale and offset (yaw 0). */
  fit: { scale: number; position: [number, number, number] }
  facing: number
  pitch: number
  yScale: number
  pixelsPerUnit: number
  pivot: [number, number]
  /** Camera target (entity space). */
  target: [number, number, number]
  /** Camera distance from the target (depth reference, as the renderer's). */
  distance: number
}

/** Frame pixel (x right, y down, fractional) and depth (meters from the camera plane) of a model-space point. */
export function project(p: Vector3, view: Projection): { x: number; y: number; depth: number } {
  const s = view.fit.scale
  const ex = p.x * s + view.fit.position[0]
  const ey = (p.y * s + view.fit.position[1]) * view.yScale
  const ez = p.z * s + view.fit.position[2]
  const yaw = (view.facing * Math.PI) / 180
  const c = Math.cos(yaw)
  const sn = Math.sin(yaw)
  const x = c * ex + sn * ez - view.target[0]
  const z = -sn * ex + c * ez - view.target[2]
  const y = ey - view.target[1]
  const pitch = (view.pitch * Math.PI) / 180
  const vy = y * Math.cos(pitch) - z * Math.sin(pitch)
  const toward = y * Math.sin(pitch) + z * Math.cos(pitch)
  return { x: view.pivot[0] + x * view.pixelsPerUnit, y: view.pivot[1] - vy * view.pixelsPerUnit, depth: view.distance - toward }
}

/** A direction in model space turned to the camera's view (z toward the viewer). */
export function viewDirection(d: Vector3, view: Pick<Projection, 'facing' | 'pitch'>): Vector3 {
  const yaw = (view.facing * Math.PI) / 180
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  const x = c * d.x + s * d.z
  const z = -s * d.x + c * d.z
  const pitch = (view.pitch * Math.PI) / 180
  return new Vector3(x, d.y * Math.cos(pitch) - z * Math.sin(pitch), d.y * Math.sin(pitch) + z * Math.cos(pitch))
}
