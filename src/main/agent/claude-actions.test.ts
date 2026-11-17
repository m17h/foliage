import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, AgentProviderStatus, AgentSendRequest } from '../../shared/agent'
import { BLENDER_TOOL } from '../../shared/blender'

const mock = vi.hoisted(() => ({ status: vi.fn(), query: vi.fn(), invoker: null as null | ((method: string, params: unknown) => Promise<unknown>) }))
vi.mock('./discovery', async (original) => ({
  ...await original<typeof import('./discovery')>(),
  ClaudeDiscovery: class { status = mock.status; invalidate = vi.fn(); rememberModels = vi.fn() },
}))
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({ ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(), query: mock.query }))
// The engine server's tools call this invoker: captured to make engine calls as a tool would.
vi.mock('./engine-tools', async (original) => ({
  ...await original<typeof import('./engine-tools')>(),
  createEngineServer: (invoke: (method: string, params: unknown) => Promise<unknown>) => { mock.invoker = invoke; return { type: 'sdk', name: 'engine', instance: {} } },
}))
import { ClaudeProvider } from './claude'
import { replyLedger } from './reply-ledger'

const status: AgentProviderStatus = { id: 'claude', label: 'Claude Code', supported: true, installed: true, executablePath: resolve('claude.exe'), version: '2', authenticated: true, problem: null, models: [] }
const request: AgentSendRequest = { threadId: 't', provider: 'claude', text: 'hello', permissionMode: 'auto', model: null, context: null }
const tick = () => new Promise<void>((r) => setImmediate(r))

beforeEach(() => {
  vi.clearAllMocks()
  mock.status.mockResolvedValue(status)
})

describe('every action Claude takes carries an id', () => {
  it('gives each engine call an action id the editor stamps with, and records Blender runs with the files they changed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'foliage-actions-'))
    try {
      let release!: () => void
      const held = new Promise<void>((r) => { release = r })
      let options!: Options
      mock.query.mockImplementation((args: { options: Options; prompt: AsyncIterable<SDKUserMessage> }) => {
        options = args.options
        return Object.assign((async function* () {
          await args.prompt[Symbol.asyncIterator]().next()
          yield { type: 'system', subtype: 'init', session_id: 's', model: 'm' } as unknown as SDKMessage
          await held
          yield { type: 'result', subtype: 'success', session_id: 's', is_error: false, result: 'ok', duration_ms: 1, modelUsage: {}, usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0 } as unknown as SDKMessage
        })(), { close: vi.fn(), supportedModels: vi.fn().mockResolvedValue([]), setMcpServers: vi.fn() })
      })
      const events: AgentEvent[] = []
      const invokeEngine = vi.fn().mockResolvedValue({ ok: true })
      const provider = new ClaudeProvider({ emit: (e) => events.push(e), invokeEngine, getProjectDir: () => dir, checkpoints: { create: async () => 'cp' } })
      await provider.send(request)
      await tick()
      const turnId = (events.find((e) => e.type === 'turn-started') as { turnId: string }).turnId

      // An engine call: its action id goes with it to the editor (which stamps its changes) and into the reply's log.
      await mock.invoker!('scene.createEntity', { preset: 'box', name: 'Crate', parent: 'room' })
      const [, , identity] = invokeEngine.mock.calls[0] as [string, unknown, { turn: string; action: string }]
      expect(identity).toMatchObject({ turn: turnId, action: expect.any(String) })
      expect(replyLedger.actions(turnId)).toContainEqual(expect.objectContaining({ id: identity.action, kind: 'engine', tool: 'scene.createEntity', summary: 'Crate', objects: ['room'] }))

      // Blender writes files in its own way: listed before and after, recorded as its action.
      const hooks = options.hooks!
      const matcher = (event: 'PreToolUse' | 'PostToolUse') => hooks[event]!.find((m) => m.matcher && new RegExp(m.matcher).test(BLENDER_TOOL) && !new RegExp(m.matcher).test('Bash'))!.hooks[0]!
      const opts = { signal: new AbortController().signal }
      const base = { tool_use_id: 'bl1', session_id: 's', transcript_path: '', cwd: dir, tool_name: BLENDER_TOOL, tool_input: { script_path: 'assets/models/tree.blender.py' } } as const
      await matcher('PreToolUse')({ ...base, hook_event_name: 'PreToolUse' }, 'bl1', opts)
      await writeFile(join(dir, 'tree.glb'), 'model')
      await matcher('PostToolUse')({ ...base, hook_event_name: 'PostToolUse', tool_response: '' }, 'bl1', opts)
      expect(replyLedger.actions(turnId)).toContainEqual(expect.objectContaining({ id: 'bl1', kind: 'tool', tool: BLENDER_TOOL, summary: 'assets/models/tree.blender.py', files: ['tree.glb'] }))
      release()
      await tick()
      await provider.shutdown()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
