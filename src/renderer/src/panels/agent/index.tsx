/**
 * Agent conversation panel: talk to the user's own Claude Code installation
 * while it builds in the live editor.
 */
import { useEffect } from 'react'
import type { KeyboardEvent } from 'react'
import { Appear, ConfirmDialog, Panel, Spinner, isMac } from '@/components/ui'
import { agentStore, selectActiveThread, selectProvider, useAgentStore } from '@/store/agent'
import { Composer } from './Composer'
import { ConversationList } from './ConversationList'
import { AgentHeader } from './Header'
import { CheckingState, EmptyConversation, NotInstalledState, SignInState } from './Setup'
import { Transcript } from './Transcript'
import { ExperimentBar } from '@/experiments/ui'
import { answerPermission, useAgentUi } from './lib/ui-store'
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

/** Deleting a conversation asks first: it can't be brought back. The game keeps what Claude made in it. */
function DeleteConversation() {
  const id = useAgentUi((s) => s.deleting)
  const askDelete = useAgentUi((s) => s.askDelete)
  const thread = useAgentStore((s) => s.threads.find((t) => t.id === id) ?? null)
  return (
    <ConfirmDialog
      open={thread !== null}
      onOpenChange={(open) => { if (!open) askDelete(null) }}
      title={`Delete “${thread?.title ?? ''}”?`}
      description={`${thread?.running ? 'Claude is still working in it and will be stopped. ' : ''}The conversation is removed for good. Everything Claude made in your game stays, but its replies can no longer be undone from here.`}
      confirmLabel="Delete"
      danger
      onConfirm={() => { if (id) agentStore.getState().deleteThread(id) }}
    />
  )
}

export function AgentPanel() {
  const listOpen = useAgentUi((s) => s.listOpen)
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
    <Panel className="@container" data-agent-panel="" aria-label="AI" onKeyDown={onPanelKeyDown}>
      <AgentHeader thread={thread} provider={provider} ready={ready} />
      {state === 'checking' ? <CheckingState /> : null}
      {state === 'missing' ? <NotInstalledState provider={provider} /> : null}
      {state === 'signin' && provider ? <SignInState provider={provider} /> : null}
      {ready ? (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div key={thread.id} className="ui-swap flex min-h-0 flex-1 flex-col" inert={listOpen}>
            <ExperimentBar thread={thread} />
            {!thread.loaded ? (
              <div className="flex flex-1 items-center justify-center text-fg-subtle"><Spinner size={16} label="Opening the conversation" /></div>
            ) : thread.items.length === 0 ? <EmptyConversation threadId={thread.id} /> : <Transcript thread={thread} />}
            <Composer thread={thread} provider={provider} />
          </div>
          {listOpen ? <Appear motion="left" className="absolute inset-0 z-10"><ConversationList onClose={() => useAgentUi.getState().setListOpen(false)} /></Appear> : null}
        </div>
      ) : null}
      <DeleteConversation />
    </Panel>
  )
}
