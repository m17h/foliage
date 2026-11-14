/**
 * A playing game keeps full speed when the window is covered or minimized.
 *
 * Chromium stops animation frames in a hidden page (and Windows reports a
 * covered window as hidden), so a game started by the user or by the agent
 * would freeze while the user looks at another program: the agent's
 * play-test would see a stalled game. While the renderer reports a game
 * starting or playing (`game:running`), background throttling is off; it is
 * back on as soon as play ends by any route (Stop, the agent, a restart
 * after a code change that fails, project close, a hung or crashed game)
 * because all of them end in the play store's "stopped", and also when the
 * editor page reloads or its renderer dies without saying so.
 */
import type { WebContents } from 'electron'

const watched = new WeakSet<WebContents>()
const running = new WeakMap<WebContents, boolean>()

export function setGameRunning(contents: WebContents, value: boolean): void {
  if (contents.isDestroyed()) return
  if (!watched.has(contents)) {
    watched.add(contents)
    const reset = () => setGameRunning(contents, false)
    contents.on('render-process-gone', reset)
    contents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) reset() })
  }
  if ((running.get(contents) ?? false) === value) return
  running.set(contents, value)
  contents.setBackgroundThrottling(!value)
}

export function isGameRunning(contents: WebContents): boolean {
  return running.get(contents) ?? false
}
