/**
 * Behaviors: game mechanics written as code (by an agent) and attached to
 * entities. Each behavior declares its tunable parameters so the editor can
 * show it as a card with plain controls; the user never has to read the code.
 *
 * The runtime evaluates the project's behavior modules and reports this
 * metadata to the editor. It comes from project code, so the editor treats it
 * as untrusted and validates it with the schemas below.
 */
import { z } from 'zod'
import { Vec3Schema } from './scene'
import { checkListSpec, listParamShape, resolveList } from './param-list'

const common = {
  /** Shown instead of the parameter key. */
  label: z.string().max(80).optional(),
  /** One plain sentence explaining what the parameter does. */
  description: z.string().max(400).optional(),
  /** Parameters with the same group are shown together under that heading. */
  group: z.string().max(60).optional(),
  /** Id of a project slider (sliders.json) this parameter follows: while it exists, its value is the parameter's. */
  slider: z.string().max(40).optional(),
  /** Shown on the card only while other parameters have one of these values ('*': a value that is not one of its options, as a transition's own picture). */
  when: z.record(z.string().max(60), z.array(z.union([z.string(), z.boolean(), z.number()])).max(200)).optional(),
}

const hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)

/** Parts an entity parameter's picker can be limited to (`pick`). */
export const ENTITY_PICKS = ['path', 'camera', 'light', 'model', 'sprite', 'mesh', 'body', 'collider', 'sequence'] as const
const selectOption = z.union([z.string(), z.object({ value: z.string(), label: z.string().max(80) })])

export const ParamSpecSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('number'),
    default: z.number(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    /** Short unit shown after the value, e.g. "m/s" or "°". */
    unit: z.string().max(12).optional(),
    /** What a value of 0 means when the behavior works it out itself (shown instead of 0), e.g. "Automatic". */
    zero: z.string().max(40).optional(),
    ...common,
  }),
  z.object({ type: z.literal('boolean'), default: z.boolean(), ...common }),
  z.object({ type: z.literal('string'), default: z.string(), multiline: z.boolean().optional(), ...common }),
  /** `picker: 'transition'`: the card shows scene transitions as moving pictures (renderer/transitions); its value may also be a picture's path or the name of one drawn by code. */
  z.object({ type: z.literal('select'), default: z.string(), options: z.array(selectOption).min(1).max(1000), picker: z.enum(['transition']).optional(), ...common }),
  z.object({ type: z.literal('color'), default: hex, ...common }),
  z.object({ type: z.literal('vec3'), default: Vec3Schema, ...common }),
  /** Reference to another entity in the scene, stored as its id. */
  z.object({
    type: z.literal('entity'),
    default: z.string().nullable(),
    /**
     * What an empty value means when the behavior finds the entity itself:
     * the first entity with one of these behaviors, else with this tag, else
     * with this component. The editor shows it as "Automatic" with that
     * entity's name. Omitted: empty means none.
     */
    auto: z
      .object({
        behaviors: z.array(z.string().max(80)).max(8).optional(),
        tag: z.string().max(60).optional(),
        component: z.enum(['camera', 'light', 'model', 'sprite', 'mesh', 'body', 'collider']).optional(),
      })
      .optional(),
    /** The picker offers only objects with this part (a route: "path"); the chosen one always shows. */
    pick: z.enum(ENTITY_PICKS).optional(),
    ...common,
  }),
  /** A keyboard key or mouse button, stored as a `KeyboardEvent.code` ("Space", "KeyE") or "Mouse0".."Mouse2". Prefer `action`. */
  z.object({ type: z.literal('key'), default: z.string(), ...common }),
  /** One of the project's input actions (see controls.ts), stored as its id, e.g. "jump". */
  z.object({ type: z.literal('action'), default: z.string(), kind: z.enum(['button', 'direction', 'amount']).optional(), ...common }),
  /** A reusable object of the project, stored as its path ("assets/objects/enemy.object.json"); spawn it with `game.spawn(params.x)`. Empty: none. */
  z.object({ type: z.literal('object'), default: z.string(), ...common }),
  /** A sound ("builtin:coin", a .sound.json or an audio file path; empty: none): `game.sound.play(params.x)`. The user picks it from a list. */
  z.object({ type: z.literal('sound'), default: z.string(), ...common }),
  /**
   * A particle effect: a built-in ("dust-puff" or "builtin:dust-puff"), a project `.effect.json` path, or empty
   * for none: `game.effects.spawn(params.x, position)`. The user picks it from the effect picker (moving
   * pictures, the project's own effects, "Make my own from this").
   */
  z.object({ type: z.literal('effect'), default: z.string(), ...common }),
  /**
   * Game data (data/*.data.json, data/*.inventory.json), picked from a list with pictures: `of` 'row'
   * ("table/id": `game.data.item(params.x)`; `table` limits it to one table), 'table' (its id) or
   * 'inventory' (a kind's id). Empty: none.
   */
  z.object({ type: z.literal('data'), default: z.string(), of: z.enum(['row', 'table', 'inventory']).optional(), table: z.string().max(64).optional(), ...common }),
  /** Several values (`item`) or a table of records (`fields`), edited on the card (param-list.ts). */
  z.object({ ...listParamShape, ...common }).superRefine(checkListSpec),
])
export type ParamSpec = z.infer<typeof ParamSpecSchema>
export type ParamType = ParamSpec['type']

/** Stored value of a parameter of each type, as written into scene files. */
export interface ParamValueByType {
  number: number
  boolean: boolean
  string: string
  select: string
  color: string
  vec3: [number, number, number]
  entity: string | null
  key: string
  action: string
  object: string
  sound: string
  effect: string
  data: string
  /** Items of the item type, or records `{ field: value }` (see param-list.ts). */
  list: unknown[]
}

/** An event or action a behavior offers to links: its name in code and how the card says it. */
export const LinkPointSchema = z.object({
  name: z.string().min(1).max(40),
  label: z.string().max(80).optional(),
  /** Actions: what `value` means for it ("Message", "Amount"), when it takes one. */
  value: z.string().max(40).optional(),
})
export type LinkPoint = z.infer<typeof LinkPointSchema>

export const BehaviorInfoSchema = z.object({
  /** Unique name, PascalCase by convention. This is the key stored in scene files. */
  name: z.string().min(1).max(80),
  /** Plain-language summary of what the behavior does, shown on its card. */
  description: z.string().max(600).default(''),
  /** Tunable parameters, in display order. */
  params: z.record(z.string().min(1).max(60), ParamSpecSchema).default({}),
  /** Project-relative path of the file that defines it. */
  source: z.string().default(''),
  /**
   * Built-in parts the behavior needs on its entity (e.g. `collider: {}` or
   * `body: { kind: 'kinematic' }`). Adding the behavior in the editor adds the
   * missing ones with these settings, in the same undo step.
   */
  needs: z
    .object({
      body: z.record(z.string(), z.unknown()).optional(),
      collider: z.record(z.string(), z.unknown()).optional(),
      /** Other behaviors that come with it (Enemy brings Health). */
      behaviors: z.array(z.string().min(1).max(80)).max(40).optional(),
    })
    .default({}),
  /** Where the inspector's Add list puts it: Characters, Enemies, Things, Rules, HUD (else with the project's own). */
  category: z.string().max(40).optional(),
  /** Things that happen to it that other objects can be linked to ("pulled", "opened", "defeated"). */
  events: z.array(LinkPointSchema).max(200).optional(),
  /** Things it can be told to do by a link ("open", "toggle", "heal"). */
  actions: z.array(LinkPointSchema).max(200).optional(),
})
export type BehaviorInfo = z.infer<typeof BehaviorInfoSchema>

/**
 * Value a parameter takes for an entity: the stored override when it is valid
 * for the spec, otherwise the spec's default. Never throws.
 */
export function resolveParam(spec: ParamSpec, stored: unknown): ParamValueByType[ParamType] {
  // Lists always resolve item by item (a default's records get their missing fields).
  if (spec.type === 'list') return resolveList(spec, stored)
  if (stored === undefined) return spec.default
  switch (spec.type) {
    case 'number': {
      if (typeof stored !== 'number' || !Number.isFinite(stored)) return spec.default
      let value = stored
      if (spec.min !== undefined) value = Math.max(spec.min, value)
      if (spec.max !== undefined) value = Math.min(spec.max, value)
      return value
    }
    case 'boolean':
      return typeof stored === 'boolean' ? stored : spec.default
    case 'string':
    case 'key':
    case 'action':
    case 'object':
    case 'sound':
    case 'effect':
    case 'data':
      return typeof stored === 'string' ? stored : spec.default
    case 'select': {
      const values = spec.options.map((option) => (typeof option === 'string' ? option : option.value))
      return typeof stored === 'string' && (values.includes(stored) || (spec.picker === 'transition' && !!stored.trim())) ? stored : spec.default
    }
    case 'color':
      return typeof stored === 'string' && hex.safeParse(stored).success ? stored : spec.default
    case 'vec3': {
      const parsed = Vec3Schema.safeParse(stored)
      return parsed.success && parsed.data.every(Number.isFinite) ? parsed.data : spec.default
    }
    case 'entity':
      return stored === null || (typeof stored === 'string' && stored.length > 0) ? stored : spec.default
  }
}

/** All parameter values for one attached behavior: defaults overlaid with the stored overrides. */
export function resolveParams(info: BehaviorInfo, stored: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, spec] of Object.entries(info.params)) out[key] = resolveParam(spec, stored?.[key])
  return out
}

/** Entity parameter rule for an empty value (see `auto` on entity params). */
export type EntityAuto = NonNullable<Extract<ParamSpec, { type: 'entity' }>['auto']>

/**
 * The entity an empty entity parameter stands for, as its behavior finds it
 * when the game runs: first with one of `auto.behaviors` (in that order),
 * then with `auto.tag`, then with `auto.component`. The asking entity itself
 * is never the answer. Null when nothing matches (or there is no rule).
 */
export function resolveAutoEntity<E extends { id: string; components: Record<string, unknown> }>(
  auto: EntityAuto | undefined,
  entities: readonly E[],
  self?: string,
): E | null {
  if (!auto) return null
  const others = entities.filter((e) => e.id !== self)
  for (const name of auto.behaviors ?? []) {
    const hit = others.find((e) => !!(e.components.behaviors as Record<string, unknown> | undefined)?.[name])
    if (hit) return hit
  }
  if (auto.tag) {
    const hit = others.find((e) => Array.isArray(e.components.tags) && (e.components.tags as unknown[]).includes(auto.tag))
    if (hit) return hit
  }
  if (auto.component) {
    const hit = others.find((e) => !!e.components[auto.component!])
    if (hit) return hit
  }
  return null
}
