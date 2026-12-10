/**
 * Experiments in the interface: the switch in the title bar ("My game | Night version ▾"), the
 * bar at the top of a conversation that says where it works, the flask on its tab, and the
 * question before one is thrown away. docs/design/2026-12-10-experiments.md.
 */
import { useState } from 'react'
import { Check, ChevronDown, FlaskConical, Gamepad2, GitMerge, Pencil, Trash2 } from 'lucide-react'
import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ICON_STROKE,
  Icon,
  InlineText,
  Spinner,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { agentStore, useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { experimentOfThread, renameExperiment, useExperiments, viewExperiment } from '@/store/experiments'
import type { ExperimentInfo } from '@shared/experiments/types'
import { experimentWorking, moveConversation, openBringIn, throwAway } from './actions'

/** The experiment shown in the switch beside "My game": the one in view, else the newest. */
function useFeatured(): ExperimentInfo | null {
  return useExperiments((s) => s.list.find((e) => e.id === s.viewing) ?? s.list.at(-1) ?? null)
}

const segment = (active: boolean) => cn(
  'inline-flex h-full min-w-0 items-center gap-1.5 rounded-sm px-2 text-sm transition-colors duration-100 ease-out',
  active ? 'bg-active text-fg' : 'text-fg-subtle hover:text-fg',
)

/** "My game | Night version ▾": what the window shows; one click goes between them. */
export function ExperimentSwitch() {
  const viewing = useExperiments((s) => s.viewing)
  const switching = useExperiments((s) => s.switching)
  const making = useExperiments((s) => s.making)
  const list = useExperiments((s) => s.list)
  const homeName = useExperiments((s) => s.homeName)
  const featured = useFeatured()
  const threads = useAgentStore((s) => s.threads)
  const [renaming, setRenaming] = useState(false)
  if (!featured && !making) return null
  const working = featured ? experimentWorking(featured, threads) : false
  const go = (id: string | null) => { if (!switching) void viewExperiment(id) }
  return (
    <nav aria-label="My game or an experiment" data-testid="experiment-switch" data-alive-colors="" className="app-no-drag flex h-7 max-w-full min-w-0 items-center gap-0.5 rounded-md border border-line bg-raised p-0.5">
      <Tooltip content={`Your game${homeName ? `, ${homeName}` : ''}: what you play and keep`} side="bottom">
        <button type="button" aria-current={viewing === null ? 'page' : undefined} onClick={() => go(null)} className={cn(segment(viewing === null), 'shrink-0')}>
          <Gamepad2 size={14} strokeWidth={ICON_STROKE} aria-hidden />
          My game
        </button>
      </Tooltip>
      {featured ? (
        renaming ? (
          <div className="flex h-full w-36 items-center px-1">
            <InlineText autoEdit required maxLength={48} value={featured.name} aria-label="Experiment name" className="text-sm text-fg"
              onCommit={(name) => void renameExperiment(featured.id, name)} onEditingChange={(editing) => { if (!editing) setRenaming(false) }} />
          </div>
        ) : (
          <Tooltip content={working ? `${featured.name}: Claude is working in this copy of your game` : `${featured.name}: a copy of your game to try things in`} side="bottom">
            <button type="button" data-experiment={featured.id} aria-current={viewing === featured.id ? 'page' : undefined} onClick={() => go(featured.id)} onDoubleClick={() => setRenaming(true)} className={segment(viewing === featured.id)}>
              {switching && viewing !== featured.id ? <Spinner size={12} /> : <FlaskConical size={14} strokeWidth={ICON_STROKE} aria-hidden className={viewing === featured.id ? 'text-accent' : undefined} />}
              <span className={cn('max-w-40 truncate', working && 'agent-alive font-medium')}>{featured.name}</span>
            </button>
          </Tooltip>
        )
      ) : (
        <span className="inline-flex h-full items-center gap-1.5 px-2 text-sm text-fg-subtle"><Spinner size={12} />Making a copy…</span>
      )}
      {featured ? (
        <DropdownMenu>
          <Tooltip content="Experiments: switch, bring into my game, rename, throw away" side="bottom">
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="Experiments" className="inline-flex h-full w-5 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg">
                <ChevronDown size={13} strokeWidth={ICON_STROKE} aria-hidden />
              </button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="center" className="w-72">
            <DropdownMenuLabel>Look at</DropdownMenuLabel>
            <DropdownMenuItem icon={viewing === null ? Check : Gamepad2} onSelect={() => go(null)}>My game</DropdownMenuItem>
            {list.map((e) => (
              <DropdownMenuItem key={e.id} icon={viewing === e.id ? Check : FlaskConical} onSelect={() => go(e.id)}
                description={experimentWorking(e, threads) ? 'Claude is working in it' : e.broughtIn ? `${e.broughtIn.parts} part${e.broughtIn.parts === 1 ? '' : 's'} brought into your game` : undefined}>
                {e.name}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{featured.name}</DropdownMenuLabel>
            <DropdownMenuItem icon={GitMerge} disabled={working} onSelect={() => void openBringIn(featured.id)}>Bring into my game…</DropdownMenuItem>
            <DropdownMenuItem icon={Pencil} onSelect={() => setTimeout(() => setRenaming(true), 120)}>Rename</DropdownMenuItem>
            <DropdownMenuItem icon={Trash2} danger onSelect={() => useExperiments.setState({ discarding: featured.id })}>Throw away…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </nav>
  )
}

/** At the top of a conversation: where it works, and the ways to look at it or bring it in. */
export function ExperimentBar({ thread }: { thread: AgentThread }) {
  const experiment = useExperiments((s) => experimentOfThread(thread.id, s))
  const viewing = useExperiments((s) => s.viewing)
  const viewingName = useExperiments((s) => s.list.find((e) => e.id === s.viewing)?.name ?? null)
  const switching = useExperiments((s) => s.switching)
  if (!experiment && !viewing) return null
  if (!experiment) {
    return (
      <div data-testid="experiment-bar" className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5 text-xs text-fg-muted">
        <Icon icon={Gamepad2} size={13} className="shrink-0 text-fg-subtle" />
        <span className="min-w-0 flex-1">Works in your game, not in “{viewingName}”.</span>
        <Button size="sm" variant="ghost" disabled={switching} onClick={() => void viewExperiment(null)}>Look at my game</Button>
      </div>
    )
  }
  const inView = viewing === experiment.id
  return (
    <div data-testid="experiment-bar" className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-accent/25 bg-accent-soft/40 px-3 py-1.5 text-xs text-fg-muted">
      <span className="flex min-w-0 flex-[1_1_13rem] items-center gap-2">
        <Icon icon={FlaskConical} size={13} className="shrink-0 text-accent" />
        <span className="min-w-0 truncate">Works in <span className="font-medium text-fg">{experiment.name}</span>, a copy of your game</span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <Button size="sm" variant="ghost" disabled={switching} onClick={() => void viewExperiment(inView ? null : experiment.id)}>{inView ? 'Back to my game' : 'Look at it'}</Button>
        <Tooltip content={thread.running ? 'Wait for Claude to finish, or stop it' : 'Choose the parts to bring into your game'}>
          <span><Button size="sm" variant="accent" icon={GitMerge} disabled={thread.running} onClick={() => void openBringIn(experiment.id)}>Bring into my game…</Button></span>
        </Tooltip>
      </span>
    </div>
  )
}

/** Claude's reply ends with "Try separately? <why>" (shared/agent-core.ts, Big changes). */
export const suggestsExperiment = (text: string): boolean => /^[\s*_>-]*Try (?:it )?separately\?/im.test(text.trim().split('\n').at(-1) ?? '')

/** Under such a reply: the two answers. */
export function SuggestedExperiment({ thread }: { thread: AgentThread }) {
  const inExperiment = useExperiments((s) => experimentOfThread(thread.id, s) !== null)
  const making = useExperiments((s) => s.making !== null)
  if (inExperiment) return null
  return (
    <div data-testid="suggested-experiment" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft/40 px-3 py-2 text-xs text-fg-muted">
      <Icon icon={FlaskConical} size={14} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-[1_1_10rem]">Try it in a copy of your game? Your game stays as it is until you bring in what you like.</span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <Button size="sm" variant="ghost" disabled={making} onClick={() => void agentStore.getState().send('Go ahead in my game.', { threadId: thread.id })}>In my game</Button>
        <Button size="sm" variant="accent" icon={FlaskConical} loading={making} onClick={async () => {
          if (await moveConversation(thread)) void agentStore.getState().send('Yes: go ahead, in the experiment.', { threadId: thread.id })
        }}>Try separately</Button>
      </span>
    </div>
  )
}

/** The flask in front of an experiment's conversation (tabs and the list). */
export function ExperimentMark({ threadId, className }: { threadId: string; className?: string }) {
  const name = useExperiments((s) => experimentOfThread(threadId, s)?.name ?? null)
  if (!name) return null
  return (
    <span role="img" aria-label={`Experiment: ${name}`} className={cn('flex shrink-0', className)}>
      <FlaskConical size={12} strokeWidth={2} className="text-accent" aria-hidden />
    </span>
  )
}

/** Throwing an experiment away asks first. */
export function ThrowAwayDialog() {
  const id = useExperiments((s) => s.discarding)
  const experiment = useExperiments((s) => s.list.find((e) => e.id === s.discarding) ?? null)
  const working = useAgentStore((s) => (experiment ? experimentWorking(experiment, s.threads) : false))
  return (
    <ConfirmDialog
      open={experiment !== null}
      onOpenChange={(open) => { if (!open) useExperiments.setState({ discarding: null }) }}
      title={`Throw away “${experiment?.name ?? ''}”?`}
      description={`${working ? 'Claude is still working in it and will be stopped. ' : ''}The copy of your game and its conversation${(experiment?.threads.length ?? 0) > 1 ? 's' : ''} go. Your game stays exactly as it is${experiment?.broughtIn ? ', with what you brought in' : ''}. The copy goes to the system trash.`}
      confirmLabel="Throw away"
      danger
      onConfirm={async () => { if (id) await throwAway(id) }}
    />
  )
}
