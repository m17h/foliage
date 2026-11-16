/**
 * Splats by hand: Add > Splat…, a splat file dragged from Assets into the
 * world (or dropped on the window from the computer), the inspector's
 * "Stands the wrong way up?" and "Recentre". One undo step each.
 *
 * A new splat object is made only once its file has been read (so it can be
 * stood upright and set on the ground in that same step): the file loads into
 * the viewport's splat system first, the object reuses it.
 */
import { addEntity, createEntity, updateEntity } from '@shared/scene-ops'
import { baseCentreOffset, normalizeSplat, type SplatComponent, type SplatFix, type SplatUpAxis  } from '@shared/splat/component'
import { isSplatFileName } from '@shared/splat/io'
import type { Entity, Vec3 } from '@shared/scene'
import type { FileNode } from '@shared/project'
import { toast } from '@/components/ui'
import { sceneStore } from '@/store/scene'
import { projectStore } from '@/store/project'
import { worldViewport } from '@/world/viewport-tools'
import { getViewportHandle } from '@/viewport/handle'
import type { SplatCloudEntry, SplatSystem } from '@runtime/render/splats/system'
import type { EditorSplats } from './editor-splats'

/** Where splat files land when imported. */
export const SPLATS_FOLDER = 'assets/splats'

/** The editor's splats (the viewport's), when a viewport is open. */
export function editorSplats(): EditorSplats | null {
  const handle = getViewportHandle() as unknown as { sync?: { splats?: EditorSplats } } | null
  return handle?.sync?.splats ?? null
}

/** Every splat file of the project (paths), sorted. */
export function projectSplatFiles(nodes: FileNode[] = projectStore.getState().files): string[] {
  const out: string[] = []
  const walk = (list: FileNode[]) => {
    for (const n of list) {
      if (n.kind === 'directory') walk(n.children ?? [])
      else if (isSplatFileName(n.path) && !n.path.includes('/.foliage/')) out.push(n.path)
    }
  }
  walk(nodes)
  return out.sort((a, b) => a.localeCompare(b))
}

/** "assets/splats/old-mill.spz" -> "Old mill". */
export function splatName(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : 'Splat'
}

/** Loads a file into the viewport's splat system and waits for it (the full version, or an error). */
export function loadForPlacing(system: SplatSystem, file: string): Promise<SplatCloudEntry> {
  const draft = normalizeSplat({ file })!
  const entry = system.acquire(draft)
  return new Promise((resolve, reject) => {
    const check = () => {
      if (entry.state === 'ready') return resolve(entry)
      if (entry.state === 'error') {
        system.release(entry)
        return reject(new Error(entry.error ?? 'The splat could not be read.'))
      }
      setTimeout(check, 60)
    }
    check()
  })
}

/** The fix a newly placed file gets: upright from what the file says, base centre on the object's origin. */
export function initialFix(entry: SplatCloudEntry): SplatFix {
  const data = entry.data!
  const fix: SplatFix = { up: data.up.up, turn: 0, mirror: false, scale: 1, offset: [0, 0, 0] }
  fix.offset = baseCentreOffset(fix, data.bounds)
  return fix
}

/**
 * Adds an object showing a splat file. `at`: a viewport point (CSS pixels),
 * else the surface in the middle of the view. Resolves the new object's id.
 */
export async function addSplat(file: string, options: { at?: { x: number; y: number }; select?: boolean } = {}): Promise<string | null> {
  const store = sceneStore.getState()
  if (!store.doc) return null
  if (store.doc.mode === '2d') {
    toast.info('Splats are for 3D scenes', { description: 'Open or make a 3D scene to place a splat.' })
    return null
  }
  const splats = editorSplats()
  if (!splats) return null
  const name = splatName(file)
  const id = `splat-${Date.now().toString(36)}`
  const loading = toast.info(`Reading ${name}…`, { duration: 60_000, id })
  let entry: SplatCloudEntry
  try {
    entry = await loadForPlacing(splats.system, file)
  } catch (error) {
    toast.dismiss(loading as unknown as string)
    toast.error(`Could not read ${name}`, { description: error instanceof Error ? error.message : String(error) })
    return null
  }
  toast.dismiss(loading as unknown as string)
  const place = worldViewport()?.placePoint(options.at) ?? { position: [0, 0, 0] as Vec3, normal: [0, 1, 0] as Vec3 }
  const component: SplatComponent = { ...normalizeSplat({ file })!, fix: initialFix(entry) }
  const entity = createEntity('empty', {
    name,
    transform: { position: place.position, rotation: [0, 0, 0], scale: [1, 1, 1] },
    components: { splat: component },
  })
  sceneStore.getState().commit(`Add ${name.toLowerCase()} splat`, (doc) => addEntity(doc, entity))
  if (options.select !== false) sceneStore.getState().select(entity.id, 'replace')
  // The object took its own reference; let go of the placing one a little later.
  setTimeout(() => splats.system.release(entry), 3000)
  const count = entry.data!.originalCount.toLocaleString('en-US')
  toast.success(`${name} added`, { description: `${count} splats. Stands the wrong way up? Fix it in the Splat section.` })
  return entity.id
}

function patchSplat(ids: readonly string[], label: string, change: (c: SplatComponent, e: Entity) => Partial<SplatComponent> | null): void {
  sceneStore.getState().commit(label, (doc) => {
    let next = doc
    for (const id of ids) {
      const e = next.entities.find((x) => x.id === id)
      const c = normalizeSplat(e?.components.splat)
      if (!e || !c) continue
      const patch = change(c, e)
      if (!patch) continue
      next = updateEntity(next, id, { components: { splat: { ...c, ...patch } } })
    }
    return next
  })
}

/** Sets which axis of the file is up, keeping the splat standing on the same spot. */
export function setSplatUp(ids: readonly string[], up: SplatUpAxis): void {
  const splats = editorSplats()
  patchSplat(ids, 'Stand the splat upright', (c, e) => {
    if (c.fix.up === up) return null
    const fix = { ...c.fix, up }
    const data = splats?.instance(e.id)?.cloud?.data
    return { fix: { ...fix, offset: data ? baseCentreOffset(fix, data.bounds) : c.fix.offset } }
  })
}

/** Mirrors left-right (files written left-handed). */
export function toggleSplatMirror(ids: readonly string[]): void {
  const splats = editorSplats()
  patchSplat(ids, 'Mirror the splat', (c, e) => {
    const fix = { ...c.fix, mirror: !c.fix.mirror }
    const data = splats?.instance(e.id)?.cloud?.data
    return { fix: { ...fix, offset: data ? baseCentreOffset(fix, data.bounds) : c.fix.offset } }
  })
}

/** Puts the splat's base centre back on the object's origin (after the file or its edits changed). */
export function recentreSplat(ids: readonly string[]): void {
  const splats = editorSplats()
  patchSplat(ids, 'Recentre the splat', (c, e) => {
    const data = splats?.instance(e.id)?.cloud?.data
    if (!data) return null
    return { fix: { ...c.fix, offset: baseCentreOffset(c.fix, data.bounds) } }
  })
}

/** The next "up" when someone presses "Flip upright" repeatedly: the likely fixes first. */
export function nextUp(up: SplatUpAxis): SplatUpAxis {
  const order: SplatUpAxis[] = ['y', '-y', 'z', '-z', 'x', '-x']
  return order[(order.indexOf(up) + 1) % order.length]!
}
