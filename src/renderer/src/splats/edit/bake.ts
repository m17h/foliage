/**
 * "Save as new file" (a splat with its edits baked into a file of its own;
 * the object then shows the new file with no edits) and "Merge into one"
 * (several splat objects become one object on one new file, at the first
 * one's place). Both one undo step of the world; the new files stay on disk.
 */
import { Matrix4 } from 'three'
import { findEntity, removeEntities, updateEntity } from '@shared/scene-ops'
import { normalizeSplat, splatFixMatrix } from '@shared/splat/component'
import { editsPathFor } from '@runtime/render/splats/system'
import { bytesToBase64 } from '@shared/pixel/base64'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { projectFileUrl, readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import type { BakeJob, BakeReply, BakeSource } from './bake.worker'

let nextId = 1

function run(sources: BakeSource[]): Promise<{ bytes: Uint8Array; count: number }> {
  const job: BakeJob = { id: nextId++, sources }
  return new Promise((resolve, reject) => {
    const handle = (r: BakeReply) => {
      if (r.id !== job.id || r.type === 'progress') return
      if (r.type === 'done') resolve(r)
      else reject(new Error(r.error))
    }
    try {
      const worker = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module', name: 'splat-bake' })
      worker.onmessage = (e: MessageEvent<BakeReply>) => {
        handle(e.data)
        if (e.data.type !== 'progress') worker.terminate()
      }
      worker.postMessage(job)
    } catch {
      void import('./bake.worker').then((m) => m.runBake(job, handle))
    }
  })
}

async function freeName(base: string): Promise<string> {
  for (let i = 1; i < 500; i++) {
    const path = `${base}${i === 1 ? '' : `-${i}`}.spz`
    const exists = await fetch(projectFileUrl(path), { cache: 'no-store' }).then((r) => r.ok).catch(() => false)
    if (!exists) return path
  }
  throw new Error('No free file name.')
}

const stem = (file: string) => file.replace(/\.[^./]+$/, '')

async function sourceOf(id: string, matrix?: number[]): Promise<BakeSource> {
  const doc = sceneStore.getState().doc!
  const c = normalizeSplat((findEntity(doc, id)!.components as { splat?: unknown }).splat)!
  const editsPath = editsPathFor(c)
  const hasEdits = (await readProjectText(editsPath)) !== null
  return { file: c.file, url: projectFileUrl(c.file), editsUrl: hasEdits ? projectFileUrl(editsPath) : null, ...(matrix ? { matrix } : {}) }
}

async function write(path: string, bytes: Uint8Array): Promise<void> {
  const r = await bridge.invoke('project:writeBytes', path, bytesToBase64(bytes))
  if (!r.ok) throw new Error(r.error)
}

/** Bakes a splat's edits into a new file and shows that file on the object. */
export async function saveSplatAsNewFile(id: string): Promise<string | null> {
  const doc = sceneStore.getState().doc
  const e = doc ? findEntity(doc, id) : undefined
  const c = e ? normalizeSplat((e.components as { splat?: unknown }).splat) : null
  if (!e || !c) return null
  const path = await freeName(`${stem(c.file)}-edited`)
  try {
    const out = await run([await sourceOf(id)])
    await write(path, out.bytes)
    sceneStore.getState().commit('Save splat as a new file', (d) =>
      updateEntity(d, id, { components: { splat: { ...((findEntity(d, id)!.components as { splat: object }).splat), file: path, edits: undefined } } }),
    )
    toast.success('Saved as a new file', { description: `${path}: ${out.count.toLocaleString()} splats, its edits built in. The original file is unchanged.` })
    return path
  } catch (err) {
    toast.error('Could not save the splat', { description: (err as Error).message })
    return null
  }
}

/** Merges splat objects into one new file, placed as the first object. */
export async function mergeSplats(ids: readonly string[]): Promise<string | null> {
  const doc = sceneStore.getState().doc
  if (!doc || ids.length < 2) return null
  const engine = getViewportHandle() as unknown as { sync?: { views: Map<string, { group: { matrixWorld: Matrix4; updateWorldMatrix(a: boolean, b: boolean): void } }> } } | null
  const views = engine?.sync?.views
  const first = findEntity(doc, ids[0]!)!
  const c0 = normalizeSplat((first.components as { splat?: unknown }).splat)!
  const toWorld = (id: string) => {
    const e = findEntity(doc, id)!
    const c = normalizeSplat((e.components as { splat?: unknown }).splat)!
    const g = views?.get(id)?.group
    g?.updateWorldMatrix(true, false)
    return (g ? g.matrixWorld.clone() : new Matrix4()).multiply(new Matrix4().fromArray(splatFixMatrix(c)))
  }
  const firstInv = toWorld(ids[0]!).invert()
  try {
    const sources = await Promise.all(ids.map((id, i) => sourceOf(id, i === 0 ? undefined : Array.from(firstInv.clone().multiply(toWorld(id)).elements))))
    const out = await run(sources)
    const path = await freeName(`${stem(c0.file)}-merged`)
    await write(path, out.bytes)
    sceneStore.getState().commit('Merge splats', (d) => {
      const next = updateEntity(d, first.id, { components: { splat: { ...((findEntity(d, first.id)!.components as { splat: object }).splat), file: path, edits: undefined } } })
      return removeEntities(next, ids.slice(1))
    })
    sceneStore.getState().select(first.id)
    toast.success('Merged', { description: `${ids.length} splats in ${path} (${out.count.toLocaleString()} splats).` })
    return path
  } catch (err) {
    toast.error('Could not merge the splats', { description: (err as Error).message })
    return null
  }
}
