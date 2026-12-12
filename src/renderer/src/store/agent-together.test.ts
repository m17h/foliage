import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, AgentSendRequest } from '@shared/agent'

vi.mock('./flush-editor', async (original) => ({ ...await original<typeof import('./flush-editor')>(), flushEditorSaves: vi.fn(async () => ({ ok: true, unsaved: [] })) }))

let agent: typeof import('./agent')
let stop: () => void
const invoke = vi.fn()
beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke, on: vi.fn(() => () => undefined), send: vi.fn() } })
  agent = await import('./agent')
  stop = (await import('./agent-together')).startTogether()
})
afterAll(() => stop())
const store = () => agent.agentStore.getState()
const sends = () => invoke.mock.calls.filter((c) => c[0] === 'agent:send').map((c) => c[1] as AgentSendRequest)
const threadOf = (id: string) => store().threads.find((t) => t.id === id)!
const card = (id: string) => threadOf(id).items.find((i) => i.kind === 'together')!
const event = (e: Record<string, unknown> & { threadId: string }) =>
  agent.agentStore.setState((s) => ({ threads: s.threads.map((t) => (t.id === e.threadId ? agent.reduceThread(t, e as unknown as AgentEvent) : t)) }))
const tick = () => new Promise((r) => setTimeout(r, 5))
async function ends(id: string, outcome = 'completed') {
  event({ threadId: id, type: 'turn-finished', turnId: `turn-${id}`, outcome, error: null, usage: null })
  await store().finishReply(id, `turn-${id}`)
  await tick()
}

/** Conversations at work, each with a restore point before its reply, sharing `things`. */
async function working(...titles: string[]) {
  const ids: string[] = []
  for (const title of titles) {
    store().newThread()
    const id = store().activeThreadId
    ids.push(id)
    await store().send(title)
    event({ threadId: id, type: 'turn-started', turnId: `turn-${id}` })
    event({ threadId: id, type: 'checkpoint', turnId: `turn-${id}`, checkpointId: `cp-${ids.length}`, error: null })
    event({ threadId: id, type: 'text-delta', blockId: 'b', text: `${title} done.` })
  }
  share(ids, ['behaviors/Bat.ts'])
  return ids
}
const share = (ids: string[], things: string[], group = 'g1') => {
  for (const id of ids) event({ threadId: id, type: 'together', group, members: ids.map((m) => ({ id: m, title: threadOf(m).title })), things })
}

beforeEach(() => {
  invoke.mockReset()
  invoke.mockImplementation(async (channel: string) => (channel === 'agent:saveCheckpoint' ? { ok: true, value: { id: 'after', changed: 1 } } : channel === 'agent:prepareReview' ? { dir: '.foliage/review/x', files: ['behaviors/Bat.ts'] } : { ok: true, value: null }))
  store().reset()
  store().setCheckTogether(true)
})

describe('conversations that share work are checked together', () => {
  it('never automatically shares another provider’s chat with a combined review', async () => {
    const [a, b] = await working('Claude-only note', 'Codex change') as [string, string]
    agent.agentStore.setState(s => ({ threads: s.threads.map(t => t.id === b ? { ...t, provider: 'codex' } : t) }))
    await ends(a)
    await ends(b)
    expect(sends()).toHaveLength(2)
    expect(card(a)).toMatchObject({ state: 'ready' })
    agent.agentStore.setState(s => ({ threads: s.threads.map(t => t.id === b ? { ...t, updatedAt: Date.now() + 1 } : t) }))
    await (await import('./agent-together')).checkTogether('g1')
    expect(sends().at(-1)).toMatchObject({ provider: 'codex', review: true })
    expect(JSON.stringify(sends().at(-1))).not.toContain('Claude-only note')
  })

  it('waits for everyone (queues too), starts one check, and tells each what came of it', async () => {
    const [a, b, c] = await working('Bats', 'Speed', 'Sound') as [string, string, string]
    expect(card(a)).toMatchObject({ state: 'working', things: ['behaviors/Bat.ts'] })
    store().enqueue('and louder', c)
    const before = store().activeThreadId
    await ends(a)
    await ends(b)
    await ends(c)
    expect(sends().at(-1)).toMatchObject({ threadId: c, text: 'and louder' })
    event({ threadId: c, type: 'turn-started', turnId: 'second' })
    await ends(c)
    const request = sends().at(-1)!
    expect(request).toMatchObject({ review: true, title: 'Check: Bats + Speed + Sound' })
    for (const part of ['"Bats"', '"Sound"', '"and louder"', 'behaviors/Bat.ts', '.foliage/review/x']) expect(request.text).toContain(part)
    // What they started from: the first one's restore point.
    expect(invoke).toHaveBeenCalledWith('agent:prepareReview', 'cp-1', ['behaviors/Bat.ts'])
    expect(store().activeThreadId).toBe(before)
    const check = request.threadId
    expect(card(b)).toMatchObject({ state: 'checking', check: { threadId: check } })
    expect(threadOf(check).items[0]).toMatchObject({ kind: 'user', review: { members: ['Bats', 'Speed', 'Sound'] } })
    event({ threadId: check, type: 'text-delta', blockId: 'r', text: 'All fine.\n\nResult: Bats, speed and sound work together.' })
    await ends(check)
    for (const id of [a, b, c]) expect(card(id)).toMatchObject({ state: 'checked', check: { result: 'Bats, speed and sound work together' } })
    expect(sends().filter((r) => r.review)).toHaveLength(1)
  })

  it('leaves it to the user after a stop, then goes on by itself once they continued', async () => {
    const [a, b] = await working('Bats', 'Speed') as [string, string]
    await ends(a)
    await ends(b, 'interrupted')
    expect(card(a)).toMatchObject({ state: 'ready', manual: false })
    expect(sends().some((r) => r.review)).toBe(false)
    await store().send('go on', { threadId: b })
    await ends(b)
    expect(sends().filter((r) => r.review)).toHaveLength(1)
  })

  it('only offers it when automatic checks are off, or when a check failed', async () => {
    store().setCheckTogether(false)
    const [a, b] = await working('Bats', 'Speed') as [string, string]
    await ends(a)
    await ends(b)
    expect(card(a)).toMatchObject({ state: 'ready', manual: true })
    store().setCheckTogether(true)
    await tick()
    expect(sends().some((r) => r.review)).toBe(false)
    const { checkTogether } = await import('./agent-together')
    await checkTogether('g1')
    const check = sends().at(-1)!.threadId
    await ends(check, 'error')
    expect(card(b)).toMatchObject({ state: 'ready', manual: true })
    expect(sends().filter((r) => r.review)).toHaveLength(1)
  })

  it('has nothing to check once one side is deleted or undone', async () => {
    const [a, b] = await working('Bats', 'Speed') as [string, string]
    store().deleteThread(b)
    await tick()
    expect(card(a)).toMatchObject({ state: 'off' })

    store().reset()
    store().setCheckTogether(false)
    const [c, d] = await working('Bats', 'Speed') as [string, string]
    await ends(c)
    await ends(d)
    const reply = threadOf(c).items.find((i) => i.kind === 'reply-end')!
    invoke.mockImplementation(async () => ({ ok: true, value: { stale: false, savedAs: 's', failed: [], restored: ['behaviors/Bat.ts'] } }))
    await store().restoreReply(c, reply.id, { plan: { seen: {} } as never, include: [] })
    expect(card(c)).toMatchObject({ state: 'off' })
    expect(card(d)).toMatchObject({ state: 'off' })
  })

  it('one card follows its group as it grows and joins another; after a restart it waits for the user', async () => {
    const [a, b] = await working('Bats', 'Speed') as [string, string]
    share([a, b], ['behaviors/Bat.ts', 'hero'])
    share([a, b], ['behaviors/Bat.ts', 'hero', 'x.ts'], 'g2')
    expect(threadOf(a).items.filter((i) => i.kind === 'together')).toMatchObject([{ id: 'g2', things: ['behaviors/Bat.ts', 'hero', 'x.ts'], turns: [`turn-${a}`] }])
    const { fromRecord, toRecord } = await import('./agent-persist')
    const back = fromRecord(JSON.parse(JSON.stringify(toRecord(threadOf(a)))) as ReturnType<typeof toRecord>, agent.parseSettings)!
    expect(back.items.find((i) => i.kind === 'together')).toMatchObject({ state: 'ready', manual: true })
  })
})
