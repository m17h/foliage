/**
 * The engine's menus and the keys games pause with.
 *
 * GameRules' pause menu opens on the `pause` action (Escape, a controller's
 * Start). A game whose own code reads that action or those keys pauses its
 * own way, so the menu (on "Automatic") stays out of its way: the input
 * notices code asking about them (InputState.readsPauseKeys); the engine's
 * menus read keys through `menuPressed`, which doesn't count.
 */
import type { Game } from '../api'

interface MenuInput {
  menu?<T>(read: () => T): T
  readsPauseKeys?: boolean
}

/**
 * A button (an action or a key code) pressed this frame, read the way the engine's menus read it.
 * An action the project's controls don't have (a game that removed "pause") is simply never pressed.
 */
export function menuPressed(game: Game, name: string): boolean {
  const input = game.input as typeof game.input & MenuInput & { controlsDoc?: { actions: { id: string }[] } }
  if (/^[a-z]/.test(name) && input.controlsDoc && !input.controlsDoc.actions.some((a) => a.id === name)) return false
  return input.menu ? input.menu(() => input.pressed(name)) : input.pressed(name)
}

/** The game's own code reads the pause action, Escape or a controller's Start (it pauses its own way). */
export function gameReadsPause(game: Game): boolean {
  return (game.input as typeof game.input & MenuInput).readsPauseKeys === true
}

const focusHandlers = new WeakMap<object, () => void>()

/** What to do when the game's window loses focus (an exported game; Play in the editor never says so). One per game: the scene's GameRules. */
export function onFocusLost(game: Game, handler: (() => void) | null): void {
  if (handler) focusHandlers.set(game, handler)
  else focusHandlers.delete(game)
}

/** The game's window lost focus or was hidden (the runtime calls this). */
export function focusLost(game: Game): void {
  focusHandlers.get(game)?.()
}
