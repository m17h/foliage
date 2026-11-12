import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/agent'

type AgentModule = typeof import('./agent')
let agent: AgentModule

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', {
    bridge: { invoke: vi.fn(async () => undefined), on: vi.fn(() => () => undefined), send: vi.fn() },
  })
  agent = await import('./agent')
})

/** `Omit` that distributes over the event union. */
type WithoutThread<T> = T extends unknown ? Omit<T, 'threadId'> : never

function run(events: Array<WithoutThread<AgentEvent>>) {
  let thread = agent.createThread()
  for (const event of events) {
    thread = agent.reduceThread(thread, { threadId: thread.id, ...event } as AgentEvent)
  }
  return thread
}

describe('reduceThread', () => {
  it('appends deltas to their block and keeps blocks in arrival order', () => {
    const thread = run([
      { type: 'turn-started', turnId: 't1' },
      { type: 'thinking-delta', blockId: 'a', text: 'Hm' },
      { type: 'text-delta', blockId: 'b', text: 'Hel' },
      { type: 'text-delta', blockId: 'b', text: 'lo' },
      { type: 'tool-started', toolCallId: 'c', name: 'Read', kind: 'read', title: 'Read a.txt', input: {} },
      { type: 'text-delta', blockId: 'd', text: 'Done' },
    ])
    expect(thread.running).toBe(true)
    expect(thread.items.map((i) => i.kind)).toEqual(['thinking', 'text', 'tool', 'text'])
    expect(thread.items[1]).toMatchObject({ kind: 'text', text: 'Hello' })
  })

  it('tracks a tool call through permission and completion', () => {
    const thread = run([
      { type: 'tool-started', toolCallId: 'c', name: 'Bash', kind: 'command', title: 'Run ls', input: {} },
      { type: 'permission-request', requestId: 'p', toolCallId: 'c', name: 'Bash', kind: 'command', title: 'Run ls', input: {} },
      { type: 'permission-resolved', requestId: 'p', decision: 'allow' },
      { type: 'tool-finished', toolCallId: 'c', ok: true, output: 'a.txt' },
    ])
    expect(thread.items).toHaveLength(1)
    expect(thread.items[0]).toMatchObject({
      kind: 'tool',
      status: 'ok',
      output: 'a.txt',
      permission: { requestId: 'p', state: 'allow' },
    })
  })

  it('creates a tool item for a permission request that arrives first, then merges the start', () => {
    const thread = run([
      { type: 'permission-request', requestId: 'p', toolCallId: 'c', name: 'Write', kind: 'edit', title: 'Write a', input: {} },
      { type: 'tool-started', toolCallId: 'c', name: 'Write', kind: 'edit', title: 'Write a.txt', input: { x: 1 } },
      { type: 'permission-resolved', requestId: 'p', decision: 'deny' },
    ])
    expect(thread.items).toHaveLength(1)
    expect(thread.items[0]).toMatchObject({
      title: 'Write a.txt',
      status: 'error',
      permission: { state: 'deny' },
    })
  })

  it('closes out running tools, records usage and adds a notice on failure', () => {
    const thread = run([
      { type: 'turn-started', turnId: 't1' },
      { type: 'tool-started', toolCallId: 'c', name: 'Bash', kind: 'command', title: 'Run', input: {} },
      {
        type: 'turn-finished',
        turnId: 't1',
        outcome: 'error',
        error: 'Rate limited',
        usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.01, durationMs: 100 },
      },
    ])
    expect(thread.running).toBe(false)
    expect(thread.items[0]).toMatchObject({ status: 'error' })
    expect(thread.items.at(-1)).toMatchObject({ kind: 'notice', tone: 'error', text: 'Rate limited' })
    expect(thread.totalTokens).toBe(15)
    expect(thread.totalCostUsd).toBeCloseTo(0.01)
  })

  it('returns the same thread for events that change nothing', () => {
    const thread = agent.createThread()
    expect(
      agent.reduceThread(thread, { threadId: thread.id, type: 'tool-finished', toolCallId: 'x', ok: true, output: '' }),
    ).toBe(thread)
    expect(agent.reduceThread(thread, { threadId: thread.id, type: 'text-delta', blockId: 'b', text: '' })).toBe(thread)
  })
})
