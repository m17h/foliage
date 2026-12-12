/** In the chat: this conversation shares work with others, and what came of checking them together. Also what another one passed on. */
import { memo } from 'react'
import { Check, CircleQuestionMark, CornerDownRight, GitMerge } from 'lucide-react'
import { Button, Icon } from '@/components/ui'
import { cn } from '@/lib/cn'
import { agentStore, useAgentStore } from '@/store/agent'
import type { ChatItem } from '@/store/agent'
import { checkTogether } from '@/store/agent-together'
import type { TogetherItem } from '@/store/agent-together'
import { sceneStore } from '@/store/scene'
import { focusComposer } from './lib/ui-store'

const MAX_THINGS = 3

/** "Hero, Bat.ts and 2 more": objects by name, files without their folder. */
export function thingNames(things: readonly string[], nameOf: (id: string) => string | undefined): string {
  const names = [...new Set(things.map((t) => nameOf(t) ?? t.split('/').pop()!))]
  const shown = names.slice(0, names.length > MAX_THINGS + 1 ? MAX_THINGS : names.length)
  const rest = names.length - shown.length
  const all = rest ? [...shown, `${rest} more`] : shown
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : (all[0] ?? '')
}

const short = (title: string) => (title.length > 36 ? `${title.slice(0, 35).trimEnd()}…` : title)

/** Names of conversations, each a way to it. */
function Names({ threads }: { threads: { id: string; title: string }[] }) {
  const now = useAgentStore((s) => s.threads)
  return threads.map(({ id, title }, i) => {
    const thread = now.find((t) => t.id === id)
    const name = `“${short(thread?.title ?? title)}”`
    return (
      <span key={id}>
        {i ? (i === threads.length - 1 ? ' and ' : ', ') : null}
        {thread ? <a role="button" tabIndex={0} title={thread.title} onClick={() => agentStore.getState().selectThread(id)} onKeyDown={(e) => { if (e.key === 'Enter') agentStore.getState().selectThread(id) }} className="cursor-pointer rounded-sm font-medium text-fg hover:underline">{name}</a> : <span className="text-fg">{name}</span>}
      </span>
    )
  })
}

export const TogetherCard = memo(function TogetherCard({ threadId, item }: { threadId: string; item: TogetherItem }) {
  const others = item.members.filter((m) => m.id !== threadId)
  const check = item.check?.threadId
  const things = thingNames(item.things, (id) => sceneStore.getState().doc?.entities.find((e) => e.id === id)?.name)
  const asks = useAgentStore((s) => (check ? (s.threads.find((t) => t.id === check)?.question ?? null) : null))
  const show = check && asks ? <Button size="sm" variant="primary" onClick={() => { agentStore.getState().selectThread(check); focusComposer() }}>Answer</Button> : check ? <Button size="sm" variant="ghost" onClick={() => agentStore.getState().selectThread(check)}>Show</Button> : null
  return (
    <section data-testid="together-card" data-state-now={item.state} aria-label="Shares work with another conversation" className="agent-rise-in flex items-start gap-2 rounded-lg border border-line bg-raised/60 px-2.5 py-2 text-sm">
      <Icon icon={asks ? CircleQuestionMark : item.state === 'checked' ? Check : GitMerge} size={14} className={cn('mt-0.5 shrink-0', asks ? 'text-warning' : item.state === 'checked' ? 'text-success' : 'text-fg-subtle')} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-fg-muted">
          <Names threads={others} /> {item.state !== 'working' ? 'worked' : others.length === 1 ? 'works' : 'work'} on {things} too.
        </p>
        <p className="text-xs text-fg-subtle" role="status">
          {item.state === 'working' ? 'When everyone is done, the assistant checks that it all fits together.' : null}
          {item.state === 'ready' ? 'Not checked together yet.' : null}
          {item.state === 'checking' ? <span className="agent-alive">Checking that it all fits together…</span> : null}
          {item.state === 'checked' ? <span className={asks ? 'text-fg' : 'text-fg-muted'}>{item.check?.result}</span> : null}
          {item.state === 'off' ? 'Nothing left to check.' : null}
        </p>
      </div>
      {item.state === 'ready' ? <Button size="sm" onClick={() => void checkTogether(item.id)}>Check now</Button> : null}
      {item.state === 'checking' || item.state === 'checked' ? show : null}
    </section>
  )
})

export const RelayNote = memo(function RelayNote({ item }: { item: Extract<ChatItem, { kind: 'relay' }> }) {
  return (
    <div data-testid="relay-note" className="agent-rise-in flex items-start gap-2 rounded-lg border border-line bg-raised/60 px-2.5 py-2 text-sm">
      <Icon icon={CornerDownRight} size={14} className="mt-0.5 shrink-0 text-fg-subtle" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-fg-muted"><Names threads={[item.from]} /> passed this on, since it is being done here:</p>
        <p className="selectable text-xs break-words whitespace-pre-wrap text-fg-subtle">{item.text}</p>
      </div>
    </div>
  )
})

/** The first message of a check: Foliage's own, so it is told, not quoted. */
export function CheckIntro({ members }: { members: string[] }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-line bg-raised/60 px-2.5 py-2 text-sm text-fg-muted">
      <Icon icon={GitMerge} size={14} className="mt-0.5 shrink-0 text-fg-subtle" />
      <p className="min-w-0">
        {members.map((m) => `“${short(m)}”`).join(members.length > 2 ? ', ' : ' and ')} changed the same things at the same time. The assistant checks that the result works as a whole and that nothing got lost.
      </p>
    </div>
  )
}
