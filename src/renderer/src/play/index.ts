/**
 * Play controller: builds the project's game code (through the main
 * process), hosts the running game and implements the actions of the play
 * store. See `controller.ts`.
 */
import { bridge } from '@/lib/bridge'
import { bindPlayController, playStore } from '@/store/play'
import type { PlayStatus } from '@shared/play'
import { startController } from './controller'

export { GameView } from './GameView'

let stopCurrent: (() => void) | null = null

/** Starts the play controller. Call once at startup; returns a function that stops it. */
export function startPlay(): () => void {
  stopCurrent?.()
  const controller = startController()
  bindPlayController(controller.actions)
  const unwatch = reportRunning()
  const stop = () => {
    if (stopCurrent !== stop) return
    stopCurrent = null
    unwatch()
    bindPlayController(null)
    controller.stop()
  }
  stopCurrent = stop
  return stop
}

/** Whether a game is running in the sense of "must keep full speed when the window is hidden". */
export const keepsRunning = (status: PlayStatus): boolean => status === 'starting' || status === 'playing'

/**
 * Tells the main process when a game starts and stops running, whoever
 * started or stopped it (main/game/keep-running.ts keeps the window at full
 * speed meanwhile). Every way play ends sets the status to "stopped".
 */
function reportRunning(): () => void {
  let sent = false
  const send = (status: PlayStatus) => {
    const running = keepsRunning(status)
    if (running === sent) return
    sent = running
    bridge.send('game:running', running)
  }
  send(playStore.getState().status)
  const unsubscribe = playStore.subscribe((state) => send(state.status))
  return () => {
    unsubscribe()
    if (sent) bridge.send('game:running', false)
    sent = false
  }
}
