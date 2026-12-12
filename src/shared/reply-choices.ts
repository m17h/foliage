/** Selective review acts only on independent existing properties of the open
 * scene. No file references, identity, hierarchy, creation or removal. */
import { same } from './experiments/merge'
import { validateScene, type Entity, type SceneDoc } from './scene'
import type { ReplyFile, ReplyField } from './reply-review'

type Value = number | boolean | string | number[]
export interface ReplyChoice {
  id: string
  path: string[]
  original: Value
  expected: Value
}

const triple = (x: unknown) => Array.isArray(x) && x.length === 3 && x.every(Number.isFinite)
const color = (x: unknown) => typeof x === 'string' && /^#[a-f0-9]{6}$/i.test(x)
const plain = (x: unknown) => typeof x === 'string' && x.length <= 150 && !!x.trim()
const scalar = (x: unknown) => typeof x === 'boolean' || Number.isFinite(x)
function eligible(path: string[], a: unknown, b: unknown) {
  if (!path.length || typeof a !== typeof b || path.some(k => !k || k.length > 100 || Object.hasOwn(Object.prototype, k))) return false
  const [key, component, property] = path
  if (path.length === 1) return key === 'name' ? plain(a) && plain(b) : key === 'enabled' && typeof a === 'boolean'
  if (key === 'transform') return path.length === 2 && ['position', 'rotation', 'scale'].includes(component!) && triple(a) && triple(b)
  if (key !== 'components') return false
  if (component === 'behaviors') return path.length === 4 && scalar(a) && scalar(b)
  if (path.length !== 3 || !['light', 'mesh', 'sprite', 'camera'].includes(component!)) return false
  if (property === 'color' || property === 'tint') return color(a) && color(b)
  return scalar(a) && scalar(b) && !['near', 'far', 'frame', 'index', 'layer', 'order'].includes(property!)
}

export function choiceFor(id: string, path: string[], a: unknown, b: unknown): ReplyChoice | undefined {
  if (!id || id.length > 160 || !eligible(path, a, b) || same(a, b)) return undefined
  return { id, path, original: a as Value, expected: b as Value }
}

/** Recheck the choices against the actual saved editor document. Build one
 * immutable history entry, or none if even one selected value is out of date. */
export function previewChoices(doc: SceneDoc, file: ReplyFile, fields: ReadonlySet<ReplyField>): SceneDoc | null {
  if (!fields.size || !file.revision || file.conflict || file.change !== 'changed') return null
  const replacements = new Map<string, Entity>()
  const objects = new Map(doc.entities.map(entity => [entity.id, entity]))
  let found = 0
  for (const part of file.parts) {
    for (const field of part.fields) {
      if (!fields.has(field)) continue
      const c = field.choice
      if (part.kind !== 'object' || part.change !== 'changed' || field.current !== undefined || !c ||
        c.id !== part.key || !choiceFor(c.id, c.path, c.original, c.expected)) return null
      const object = objects.get(c.id)
      if (!object) return null
      let copy = replacements.get(c.id)
      if (!copy) {
        copy = structuredClone(object)
        replacements.set(c.id, copy)
      }
      let target = copy as unknown as Record<string, unknown>
      for (const key of c.path.slice(0, -1)) {
        const child = target[key]
        if (!Object.hasOwn(target, key) || !child || typeof child !== 'object' || Array.isArray(child)) return null
        target = child as Record<string, unknown>
      }
      const last = c.path.at(-1)!
      if (!Object.hasOwn(target, last) || !same(target[last], c.expected)) return null
      target[last] = structuredClone(c.original)
      found++
    }
  }
  if (found !== fields.size) return null
  const next = { ...doc, entities: doc.entities.map(e => replacements.get(e.id) ?? e) }
  return validateScene(next).ok ? next : null
}
