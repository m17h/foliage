/**
 * The renderer's side of the window-close handshake (see
 * `src/main/close-handshake.ts`): ask about unsaved work that is not
 * written automatically, then write everything else and say it is done.
 */
import { confirmProjectLeave, projectLeaveNeedsConfirmation } from './project'

export type CloseReply = 'app:closeReady' | 'app:closeWaiting' | 'app:closeCancelled'

/** The flush returns false when the editor still holds unsaved work. */
export async function answerCloseRequest(reply: (channel: CloseReply) => void, flush: () => Promise<boolean | void>, pendingWrites = false): Promise<void> {
  const ask = projectLeaveNeedsConfirmation()
  if (ask || pendingWrites) reply('app:closeWaiting')
  let ready = false
  try {
    if (ask && !(await confirmProjectLeave())) return
    ready = (await flush()) !== false
  } finally {
    reply(ready ? 'app:closeReady' : 'app:closeCancelled')
  }
}
