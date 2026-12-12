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

type WithoutThread<T> = T extends unknown ? Omit<T, 'threadId'> : never
function run(events: Array<WithoutThread<AgentEvent>>) {
  let thread = agent.createThread()
  for (const event of events) thread = agent.reduceThread(thread, { threadId: thread.id, ...event } as AgentEvent)
  return thread
}
const finished = (turnId: string) => ({ type: 'turn-finished' as const, turnId, outcome: 'completed' as const, error: null, usage: null })

describe('restore points in the conversation', () => {
  it('ends a reply that had a restore point with the place for "Undo Claude’s changes"', () => {
    const thread = run([
      { type: 'turn-started', turnId: 't1' },
      { type: 'checkpoint', turnId: 't1', checkpointId: 'cp-1', error: null },
      { type: 'text-delta', blockId: 'a', text: 'Done.' },
      finished('t1'),
    ])
    expect(thread.items.map((i) => i.kind)).toEqual(['text', 'reply-end'])
    expect(thread.items[1]).toMatchObject({ kind: 'reply-end', turnId: 't1', before: 'cp-1', after: null, changed: null, redo: null })
    expect(thread.checkpoint).toBeNull()
  })

  it('keeps usage with each reply and counts attempts without charging the next reply for the previous one', () => {
    const start = (toolCallId: string) => ({ type: 'tool-started' as const, toolCallId, name: 'read_file', kind: 'command' as const, title: 'Read', input: {} })
    const usage = { inputTokens: 17, outputTokens: 8, costUsd: null, durationMs: 635 }
    const thread = run([
      { type: 'turn-started', turnId: 't1' }, { type: 'checkpoint', turnId: 't1', checkpointId: 'cp-1', error: null },
      start('a'), start('a'), { type: 'tool-finished', toolCallId: 'a', ok: false, output: '' },
      start('b'), { type: 'tool-finished', toolCallId: 'b', ok: true, output: '' }, { ...finished('t1'), usage },
      { type: 'turn-started', turnId: 't2' }, { type: 'checkpoint', turnId: 't2', checkpointId: 'cp-2', error: null },
      finished('t2'),
    ])
    const rows = thread.items.filter(i => i.kind === 'reply-end')
    expect(rows[0]?.metrics).toMatchObject({ calls: 2, failures: 1, retried: 1, usage })
    expect(rows[1]?.metrics).toMatchObject({ calls: 0, failures: 0, retried: 0, usage: null })
    expect(thread.lastUsage).toBeNull()
  })

  it('says so when no restore point could be saved, and offers no undo', () => {
    const thread = run([
      { type: 'turn-started', turnId: 't1' },
      { type: 'checkpoint', turnId: 't1', checkpointId: null, error: 'disk full' },
      finished('t1'),
    ])
    expect(thread.items.map((i) => i.kind)).toEqual(['notice'])
    expect(thread.items[0]).toMatchObject({ tone: 'info' })
  })

  it('an interrupted reply can be undone too (it may have changed files before stopping)', () => {
    const thread = run([
      { type: 'turn-started', turnId: 't1' },
      { type: 'checkpoint', turnId: 't1', checkpointId: 'cp-1', error: null },
      { type: 'turn-finished', turnId: 't1', outcome: 'interrupted', error: null, usage: null },
    ])
    expect(thread.items.map((i) => i.kind)).toEqual(['notice', 'reply-end'])
  })

  it('undo restores "before" the files Claude changed in the reply; bringing back restores the undo’s own restore point', () => {
    const item = { kind: 'reply-end' as const, id: 'r', turnId: 't', before: 'b', after: 'a', changed: 2, redo: null }
    // Scoped to the reply: main restores only the files Claude changed in it (reply-ledger.ts).
    expect(agent.replyRestoreRequest(item)).toEqual({ target: 'b', from: 'b', to: 'a', expected: 'a', reply: 't' })
    expect(agent.replyRestoreRequest({ ...item, redo: 'u' })).toEqual({ target: 'u', from: 'b', to: 'a', expected: 'b', reply: 't', redo: true })
  })

  it('keeps the conversation finishing until the restore point after the reply is saved', () => {
    const thread = run([
      { type: 'turn-started', turnId: 't1' },
      { type: 'checkpoint', turnId: 't1', checkpointId: 'cp-1', error: null },
      finished('t1'),
    ])
    expect(thread.running).toBe(false)
    expect(thread.finishing).toBe(true)
  })

  it('shows what the host says the user must know (a lock check that could not be done)', () => {
    const thread = run([
      { type: 'turn-started', turnId: 't1' },
      { type: 'notice', tone: 'error', text: 'Couldn’t check your locks in scenes/a.scene.json.' },
    ])
    expect(thread.items.at(-1)).toMatchObject({ kind: 'notice', tone: 'error', text: 'Couldn’t check your locks in scenes/a.scene.json.' })
  })
})
