/**
 * Starting a level over and going on to the next one: what the game rules
 * (GameRules), an exit that "Ends the level", a Teleport to another scene and
 * Health's "Restarts the scene" all use, so a restart always resets the same
 * things. The scene is built again from its file (enemies, pickups, chests
 * and doors as they were), and the run's own state goes back to how it was
 * when the scene started: the inventory (no "10 / 20" coins after a restart),
 * the checkpoint of this scene, what was done in it, the HUD's remembered
 * totals, the game speed. Each change fades out and in (gameplay/progress.ts).
 */
import type { Game } from '../api'
import { carryLives, loopRules, rewindLevel } from './kit'
import { changeScene, forgetLevel } from './progress'
import { arriveAt } from './travel'
import { gameplayUI } from './ui'

export interface RestartOptions {
  /** A new game: lives start full again (game over, "Play again"). Default: the lives left carry over. */
  fresh?: boolean
}

/** Starts the running scene over (see the file's header). */
export function restartLevel(game: Game, options: RestartOptions = {}): Promise<void> {
  const lives = options.fresh ? null : (loopRules(game)?.livesLeft() ?? null)
  return changeScene(game, game.scenePath, () => {
    rewindLevel(game)
    forgetLevel(game)
    carryLives(game, lives)
    game.time.scale = 1
    gameplayUI(game).newTry()
  })
}

/** Goes on to another scene (the next level), keeping what was collected and the lives left. */
export function goToLevel(game: Game, scene: string): Promise<void> {
  const lives = loopRules(game)?.livesLeft() ?? null
  return changeScene(game, scene, () => {
    carryLives(game, lives)
    game.time.scale = 1
    gameplayUI(game).newTry()
  })
}

/** Takes the player to another scene (a Teleport, a door between scenes), arriving at an object there (name or id; empty: where it starts the player). */
export function travelTo(game: Game, scene: string, arrive = ''): Promise<void> {
  const lives = loopRules(game)?.livesLeft() ?? null
  return changeScene(game, scene, () => {
    arriveAt(game, arrive)
    carryLives(game, lives)
    game.time.scale = 1
    gameplayUI(game).newTry()
  })
}
