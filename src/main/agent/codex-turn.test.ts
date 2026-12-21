import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, AgentSendRequest } from '../../shared/agent'
import { AgentHost } from './host'
import { codexAccessError } from './codex-errors'
import type { Params } from './codex-rpc'
import { ScriptedCodex } from './scripted-codex'
import type { AgentConnections } from '../connections/agent-types'
import type { EngineInvoker } from './types'

const request: AgentSendRequest = {
  provider: 'codex', threadId: 'local-chat', text: 'Add a crate', permissionMode: 'ask',
  model: null, context: { scenePath: 'main.scene.json', selection: [{ id: 'a', name: 'Tree' }] },
}
const home = process.cwd()
const copy = join(home, 'test-copy')
const hosts: AgentHost[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map(h => h.shutdown()))
  vi.restoreAllMocks()
})

function harness(peer = new ScriptedCodex(), connections?: AgentConnections) {
  const events: AgentEvent[] = []
  const invoke = vi.fn().mockResolvedValue({ id: 'crate' })
  const prepare = vi.fn()
  const create = vi.fn(async () => 'before')
  const host = new AgentHost({
    connections, emit: e => events.push(e), invokeEngine: invoke as EngineInvoker, getProjectDir: () => home, checkpoints: { create },
    readGuideContext: async (project) => project === copy ? { lighting: 'Moon over the experiment' } : undefined,
    experiments: { dirOf: id => id === 'exp' ? copy : null, active: dir => dir === home || dir === copy, note: () => null, prepare },
  })
  hosts.push(host)
  host.scriptCodexTurn(() => peer)
  const started = async () => vi.waitFor(() => expect(peer.requests.at(-1)?.method).toBe('turn/start'))
  const finished = async () => vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn-finished'))
  return { host, peer, events, invoke, prepare, create, started, finished }
}

describe('Codex turns through the shared editor host', () => {
  it.each(['allow', 'deny', 'stop', 'disconnect', 'early completion'])('resolves a pending editor approval on %s', async action => {
    const onAllow = vi.fn()
    const verdict = vi.fn(() => ({
      action: 'ask' as const, grantKey: 'fixture', onAllow,
      notice: { connection: 'blender' as const, service: '3D tools', action: 'Open model',
        subject: null, spends: false, changesLibrary: false, estimate: null },
    }))
    const forTurn = vi.fn(async () => ({ verdict, tools: [], guide: 'PROGRAM_GUIDE', servers: {} }))
    const { host, peer, events, invoke, started, finished } = harness(new ScriptedCodex(), { forTurn, redact: value => value })
    await host.send(request)
    await started()
    expect(forTurn).toHaveBeenCalledWith('ask', expect.any(AbortSignal), true)
    expect(JSON.stringify(peer.requests)).toContain('PROGRAM_GUIDE')
    const ids = { threadId: peer.threadId, turnId: peer.turnId }
    const call = (callId: string, preset: string) => peer.onRequest!('item/tool/call', {
      ...ids, callId, tool: 'create_entity', arguments: { preset, ignored: 'stripped' },
    })
    await expect(call('invalid', 'invalid')).resolves.toMatchObject({ success: false })
    expect(verdict).not.toHaveBeenCalled()
    const response = call('valid', 'box')
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('permission-request'))
    const card = events.at(-1)!
    if (card.type !== 'permission-request') throw Error('Missing approval')
    expect(card.input).toEqual({ preset: 'box' })
    expect(card.connection?.service).toBe('3D tools')
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-started', toolCallId: card.toolCallId }))
    expect(invoke).not.toHaveBeenCalled()
    const complete = () => peer.onEvent!('turn/completed', { threadId: peer.threadId, turn: { id: peer.turnId, status: 'completed' } })
    if (action === 'stop') await host.interrupt(request.threadId)
    else if (action === 'disconnect') peer.close()
    else if (action === 'early completion') complete()
    else host.respondPermission({ requestId: card.requestId, decision: action === 'allow' ? 'allow' : 'deny' })
    expect(await response).toMatchObject({ success: action === 'allow' })
    if (action === 'allow' || action === 'deny') complete()
    await finished()
    host.respondPermission({ requestId: card.requestId, decision: 'allow' })
    expect(onAllow).toHaveBeenCalledTimes(action === 'allow' ? 1 : 0)
    expect(invoke).toHaveBeenCalledTimes(action === 'allow' ? 1 : 0)
    expect(events.filter(e => e.type === 'permission-resolved')).toMatchObject([
      { requestId: card.requestId, decision: action === 'allow' ? 'allow' : 'deny' },
    ])
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished',
      outcome: action === 'stop' ? 'interrupted' : action === 'allow' || action === 'deny' ? 'completed' : 'error' })
  })

  it('settles in-flight editor work before ending a stopped reply', async () => {
    const { host, peer, events, invoke, started } = harness()
    let settle!: () => void
    invoke.mockImplementation(() => new Promise(resolve => { settle = () => resolve({}) }))
    await host.send(request)
    await started()
    const tool = peer.onRequest!('item/tool/call', {
      threadId: peer.threadId, turnId: peer.turnId, callId: 'running', tool: 'describe_scene', arguments: {},
    })
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce())
    const interrupted = host.interrupt(request.threadId)
    expect(invoke.mock.calls[0]![2].signal.aborted).toBe(true)
    await new Promise(resolve => setImmediate(resolve))
    expect(events.some(e => e.type === 'turn-finished')).toBe(false)
    settle()
    await Promise.all([tool, interrupted])
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'interrupted' })
  })

  it.each([
    ['thread/start', { data: { code: 'workspace_deactivated' } }, 'workspace access'],
    ['turn/start', { data: { codexErrorInfo: 'unauthorized' } }, 'sign in with ChatGPT'],
    ['turn/start', { data: { codexErrorInfo: 'usageLimitExceeded' } }, 'limit to reset'],
    ['turn/completed', { codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } }, 'too many requests'],
    ['turn/completed', { codexErrorInfo: 'other', message: 'Codex is not enabled for your workspace' }, 'workspace access'],
    ['thread/start', { code: -32601 }, 'Codex is out of date'],
    ['turn/start', { code: -32600, message: 'Invalid request: unknown variant `dynamicTools`' }, 'Codex is out of date'],
    ['turn/completed', { codexErrorInfo: 'other', message: 'unknown failure' }, 'could not finish'],
  ] as const)('gives safe recovery advice for %s %j', async (stage, details, advice) => {
    const { host, peer, events, started, finished } = harness()
    const error = { ...details, message: ('message' in details ? details.message : '') + ' private-identifier' }
    const original = peer.request.bind(peer)
    peer.request = async (method, params) => {
      if (method === stage) throw codexAccessError(error) ?? new Error('private-identifier')
      return original(method, params)
    }
    await host.send(request)
    if (stage === 'turn/completed') {
      await started()
      peer.onEvent?.('turn/completed', { threadId: peer.threadId, turn: { id: peer.turnId, status: 'failed', error } })
    }
    await finished()
    expect(events.at(-1)).toMatchObject({ outcome: 'error', error: expect.stringContaining(advice) })
    expect(JSON.stringify(events)).not.toContain('private-identifier')
  })

  it('reports a dropped server without leaking its private error', async () => {
    const { host, peer, events, started, finished } = harness()
    await host.send(request)
    await started()
    peer.close()
    await finished()
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'error', error: expect.stringContaining('Codex stopped') })
  })

  it('blocks a provider switch while the previous reply is saving', async () => {
    const { host, events, finished } = harness(new ScriptedCodex([]))
    await host.send(request)
    await finished()
    const end = events.at(-1)!
    if (end.type !== 'turn-finished') throw Error('No reply')
    const next = { ...request, provider: 'claude' as const, resume: { sessionId: 'codex-session' } }
    host.scriptNextTurn([])
    expect(await host.send(next)).toMatchObject({ ok: false, error: expect.stringContaining('saving') })
    host.replyFinished(end.turnId)
    expect(await host.send(next)).toMatchObject({ ok: true })
    await vi.waitFor(() => expect(events.filter(e => e.type === 'turn-finished')).toHaveLength(2))
    expect(events.at(-1)).toMatchObject({ outcome: 'completed' })
  })

  it('routes only the original experiment, validates inputs, rejects stale and duplicate calls and waits for the checkpoint', async () => {
    const { host, peer, events, invoke, prepare, create, started, finished } = harness()
    expect((await host.send({ ...request, experiment: 'exp' })).ok).toBe(true)
    await started()
    expect(JSON.stringify(peer.requests.at(-1)?.params.input)).toContain('Moon over the experiment')
    expect(prepare).toHaveBeenCalledWith(copy)
    expect(create).toHaveBeenCalledWith(copy)
    const local = events[0]!
    if (local.type !== 'turn-started') throw Error('Missing start')
    expect(local.turnId).not.toBe(peer.turnId)
    expect(host.cwdOfTurn(local.turnId)).toBe(copy)
    expect(host.working(copy)).toBe(true)
    expect(host.busy(home)).toBe(false)
    expect(peer.requests.find(p => p.method === 'thread/start')?.params).toMatchObject({
      environments: [], selectedCapabilityRoots: [], approvalPolicy: 'never', sandbox: 'read-only',
    })
    expect(peer.requests.at(-1)?.params.environments).toEqual([])
    expect(JSON.stringify(peer.requests.at(-1)?.params.input)).toContain('Tree')
    const ids = { threadId: peer.threadId, turnId: peer.turnId }
    const call = { ...ids, callId: 'crate', namespace: null, tool: 'create_entity', arguments: { preset: 'box' } }
    const send = (patch = {}) => peer.onRequest!('item/tool/call', { ...call, ...patch })
    await expect(send({ turnId: 'old' })).resolves.toMatchObject({ success: false })
    await expect(send({ threadId: 'other' })).resolves.toMatchObject({ success: false })
    await expect(send({ tool: 'unknown' })).resolves.toMatchObject({ success: false })
    await expect(send({ callId: 'bad', arguments: { preset: 'invalid' } })).resolves.toMatchObject({ success: false })
    await expect(peer.onRequest!('item/commandExecution/requestApproval', {})).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
    await expect(send()).resolves.toMatchObject({ success: true })
    await expect(send()).resolves.toMatchObject({ success: false })
    expect(invoke).toHaveBeenCalledOnce()
    expect(invoke).toHaveBeenCalledWith('scene.createEntity', { preset: 'box' }, expect.objectContaining({
      project: copy, turn: local.turnId, action: expect.any(String), signal: expect.any(AbortSignal),
    }))
    peer.onEvent!('turn/completed', { threadId: peer.threadId, turn: { id: peer.turnId, status: 'completed' } })
    await finished()
    expect(host.working(copy)).toBe(false)
    expect(host.busy(copy)).toBe(true)
    host.replyFinished(local.turnId)
    expect(host.busy(copy)).toBe(false)
    await expect(send({ callId: 'late' })).resolves.toMatchObject({ success: false })
    expect(invoke).toHaveBeenCalledOnce()
  })

  const twoParts = { agents: [{ title: 'Trees', task: 'Plant trees in the north' }, { title: 'Houses', task: 'Build houses in the south' }] }
  it('runs sub-agents with the editor tools, reports each and adds their usage', async () => {
    const peer = new ScriptedCodex([['run_sub_agents', twoParts]], { calls: [['create_entity', { preset: 'box' }]] })
    const { host, events, invoke, finished } = harness(peer)
    await host.send({ ...request, permissionMode: 'auto', model: 'gpt-test' })
    await finished()
    expect(events.at(-1)).toMatchObject({ outcome: 'completed' })
    const states = events.filter(e => e.type === 'sub-agent')
    expect(states.map(e => [e.title, e.state])).toEqual([['Trees', 'working'], ['Houses', 'working'], ['Trees', 'done'], ['Houses', 'done']])
    expect(new Set(states.map(e => e.id)).size).toBe(2)
    expect(invoke).toHaveBeenCalledTimes(2)
    // Their steps aren't listed; the call that started them is, once.
    expect(events.filter(e => e.type === 'tool-started')).toMatchObject([{ name: 'Agent', kind: 'task', title: '2 sub-agents: Trees, Houses' }])
    const report = peer.answers.at(-1)!
    expect(report).toMatchObject({ success: true, contentItems: [{ text: expect.stringContaining('## Houses: done\nScripted part 2 finished.') }] })
    const [main, ...parts] = peer.requests.filter(r => r.method === 'thread/start').map(r => r.params)
    expect(parts).toHaveLength(2)
    const tools = (p: Params) => (p.dynamicTools as { name: string }[]).map(t => t.name)
    expect(tools(main!)).toContain('run_sub_agents')
    for (const part of parts) {
      // Restricted exactly like the conversation, and unable to start more.
      expect(part).toMatchObject({ ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', environments: [], model: 'gpt-test', config: main!.config })
      expect(tools(part)).not.toContain('run_sub_agents')
      expect(tools(part)).toContain('create_entity')
      expect(part.developerInstructions).toMatch(/^You are a sub-agent/)
    }
    expect(peer.requests.filter(r => r.method === 'experimentalFeature/list')).toHaveLength(3)
  })

  it('asks before starting sub-agents, as for Claude', async () => {
    const peer = new ScriptedCodex([['run_sub_agents', twoParts]])
    const { host, events, finished } = harness(peer)
    await host.send({ ...request, permissionMode: 'accept-edits' })
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('permission-request'))
    const card = events.at(-1)!
    if (card.type !== 'permission-request') throw Error('Missing approval')
    expect(card).toMatchObject({ kind: 'task', input: twoParts })
    host.respondPermission({ requestId: card.requestId, decision: 'deny' })
    await finished()
    expect(events.some(e => e.type === 'sub-agent')).toBe(false)
    expect(peer.helperTurns.size).toBe(0)
  })

  it('counts a sub-agent’s tokens, refuses its late calls and says which part failed', async () => {
    const peer = new ScriptedCodex()
    const { host, events, started, finished } = harness(peer)
    await host.send({ ...request, permissionMode: 'auto' })
    await started()
    const ids = { threadId: peer.threadId, turnId: peer.turnId }
    peer.helper.manual = true
    const answer = peer.onRequest!('item/tool/call', { ...ids, callId: 'a', tool: 'run_sub_agents', arguments: twoParts })
    await vi.waitFor(() => expect(peer.requests.filter(r => r.method === 'turn/start')).toHaveLength(3))
    const [trees, houses] = [...peer.helperTurns].map(([threadId, turnId]) => ({ threadId, turnId }))
    const finish = (part: typeof trees, status: string, error?: unknown) => peer.onEvent!('turn/completed', { threadId: part!.threadId, turn: { id: part!.turnId, status, error } })
    const tokens = (part: Params, inputTokens: number) => peer.onEvent!('thread/tokenUsage/updated', { ...part, tokenUsage: { total: { inputTokens, outputTokens: 1 }, last: { inputTokens, outputTokens: 1 } } })
    tokens(trees!, 40)
    tokens(trees!, 70)
    finish(trees, 'completed')
    finish(houses, 'failed', { codexErrorInfo: 'usageLimitExceeded', message: 'private-identifier' })
    expect(await peer.onRequest!('item/tool/call', { ...trees, callId: 'late', tool: 'describe_scene', arguments: {} })).toMatchObject({ success: false })
    expect(await answer).toMatchObject({ success: true, contentItems: [{ text: expect.stringMatching(/## Trees: done[^]*## Houses: not finished\n.*limit to reset/) }] })
    tokens(ids, 100)
    peer.onEvent!('turn/completed', { ...ids, turn: { id: peer.turnId, status: 'completed' } })
    await finished()
    expect(events.filter(e => e.type === 'sub-agent').map(e => e.state)).toEqual(['working', 'working', 'done', 'failed'])
    expect(events.at(-1)).toMatchObject({ usage: { inputTokens: 170, outputTokens: 2 } })
    expect(JSON.stringify(events)).not.toContain('private-identifier')
  })

  it('stops sub-agents with the reply', async () => {
    const peer = new ScriptedCodex([['run_sub_agents', twoParts]], { manual: true })
    const { host, events } = harness(peer)
    await host.send({ ...request, permissionMode: 'auto' })
    await vi.waitFor(() => expect(peer.requests.filter(r => r.method === 'turn/start')).toHaveLength(3))
    await host.interrupt(request.threadId)
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'interrupted' })
  })

  it('steers only the active reply, interrupts once, and never falls through to another provider', async () => {
    const { host, peer, events, started } = harness()
    expect((await host.send(request)).ok).toBe(true)
    await started()
    expect((await host.send({ ...request, provider: 'claude' })).ok).toBe(false)
    const id = randomUUID()
    expect((await host.steer({ id, threadId: request.threadId, text: 'Make it blue', context: null })).ok).toBe(true)
    expect(peer.requests.at(-1)).toMatchObject({ method: 'turn/steer', params: { threadId: peer.threadId, expectedTurnId: peer.turnId } })
    expect(events.at(-1)).toMatchObject({ type: 'steer', state: 'read', id })
    const tags = [{ id: 'a', label: 'Crate', kind: 'object', ref: { id: 'crate' }, facts: { id: 'crate' }, picture: { mimeType: 'image/jpeg' as const, base64: 'QUJD', width: 8, height: 8 } }]
    expect((await host.steer({ id: randomUUID(), threadId: request.threadId, text: '[Crate] too', context: null, tags })).ok).toBe(true)
    expect(peer.requests.at(-1)!.params.input).toEqual([
      { type: 'text', text: expect.stringContaining('"tag":"Crate"'), text_elements: [] },
      { type: 'text', text: '[Crate]:', text_elements: [] },
      { type: 'image', url: 'data:image/jpeg;base64,QUJD' },
    ])
    await host.interrupt(request.threadId)
    expect(peer.requests.at(-1)).toMatchObject({ method: 'turn/interrupt', params: { threadId: peer.threadId, turnId: peer.turnId } })
    peer.onEvent!('item/agentMessage/delta', { threadId: peer.threadId, turnId: peer.turnId, itemId: 'late', delta: 'late' })
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'interrupted' })
    expect(events.filter(e => e.type === 'turn-finished')).toHaveLength(1)
    expect((await host.send(request)).ok).toBe(false)
  })

  it('lists what it looked up on the web, like Claude\'s searches', async () => {
    const { host, peer, events, started } = harness()
    await host.send(request)
    await started()
    expect(peer.requests.find(r => r.method === 'thread/start')!.params.config).toMatchObject({ web_search: 'live', 'features.shell_tool': false })
    const ids = { threadId: peer.threadId, turnId: peer.turnId }
    const look = (item: Params) => peer.onEvent!('item/completed', { ...ids, item: { type: 'webSearch', id: 'w', ...item } })
    look({ query: 'simplex noise', action: { type: 'search', query: 'simplex noise', queries: null } })
    look({ query: '', action: { type: 'search', query: null, queries: ['a', 'b'] } })
    look({ query: '', action: { type: 'openPage', url: 'https://example.com/docs' } })
    look({ query: '', action: null })
    expect(events.filter(e => e.type === 'tool-started').map(e => [e.name, e.kind, e.title])).toEqual([
      ['WebSearch', 'web', 'Search web simplex noise'], ['WebSearch', 'web', 'Search web a, b'], ['WebFetch', 'web', 'Fetch https://example.com/docs'], ['WebSearch', 'web', 'Search web '],
    ])
    expect(events.filter(e => e.type === 'tool-finished' && e.ok)).toHaveLength(4)
  })

  it('isolates sessions, ignores foreign text and counts each streamed item once', async () => {
    const { host, peer, events, started, finished } = harness()
    await host.send({ ...request, resume: { sessionId: 'claude-session' } })
    await started()
    expect(JSON.stringify(peer.requests)).not.toContain('claude-session')
    const ids = { threadId: peer.threadId, turnId: peer.turnId }
    peer.onEvent!('item/agentMessage/delta', { ...ids, turnId: 'other', itemId: 'm', delta: 'wrong' })
    peer.onEvent!('item/agentMessage/delta', { ...ids, itemId: 'm', delta: 'Hello' })
    peer.onEvent!('item/completed', { ...ids, item: { type: 'agentMessage', id: 'm', text: 'Hello' } })
    peer.onEvent!('item/completed', { ...ids, item: { type: 'agentMessage', id: 'n', text: 'Done' } })
    peer.onEvent!('turn/completed', { ...ids, turn: { id: peer.turnId, status: 'completed' } })
    await finished()
    expect(events.filter(e => e.type === 'text-delta').map(e => e.text)).toEqual(['Hello', 'Done'])
    const next = new ScriptedCodex([])
    host.scriptCodexTurn(() => next)
    await host.send(request)
    await vi.waitFor(() => expect(events.filter(e => e.type === 'turn-finished')).toHaveLength(2))
    expect(next.requests).toContainEqual(expect.objectContaining({ method: 'thread/resume', params: expect.objectContaining({ threadId: peer.threadId }) }))
  })

  it('counts each model step once and excludes earlier replies when resuming', async () => {
    const { host, peer, events, started, finished } = harness()
    await host.send(request)
    await started()
    function usage(client: ScriptedCodex, input: number, output: number, lastInput: number, lastOutput: number) {
      client.onEvent!('thread/tokenUsage/updated', {
        threadId: peer.threadId, turnId: client.turnId, tokenUsage: {
          total: { inputTokens: input, outputTokens: output },
          last: { inputTokens: lastInput, outputTokens: lastOutput },
        },
      })
    }
    function complete(client: ScriptedCodex) {
      client.onEvent!('turn/completed', { threadId: peer.threadId, turn: { id: client.turnId, status: 'completed' } })
    }
    usage(peer, 100, 12, 100, 12)
    usage(peer, 205, 24, 105, 12)
    usage(peer, 205, 24, 105, 12)
    usage(peer, 100, 12, 100, 12)
    complete(peer)
    await finished()
    const first = events.at(-1)!
    expect(first).toMatchObject({ usage: { inputTokens: 205, outputTokens: 24, costUsd: null } })
    if (first.type !== 'turn-finished') throw Error('Missing reply')
    host.replyFinished(first.turnId)
    const next = new ScriptedCodex()
    host.scriptCodexTurn(() => next)
    await host.send(request)
    await vi.waitFor(() => expect(next.requests.at(-1)?.method).toBe('turn/start'))
    usage(next, 245, 29, 40, 5)
    usage(next, 290, 33, 45, 4)
    usage(next, Number.NaN, 50, 100, 20)
    complete(next)
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({
      type: 'turn-finished', usage: { inputTokens: 85, outputTokens: 9, costUsd: null },
    }))
  })

  it('checks effective features again before resuming a previous session', async () => {
    const { host, events, finished } = harness(new ScriptedCodex([]))
    await host.send(request)
    await finished()
    const previous = events.at(-1)!
    if (previous.type !== 'turn-finished') throw Error('Missing reply')
    host.replyFinished(previous.turnId)
    const next = new ScriptedCodex([])
    const requestPeer = next.request.bind(next)
    next.request = async (method, params) => {
      const result = await requestPeer(method, params)
      if (method === 'experimentalFeature/list') {
        const features = result.data as { name: string; enabled: boolean }[]
        features.find(f => f.name === 'shell_tool')!.enabled = true
      }
      return result
    }
    host.scriptCodexTurn(() => next)
    await host.send(request)
    await vi.waitFor(() => expect(events.filter(e => e.type === 'turn-finished')).toHaveLength(2))
    expect(next.requests.map(r => r.method)).toContain('thread/resume')
    expect(next.requests.map(r => r.method)).not.toContain('turn/start')
    expect(events.at(-1)).toMatchObject({ outcome: 'error', error: expect.stringContaining('restrictions') })
  })

  it.each<[string, string, Params]>([
    ['API key', 'account/read', { account: { type: 'apiKey', key: 'never-log' } }],
    ['sign-out', 'account/read', { account: null }],
    ['inherited instructions', 'thread/start', { instructionSources: ['never-log'] }],
    ['unknown instruction sources', 'thread/start', { instructionSources: null }],
    ['other project', 'thread/start', { cwd: copy }],
    ['write access', 'thread/start', { sandbox: { type: 'workspaceWrite' } }],
    ['other provider', 'thread/start', { modelProvider: 'other' }],
    ['native environment', 'thread/start', { thread: { id: 'ok', environments: [{}] } }],
    ['missing environments', 'thread/start', { thread: { id: 'ok' } }],
    ['native approvals', 'thread/start', { approvalPolicy: 'on-request' }],
    ['other web access', 'config/read', { web_search: 'indexed' }],
    ['external notification', 'config/read', { notify: ['never-log'] }],
    ['active integration', 'config/read', { mcp_servers: { local: {} } }],
    ['hooks', 'hooks/list', { data: [{ hooks: ['never-log'], errors: [], warnings: [] }] }],
    ['missing flags', 'experimentalFeature/list', { data: [] }],
    ['more features', 'experimentalFeature/list', { nextCursor: 'more' }],
    ['more servers', 'mcpServerStatus/list', { nextCursor: 'more' }],
    ['unknown server', 'mcpServerStatus/list', { data: [{
      name: 'foreign', runtimeStatus: 'disabled', tools: {}, resources: [], resourceTemplates: [],
    }] }],
  ])('sends no prompt on %s', async (_, target, patch) => {
    const { host, peer, events, finished } = harness()
    const original = peer.request.bind(peer)
    const methods: string[] = []
    peer.request = async (method, params) => {
      methods.push(method)
      const value = await original(method, params)
      if (method === target) Object.assign(method === 'config/read' ? value.config as Params : value, patch)
      return value
    }
    await host.send(request)
    await finished()
    expect(methods).not.toContain('turn/start')
    expect(events.some(e => e.type === 'session')).toBe(false)
    expect(events.at(-1)).toMatchObject({ outcome: 'error' })
    expect(JSON.stringify(events)).not.toContain('never-log')
  })
})
