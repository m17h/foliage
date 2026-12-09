/**
 * What the editor shows while a sequence is previewed, worked out from the
 * scene document without changing it: a copy of the scene with each track's
 * value at the playhead (renderer's viewport draws that copy; stopping the
 * preview draws the document again, so nothing can be left changed), the
 * screen fade, mesh and model opacity (no scene field holds it, so it is set
 * on the drawn object), and where the sequence's camera looks.
 *
 * `bases` are the objects as they were when the preview began: a track's
 * start value comes from there (the implicit key at 0, as in the game). An
 * object the user moved by hand since then (its document value differs from
 * its base) is a "pending" change: it shows where the user put it, and Key
 * turns it into a key.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Entity, SceneDoc } from '@shared/scene'
import { isValueProperty, PROPERTY_INFO, sequenceLength, sequenceOf, type SequenceComponent, type SequenceProperty } from '@shared/sequence/format'
import { clipAt, shotAt, valueAt, type FullValue, type Vec3 } from '@shared/sequence/evaluate'
import { entityValue, keyableProperties, needsDirect, sameValue, withValue } from '@shared/sequence/scene-values'
import { pathOf } from '@shared/path/format'
import { PathCurve } from '@shared/path/geometry'

export type Bases = ReadonlyMap<string, Entity>

/** An object changed by hand since the preview began: Key keeps it as a key, or it stays the object's own place. */
export interface Pending {
  id: string
  name: string
  property: SequenceProperty
  value: FullValue
  base: FullValue
}

export interface CameraView {
  from: Vec3
  at: Vec3
  flat: boolean
  /** 2D: half the height shown. */
  half?: number
}

export interface SequenceFrame {
  /** The scene as shown (the document itself when nothing changes). */
  doc: SceneDoc
  pending: Pending[]
  /** Mesh and model opacity, set on the drawn objects. */
  direct: { id: string; opacity: number }[]
  fade: { amount: number; color: string; style?: string } | null
  camera: CameraView | null
}

/** The track's object id ("self" is the Sequence object). */
export function trackTarget(target: string | undefined, sequenceId: string): string | undefined {
  return target === 'self' ? sequenceId : target
}

const VALUE_KEYS: readonly SequenceProperty[] = ['position', 'rotation', 'scale', 'visible', 'color', 'opacity', 'dissolve', 'light.intensity', 'light.color']

/**
 * Objects changed by hand since the preview began, for the tracks the
 * sequence has and for the selected objects (keying a new track).
 */
export function pendingChanges(doc: SceneDoc, sequenceId: string, seq: SequenceComponent, bases: Bases, selection: readonly string[]): Pending[] {
  const wanted = new Map<string, Set<SequenceProperty>>()
  const want = (id: string, p: SequenceProperty) => {
    if (!wanted.has(id)) wanted.set(id, new Set())
    wanted.get(id)!.add(p)
  }
  for (const track of seq.tracks) {
    const id = trackTarget(track.target, sequenceId)
    if (id && isValueProperty(track.property) && track.property !== 'fade') want(id, track.property)
  }
  const mode = doc.mode === '2d' ? '2d' : '3d'
  for (const id of selection) {
    // The Sequence object itself is where the timeline lives, not something it moves.
    if (id === sequenceId) continue
    const e = doc.entities.find((x) => x.id === id)
    if (!e) continue
    for (const p of keyableProperties(e, mode)) if (VALUE_KEYS.includes(p)) want(id, p)
  }
  const out: Pending[] = []
  for (const [id, props] of wanted) {
    const e = doc.entities.find((x) => x.id === id)
    const b = bases.get(id)
    if (!e || !b) continue
    for (const p of props) {
      const value = entityValue(e, p)
      const base = entityValue(b, p)
      if (value === undefined || base === undefined || sameValue(value, base)) continue
      out.push({ id, name: e.name, property: p, value, base })
    }
  }
  return out
}

/** The scene at `time` of the sequence on `sequenceId`, as the editor shows it. */
export function showSequence(doc: SceneDoc, sequenceId: string, time: number, bases: Bases, selection: readonly string[] = []): SequenceFrame {
  const holder = doc.entities.find((e) => e.id === sequenceId)
  const seq = holder ? sequenceOf(holder.components as Record<string, unknown>) : null
  if (!seq) return { doc, pending: [], direct: [], fade: null, camera: null }
  const pending = pendingChanges(doc, sequenceId, seq, bases, selection)
  const skip = new Set(pending.map((p) => `${p.id}|${p.property}`))
  const changed = new Map<string, Entity>()
  const current = (id: string) => changed.get(id) ?? doc.entities.find((e) => e.id === id)
  const direct: SequenceFrame['direct'] = []
  let fade: SequenceFrame['fade'] = null
  for (const track of seq.tracks) {
    if (track.property === 'fade') {
      const v = valueAt(track, time, 0)
      if (typeof v === 'number' && v > 0) fade = { amount: v, color: track.color ?? '#000000', ...(track.style ? { style: track.style } : {}) }
      continue
    }
    const id = trackTarget(track.target, sequenceId)
    if (!id) continue
    const e = current(id)
    if (!e) continue
    if (track.property === 'animation') {
      const at = clipAt(track, time)
      const c = e.components as Record<string, unknown>
      if (!at) continue
      if (c.model && typeof c.model === 'object') changed.set(id, { ...e, components: { ...e.components, model: { ...(c.model as object), animation: at.clip } } as Entity['components'] })
      else if (c.sprite && typeof c.sprite === 'object') changed.set(id, { ...e, components: { ...e.components, sprite: { ...(c.sprite as object), animation: at.clip } } as Entity['components'] })
      continue
    }
    if (!isValueProperty(track.property) || skip.has(`${id}|${track.property}`)) continue
    const base = entityValue(bases.get(id) ?? e, track.property)
    if (base === undefined) continue
    const v = valueAt(track, time, base)
    if (v === null) continue
    if (needsDirect(e, track.property)) direct.push({ id, opacity: v as number })
    else {
      const next = withValue(e, track.property, v)
      if (next !== e) changed.set(id, next)
    }
  }
  const shown = changed.size ? { ...doc, entities: doc.entities.map((e) => changed.get(e.id) ?? e) } : doc
  return { doc: shown, pending, direct, fade, camera: cameraView(shown, seq, time) }
}

// --- the camera -------------------------------------------------------------------------------

const _m = new Matrix4()
const _local = new Matrix4()
const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _e = new Euler()
const DEG = Math.PI / 180

/** An object's world matrix from the document (its parents' transforms included). */
export function worldMatrix(doc: SceneDoc, id: string, out = new Matrix4()): Matrix4 | null {
  const chain: Entity[] = []
  let at = doc.entities.find((e) => e.id === id)
  if (!at) return null
  for (let guard = 0; at && guard < 256; guard++) {
    chain.unshift(at)
    const parent: string | null = at.parent
    at = parent ? doc.entities.find((e) => e.id === parent) : undefined
  }
  out.identity()
  for (const e of chain) {
    const { position, rotation, scale } = e.transform
    _local.compose(_p.set(position[0], position[1], position[2]), _q.setFromEuler(_e.set(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG, 'XYZ')), _s.set(scale[0], scale[1], scale[2]))
    out.multiply(_local)
  }
  return out
}

const worldPosition = (doc: SceneDoc, id: string): Vector3 | null => {
  const m = worldMatrix(doc, id, _m)
  return m ? new Vector3().setFromMatrixPosition(m) : null
}

/** The camera the game starts with: the first camera object that is on. */
export function gameCameraOf(doc: SceneDoc): Entity | null {
  return doc.entities.find((e) => e.enabled && !!(e.components as Record<string, unknown>).camera) ?? null
}

/** Where the sequence's camera is and looks at `time` (null: it has no camera track, or there is no camera). */
export function cameraView(doc: SceneDoc, seq: SequenceComponent, time: number): CameraView | null {
  const track = seq.tracks.find((t) => t.property === 'camera')
  if (!track) return null
  const shot = shotAt(track, time, sequenceLength(seq))
  const flat = doc.mode === '2d'
  const named = shot.mode === 'object' && shot.camera ? doc.entities.find((e) => e.id === shot.camera && (e.components as Record<string, unknown>).camera) : null
  const cam = named ?? gameCameraOf(doc)
  if (!cam) return null
  const m = worldMatrix(doc, cam.id)!
  const from = new Vector3()
  const q = new Quaternion()
  m.decompose(from, q, new Vector3())
  if (shot.follow) {
    const route = doc.entities.find((e) => e.id === shot.follow)
    const path = route ? pathOf(route.components as Record<string, unknown>) : null
    if (route && path) {
      const rm = worldMatrix(doc, route.id)!
      const curve = new PathCurve(path, (p) => {
        const v = new Vector3(p[0], p[1], p[2]).applyMatrix4(rm)
        return [v.x, v.y, v.z]
      })
      const p = curve.pointAtFraction(shot.along ?? 0)
      from.set(p[0], p[1], flat ? from.z : p[2])
    }
  }
  let at: Vector3
  const look = shot.lookAt ? worldPosition(doc, shot.lookAt) : null
  if (look && !flat) at = look
  else if (look && flat && !shot.follow) {
    from.set(look.x, look.y, from.z)
    at = from.clone()
  } else at = flat ? from.clone() : from.clone().add(new Vector3(0, 0, -10).applyQuaternion(q))
  const component = (cam.components as Record<string, unknown>).camera as { orthoSize?: number } | undefined
  return { from: [from.x, from.y, from.z], at: [at.x, at.y, at.z], flat, ...(flat ? { half: component?.orthoSize ?? 5 } : {}) }
}

/** Plain words for a pending change: "Door moved". */
export function pendingWords(p: Pending): string {
  const verb: Partial<Record<SequenceProperty, string>> = { position: 'moved', rotation: 'turned', scale: 'resized', visible: p.value ? 'shown' : 'hidden', color: 'recolored', opacity: 'made see-through' }
  return `${p.name} ${verb[p.property] ?? `${PROPERTY_INFO[p.property].label.toLowerCase()} changed`}`
}
