/**
 * A sequence property's value on a scene object (the document, not the
 * running game): read to key "what you see" and to know what an object had
 * before a preview; written to show a preview without touching the
 * document (renderer/sequences/preview.ts builds a shown copy of the scene).
 *
 * Opacity of a mesh or a model has no field in the scene (only sprites
 * have one), so the preview sets it on the drawn object instead
 * (`needsDirect`).
 */
import type { Transform } from '../scene'
import { PROPERTY_INFO, type SequenceProperty } from './format'
import { fullValue, type FullValue, type Vec3 } from './evaluate'

type Components = Record<string, unknown>
/** What these need of a scene object (an `Entity`). */
export interface SceneObject {
  transform: Transform
  enabled: boolean
  components: object
}
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

/** The value an object has for a property in the scene document (undefined: it has nothing to change). */
export function entityValue(entity: SceneObject, property: SequenceProperty): FullValue | undefined {
  const c = entity.components as Components
  const sprite = obj(c.sprite)
  const mesh = obj(c.mesh)
  const model = obj(c.model)
  const light = obj(c.light)
  switch (property) {
    case 'position':
      return [...entity.transform.position] as Vec3
    case 'rotation':
      return [...entity.transform.rotation] as Vec3
    case 'scale':
      return [...entity.transform.scale] as Vec3
    case 'visible':
      return entity.enabled
    case 'opacity':
      if (sprite) return typeof sprite.opacity === 'number' ? sprite.opacity : 1
      return mesh || model ? 1 : undefined
    case 'color': {
      const holder = sprite ?? mesh ?? model
      if (!holder) return undefined
      return fullValue({ property }, typeof holder.color === 'string' ? holder.color : mesh && !sprite ? '#b9bec9' : '#ffffff')
    }
    case 'dissolve': {
      if (!sprite) return undefined
      const d = obj(sprite.dissolve)
      return d && typeof d.amount === 'number' ? d.amount : 0
    }
    case 'light.intensity':
      return light ? (typeof light.intensity === 'number' ? light.intensity : 1) : undefined
    case 'light.color':
      return light ? fullValue({ property }, typeof light.color === 'string' ? light.color : '#ffffff') : undefined
    default:
      return undefined
  }
}

/** Values that differ only by rounding are the same (a drag that ended where it began). */
export function sameValue(a: FullValue | undefined, b: FullValue | undefined): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => Math.abs(x - (b[i] as number)) < 1e-6)
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase()
  return false
}

/** True when the preview has to set this on the drawn object (no scene field holds it). */
export function needsDirect(entity: Pick<SceneObject, 'components'>, property: SequenceProperty): boolean {
  const c = entity.components as Components
  return property === 'opacity' && !c.sprite && !!(c.mesh || c.model)
}

/** A copy of the object showing `value` for a property (the same object when nothing changes). */
export function withValue<E extends SceneObject>(entity: E, property: SequenceProperty, value: FullValue): E {
  const c = entity.components as Components
  const round = (v: number) => Math.round(v * 1e6) / 1e6
  switch (property) {
    case 'position':
    case 'rotation':
    case 'scale': {
      const v = (value as Vec3).map(round) as Vec3
      return { ...entity, transform: { ...entity.transform, [property]: v } }
    }
    case 'visible':
      return entity.enabled === value ? entity : { ...entity, enabled: value as boolean }
    case 'opacity': {
      const sprite = obj(c.sprite)
      if (!sprite) return entity
      return { ...entity, components: { ...c, sprite: { ...sprite, opacity: Math.min(1, Math.max(0, value as number)) } } }
    }
    case 'color': {
      const key = c.sprite ? 'sprite' : c.mesh ? 'mesh' : c.model ? 'model' : null
      if (!key) return entity
      return { ...entity, components: { ...c, [key]: { ...obj(c[key])!, color: value as string } } }
    }
    case 'dissolve': {
      const sprite = obj(c.sprite)
      if (!sprite) return entity
      const amount = Math.min(1, Math.max(0, value as number))
      return { ...entity, components: { ...c, sprite: { ...sprite, dissolve: { ...(obj(sprite.dissolve) ?? {}), amount } } } }
    }
    case 'light.intensity':
    case 'light.color': {
      const light = obj(c.light)
      if (!light) return entity
      const field = property === 'light.intensity' ? 'intensity' : 'color'
      return { ...entity, components: { ...c, light: { ...light, [field]: field === 'intensity' ? Math.max(0, value as number) : value } } }
    }
    default:
      return entity
  }
}

/** Properties an object can be keyed for, in the timeline's order. */
export function keyableProperties(entity: Pick<SceneObject, 'components'>, mode: '2d' | '3d'): SequenceProperty[] {
  const c = entity.components as Components
  const out: SequenceProperty[] = ['position', 'rotation', 'scale', 'visible']
  if (c.sprite || c.mesh || c.model) out.push('color', 'opacity')
  if (c.sprite) out.push('dissolve')
  if (c.light) out.push('light.intensity', 'light.color')
  if (c.sprite || c.model) out.push('animation')
  out.push('sound')
  void mode
  return out.filter((p) => PROPERTY_INFO[p].target !== 'none')
}
