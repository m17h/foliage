/** "Stop this reply?": what a Stop button asks first, unless turned off (here or in Settings › AI accounts). */
import { useState } from 'react'
import { Checkbox, ConfirmDialog } from '@/components/ui'
import { useAgentStore } from '@/store/agent'

export function StopConfirm() {
  const threadId = useAgentStore((s) => s.stopAsk)
  const thread = useAgentStore((s) => (s.stopAsk ? s.threads.find((t) => t.id === s.stopAsk) ?? null : null))
  const [dontAsk, setDontAsk] = useState(false)
  // A reply that ended meanwhile has nothing to stop.
  const open = !!threadId && !!thread?.running
  const author = thread?.provider === 'codex' ? 'Codex' : 'Claude'
  const helpers = thread?.subAgents.filter((a) => a.state === 'working').length ?? 0
  const close = () => {
    setDontAsk(false)
    useAgentStore.getState().cancelStop()
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => { if (!next) close() }}
      title="Stop this reply?"
      description={`${author} stops what it is doing now${helpers ? `, and so ${helpers === 1 ? 'does its sub-agent' : `do its ${helpers} sub-agents`}` : ''}. What it already changed stays, and you can undo it.`}
      cancelLabel="Keep working"
      confirmLabel="Stop"
      danger
      onConfirm={async () => {
        const store = useAgentStore.getState()
        if (dontAsk) store.setConfirmStop(false)
        setDontAsk(false)
        if (threadId) await store.interrupt(threadId)
      }}
    >
      <Checkbox checked={dontAsk} onCheckedChange={setDontAsk} label="Don’t ask again (change this in Settings › AI accounts)" />
    </ConfirmDialog>
  )
}
