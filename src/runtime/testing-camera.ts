/**
 * Test helper: watches a third-person camera frame by frame and counts what a
 * player would call a bad view. Used by the camera's tests and its benchmark
 * audit (Vitest, Node; no WebGL).
 *
 * Per frame:
 * - `inSolid`: the camera point is inside a solid collider (`inCharacter`: another character's);
 * - `nearClip`: a drawn collider is within the near plane's reach (the lens cuts into it);
 * - `inDrawn`: the camera is inside something drawn and not see-through (a
 *   closed-surface test: most rays from the camera leave through back faces);
 * - `hidden`: no part of the character can be seen: everything between is drawn
 *   and solid-looking, it is off screen, or it is faded out.
 */
import { Box3, DoubleSide, Matrix3, PerspectiveCamera, Quaternion, Raycaster, Vector3, type Material, type Mesh, type Object3D } from 'three'
import type { Entity } from './api'
import type { TestGame } from './testing'

export interface CameraFrame {
  t: number
  camera: Vector3
  hero: Vector3
  distance: number
  inSolid: boolean
  inCharacter: boolean
  /** What drawn and solid is within the near plane's reach, if anything. */
  nearClip: string | null
  inDrawn: string | null
  hidden: 'blocked' | 'faded' | 'off-screen' | null
  blocker: string | null
}

export interface CameraReport {
  frames: number
  inSolid: number
  inCharacter: number
  nearClip: number
  inDrawn: number
  hidden: number
  /** Frames inside a run of hidden frames longer than 0.3 s. */
  hiddenLong: number
  /** Longest run of hidden frames, seconds. */
  longestHidden: number
  /** Mean change of the camera's distance to the character per frame (m): jitter and zooming. */
  meanDistanceChange: number
  /** Times the distance turned from growing to shrinking (or back) by more than 5 cm. */
  zoomReversals: number
  /** A few frames worth looking at. */
  notes: string[]
}

const isCharacter = (e: Entity) => e.behaviors.some((b) => /Character$|^(Enemy|Companion|Wanderer|Patroller)$/.test(b))

const DIRS = [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, -1, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1)]

function nameOf(o: Object3D): string {
  for (let x: Object3D | null = o; x; x = x.parent) if (x.name) return x.name
  return o.type
}

/** See-through: hidden, faded, glass. */
function seeThrough(mesh: Mesh): boolean {
  for (let x: Object3D | null = mesh; x; x = x.parent) if (!x.visible) return true
  const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Material[]
  return materials.every((m) => !m || !m.visible || (m.transparent && m.opacity < 0.6))
}

export class CameraWatch {
  readonly frames: CameraFrame[] = []
  private readonly ray = new Raycaster()
  private readonly view = new PerspectiveCamera(60, 16 / 9, 0.1, 1000)
  private readonly box = new Box3()
  private readonly heroBox = new Box3()

  constructor(
    private readonly t: TestGame,
    private readonly cameraEntity: Entity,
    private readonly hero: Entity,
  ) {}

  private heroRoots(): Object3D[] {
    const roots: Object3D[] = []
    for (const e of this.t.game.entities) {
      let owned = false
      for (let x: Entity | null = e; x; x = x.parent) if (x === this.hero) owned = true
      if (!owned) continue
      if (e.mesh) roots.push(e.mesh)
      if (e.model?.object) roots.push(e.model.object)
    }
    return roots
  }

  private meshes(skip: Set<Object3D>): Mesh[] {
    const out: Mesh[] = []
    this.t.world.root.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh || skip.has(o) || !mesh.geometry?.attributes?.position) return
      out.push(mesh)
    })
    return out
  }

  /** Whether `point` is inside the closed surface of `mesh` (most rays leave through its back faces). */
  private inside(mesh: Mesh, point: Vector3): boolean {
    const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Material[]
    const sides = materials.map((m) => m.side)
    for (const m of materials) m.side = DoubleSide
    let out = 0
    const normal = new Matrix3().getNormalMatrix(mesh.matrixWorld)
    try {
      for (const dir of DIRS) {
        this.ray.set(point, dir)
        this.ray.near = 0
        this.ray.far = 50
        const hit = this.ray.intersectObject(mesh, false)[0]
        if (!hit?.face) continue
        const n = hit.face.normal.clone().applyMatrix3(normal)
        if (n.dot(dir) > 0) out++
      }
    } finally {
      materials.forEach((m, i) => (m.side = sides[i]!))
    }
    return out >= 4
  }

  sample(): CameraFrame {
    const { t } = this
    const camera = this.cameraEntity.getWorldPosition(new Vector3())
    const hero = this.hero.getWorldPosition(new Vector3())
    const physics = t.game.physics
    // Other characters are counted apart: the camera lets them walk through its place (and fades them).
    const inside = physics.overlapPoint(camera, { exclude: this.hero })
    const inSolid = inside.some((e) => !isCharacter(e))
    const inCharacter = inside.some(isCharacter)
    // Only what is drawn: the lens touching an unseen wall (world bounds) shows nothing.
    const clipped = physics.overlapSphere(camera, 0.16, { exclude: this.hero }).find((e) => !isCharacter(e) && (e.mesh || e.model || e.terrain))
    const nearClip = clipped ? clipped.name : null

    const heroRoots = this.heroRoots()
    const skip = new Set<Object3D>()
    for (const r of heroRoots) r.traverse((o) => skip.add(o))
    const all = this.meshes(skip)

    let inDrawn: string | null = null
    for (const mesh of all) {
      if (seeThrough(mesh)) continue
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      this.box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld)
      if (!this.box.containsPoint(camera)) continue
      if (this.inside(mesh, camera)) {
        inDrawn = nameOf(mesh)
        break
      }
    }

    // The character: middle, chest and head height of its drawn bounds.
    this.heroBox.makeEmpty()
    for (const r of heroRoots) this.heroBox.expandByObject(r)
    let hidden: CameraFrame['hidden'] = null
    let blocker: string | null = null
    const faded =
      (this.hero.model ? this.hero.model.opacity < 0.35 : false) ||
      (this.hero.mesh ? !this.hero.mesh.material.visible || (this.hero.mesh.material.transparent && this.hero.mesh.material.opacity < 0.35) : false)
    if (faded) hidden = 'faded'
    else if (!this.heroBox.isEmpty()) {
      const view = this.view
      const lens = this.cameraEntity.camera
      if (lens) {
        lens.updateMatrixWorld(true)
        lens.matrixWorld.decompose(view.position, view.quaternion, new Vector3())
      } else {
        view.position.copy(camera)
        view.quaternion.copy(this.cameraEntity.getWorldQuaternion(new Quaternion()))
      }
      view.updateMatrixWorld(true)
      const points = [0.3, 0.6, 0.9].map((k) => {
        const p = this.heroBox.getCenter(new Vector3())
        p.y = this.heroBox.min.y + (this.heroBox.max.y - this.heroBox.min.y) * k
        return p
      })
      let onScreen = 0
      let seen = 0
      const blockers = all.filter((m) => !seeThrough(m))
      // A part of the character inside a wall (its model sunk into it) can be seen from nowhere: not counted (all of it
      // inside: the frame is not judged).
      const inWall = (q: Vector3) => physics.overlapPoint(q, { exclude: this.hero }).some((e) => !isCharacter(e))
      const open = points.filter((q) => !inWall(q))
      if (!open.length) onScreen = seen = 1
      for (const p of open) {
        const ndc = p.clone().project(view)
        if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1 || ndc.z > 1 || ndc.z < -1) continue
        onScreen++
        const dir = p.clone().sub(camera)
        const length = dir.length()
        this.ray.set(camera, dir.normalize())
        this.ray.near = 0
        this.ray.far = Math.max(0, length - 0.05)
        const hit = this.ray.intersectObjects(blockers, false)[0]
        if (!hit) seen++
        else blocker ??= nameOf(hit.object)
      }
      if (!onScreen) hidden = 'off-screen'
      else if (!seen) hidden = 'blocked'
    }
    const frame: CameraFrame = { t: t.clock.elapsed, camera, hero, distance: camera.distanceTo(hero), inSolid, inCharacter, nearClip, inDrawn, hidden, blocker: hidden === 'blocked' ? blocker : null }
    this.frames.push(frame)
    return frame
  }

  report(): CameraReport {
    const f = this.frames
    const dt = 1 / 60
    let hiddenLong = 0
    let longest = 0
    let run = 0
    const flush = () => {
      if (run * dt > 0.3) hiddenLong += run
      longest = Math.max(longest, run * dt)
      run = 0
    }
    let change = 0
    let reversals = 0
    let trend = 0
    let anchor = f[0]?.distance ?? 0
    const notes: string[] = []
    const noted = new Set<string>()
    const note = (key: string, text: string) => {
      if (noted.has(key) || notes.length >= 12) return
      noted.add(key)
      notes.push(text)
    }
    const at = (x: CameraFrame) => `t=${x.t.toFixed(1)} hero (${x.hero.x.toFixed(1)}, ${x.hero.y.toFixed(1)}, ${x.hero.z.toFixed(1)}) cam (${x.camera.x.toFixed(1)}, ${x.camera.y.toFixed(1)}, ${x.camera.z.toFixed(1)})`
    for (let i = 0; i < f.length; i++) {
      const x = f[i]!
      if (x.hidden) run++
      else flush()
      if (i > 0) change += Math.abs(x.distance - f[i - 1]!.distance)
      const d = x.distance - anchor
      if (Math.abs(d) > 0.05) {
        const dir = Math.sign(d)
        if (trend && dir !== trend) reversals++
        trend = dir
        anchor = x.distance
      }
      if (x.nearClip) note(`near${x.nearClip}${Math.floor(x.t / 10)}`, `lens touching "${x.nearClip}" ${at(x)}`)
      if (x.inSolid) note(`solid${Math.floor(x.t)}`, `inside a collider ${at(x)}`)
      if (x.inDrawn) note(`drawn${x.inDrawn}${Math.floor(x.t / 5)}`, `inside drawn "${x.inDrawn}" ${at(x)}`)
      if (x.hidden && run === 19) note(`hidden${Math.floor(x.t)}`, `hero ${x.hidden}${x.blocker ? ` by "${x.blocker}"` : ''} for 0.3 s ${at(x)}`)
    }
    flush()
    return {
      frames: f.length,
      inSolid: f.filter((x) => x.inSolid).length,
      inCharacter: f.filter((x) => x.inCharacter).length,
      nearClip: f.filter((x) => x.nearClip).length,
      inDrawn: f.filter((x) => x.inDrawn).length,
      hidden: f.filter((x) => x.hidden).length,
      hiddenLong,
      longestHidden: Math.round(longest * 100) / 100,
      meanDistanceChange: f.length > 1 ? Math.round((change / (f.length - 1)) * 10000) / 10000 : 0,
      zoomReversals: reversals,
      notes,
    }
  }
}

/** One step of an input script (the play harness's format: hold keys, tap keys, look). */
export interface ScriptStep {
  label?: string
  wait?: number
  ms?: number
  hold?: string[]
  tap?: string[]
  tapAt?: number[]
  look?: { dx: number; dy: number }
  drag?: { dx: number; dy: number }
}

/** Plays an input script at 60 frames a second, calling `each` after every frame. */
export function playScript(t: TestGame, steps: readonly ScriptStep[], each: () => void): void {
  const codes = (keys: readonly string[]) => keys.map((k) => (k === 'Shift' ? 'ShiftLeft' : k === 'Space' ? 'Space' : k.length === 1 ? `Key${k.toUpperCase()}` : k))
  for (const step of steps) {
    const ms = step.ms ?? step.wait ?? 0
    const frames = Math.max(1, Math.round((ms / 1000) * 60))
    const held = codes(step.hold ?? [])
    t.input.applySynthetic(held.map((code) => ({ kind: 'key', code, down: true })))
    const taps = (step.tapAt ?? [0]).map((m) => Math.round((m / 1000) * 60))
    const tapped = codes(step.tap ?? [])
    const look = step.look ?? step.drag ?? null
    for (let i = 0; i < frames; i++) {
      if (tapped.length && taps.includes(i)) t.input.applySynthetic(tapped.map((code) => ({ kind: 'key', code, down: true })))
      if (tapped.length && taps.includes(i - 6)) t.input.applySynthetic(tapped.filter((c) => !held.includes(c)).map((code) => ({ kind: 'key', code, down: false })))
      if (look) t.input.applySynthetic([{ kind: 'look', dx: look.dx / frames, dy: look.dy / frames }])
      t.step(1)
      each()
    }
    t.input.applySynthetic([{ kind: 'release-all' }])
  }
}
