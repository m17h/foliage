/**
 * Learn's "Make it" for "Change things while you play" (learn/entries/pause-edit.ts):
 * plays the open scene if it is not running, then pauses it.
 */
import { registerOpener } from '@/learn/run'
import { playStore } from '@/store/play'

async function pauseTheGame(): Promise<void> {
  const play = playStore.getState()
  if (play.status === 'paused') return
  if (play.status === 'stopped') {
    const result = await play.start()
    if (!result.ok) return
  }
  // A few frames first, so what is paused is the game, not its loading screen.
  for (let i = 0; i < 60 && playStore.getState().status === 'starting'; i++) await new Promise((r) => setTimeout(r, 100))
  await new Promise((r) => setTimeout(r, 400))
  if (playStore.getState().status === 'playing') playStore.getState().pause()
}

registerOpener('pause-edit', () => void pauseTheGame())
