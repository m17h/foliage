/**
 * Which 2D layers hold scenery, and which layer the player is on: strong signals for the editor's
 * guesses (BUILD-PLAN 4g, "Rough edges, round 2"). Art dropped on a scenery layer, or on another layer
 * than the player's, is walked past (not solid, world/placed-art.ts); in the paused game a plain
 * click goes through it (a backdrop, runtime/edit/pick.ts). Both guesses are shown with one click to
 * change them.
 */
import type { Layer2D } from './format'

/** Built-in behaviors that make an object the player. */
export const PLAYER_BEHAVIORS: ReadonlySet<string> = new Set(['PlatformerCharacter', 'TopDownCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter'])

/**
 * A layer that holds scenery by where it is: it moves at another rate than the world (parallax: far
 * hills, near leaves), or its name says background, sky, far, foreground, front or decor.
 */
export function isSceneryLayer(layer: Pick<Layer2D, 'id' | 'name' | 'parallax'> | undefined | null): boolean {
  if (!layer) return false
  if ((layer.parallax?.[0] ?? 1) !== 1 || (layer.parallax?.[1] ?? 1) !== 1) return true
  return /background|backdrop|sky|far|foreground|front|decor/i.test(`${layer.id} ${layer.name}`)
}

/** Whether an object looks like the player: one of the player behaviors, or called or tagged Player. */
export function looksLikePlayer(name: string, behaviors: readonly string[], tags: readonly unknown[] = []): boolean {
  return behaviors.some((b) => PLAYER_BEHAVIORS.has(b)) || /^player\b/i.test(name) || tags.includes('player')
}
