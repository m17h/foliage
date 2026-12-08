/**
 * The Here view's suggestions: one-click controls for the selected object's
 * most useful settings, worked out from what it is, never from its name.
 *
 * In order: the settings its behaviors show first on their cards (the ones
 * their code declares first, or outside "More"; numbers, on/off, lists,
 * colors and short words), then its light's brightness, its color and its
 * size. Settings a control already drives, and parameters that follow a
 * control in code (`slider:`), are left out.
 */
import type { BehaviorInfo, ParamSpec } from '@shared/behavior'
import type { Entity, SceneDoc } from '@shared/scene'
import type { SlidersDoc } from '@shared/sliders/format'
import { groupParams, humanizeParamKey, isMoreGroup, paramShown } from '@/panels/inspector/behavior-model'
import { addressKeys, drivenIndex } from './driven'
import type { SettingAddress } from './actions'

export interface Suggestion {
  /** Stable key (the setting's field). */
  key: string
  /** What it is, in words ("Run speed", "Color"). */
  label: string
  /** The control it becomes, in words ("slider", "switch", "choice", "color", "text"). */
  kind: 'slider' | 'switch' | 'choice' | 'color' | 'text'
  address: SettingAddress
  /** Colors: a color control (not a hue slider). */
  options?: { hue?: boolean }
}

const MAX_PER_BEHAVIOR = 3
const MAX = 4

function kindOfSpec(spec: ParamSpec): Suggestion['kind'] | null {
  switch (spec.type) {
    case 'number':
      return 'slider'
    case 'boolean':
      return 'switch'
    case 'select':
      return spec.options.length >= 2 ? 'choice' : null
    case 'color':
      return 'color'
    case 'string':
      return spec.multiline ? null : 'text'
    default:
      return null
  }
}

/** A behavior's settings as its card shows them first (outside More), in order. */
function firstSettings(info: BehaviorInfo, overrides: Record<string, unknown> | undefined): string[] {
  const groups = groupParams(info.params)
  const out: string[] = []
  for (const g of groups) {
    if (isMoreGroup(g.title)) continue
    for (const key of g.keys) {
      const spec = info.params[key]!
      // Words in a named group are mostly animation names and the like: only plain ones from the top.
      if (spec.type === 'string' && g.title !== null) continue
      if (!paramShown(spec, info.params, overrides as never)) continue
      out.push(key)
    }
  }
  return out
}

/** Suggestions for one object (the last selected). */
export function suggestionsFor(entity: Entity, doc: SceneDoc, scenePath: string | null, behaviors: readonly BehaviorInfo[], sliders: SlidersDoc): Suggestion[] {
  const index = drivenIndex(sliders, doc, scenePath)
  const on = [`object:${entity.id}`]
  const driven = (field: string) => addressKeys(on[0]!, field, doc).some((key) => [...index.keys()].some((k) => k === key || k.startsWith(key + '.')))
  const out: Suggestion[] = []
  const add = (s: Suggestion) => {
    if (out.length >= MAX || out.some((x) => x.key === s.key) || driven(s.address.field)) return
    out.push(s)
  }
  const attached = (entity.components.behaviors as Record<string, Record<string, unknown> | undefined> | undefined) ?? {}
  for (const name of Object.keys(attached)) {
    const info = behaviors.find((b) => b.name === name)
    if (!info) continue
    let taken = 0
    for (const key of firstSettings(info, attached[name])) {
      if (taken >= MAX_PER_BEHAVIOR || out.length >= MAX) break
      const spec = info.params[key]!
      if (spec.slider) continue
      const kind = kindOfSpec(spec)
      if (!kind) continue
      const label = spec.label?.trim() || humanizeParamKey(key)
      const field = `behaviors.${name}.${key}`
      const before = out.length
      add({
        key: field,
        label,
        kind,
        address: {
          on,
          field,
          label,
          ...(spec.type === 'number' ? { ...(spec.min !== undefined ? { min: spec.min } : {}), ...(spec.max !== undefined ? { max: spec.max } : {}), ...(spec.step !== undefined ? { step: spec.step } : {}), ...(spec.unit ? { unit: spec.unit } : {}) } : {}),
        },
        ...(kind === 'color' ? { options: { hue: false } } : {}),
      })
      if (out.length > before) taken++
    }
  }
  const c = entity.components as Record<string, Record<string, unknown> | undefined>
  if (c.light && typeof c.light.intensity === 'number') add({ key: 'light.intensity', label: 'Brightness', kind: 'slider', address: { on, field: 'light.intensity', label: 'Light brightness', min: 0 } })
  const colorPart = typeof c.sprite?.color === 'string' ? 'sprite' : typeof c.mesh?.color === 'string' ? 'mesh' : typeof c.light?.color === 'string' ? 'light' : null
  if (colorPart) add({ key: `${colorPart}.color`, label: colorPart === 'light' ? 'Light color' : 'Color', kind: 'color', address: { on, field: `${colorPart}.color`, label: colorPart === 'light' ? 'Light color' : 'Color' }, options: { hue: false } })
  if (c.mesh || c.sprite || c.model) add({ key: 'transform.scale', label: 'Size', kind: 'slider', address: { on, field: 'transform.scale', label: 'Size', min: 0, max: 3, step: 0.01, unit: '×' } })
  return out
}
