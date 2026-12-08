/**
 * Behavior definitions and the registry built from the project's modules.
 * Everything here is pure (no DOM) so it can be unit tested.
 */
import { BehaviorInfoSchema, type BehaviorInfo } from '@shared/behavior'
import type { Behavior, BehaviorConfig, BehaviorHooks, GameSetup, ParamSpecs } from './api'

const BRAND = Symbol.for('foliage.behavior')

/** Hook names a behavior's `setup` may return, in no particular order. */
export const HOOK_NAMES = [
  'start',
  'update',
  'fixedUpdate',
  'lateUpdate',
  'pausedUpdate',
  'onCollisionEnter',
  'onCollisionExit',
  'onTriggerEnter',
  'onTriggerExit',
  'destroy',
  'edited',
] as const satisfies readonly (keyof BehaviorHooks)[]
export type HookName = (typeof HOOK_NAMES)[number]

/**
 * Declares a behavior: a game mechanic attached to entities, with tunable
 * parameters the user edits as a card in the editor.
 *
 *   export default defineBehavior({
 *     name: 'Spinner',
 *     params: { speed: { type: 'number', default: 90, unit: '°/s' } },
 *     setup({ entity, params }) {
 *       return { update(dt) { entity.rotation.y += THREE.MathUtils.degToRad(params.speed) * dt } }
 *     },
 *   })
 */
export function defineBehavior<const P extends ParamSpecs = {}, I extends BehaviorHooks = BehaviorHooks>(
  config: BehaviorConfig<P, I>,
): Behavior<P, I> {
  if (!config || typeof config !== 'object') throw new TypeError('defineBehavior() needs an object: defineBehavior({ name, params, setup }).')
  if (typeof config.setup !== 'function') {
    throw new TypeError(`Behavior "${String(config.name)}" needs a setup function: defineBehavior({ name, setup({ entity, params, game }) { ... } }).`)
  }
  const params: Record<string, unknown> = {}
  for (const [key, spec] of Object.entries(config.params ?? {})) {
    // Entity parameters always default to "no entity".
    params[key] = spec && spec.type === 'entity' && !('default' in spec) ? { ...spec, default: null } : spec
  }
  const definition = {
    name: config.name,
    description: config.description ?? '',
    params: params as P,
    needs: config.needs ?? {},
    ...(config.category ? { category: config.category } : {}),
    ...(config.events ? { events: config.events } : {}),
    ...(config.actions ? { actions: config.actions } : {}),
    setup: config.setup,
    [BRAND]: true,
  }
  return Object.freeze(definition) as unknown as Behavior<P, I>
}

/** Types the optional `game.ts` entry: `export default defineGame((game) => { ... })`. */
export function defineGame(setup: GameSetup): GameSetup {
  return setup
}

export function isBehavior(value: unknown): value is Behavior {
  return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[BRAND] === true
}

/** Looks like a behavior someone forgot to wrap in defineBehavior. */
function looksLikeBehavior(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.name === 'string' && typeof v.setup === 'function'
}

export interface RegisteredBehavior {
  info: BehaviorInfo
  definition: Behavior
}

export interface RegistryProblem {
  message: string
  /** Project-relative module path. */
  file: string
  behavior?: string
}

export interface Registry {
  byName: Map<string, RegisteredBehavior>
  /** In module order, for the editor. */
  infos: BehaviorInfo[]
  problems: RegistryProblem[]
  /** Advisory notes (e.g. a module under behaviors/ without a behavior). */
  notes: RegistryProblem[]
}

function describeZodIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.length ? issue.path.map(String).join('.') : '(root)'}: ${issue.message}`)
    .join('; ')
}

/**
 * Collects behavior definitions from evaluated modules: the default export
 * and every named export created by `defineBehavior`. Invalid metadata and
 * duplicate names are reported; the first definition of a name wins.
 */
export function buildRegistry(modules: readonly { path: string; exports: Record<string, unknown> }[]): Registry {
  const byName = new Map<string, RegisteredBehavior>()
  const infos: BehaviorInfo[] = []
  const problems: RegistryProblem[] = []
  const notes: RegistryProblem[] = []

  for (const module of modules) {
    const seen = new Set<unknown>()
    let found = 0
    const entries = Object.entries(module.exports ?? {})
    for (const [exportName, value] of entries) {
      if (!isBehavior(value)) {
        if (looksLikeBehavior(value)) {
          problems.push({
            file: module.path,
            behavior: (value as { name: string }).name,
            message: `Export "${exportName}" of ${module.path} looks like a behavior but was not created with defineBehavior(). Wrap it: export default defineBehavior({ ... }).`,
          })
        }
        continue
      }
      if (seen.has(value)) continue
      seen.add(value)
      found++
      const parsed = BehaviorInfoSchema.safeParse({
        name: value.name,
        description: value.description,
        params: value.params,
        needs: value.needs,
        category: value.category,
        events: value.events,
        actions: value.actions,
        source: module.path,
      })
      if (!parsed.success) {
        problems.push({
          file: module.path,
          behavior: typeof value.name === 'string' ? value.name : undefined,
          message: `Behavior "${String(value.name)}" in ${module.path} has invalid metadata: ${describeZodIssues(parsed.error)}.`,
        })
        continue
      }
      const info = parsed.data
      const existing = byName.get(info.name)
      // An engine behavior the project has its own copy of: the project's is used, silently.
      if (existing && module.path.startsWith('engine:')) continue
      if (existing) {
        problems.push({
          file: module.path,
          behavior: info.name,
          message: `Two behaviors are named "${info.name}": in ${existing.info.source} and in ${module.path}. Names must be unique; rename one of them (the one in ${existing.info.source} is used).`,
        })
        continue
      }
      byName.set(info.name, { info, definition: value })
      infos.push(info)
    }
    if (found === 0 && entries.length > 0 && !problems.some((p) => p.file === module.path)) {
      notes.push({ file: module.path, message: `${module.path} does not export a behavior. Behavior files export defineBehavior({ ... }) as their default export.` })
    }
  }
  return { byName, infos, problems, notes }
}

// --- returned hooks ------------------------------------------------------------------

const COMMON_MISTAKES: Record<string, HookName> = {
  awake: 'start',
  init: 'start',
  onstart: 'start',
  ready: 'start',
  tick: 'update',
  onupdate: 'update',
  physicsupdate: 'fixedUpdate',
  onfixedupdate: 'fixedUpdate',
  onlateupdate: 'lateUpdate',
  ondestroy: 'destroy',
  dispose: 'destroy',
  cleanup: 'destroy',
  teardown: 'destroy',
  oncollision: 'onCollisionEnter',
  oncollisionstart: 'onCollisionEnter',
  oncollisionend: 'onCollisionExit',
  oncontact: 'onCollisionEnter',
  ontrigger: 'onTriggerEnter',
  ontriggerstart: 'onTriggerEnter',
  ontriggerend: 'onTriggerExit',
}

/** Names in a returned hooks object that are probably misspelled hooks, with the hook they likely meant. */
export function suspiciousHookNames(hooks: object): { key: string; hook: HookName }[] {
  const out: { key: string; hook: HookName }[] = []
  for (const key of Object.keys(hooks)) {
    if ((HOOK_NAMES as readonly string[]).includes(key)) continue
    if (typeof (hooks as Record<string, unknown>)[key] !== 'function') continue
    const lower = key.toLowerCase()
    const exactCase = HOOK_NAMES.find((hook) => hook.toLowerCase() === lower)
    const hook = exactCase ?? COMMON_MISTAKES[lower]
    if (hook) out.push({ key, hook })
  }
  return out
}
