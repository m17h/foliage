/**
 * Pure rules behind the behavior cards in the inspector: display names,
 * parameter grouping, the value shown for a parameter (stored override or
 * the default from code), how edits are written back (an edit equal to the
 * default removes the override so scene files stay minimal), multi-selection
 * merging and the card's state when the behavior's code is not available.
 *
 * No React, no stores: everything here is unit tested.
 */
import { resolveParam } from '@shared/behavior'
import { normalizeListValue } from '@shared/param-list'
import type { BehaviorInfo, ParamSpec } from '@shared/behavior'
import { BodyComponentSchema, ColliderComponentSchema } from '@shared/scene'
import type { BehaviorsComponent, Entity } from '@shared/scene'
import type { EntityPatch } from '@shared/scene-ops'
import { newBehaviorSettings } from '@shared/gameplay/kit-defaults'
import type { BuildStatus } from '@/store/play'

export type Overrides = Record<string, unknown>

// --- names ---------------------------------------------------------------------

function words(key: string): string[] {
  return key
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

const isAcronym = (word: string) => word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word)

/** Engine behaviors whose card says something other than their name. */
const BEHAVIOR_TITLES: Readonly<Record<string, string>> = { UiScreen: 'Screen' }

/** `PlayerController` → "Player Controller", `HUDManager` → "HUD Manager". */
export function humanizeBehaviorName(name: string): string {
  if (Object.hasOwn(BEHAVIOR_TITLES, name)) return BEHAVIOR_TITLES[name]!
  const parts = words(name)
  if (!parts.length) return name
  return parts.map((w) => (isAcronym(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ')
}

/** `jumpHeight` → "Jump height", `maxHP` → "Max HP", `move_speed` → "Move speed". */
export function humanizeParamKey(key: string): string {
  const parts = words(key)
  if (!parts.length) return key
  return parts
    .map((w, i) => {
      if (isAcronym(w)) return w
      const lower = w.toLowerCase()
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower
    })
    .join(' ')
}

export function paramLabel(key: string, spec: ParamSpec): string {
  return spec.label?.trim() || humanizeParamKey(key)
}

/** Select option values and labels; plain string options are shown with a capital first letter. */
export function selectOptions(spec: Extract<ParamSpec, { type: 'select' }>): { value: string; label: string }[] {
  return spec.options.map((option) =>
    typeof option === 'string'
      ? { value: option, label: option.charAt(0).toUpperCase() + option.slice(1) }
      : { value: option.value, label: option.label },
  )
}

// --- numbers -------------------------------------------------------------------------

/** A sensible step when the code does not declare one: whole numbers for wide integer ranges, else ~1/100 of the range. */
export function defaultStep(spec: Extract<ParamSpec, { type: 'number' }>): number {
  if (spec.step) return spec.step
  const ints = [spec.default, spec.min ?? 0, spec.max ?? 0].every(Number.isInteger)
  if (spec.min !== undefined && spec.max !== undefined) {
    const range = spec.max - spec.min
    if (ints && range >= 10) return 1
    const raw = range / 100
    if (raw <= 0) return 0.01
    const magnitude = 10 ** Math.floor(Math.log10(raw))
    return [1, 2, 5, 10].map((m) => m * magnitude).find((step) => step >= raw - 1e-12) ?? magnitude
  }
  return ints ? 1 : 0.1
}

/** Unit as shown after a value: "°", "%" and "×" stick to the number, words get a space ("5 m/s"). */
export function unitSuffix(unit: string | undefined): string | undefined {
  if (!unit) return undefined
  return /^[°%×]/.test(unit) ? unit : ` ${unit}`
}

// --- grouping ------------------------------------------------------------------------

export interface ParamGroup {
  /** Heading, or null for parameters without a group (always shown first). */
  title: string | null
  keys: string[]
}

/** Parameters without a group first, then each group in the order its first parameter is declared. */
export function groupParams(params: Record<string, ParamSpec>): ParamGroup[] {
  const ungrouped: string[] = []
  const groups = new Map<string, string[]>()
  for (const [key, spec] of Object.entries(params)) {
    const title = spec.group?.trim()
    if (!title) {
      ungrouped.push(key)
      continue
    }
    const list = groups.get(title)
    if (list) list.push(key)
    else groups.set(title, [key])
  }
  const out: ParamGroup[] = []
  if (ungrouped.length) out.push({ title: null, keys: ungrouped })
  for (const [title, keys] of groups) out.push({ title, keys })
  return firstView(out)
}

/** Groups named "More: Fighting" are shown inside the card's one More, under their own heading. */
export const MORE_PREFIX = 'More: '

export function isMoreGroup(title: string | null): boolean {
  return title === 'More' || (!!title && title.startsWith(MORE_PREFIX))
}

/** The heading of a group inside More ("Fighting"), or null for the plain More group. */
export function moreHeading(title: string | null): string | null {
  return title && title.startsWith(MORE_PREFIX) ? title.slice(MORE_PREFIX.length).trim() || null : null
}

/**
 * A parameter's `when`: it is shown only while the other parameters it names
 * have one of the listed values (hidden ones keep their value). Unknown names
 * are ignored.
 */
export function paramShown(spec: ParamSpec, params: Record<string, ParamSpec>, overrides: Overrides | undefined): boolean {
  const when = spec.when
  if (!when) return true
  for (const [key, values] of Object.entries(when)) {
    const other = params[key]
    if (!other) continue
    const value = resolveParam(other, overrides?.[key])
    const list = values as readonly unknown[]
    // '*': a value of the project's own, not one of the options (a transition's picture).
    const own = other.type === 'select' && list.includes('*') && !selectOptions(other).some((o) => o.value === value)
    if (!own && !list.includes(value)) return false
  }
  return true
}

/** How many settings a card shows before More when its code does not say (the app's rule: the two or three people change most). */
export const FIRST_VIEW = 3

/**
 * A card whose code names no "More" group and has more than four settings
 * shows the first three (declared first: what matters most) and puts the rest
 * of its ungrouped settings in More. Groups the code names stay as they are.
 */
export function firstView(groups: ParamGroup[]): ParamGroup[] {
  if (groups.some((g) => g.title === 'More')) return groups
  const ungrouped = groups.find((g) => g.title === null)
  if (!ungrouped || ungrouped.keys.length <= FIRST_VIEW + 1) return groups
  return [{ title: null, keys: ungrouped.keys.slice(0, FIRST_VIEW) }, ...groups.filter((g) => g !== ungrouped), { title: 'More', keys: ungrouped.keys.slice(FIRST_VIEW) }]
}

// --- values ----------------------------------------------------------------------------

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]))
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual((a as Overrides)[k], (b as Overrides)[k]))
  }
  return false
}

/** Own property only: keys such as "constructor" must never read the prototype. */
export function storedValue(overrides: Overrides | undefined, key: string): unknown {
  return overrides && Object.hasOwn(overrides, key) ? overrides[key] : undefined
}

export function isOverridden(overrides: Overrides | undefined, key: string): boolean {
  return !!overrides && Object.hasOwn(overrides, key)
}

/** The value a parameter has on one entity: its stored override when valid, else the default. */
export function paramValue(spec: ParamSpec, overrides: Overrides | undefined, key: string): unknown {
  return resolveParam(spec, storedValue(overrides, key))
}

/** Coerces an edited value to what the spec accepts (numbers clamped); null if it cannot be stored. */
export function normalizeParamValue(spec: ParamSpec, value: unknown): unknown | null {
  switch (spec.type) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null
      let n = value
      if (spec.min !== undefined) n = Math.max(spec.min, n)
      if (spec.max !== undefined) n = Math.min(spec.max, n)
      return n
    }
    case 'vec3':
      return Array.isArray(value) && value.length === 3 && value.every((v) => typeof v === 'number' && Number.isFinite(v))
        ? [value[0], value[1], value[2]]
        : null
    case 'entity':
      return value === null || (typeof value === 'string' && value.length > 0) ? value : null
    case 'list':
      // Items resolved (numbers clamped, missing fields filled); rows keep keys the code no longer declares.
      return Array.isArray(value) ? normalizeListValue(spec, value) : null
    default: {
      // Validate through the shared resolver: an invalid value resolves to the default.
      const resolved = resolveParam(spec, value)
      return deepEqual(resolved, value) ? value : null
    }
  }
}

/**
 * Overrides after setting `key` to `value`. A value equal to the default
 * removes the override, so later changes to the default in code still apply.
 * Returns null when nothing changes (or the value is invalid).
 */
export function writeParam(overrides: Overrides | undefined, key: string, spec: ParamSpec, value: unknown): Overrides | null {
  const normalized = normalizeParamValue(spec, value)
  if (normalized === null && !(spec.type === 'entity' && value === null)) return null
  const current = overrides ?? {}
  const had = Object.hasOwn(current, key)
  // A list's default may leave record fields out: compare with it as read.
  if (deepEqual(normalized, spec.type === 'list' ? resolveParam(spec, undefined) : spec.default)) {
    if (!had) return null
    const next: Overrides = {}
    for (const k of Object.keys(current)) if (k !== key) next[k] = current[k]
    return next
  }
  if (had && deepEqual(current[key], normalized)) return null
  return { ...current, [key]: normalized }
}

/** Overrides with the given keys removed (null if none of them were set). */
export function removeKeys(overrides: Overrides | undefined, keys: readonly string[]): Overrides | null {
  if (!overrides) return null
  const drop = new Set(keys)
  if (!Object.keys(overrides).some((k) => drop.has(k))) return null
  const next: Overrides = {}
  for (const k of Object.keys(overrides)) if (!drop.has(k)) next[k] = overrides[k]
  return next
}

/** Stored keys the behavior's code no longer declares (kept until the user removes them). */
export function unusedKeys(info: BehaviorInfo, overrides: Overrides | undefined): string[] {
  if (!overrides) return []
  return Object.keys(overrides).filter((k) => !Object.hasOwn(info.params, k))
}

// --- multi-selection ------------------------------------------------------------------

export interface MergedParam {
  /** Value shown: the primary entity's (last selected). */
  value: unknown
  /** Entities disagree. */
  mixed: boolean
  /** Vectors: which axes disagree. */
  mixedAxes: [boolean, boolean, boolean] | null
  /** At least one entity stores its own value. */
  overridden: boolean
}

export function mergeParam(spec: ParamSpec, key: string, overridesList: readonly (Overrides | undefined)[]): MergedParam {
  const values = overridesList.map((o) => paramValue(spec, o, key))
  const value = values.length ? values[values.length - 1] : spec.default
  const mixed = values.some((v) => !deepEqual(v, value))
  let mixedAxes: MergedParam['mixedAxes'] = null
  if (spec.type === 'vec3') {
    const primary = value as number[]
    mixedAxes = [0, 1, 2].map((axis) => values.some((v) => (v as number[])[axis] !== primary[axis])) as [boolean, boolean, boolean]
  }
  return { value, mixed, mixedAxes, overridden: overridesList.some((o) => isOverridden(o, key)) }
}

export interface BehaviorLayout {
  /** Behaviors attached to every selected entity, in the primary entity's order. */
  shared: string[]
  /** How many behavior names only some of the selected entities have. */
  unshared: number
}

export function behaviorLayout(list: readonly (BehaviorsComponent | undefined)[]): BehaviorLayout {
  if (!list.length) return { shared: [], unshared: 0 }
  const sets = list.map((b) => new Set(b ? Object.keys(b) : []))
  const all = new Set(sets.flatMap((s) => [...s]))
  const primary = list[list.length - 1]
  const shared = (primary ? Object.keys(primary) : []).filter((name) => sets.every((s) => s.has(name)))
  return { shared, unshared: all.size - shared.length }
}

/** Project behaviors that can still be added: not attached to every selected entity. */
export function addableBehaviors(behaviors: readonly BehaviorInfo[], list: readonly (BehaviorsComponent | undefined)[]): BehaviorInfo[] {
  return behaviors.filter((info) => !list.length || list.some((b) => !b || !Object.hasOwn(b, info.name)))
}

// --- card state ---------------------------------------------------------------------------

export type CardState = 'ready' | 'loading' | 'broken' | 'missing'

/**
 * Why a card can or cannot show its controls:
 *   loading  the behavior list has not arrived yet or a build is running
 *   broken   the code does not build right now, so the behavior may exist but cannot be read
 *   missing  the code builds and has no behavior with this name
 */
export function cardState(info: BehaviorInfo | undefined, loaded: boolean, buildStatus: BuildStatus): CardState {
  if (info) return 'ready'
  if (!loaded || buildStatus === 'building') return 'loading'
  if (buildStatus === 'failed') return 'broken'
  return 'missing'
}

// --- entity patches ----------------------------------------------------------------------------

function behaviorsOf(entity: Entity): BehaviorsComponent | undefined {
  return entity.components.behaviors
}

function withBehaviors(next: BehaviorsComponent): EntityPatch {
  return { components: { behaviors: Object.keys(next).length ? next : null } }
}

/** Replaces one behavior's overrides, keeping its position (execution order). */
function replaceOverrides(behaviors: BehaviorsComponent, name: string, overrides: Overrides): BehaviorsComponent {
  const next: BehaviorsComponent = {}
  for (const k of Object.keys(behaviors)) next[k] = k === name ? overrides : behaviors[k]!
  return next
}

export function setParamPatch(entity: Entity, name: string, key: string, spec: ParamSpec, value: unknown): EntityPatch | null {
  const behaviors = behaviorsOf(entity)
  if (!behaviors || !Object.hasOwn(behaviors, name)) return null
  const next = writeParam(behaviors[name], key, spec, value)
  return next ? withBehaviors(replaceOverrides(behaviors, name, next)) : null
}

export function removeParamsPatch(entity: Entity, name: string, keys: readonly string[]): EntityPatch | null {
  const behaviors = behaviorsOf(entity)
  if (!behaviors || !Object.hasOwn(behaviors, name)) return null
  const next = removeKeys(behaviors[name], keys)
  return next ? withBehaviors(replaceOverrides(behaviors, name, next)) : null
}

export function addBehaviorPatch(entity: Entity, name: string): EntityPatch | null {
  const behaviors = behaviorsOf(entity) ?? {}
  if (Object.hasOwn(behaviors, name)) return null
  // What a new one gets (a new enemy waits for the player at the start: gameplay/kit-defaults.ts).
  return withBehaviors({ ...behaviors, [name]: newBehaviorSettings(name) })
}

const NEED_SCHEMAS = { body: BodyComponentSchema, collider: ColliderComponentSchema } as const

/**
 * Adds a behavior and the built-in parts it declares it needs (`needs`)
 * that the entity lacks, as one patch (one undo step). Parts the entity
 * already has are left as they are; settings that don't fit the schema fall
 * back to the defaults.
 */
export function addBehaviorWithNeedsPatch(entity: Entity, name: string, info: Pick<BehaviorInfo, 'needs'> | undefined): EntityPatch | null {
  let patch = addBehaviorPatch(entity, name)
  if (!patch) return null
  // Behaviors it brings along (Enemy brings Health), after it.
  for (const other of info?.needs?.behaviors ?? []) {
    const current = (patch.components?.behaviors ?? {}) as BehaviorsComponent
    if (!Object.hasOwn(current, other) && !Object.hasOwn(entity.components.behaviors ?? {}, other)) patch = withBehaviors({ ...current, [other]: {} })
  }
  const extra: Record<string, unknown> = {}
  for (const key of ['body', 'collider'] as const) {
    const wanted = info?.needs?.[key]
    if (!wanted || entity.components[key]) continue
    const parsed = NEED_SCHEMAS[key].safeParse(wanted)
    extra[key] = parsed.success ? parsed.data : NEED_SCHEMAS[key].parse({})
  }
  return Object.keys(extra).length ? { ...patch, components: { ...patch.components, ...extra } } : patch
}

/** Which of a behavior's declared needs an entity is missing ("Physics", "Collision"), for telling the user. */
export function missingNeeds(entity: Entity, info: Pick<BehaviorInfo, 'needs'> | undefined): ('body' | 'collider')[] {
  return (['body', 'collider'] as const).filter((key) => !!info?.needs?.[key] && !entity.components[key])
}

/** Removing the last behavior removes the `behaviors` component itself. */
export function removeBehaviorPatch(entity: Entity, name: string): EntityPatch | null {
  const behaviors = behaviorsOf(entity)
  if (!behaviors || !Object.hasOwn(behaviors, name)) return null
  const next: BehaviorsComponent = {}
  for (const k of Object.keys(behaviors)) if (k !== name) next[k] = behaviors[k]!
  return withBehaviors(next)
}

/** Moves a behavior one place earlier (-1) or later (+1) in execution order. */
export function moveBehaviorPatch(entity: Entity, name: string, direction: -1 | 1): EntityPatch | null {
  const behaviors = behaviorsOf(entity)
  if (!behaviors || !Object.hasOwn(behaviors, name)) return null
  const keys = Object.keys(behaviors)
  const from = keys.indexOf(name)
  const to = from + direction
  if (to < 0 || to >= keys.length) return null
  keys.splice(from, 1)
  keys.splice(to, 0, name)
  const next: BehaviorsComponent = {}
  for (const k of keys) next[k] = behaviors[k]!
  return withBehaviors(next)
}

/** Short, readable rendering of a stored value ("12.5", "On", "#ff8800", "1, 2, 3"). */
export function formatStoredValue(value: unknown): string {
  if (value === null) return 'None'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000)
  if (typeof value === 'string') return value === '' ? '(empty)' : value
  if (Array.isArray(value) && value.every((v) => typeof v === 'number')) return value.map((v) => formatStoredValue(v)).join(', ')
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
