/**
 * Going between scenes: a Teleport that leads to another scene remembers
 * where the player should arrive (an object of the next scene, by name or
 * id); the next scene's Teleports put the player there when it starts.
 */
import type { Game } from '../api'

const arrivals = new WeakMap<object, string>()

/** The next scene should put the player at this object (name or id). */
export function arriveAt(game: Game, target: string): void {
  if (target) arrivals.set(game, target)
  else arrivals.delete(game)
}

/** Where the player will arrive in the scene starting now, without taking it, or ''. */
export function peekArrival(game: Game): string {
  return arrivals.get(game) ?? ''
}

/** Where the player should arrive in this scene (once), or ''. */
export function takeArrival(game: Game): string {
  const t = arrivals.get(game) ?? ''
  arrivals.delete(game)
  return t
}
