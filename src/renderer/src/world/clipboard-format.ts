/**
 * What Copy puts on the system clipboard: plain JSON text (`foliage.clipboard`),
 * so objects paste into another scene, or into another project opened later.
 *
 *   {
 *     "format": "foliage.clipboard", "version": 1,
 *     "from": { "root": "<project folder>", "project": "Name", "scene": "scenes/main.scene.json", "mode": "3d" },
 *     "anchor": [x, y, z],        // where the copied objects stood (the middle of their bases)
 *     "entities": [...],          // as in a scene file: top-level objects at the root with world
 *                                 // transforms; copies of reusable objects as one entity with copyOf
 *     "objects": { "assets/objects/crate.object.json": {...} },  // the originals those copies use
 *     "files": ["assets/images/moss.png", ...]                    // project files the objects use
 *   }
 *
 * Pure (no stores, no DOM): the editor's glue is world/clipboard.ts.
 */
import { z } from 'zod'
import { FORMAT_PREFIX } from '@shared/naming'
import { EntitySchema, type Entity, type Vec3 } from '@shared/scene'
import { COPY_KEY, ObjectDocSchema, copyOfEntity, type ObjectDoc } from '@shared/objects/format'
import { remapJointTarget } from '@shared/joint/format'

export const CLIPBOARD_FORMAT = `${FORMAT_PREFIX}clipboard`
export const CLIPBOARD_VERSION = 1

const Vec3Schema = z.tuple([z.number(), z.number(), z.number()])

export const ClipboardSchema = z.object({
  format: z.literal(CLIPBOARD_FORMAT),
  version: z.literal(CLIPBOARD_VERSION),
  from: z.object({ root: z.string(), project: z.string(), scene: z.string().nullable(), mode: z.enum(['2d', '3d']) }),
  anchor: Vec3Schema,
  entities: z.array(EntitySchema).min(1).max(20000),
  objects: z.record(z.string(), ObjectDocSchema).default({}),
  files: z.array(z.string()).max(2000).default([]),
})
export type ClipboardDoc = z.infer<typeof ClipboardSchema>

export function serializeClipboard(doc: ClipboardDoc): string {
  return JSON.stringify(doc)
}

/** The clipboard's text as objects, or null when it holds something else (text from elsewhere). */
export function parseClipboard(text: string): ClipboardDoc | null {
  if (!text || !text.includes(CLIPBOARD_FORMAT)) return null
  try {
    const parsed = ClipboardSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** File extensions of project files objects point to (images, models, materials, sheets...). */
const FILE_REF = /\.(png|jpe?g|webp|gif|glb|gltf|bin|ktx2|material\.json|sprite\.json|effect\.json|rig\.json|pixel\.json|bake\.json|motion\.json|animator\.json|ogg|mp3|wav)$/i

/** Project-relative files the entities point to (not built-ins, not object files: those travel in `objects`). */
export function referencedFiles(entities: readonly Entity[], objects: Record<string, ObjectDoc> = {}): string[] {
  const found = new Set<string>()
  const visit = (value: unknown) => {
    if (typeof value === 'string') {
      if (FILE_REF.test(value) && !value.includes(':') && !value.startsWith('/') && !value.includes('..')) found.add(value.replace(/\\/g, '/'))
    } else if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  for (const e of entities) visit(e.components)
  for (const doc of Object.values(objects)) for (const e of doc.entities) visit(e.components)
  return [...found].sort()
}

/** File references inside an asset file (a sheet's image, a material's maps...), as project paths: next to the file first. */
export function nestedFiles(file: string, json: unknown, exists: (path: string) => boolean): string[] {
  const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
  const out = new Set<string>()
  const visit = (value: unknown) => {
    if (typeof value === 'string') {
      if (!FILE_REF.test(value) || value.includes(':') || value.startsWith('/') || value.includes('..')) return
      const clean = value.replace(/\\/g, '/').replace(/^\.\//, '')
      const beside = folder ? `${folder}/${clean}` : clean
      out.add(exists(beside) || !exists(clean) ? beside : clean)
    } else if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(json)
  out.delete(file)
  return [...out].sort()
}

/** Object files the entities (and the objects they use, nested) point to. */
export function objectFilesUsed(entities: readonly Entity[], lookup: (file: string) => ObjectDoc | undefined): string[] {
  const out = new Set<string>()
  const walk = (list: readonly Entity[]) => {
    for (const e of list) {
      const link = copyOfEntity(e)
      if (!link || out.has(link.file)) continue
      out.add(link.file)
      const doc = lookup(link.file)
      if (doc) walk(doc.entities)
    }
  }
  walk(entities)
  return [...out]
}

export interface PasteOptions {
  /** Added to the position of every top-level object. */
  offset: Vec3
  /** Makes a new entity id. */
  newId: () => string
  /** Object files that live under another path in this project (old path → new path). */
  moved?: ReadonlyMap<string, string>
}

/**
 * The entities to add for a paste: new ids (children follow their parents),
 * moved by `offset`, copies pointing at where their originals are in this
 * project, and behavior settings that named a pasted object pointing at its copy.
 */
export function entitiesForPaste(doc: Pick<ClipboardDoc, 'entities'>, options: PasteOptions): { entities: Entity[]; roots: string[] } {
  const ids = new Map<string, string>()
  for (const e of doc.entities) ids.set(e.id, options.newId())
  const roots: string[] = []
  const entities = doc.entities.map((source) => {
    const e: Entity = structuredClone(source)
    e.id = ids.get(source.id)!
    const parent = source.parent === null ? null : (ids.get(source.parent) ?? null)
    e.parent = parent
    if (parent === null) {
      roots.push(e.id)
      const [x, y, z] = e.transform.position
      e.transform = { ...e.transform, position: [round(x + options.offset[0]), round(y + options.offset[1]), round(z + options.offset[2])] }
    }
    const components = e.components as Record<string, unknown>
    const link = copyOfEntity(e)
    const moved = link ? options.moved?.get(link.file) : undefined
    if (link && moved) components[COPY_KEY] = { ...link, file: moved }
    // Behavior settings that point at another pasted object (an entity parameter) follow it.
    const behaviors = components.behaviors as Record<string, Record<string, unknown>> | undefined
    if (behaviors) {
      components.behaviors = Object.fromEntries(
        Object.entries(behaviors).map(([name, params]) => [name, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'string' && ids.has(v) ? ids.get(v)! : v]))]),
      )
    }
    // So does a joint to another pasted object.
    remapJointTarget(components, ids)
    return e
  })
  return { entities, roots }
}

const round = (v: number) => Math.round(v * 1e5) / 1e5

/** Where a set of objects stands: the middle of their positions, at the lowest one's height (3D) or plane (2D). */
export function anchorOf(positions: readonly Vec3[], mode: '2d' | '3d'): Vec3 {
  if (!positions.length) return [0, 0, 0]
  const sum = positions.reduce<Vec3>((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0])
  const n = positions.length
  if (mode === '2d') return [round(sum[0] / n), round(sum[1] / n), 0]
  return [round(sum[0] / n), round(Math.min(...positions.map((p) => p[1]))), round(sum[2] / n)]
}
