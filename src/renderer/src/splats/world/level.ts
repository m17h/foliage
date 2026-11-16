/**
 * A dropped capture becomes a place to play in: "Make this a level" cleans
 * it up, finds the floor, stands it level with the floor at the object's
 * feet, sizes it to a believable room when its scale is clearly off,
 * builds its collision, and puts a playable character on the floor with the
 * camera inside (one undo step for the scene and the edits file; the
 * collision files follow the edits by themselves).
 *
 * Also the single steps: Straighten, Set which way is up, Real size from two
 * points, Recentre the pivot on the floor.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { findEntity, updateEntity } from '@shared/scene-ops'
import { normalizeSplat, splatFixLinear, splatFixMatrix, SPLAT_UP_AXES, type SplatComponent, type SplatFix, type SplatUpAxis } from '@shared/splat/component'
import { emptyEdits, parseEdits, serializeEdits, type EditOp, type SplatEdits } from '@shared/splat/edit-ops'
import type { CollisionFile } from '@shared/splat/collision/format'
import { editsPathFor } from '@runtime/render/splats/system'
import type { Entity, SceneDoc, Vec3 } from '@shared/scene'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { commitWithFile } from '@/world/file-undo'
import { addPlayableCharacter } from '@/shell/playable-character'
import { buildSplatCollision, editorSplatWorlds, readCollisionFile } from './actions'
import { splatStandPoint } from './stand'
import { parseSplatCameras, splatCamerasPath } from '@shared/splat/cameras'

const round = (v: number, k = 1000) => Math.round(v * k) / k

function entityOf(id: string): Entity | null {
  const doc = sceneStore.getState().doc
  return (doc && findEntity(doc, id)) || null
}

function splatOf(e: Entity | null): SplatComponent | null {
  return e ? normalizeSplat((e.components as { splat?: unknown }).splat) : null
}

// ------------------------------------------------------------------ edits file

/** The splat's edits as saved (empty when it has none) and the text it was read from. */
export async function readEdits(component: SplatComponent): Promise<{ edits: SplatEdits; text: string | null }> {
  const text = await readProjectText(editsPathFor(component))
  if (text === null) return { edits: emptyEdits(), text: null }
  const parsed = parseEdits(text)
  if ('error' in parsed) throw new Error(parsed.error)
  return { edits: parsed.edits, text }
}

/**
 * Changes a splat's edits as one undo step of the world (with `update` for
 * scene changes made in the same step, e.g. a new object for "split off").
 */
export async function changeEdits(id: string, label: string, mutate: (edits: SplatEdits) => SplatEdits, update: (doc: SceneDoc) => SceneDoc = (d) => d): Promise<SplatEdits | null> {
  const component = splatOf(entityOf(id))
  if (!component) return null
  const { edits, text } = await readEdits(component)
  const next = mutate(structuredClone(edits))
  const after = serializeEdits(next)
  if (after === text) return next
  const path = editsPathFor(component)
  const r = await bridge.invoke('project:writeFile', path, after)
  if (!r.ok) throw new Error(r.error)
  commitWithFile(label, update, { path, before: text, after })
  return next
}

// ------------------------------------------------------------------- frames

/** The splat object's local frame -> world. */
function objectMatrix(e: Entity): Matrix4 {
  const { position, rotation, scale } = e.transform
  const q = new Quaternion().setFromEuler(new Euler(rotation[0] * (Math.PI / 180), rotation[1] * (Math.PI / 180), rotation[2] * (Math.PI / 180), 'XYZ'))
  return new Matrix4().compose(new Vector3(...position), q, new Vector3(...scale))
}

const AXES: Record<SplatUpAxis, [number, number, number]> = { y: [0, 1, 0], '-y': [0, -1, 0], z: [0, 0, 1], '-z': [0, 0, -1], x: [1, 0, 0], '-x': [-1, 0, 0] }

/**
 * What makes the floor (up `upLocal`, height `height` along it, in the
 * object's local frame as the collision was built) level with its floor
 * through the object's origin: a new fix (up axis when it was more than 45°
 * off, offset) and the object's rotation for a residual tilt.
 */
export function levelChange(e: Entity, component: SplatComponent, floor: { up: [number, number, number]; height: number }): { fix: SplatFix; rotation: Vec3; position: Vec3; tilt: number } {
  const fix: SplatFix = { ...component.fix }
  let up = new Vector3(...floor.up).normalize()
  let height = floor.height
  // Far from +Y: the file's up axis is wrong. Choose the file axis that is up.
  if (up.y < Math.cos(Math.PI / 4)) {
    const lin = new Matrix4().fromArray(splatFixLinear(fix))
    const fileUp = up.clone().applyMatrix4(new Matrix4().copy(lin).invert()).normalize()
    let best: SplatUpAxis = fix.up
    let bestDot = -2
    for (const axis of SPLAT_UP_AXES) {
      const d = fileUp.dot(new Vector3(...AXES[axis]))
      if (d > bestDot) {
        bestDot = d
        best = axis
      }
    }
    // The floor point in the old local frame, re-expressed after the new up.
    const oldM = new Matrix4().fromArray(splatFixMatrix({ fix }))
    const point = up.clone().multiplyScalar(height)
    const filePoint = point.clone().applyMatrix4(oldM.clone().invert())
    fix.up = best
    const newM = new Matrix4().fromArray(splatFixMatrix({ fix }))
    up = fileUp.clone().transformDirection(newM)
    height = filePoint.applyMatrix4(newM).dot(up)
  }
  // The floor through the origin: move the offset along up.
  fix.offset = [round(fix.offset[0] - up.x * height), round(fix.offset[1] - up.y * height), round(fix.offset[2] - up.z * height)]
  const tilt = (Math.acos(Math.min(1, Math.max(-1, up.y))) * 180) / Math.PI
  // A residual tilt: turn the object so local up points to world up (keeping its heading).
  const objQ = new Quaternion().setFromEuler(new Euler(...(e.transform.rotation.map((d) => (d * Math.PI) / 180) as [number, number, number]), 'XYZ'))
  const worldUp = up.clone().applyQuaternion(objQ)
  const align = new Quaternion().setFromUnitVectors(worldUp, new Vector3(0, 1, 0))
  const q = tilt > 0.3 ? align.multiply(objQ) : objQ
  const eul = new Euler().setFromQuaternion(q, 'XYZ')
  const rotation: Vec3 = [round((eul.x * 180) / Math.PI, 100), round((eul.y * 180) / Math.PI, 100), round((eul.z * 180) / Math.PI, 100)]
  return { fix, rotation, position: e.transform.position, tilt }
}

/** Splat floor and up of the built collision, or a fresh build when there is none yet. */
async function floorOf(id: string, component: SplatComponent): Promise<CollisionFile['floor']> {
  const saved = await readCollisionFile(component.file).catch(() => null)
  if (saved?.floor) return saved.floor
  const built = await buildSplatCollision(id, { quiet: true })
  return built?.file.floor ?? null
}

/** Straighten: the floor level, at the object's feet. One undo step. */
export async function straightenSplat(id: string): Promise<{ tilt: number } | null> {
  const e = entityOf(id)
  const component = splatOf(e)
  if (!e || !component) return null
  const floor = await floorOf(id, component)
  if (!floor) {
    toast.warning('No floor found', { description: 'Use "Set which way is up" and click the floor.' })
    return null
  }
  const change = levelChange(e, component, floor)
  sceneStore.getState().commit('Straighten splat', (doc) =>
    updateEntity(doc, id, { transform: { rotation: change.rotation }, components: { splat: { ...((findEntity(doc, id)!.components as { splat: object }).splat), fix: change.fix } } }),
  )
  return { tilt: change.tilt }
}

/** "This way is up": the collision is rebuilt with that up, then straightened. `upWorld` from a clicked floor's normal. */
export async function setSplatUp(id: string, upWorld: [number, number, number]): Promise<void> {
  const e = entityOf(id)
  const component = splatOf(e)
  if (!e || !component) return
  // World -> object local -> file frame (settings are in the file's frame).
  const local = new Vector3(...upWorld).transformDirection(objectMatrix(e).invert())
  const file = local.clone().transformDirection(new Matrix4().fromArray(splatFixMatrix(component)).invert())
  const { setCollisionSettings } = await import('./actions')
  await setCollisionSettings(id, { up: [round(file.x, 1e5), round(file.y, 1e5), round(file.z, 1e5)] }, 'Set which way is up')
  await buildSplatCollision(id, { quiet: true })
  await straightenSplat(id)
}

/** Real size: the distance between two world points should be `metres`. Scales the splat about its origin. */
export function setSplatRealSize(id: string, a: Vec3, b: Vec3, metres: number): number | null {
  const e = entityOf(id)
  const component = splatOf(e)
  if (!e || !component || !(metres > 0)) return null
  const now = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  if (now < 1e-4) return null
  const k = metres / now
  const fix: SplatFix = { ...component.fix, scale: round(component.fix.scale * k, 1e5), offset: [round(component.fix.offset[0] * k), round(component.fix.offset[1] * k), round(component.fix.offset[2] * k)] }
  sceneStore.getState().commit('Set real size', (doc) => updateEntity(doc, id, { components: { splat: { ...((findEntity(doc, id)!.components as { splat: object }).splat), fix } } }))
  return k
}

/** Recentre: the object's origin on the floor under the middle of the splat. */
export async function recentreSplatOnFloor(id: string): Promise<void> {
  const e = entityOf(id)
  const component = splatOf(e)
  if (!e || !component) return
  const saved = await readCollisionFile(component.file).catch(() => null)
  const floor = saved?.floor ?? null
  const bounds = saved?.bounds
  if (!floor || !bounds) {
    toast.warning('Make the collision first', { description: 'Recentring on the floor needs the floor found by the collision.' })
    return
  }
  // In the frame the collision was built in (the fix then); move to today's local frame.
  const builtFix = saved.built?.fix ?? splatFixMatrix(component)
  const rel = new Matrix4().fromArray(splatFixMatrix(component)).multiply(new Matrix4().fromArray(builtFix).invert())
  const mid = new Vector3((bounds.min[0] + bounds.max[0]) / 2, 0, (bounds.min[2] + bounds.max[2]) / 2)
  const up = new Vector3(...floor.up)
  mid.addScaledVector(up, floor.height - mid.dot(up))
  mid.applyMatrix4(rel)
  const fix: SplatFix = { ...component.fix, offset: [round(component.fix.offset[0] - mid.x), round(component.fix.offset[1] - mid.y), round(component.fix.offset[2] - mid.z)] }
  // The object moves the other way so the splat stays where it is in the world.
  const shift = mid.clone().applyMatrix4(new Matrix4().extractRotation(objectMatrix(e))).multiply(new Vector3(...e.transform.scale))
  const position: Vec3 = [round(e.transform.position[0] + shift.x), round(e.transform.position[1] + shift.y), round(e.transform.position[2] + shift.z)]
  sceneStore.getState().commit('Recentre on the floor', (doc) => updateEntity(doc, id, { transform: { position }, components: { splat: { ...((findEntity(doc, id)!.components as { splat: object }).splat), fix } } }))
}

// ---------------------------------------------------------------- make a level

export interface LevelReport {
  cleaned: boolean
  tilt: number
  scaled: number | null
  triangles: number
  player: string | null
  ms: number
}

/** A believable size from the room's height: a ceiling far from 2–4 m means the units are off. */
export function sizeFromCeiling(floor: NonNullable<CollisionFile['floor']>): number | null {
  const ceiling = [...floor.levels].filter((l) => l.area >= 0.15 && l.height > 0.8).sort((a, b) => b.height - a.height)[0]
  if (!ceiling) return null
  if (ceiling.height >= 2 && ceiling.height <= 4.2) return null
  return 2.6 / ceiling.height
}

const hasPlayer = (doc: SceneDoc) => doc.entities.some((x) => {
  // A game can have its own player (a hand-written controller, an object simply named Player): never add a second one.
  if (/^player$/i.test(x.id) || /^player$/i.test(x.name.trim())) return true
  const b = x.components.behaviors as Record<string, unknown> | undefined
  return !!b && Object.keys(b).some((name) => name === 'ThirdPersonCharacter' || name === 'FirstPersonCharacter' || /player|charactercontroller/i.test(name))
})

/**
 * Where the photos of a captured splat were taken, in the world, for a splat with this fix and rotation
 * (`<name>.cameras.json`, written by training from photos); null when it has none.
 */
async function photoPositions(e: Entity, component: SplatComponent, fix: SplatFix, rotation: Vec3): Promise<Vector3[] | null> {
  const text = await readProjectText(splatCamerasPath(component.file))
  const poses = text ? parseSplatCameras(text) : null
  if (!poses?.length) return null
  const q = new Quaternion().setFromEuler(new Euler(...rotation.map((d) => (d * Math.PI) / 180) as [number, number, number], 'XYZ'))
  const m = new Matrix4().compose(new Vector3(...e.transform.position), q, new Vector3(...e.transform.scale)).multiply(new Matrix4().fromArray(splatFixMatrix({ ...component, fix })))
  return poses.map((c) => new Vector3(...c.position).applyMatrix4(m))
}

/**
 * A splat trained from photos: real size from how high the photos were taken (people hold a phone at
 * about `PHOTO_EYE_HEIGHT`), and the player on the floor under the photo nearest the middle of the path
 * walked, looking the way it looked. Two undo steps (size, player) after the level change.
 */
async function placeAtPhoto(id: string): Promise<{ player: string | null; scaled: number | null; feet: [number, number, number]; camera: [number, number, number] } | null> {
  const settle = () => new Promise((r) => setTimeout(r, 120))
  await settle()
  const world = () => editorSplatWorlds()?.world(id) ?? null
  const camsNow = async () => {
    const e = entityOf(id), c = e ? splatOf(e) : null
    return e && c ? photoPositions(e, c, c.fix, e.transform.rotation) : null
  }
  let cams = await camsNow()
  const w = world()
  if (!cams?.length || !w) return null
  const centre = cams.reduce((acc, v) => acc.add(v), new Vector3()).divideScalar(cams.length)
  const order = [...cams].sort((u, v) => Math.hypot(u.x - centre.x, u.z - centre.z) - Math.hypot(v.x - centre.x, v.z - centre.z))
  // The floor under the central photos: the median height over many of them (a single ray can stop on a
  // floater or a table), and the player under the photo whose height is nearest that median.
  const hits: { cam: Vector3; feet: Vector3; height: number }[] = []
  for (const cam of order.slice(0, 32)) {
    const h = w.raycast(cam.clone(), new Vector3(0, -1, 0), 1e4)
    if (h && h.normal.y > 0.7) hits.push({ cam, feet: h.point.clone(), height: cam.y - h.point.y })
  }
  if (!hits.length) return null
  const median = [...hits].sort((a, b) => a.height - b.height)[Math.floor(hits.length / 2)]!.height
  const hit = hits.reduce((best, h) => (Math.abs(h.height - median) < Math.abs(best.height - median) ? h : best))
  const e0 = entityOf(id)!
  const P = new Vector3(...e0.transform.position)
  // Real size: the photo's height above that floor is about a person's eye height.
  const height = median
  let scaled: number | null = null
  if (height > 1e-4) {
    const k = PHOTO_EYE_HEIGHT / height
    if (Math.abs(k - 1) > 0.1 && k > 1e-3 && k < 1e3) {
      const c0 = splatOf(e0)!
      const fix = { ...c0.fix, scale: round(c0.fix.scale * k, 1e6), offset: [round(c0.fix.offset[0] * k), round(c0.fix.offset[1] * k), round(c0.fix.offset[2] * k)] as Vec3 }
      sceneStore.getState().commit('Real size from the photos', (doc) => updateEntity(doc, id, { components: { splat: { ...((entityOf(id)!.components as { splat: object }).splat), fix } } }))
      world()?.setComponent(normalizeSplat({ ...c0, fix })!)
      // Everything scales about the object's position.
      hit.feet.sub(P).multiplyScalar(k).add(P)
      hit.cam.sub(P).multiplyScalar(k).add(P)
      scaled = round(k, 1000)
      // Built again at the new size: the collision's voxels and thickness are in metres, and one built
      // at the capture's arbitrary scale and then shrunk is too thin to hold a character.
      await buildSplatCollision(id, { quiet: true })
      await settle()
      cams = await camsNow()
      const again = world()?.raycast(hit.cam.clone(), new Vector3(0, -1, 0), 1e4)
      if (again && again.normal.y > 0.7) hit.feet.copy(again.point)
    }
  }
  // The following camera behind the player, toward the middle of the place.
  const toMiddle = new Vector3(centre.x - hit.cam.x, 0, centre.z - hit.cam.z)
  if (toMiddle.lengthSq() < 1e-6) toMiddle.set(0, 0, -1)
  toMiddle.normalize()
  const feet: [number, number, number] = [round(hit.feet.x), round(hit.feet.y + 0.02), round(hit.feet.z)]
  const camera: [number, number, number] = [round(hit.feet.x - toMiddle.x * 3), round(hit.feet.y + 1.8), round(hit.feet.z - toMiddle.z * 3)]
  let player: string | null = null
  sceneStore.getState().commit('Add a player where a photo was taken', (doc) => {
    const r = addPlayableCharacter(doc, { standAt: feet, cameraAt: camera })
    player = r.player
    return r.doc
  })
  return { player, scaled, feet, camera }
}

/**
 * A captured place is straightened from its photos, not from a floor guess: people hold the phone
 * upright, so the photos' average "up" is the world's up (a floor found in a noisy capture can be a
 * layer of floaters, and straightening to it can turn the place upside down). Null when the photos
 * disagree too much to say (their average up is short).
 */
async function photoUpChange(e: Entity, component: SplatComponent): Promise<{ rotation: Vec3; tilt: number } | null> {
  const text = await readProjectText(splatCamerasPath(component.file)).catch(() => null)
  const poses = text ? parseSplatCameras(text) : null
  if (!poses?.length) return null
  const fileUp = poses.reduce((acc, c) => acc.add(new Vector3(...c.up)), new Vector3())
  if (fileUp.length() < poses.length * 0.5) return null
  const objQ = new Quaternion().setFromEuler(new Euler(...(e.transform.rotation.map((d) => (d * Math.PI) / 180) as [number, number, number]), 'XYZ'))
  const worldUp = fileUp.normalize().transformDirection(new Matrix4().fromArray(splatFixLinear(component.fix))).applyQuaternion(objQ).normalize()
  const tilt = (Math.acos(Math.min(1, Math.max(-1, worldUp.y))) * 180) / Math.PI
  const q = tilt > 0.3 ? new Quaternion().setFromUnitVectors(worldUp, new Vector3(0, 1, 0)).multiply(objQ) : objQ
  const eul = new Euler().setFromQuaternion(q, 'XYZ')
  return { rotation: [round((eul.x * 180) / Math.PI, 100), round((eul.y * 180) / Math.PI, 100), round((eul.z * 180) / Math.PI, 100)], tilt }
}

/** People hold a phone at about this height when they film a place. */
const PHOTO_EYE_HEIGHT = 1.5

/** Make this a level: clean up, straighten, real size, collision, a player on the floor, light for meshes. */
export async function makeSplatLevel(id: string, options: { clean?: number; player?: boolean } = {}): Promise<LevelReport | null> {
  const started = performance.now()
  const e0 = entityOf(id)
  const c0 = splatOf(e0)
  if (!e0 || !c0) return null
  // 1. Clean up (written now so the collision is built from the cleaned splat; committed with the rest).
  const { edits, text: editsBefore } = await readEdits(c0)
  let cleaned = false
  // A place trained from photos was already cleaned against its cameras when it was made; the general
  // clean-up would take its many faint splats (a captured floor is mostly faint) and leave dark needles.
  const captured = !!(await readProjectText(splatCamerasPath(c0.file)).catch(() => null))
  const strength = options.clean ?? (captured ? 0 : 0.5)
  if (strength > 0 && !edits.ops.some((o) => o.op === 'clean' && o.enabled !== false)) {
    edits.ops.unshift({ op: 'clean', strength, label: 'Clean up' } satisfies EditOp)
    cleaned = true
  }
  const editsPath = editsPathFor(c0)
  const editsAfter = serializeEdits(edits)
  if (cleaned) {
    const r = await bridge.invoke('project:writeFile', editsPath, editsAfter)
    if (!r.ok) throw new Error(r.error)
  }
  // 2. Collision (finds the floor).
  const built = await buildSplatCollision(id, { quiet: true })
  if (!built) return null
  const floor = built.file.floor
  // 3. Level, pivot, size.
  const e = entityOf(id)!
  const component = splatOf(e)!
  let fix = component.fix
  let rotation = e.transform.rotation
  let tilt = 0
  let scaled: number | null = null
  // A captured place (trained from photos) is straightened from its photos and sized from their height
  // (placeAtPhoto, below), done after the level change is in the scene so the collision answers in its final place.
  const fromPhotos = captured ? await photoUpChange(e, component) : null
  if (fromPhotos) {
    rotation = fromPhotos.rotation
    tilt = fromPhotos.tilt
  } else if (floor) {
    const change = levelChange(e, component, floor)
    fix = change.fix
    rotation = change.rotation
    tilt = change.tilt
    const k = sizeFromCeiling(floor)
    if (k && Math.abs(k - 1) > 0.15) {
      scaled = k
      fix = { ...fix, scale: round(fix.scale * k, 1e5), offset: [round(fix.offset[0] * k), round(fix.offset[1] * k), round(fix.offset[2] * k)] }
    }
  }
  const nextSplat = { ...((e.components as { splat: object }).splat), fix, lightObjects: component.lightObjects ?? true }
  const update = (doc: SceneDoc) => updateEntity(doc, id, { transform: { rotation }, components: { splat: nextSplat } })
  // The collision moves with the new fix at once (it records the fix it was built with).
  editorSplatWorlds()?.world(id)?.setComponent(normalizeSplat(nextSplat)!)
  // 4. A player on the floor, the camera inside.
  let player: string | null = null
  const wantPlayer = options.player !== false && !hasPlayer(sceneStore.getState().doc!) && !captured
  const stand = wantPlayer ? splatStandPoint(editorSplatWorlds(), id) : null
  const full = (doc: SceneDoc): SceneDoc => {
    let next = update(doc)
    if (wantPlayer) {
      const r = addPlayableCharacter(next, { standAt: stand?.feet ?? [e.transform.position[0], e.transform.position[1], e.transform.position[2]], cameraAt: stand?.camera })
      player = r.player
      next = r.doc
    }
    return next
  }
  if (cleaned) commitWithFile('Make this a level', full, { path: editsPath, before: editsBefore, after: editsAfter })
  else sceneStore.getState().commit('Make this a level', full)
  if (captured && options.player !== false && !hasPlayer(sceneStore.getState().doc!)) {
    const placed = await placeAtPhoto(id)
    if (placed) {
      player = placed.player
      if (placed.scaled) scaled = placed.scaled
      // The editor looks at the place from just behind the player, where the photos were taken.
      const h = getViewportHandle()
      const at: [number, number, number] = [placed.feet[0], placed.feet[1] + 1.2, placed.feet[2]]
      if (h?.viewFrom) h.viewFrom(at, placed.camera)
      else h?.frameAround(at, 4)
    }
  }
  if (player) {
    sceneStore.getState().select(player)
    if (stand) getViewportHandle()?.frameAround([stand.feet[0], stand.feet[1] + 1, stand.feet[2]], 5)
  }
  return { cleaned, tilt: round(tilt, 10), scaled: scaled ? round(scaled, 1000) : null, triangles: Number(built.stats.triangles ?? 0), player, ms: Math.round(performance.now() - started) }
}

/** By hand: runs it and says what happened. */
export async function makeSplatLevelByHand(id: string): Promise<void> {
  try {
    const r = await makeSplatLevel(id)
    if (!r) return
    const parts = [r.cleaned ? 'cleaned up' : null, r.tilt > 0.3 ? `straightened by ${r.tilt.toFixed(1)}°` : 'level', r.scaled ? `scaled ×${r.scaled.toFixed(2)} to real size` : null, `${r.triangles.toLocaleString()} triangles of collision`, r.player ? 'a player on the floor' : null].filter(Boolean)
    toast.success('Ready to play', { description: `${parts.join(', ')}. Press Play to walk around.` })
  } catch (e) {
    toast.error('Could not make a level', { description: (e as Error).message })
  }
}

/** Development checks: what the photo placement sees (cameras, rays down from them). */
export async function photoPlacementDebug(id: string): Promise<unknown> {
  const e = entityOf(id), c = e ? splatOf(e) : null
  const cams = e && c ? await photoPositions(e, c, c.fix, e.transform.rotation) : null
  const w = editorSplatWorlds()?.world(id) ?? null
  const rays = (cams ?? []).slice(0, 6).map((cam) => {
    const h = w?.raycast(cam.clone(), new Vector3(0, -1, 0), 1e4)
    return { cam: cam.toArray().map((v) => Math.round(v * 100) / 100), hit: h ? { y: Math.round(h.point.y * 100) / 100, ny: Math.round(h.normal.y * 100) / 100, d: Math.round(h.distance * 100) / 100 } : null }
  })
  // Walls around the player: the distance to the nearest surface in eight directions at waist height.
  const doc = sceneStore.getState().doc
  const pl = doc?.entities.find((x) => x.name === 'Player')
  const walls = pl && w ? Array.from({ length: 8 }, (_, k) => {
    const a = (k / 8) * Math.PI * 2
    const h = w.raycast(new Vector3(pl.transform.position[0], pl.transform.position[1] + 1, pl.transform.position[2]), new Vector3(Math.cos(a), 0, Math.sin(a)), 200)
    return h ? Math.round(h.distance * 100) / 100 : null
  }) : null
  return { cams: cams?.length ?? 0, world: !!w, solid: w?.solid, floor: w?.floor()?.point.toArray(), rays, walls }
}
