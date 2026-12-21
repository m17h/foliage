import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, AgentRestorePlan, AgentSendRequest } from '@shared/agent'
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
  it('does not start a reply if the experiment editor cannot confirm its saves', async () => {
    const { useExperiments } = await import('./experiments')
    const previous = useExperiments.getState()
    useExperiments.setState({ list: [{
      id: 'night', name: 'Night', home: '/game', dir: '/copy', createdAt: 1,
      threads: [store().activeThreadId], broughtIn: null,
    }] })
    try {
      invoke.mockRejectedValueOnce(new Error('Editor disconnected'))
      expect(await store().send('add a moon')).toBe(false)
      expect(invoke).toHaveBeenCalledWith('experiments:flush', '/copy')
      expect(sends()).toHaveLength(0)
      expect(store().threads[0]!.items.at(-1)).toMatchObject({ kind: 'notice', text: expect.stringContaining('Editor disconnected') })
    } finally {
      useExperiments.setState(previous)
    }
  })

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

const threadOf = (id: string) => store().threads.find((t) => t.id === id)!
const event = (e: Record<string, unknown> & { threadId: string }) =>
  agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => (t.id === e.threadId ? agent.reduceThread(t, e as unknown as AgentEvent) : t)) }))
/** Claude's reply ends (as main says it), and the editor saves after it. */
async function ends(threadId: string, outcome = 'completed') {
  event({ threadId, type: 'turn-finished', turnId: 'turn', outcome, error: null, usage: null })
  await store().finishReply(threadId, 'turn')
  await new Promise((r) => setTimeout(r, 0))
}

describe('several conversations at once', () => {
  it('sends while another works, each with its own model, reasoning and mode', async () => {
    const first = store().activeThreadId
    store().setModel('opus')
    store().setEffort('high')
    expect(await store().send('add bats')).toBe(true)
    store().newThread()
    const second = store().activeThreadId
    expect(second).not.toBe(first)
    // A new one starts with the last choices; changing them leaves the other alone.
    store().setEffort('low')
    store().setPermissionMode('auto')
    expect(await store().send('title screen')).toBe(true)
    expect(sends().map((r) => [r.threadId, r.title, r.model, r.effort, r.permissionMode])).toEqual([
      [first, 'add bats', 'opus', 'high', 'accept-edits'], [second, 'title screen', 'opus', 'low', 'auto'],
    ])
    expect(threadOf(first).settings.effort).toBe('high')
    expect(store().threads.filter((t) => t.running)).toHaveLength(2)
    store().setModel(null)
    store().setEffort(null)
    store().setPermissionMode('accept-edits')
  })

  it('closing a tab keeps the conversation, a working one stays, deleting stops and forgets it', async () => {
    const first = store().activeThreadId
    await store().send('one')
    store().closeThread(first)
    expect(threadOf(first).open).toBe(true)
    await ends(first)
    store().newThread()
    const second = store().activeThreadId
    store().selectThread(first)
    store().closeThread(first)
    expect(threadOf(first)).toMatchObject({ open: false })
    expect(store().activeThreadId).toBe(second)
    store().renameThread(first, '  My   bats ')
    expect(threadOf(first)).toMatchObject({ title: 'My bats', renamed: true })
    store().deleteThread(first)
    expect(store().threads.map((t) => t.id)).toEqual([second])
    expect(invoke).toHaveBeenCalledWith('agent:disposeThread', first)
    store().deleteThread(second)
    expect(store().threads).toHaveLength(1)
    expect(store().threads[0]!.id).toBe(store().activeThreadId)
  })
})

describe('steering and queueing while Claude works', () => {
  it('hands a message to the reply in progress, and shows when it was read', async () => {
    const id = store().activeThreadId
    await store().send('build a house')
    expect(await store().steer('make it red')).toBe(true)
    const steer = invoke.mock.calls.find((c) => c[0] === 'agent:steer')![1] as { id: string; text: string; threadId: string }
    expect(steer).toMatchObject({ threadId: id, text: 'make it red' })
    expect(threadOf(id).items.at(-1)).toMatchObject({ kind: 'user', id: steer.id, steer: 'sending' })
    event({ threadId: id, type: 'steer', id: steer.id, state: 'read' })
    expect(threadOf(id).items.at(-1)).toMatchObject({ steer: 'read' })
    expect(sends()).toHaveLength(1)
  })

  it('never loses a message that came too late: it is sent as the next one', async () => {
    const id = store().activeThreadId
    await store().send('build a house')
    invoke.mockImplementation(async (channel: string) => (channel === 'agent:steer' ? { ok: false, error: 'over' } : { ok: true, value: null }))
    await store().steer('make it red')
    expect(threadOf(id).queue.map((q) => q.text)).toEqual(['make it red'])
    await ends(id)
    expect(sends().map((r) => r.text)).toEqual(['build a house', 'make it red'])
    expect(threadOf(id).queue).toEqual([])
  })

  it('sends what waits one by one as replies end', async () => {
    const id = store().activeThreadId
    await store().send('one')
    store().enqueue('two')
    store().enqueue('three')
    store().moveQueued(id, threadOf(id).queue[1]!.id, 0)
    expect(sends()).toHaveLength(1)
    await ends(id)
    expect(sends().map((r) => r.text)).toEqual(['one', 'three'])
    await ends(id)
    expect(sends().map((r) => r.text)).toEqual(['one', 'three', 'two'])
    await ends(id)
    expect(sends()).toHaveLength(3)
  })

  it('holds the queue after a stop until the user goes on, and keeps an unread message in it', async () => {
    const id = store().activeThreadId
    await store().send('one')
    store().enqueue('two')
    await store().steer('quick note')
    const steer = invoke.mock.calls.find((c) => c[0] === 'agent:steer')![1] as { id: string }
    event({ threadId: id, type: 'steer', id: steer.id, state: 'missed' })
    await ends(id, 'interrupted')
    expect(sends()).toHaveLength(1)
    expect(threadOf(id)).toMatchObject({ queueHeld: true, queue: [{ text: 'quick note' }, { text: 'two' }] })
    expect(threadOf(id).items.some((i) => i.kind === 'user' && i.text === 'quick note')).toBe(false)
    // Edited away; the rest goes on.
    expect(store().takeQueued(id, steer.id)?.text).toBe('quick note')
    await store().resumeQueue(id)
    expect(sends().map((r) => r.text)).toEqual(['one', 'two'])
  })

  it('after a stop, what the user writes goes first and the queue follows it', async () => {
    const id = store().activeThreadId
    await store().send('one')
    store().enqueue('two')
    await ends(id, 'interrupted')
    await store().send('no, like this')
    expect(sends().map((r) => r.text)).toEqual(['one', 'no, like this'])
    await ends(id)
    expect(sends().map((r) => r.text)).toEqual(['one', 'no, like this', 'two'])
  })

  it('a message that could not be sent keeps its place, and says why', async () => {
    const id = store().activeThreadId
    await store().send('one')
    store().enqueue('two')
    invoke.mockImplementation(async (channel: string) => (channel === 'agent:send' ? { ok: false, error: 'Claude Code is missing.' } : { ok: true, value: null }))
    await ends(id)
    expect(threadOf(id)).toMatchObject({ running: false, queueHeld: true, queue: [{ text: 'two' }] })
    expect(threadOf(id).items.at(-1)).toMatchObject({ kind: 'notice', text: 'Claude Code is missing.' })
  })

  it('steers with a waiting message, unless it carries a pixel-art limit', async () => {
    const id = store().activeThreadId
    await store().send('one')
    store().enqueue('two')
    expect(await store().sendQueued(id, threadOf(id).queue[0]!.id)).toBe(true)
    expect(threadOf(id).queue).toEqual([])
    const { setDraftScope, draftScope } = await import('./pixel-scope')
    const limit = { path: 'art/hero.pixel.json', frames: [1], layer: null, area: null }
    setDraftScope(id, limit)
    store().enqueue('only this frame')
    expect(draftScope(id)).toBeNull()
    expect(await store().sendQueued(id, threadOf(id).queue[0]!.id)).toBe(false)
    await ends(id)
    expect(sends().at(-1)).toMatchObject({ text: 'only this frame', context: { pixelLimit: limit } })
  })
})

describe('conversations kept with the project', () => {
  it('keeps the provider with its replies and defaults existing untagged projects to Claude', async () => {
    const { toRecord, fromRecord } = await import('./agent-persist')
    const thread = threadOf(store().activeThreadId)
    const record = toRecord({ ...thread, provider: 'codex', sessionId: 'codex-session', items: [{
      kind: 'reply-end', id: 'r', provider: 'codex', turnId: 't', before: 'before', after: 'after', changed: 1, redo: null,
    }] })
    const restored = fromRecord(record, () => thread.settings)
    expect(restored).toMatchObject({ provider: 'codex', sessionId: 'codex-session', items: [{ provider: 'codex' }] })
    const legacy = toRecord(thread)
    delete (legacy.data as Record<string, unknown>).provider
    expect(fromRecord(legacy, () => thread.settings)?.provider).toBe('claude')
  })

  it('lists them, opens where the user left off, reads messages when shown, and goes on with the session', async () => {
    const { toRecord } = await import('./agent-persist')
    await store().send('build a house')
    const id = store().activeThreadId
    event({ threadId: id, type: 'session', sessionId: 'session-123', model: 'm' })
    event({ threadId: id, type: 'text-delta', blockId: 'b', text: 'Here is **your** house.' })
    const totals = { input: 5, output: 1, cost: 0, cacheReadInputTokens: 2, cacheCreationInputTokens: 1 }
    event({ threadId: id, type: 'turn-finished', turnId: 'turn', outcome: 'completed', error: null, usage: null, totals })
    const record = JSON.parse(JSON.stringify(toRecord(threadOf(id)))) as ReturnType<typeof toRecord>
    expect(record).toMatchObject({ title: 'build a house', open: true, preview: 'Here is your house.' })

    store().reset()
    invoke.mockImplementation(async (channel: string) => (channel === 'agent:readConversation' ? record : { ok: true, value: null }))
    store().addKept([{ id: 'older', title: 'Older', updatedAt: 1, open: false, preview: 'x' }, record])
    expect(store().activeThreadId).toBe(id)
    expect(store().threads.map((t) => [t.id, t.loaded])).toEqual([['older', false], [id, false]])
    // Not before its messages are here.
    expect(await store().send('too early')).toBe(false)
    await vi.waitFor(() => expect(threadOf(id).loaded).toBe(true))
    expect(threadOf(id).items.map((i) => i.kind)).toEqual(['user', 'text'])
    await store().send('and a garden')
    expect(sends().at(-1)).toMatchObject({ threadId: id, title: 'build a house', resume: { sessionId: 'session-123', totals } })
  })

  it('comes back stopped but undoable when the app closed while Claude worked; nothing is sent by itself', async () => {
    const { toRecord, fromRecord } = await import('./agent-persist')
    const id = store().activeThreadId
    await store().send('build')
    event({ threadId: id, type: 'turn-started', turnId: 't9' })
    event({ threadId: id, type: 'checkpoint', turnId: 't9', checkpointId: 'cp-9', error: null })
    event({ threadId: id, type: 'tool-started', toolCallId: 'w', name: 'Write', kind: 'edit', title: 'Write a.ts', input: { file_path: 'a.ts', content: 'x'.repeat(50_000) } })
    store().enqueue('then this')
    await store().steer('unread')
    const record = JSON.parse(JSON.stringify(toRecord(threadOf(id)))) as ReturnType<typeof toRecord>
    expect(JSON.stringify(record).length).toBeLessThan(12_000)
    const back = fromRecord(record, agent.parseSettings)!
    expect(back.items.map((i) => i.kind)).toEqual(['user', 'tool', 'notice', 'reply-end'])
    expect(back.items[1]).toMatchObject({ status: 'error', input: { file_path: 'a.ts' } })
    expect(back.items[3]).toMatchObject({ turnId: 't9', before: 'cp-9', changed: -1 })
    expect(back.queue.map((q) => q.text)).toEqual(['unread', 'then this'])
    expect(back.queueHeld).toBe(true)
    expect(fromRecord({ ...record, data: null }, agent.parseSettings)).toBeNull()
  })
})

describe('read-only agent reply review', () => {
  it('flushes pending edits before comparing, blocks on failure and never restores', async () => {
    const id = store().activeThreadId
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => ({ ...t, items: [
      { kind: 'reply-end', id: 'r', turnId: 'turn', before: 'start', after: 'end', changed: 1, redo: null },
    ] })) }))
    saves.next = { ok: false, unsaved: [{ what: 'the scene', path: 'main.scene.json', error: 'disk full' }] }
    invoke.mockClear()
    expect(await store().reviewReply(id, 'r')).toMatchObject({ ok: false, error: expect.stringContaining('disk full') })
    expect(invoke).not.toHaveBeenCalled()
    saves.next = { ok: true, unsaved: [] }
    invoke.mockResolvedValueOnce({ ok: true, value: { files: [], omitted: 0 } })
    expect(await store().reviewReply(id, 'r')).toMatchObject({ ok: true })
    expect(invoke).toHaveBeenCalledWith('agent:reviewReply', expect.objectContaining({ reply: 'turn', from: 'start', to: 'end' }))
    expect(invoke).toHaveBeenCalledOnce()
    expect(threadOf(id).items[0]).toMatchObject({ after: 'end', redo: null })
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

describe('switching providers', () => {
  beforeEach(() => {
    store().switchProvider('claude', false)
    store().setModel(null)
    store().setEffort(null)
  })

  it('shows only visible messages, sends that exact handoff once and starts a fresh session', async () => {
    const id = store().activeThreadId
    store().setModel('opus')
    store().setEffort('high')
    await store().send('Build a cottage')
    event({ threadId: id, type: 'session', sessionId: 'private-id', model: 'opus' })
    event({ threadId: id, type: 'thinking-delta', blockId: 'hidden', text: 'private reasoning' })
    event({ threadId: id, type: 'tool-started', toolCallId: 't', name: 'Read', kind: 'read', title: 'Read', input: { content: 'private token' } })
    event({ threadId: id, type: 'text-delta', blockId: 'answer', text: 'Cottage built.' })
    await ends(id)
    const before = threadOf(id)
    const preview = agent.providerHandoff(before)
    expect(preview).toContain('Build a cottage')
    expect(preview).toContain('Cottage built.')
    expect(preview).not.toContain('private')
    invoke.mockClear()
    store().switchProvider('codex', true)
    expect(invoke).not.toHaveBeenCalled()
    expect(threadOf(id).items).toBe(before.items)
    expect(threadOf(id)).toMatchObject({
      provider: 'codex', sessionId: null, activeModel: null, sessionTotals: null, pendingHandoff: preview,
    })
    store().setModel('codex-test')
    store().setEffort('medium')
    expect(await store().send('Paint it')).toBe(true)
    expect(invoke).toHaveBeenCalledWith('agent:disposeThread', id)
    expect(sends()[0]).toMatchObject({ provider: 'codex', model: 'codex-test', text: preview + '\n\nPaint it' })
    expect(sends()[0]).not.toHaveProperty('resume')
    expect(JSON.stringify(sends())).not.toContain('private')
    event({ threadId: id, type: 'session', sessionId: 'private-codex-id', model: 'codex-test' })
    await ends(id)
    expect(await store().send('Add a window')).toBe(true)
    expect(sends()[1]?.text).toBe('Add a window')
    await ends(id)
    store().switchProvider('claude', false)
    expect(threadOf(id).settings).toMatchObject({ model: 'opus', effort: 'high' })
    expect(await store().send('Make it tall')).toBe(true)
    expect(sends()[2]).toMatchObject({ provider: 'claude', model: 'opus', text: 'Make it tall' })
    expect(sends()[2]).not.toHaveProperty('resume')
    await ends(id)
    store().switchProvider('codex', false)
    store().newThread()
    expect(threadOf(store().activeThreadId)).toMatchObject({ provider: 'codex', settings: { model: 'codex-test', effort: 'medium' } })
  })

  it('keeps which tools a Codex session has, with a recap of only what Codex was told', async () => {
    const id = store().activeThreadId
    await store().send('Only for Claude')
    await ends(id)
    store().switchProvider('codex', false)
    await store().send('Build a tower')
    event({ threadId: id, type: 'session', sessionId: 'codex-session', model: null, tools: 'abc' })
    event({ threadId: id, type: 'text-delta', blockId: 'tower', text: 'Tower built.' })
    await ends(id)
    const { toRecord, fromRecord } = await import('./agent-persist')
    expect(fromRecord(toRecord(threadOf(id)), agent.parseSettings)!.sessionTools).toBe('abc')
    invoke.mockClear()
    await store().send('Make it taller')
    const { resume, text } = sends()[0]!
    expect(text).toBe('Make it taller')
    expect(resume).toMatchObject({ sessionId: 'codex-session', tools: 'abc' })
    expect(resume!.recap).toMatch(/Build a tower[^]*Tower built\./)
    expect(resume!.recap).not.toContain('Claude')
    expect(resume!.recap).not.toContain('taller')
    await ends(id)
    store().switchProvider('claude', false)
    expect(threadOf(id).sessionTools).toBeUndefined()
  })

  it('retains a preview on failure and can remove it before retrying, even after a double switch', async () => {
    const id = store().activeThreadId
    await store().send('Do not share this')
    event({ threadId: id, type: 'session', sessionId: 'original', model: 'opus' })
    await ends(id)
    store().switchProvider('codex', true)
    store().switchProvider('claude', true)
    const { toRecord, fromRecord } = await import('./agent-persist')
    const saved = fromRecord(toRecord(threadOf(id)), agent.parseSettings)!
    expect(saved.pendingHandoff).toContain('Do not share this')
    expect(saved.sessionId).toBeNull()
    expect(agent.currentProviderItems(threadOf(id))).toEqual([])
    invoke.mockClear()
    invoke.mockImplementationOnce(async () => undefined).mockImplementationOnce(async () => ({ ok: false, error: 'Offline' }))
    expect(await store().send('Retry')).toBe(false)
    expect(threadOf(id).pendingHandoff).toBe(saved.pendingHandoff)
    store().clearHandoff()
    expect(await store().send('Try again')).toBe(true)
    expect(sends()[1]?.text).toBe('Try again')
    expect(sends()[1]).not.toHaveProperty('resume')
    expect(JSON.stringify(sends()[1])).not.toContain('Do not share this')
    expect(invoke.mock.calls.filter(([channel]) => channel === 'agent:disposeThread')).toHaveLength(2)
  })

  it('holds the provider through loading, a reply, the checkpoint and queued messages', async () => {
    const id = store().activeThreadId
    const blocked = () => {
      store().switchProvider('codex', true)
      expect(threadOf(id).provider).toBe('claude')
    }
    await store().send('Add a moon')
    blocked()
    event({ threadId: id, type: 'turn-finished', turnId: 'turn', outcome: 'completed', error: null, usage: null })
    blocked()
    await store().finishReply(id, 'turn')
    agent.agentStore.setState({ threads: [{ ...threadOf(id), queueHeld: true }] })
    store().enqueue('And stars')
    blocked()
    agent.agentStore.setState({ threads: [{ ...threadOf(id), queue: [], loaded: false }] })
    blocked()
  })
})

describe('Stop asks first, unless the user turned that off', () => {
  const interrupts = () => invoke.mock.calls.filter((c) => c[0] === 'agent:interrupt')
  const running = () => {
    const id = store().activeThreadId
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => (t.id === id ? { ...t, running: true } : t)) }))
    return id
  }

  it('asks before stopping by default, and stops only when the user confirms', async () => {
    store().setConfirmStop(true)
    const id = running()
    await store().requestStop(id)
    expect(store().stopAsk).toBe(id)
    expect(interrupts()).toHaveLength(0)
    store().cancelStop()
    expect(store().stopAsk).toBeNull()
    expect(interrupts()).toHaveLength(0)
    await store().requestStop(id)
    await store().interrupt(id)
    expect(interrupts()).toEqual([['agent:interrupt', id]])
    expect(store().stopAsk).toBeNull()
  })

  it('stops at once when asking is turned off, and remembers the choice', async () => {
    store().setConfirmStop(false)
    try {
      expect(globalThis.localStorage?.getItem('foliage.agent.confirm-stop') ?? '0').toBe('0')
      const id = running()
      await store().requestStop(id)
      expect(store().stopAsk).toBeNull()
      expect(interrupts()).toEqual([['agent:interrupt', id]])
    } finally { store().setConfirmStop(true) }
  })

  it('has nothing to ask about when no reply is running', async () => {
    await store().requestStop()
    expect(store().stopAsk).toBeNull()
    expect(interrupts()).toHaveLength(0)
  })
})

describe('what is tagged stays with its message', () => {
  const tags = [{ id: 'a', label: 'Crate 3', kind: 'object', ref: { id: 'crate-3' }, facts: { id: 'crate-3' }, picture: { mimeType: 'image/jpeg' as const, base64: 'QUJD', width: 8, height: 8 } }]

  it('goes with a sent message, which is named without brackets and kept without its pictures', async () => {
    const { fromRecord, toRecord } = await import('./agent-persist')
    expect(await store().send('Make [Crate 3] bigger', { tags })).toBe(true)
    expect(sends()[0]).toMatchObject({ text: 'Make [Crate 3] bigger', tags: [{ label: 'Crate 3', picture: { base64: 'QUJD' } }] })
    const thread = store().threads[0]!
    expect(thread.title).toBe('Make Crate 3 bigger')
    expect(thread.items.find((i) => i.kind === 'user')).toMatchObject({ tags: [{ label: 'Crate 3' }] })
    const record = JSON.parse(JSON.stringify(toRecord(thread))) as ReturnType<typeof toRecord>
    expect(JSON.stringify(record)).not.toContain('QUJD')
    const back = fromRecord(record, () => thread.settings)
    expect(back?.items.find((i) => i.kind === 'user')).toMatchObject({ text: 'Make [Crate 3] bigger', tags: [{ label: 'Crate 3', ref: { id: 'crate-3' } }] })
  })

  it('goes with a message that waits, pictures too, also when it is kept meanwhile', async () => {
    const { fromRecord, toRecord } = await import('./agent-persist')
    const id = store().activeThreadId
    agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => ({ ...t, running: true })) }))
    store().enqueue('Then [Crate 3]', id, tags)
    const thread = store().threads[0]!
    expect(thread.queue[0]).toMatchObject({ text: 'Then [Crate 3]', tags })
    const back = fromRecord(JSON.parse(JSON.stringify(toRecord(thread))) as ReturnType<typeof toRecord>, () => thread.settings)
    expect(back?.queue[0]).toMatchObject({ tags })
    expect(await store().steer('And [Crate 3]', id, tags)).toBe(true)
    expect(invoke.mock.calls.find((c) => c[0] === 'agent:steer')![1]).toMatchObject({ text: 'And [Crate 3]', tags: [{ label: 'Crate 3' }] })
  })
})
