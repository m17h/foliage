/**
 * Starting a level over and going on to the next one: what the game rules
 * (GameRules), an exit that "Ends the level" and Health's "Restarts the
 * scene" all use, so a restart always resets the same things. The scene is
 * built again from its file (enemies, pickups, chests and doors as they
 * were), and the run's own state goes back to how it was when the scene
 * started: the inventory (no "10 / 20" coins after a restart), the
 * checkpoint of this scene, the HUD's remembered totals, the game speed.
 */
import type { Game } from '../api'
import { carryLives, loopRules, rewindLevel } from './kit'
import { gameplayUI } from './ui'

export interface RestartOptions {
  /** A new game: lives start full again (game over, "Play again"). Default: the lives left carry over. */
  fresh?: boolean
}

/** Starts the running scene over (see the file's header). */
export function restartLevel(game: Game, options: RestartOptions = {}): Promise<void> {
  rewindLevel(game)
  carryLives(game, options.fresh ? null : (loopRules(game)?.livesLeft() ?? null))
  game.time.scale = 1
  gameplayUI(game).newTry()
  return game.loadScene(game.scenePath)
}

/** Goes on to another scene (the next level), keeping what was collected and the lives left. */
export function goToLevel(game: Game, scene: string): Promise<void> {
  carryLives(game, loopRules(game)?.livesLeft() ?? null)
  game.time.scale = 1
  gameplayUI(game).newTry()
  return game.loadScene(scene.endsWith('.scene.json') ? scene : `${scene}.scene.json`)
}
