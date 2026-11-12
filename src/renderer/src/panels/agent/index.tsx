/**
 * Agent conversation panel: talk to the user's own Claude Code installation
 * while it builds in the live editor.
 */
import { useEffect } from 'react'
import type { KeyboardEvent } from 'react'
import { Panel, isMac } from '@/components/ui'
import { agentStore, selectActiveThread, selectProvider, useAgentStore } from '@/store/agent'
import { Composer } from './Composer'
import { AgentHeader } from './Header'
import { CheckingState, EmptyConversation, NotInstalledState, SignInState } from './Setup'
import { Transcript } from './Transcript'
import { answerPermission } from './lib/ui-store'
import './agent.css'

type PanelState = 'checking' | 'missing' | 'signin' | 'ready'

/** Keyboard answers for the first pending approval, anywhere inside the panel. */
function onPanelKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
  const mod = isMac ? event.metaKey : event.ctrlKey
  if (!mod || event.altKey) return
  const isAllow = event.key === 'Enter'
  const isDeny = event.key === 'Backspace' && event.shiftKey
  if (!isAllow && !isDeny) return
  const thread = selectActiveThread(agentStore.getState())
  const pending = thread.items.find((item) => item.kind === 'tool' && item.permission?.state === 'pending')
  if (!pending || pending.kind !== 'tool' || !pending.permission) return
  event.preventDefault()
  answerPermission(pending.permission.requestId, isDeny ? 'deny' : event.shiftKey ? 'allow-always' : 'allow')
}

export function AgentPanel() {
  const providers = useAgentStore((s) => s.providers)
  const provider = useAgentStore((s) => selectProvider(s, 'claude'))
  const thread = useAgentStore(selectActiveThread)
  const refreshStatus = useAgentStore((s) => s.refreshStatus)

  useEffect(() => {
    if (agentStore.getState().providers === null) void refreshStatus()
  }, [refreshStatus])

  // Unknown sign-in state (null) never blocks: the agent reports it if it matters.
  const state: PanelState =
    providers === null
      ? 'checking'
      : !provider?.installed
        ? 'missing'
        : provider.authenticated === false
          ? 'signin'
          : 'ready'
  const ready = state === 'ready'

  return (
    <Panel className="@container" data-agent-panel="" aria-label="Agent" onKeyDown={onPanelKeyDown}>
      <AgentHeader thread={thread} provider={provider} ready={ready} />
      {state === 'checking' ? <CheckingState /> : null}
      {state === 'missing' ? <NotInstalledState provider={provider} /> : null}
      {state === 'signin' && provider ? <SignInState provider={provider} /> : null}
      {ready ? (
        <>
          {thread.items.length === 0 ? <EmptyConversation threadId={thread.id} /> : <Transcript thread={thread} />}
          <Composer thread={thread} provider={provider} />
        </>
      ) : null}
    </Panel>
  )
}
