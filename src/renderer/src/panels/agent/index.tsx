/**
 * Talk to the selected assistant while it builds in the live editor.
 */
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { Appear, Button, ConfirmDialog, Panel, Spinner, isMac, toast } from '@/components/ui'
import { openSettings } from '@/panels/connections/store'
import { CodexSignIn } from '@/panels/connections/AiAccountsSection'
import { agentStore, selectActiveThread, selectProvider, useAgentStore } from '@/store/agent'
import { Composer } from './Composer'
import { ConversationList } from './ConversationList'
import { AgentHeader } from './Header'
import { ProviderMenu, uncheckedCodex } from './ProviderMenu'
import { CheckingState, EmptyConversation, NotInstalledState, SignInState } from './Setup'
import { SubAgents } from './SubAgents'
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
      description={`${thread?.running ? 'The current reply will stop. ' : ''}The conversation is removed for good. Your game keeps its changes, but you won’t be able to undo replies from here.`}
      confirmLabel="Delete"
      danger
      onConfirm={() => { if (id) agentStore.getState().deleteThread(id) }}
    />
  )
}

export function AgentPanel() {
  const listOpen = useAgentUi((s) => s.listOpen)
  const providers = useAgentStore((s) => s.providers)
  const thread = useAgentStore(selectActiveThread)
  const provider = useAgentStore((s) => selectProvider(s, thread.provider))
  const refreshStatus = useAgentStore((s) => s.refreshStatus)
  const loading = useAgentStore(s => s.statusLoading)
  const codex = thread.provider === 'codex'
  const unchecked = codex && uncheckedCodex(provider)
  const attempted = useRef<typeof thread.provider | null>(null)

  useEffect(() => {
    if (providers && !unchecked) { attempted.current = null; return }
    if (loading || attempted.current === thread.provider || agentStore.getState().statusLoading) return
    attempted.current = thread.provider
    void refreshStatus(codex, codex).catch(() => toast.error('Could not check AI accounts.'))
  }, [providers, unchecked, loading, codex, thread.provider, refreshStatus])

  // Claude can report uncertain sign-in on send. Codex requires confirmed ChatGPT access.
  const state: PanelState =
    providers === null || (unchecked && loading)
      ? 'checking'
      : !provider?.installed
        ? 'missing'
        : provider.authenticated === false || (codex && provider.authenticated !== true)
          ? 'signin'
          : 'ready'
  const ready = state === 'ready'

  return (
    <Panel className="@container" data-agent-panel="" aria-label="AI" onKeyDown={onPanelKeyDown}>
      <AgentHeader thread={thread} provider={provider} ready={ready} />
      {state === 'checking' ? <CheckingState codex={codex} /> : null}
      {!ready && state !== 'checking' ? (
        <div className="flex items-center justify-between gap-2 border-b border-line p-2">
          <ProviderMenu key={thread.id} thread={thread} />
          <Button variant="ghost" size="sm" onClick={() => openSettings('ai-accounts')}>AI accounts…</Button>
        </div>
      ) : null}
      {codex && !ready && state !== 'checking' ? (
        <div className="flex flex-col items-start gap-3 p-5 text-sm text-fg-muted">
          <h2 className="font-semibold text-fg">Connect Codex</h2>
          <p>{provider?.problem ?? 'Check your Codex installation and sign in with ChatGPT.'}</p>
          {state === 'signin'
            ? <CodexSignIn primary size="md" />
            : <Button variant="primary" onClick={() => openSettings('ai-accounts')}>Set up Codex</Button>}
        </div>
      ) : null}
      {!codex && state === 'missing' ? <NotInstalledState provider={provider} /> : null}
      {!codex && state === 'signin' && provider ? <SignInState provider={provider} /> : null}
      {ready ? (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div key={thread.id} className="ui-swap flex min-h-0 flex-1 flex-col" inert={listOpen}>
            <ExperimentBar thread={thread} />
            {!thread.loaded ? (
              <div className="flex flex-1 items-center justify-center text-fg-subtle"><Spinner size={16} label="Opening the conversation" /></div>
            ) : thread.items.length === 0 ? <EmptyConversation threadId={thread.id} provider={provider?.label ?? 'your assistant'} /> : <Transcript thread={thread} />}
            <SubAgents thread={thread} />
            <Composer thread={thread} provider={provider} />
          </div>
          {listOpen ? <Appear motion="left" className="absolute inset-0 z-10"><ConversationList onClose={() => useAgentUi.getState().setListOpen(false)} /></Appear> : null}
        </div>
      ) : null}
      <DeleteConversation />
    </Panel>
  )
}
