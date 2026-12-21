/** Messages that wait for the reply in progress, on top of the composer: send one now, change it, move it or drop it. */
import { ArrowUp, CornerDownRight, Pencil, Play, X } from 'lucide-react'
import { Button, Collapse, IconButton } from '@/components/ui'
import { agentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { setDraftScope } from '@/store/pixel-scope'
import { useLeaving } from './lib/leaving'
import { focusComposer, useAgentUi } from './lib/ui-store'
import { withDraft } from '@/tags/tokens'
import { TaggedText } from '@/tags/TagChip'

export function QueueList({ thread }: { thread: AgentThread }) {
  const rows = useLeaving(thread.queue)
  const store = agentStore.getState()
  const held = thread.queueHeld && !thread.running
  const edit = (id: string) => {
    const message = store.takeQueued(thread.id, id)
    if (!message) return
    const ui = useAgentUi.getState()
    const draft = (ui.drafts[thread.id] ?? '').trim()
    const back = withDraft(message, draft, ui.tags[thread.id] ?? [])
    ui.restoreDraft(thread.id, back.text, back.tags)
    if (message.limit) setDraftScope(thread.id, message.limit)
    focusComposer()
  }
  return (
    <Collapse open={thread.queue.length > 0}>
      <section aria-label="Messages waiting" data-testid="agent-queue" className="mx-2 flex flex-col rounded-t-lg border border-b-0 border-line bg-panel px-1 pt-1 pb-1.5">
        <header className="flex h-6 items-center gap-2 px-1.5 text-2xs font-medium text-fg-subtle select-none">
          <span className="min-w-0 flex-1 truncate">{held ? 'Waiting for you to continue' : 'Up next, after this reply'}</span>
          {held ? <Button size="sm" icon={Play} onClick={() => void store.resumeQueue(thread.id)}>Continue</Button> : null}
        </header>
        <ol className="flex max-h-36 flex-col overflow-y-auto">
          {rows.map(({ item: message, leaving, fresh }) => {
            const index = thread.queue.findIndex((q) => q.id === message.id)
            return (
              <li key={message.id}>
                <Collapse open={!leaving} appear={fresh}>
                  <div className="group/queued flex min-h-7 items-center gap-1.5 rounded-md pr-0.5 pl-1.5 transition-colors duration-100 hover:bg-hover">
                    <span className="w-3 shrink-0 text-center text-2xs text-fg-faint tabular">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-fg-muted" title={message.text}><TaggedText text={message.text} tags={message.tags} /></span>
                    <span className="flex shrink-0 opacity-60 transition-opacity duration-100 group-hover/queued:opacity-100 focus-within:opacity-100">
                      {index > 0 ? <IconButton icon={ArrowUp} label="Move up" onClick={() => store.moveQueued(thread.id, message.id, index - 1)} /> : null}
                      {message.limit && thread.running ? null : (
                        <IconButton icon={CornerDownRight} label={thread.running ? 'Steer with this now' : 'Send now'} onClick={() => void store.sendQueued(thread.id, message.id)} />
                      )}
                      <IconButton icon={Pencil} label="Edit" onClick={() => edit(message.id)} />
                      <IconButton icon={X} label="Remove" onClick={() => store.takeQueued(thread.id, message.id)} />
                    </span>
                  </div>
                </Collapse>
              </li>
            )
          })}
        </ol>
      </section>
    </Collapse>
  )
}
