/**
 * The character animator's description: which clips mean what for one
 * character model. It lives next to the model as `<model>.animator.json`
 * (`assets/knight.glb` -> `assets/knight.animator.json`) and holds only what
 * someone chose differently from the automatic assignment (assign.ts); a
 * character without the file gets a complete set from its clips.
 *
 *   {
 *     "format": "foliage.animator",
 *     "clips": { "attack": ["Sword_Regular_A", "Sword_Regular_B"], "idle": "Idle_Loop", "roll": "" },
 *     "actions": { "attack": { "body": "upper" }, "wave": { "clips": "Wave", "body": "upper" } },
 *     "events": { "Sword_Regular_A": { "hit": 0.25 } },
 *     "speeds": { "run": 5.5 },
 *     "fade": 0.2
 *   }
 *
 * "" turns a situation off. Names that are not situations are actions of
 * your own (`animator.do('wave')`).
 */
import { z } from 'zod'
import { formatField } from '../naming'

export const ANIMATOR_SUFFIX = '.animator.json'
export const ANIMATOR_FORMAT = 'foliage.animator'

/** The situations a character animator knows, in the order the editor lists them. */
export const SITUATIONS = [
  { id: 'idle', label: 'Standing', kind: 'move', first: true },
  { id: 'walk', label: 'Walking', kind: 'move', first: true },
  { id: 'run', label: 'Running', kind: 'move', first: true },
  { id: 'sprint', label: 'Sprinting', kind: 'move', first: false },
  { id: 'jump', label: 'Jumping', kind: 'air', first: true },
  { id: 'fall', label: 'Falling', kind: 'air', first: false },
  { id: 'land', label: 'Landing', kind: 'air', first: false },
  { id: 'attack', label: 'Attacking', kind: 'action', first: true },
  { id: 'hit', label: 'Getting hit', kind: 'reaction', first: true },
  { id: 'death', label: 'Dying', kind: 'reaction', first: false },
  { id: 'roll', label: 'Dodging', kind: 'action', first: false },
  { id: 'crouch', label: 'Crouching', kind: 'move', first: false },
  { id: 'sneak', label: 'Sneaking', kind: 'move', first: false },
  { id: 'cast', label: 'Casting', kind: 'action', first: false },
  { id: 'interact', label: 'Using things', kind: 'action', first: false },
  { id: 'swimIdle', label: 'Floating', kind: 'move', first: false },
  { id: 'swim', label: 'Swimming', kind: 'move', first: false },
  { id: 'walkBack', label: 'Walking backward', kind: 'move', first: false },
  { id: 'strafeLeft', label: 'Stepping left', kind: 'move', first: false },
  { id: 'strafeRight', label: 'Stepping right', kind: 'move', first: false },
] as const

export type SituationId = (typeof SITUATIONS)[number]['id']
export const SITUATION_IDS = SITUATIONS.map((s) => s.id) as readonly SituationId[]
export const isSituation = (id: string): id is SituationId => (SITUATION_IDS as readonly string[]).includes(id)

/** Situations that are actions or reactions (one-shots started by `do`, `hit`, `die`). */
export const ACTION_SITUATIONS: readonly SituationId[] = ['attack', 'roll', 'cast', 'interact']

const clipList = z.union([z.string().max(200), z.array(z.string().min(1).max(200)).max(12)])

export const ActionSettingsSchema = z
  .object({
    /** Clips of a custom action (situations use `clips`). Several: played in turn (a combo). */
    clips: clipList.optional(),
    /** Where it plays: 'auto' (upper body while moving, whole body standing still), 'upper' or 'full'. */
    body: z.enum(['auto', 'upper', 'full']).optional(),
    /** The character can't steer while it plays (rolls, heavy attacks). */
    lock: z.boolean().optional(),
    /** Higher interrupts lower (attack 2, roll 3, heavy hit 4, death 9). */
    priority: z.number().int().min(0).max(9).optional(),
    /** Playback speed. */
    speed: z.number().min(0.05).max(10).optional(),
    /** Move with the clip's own root motion instead of the controller (rolls, lunges, climbs). */
    rootMotion: z.boolean().optional(),
  })
  .strict()
export type ActionSettings = z.infer<typeof ActionSettingsSchema>

export const AnimatorFileSchema = z
  .object({
    format: formatField(ANIMATOR_FORMAT).optional(),
    /** Situation (or custom action) -> clip name(s). "" turns a situation off. */
    clips: z.record(z.string().min(1).max(60), clipList).optional(),
    actions: z.record(z.string().min(1).max(60), ActionSettingsSchema).optional(),
    /** Clip -> event name -> seconds into the clip ("hit" replaces the automatic hit moment). */
    events: z.record(z.string().min(1).max(200), z.record(z.string().min(1).max(60), z.number().min(0).max(600))).optional(),
    /** Ground speeds in m/s the feet match for walk, run, sprint (default: measured from the clips). */
    speeds: z.object({ walk: z.number().positive().max(50).optional(), run: z.number().positive().max(50).optional(), sprint: z.number().positive().max(50).optional() }).strict().optional(),
    /** Default blend time between situations, seconds. */
    fade: z.number().min(0).max(2).optional(),
  })
  .strict()
export type AnimatorFile = z.infer<typeof AnimatorFileSchema>

export function animatorPathFor(modelPath: string): string {
  return modelPath.replace(/\.(glb|gltf)$/i, '') + ANIMATOR_SUFFIX
}

export function parseAnimatorFile(text: string): { ok: true; file: AnimatorFile } | { ok: false; error: string } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: `it is not valid JSON (${error instanceof Error ? error.message : String(error)})` }
  }
  const parsed = AnimatorFileSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: `${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid'}` }
  }
  return { ok: true, file: parsed.data }
}

/** Stable text for the file (2-space JSON, trailing newline). Empty sections are left out. */
export function animatorFileText(file: AnimatorFile): string {
  const out: Record<string, unknown> = { format: ANIMATOR_FORMAT }
  if (file.clips && Object.keys(file.clips).length) out.clips = file.clips
  if (file.actions && Object.keys(file.actions).length) out.actions = file.actions
  if (file.events && Object.keys(file.events).length) out.events = file.events
  if (file.speeds && Object.keys(file.speeds).length) out.speeds = file.speeds
  if (file.fade !== undefined) out.fade = file.fade
  return JSON.stringify(out, null, 2) + '\n'
}
