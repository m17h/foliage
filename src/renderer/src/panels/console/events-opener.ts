/** Find's "Show me" for the Console's Events view (learn/entries/events.ts): opens the Console on Events. */
import { registerOpener } from '@/learn/run'
import { runCommand } from '@/shell/commands'
import { useConsoleUi } from './console-store'

/** The Console's messages (build problems and possible mistakes in the code: learn/entries/code.ts). */
registerOpener('console-messages', () => {
  useConsoleUi.getState().setView('messages')
  runCommand('panel.console.show')
})

registerOpener('console-events', () => {
  useConsoleUi.getState().setView('events')
  runCommand('panel.console.show')
})
