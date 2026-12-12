import { expect, it, vi } from 'vitest'
import { draftAgentRequest } from './agent-handoff'

const { drafts, agent, focus } = vi.hoisted(() => ({
  drafts: {} as Record<string, string>,
  agent: { activeThreadId: '' },
  focus: vi.fn(),
}))
vi.mock('@/store/agent', () => ({ agentStore: { getState: () => agent } }))
vi.mock('@/panels/agent/lib/ui-store', () => ({ useAgentUi: { getState: () => ({
  drafts, setDraft: (id: string, value: string) => { drafts[id] = value },
}) } }))
vi.mock('./commands', () => ({ focusAgentInput: focus }))

it('replaces only the generated repair request, even after switching conversations', () => {
  agent.activeThreadId = 'farm'
  drafts.farm = '  Keep my custom path. '
  draftAgentRequest('Fix the well')
  expect(drafts.farm).toBe('  Keep my custom path. \n\nFix the well')
  agent.activeThreadId = 'rings'
  draftAgentRequest('Fix the ring')
  agent.activeThreadId = 'farm'
  draftAgentRequest('Fix the pie')
  draftAgentRequest('Fix the pie')
  expect(drafts.farm).toBe('  Keep my custom path. \n\nFix the pie')
  expect(drafts.rings).toBe('Fix the ring')
  expect(focus).toHaveBeenCalled()
})

it('preserves edited requests and never treats matching user text as generated', () => {
  agent.activeThreadId = 'notes'
  drafts.notes = 'Please fix the score'
  draftAgentRequest('fix the score')
  draftAgentRequest('Check health')
  expect(drafts.notes).toBe('Please fix the score\n\nCheck health')
  drafts.notes += ' after two hits'
  draftAgentRequest('Check inventory')
  expect(drafts.notes).toBe('Please fix the score\n\nCheck health after two hits\n\nCheck inventory')
})
