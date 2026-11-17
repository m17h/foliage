import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentRestorePlan, AgentSendRequest } from '@shared/agent'
import type { SaveReport } from './flush-editor'

const saves = vi.hoisted(() => ({ next: { ok: true, unsaved: [] } as SaveReport }))
vi.mock('./flush-editor', async (original) => ({
  ...await original<typeof import('./flush-editor')>(),
  flushEditorSaves: vi.fn(async () => saves.next),
}))

type AgentModule = typeof import('./agent')
let agent: AgentModule
const invoke = vi.fn()

beforeAll(async () => {
  // `lib/bridge` reads window.bridge at import time.
  vi.stubGlobal('window', { bridge: { invoke, on: vi.fn(() => () => undefined), send: vi.fn() } })
  agent = await import('./agent')
})
const store = () => agent.agentStore.getState()
const sends = () => invoke.mock.calls.filter((c) => c[0] === 'agent:send').map((c) => c[1] as AgentSendRequest)

beforeEach(() => {
  invoke.mockReset()
  invoke.mockImplementation(async () => ({ ok: true, value: null }))
  saves.next = { ok: true, unsaved: [] }
  store().reset()
})

describe('sending waits for the editor to have saved what the user sees', () => {
  it('does not send when a document could not be saved, says which, and keeps the message out of the conversation', async () => {
    saves.next = { ok: false, unsaved: [{ what: 'the scene', path: 'scenes/main.scene.json', error: 'disk full' }] }
    expect(await store().send('make a tree')).toBe(false)
    expect(sends()).toEqual([])
    const thread = store().threads[0]!
    expect(thread.running).toBe(false)
    expect(thread.items.some((i) => i.kind === 'user')).toBe(false)
    expect(thread.items.at(-1)).toMatchObject({ kind: 'notice', tone: 'error', text: expect.stringContaining("Couldn't save the scene scenes/main.scene.json (disk full).") })
  })

  it('takes no restore point after a reply until saving works, and offers to try again', async () => {
    const id = store().threads[0]!.id
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => ({ ...t, finishing: true, items: [{ kind: 'reply-end', id: 'r', turnId: 't1', before: 'cp', after: null, changed: null, redo: null }] })) }))
    saves.next = { ok: false, unsaved: [{ what: 'a tile map', path: 'maps/a.tilemap.json', error: null }] }
    await store().finishReply(id, 't1')
    expect(invoke.mock.calls.some((c) => c[0] === 'agent:saveCheckpoint')).toBe(false)
    // Other conversations are not held forever.
    expect(invoke).toHaveBeenCalledWith('agent:replyFinished', 't1')
    const thread = store().threads[0]!
    expect(thread.finishing).toBe(false)
    expect(thread.items[0]).toMatchObject({ kind: 'reply-end', blocked: expect.stringContaining('a tile map maps/a.tilemap.json') })
    // Try again: saves work now.
    saves.next = { ok: true, unsaved: [] }
    invoke.mockImplementation(async (channel: string) => (channel === 'agent:saveCheckpoint' ? { ok: true, value: { id: 'after', changed: 2 } } : { ok: true, value: null }))
    await store().finishReply(id, 't1')
    expect(store().threads[0]!.items[0]).toMatchObject({ after: 'after', changed: 2, blocked: null })
  })
})

describe('one conversation changes the project at a time', () => {
  it('refuses to send while another conversation is working', async () => {
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => ({ ...t, running: true, items: [{ kind: 'user', id: 'u', text: 'hi' }] })) }))
    store().newThread()
    expect(store().threads).toHaveLength(2)
    expect(await store().send('another thing')).toBe(false)
    expect(sends()).toEqual([])
    expect(store().threads.at(-1)!.items.at(-1)).toMatchObject({ kind: 'notice', text: expect.stringContaining('another conversation') })
  })
})

describe('Claude hears about undone replies', () => {
  it('tells the next message which reply was undone and which files are back, once', async () => {
    const id = store().threads[0]!.id
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => ({ ...t, items: [
      { kind: 'user', id: 'u1', text: 'first' }, { kind: 'reply-end', id: 'r1', turnId: 't1', before: 'b1', after: 'a1', changed: 1, redo: null },
      { kind: 'user', id: 'u2', text: 'second' }, { kind: 'reply-end', id: 'r2', turnId: 't2', before: 'b2', after: 'a2', changed: 2, redo: null },
    ] })) }))
    const plan: AgentRestorePlan = { revert: ['scenes/main.scene.json'], recreate: [], remove: ['scripts/bat.ts'], laterEdits: [], unavailable: [], conflicts: [], kept: [], seen: { 'scenes/main.scene.json': 'h1', 'scripts/bat.ts': 'h2' } }
    invoke.mockImplementation(async (channel: string) => (channel === 'agent:restore'
      ? { ok: true, value: { stale: false, plan, savedAs: 'u', failed: [], restored: ['scenes/main.scene.json', 'scripts/bat.ts'] } }
      : { ok: true, value: null }))
    expect(await store().restoreReply(id, 'r2', { plan, include: [] })).toEqual({ ok: true, value: { failed: [] } })
    // The confirmation is bound to the files as previewed.
    expect(invoke).toHaveBeenCalledWith('agent:restore', expect.objectContaining({ reply: 't2', seen: plan.seen, include: [] }))
    await store().send('next')
    expect(sends()[0]?.context?.undone).toEqual([{ reply: 2, action: 'undone', files: ['scenes/main.scene.json', 'scripts/bat.ts'] }])
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => ({ ...t, running: false })) }))
    await store().send('and then')
    expect(sends()[1]?.context?.undone).toBeUndefined()
  })

  it('shows the new plan instead of writing when the files changed since the preview', async () => {
    const id = store().threads[0]!.id
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => ({ ...t, items: [{ kind: 'reply-end', id: 'r1', turnId: 't1', before: 'b1', after: 'a1', changed: 1, redo: null }] })) }))
    const plan: AgentRestorePlan = { revert: ['a.ts'], recreate: [], remove: [], laterEdits: [], unavailable: [], conflicts: [], kept: [], seen: { 'a.ts': 'h1' } }
    const fresh = { ...plan, laterEdits: ['a.ts'], seen: { 'a.ts': 'h2' } }
    invoke.mockImplementation(async () => ({ ok: true, value: { stale: true, plan: fresh } }))
    expect(await store().restoreReply(id, 'r1', { plan, include: [] })).toEqual({ ok: true, value: { stale: fresh } })
    expect(store().threads[0]!.items[0]).toMatchObject({ redo: null })
    expect(store().threads[0]!.undoNotes).toEqual([])
  })
})
