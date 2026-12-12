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
    const forTurn = vi.fn(async () => ({ verdict, tools: [], guide: 'PRIVATE_GUIDE', servers: {} }))
    const { host, peer, events, invoke, started, finished } = harness(new ScriptedCodex(), { forTurn, redact: value => value })
    await host.send(request)
    await started()
    expect(forTurn).toHaveBeenCalledWith('ask', expect.any(AbortSignal), 'programs')
    expect(JSON.stringify(peer.requests)).not.toContain('PRIVATE_GUIDE')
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

  it('steers only the active reply, interrupts once, and never falls through to another provider', async () => {
    const { host, peer, events, started } = harness()
    expect((await host.send(request)).ok).toBe(true)
    await started()
    expect((await host.send({ ...request, provider: 'claude' })).ok).toBe(false)
    const id = randomUUID()
    expect((await host.steer({ id, threadId: request.threadId, text: 'Make it blue', context: null })).ok).toBe(true)
    expect(peer.requests.at(-1)).toMatchObject({ method: 'turn/steer', params: { threadId: peer.threadId, expectedTurnId: peer.turnId } })
    expect(events.at(-1)).toMatchObject({ type: 'steer', state: 'read', id })
    await host.interrupt(request.threadId)
    expect(peer.requests.at(-1)).toMatchObject({ method: 'turn/interrupt', params: { threadId: peer.threadId, turnId: peer.turnId } })
    peer.onEvent!('item/agentMessage/delta', { threadId: peer.threadId, turnId: peer.turnId, itemId: 'late', delta: 'late' })
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'interrupted' })
    expect(events.filter(e => e.type === 'turn-finished')).toHaveLength(1)
    expect((await host.send(request)).ok).toBe(false)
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
    ['web search', 'config/read', { web_search: 'live' }],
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
