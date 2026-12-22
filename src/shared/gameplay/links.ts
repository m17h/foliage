/**
 * Links between objects, without code: an object's `links` component is a
 * list of "when this object does X, do Y (to that object)". Events come from
 * its behaviors (`events` in their definition: a lever's "on", a door's
 * "opened", Health's "defeated"); actions are what the target's behaviors
 * offer (`actions`: "open", "toggle", "healFull") or one of the game actions
 * below, which need no target.
 *
 *   "links": [
 *     { "when": "on", "do": "open", "target": "gate" },
 *     { "when": "entered", "do": "message", "value": "The old mill" },
 *     { "when": "defeated", "do": "give", "value": "coins 5" }
 *   ]
 */
import { z } from 'zod'

export const LINKS_KEY = 'links'

export const LinkSchema = z.object({
  /** Event of this object ("on", "opened", "entered", "defeated", "choice-1"...). */
  when: z.string().min(1).max(40),
  /** What happens: an action of the target's behaviors ("open") or a game action ("message"). */
  do: z.string().min(1).max(40),
  /** Object id to act on ("self", "player", or empty for game actions). */
  target: z.string().max(200).nullable().optional(),
  /** The action's value: a message, a sound, an amount... */
  value: z.union([z.string().max(2000), z.number(), z.boolean()]).optional(),
})
export type Link = z.infer<typeof LinkSchema>

export const LinksSchema = z.array(LinkSchema).max(500)

/** Actions every link can do without a behavior (no target needed except enable/disable/remove). */
export const GAME_ACTIONS = [
  { name: 'message', label: 'Show a message', value: 'Message' },
  { name: 'sound', label: 'Play a sound', value: 'Sound' },
  { name: 'effect', label: 'Play an effect', value: 'Effect' },
  { name: 'spawn', label: 'Spawn a reusable object', value: 'Object' },
  { name: 'scene', label: 'Go to a scene', value: 'Scene' },
  { name: 'slider', label: 'Set a slider', value: 'Slider = value' },
  { name: 'give', label: 'Give the player', value: 'What (e.g. "coins 5")' },
  { name: 'checkpoint', label: 'Set the checkpoint here' },
  { name: 'enable', label: 'Turn on', target: true },
  { name: 'disable', label: 'Turn off', target: true },
  { name: 'destroy', label: 'Remove', target: true },
] as const

/** Plain words for a list of problems in a `links` value (empty when fine), for file checks. */
export function checkLinks(value: unknown): string[] {
  const parsed = LinksSchema.safeParse(value)
  if (parsed.success) return []
  return parsed.error.issues.slice(0, 4).map((i) => `links.${i.path.map(String).join('.')}: ${i.message}`)
}
