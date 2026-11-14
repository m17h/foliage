import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/agent'

let agent: typeof import('./agent')
beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(async () => undefined), on: vi.fn(() => () => undefined), send: vi.fn() } })
  agent = await import('./agent')
})

describe('approval for a connected service', () => {
  it('keeps what the call makes and costs on the pending card', () => {
    let thread = agent.createThread()
    const connection = { connection: 'pixellab' as const, service: 'PixelLab', action: 'Create character', subject: 'knight', spends: true, changesLibrary: false, estimate: 'about 2 generations' }
    const events: AgentEvent[] = [
      { threadId: thread.id, type: 'tool-started', toolCallId: 'c', name: 'mcp__pixellab__create_character', kind: 'other', title: 'PixelLab · Create character “knight”', input: { description: 'knight' } },
      { threadId: thread.id, type: 'permission-request', requestId: 'p', toolCallId: 'c', name: 'mcp__pixellab__create_character', kind: 'other', title: 'PixelLab · Create character “knight”', input: { description: 'knight' }, connection },
    ]
    for (const event of events) thread = agent.reduceThread(thread, event)
    expect(thread.items.at(-1)).toMatchObject({ kind: 'tool', permission: { state: 'pending', connection } })
    thread = agent.reduceThread(thread, { threadId: thread.id, type: 'permission-resolved', requestId: 'p', decision: 'allow-always' })
    expect(thread.items.at(-1)).toMatchObject({ permission: { state: 'allow-always', connection } })
  })
})
