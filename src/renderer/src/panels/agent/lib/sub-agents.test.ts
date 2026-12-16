import { expect, it } from 'vitest'
import type { SubAgent } from '@/store/agent'
import { subAgentSummary } from './sub-agents'

const agents = (...states: SubAgent['state'][]) => states.map((state, i) => ({ id: String(i), title: 'Part', state }))

it('counts sub-agents by what became of them', () => {
  expect(subAgentSummary(agents('working'))).toBe('1 sub-agent working')
  expect(subAgentSummary(agents('working', 'done', 'working'))).toBe('2 sub-agents working · 1 done')
  expect(subAgentSummary(agents('done', 'done'))).toBe('2 sub-agents done')
  expect(subAgentSummary(agents('failed', 'done', 'stopped'))).toBe('1 sub-agent done · 1 didn’t finish · 1 stopped')
})
