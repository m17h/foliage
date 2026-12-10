/**
 * Conversations the user isn't looking at: a note when one needs their OK or asks them to choose,
 * and, while the AI panel is hidden, when one finishes (its tab says so
 * otherwise). Clicking the note goes there.
 */
import { toast } from '@/components/ui'
import { agentStore, needsApproval } from '@/store/agent'
import { editorStore } from '@/store/editor'
import { focusComposer } from './lib/ui-store'

export function startAgentNotices(): () => void {
  const show = (id: string) => {
    editorStore.getState().setPanelVisible('agent', true)
    agentStore.getState().selectThread(id)
    setTimeout(focusComposer, 120)
  }
  return agentStore.subscribe((state, previous) => {
    if (state.threads === previous.threads) return
    const before = new Map(previous.threads.map((t) => [t.id, t]))
    const hidden = !editorStore.getState().panels.agent
    for (const thread of state.threads) {
      const was = before.get(thread.id)
      if (!was || was === thread || (!hidden && thread.id === state.activeThreadId)) continue
      const id = `agent-${thread.id}`
      if (thread.question && !was.question) {
        toast.warning(thread.question, { id, duration: 20_000, description: 'Two conversations wanted different things.', action: { label: 'Answer', onClick: () => show(thread.id) } })
      } else if (needsApproval(thread) && !needsApproval(was)) {
        toast.warning(`“${thread.title}” needs your OK`, { id, duration: 15_000, action: { label: 'Review', onClick: () => show(thread.id) } })
      } else if (hidden && was.running && !thread.running && !thread.queue.some(() => !thread.queueHeld)) {
        const failed = thread.items.findLast((i) => i.kind !== 'reply-end')
        if (failed?.kind === 'notice' && failed.tone === 'error') toast.error(`“${thread.title}” stopped`, { id, description: failed.text.slice(0, 160), action: { label: 'Show', onClick: () => show(thread.id) } })
        else toast.success(`“${thread.title}” is done`, { id, action: { label: 'Show', onClick: () => show(thread.id) } })
      } else if (needsApproval(was) && !needsApproval(thread)) toast.dismiss(id)
    }
  })
}
