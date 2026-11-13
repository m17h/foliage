/**
 * Play controller: builds the project's game code (through the main
 * process), hosts the running game and implements the actions of the play
 * store. See `controller.ts`.
 */
import { bindPlayController } from '@/store/play'
import { startController } from './controller'

export { GameView } from './GameView'

let stopCurrent: (() => void) | null = null

/** Starts the play controller. Call once at startup; returns a function that stops it. */
export function startPlay(): () => void {
  stopCurrent?.()
  const controller = startController()
  bindPlayController(controller.actions)
  const stop = () => {
    if (stopCurrent !== stop) return
    stopCurrent = null
    bindPlayController(null)
    controller.stop()
  }
  stopCurrent = stop
  return stop
}
