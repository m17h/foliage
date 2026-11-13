/**
 * The renderer's side of the window-close handshake (see
 * `src/main/close-handshake.ts`): ask about unsaved work that is not
 * written automatically, then write everything else and say it is done.
 */
import { confirmProjectLeave, projectLeaveNeedsConfirmation } from './project'

export type CloseReply = 'app:closeReady' | 'app:closeWaiting' | 'app:closeCancelled'

export async function answerCloseRequest(reply: (channel: CloseReply) => void, flush: () => Promise<unknown>): Promise<void> {
  if (projectLeaveNeedsConfirmation()) {
    // The main process stops its flush timeout while the user decides.
    reply('app:closeWaiting')
    if (!(await confirmProjectLeave())) {
      reply('app:closeCancelled')
      return
    }
  }
  try {
    await flush()
  } finally {
    reply('app:closeReady')
  }
}
