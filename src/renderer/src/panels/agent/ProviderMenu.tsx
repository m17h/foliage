import { useState } from 'react'
import { X } from 'lucide-react'
import type { AgentProviderId, AgentProviderStatus } from '@shared/agent'
import { Button, Collapse, Dialog, DialogContent, IconButton, toast } from '@/components/ui'
import { openSettings } from '@/panels/connections/store'
import { agentStore, providerHandoff, selectActiveThread, selectProvider, useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { OptionMenu } from './OptionMenu'

const names = { claude: 'Claude', codex: 'Codex' }
export function uncheckedCodex(status: AgentProviderStatus | null) {
  return !status?.installed && !status?.problem
}

export function ProviderMenu({ thread }: { thread: AgentThread }) {
  const loading = useAgentStore(s => s.statusLoading)
  const [target, setTarget] = useState<AgentProviderId | null>(null)
  const busy = !thread.loaded || thread.running || thread.finishing || !!thread.queue.length
  const choose = async (next: AgentProviderId) => {
    if (busy || thread.provider === next) return
    if (next === 'codex' && uncheckedCodex(selectProvider(agentStore.getState(), next))) {
      try { await agentStore.getState().refreshStatus(true, true) }
      catch { toast.error('Could not check Codex. Try again in AI accounts.'); return }
    }
    const state = agentStore.getState()
    const current = selectActiveThread(state)
    if (current.id !== thread.id || current.provider !== thread.provider) return
    const status = selectProvider(state, next)
    if (!status?.installed || (next === 'codex' ? status.authenticated !== true : status.authenticated === false)) {
      openSettings('ai-accounts')
      return
    }
    if (providerHandoff(current)) setTarget(next)
    else state.switchProvider(next, false)
  }
  const confirm = (share: boolean) => {
    if (target) agentStore.getState().switchProvider(target, share)
    setTarget(null)
  }
  return (
    <>
      <OptionMenu<AgentProviderId>
        label="AI provider"
        heading="Choose who replies"
        value={thread.provider}
        disabled={busy || loading}
        options={[{ value: 'claude', label: names.claude }, { value: 'codex', label: names.codex }]}
        onValueChange={next => void choose(next)}
      />
      <Dialog open={!!target} onOpenChange={open => { if (!open) setTarget(null) }}>
        <DialogContent
          title={target ? `Switch to ${names[target]}?` : ''}
          description="Your conversation stays here. Choose whether to include these messages with your next request. Switching sends nothing."
          footer={<>
            <Button disabled={busy} onClick={() => confirm(false)}>Switch without history</Button>
            <Button disabled={busy} variant="primary" onClick={() => confirm(true)}>Include these messages</Button>
          </>}
        >
          <div className="selectable max-h-56 overflow-auto rounded-md border border-line bg-panel p-3 text-xs break-words whitespace-pre-wrap text-fg-muted">{target ? providerHandoff(thread) : ''}</div>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function PendingHandoff({ thread }: { thread: AgentThread }) {
  const clear = useAgentStore(s => s.clearHandoff)
  return (
    <Collapse open={!!thread.pendingHandoff}>
      <div className="flex items-start gap-1 px-2 pt-1.5 text-xs text-fg-muted">
        <details className="min-w-0 flex-1">
          <summary className="cursor-pointer py-1">Recent messages will go to {names[thread.provider]}</summary>
          <div className="selectable max-h-32 overflow-auto py-1 break-words whitespace-pre-wrap">{thread.pendingHandoff}</div>
        </details>
        <IconButton label="Remove recent messages" size="sm" variant="subtle" icon={X} disabled={thread.running} onClick={clear} />
      </div>
    </Collapse>
  )
}
