/**
 * The page of a hidden editor (main/experiments/host-main.ts): it opens, saves and closes the
 * project main asks for, and otherwise is the ordinary editor that Claude's engine calls act on.
 * It is never seen and runs no AI panel.
 */
import { bridge } from '@/lib/bridge'
import { describeUnsaved, flushEditorSaves } from '@/store/flush-editor'
import { editorStore } from '@/store/editor'
import { projectStore } from '@/store/project'

export function startHostPage(): void {
  // Nothing of the AI panel runs here (no status checks, no conversations).
  editorStore.setState((s) => ({ panels: { ...s.panels, agent: false } }))
  bridge.on('host:command', (command) => {
    const reply = (ok: boolean, error?: string) => bridge.send('host:reply', { id: command.id, ok, ...(error ? { error } : {}) })
    void (async () => {
      try {
        if (command.type === 'open') {
          const opened = await projectStore.getState().open(command.path)
          reply(opened, opened ? undefined : projectStore.getState().error ?? 'The project could not be opened.')
        } else if (command.type === 'close') {
          if (projectStore.getState().project) await projectStore.getState().close()
          reply(!projectStore.getState().project, projectStore.getState().project ? 'It could not be closed.' : undefined)
        } else {
          const saves = await flushEditorSaves()
          reply(saves.ok, saves.ok ? undefined : describeUnsaved(saves))
        }
      } catch (error) {
        reply(false, error instanceof Error ? error.message : String(error))
      }
    })()
  })
  // Ready for commands.
  bridge.send('host:reply', { id: 0, ok: true })
}
