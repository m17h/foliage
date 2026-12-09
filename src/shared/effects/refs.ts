/**
 * How settings name an effect. Behaviors' effect settings (`type: 'effect'`)
 * and game code (`game.effects.spawn`) take a built-in by its bare id
 * ("dust-puff"), as `builtin:<id>`, or a project `*.effect.json` path; empty
 * means none. These turn any of them into the one form the editor and the
 * effect files use, and into words for the inspector.
 */
import { BUILTIN_EFFECT_PREFIX, isBuiltinEffect } from './format'
import { builtinEffect } from './library'

/** "dust-puff" -> "builtin:dust-puff"; `builtin:` refs and paths stay as they are; empty stays empty. */
export function effectRefOf(value: string): string {
  if (!value) return ''
  if (isBuiltinEffect(value) || value.includes('/') || value.endsWith('.json')) return value
  return `${BUILTIN_EFFECT_PREFIX}${value}`
}

/** Whether two settings name the same effect ("dust-puff" and "builtin:dust-puff" do). */
export function sameEffect(a: string, b: string): boolean {
  return effectRefOf(a) === effectRefOf(b)
}

/** The effect's name for people: a built-in's own name ("Dust puff"), a project effect's file name ("my-dust-puff"). */
export function effectDisplayName(value: string): string {
  const ref = effectRefOf(value)
  if (!ref) return 'None'
  if (isBuiltinEffect(ref)) return builtinEffect(ref.slice(BUILTIN_EFFECT_PREFIX.length))?.name ?? ref.slice(BUILTIN_EFFECT_PREFIX.length)
  return ref.split('/').pop()?.replace(/\.effect\.json$/i, '') ?? ref
}
