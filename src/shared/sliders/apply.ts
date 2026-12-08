/**
 * Resolving a slider's targets and working out what they become: pure
 * functions over the scene document, terrain descriptions and material
 * files. The editor writes the results into the real settings (one undo
 * step per gesture); the agent tool reports the resolution so a wrong
 * address is answered with what exists.
 */
import type { ParamSpec } from '../behavior'
import { setTimeOfDay } from '../look/moods'
import { FillSchema } from '../layers2d/format'
import { filterPath, type FilterDoc } from '../filters/format'
import type { MaterialFields } from '../material'
import type { Entity, SceneDoc } from '../scene'
import type { TerrainDoc } from '../terrain/format'
import {
  baseKeyFor,
  baseOf,
  ENV_PART_DEFAULTS,
  envPartDefaults,
  entityFieldSegments,
  filterFieldSegments,
  isEveryScene,
  entityHasField,
  entityValue,
  environmentValue,
  fieldInfo,
  fitValue,
  getPath,
  isSceneTarget,
  layerValue,
  matchEntities,
  materialValue,
  parseOn,
  sceneTerrainPath,
  setPath,
  splitField,
  terrainValue,
  withBase,
  withEntityValue,
  withLayerValue,
  type FieldInfo,
  type ParsedOn,
} from './address'
import type { Slider, SliderTarget, SliderValue, TargetValue } from './format'
import type { LiveNumber } from '../live-numbers/format'
import { hexToRgb, invertTargetValue, isHexColor, mapTargetValue, operandFor, rgbToHsv, scaleBrightness, scaleSaturation, shiftHue, tidyValue } from './mapping'
import { sliderRange } from './format'

export interface SliderContext {
  /** Project-relative path of the open scene (null: none). */
  scenePath: string | null
  doc: SceneDoc | null
  /** A terrain description, when loaded (null: not loaded or missing). */
  terrain(path: string): TerrainDoc | null
  /** A material file's fields, when read (null: not read yet or missing). */
  material(path: string): MaterialFields | null
  /** A behavior's parameter declaration; undefined while the project's behaviors are not known. */
  paramSpec?(behavior: string, param: string): ParamSpec | null | undefined
  /** All of a behavior's parameters (for "no such parameter" answers); undefined when the behavior is not known. */
  behaviorParams?(behavior: string): Record<string, ParamSpec> | undefined
  /** A screen filter (filters/<id>.filter.json), null when there is none. */
  filter?(id: string): FilterDoc | null
  /** The project's screen filter ids. */
  filterIds?(): string[]
  /** A live number (a value written in a code file, by its anchor); null: not there; undefined: the file is not read yet. */
  code?(file: string, anchor: string): LiveNumber | null | undefined
}

export type TargetKind = 'environment' | 'entity' | 'terrain' | 'material' | 'layer' | 'filter' | 'code'

export interface TargetMatch {
  /** What is written: entity id, terrain or material path, layer or filter id, or "" for the environment. */
  key: string
  /** Where its base is kept: `key`, or "<scene>#<key>" for every-scene targets. */
  baseKey: string
  /** Plain name for people: "Sun", "terrains/meadow.terrain.json". */
  label: string
  /** The value now (with defaults filled in). */
  value: TargetValue
  /** False when the setting is not written down (a default). */
  present: boolean
}

export interface TargetResolution {
  index: number
  kind: TargetKind | null
  on: ParsedOn | null
  segs: string[]
  info: FieldInfo | null
  /** Scene targets: the scene they are in, and whether it is the open one (they apply now). Every-scene targets: the open one. */
  scene: string | null
  inOpenScene: boolean
  /** The target applies in every scene ("*"). */
  everyScene: boolean
  /** Terrain and material targets: the file. */
  file: string | null
  matches: TargetMatch[]
  error: string | null
  /** The address is fine but matches nothing right now (a tag no object has yet). */
  soft: boolean
}

/** Starts the answer when a behavior's settings are not known yet (the tool builds the code and tries once more). */
export const BEHAVIOR_NOT_KNOWN_YET = 'Not known yet'

const ENV_PARTS = new Set(Object.keys(ENV_PART_DEFAULTS))
const PART_DEFAULTS = ENV_PART_DEFAULTS

function list(items: string[], max = 10): string {
  if (items.length === 0) return 'none'
  return items.slice(0, max).join(', ') + (items.length > max ? `, … (${items.length} in all)` : '')
}

function entityName(e: Entity): string {
  return e.name && e.name !== e.id ? `${e.name} (${e.id})` : e.id
}

function fieldHelp(kind: TargetKind, segs: string[], sample: unknown): string {
  if (kind === 'layer' && segs[0] === 'id') return 'The id of a layer cannot be driven.'
  // Walk as far as the path exists and say what is there.
  let at = sample
  let i = 0
  for (; i < segs.length; i++) {
    const next = getPath(at, [segs[i]!])
    if (next === undefined) break
    at = next
  }
  const where = segs.slice(0, i).join('.') || (kind === 'environment' ? 'the environment' : kind === 'entity' ? 'the object' : kind)
  let keys: string[] = []
  if (Array.isArray(at)) keys = at.map((item, n) => String((item as { id?: unknown })?.id ?? n))
  else if (at && typeof at === 'object') keys = Object.keys(at)
  if (kind === 'environment' && i === 0) keys = [...new Set([...keys, 'sky', 'fog', 'look', 'timeOfDay'])]
  if (kind === 'entity' && i === 0) keys = ['enabled', 'transform', ...keys]
  return `"${segs[i] ?? ''}" is not in ${where}. There: ${list(keys, 16)}.`
}

/** "speed (Run speed, number 0–20, default 6; 0 = Automatic)" for each parameter a slider can drive. */
export function describeParams(params: Record<string, ParamSpec>): string {
  const parts: string[] = []
  for (const [key, spec] of Object.entries(params)) {
    if (!['number', 'boolean', 'color', 'select'].includes(spec.type)) continue
    const bits: string[] = []
    if (spec.label && spec.label.toLowerCase() !== key.toLowerCase()) bits.push(spec.label)
    if (spec.type === 'number') {
      const range = spec.min !== undefined || spec.max !== undefined ? ` ${spec.min ?? '…'}–${spec.max ?? '…'}${spec.unit ? ' ' + spec.unit : ''}` : ''
      bits.push(`number${range}, default ${spec.default}${spec.zero ? `; 0 = ${spec.zero}` : ''}`)
    } else if (spec.type === 'select') bits.push(`one of ${spec.options.map((o) => (typeof o === 'string' ? o : o.value)).join(' | ')}`)
    else bits.push(spec.type === 'boolean' ? 'on/off' : 'color')
    if (spec.slider) bits.push(`follows the slider "${spec.slider}"`)
    parts.push(`${key} (${bits.join(', ')})`)
  }
  return parts.join('; ') || 'none a slider can drive'
}

/** Finds what a target drives now, with the current values. */
export function resolveTarget(target: SliderTarget, index: number, ctx: SliderContext): TargetResolution {
  const resolution = resolveTargetMatches(target, index, ctx)
  if (resolution.on) {
    const on = resolution.on
    for (const m of resolution.matches) m.baseKey = baseKeyFor(target, on, ctx.scenePath, m.key)
  }
  return resolution
}

function resolveTargetMatches(target: SliderTarget, index: number, ctx: SliderContext): TargetResolution {
  const out: TargetResolution = { index, kind: null, on: null, segs: [], info: null, scene: null, inOpenScene: false, everyScene: false, file: null, matches: [], error: null, soft: false }
  const parsed = parseOn(target.on)
  if (!parsed.ok) return { ...out, error: parsed.error }
  const on = parsed.on
  out.on = on
  if (isSceneTarget(on)) {
    out.everyScene = isEveryScene(target)
    out.scene = out.everyScene ? ctx.scenePath : (target.scene ?? ctx.scenePath)
    out.inOpenScene = !!ctx.doc && (!target.scene || out.everyScene || target.scene === ctx.scenePath)
    if (!out.inOpenScene) {
      out.kind = on.type === 'environment' ? 'environment' : 'entity'
      out.segs = on.type === 'environment' ? splitField(target.field) : entityFieldSegments(on, target.field)
      return out
    }
    const doc = ctx.doc!
    if (on.type === 'environment') {
      out.kind = 'environment'
      let segs = splitField(target.field)
      if (segs.length === 1 && segs[0] === 'timeOfDay') segs = ['sky', 'timeOfDay']
      out.segs = segs
      out.info = fieldInfo('environment', segs)
      const { value, present } = environmentValue(doc.environment, segs)
      if (value === undefined || !out.info) return { ...out, error: fieldHelp('environment', segs, { ...PART_DEFAULTS_ALL(), ...doc.environment }) }
      out.matches = [{ key: '', baseKey: '', label: 'Scene look', value, present }]
      return out
    }
    if (on.type === 'layer') {
      out.kind = 'layer'
      const segs = splitField(target.field)
      out.segs = segs
      const layer = doc.layers?.find((l) => l.id === on.id)
      if (!layer) {
        const ids = (doc.layers ?? []).map((l) => (l.name && l.name !== l.id ? `${l.name} (${l.id})` : l.id))
        return { ...out, error: doc.mode !== '2d' ? 'Layers are part of 2D scenes; this scene is 3D.' : ids.length ? `No layer has the id "${on.id}". Layers: ${list(ids)}.` : 'This scene has no layers yet (add one in the Layers panel).' }
      }
      out.info = fieldInfo('layer', segs)
      const { value, present } = layerValue(layer, segs)
      if (value === undefined || !out.info) return { ...out, error: fieldHelp('layer', segs, { ...layer, fill: layer.fill ?? FillSchema.parse({}) }) }
      out.matches = [{ key: layer.id, baseKey: layer.id, label: layer.name || layer.id, value, present }]
      return out
    }
    out.kind = 'entity'
    const segs = entityFieldSegments(on, target.field)
    out.segs = segs
    const entities = matchEntities(doc, on)
    if (entities.length === 0) {
      if (on.type === 'object') return { ...out, error: `No object has the id "${on.id}" in ${out.scene ?? 'the scene'}. Objects: ${list(doc.entities.map(entityName))}.` }
      if (on.type === 'tag') {
        const tags = new Set(doc.entities.flatMap((e) => ((e.components as Record<string, unknown>).tags as string[] | undefined) ?? []))
        return { ...out, soft: true, error: `No object has the tag "${on.tag}". Tags in use: ${list([...tags])}.` }
      }
      if (on.type === 'behavior') {
        const names = new Set(doc.entities.flatMap((e) => Object.keys((e.components.behaviors as Record<string, unknown> | undefined) ?? {})))
        return { ...out, soft: true, error: `No object uses the behavior "${on.name}". Behaviors in use: ${list([...names])}.` }
      }
      if (on.type === 'all') return { ...out, soft: true, error: `No object has a ${on.component}. Use all:light, all:mesh, all:sprite, all:model, all:camera, all:body or all:collider (or a custom component's key).` }
      if (on.type === 'copies') return { ...out, soft: true, error: `No object here is a copy of "${on.file}".` }
    }
    const [root, behavior, param] = segs
    const spec = root === 'behaviors' && behavior && param ? ctx.paramSpec?.(behavior, param) : undefined
    if (root === 'behaviors' && spec === null) {
      const params = ctx.behaviorParams?.(behavior!)
      return { ...out, error: `The behavior "${behavior}" has no parameter "${param}".${params ? ` Its parameters: ${describeParams(params)}.` : ''}` }
    }
    out.info = fieldInfo('entity', segs, spec)
    const problems: string[] = []
    for (const entity of entities) {
      if (!entityHasField(entity, segs)) {
        if (on.type === 'object') problems.push(root === 'behaviors' ? `${entityName(entity)} does not use the behavior "${behavior}".` : `${entityName(entity)} has no ${root}. It has: ${list(['transform', ...Object.keys(entity.components)])}.`)
        continue
      }
      const { value, present } = entityValue(entity, segs, spec)
      // A project behavior whose code has not been read yet (just written, still building): its defaults are unknown.
      if (value === undefined && root === 'behaviors' && spec === undefined && ctx.behaviorParams && !ctx.behaviorParams(behavior!)) {
        problems.push(`${BEHAVIOR_NOT_KNOWN_YET}: "${behavior}"'s settings aren't known yet (its code is still building, or did not build: check_game_code). Try again in a moment.`)
        continue
      }
      if (value === undefined || !out.info) {
        problems.push(`${entityName(entity)}: ${fieldHelp('entity', segs, { enabled: entity.enabled, transform: entity.transform, ...entity.components })}`)
        continue
      }
      out.matches.push({ key: entity.id, baseKey: entity.id, label: entity.name || entity.id, value, present })
    }
    if (out.matches.length === 0) return { ...out, error: problems[0] ?? `Nothing matched "${target.field}".` }
    return out
  }
  if (on.type === 'terrain') {
    out.kind = 'terrain'
    const path = on.path ?? sceneTerrainPath(ctx.doc)
    if (!path) return { ...out, error: 'The open scene has no terrain. Name a terrain file: "terrain:terrains/<name>.terrain.json".' }
    out.file = path
    const segs = splitField(target.field)
    out.segs = segs
    const doc = ctx.terrain(path)
    if (!doc) return { ...out, error: `The terrain "${path}" is not loaded or does not exist.` }
    out.info = fieldInfo('terrain', segs)
    const { value, present } = terrainValue(doc, segs)
    if (value === undefined || !out.info) return { ...out, error: fieldHelp('terrain', segs, doc) }
    out.matches = [{ key: path, baseKey: path, label: path, value, present }]
    return out
  }
  if (on.type === 'code') {
    out.kind = 'code'
    out.file = on.file
    out.segs = [target.field]
    const n = ctx.code?.(on.file, target.field)
    if (n === undefined) return { ...out, soft: true, error: `${on.file} is not read yet.` }
    if (!n) return { ...out, error: `${on.file} has no value "${target.field}" (the code changed since the slider was made). Make the slider again from the value.` }
    if (n.kind === 'text') return { ...out, error: `"${n.label}" is text; sliders drive numbers, switches and colors.` }
    out.info = n.kind === 'number' ? { type: 'number' } : { type: n.kind === 'color' ? 'color' : 'boolean' }
    out.matches = [{ key: n.id, baseKey: n.id, label: `${n.label} (${on.file}:${n.line})`, value: n.value, present: true }]
    return out
  }
  if (on.type === 'filter') {
    out.kind = 'filter'
    const segs = filterFieldSegments(target.field)
    out.segs = segs
    out.file = filterPath(on.id)
    const doc = ctx.filter?.(on.id) ?? null
    if (!doc) return { ...out, error: `There is no screen filter "${on.id}" (${filterPath(on.id)}). Filters: ${list(ctx.filterIds?.() ?? [])}.` }
    const label = doc.label ?? on.id
    if (segs.length === 1 && segs[0] === 'enabled') {
      out.info = { type: 'boolean' }
      out.matches = [{ key: on.id, baseKey: on.id, label, value: doc.enabled, present: true }]
      return out
    }
    const u = segs.length === 2 && segs[0] === 'uniforms' ? doc.uniforms[segs[1]!] : undefined
    if (!u) return { ...out, error: `"${target.field}" is not in the filter "${on.id}". Fields: enabled, ${Object.keys(doc.uniforms).map((n) => `uniforms.${n}`).join(', ') || '(no uniforms)'}.` }
    out.info = u.type === 'number' ? { type: 'number', ...(u.min !== undefined ? { min: u.min } : {}), ...(u.max !== undefined ? { max: u.max } : {}) } : { type: u.type === 'color' ? 'color' : 'boolean' }
    out.matches = [{ key: on.id, baseKey: on.id, label: u.label ? `${label} ${u.label.toLowerCase()}` : label, value: u.value, present: true }]
    return out
  }
  // material
  out.kind = 'material'
  const path = (on as { path: string }).path
  out.file = path
  const segs = splitField(target.field)
  out.segs = segs
  const fields = ctx.material(path)
  if (!fields) return { ...out, error: `The material file "${path}" was not found (or is not valid).` }
  out.info = fieldInfo('material', segs)
  const { value, present } = materialValue(fields, segs)
  if (value === undefined || !out.info) return { ...out, error: `"${segs.join('.')}" is not a material field. Fields: color, roughness, metalness, emissive, emissiveIntensity, opacity, normalScale, alphaCutoff, tileSize.` }
  out.matches = [{ key: path, baseKey: path, label: path, value, present }]
  return out
}

const PART_DEFAULTS_ALL = envPartDefaults

/** What the setting is when it is not written down (for "was not set" bases). */
function fallbackOf(resolution: TargetResolution, ctx: SliderContext, key: string): TargetValue | undefined {
  const { kind, segs } = resolution
  if (kind === 'environment') return getPath(PART_DEFAULTS_ALL(), segs) as TargetValue | undefined
  if (kind === 'layer' && segs[0] === 'fill') return getPath(FillSchema.parse({}), segs.slice(1)) as TargetValue | undefined
  if (kind === 'terrain') return segs.length === 3 && segs[0] === 'scatter' && segs[2] === 'density' ? 1 : undefined
  if (kind === 'material' && resolution.file) {
    const fields = ctx.material(resolution.file)
    return fields ? materialValue({ ...fields, [segs[0]!]: undefined } as MaterialFields, segs).value : undefined
  }
  if (kind === 'entity' && segs[0] === 'behaviors' && segs.length === 3) {
    const spec = ctx.paramSpec?.(segs[1]!, segs[2]!)
    return spec && 'default' in spec ? (spec.default as TargetValue) : undefined
  }
  void key
  return undefined
}

// --- writes ------------------------------------------------------------------------------

export interface TargetWrite {
  kind: TargetKind
  /** Entity id, terrain or material path ("" for the environment). */
  key: string
  segs: string[]
  /** undefined: remove the setting (put back a value that was never set). */
  value: TargetValue | undefined
}

export interface BaseCapture {
  target: number
  key: string
  value: TargetValue
}

export interface SliderPlan {
  writes: TargetWrite[]
  /** Bases recorded for matches that had none (store them in the slider). */
  captures: BaseCapture[]
  resolutions: TargetResolution[]
  problems: string[]
}

/**
 * What the slider's targets become at `value` (`mode: 'value'`), or back to
 * their bases (`'putBack'`). Matches without a base get the current value
 * recorded first.
 */
export function planSlider(slider: Slider, value: SliderValue, ctx: SliderContext, mode: 'value' | 'putBack' = 'value'): SliderPlan {
  const plan: SliderPlan = { writes: [], captures: [], resolutions: [], problems: [] }
  slider.targets.forEach((target, index) => {
    const resolution = resolveTarget(target, index, ctx)
    plan.resolutions.push(resolution)
    if (resolution.error) {
      plan.problems.push(`${target.on} ${target.field}: ${resolution.error}`)
      return
    }
    if (!resolution.kind || !resolution.on) return
    for (const match of resolution.matches) {
      const stored = baseOf(target, resolution.on, match.baseKey)
      let base: TargetValue
      if (stored.has) base = stored.value
      else {
        base = match.present ? match.value : null
        plan.captures.push({ target: index, key: match.baseKey, value: base })
      }
      if (mode === 'putBack') {
        if (!stored.has) continue
        const original = target.origin !== undefined ? baseOf({ base: target.origin, scene: target.scene }, resolution.on, match.baseKey) : stored
        if (!original.has) continue
        const back = original.value === null ? undefined : original.value
        plan.writes.push({ kind: resolution.kind, key: match.key, segs: resolution.segs, value: back })
        continue
      }
      const from = base ?? fallbackOf(resolution, ctx, match.key) ?? match.value
      const mapped = mapTargetValue(slider, value, target, from)
      const fitted = mapped === null ? null : fitValue(resolution.info, tidyValue(mapped))
      if (fitted === null) {
        plan.problems.push(`${target.on} ${target.field}: a ${target.map} of a ${slider.kind} slider does not fit this setting (now ${JSON.stringify(match.value)}).`)
        continue
      }
      plan.writes.push({ kind: resolution.kind, key: match.key, segs: resolution.segs, value: fitted })
    }
  })
  return plan
}

/** The slider with the captured bases stored in its targets. */
export function withCaptures(slider: Slider, captures: readonly BaseCapture[]): Slider {
  if (captures.length === 0) return slider
  const targets = slider.targets.slice()
  for (const c of captures) {
    const target = targets[c.target]
    if (!target) continue
    const parsed = parseOn(target.on)
    if (!parsed.ok) continue
    targets[c.target] = withBase(target, parsed.on, c.key, c.value)
  }
  return { ...slider, targets }
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** The scene with the environment and object writes applied (the same document when nothing changed). */
export function applyToScene(doc: SceneDoc, writes: readonly TargetWrite[]): SceneDoc {
  let next = doc
  const byEntity = new Map<string, TargetWrite[]>()
  for (const w of writes) {
    if (w.kind === 'environment') {
      const [part] = w.segs
      if (w.segs.length === 2 && part === 'sky' && w.segs[1] === 'timeOfDay' && typeof w.value === 'number') {
        if (!sameValue(next.environment.sky?.timeOfDay, w.value) || !next.environment.sky) next = setTimeOfDay(next, w.value)
        continue
      }
      const current = getPath(next.environment, w.segs)
      if (w.value === undefined) {
        if (part && ENV_PARTS.has(part) && w.segs.length >= 2) {
          if ((next.environment as Record<string, unknown>)[part] === undefined) continue
          const env = { ...next.environment } as Record<string, unknown>
          delete env[part]
          next = { ...next, environment: env as SceneDoc['environment'] }
        } else if (current !== undefined) next = { ...next, environment: setPath(next.environment, w.segs, undefined) as SceneDoc['environment'] }
        continue
      }
      if (sameValue(current, w.value)) continue
      let env = setPath(next.environment, w.segs, w.value) as Record<string, unknown>
      if (part && ENV_PARTS.has(part) && (next.environment as Record<string, unknown>)[part] === undefined) env = { ...env, [part]: { ...PART_DEFAULTS[part]!(), ...(env[part] as object) } }
      next = { ...next, environment: env as SceneDoc['environment'] }
      continue
    }
    if (w.kind === 'layer') {
      const layers = next.layers
      const i = layers?.findIndex((l) => l.id === w.key) ?? -1
      if (!layers || i < 0) continue
      const layer = layers[i]!
      const current = getPath(layer, w.segs)
      if (w.value === undefined ? current === undefined && !(w.segs[0] === 'fill' && layer.fill) : sameValue(current, w.value)) continue
      const changed = withLayerValue(layer, w.segs, w.value)
      if (changed === layer) continue
      const copy = layers.slice()
      copy[i] = changed
      next = { ...next, layers: copy }
      continue
    }
    if (w.kind !== 'entity') continue
    const list = byEntity.get(w.key) ?? []
    list.push(w)
    byEntity.set(w.key, list)
  }
  if (byEntity.size) {
    let changed = false
    const entities = next.entities.map((entity) => {
      const list = byEntity.get(entity.id)
      if (!list) return entity
      let e = entity
      for (const w of list) {
        const current = w.segs[0] === 'enabled' ? e.enabled : w.segs[0] === 'transform' ? getPath(e.transform, w.segs.slice(1)) : getPath(e.components, w.segs)
        if (w.value === undefined ? current === undefined : sameValue(current, w.value)) continue
        e = withEntityValue(e, w.segs, w.value)
      }
      if (e !== entity) changed = true
      return e
    })
    if (changed) next = { ...next, entities }
  }
  return next
}

/** A terrain description with its writes applied (the same object when nothing changed). */
export function applyToTerrain(doc: TerrainDoc, path: string, writes: readonly TargetWrite[]): TerrainDoc {
  let next = doc
  for (const w of writes) {
    if (w.kind !== 'terrain' || w.key !== path) continue
    const current = getPath(next, w.segs)
    if (w.value === undefined ? current === undefined : sameValue(current, w.value)) continue
    next = setPath(next, w.segs, w.value) as TerrainDoc
  }
  return next
}

/** A screen filter with its writes applied (the same object when nothing changed). */
export function applyToFilter(doc: FilterDoc, id: string, writes: readonly TargetWrite[]): FilterDoc {
  let next = doc
  for (const w of writes) {
    if (w.kind !== 'filter' || w.key !== id || w.value === undefined) continue
    if (w.segs.length === 1 && w.segs[0] === 'enabled') {
      if (typeof w.value === 'boolean' && next.enabled !== w.value) next = { ...next, enabled: w.value }
      continue
    }
    const name = w.segs[0] === 'uniforms' ? w.segs[1] : undefined
    const u = name ? next.uniforms[name] : undefined
    if (!name || !u || sameValue(u.value, w.value)) continue
    if (typeof w.value !== 'number' && typeof w.value !== 'boolean' && typeof w.value !== 'string') continue
    next = { ...next, uniforms: { ...next.uniforms, [name]: { ...u, value: w.value } } }
  }
  return next
}

/** Material fields with their writes applied (the same object when nothing changed). */
export function applyToMaterial(fields: MaterialFields, path: string, writes: readonly TargetWrite[]): MaterialFields {
  let next = fields
  for (const w of writes) {
    if (w.kind !== 'material' || w.key !== path) continue
    const current = getPath(next, w.segs)
    if (w.value === undefined ? current === undefined : sameValue(current, w.value)) continue
    next = setPath(next, w.segs, w.value) as MaterialFields
  }
  return next
}

/** One line per target for people and the agent: what it drives now. */
export function describeResolution(r: TargetResolution, target: SliderTarget): string {
  const head = `${target.on} ${target.field} (${target.map})${r.everyScene ? ' [every scene]' : ''}`
  if (r.error) return `${head}: ${r.soft ? 'matches nothing yet' : 'ERROR'}: ${r.error}`
  if (r.on && isSceneTarget(r.on) && !r.inOpenScene) return `${head}: in ${r.scene} (not open; applied when the slider moves)`
  const shown = r.matches.slice(0, 6).map((m) => `${m.label} = ${JSON.stringify(m.value)}`)
  return `${head}: ${r.matches.length} match${r.matches.length === 1 ? '' : 'es'}: ${shown.join('; ')}${r.matches.length > 6 ? '; …' : ''}`
}

// --- hand edits ----------------------------------------------------------------------------

/** Float noise rounded away from an offset (14 - 14.3 is -0.3, not -0.30000000000000071). */
function tidyValueOf(v: TargetValue): TargetValue {
  return typeof v === 'number' ? tidyNumber(v) : Array.isArray(v) ? v.map(tidyNumber) : v
}

function nearlyEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
  if (isHexColor(a) && isHexColor(b)) {
    const x = hexToRgb(a)
    const y = hexToRgb(b)
    return x.every((v, i) => Math.abs(v - y[i]!) <= 2.5 / 255)
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => nearlyEqual(v, b[i]))
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

export interface Anchor {
  target: SliderTarget
  /** False when the setting keeps the hand-set value now but jumps when the slider next moves (no way to keep it). */
  exact: boolean
  /** The slider moves here (the hand-set value, as a position), with its range widened to `range` when it was outside. */
  value?: number
  range?: [number, number]
}

/**
 * A "set" (or "blend") target whose matches all have the same value again, on a slider that drives
 * only this: the slider moves to that value (widening its range when needed) and the target keeps
 * (or gets back) its own mapping, so the panel's number is the real value. Null when it can't.
 */
function moveSliderTo(slider: Slider, target: SliderTarget, resolution: TargetResolution): Anchor | null {
  const map = target.map === 'add' ? target.from : target.map
  if (slider.kind !== 'number' || slider.targets.length !== 1 || (map !== 'set' && map !== 'blend')) return null
  if (slider.toggle && !slider.toggle.on) return null
  const values = resolution.matches.map((m) => m.value)
  const v = values[0]
  if (typeof v !== 'number' || !values.every((x) => typeof x === 'number' && nearlyEqual(x, v))) return null
  const restored = target.from ? unmixedTarget(target) : target
  const at = invertTargetValue(slider, restored, null, v)
  if (at === null || !Number.isFinite(at)) return null
  const [min, max] = sliderRange(slider)
  const outside = at < min || at > max
  // With "to", the range is part of the mapping: widening it would move every other position.
  if (outside && restored.to) return null
  const range: [number, number] = [Math.min(min, at), Math.max(max, at)]
  const check = mapTargetValue({ ...slider, min: range[0], max: range[1] }, at, restored, v)
  if (typeof check !== 'number' || !nearlyEqual(check, v)) return null
  return { target: restored, exact: true, value: tidyNumber(at), ...(outside ? { range } : {}) }
}

/**
 * A target a hand edit turned from "set"/"blend" into "add" (`from`), back to its own mapping: typing a
 * value into a mixed slider sets them all to it. "Put back" keeps restoring what was there before the
 * slider took over. Other targets come back as they are.
 */
export function unmixedTarget(target: SliderTarget): SliderTarget {
  if (!target.from) return target
  const { from, origin, base, ...rest } = target
  const back = origin ?? base
  return { ...rest, map: from, ...(back !== undefined ? { base: back } : {}) }
}

/** Rounds away float noise (0.30000000000000004). */
function tidyNumber(v: number): number {
  return Number.parseFloat(v.toPrecision(12))
}

/**
 * A setting a slider drives was changed by hand (or by the AI editing the
 * setting itself). The target is re-anchored so that the slider, where it is
 * now, gives what was set by hand, and keeps working from there:
 *   multiply, add, hue turn, saturation, brightness: that match's base is recomputed;
 *   set and blend (numbers): become "add" from each match's current value, keeping their range;
 *   hue (colors): becomes "hue turn" from the current colors when they all have color;
 * colors set by a color slider and on/off or list settings cannot be kept: the
 * next move sets them again (`exact: false`). Null when nothing was edited.
 */
export function anchorTarget(slider: Slider, value: SliderValue, target: SliderTarget, resolution: TargetResolution, ctx: SliderContext): Anchor | null {
  if (resolution.error || !resolution.on || !resolution.kind) return null
  const on = resolution.on
  const expected = new Map<string, TargetValue>()
  for (const m of resolution.matches) {
    const stored = baseOf(target, on, m.baseKey)
    const base = stored.has && stored.value !== null ? stored.value : (stored.has ? (fallbackOf(resolution, ctx, m.key) ?? m.value) : null)
    if (base === null) continue // Not applied to this one yet: nothing to compare with.
    const mapped = mapTargetValue(slider, value, target, base)
    expected.set(m.baseKey, mapped === null ? null : fitValue(resolution.info, tidyValue(mapped)))
  }
  const edited = resolution.matches.filter((m) => expected.has(m.baseKey) && expected.get(m.baseKey) !== null && !nearlyEqual(m.value, expected.get(m.baseKey)))
  if (!edited.length) return null
  const op = operandFor(slider, value, target)
  // The values from before the slider took over stay what "Put back" restores.
  const keep = (t: SliderTarget): SliderTarget => (target.origin === undefined && target.base !== undefined ? { ...t, origin: target.base } : t)
  const withBases = (t: SliderTarget, bases: [string, TargetValue][]) => keep(bases.reduce((acc, [key, b]) => withBase(acc, on, key, b), t))
  const numeric = edited.every((m) => typeof m.value === 'number' || (Array.isArray(m.value) && m.value.every((v) => typeof v === 'number')))
  const sub = (v: TargetValue, o: number): TargetValue => (Array.isArray(v) ? v.map((x) => x - o) : typeof v === 'number' ? v - o : v)
  if (numeric && typeof op === 'number') {
    if (target.map === 'multiply') {
      if (op === 0) return { target: withBases(target, edited.map((m) => [m.baseKey, m.value])), exact: false }
      return { target: withBases(target, edited.map((m) => [m.baseKey, Array.isArray(m.value) ? m.value.map((x) => x / op) : (m.value as number) / op])), exact: true }
    }
    // All the same value (the reviewer typed 9 into a run speed of 14): the slider moves there and stays "set".
    const moved = target.map === 'set' || target.map === 'blend' || target.from ? moveSliderTo(slider, target, resolution) : null
    if (moved) return moved
    if (target.map === 'add') return { target: withBases(target, edited.map((m) => [m.baseKey, tidyValueOf(sub(m.value, op))])), exact: true }
    if (target.map === 'set' || target.map === 'blend') {
      // They differ now: each moves from its own value by how far the slider moves (the range stays
      // the same); `from` keeps what it was, so the panel shows the slider as mixed and a later edit
      // that makes them all the same again gives the mapping back.
      const next: SliderTarget = { ...target, map: 'add', from: target.map }
      return { target: withBases(next, resolution.matches.map((m) => [m.baseKey, tidyValueOf(sub(m.value, op))])), exact: true }
    }
    return null
  }
  const colors = edited.every((m) => isHexColor(m.value))
  if (colors && typeof op === 'number') {
    switch (target.map) {
      case 'hueShift':
        return { target: withBases(target, edited.map((m) => [m.baseKey, shiftHue(m.value as string, -op)])), exact: true }
      case 'saturation':
        return op > 0 ? { target: withBases(target, edited.map((m) => [m.baseKey, scaleSaturation(m.value as string, 1 / op)])), exact: true } : null
      case 'brightness':
      case 'multiply':
        return op > 0 ? { target: withBases(target, edited.map((m) => [m.baseKey, scaleBrightness(m.value as string, 1 / op)])), exact: true } : null
      case 'hue': {
        const allColored = resolution.matches.every((m) => isHexColor(m.value) && rgbToHsv(hexToRgb(m.value))[1] > 0.05)
        if (allColored) {
          const next: SliderTarget = { ...target, map: 'hueShift', amount: undefined }
          return { target: withBases(next, resolution.matches.map((m) => [m.baseKey, shiftHue(m.value as string, -op)])), exact: true }
        }
        // Gray: its brightness is kept, the slider gives it its hue again when it moves.
        return { target: withBases(target, edited.map((m) => [m.baseKey, m.value])), exact: false }
      }
    }
  }
  return { target, exact: false }
}
