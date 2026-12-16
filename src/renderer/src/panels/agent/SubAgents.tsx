/** Sub-agents of the reply in progress, above the composer: how many work and are done, and which, on a click. */
import { useState } from 'react'
import { Check, ChevronRight, CircleAlert, Square } from 'lucide-react'
import { Collapse, Icon } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { AgentThread, SubAgent } from '@/store/agent'
import { SUB_AGENT_WORDS, subAgentSummary } from './lib/sub-agents'

function Mark({ state }: { state: SubAgent['state'] }) {
  return (
    <span className="flex size-3.5 shrink-0 items-center justify-center">
      {state === 'working' ? <span className="agent-ring" />
        : state === 'done' ? <Icon icon={Check} size={13} className="text-success/70" />
        : state === 'failed' ? <Icon icon={CircleAlert} size={13} className="text-warning" />
        : <Icon icon={Square} size={10} className="text-fg-subtle" />}
    </span>
  )
}

export function SubAgentList({ agents }: { agents: readonly SubAgent[] }) {
  return (
    <ul className="flex max-h-36 flex-col overflow-y-auto">
      {agents.map((agent) => (
        <li key={agent.id} className="flex min-h-6 items-center gap-2 px-1.5 text-xs">
          <Mark state={agent.state} />
          <span className="min-w-0 flex-1 truncate text-fg-muted" title={agent.title}>{agent.title}</span>
          <span className="shrink-0 text-2xs text-fg-subtle">{SUB_AGENT_WORDS[agent.state]}</span>
        </li>
      ))}
    </ul>
  )
}

export function SubAgents({ thread }: { thread: AgentThread }) {
  const [open, setOpen] = useState(false)
  const agents = thread.subAgents
  const shown = thread.running && agents.length > 0
  const overall: SubAgent['state'] = agents.some((a) => a.state === 'working') ? 'working' : agents.some((a) => a.state === 'failed') ? 'failed' : 'done'
  return (
    <Collapse open={shown}>
      <section aria-label="Sub-agents" data-testid="sub-agents" className="mx-2 mb-1.5 rounded-lg border border-line bg-panel p-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-6 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs text-fg-muted transition-colors duration-100 hover:bg-hover hover:text-fg focus-visible:outline-accent"
        >
          <Mark state={overall} />
          <span role="status" className="min-w-0 flex-1 truncate tabular">{subAgentSummary(agents)}</span>
          <Icon icon={ChevronRight} size={13} className={cn('shrink-0 text-fg-subtle transition-transform duration-150 ease-out', open && 'rotate-90')} />
        </button>
        <Collapse open={open}><SubAgentList agents={agents} /></Collapse>
      </section>
    </Collapse>
  )
}
