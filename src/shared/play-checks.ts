/** Editable Play checks. Bounded, data-only steps shared by the editor and its tools. */
import { z } from 'zod'
import { GAME_INPUT_LIMITS, KEY_CODE_PATTERN, WATCH_LIMITS } from './engine-rpc'
import { ID_PATTERN, splitItemRef } from './game-data/format'

export const CHECK_LIMITS = {
  name: 80,
  steps: GAME_INPUT_LIMITS.maxSteps,
  maxKeys: GAME_INPUT_LIMITS.maxKeys,
  minKeyMs: 50,
  maxStepMs: GAME_INPUT_LIMITS.maxStepMs,
  maxTotalMs: 60_000,
} as const

const label = z.string().trim().min(1).max(WATCH_LIMITS.length)
const ms = z.number().int().positive().max(CHECK_LIMITS.maxStepMs)
const step = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('keys'),
    keys: z.array(z.string().regex(KEY_CODE_PATTERN)).min(1).max(CHECK_LIMITS.maxKeys)
      .refine((keys) => new Set(keys).size === keys.length, 'Choose each key only once.'),
    ms,
    join: z.boolean().optional(),
  }),
  z.strictObject({ kind: z.literal('wait'), ms }),
  z.strictObject({ kind: z.literal('reopen') }),
  z.strictObject({ kind: z.literal('saved'), present: z.boolean() }),
  z.strictObject({ kind: z.literal('object'), id: label, enabled: z.boolean() }),
  z.strictObject({
    kind: z.literal('scene'),
    path: z.string().trim().max(500).refine((path) => path.endsWith('.scene.json') &&
      !/[\\:\x00-\x1f]/.test(path) && path.split('/').every((p) => p && !p.startsWith('.')), 'Choose a scene in the project.'),
  }),
  z.strictObject({ kind: z.literal('score'), value: z.number().finite() }),
  z.strictObject({ kind: z.literal('event'), name: label }),
  z.strictObject({ kind: z.literal('health'), id: label, value: z.number().finite().nonnegative() }),
  z.strictObject({ kind: z.literal('counter'), name: label, value: z.number().finite().nonnegative() }),
  z.strictObject({
    kind: z.literal('item'),
    inventory: z.string().trim().regex(ID_PATTERN),
    item: label.refine((ref) => {
      const { table, id } = splitItemRef(ref)
      return ID_PATTERN.test(table) && ID_PATTERN.test(id)
    }),
    owner: label.regex(/^[^\x00-\x1f]+$/).optional(),
    value: z.number().int().nonnegative(),
  }),
])

const check = z.strictObject({
  name: z.string().trim().min(1).max(CHECK_LIMITS.name),
  /** Saved keyboard replays share a seed in the disposable check frame. */
  seed: z.number().int().min(0).max(0xffffffff).optional(),
  clock: z.literal('fixed').optional(),
  speed: z.union([z.literal(1), z.literal(1.5), z.literal(2)]).optional(),
  steps: z.array(step).min(1).max(CHECK_LIMITS.steps),
})

export type CheckStep = z.infer<typeof step>
export type PlayCheck = z.infer<typeof check>
/** Zero-based step in the check, or -1 for a result outside a step. */
export type CheckResult = { ok: boolean; message: string; step: number }

export function parsePlayCheck(input: unknown): { ok: true; check: PlayCheck } | { ok: false; error: string } {
  const result = check.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]!
    const [field, index, key] = issue.path
    if (field === 'seed') return { ok: false, error: 'Use a whole replay seed between 0 and 4294967295.' }
    if (field === 'speed') return { ok: false, error: 'Choose a playback speed of 1×, 1.5× or 2×.' }
    if (field === 'name') return { ok: false, error: `Give the check a name up to ${CHECK_LIMITS.name} characters long.` }
    if (field === 'steps' && typeof index !== 'number') return { ok: false, error: `Use between 1 and ${CHECK_LIMITS.steps} steps.` }
    if (typeof index === 'number') {
      const detail = key === 'keys' ? `Choose 1 to ${CHECK_LIMITS.maxKeys} different key codes, such as KeyW or Enter.`
        : key === 'ms' ? `Use whole milliseconds up to ${CHECK_LIMITS.maxStepMs}. Hold keys for at least ${CHECK_LIMITS.minKeyMs} ms.`
        : key === 'id' ? 'Choose an object.'
        : key === 'inventory' ? 'Choose an inventory from Data.'
        : key === 'item' ? 'Choose a Data item, such as items/potion.'
        : key === 'owner' ? 'Enter an inventory owner, such as player.'
        : key === 'name' ? 'Enter a name.'
        : key === 'path' ? 'Choose a scene in the project.'
        : key === 'value' ? 'Enter a valid number.'
        : 'Check the step type and fields.'
      return { ok: false, error: `Step ${index + 1}. ${detail}` }
    }
    return { ok: false, error: 'Expected a check with a name and steps.' }
  }
  const fixed = result.data.clock === 'fixed'
  if (fixed && result.data.seed === undefined) return { ok: false, error: 'A fixed-clock recording needs a replay seed.' }
  const min = fixed ? 16 : CHECK_LIMITS.minKeyMs
  const short = result.data.steps.findIndex(s => s.kind === 'keys' && s.ms < min)
  if (short !== -1) return { ok: false, error: `Step ${short + 1}: Hold keys for at least ${min} ms.` }
  const total = result.data.steps.reduce((n, s) => n + ('ms' in s ? s.ms : 0), 0)
  if (total > CHECK_LIMITS.maxTotalMs) return { ok: false, error: 'Keep the combined waits and key presses within one minute.' }
  return { ok: true, check: result.data }
}
