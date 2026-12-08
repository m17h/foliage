/**
 * Reusable objects: an object (with its children, behaviors and settings)
 * saved to the project as a file and placed many times.
 *
 *   assets/objects/crate.object.json
 *   {
 *     "format": "foliage.object",
 *     "version": 1,
 *     "id": "obj_k2m9x7qa",          stable identity: scenes still find the file after a rename or move
 *     "name": "Crate",
 *     "entities": [                   the same entity format as scenes; exactly one root (parent null)
 *       { "id": "crate", "name": "Crate", "parent": null, "components": { "mesh": {...}, "collider": {} } },
 *       { "id": "lid", "name": "Lid", "parent": "crate", ... }
 *     ]
 *   }
 *
 * A placed copy is one entity in the scene file whose `copyOf` names the
 * file and lists only what this copy does differently (see link.ts):
 *
 *   { "id": "e_1", "name": "Crate", "parent": null, "transform": {...},
 *     "components": { "copyOf": { "file": "assets/objects/crate.object.json", "id": "obj_k2m9x7qa",
 *                                 "changes": { "mesh.color": "#a33", "lid:transform.rotation": [0, 0, 20] } } } }
 *
 * The editor and the game expand it into the root plus one entity per part
 * (`e_1/lid`); a change to the original reaches every copy that did not
 * change that setting itself.
 */
import { z } from 'zod'
import { EntitySchema, stringifyPretty, type Entity } from '../scene'
import { withoutRemovedComponents } from '../removed-features'
import { formatField } from '../naming'

export const OBJECT_FORMAT = 'foliage.object'
export const OBJECT_VERSION = 1
export const OBJECT_FILE_SUFFIX = '.object.json'
/** Where new reusable objects are saved. */
export const OBJECTS_DIR = 'assets/objects'
/** Component key that makes an entity a linked copy of a reusable object. */
export const COPY_KEY = 'copyOf'
/** Separates a part path from a setting in `changes` keys: "lid:mesh.color". */
export const PART_SEPARATOR = ':'

export function isObjectPath(path: string): boolean {
  return path.toLowerCase().endsWith(OBJECT_FILE_SUFFIX)
}

/** "assets/objects/Old crate.object.json" -> "Old crate". */
export function objectNameFromPath(path: string): string {
  const file = path.replaceAll('\\', '/').split('/').pop() ?? path
  return file.slice(0, file.length - OBJECT_FILE_SUFFIX.length) || 'Object'
}

/** Game code may leave out the extension: "assets/objects/crate" means "assets/objects/crate.object.json". */
export function normalizeObjectPath(path: string): string {
  const clean = path.replaceAll('\\', '/').replace(/^\.?\//, '')
  return isObjectPath(clean) ? clean : `${clean}${OBJECT_FILE_SUFFIX}`
}

/** Ids of entities inside an object file: no "/" or ":" (they build part paths and change keys). */
const PartId = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[^/:]+$/, 'Entity ids inside an object file cannot contain "/" or ":"')

export const CopyOfSchema = z.object({
  /** Project-relative path of the `.object.json` file. */
  file: z.string().min(1).max(500),
  /** The object's `id`: finds the file again when it was renamed or moved. */
  id: z.string().min(1).max(80).optional(),
  /**
   * What this copy does differently from the original, by setting:
   * "<setting>" for the copy's own root, "<part path>:<setting>" for a part
   * (part path = ids inside the object file joined by "/"). Settings:
   * name, enabled, transform.position|rotation|scale, <component> (whole,
   * null removes it), <component>.<field>, behaviors.<Name> (whole, null
   * removes it), behaviors.<Name>.<param>.
   */
  changes: z.record(z.string(), z.unknown()).optional(),
  /** Part paths this copy removed. */
  removed: z.array(z.string().min(1)).max(1000).optional(),
})
export type CopyOf = z.infer<typeof CopyOfSchema>

export const ObjectDocSchema = z.object({
  format: formatField(OBJECT_FORMAT),
  version: z.literal(OBJECT_VERSION).default(OBJECT_VERSION),
  /** Stable identity; new files get one ("obj_" + 8 letters or digits). */
  id: z.string().min(1).max(80).optional(),
  name: z.string().max(120).default('Object'),
  /** One plain sentence: what it is, what it does (Assets tooltip, the AI). */
  description: z.string().max(400).optional(),
  /** Its entities; exactly one has `parent: null` (the root). The root's position is ignored. */
  entities: z.array(EntitySchema.extend({ id: PartId })).min(1).max(5000),
})
export type ObjectDoc = z.infer<typeof ObjectDocSchema>

export type ObjectParseResult = { ok: true; doc: ObjectDoc } | { ok: false; error: string }

function issueText(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('\n')
}

/** Structural rules: one root, known parents, no cycles, unique ids, a valid `copyOf` where there is one. */
function checkObject(doc: ObjectDoc): string | null {
  const ids = new Set<string>()
  for (const e of doc.entities) {
    if (ids.has(e.id)) return `Duplicate entity id "${e.id}".`
    ids.add(e.id)
  }
  const roots = doc.entities.filter((e) => e.parent === null)
  if (roots.length !== 1) return `An object file needs exactly one entity with "parent": null (its root); this one has ${roots.length}.`
  // Children of a nested copy's parts name the part ("top/lid"), which exists once the copy is expanded.
  const copies = new Set(doc.entities.filter((e) => (e.components as Record<string, unknown>)[COPY_KEY]).map((e) => e.id))
  const isPart = (id: string) => id.includes('/') && copies.has(id.slice(0, id.indexOf('/')))
  for (const e of doc.entities) {
    if (e.parent !== null && !ids.has(e.parent) && !isPart(e.parent)) return `Entity "${e.id}" has unknown parent "${e.parent}".`
    const link = (e.components as Record<string, unknown>)[COPY_KEY]
    if (link !== undefined) {
      const parsed = CopyOfSchema.safeParse(link)
      if (!parsed.success) return `Entity "${e.id}" copyOf: ${issueText(parsed.error)}`
    }
  }
  const parentOf = new Map(doc.entities.map((e) => [e.id, e.parent]))
  for (const e of doc.entities) {
    const seen = new Set<string>()
    for (let cursor: string | null = e.id; cursor !== null; cursor = parentOf.get(cursor) ?? null) {
      if (seen.has(cursor)) return `Entity "${e.id}" is part of a parent cycle.`
      seen.add(cursor)
    }
  }
  return null
}

export function validateObject(value: unknown): ObjectParseResult {
  let plain: unknown
  try {
    // JSON semantics first (keys set to undefined are left out, as on disk).
    plain = JSON.parse(JSON.stringify(value ?? null))
  } catch {
    return { ok: false, error: 'Object data must be plain JSON.' }
  }
  // Parts of features Foliage no longer has (removed-features.ts).
  const parsed = ObjectDocSchema.safeParse(withoutRemovedComponents(plain))
  if (!parsed.success) return { ok: false, error: issueText(parsed.error) }
  const problem = checkObject(parsed.data)
  if (problem) return { ok: false, error: problem }
  if (!z.json().safeParse(parsed.data).success) return { ok: false, error: 'Object data must contain only finite JSON values.' }
  return { ok: true, doc: JSON.parse(JSON.stringify(parsed.data)) as ObjectDoc }
}

/** Parses the text of an `.object.json` file. Never throws. */
export function parseObject(text: string): ObjectParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return validateObject(raw)
}

export function serializeObject(doc: ObjectDoc): string {
  const checked = validateObject(doc)
  if (!checked.ok) throw new Error(`Cannot save reusable object: ${checked.error}`)
  const { id, name, description, entities } = checked.doc
  return stringifyPretty({ format: OBJECT_FORMAT, version: OBJECT_VERSION, id, name, description, entities })
}

export function objectRoot(doc: Pick<ObjectDoc, 'entities'>): Entity {
  return doc.entities.find((e) => e.parent === null) ?? doc.entities[0]!
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

export function generateObjectId(): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  let out = 'obj_'
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return out
}

/** "Wall piece (left)" -> "wall-piece-left". */
export function slugify(name: string, fallback = 'part'): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug || fallback
}

/** The `copyOf` of an entity, when it is a linked copy. */
export function copyOfEntity(entity: Pick<Entity, 'components'>): CopyOf | null {
  const value = (entity.components as Record<string, unknown>)[COPY_KEY]
  if (!value || typeof value !== 'object') return null
  const file = (value as { file?: unknown }).file
  return typeof file === 'string' && file ? (value as CopyOf) : null
}
