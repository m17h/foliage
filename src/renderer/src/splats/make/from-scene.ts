/**
 * "Turn into a splat": objects of the open scene (or all of it) become one
 * splat file in `assets/splats/`, with a collider of their solid parts next
 * to it, placed where they stand (the originals are turned off, not deleted,
 * in the same undo step). Used by the object menu, Find, the Make screen and
 * the AI's `make_splat` (engine RPC `splat.make`).
 *
 * Steps: plan cameras around the content (and at eye height inside wide
 * content), capture colour and depth with the viewport's own drawing
 * (capture.ts), fuse into Gaussians in a worker (fuse.worker.ts), write the
 * file, build the collider, place.
 */
import { Matrix4, Vector3, type Mesh, type InstancedMesh, type BufferGeometry } from 'three'
import { insideViews, isWideContent, planCaptureViews } from '@shared/splat/capture-plan'
import { maskedColor } from '@shared/splat/dataset'
import type { CameraSpec } from '@shared/splat/capture-plan'
import { readSplat, writeSplat } from '@shared/splat/io'
import { imageDifference, renderCloudCpu } from '@shared/splat/render-cpu'
import { SPLAT_QUALITY, type CaptureView, type SplatQuality } from '@shared/splat/from-mesh'
import { encodeColliderGlb, mergeSoups, simplifyMesh, type TriangleSoup } from '@shared/splat/collider-mesh'
import { slugify } from '@shared/objects/format'
import { createEntity, findEntity, updateEntity, addEntity } from '@shared/scene-ops'
import type { Entity, SceneDoc } from '@shared/scene'
import { bridge } from '@/lib/bridge'
import { bytesToBase64 } from '@shared/pixel/base64'
import { sceneStore } from '@/store/scene'
import { projectStore } from '@/store/project'
import { getViewportHandle } from '@/viewport/handle'
import { groundFromViews } from './capture'
import type { FuseJob, FuseReply } from './fuse.worker'
import { madeSplatComponent, SPLAT_DIR } from './place'

export interface MakeFromSceneOptions {
  /** Objects to turn into a splat (with their children); null or empty = the whole scene. */
  ids?: string[] | null
  quality?: SplatQuality
  /** File and object name; default from the objects or the scene. */
  name?: string
  /** Turn the originals off once the splat is placed (default true; whole scenes keep cameras, lights and characters on). */
  replace?: boolean
  /** Also make `<name>.collider.glb` from the solid parts (default true). */
  collider?: boolean
  /** Good / Best: train with Brush from the direct result when Brush is there (default true). */
  train?: boolean
  /** Verification: compare with the source from 8 new viewpoints (image difference and a contact sheet). */
  measure?: boolean
  /** Cameras to use instead of the planned ones (e.g. a person filming from inside a room). */
  cameras?: CameraSpec[]
  /** When trained, also save the direct result as `<name>.direct.spz`. */
  keepDirect?: boolean
  onProgress?: (step: string, fraction: number) => void
  signal?: AbortSignal
}

export interface MadeSplat {
  file: string
  collider: string | null
  entity: string | null
  count: number
  /** Brush trained it from the direct result. */
  trained: boolean
  trainSeconds: number | null
  check?: SplatCheck
  spacing: number
  views: number
  bytes: number
  seconds: number
  size: [number, number, number]
  turnedOff: string[]
}

let worker: Worker | null = null
let nextJob = 1

function fuseInWorker(job: Omit<FuseJob, 'id'>, onProgress: (f: number) => void, signal?: AbortSignal): Promise<NonNullable<FuseReply['done']>> {
  worker ??= new Worker(new URL('./fuse.worker.ts', import.meta.url), { type: 'module', name: 'splat-fuse' })
  const w = worker
  const id = nextJob++
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<FuseReply>) => {
      if (event.data.id !== id) return
      if (event.data.progress !== undefined) return onProgress(event.data.progress)
      w.removeEventListener('message', onMessage)
      signal?.removeEventListener('abort', onAbort)
      if (event.data.done) resolve(event.data.done)
      else reject(new Error(event.data.error ?? 'The splat could not be made.'))
    }
    const onAbort = () => {
      w.removeEventListener('message', onMessage)
      w.terminate()
      worker = null
      reject(new Error('Stopped.'))
    }
    w.addEventListener('message', onMessage)
    signal?.addEventListener('abort', onAbort, { once: true })
    // Handed over, not copied (a big scene's pictures are gigabytes): training's PNGs are made before this.
    const buffers = job.views.flatMap((v) => [(v.color as Uint8Array).buffer, (v.depth as Float32Array).buffer]) as ArrayBuffer[]
    w.postMessage({ ...job, id } satisfies FuseJob, [...new Set(buffers)])
  })
}

function existingFiles(): Set<string> {
  const out = new Set<string>()
  const walk = (nodes: { path: string; children?: unknown }[]) => {
    for (const n of nodes) {
      out.add(n.path.toLowerCase())
      if (Array.isArray(n.children)) walk(n.children as { path: string }[])
    }
  }
  walk(projectStore.getState().files as { path: string }[])
  return out
}

/** A free `assets/splats/<slug>.spz`. */
export function freeSplatPath(name: string, ext = 'spz'): string {
  const taken = existingFiles()
  const slug = slugify(name, 'splat')
  for (let n = 1; ; n++) {
    const path = `${SPLAT_DIR}/${n === 1 ? slug : `${slug}-${n}`}.${ext}`
    if (!taken.has(path.toLowerCase())) return path
  }
}

/**
 * Objects that play, move or light rather than stand still: cameras, lights,
 * splats, effects, sounds, anything with behaviors (the player, pickups, the
 * game's own logic) and bodies that move. They stay objects: never baked into
 * a splat of the whole scene, never turned off.
 */
export function keepsRunning(e: Entity): boolean {
  const c = e.components as Record<string, unknown>
  const body = c.body as { kind?: string } | undefined
  const behaviors = c.behaviors as unknown[] | Record<string, unknown> | undefined
  const hasBehaviors = Array.isArray(behaviors) ? behaviors.length > 0 : !!behaviors && Object.keys(behaviors).length > 0
  return !!(c.camera || c.light || c.splat || c.effect || c.sound || hasBehaviors || (body && body.kind !== 'static'))
}

/**
 * The objects to capture and what to turn off afterwards. Given ids are taken
 * as they are; the whole scene means every largest still part: an object
 * whose own subtree has nothing that keeps running.
 */
export function selectionFor(doc: SceneDoc, ids: string[] | null | undefined): { capture: string[] | null; turnOff: string[] } {
  if (ids && ids.length) return { capture: ids, turnOff: ids }
  const children = new Map<string | null, Entity[]>()
  for (const e of doc.entities) {
    const list = children.get(e.parent) ?? []
    list.push(e)
    children.set(e.parent, list)
  }
  const still = new Map<string, boolean>()
  const isStill = (e: Entity): boolean => {
    const known = still.get(e.id)
    if (known !== undefined) return known
    const ok = !keepsRunning(e) && (children.get(e.id) ?? []).every(isStill)
    still.set(e.id, ok)
    return ok
  }
  const out: string[] = []
  const walk = (parent: string | null) => {
    for (const e of children.get(parent) ?? []) {
      if (!e.enabled) continue
      if (isStill(e)) out.push(e.id)
      // A running object takes its children with it (a player's visor); a still group with running parts is looked into.
      // A copy of a reusable object stays whole: a torch with its flame and light stays an object.
      else if (!keepsRunning(e) && !(e as { copyOf?: unknown }).copyOf && !e.id.includes('/') && !(children.get(e.id) ?? []).some((c) => c.id.startsWith(`${e.id}/`))) walk(e.id)
    }
  }
  walk(null)
  return { capture: out, turnOff: out }
}

/** Triangles of the solid parts (objects with Collision, terrains) in the world, for the collider. */
function solidTriangles(doc: SceneDoc, capture: string[] | null): TriangleSoup[] {
  const handle = getViewportHandle()
  const soups: TriangleSoup[] = []
  const inScope = (id: string): boolean => {
    if (!capture) return true
    let e = findEntity(doc, id)
    while (e) {
      if (capture.includes(e.id)) return true
      e = e.parent ? findEntity(doc, e.parent) : undefined
    }
    return false
  }
  for (const e of doc.entities) {
    if (!e.enabled || !inScope(e.id)) continue
    const c = e.components as Record<string, unknown>
    if (c.terrain) {
      const t = handle?.terrainHeights?.(e.id)
      if (t) soups.push(t)
      continue
    }
    if (!c.collider) continue
    for (const mesh of handle?.meshesOf?.(e.id) ?? []) soups.push(meshSoup(mesh))
  }
  return soups
}

const _m = new Matrix4(), _v = new Vector3()
function meshSoup(mesh: Mesh): TriangleSoup {
  const geometry = mesh.geometry as BufferGeometry
  const pos = geometry.getAttribute('position')
  const index = geometry.getIndex()
  const instanced = (mesh as InstancedMesh).isInstancedMesh ? (mesh as InstancedMesh) : null
  const copies = instanced ? instanced.count : 1
  const positions = new Float32Array(pos.count * 3 * copies)
  const indices: number[] = []
  for (let k = 0; k < copies; k++) {
    if (instanced) instanced.getMatrixAt(k, _m).premultiply(mesh.matrixWorld)
    else _m.copy(mesh.matrixWorld)
    for (let v = 0; v < pos.count; v++) {
      _v.fromBufferAttribute(pos, v).applyMatrix4(_m)
      positions.set([_v.x, _v.y, _v.z], (k * pos.count + v) * 3)
    }
    if (index) for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + k * pos.count)
    else for (let i = 0; i < pos.count; i++) indices.push(i + k * pos.count)
  }
  return { positions, indices }
}

export interface SplatCheck {
  /** Mean absolute difference per channel (0..1) and PSNR (dB) over the 8 views, where either shows something. */
  mae: number
  psnr: number
  perView: { mae: number; psnr: number }[]
  /** Source (top row) and splat (bottom row) side by side, PNG base64. */
  sheet: string
}

/** A view shrunk to 256 px (box filter) for judging. */
function small(v: CaptureView): CaptureView {
  if (v.width <= 256) return v
  const f = Math.floor(v.width / 256), W = Math.floor(v.width / f), H = Math.floor(v.height / f)
  const color = new Uint8Array(W * H * 4), depth = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0, d = 0, n = 0
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
      const k = (y * f + j) * v.width + x * f + i
      r += v.color[k * 4]!; g += v.color[k * 4 + 1]!; b += v.color[k * 4 + 2]!
      d = Math.max(d, v.depth[k]!); n++
    }
    color.set([r / n, g / n, b / n, 255], (y * W + x) * 4)
    depth[y * W + x] = d
  }
  return { ...v, width: W, height: H, color, depth }
}

/** Eight viewpoints between the capture cameras, a little lower and nearer. */
function checkCameras(bounds: { min: [number, number, number]; max: [number, number, number] }): CameraSpec[] {
  const c: [number, number, number] = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2]
  const r = Math.max(0.05, Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2)
  const d = (r / Math.sin((20 * Math.PI) / 180)) * 0.95
  return Array.from({ length: 8 }, (_, k) => {
    const az = ((k + 0.5) / 8) * Math.PI * 2, el = (25 * Math.PI) / 180
    return { position: [c[0] + Math.sin(az) * Math.cos(el) * d, c[1] + Math.sin(el) * d, c[2] + Math.cos(az) * Math.cos(el) * d], target: c, fov: 40, near: Math.max(0.02, d - r * 1.3), far: d + r * 1.3, kind: 'around' as const }
  })
}

/** Renders the made splat (software) from the check cameras and compares with the source pictures. */
function measure(bytes: Uint8Array, file: string, cams: CameraSpec[], views: CaptureView[], origin: [number, number, number]): SplatCheck {
  const cloud = readSplat(bytes, file)
  const W = views[0]!.width
  const perView: { mae: number; psnr: number }[] = []
  const canvas = new OffscreenCanvas(W * cams.length, W * 2)
  const ctx = canvas.getContext('2d')!
  cams.forEach((cam, i) => {
    const rel = (v: number[]): [number, number, number] => [v[0]! - origin[0], v[1]! - origin[1], v[2]! - origin[2]]
    const img = renderCloudCpu(cloud, { position: rel(cam.position), target: rel(cam.target), fov: cam.fov, width: W, height: W }, [0, 0, 0])
    const src = views[i]!
    // The splat over the source's own background (its sky), as it is seen in the scene; compared where either shows something.
    for (let k = 0; k < W * W; k++) {
      const t = 1 - img.alpha[k]!
      for (let c = 0; c < 3; c++) img.rgba[k * 4 + c] = img.rgba[k * 4 + c]! + t * src.color[k * 4 + c]!
    }
    const d = imageDifference(src.color, img.rgba, W * W, (k) => src.depth[k]! > 0 || img.alpha[k]! > 0.1)
    perView.push({ mae: Math.round(d.mae * 1000) / 1000, psnr: Math.round(d.psnr * 10) / 10 })
    ctx.putImageData(new ImageData(new Uint8ClampedArray(src.color as Uint8Array), W, W), i * W, 0)
    ctx.putImageData(new ImageData(img.rgba as Uint8ClampedArray<ArrayBuffer>, W, W), i * W, W)
  })
  const mean = (k: 'mae' | 'psnr') => Math.round((perView.reduce((a, b) => a + b[k], 0) / perView.length) * 1000) / 1000
  const png = canvas.transferToImageBitmap()
  const out = document.createElement('canvas')
  out.width = png.width
  out.height = png.height
  out.getContext('bitmaprenderer')!.transferFromImageBitmap(png)
  const url = out.toDataURL('image/png')
  return { mae: mean('mae'), psnr: mean('psnr'), perView, sheet: url.slice(url.indexOf(',') + 1) }
}

/** Brush is there (Foliage's own copy, or one the user installed). */
async function brushReady(): Promise<boolean> {
  const tools = await bridge.invoke('splat:tools').catch(() => [])
  const brush = tools.find((t) => t.id === 'brush')
  return !!brush?.ready
}

/** The view as a PNG, transparent where nothing was drawn (the trainer then learns no background). */
async function pngOf(v: CaptureView): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(v.width, v.height)
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(maskedColor(v.color, v.depth, v.width * v.height) as Uint8ClampedArray<ArrayBuffer>, v.width, v.height), 0, 0)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

/** Vertical field of view of a captured view, degrees (from its inverse projection). */
function fovOf(v: CaptureView): number {
  const top = v.projectionInverse[5]! // tan(fov/2) for a perspective inverse projection
  return (2 * Math.atan(top) * 180) / Math.PI
}

/** A camera matrix in the splat's own frame (its origin at `origin`). */
function shifted(m: ArrayLike<number>, origin: [number, number, number]): number[] {
  const out = Array.from(m)
  out[12] = out[12]! - origin[0]
  out[13] = out[13]! - origin[1]
  out[14] = out[14]! - origin[2]
  return out
}

/** Makes the splat. Throws with a plain message. */
export async function makeSplatFromScene(options: MakeFromSceneOptions = {}): Promise<MadeSplat> {
  const started = performance.now()
  const handle = getViewportHandle()
  const doc = sceneStore.getState().doc
  if (!doc) throw new Error('Open a scene first.')
  if (doc.mode === '2d') throw new Error('Splats are made from 3D scenes. In a 2D scene, use a splat as a far background layer instead.')
  if (!handle?.captureForSplat || !handle.boundsOf) throw new Error('The viewport is not visible right now.')
  for (const id of options.ids ?? []) if (!findEntity(doc, id)) throw new Error(`Object "${id}" does not exist.`)
  const quality = SPLAT_QUALITY[options.quality ?? 'good']
  const { capture, turnOff } = selectionFor(doc, options.ids)
  if (capture && !capture.length) throw new Error('Everything here moves or plays (characters, pickups, lights): there is nothing still to turn into a splat.')
  const box = handle.boundsOf(capture)
  if (!box) throw new Error('There is nothing to turn into a splat here: the objects draw no surfaces.')
  const progress = options.onProgress ?? (() => undefined)
  // A little room so silhouettes and the ground just around are kept.
  const pad = Math.max(0.05, 0.02 * Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]))
  const bounds = { min: [box.min[0] - pad, box.min[1] - pad, box.min[2] - pad] as [number, number, number], max: [box.max[0] + pad, box.max[1] + pad, box.max[2] + pad] as [number, number, number] }
  const cameras = options.cameras?.length ? options.cameras : planCaptureViews(bounds)
  progress('Taking pictures', 0)
  const views: CaptureView[] = await handle.captureForSplat({ cameras, size: quality.viewSize, only: capture ?? undefined, signal: options.signal, onProgress: (d, t) => progress('Taking pictures', (d / t) * 0.5) })
  // Checking (verification): 8 new viewpoints, none of them used to make the splat.
  // Good / Best with the planned cameras always check: the trained result is kept only when it beats the direct one.
  const willTrain = (options.quality ?? 'good') !== 'quick' && options.train !== false && !options.cameras?.length
  const checkCams = options.measure || willTrain ? checkCameras(bounds) : []
  const checkViews = checkCams.length ? await handle.captureForSplat({ cameras: checkCams, size: 256, only: capture ?? undefined, signal: options.signal }) : []
  if (!options.cameras?.length && isWideContent(bounds)) {
    const groundAt = groundFromViews(views, bounds)
    const inside = insideViews(bounds, { groundAt })
    if (inside.length) views.push(...await handle.captureForSplat({ cameras: inside, size: Math.min(1536, quality.viewSize), only: capture ?? undefined, signal: options.signal, onProgress: (d, t) => progress('Taking pictures inside', 0.5 + (d / t) * 0.15) }))
  }
  // Own cameras (filmed from inside, a close orbit): every 8th view is held back from making the splat and
  // used to judge it, so the check sees what a person filming there would.
  const heldCams: CameraSpec[] = []
  const heldViews: CaptureView[] = []
  if (options.cameras?.length && (options.quality ?? 'good') !== 'quick' && views.length >= 16) {
    for (let i = views.length - 1; i >= 0; i--) {
      if (i % 8 !== 4) continue
      heldCams.unshift(cameras[i]!)
      heldViews.unshift(views.splice(i, 1)[0]!)
    }
  }
  const viewCount = views.length
  // The splat's own origin: the base centre of the content, where the object is placed.
  const origin: [number, number, number] = [(box.min[0] + box.max[0]) / 2, box.min[1], (box.min[2] + box.max[2]) / 2]
  const name = options.name?.trim() || (options.ids?.length === 1 ? findEntity(doc, options.ids[0]!)?.name ?? 'Splat' : options.ids?.length ? 'Objects splat' : `${doc.name || 'Scene'} splat`)
  // Good and Best: the direct result is the starting point Brush trains from the same pictures (cameras known
  // exactly), which measured clearly better than either alone; Quick, or without Brush: direct only.
  const level = options.quality ?? 'good'
  const train = level !== 'quick' && options.train !== false && await brushReady()
  let frames: { png: Uint8Array; cameraMatrix: number[] }[] = []
  if (train) {
    progress('Preparing the pictures for training', 0.62)
    frames = await Promise.all(views.map(async (v) => ({ png: await pngOf(v), cameraMatrix: shifted(v.cameraMatrix, origin), fov: fovOf(v) })))
  }
  progress('Making splats', 0.65)
  const fused = await fuseInWorker({ views, budget: quality.budget, viewDependent: quality.viewDependent, bounds, origin, format: train ? 'ply' : 'spz' }, (f) => progress('Making splats', 0.65 + f * (train ? 0.05 : 0.3)), options.signal)
  let bytes = fused.bytes
  let count = fused.count
  let trainSeconds: number | null = null
  if (train) {
    progress('Training with Brush', 0.7)
    const r = await bridge.invoke('splat:refine', { name, quality: level as 'good' | 'best', size: views[0]!.width, fov: fovOf(views[0]!), frames, init: fused.bytes, spacing: fused.spacing })
    if (!r.ok) throw new Error(r.error)
    bytes = r.value.bytes
    count = r.value.count
    trainSeconds = r.value.seconds
  }
  // Nothing worse than the direct result ships: from 8 viewpoints neither was made from, the trained splat
  // must look closer to the source than the direct one, or the direct one is kept.
  let chosen: 'trained' | 'direct' = train ? 'trained' : 'direct'
  const judgeCams = heldCams.length ? heldCams : checkCams
  const judgeViews = heldViews.length ? heldViews : checkViews
  if (train && judgeViews.length) {
    progress('Checking the result', 0.96)
    const trained = measure(bytes, 'trained.spz', judgeCams, judgeViews.map(small), origin)
    const direct = measure(fused.bytes, 'direct.ply', judgeCams, judgeViews.map(small), origin)
    if (trained.mae > direct.mae * 0.97) {
      chosen = 'direct'
      const cloud = readSplat(fused.bytes, 'direct.ply')
      bytes = writeSplat(cloud, 'spz')
      count = cloud.count
    }
  }
  const file = freeSplatPath(name)
  const wrote = await bridge.invoke('project:writeBytes', file, bytesToBase64(bytes))
  if (!wrote.ok) throw new Error(`The splat could not be saved: ${wrote.error}`)
  // The direct result next to the trained one, for comparing (verification, test content).
  // Compressed: a PLY of a Good or Best result can pass the 48 MB one project write takes.
  if (options.keepDirect && train) {
    const kept = await bridge.invoke('project:writeBytes', file.replace(/\.spz$/, '.direct.spz'), bytesToBase64(writeSplat(readSplat(fused.bytes, 'direct.ply'), 'spz')))
    if (!kept.ok) throw new Error(`The direct result could not be saved: ${kept.error}`)
  }
  let collider: string | null = null
  if (options.collider !== false) {
    const soups = solidTriangles(doc, capture)
    if (soups.length) {
      const merged = mergeSoups(soups)
      for (let i = 0; i < merged.positions.length; i += 3) {
        merged.positions[i] = merged.positions[i]! - origin[0]
        merged.positions[i + 1] = merged.positions[i + 1]! - origin[1]
        merged.positions[i + 2] = merged.positions[i + 2]! - origin[2]
      }
      const simple = simplifyMesh(merged, Math.max(0.05, fused.spacing * 1.5))
      collider = file.replace(/\.spz$/, '.collider.glb')
      const glb = await bridge.invoke('project:writeBytes', collider, bytesToBase64(encodeColliderGlb(simple, name)))
      if (!glb.ok) collider = null
    }
  }
  progress('Placing', 0.97)
  // Place it where the content stood, the originals off: one undo step.
  const entity = createEntity('empty', {})
  const placed: Entity = { ...entity, name, transform: { ...entity.transform, position: origin }, components: { ...entity.components, splat: madeSplatComponent(file) } as Entity['components'] }
  const replace = options.replace !== false
  const off = replace ? turnOff.filter((id) => findEntity(sceneStore.getState().doc!, id)?.enabled) : []
  sceneStore.getState().commit(`Turn into a splat: ${name}`, (current) => {
    let next = addEntity(current, placed)
    for (const id of off) if (findEntity(next, id)) next = updateEntity(next, id, { enabled: false })
    return next
  })
  const check = checkViews.length ? measure(bytes, file, checkCams, checkViews, origin) : null
  progress('Done', 1)
  const b = fused.bounds
  return {
    file,
    collider,
    entity: placed.id,
    count,
    trained: chosen === 'trained',
    trainSeconds,
    spacing: Math.round(fused.spacing * 1000) / 1000,
    views: viewCount,
    bytes: bytes.byteLength,
    seconds: Math.round((performance.now() - started) / 100) / 10,
    size: [0, 1, 2].map((a) => Math.round((b.max[a]! - b.min[a]!) * 100) / 100) as [number, number, number],
    turnedOff: off,
    ...(check ? { check } : {}),
  }
}
