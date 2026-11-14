/** Pixel art in the main process: the paint-script sandbox behind `pixel:runScript`. */
import { handle } from '../context'
import { runPaintScript, shutdownPaintSandbox } from './sandbox'

export function registerPixelIpc(): () => void {
  handle('pixel:runScript', (request) => runPaintScript(request))
  return shutdownPaintSandbox
}

export { runPaintScript, shutdownPaintSandbox }
