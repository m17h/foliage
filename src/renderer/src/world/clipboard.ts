/**
 * Copy, Cut and Paste for objects (Mod+C, Mod+X, Mod+V; Paste in place
 * Mod+Shift+V), through the system clipboard as text (clipboard-format.ts),
 * so objects move between scenes and between projects opened one after
 * another. Paste puts them where the pointer is over the viewport, standing
 * on the surface under it (or in the middle of the view), as one undo step.
 * Copies of reusable objects stay copies: their originals travel along and
 * are added to the project when it does not have them; files they use
 * (images, models, materials...) are brought over from the other project.
 */
import { toast, formatShortcut } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import type { FileNode } from '@shared/project'
import type { Entity, Vec3 } from '@shared/scene'
import { descendantsOf, findEntity, generateEntityId, topLevelOnly } from '@shared/scene-ops'
import { serializeObject, type ObjectDoc } from '@shared/objects/format'
import { isKitPath } from '@shared/objects/kit'
import { viewportPointer } from '@/viewport/pointer'
import { CLIPBOARD_FORMAT, CLIPBOARD_VERSION, anchorOf, entitiesForPaste, nestedFiles, objectFilesUsed, parseClipboard, referencedFiles, serializeClipboard, type ClipboardDoc } from './clipboard-format'
import { readProjectText } from '@/lib/project-files'
import { adoptObject, ensureObjects, linkContext, objectLibrary } from './library'
import { addGroups, freeObjectPath } from './actions'
import { isStudioEntity } from './scene-io'
import { localFromWorld, worldMatrix, worldPosition } from './transforms'
import { worldViewport } from './viewport-tools'

/** The last copy, for when the system clipboard cannot be read. */
let memory: string | null = null
let taught = false

/**
 * Where the last click was: in the viewport or the Objects panel, Copy means
 * objects even if some text elsewhere is still selected (clicks on the view do
 * not clear a page selection).
 */
let lastClickOnObjects = false
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as Element | null
      lastClickOnObjects = !!target?.closest?.('[data-dock-region=viewport], [data-dock-region=hierarchy]')
    },
    true,
  )
}

/** Text selected on the page (the AI's messages, a description...): Copy then copies that, not objects. */
export function hasTextSelection(): boolean {
  if (lastClickOnObjects) return false
  const selection = window.getSelection()
  return !!selection && !selection.isCollapsed && selection.toString().trim().length > 0
}

function plural(n: number, one: string): string {
  return n === 1 ? one : `${n} objects`
}

/** Asset files (sheets, materials, effects, characters) also bring what they point to: read now, while their project is open. */
async function withNestedFiles(files: readonly string[]): Promise<string[]> {
  const all = new Set(files)
  let next = [...files]
  for (let depth = 0; depth < 3 && next.length; depth++) {
    const found: string[] = []
    for (const file of next) {
      if (!file.endsWith('.json')) continue
      const text = await readProjectText(file).catch(() => null)
      if (!text) continue
      let json: unknown
      try {
        json = JSON.parse(text)
      } catch {
        continue
      }
      for (const nested of nestedFiles(file, json, projectHas)) if (!all.has(nested)) all.add(nested), found.push(nested)
    }
    next = found
  }
  return [...all].sort()
}

/** The clipboard text for the selected objects (null when nothing is selected). */
export function clipboardForSelection(): ClipboardDoc | null {
  const { doc, selection, path } = sceneStore.getState()
  if (!doc || !selection.length) return null
  const roots = topLevelOnly(doc, selection).filter((id) => !isStudioEntity(id))
  if (!roots.length) return null
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const keep = new Set(roots.flatMap((id) => [id, ...descendantsOf(doc, id)]))
  // Top-level objects at the root, where they stand in the world.
  const list: Entity[] = doc.entities
    .filter((e) => keep.has(e.id))
    .map((e) => (roots.includes(e.id) ? { ...e, parent: null, transform: localFromWorld(worldMatrix(doc, e.id, byId), null) } : e))
  const entities = linkContext().compact(list)
  const objects: Record<string, ObjectDoc> = {}
  const resolve = (file: string) => linkContext().source.resolve({ file })
  for (const file of objectFilesUsed(entities, (f) => resolve(f)?.doc)) {
    // The starter kit is built in everywhere.
    if (isKitPath(file)) continue
    const found = resolve(file)
    if (found) objects[found.path] = found.doc
  }
  const project = projectStore.getState().project
  const positions = roots.map((id) => worldPosition(doc, id, byId)).map((v): Vec3 => [v.x, v.y, v.z])
  return {
    format: CLIPBOARD_FORMAT,
    version: CLIPBOARD_VERSION,
    from: { root: project?.path ?? '', project: project?.name ?? '', scene: path, mode: doc.mode === '2d' ? '2d' : '3d' },
    anchor: anchorOf(positions, doc.mode === '2d' ? '2d' : '3d'),
    entities,
    objects,
    files: referencedFiles(entities, objects),
  }
}

async function writeClipboard(text: string): Promise<void> {
  memory = text
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    /* the copy stays in memory for this window */
  }
}

async function readClipboard(): Promise<ClipboardDoc | null> {
  let text: string | null = null
  try {
    text = await navigator.clipboard.readText()
  } catch {
    text = null
  }
  return (text ? parseClipboard(text) : null) ?? (memory ? parseClipboard(memory) : null)
}

/** Copy (or Cut: copy, then delete as one undo step). */
export async function copySelection(cut = false): Promise<void> {
  const clip = clipboardForSelection()
  if (!clip) return
  clip.files = await withNestedFiles(clip.files)
  await writeClipboard(serializeClipboard(clip))
  const count = clip.entities.filter((e) => e.parent === null).length
  const name = count === 1 ? clip.entities.find((e) => e.parent === null)!.name : null
  if (cut) sceneStore.getState().deleteSelection()
  toast.success(`${cut ? 'Cut' : 'Copied'} ${name ?? plural(count, 'object')}`, {
    id: 'clipboard',
    duration: 1800,
    // Taught once per session: where paste puts things.
    description: taught ? undefined : `${formatShortcut('Mod+V')} pastes where the pointer is, in this scene, another one or another project. ${formatShortcut('Mod+Shift+V')} pastes in place.`,
  })
  taught = true
}

function projectHas(path: string): boolean {
  const walk = (nodes: readonly FileNode[]): boolean => nodes.some((n) => n.path === path || (n.kind === 'directory' && path.startsWith(`${n.path}/`) && walk(n.children ?? [])))
  return walk(projectStore.getState().files)
}

/** Originals the copies use: found in this project (by id), or written into it. Returns where each lives now when that differs. */
async function bringObjects(objects: Record<string, ObjectDoc>): Promise<Map<string, string>> {
  const moved = new Map<string, string>()
  for (const [path, doc] of Object.entries(objects)) {
    const docs = objectLibrary.getState().docs
    const same = doc.id ? Object.entries(docs).find(([, d]) => d.id === doc.id) : undefined
    if (same) {
      if (same[0] !== path) moved.set(path, same[0])
      continue
    }
    const target = docs[path] || projectHas(path) ? freeObjectPath(doc.name || 'object') : path
    const result = await bridge.invoke('project:writeFile', target, serializeObject(doc))
    if (!result.ok) {
      toast.error(`Could not add ${doc.name} to this project`, { description: result.error })
      continue
    }
    adoptObject(target, doc)
    if (target !== path) moved.set(path, target)
  }
  return moved
}

/** Files the objects use that this project lacks, copied from the project they came from. Returns how many could not be found. */
async function bringFiles(clip: ClipboardDoc): Promise<number> {
  const project = projectStore.getState().project
  if (!project || !clip.from.root || clip.from.root === project.path) return 0
  const missing = clip.files.filter((f) => !projectHas(f))
  if (!missing.length) return 0
  const byFolder = new Map<string, string[]>()
  for (const f of missing) {
    const folder = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), `${clip.from.root.replace(/[\\/]+$/, '')}/${f}`])
  }
  for (const [folder, paths] of byFolder) {
    try {
      await bridge.invoke('project:importFiles', paths, folder)
    } catch {
      /* counted below */
    }
  }
  await projectStore.getState().refreshFiles()
  return missing.filter((f) => !projectHas(f)).length
}

/** Groups of entities to add: each top-level object first, then everything under it. */
function groupsOf(entities: Entity[], roots: readonly string[]): Entity[][] {
  return roots.map((root) => {
    const inside = new Set([root])
    let grew = true
    while (grew) {
      grew = false
      for (const e of entities) if (e.parent && inside.has(e.parent) && !inside.has(e.id)) inside.add(e.id), (grew = true)
    }
    const rootEntity = entities.find((e) => e.id === root)!
    return [rootEntity, ...entities.filter((e) => e.id !== root && inside.has(e.id))]
  })
}

/** Where the pointer is in the world when something other than the viewport shows the scene (the paused game), or null. */
let pastePointSource: (() => Promise<Vec3 | null>) | null = null

/** The paused game's overlay says where its pointer is in the world (play/edit); null: the viewport's pointer again. */
export function setPastePointSource(source: (() => Promise<Vec3 | null>) | null): void {
  pastePointSource = source
}

/** Paste: at the pointer (standing on what is under it) or, `inPlace`, where the objects were. One undo step. */
export async function pasteObjects(inPlace = false): Promise<string[]> {
  const store = sceneStore.getState()
  if (!store.doc) return []
  const clip = await readClipboard()
  if (!clip) {
    toast.info('Nothing to paste', { description: `Select objects and copy them first (${formatShortcut('Mod+C')}).` })
    return []
  }
  const moved = await bringObjects(clip.objects)
  const missingFiles = await bringFiles(clip)
  await ensureObjects([...new Set([...Object.keys(clip.objects).map((p) => moved.get(p) ?? p), ...objectFilesUsed(clip.entities, () => undefined).filter((f) => isKitPath(f))])])
  const flat = sceneStore.getState().doc?.mode === '2d'
  const viewport = worldViewport()
  let offset: Vec3 = [0, 0, 0]
  const pointer = viewportPointer()
  // Over the paused game: where its pointer is in the game's world.
  const gamePoint = !inPlace && pastePointSource ? await pastePointSource().catch(() => null) : null
  if (gamePoint) offset = [gamePoint[0] - clip.anchor[0], gamePoint[1] - clip.anchor[1], flat ? 0 : gamePoint[2] - clip.anchor[2]]
  else if (!inPlace && viewport) {
    const point = viewport.placePoint(pointer ?? undefined)
    offset = [point.position[0] - clip.anchor[0], point.position[1] - clip.anchor[1], flat ? 0 : point.position[2] - clip.anchor[2]]
  }
  const { entities, roots } = entitiesForPaste(clip, { offset, newId: generateEntityId, moved })
  const expanded = linkContext().expand(entities).entities
  const label = `Paste ${roots.length === 1 ? (entities.find((e) => e.id === roots[0])?.name ?? 'object') : `${roots.length} objects`}`
  const ids = addGroups(label, groupsOf(expanded, roots))
  // Pasted at the pointer in 3D: each stands on what is under it (part of the same undo step).
  if (!inPlace && !flat && viewport && ids.length) await viewport.standOnSurface(ids, { amend: true })
  if (missingFiles) {
    toast.warning(`${missingFiles === 1 ? 'A file' : `${missingFiles} files`} these objects use ${missingFiles === 1 ? 'is' : 'are'} missing`, {
      description: `They were not found in ${clip.from.project || 'the project they came from'}. The objects show without them until the files are added.`,
    })
  }
  const doc = sceneStore.getState().doc
  return doc ? ids.filter((id) => findEntity(doc, id)) : ids
}
