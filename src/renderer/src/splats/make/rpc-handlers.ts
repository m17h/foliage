/**
 * Engine RPC for making and looking at splats (src/shared/splat/make-rpc.ts):
 * `splat.make` (the AI's make_splat from the project's own content),
 * `splat.view` (view_splat: pictures from chosen sides plus facts) and
 * `splat.place` (results of training or a world generator, placed by the
 * main process).
 */
import { Matrix4, Vector3 } from 'three'
import { splatMakeRpcSchemas, type SplatMakeRpcMethods } from '@shared/splat/make-rpc'
import { readSplatAsync } from '@shared/splat/io'
import { browserImageDecoder } from '@runtime/render/splats/image-decoder'
import { splatFixMatrix, normalizeSplat } from '@shared/splat/component'
import { describeSplat, factsText } from '@shared/splat/describe'
import { renderCloudCpu } from '@shared/splat/render-cpu'
import { transformCloud, subsetCloud, type SplatCloud } from '@shared/splat/data'
import { createEntity, findEntity, addEntity } from '@shared/scene-ops'
import type { Entity } from '@shared/scene'
import { sceneStore } from '@/store/scene'
import { projectFileUrl, readProjectText } from '@/lib/project-files'
import { parseSplatCameras, splatCamerasPath, spreadPoses } from '@shared/splat/cameras'
import { getViewportHandle } from '@/viewport/handle'
import { worldMatrix } from '@/world/transforms'
import { makeSplatFromScene } from './from-scene'
import { capturedSplatComponent } from './place'
import { videoFrames } from './video-frames'
import type { CameraSpec } from '@shared/splat/capture-plan'

type Handlers = { [M in keyof SplatMakeRpcMethods]: (p: SplatMakeRpcMethods[M]['params']) => Promise<SplatMakeRpcMethods[M]['result']> }

const cache = new Map<string, { at: number; cloud: SplatCloud }>()

/** The splat file read into memory (kept for a minute: the AI looks several times in a row). */
export async function loadCloud(file: string): Promise<SplatCloud> {
  const hit = cache.get(file)
  if (hit && performance.now() - hit.at < 60_000) return hit.cloud
  const response = await fetch(projectFileUrl(file, Date.now()), { cache: 'no-store' })
  if (!response.ok) throw new Error(`There is no splat file "${file}" in the project.`)
  const cloud = (await readSplatAsync(new Uint8Array(await response.arrayBuffer()), file, { decodeImage: browserImageDecoder })).cloud
  cache.set(file, { at: performance.now(), cloud })
  return cloud
}

function viewCamera(name: string | { from: [number, number, number]; at?: [number, number, number] }, centre: Vector3, radius: number): CameraSpec & { label: string } {
  const d = radius / Math.sin((22 * Math.PI) / 180)
  const c: [number, number, number] = [centre.x, centre.y, centre.z]
  if (typeof name !== 'string') return { position: name.from, target: name.at ?? c, fov: 44, near: 0.05, far: d * 4, kind: 'around', label: `from ${name.from.join(', ')}` }
  const at = (x: number, y: number, z: number): [number, number, number] => [centre.x + x * d, centre.y + y * d, centre.z + z * d]
  const dirs: Record<string, [number, number, number]> = {
    front: [0, 0.25, 1], back: [0, 0.25, -1], left: [-1, 0.25, 0], right: [1, 0.25, 0], top: [0, 1, 0.001], corner: [0.7, 0.55, 0.7],
  }
  const v = new Vector3(...dirs[name]!).normalize()
  return { position: at(v.x, v.y, v.z), target: c, fov: 44, near: 0.05, far: d * 4, kind: 'around', label: name }
}

/** Where the photos of a trained splat were taken, as world cameras (from its `.cameras.json`); null when it has none. */
export async function photoViewsOf(entityId: string, count = 4): Promise<{ from: [number, number, number]; at: [number, number, number]; label: string }[] | null> {
  const doc = sceneStore.getState().doc
  const entity = doc ? findEntity(doc, entityId) : undefined
  const comp = entity ? normalizeSplat((entity.components as Record<string, unknown>).splat) : null
  if (!doc || !entity || !comp) return null
  const text = await readProjectText(splatCamerasPath(comp.file))
  const poses = text ? parseSplatCameras(text) : null
  if (!poses?.length) return null
  const m = worldMatrix(doc, entity.id).multiply(new Matrix4().fromArray(splatFixMatrix(comp)))
  return spreadPoses(poses, count).map((c) => {
    const from = new Vector3(...c.position).applyMatrix4(m)
    const at = new Vector3(...c.position).addScaledVector(new Vector3(...c.forward), 3).applyMatrix4(m)
    return { from: from.toArray() as [number, number, number], at: at.toArray() as [number, number, number], label: `from photo ${c.name.replace(/\.[^.]+$/, '')}` }
  })
}

/** Pictures side by side with labels, as a PNG. */
async function sheet(images: { rgba: Uint8ClampedArray; label: string }[], size: number): Promise<{ base64: string; width: number; height: number }> {
  const cols = images.length <= 2 ? images.length : images.length <= 4 ? 2 : 3
  const rows = Math.ceil(images.length / cols)
  const canvas = document.createElement('canvas')
  canvas.width = cols * size
  canvas.height = rows * size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#202227'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  images.forEach((img, i) => {
    const x = (i % cols) * size, y = Math.floor(i / cols) * size
    ctx.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), size, size), x, y)
    ctx.font = '600 13px system-ui, sans-serif'
    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    ctx.fillRect(x + 6, y + 6, ctx.measureText(img.label).width + 12, 20)
    ctx.fillStyle = '#fff'
    ctx.fillText(img.label, x + 12, y + 21)
  })
  const url = canvas.toDataURL('image/png')
  return { base64: url.slice(url.indexOf(',') + 1), width: canvas.width, height: canvas.height }
}

async function viewSplat(p: SplatMakeRpcMethods['splat.view']['params']): Promise<SplatMakeRpcMethods['splat.view']['result']> {
  const doc = sceneStore.getState().doc
  let file = p.file
  let entity: Entity | undefined
  if (!p.entity && !p.file && doc) {
    // Nothing named: the selected splat, else the newest one in the scene.
    const withSplat = doc.entities.filter((e) => (e.components as Record<string, unknown>).splat)
    const sel = sceneStore.getState().selection
    p = { ...p, entity: (withSplat.find((e) => sel.includes(e.id)) ?? withSplat[withSplat.length - 1])?.id }
  }
  if (p.entity) {
    if (!doc) throw new Error('Open a scene first.')
    // An id, or a name (what people and the AI usually say).
    entity = findEntity(doc, p.entity) ?? doc.entities.find((e) => e.name === p.entity)
    if (!entity) throw new Error(`Object "${p.entity}" does not exist.`)
    const comp = normalizeSplat((entity.components as Record<string, unknown>).splat)
    if (!comp) throw new Error(`Object "${p.entity}" has no splat.`)
    file = comp.file
  }
  if (!file) throw new Error('Name an object with a splat (entity) or a splat file (file).')
  const cloud = await loadCloud(file)
  // Object frame (fix) for the facts; world frame for the pictures of a placed splat.
  const comp = entity ? normalizeSplat((entity.components as Record<string, unknown>).splat) : null
  const fix = splatFixMatrix(comp ?? undefined)
  const facts = describeSplat(cloud, fix)
  const world = entity && doc ? worldMatrix(doc, entity.id).multiply(new Matrix4().fromArray(fix)) : new Matrix4().fromArray(fix)
  const size = p.size ?? 384
  const names = p.views ?? (['front', 'right', 'top', 'corner'] as const)
  const box = { min: new Vector3(...facts.bounds.min).applyMatrix4(entity && doc ? worldMatrix(doc, entity.id) : new Matrix4()), max: new Vector3(...facts.bounds.max).applyMatrix4(entity && doc ? worldMatrix(doc, entity.id) : new Matrix4()) }
  const centre = box.min.clone().add(box.max).multiplyScalar(0.5)
  const radius = Math.max(0.2, box.min.distanceTo(box.max) / 2)
  // A captured place is seen from where its photos were taken (from outside it is a shell of sky).
  const photoViews = entity && !p.views ? await photoViewsOf(entity.id).catch(() => null) : null
  const cams = photoViews ? photoViews.map((v) => ({ position: v.from, target: v.at, fov: 60, near: 0.05, far: radius * 8, kind: 'inside' as const, label: v.label })) : names.map((n) => viewCamera(n, centre, radius))
  // The real renderer when the splat is in the scene and draws; else the software renderer.
  const images: { rgba: Uint8ClampedArray; label: string }[] = []
  const handle = getViewportHandle()
  let how = 'software preview (colours as stored, no scene light)'
  if (entity && handle?.captureForSplat) {
    try {
      const views = await Promise.race([
        handle.captureForSplat({ cameras: cams, size, only: [entity.id] }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('slow')), 12_000)),
      ])
      const drawn = views.some((v) => { for (let i = 0; i < v.color.length; i += 64) if (v.color[i]! > 8 || v.color[i + 1]! > 8 || v.color[i + 2]! > 8) return true; return false })
      if (drawn) {
        views.forEach((v, i) => images.push({ rgba: new Uint8ClampedArray(v.color as Uint8Array), label: cams[i]!.label }))
        how = 'as the scene draws it (no fog)'
      }
    } catch { /* software preview below */ }
  }
  if (!images.length) {
    // At most 250k splats keep this quick; the rest are dropped evenly.
    const step = Math.max(1, Math.ceil(cloud.count / 250_000))
    const idx: number[] = []
    for (let i = 0; i < cloud.count; i += step) idx.push(i)
    const sample = transformCloud(step > 1 ? subsetCloud(cloud, idx) : cloud, world.elements)
    if (step > 1) for (let i = 0; i < sample.scales.length; i++) sample.scales[i] = sample.scales[i]! * Math.sqrt(step) ** 0.5
    for (const c of cams) {
      const img = renderCloudCpu(sample, { position: c.position, target: c.target, fov: c.fov, width: size, height: size }, [0.13, 0.14, 0.16])
      images.push({ rgba: img.rgba, label: c.label })
    }
  }
  const pic = await sheet(images, size)
  const summary = `${factsText(facts, entity ? `${entity.name} (${file})` : file)}\nPictures (${how}), in order: ${cams.map((c) => c.label).join(', ')}.${entity ? ' Positions above are in the object\'s own frame; the object stands at ' + entity.transform.position.join(', ') + '.' : ''}`
  return { summary, sheet: { mimeType: 'image/png', base64: pic.base64, width: pic.width, height: pic.height } }
}

async function placeSplat(p: SplatMakeRpcMethods['splat.place']['params']): Promise<SplatMakeRpcMethods['splat.place']['result']> {
  const store = sceneStore.getState()
  if (!store.doc) throw new Error('Open a scene first.')
  const cloud = await loadCloud(p.file)
  const comp = capturedSplatComponent(p.file, { up: p.up ?? 'y', turn: 0, mirror: false, scale: p.scale ?? 1, offset: [0, 0, 0] })
  // Base centre at the object's origin (as an import does).
  const { baseCentreOffset } = await import('@shared/splat/component')
  const { robustBounds } = await import('@shared/splat/data')
  const offset = baseCentreOffset(comp.fix, robustBounds(cloud))
  const base = createEntity('empty', {})
  const name = p.name ?? p.file.split('/').pop()!.replace(/\.[^.]+$/, '')
  const entity: Entity = {
    ...base, name,
    transform: { ...base.transform, position: p.position ?? [0, 0, 0] },
    components: { ...base.components, splat: { ...comp, fix: { ...comp.fix!, offset }, ...(p.followMood === false ? { followMood: false } : {}) } } as Entity['components'],
  }
  store.commit(`Add ${name}`, (doc) => addEntity(doc, entity))
  if (p.select !== false) store.select(entity.id, 'replace')
  return { entity: entity.id, file: p.file }
}

/** Object ids, or names when no id matches (the AI often says "Player"). */
function resolveIds(list: string[]): string[] {
  const doc = sceneStore.getState().doc
  if (!doc) return list
  return list.map((x) => (findEntity(doc, x) ? x : doc.entities.find((e) => e.name === x)?.id ?? x))
}

export const splatMakeHandlers: Handlers = {
  'splat.make': async (p) => makeSplatFromScene({ ids: p.objects ? resolveIds(p.objects) : null, quality: p.quality, name: p.name, replace: p.replace, collider: p.collider, train: p.train, measure: p.measure, keepDirect: p.keepDirect,
    cameras: p.cameras?.map((c) => { const d = Math.hypot(c.from[0] - c.at[0], c.from[1] - c.at[1], c.from[2] - c.at[2]); return { position: c.from, target: c.at, fov: c.fov ?? 60, near: 0.05, far: Math.max(50, d * 20), kind: 'inside' as const } }) }),
  'splat.view': viewSplat,
  'splat.place': placeSplat,
  'splat.frames': (p) => videoFrames(p.file, p.count),
}

export const splatMakeSchemas = splatMakeRpcSchemas
