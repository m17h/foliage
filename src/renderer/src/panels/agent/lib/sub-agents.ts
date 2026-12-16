/** The sub-agents of a reply in words: "2 sub-agents working · 1 done". */
import type { SubAgent } from '@/store/agent'

const count = (n: number) => `${n} sub-agent${n === 1 ? '' : 's'}`

/** The first part names them, the rest only count: "3 sub-agents done · 1 didn’t finish". */
export function subAgentSummary(agents: readonly SubAgent[]): string {
  const of = (...states: SubAgent['state'][]) => agents.filter((a) => states.includes(a.state)).length
  const parts = ([[of('working'), 'working'], [of('done'), 'done'], [of('failed'), 'didn’t finish'], [of('stopped'), 'stopped']] as const).filter(([n]) => n)
  return parts.map(([n, word], i) => `${i ? n : count(n)} ${word}`).join(' · ')
}

export const SUB_AGENT_WORDS: Record<SubAgent['state'], string> = { working: 'Working', done: 'Done', failed: 'Didn’t finish', stopped: 'Stopped' }
