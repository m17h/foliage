/**
 * The whole PixelLab path against the local fake, with no Electron, no real
 * account and no agent turn: connect, check, the agent session receiving the
 * server, a generate call going through the approval flow, the result landing
 * as files, removal, and the token never leaving the main process.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import type { McpHttpServerConfig, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, AgentProviderStatus, AgentSendRequest } from '../../shared/agent'
import { parseSpriteSheet } from '../../shared/sprite'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, dialog: {}, shell: {} }))
vi.mock('../context', () => ({ emit: vi.fn(), getMainWindow: () => null }))
const mock = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('../agent/discovery', async (original) => ({
  ...await original<typeof import('../agent/discovery')>(),
  ClaudeDiscovery: class {
    status = async (): Promise<AgentProviderStatus> => ({ id: 'claude', label: 'Claude Code', supported: true, installed: true, executablePath: resolve('claude.exe'), version: '2.1.322', authenticated: true, problem: null, models: [] })
    invalidate = vi.fn()
    rememberModels = vi.fn()
  },
}))
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({ ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(), query: mock.query }))

import { AgentHost } from '../agent/host'
import { setCurrentProject } from '../project/state'
import { startFakePixelLab, type FakePixelLab } from './fake/pixellab-fake'
import { createPixelLabAdapter } from './pixellab/adapter'
import { loopbackEndpoints } from './pixellab/endpoints'
import { ConnectionsService } from './service'
import { CONNECTIONS_FILE, TokenStore } from './token-store'
import { fakeCipher } from './test-helpers'

const TOKEN = 'fake-pixellab-token'
let fake: FakePixelLab
let userData: string
let project: string
let service: ConnectionsService
let states: unknown[]

async function mcp(config: McpHttpServerConfig, method: string, params: Record<string, unknown> = {}, id = 1) {
  const response = await fetch(config.url, { method: 'POST', headers: { ...config.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })
  return { status: response.status, body: response.status === 200 ? await response.json() as { result: { content: { text: string }[]; isError?: boolean } } : null }
}

/** A mocked SDK query whose stream the test releases; records setMcpServers. */
function scriptedQuery() {
  let options!: Options
  let release!: (messages: SDKMessage[]) => void
  const released = new Promise<SDKMessage[]>((r) => { release = r })
  const setMcpServers = vi.fn(async () => ({ added: ['pixellab'], removed: [], errors: {} }))
  mock.query.mockImplementation((args: { options: Options; prompt: AsyncIterable<SDKUserMessage> }) => {
    options = args.options
    const gen = (async function* () {
      await args.prompt[Symbol.asyncIterator]().next()
      yield { type: 'system', subtype: 'init', session_id: 's1', model: 'haiku' } as SDKMessage
      for (const m of await released) yield m
      yield { type: 'result', subtype: 'success', session_id: 's1', is_error: false, result: 'ok', duration_ms: 1, modelUsage: {}, usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0 } as unknown as SDKMessage
    })()
    return Object.assign(gen, { close: vi.fn(), supportedModels: vi.fn().mockResolvedValue([]), setMcpServers })
  })
  return { options: () => options, release, setMcpServers }
}

beforeAll(async () => {
  fake = await startFakePixelLab({ tokens: [TOKEN], pollsUntilReady: 1 })
  userData = await mkdtemp(join(tmpdir(), 'foliage-conn-user-'))
  project = await mkdtemp(join(tmpdir(), 'foliage-conn-project-'))
  setCurrentProject({ path: project, name: 'Flow', manifest: {} as never })
})
afterAll(async () => {
  setCurrentProject(null)
  await fake.close()
  await rm(userData, { recursive: true, force: true })
  await rm(project, { recursive: true, force: true })
})
beforeEach(() => {
  states = []
  service = new ConnectionsService({ store: new TokenStore(userData, fakeCipher(), 'win32'), adapters: [createPixelLabAdapter(async () => loopbackEndpoints(fake.origin))], emit: (s) => states.push(s) })
})

describe('PixelLab end to end (local fake)', () => {
  it('starts with nothing connected and gives the agent nothing', async () => {
    const state = await service.state()
    expect(state).toMatchObject({ secureStorage: true, connections: [{ id: 'pixellab', connected: false, hint: null, check: { state: 'unchecked' } }] })
    expect(await service.forTurn('auto')).toBeNull()
  })

  it('connects with a pasted token, checks it, and reports the balance', async () => {
    const result = await service.setToken('pixellab', `  Bearer ${TOKEN}\n`)
    expect(result).toMatchObject({ ok: true, value: { connections: [{ connected: true, hint: '••••oken', check: { state: 'ok', balance: '$10.50 credit · 450 of 2,000 generations left (Tier 2: Pixel Artisan)' } }] } })
    expect(states.some((s) => JSON.stringify(s).includes('"checking"'))).toBe(true)
    expect(await readFile(join(userData, CONNECTIONS_FILE), 'utf8')).not.toContain(TOKEN)
    expect(fake.calls.find((c) => c.path === '/v2/balance')?.authorized).toBe(true)
    expect(await service.forTurn('ask', undefined, 'programs')).toBeNull()
  })

  it('explains a wrong token, an offline service and empty input without echoing the token', async () => {
    const wrong = await service.setToken('pixellab', 'wrong-token-1234')
    expect(wrong.ok && wrong.value.connections[0]!.check).toMatchObject({ state: 'rejected', message: expect.stringContaining('didn’t accept') })
    const offline = await service.setToken('pixellab', 'offline-token-1234')
    expect(offline.ok && offline.value.connections[0]!.check).toMatchObject({ state: 'offline', message: expect.stringContaining('internet') })
    const unreachable = new ConnectionsService({ store: new TokenStore(userData, fakeCipher(), 'win32'), adapters: [createPixelLabAdapter(async () => loopbackEndpoints('http://127.0.0.1:9'))], emit: () => undefined })
    expect((await unreachable.check('pixellab')).connections[0]!.check.state).toBe('offline')
    expect(await service.setToken('pixellab', '   ')).toMatchObject({ ok: false, error: expect.stringContaining('Paste') })
    expect(await service.setToken('pixellab', 'has spaces in it')).toMatchObject({ ok: false })
    expect(JSON.stringify(states)).not.toMatch(/wrong-token-1234|offline-token-1234/)
    await service.setToken('pixellab', TOKEN)
  })

  it('refuses to connect when secure storage is unavailable', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'foliage-conn-locked-'))
    try {
      const locked = new ConnectionsService({ store: new TokenStore(dir, fakeCipher({ available: false }), 'darwin'), adapters: [], emit: () => undefined })
      expect((await locked.state()).secureStorage).toBe(false)
      expect(await locked.setToken('pixellab', TOKEN)).toMatchObject({ ok: false, error: expect.stringContaining('secure storage') })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('wires the session, asks before spending, lands the result and never leaks the token', async () => {
    await service.setToken('pixellab', TOKEN)
    const events: AgentEvent[] = []
    const provider = new AgentHost({ emit: (e) => events.push(e), invokeEngine: vi.fn() as never, getProjectDir: () => project, connections: service })
    const q = scriptedQuery()
    const request: AgentSendRequest = { threadId: 't', provider: 'claude', text: 'make me a knight', permissionMode: 'accept-edits', model: 'haiku', context: null }
    expect(await provider.send(request)).toEqual({ ok: true, value: null })
    await vi.waitFor(() => expect(q.setMcpServers).toHaveBeenCalledOnce())
    const options = q.options()

    // The token is not on the command line: only the in-process engine server is in the start options.
    expect(Object.keys(options.mcpServers ?? {})).toEqual(['engine'])
    const seen = new WeakSet<object>()
    const plain = JSON.stringify(options, (_k, v: unknown) => {
      if (typeof v === 'function') return undefined
      if (v && typeof v === 'object') { if (seen.has(v)) return undefined; seen.add(v) }
      return v
    })
    expect(plain).not.toContain(TOKEN)
    expect(options.systemPrompt).toMatchObject({ append: expect.stringContaining('## PixelLab (optional') })
    expect(options.canUseTool).toBeTypeOf('function')
    // It goes over the control channel instead, as a remote HTTP server with the bearer header.
    const servers = (q.setMcpServers.mock.calls[0] as unknown as [Record<string, McpHttpServerConfig>])[0]
    expect(Object.keys(servers)).toEqual(['engine', 'pixellab'])
    expect(servers.pixellab).toMatchObject({ type: 'http', url: `${fake.origin}/mcp`, headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(servers.pixellab!.tools).toContainEqual({ name: 'create_character', permission_policy: 'always_ask' })
    expect(servers.pixellab!.tools).toContainEqual({ name: 'sandbox_bash', permission_policy: 'always_deny' })

    // The hook: reads pass, spending asks, sandboxes are refused.
    const hook = options.hooks!.PreToolUse![0]!.hooks[0]!
    const base = { hook_event_name: 'PreToolUse', tool_use_id: 'x', session_id: 's', transcript_path: '', cwd: project } as const
    const decide = async (tool: string, input: unknown = {}) => ((await hook({ ...base, tool_name: `mcp__pixellab__${tool}`, tool_input: input }, 'x', { signal: new AbortController().signal })) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    expect(await decide('get_character')).toBe('allow')
    expect(await decide('create_character', { description: 'knight' })).toBe('ask')
    expect(await decide('sandbox_bash')).toBe('deny')

    // The approval card: names the service, what is made and the rough cost.
    const input = { description: 'brave knight', n_directions: 4, size: 32 }
    const asked = options.canUseTool!('mcp__pixellab__create_character', input, { signal: new AbortController().signal, toolUseID: 'tool-1', requestId: 'r' } as never)
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('permission-request'))
    const card = events.at(-1) as Extract<AgentEvent, { type: 'permission-request' }>
    expect(card).toMatchObject({ title: 'PixelLab · Create character “brave knight”', connection: { service: 'PixelLab', action: 'Create character', subject: 'brave knight', spends: true, estimate: 'about 2 generations' } })
    provider.respondPermission({ requestId: card.requestId, decision: 'allow-always' })
    expect(await asked).toMatchObject({ behavior: 'allow' })
    // "Allow for this conversation" covers the next generating call without asking.
    const count = events.length
    expect(await options.canUseTool!('mcp__pixellab__animate_character', { character_id: 'c' }, { signal: new AbortController().signal, toolUseID: 'tool-2', requestId: 'r2' } as never)).toMatchObject({ behavior: 'allow' })
    expect(events.length).toBe(count)
    expect(await decide('create_character', { description: 'second' })).toBe('allow')

    // What the CLI would do with that server: call PixelLab's tools with the header.
    const pixellab = servers.pixellab!
    expect((await mcp({ ...pixellab, headers: { Authorization: 'Bearer nope' } }, 'initialize')).status).toBe(401)
    expect((await mcp(pixellab, 'initialize')).status).toBe(200)
    const created = await mcp(pixellab, 'tools/call', { name: 'create_character', arguments: input })
    const id = /character_id: (\S+)/.exec(created.body!.result.content[0]!.text)![1]!
    expect(fake.charged()).toBe(2)
    expect((await mcp(pixellab, 'tools/call', { name: 'get_character', arguments: { character_id: id } })).body!.result.content[0]!.text).toMatch(/Processing/)
    const ready = (await mcp(pixellab, 'tools/call', { name: 'get_character', arguments: { character_id: id } })).body!.result.content[0]!.text
    const sheetLink = /Spritesheet: (\S+)/.exec(ready)![1]!
    const zipLink = /Download: (\S+)/.exec(ready)![1]!

    // Bringing it in: the engine tool given to this session.
    const turn = (await service.forTurn('accept-edits'))!
    const importTool = turn.tools.find((t) => t.name === 'import_pixellab_art')!
    const call = async (args: Record<string, unknown>) => (await importTool.handler(args as never, {})) as { isError?: boolean; content: { text: string }[] }
    const landed = await call({ url: sheetLink, name: 'knight', pixelsPerUnit: 32 })
    expect(landed.isError, landed.content[0]!.text).toBeUndefined()
    expect(JSON.parse(landed.content[0]!.text)).toMatchObject({ ok: true, kind: 'sprite-sheet', files: ['assets/pixellab/knight.png', 'assets/pixellab/knight.sprite.json'] })
    const sheet = parseSpriteSheet(await readFile(join(project, 'assets/pixellab/knight.sprite.json'), 'utf8'))
    expect(sheet.ok && sheet.sheet).toMatchObject({ image: 'knight.png', filter: 'pixel', pixelsPerUnit: 32, frames: { type: 'grid', frameWidth: 32, frameHeight: 32 } })
    expect(sheet.ok && Object.keys(sheet.sheet.animations)).toEqual(['turn', 'face-south', 'face-west', 'face-east', 'face-north', 'walking-south', 'walking-west', 'walking-east', 'walking-north'])
    expect(sheet.ok && sheet.sheet.animations['walking-west']!.frames).toEqual([8, 9, 10, 11])
    // Never overwrites: the same name again becomes "knight 2".
    expect(JSON.parse((await call({ url: sheetLink, name: 'knight' })).content[0]!.text).files).toEqual(['assets/pixellab/knight 2.png', 'assets/pixellab/knight 2.sprite.json'])
    expect(parseSpriteSheet(await readFile(join(project, 'assets/pixellab/knight 2.sprite.json'), 'utf8'))).toMatchObject({ ok: true, sheet: { image: 'knight 2.png' } })
    // A ZIP of frames becomes a folder of images; a tileset image comes in inline.
    expect(JSON.parse((await call({ url: zipLink, name: 'knight-frames', folder: 'assets/art' })).content[0]!.text)).toMatchObject({ kind: 'frames', files: expect.arrayContaining(['assets/art/knight-frames/default/rotations/south.png', 'assets/art/knight-frames/metadata.json']) })
    expect(JSON.parse((await call({ url: `${fake.origin}/mcp/tilesets/t1/image`, name: 'grass' })).content[0]!.text)).toMatchObject({ kind: 'image', files: ['assets/pixellab/grass.png'] })
    // Only PixelLab's hosts, only inside the project.
    expect(await call({ url: 'https://example.com/x.png', name: 'x' })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('own servers') }] })
    expect(await call({ url: sheetLink, name: 'x', folder: '../outside' })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('outside the project') }] })
    expect((await readdir(join(project, 'assets/pixellab'))).sort()).toEqual(['grass.png', 'knight 2.png', 'knight 2.sprite.json', 'knight.png', 'knight.sprite.json'])

    // Chat rows read well, and a tool that echoes the token is redacted before the renderer.
    q.release([
      { type: 'assistant', parent_tool_use_id: null, uuid: 'u1', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tool-1', name: 'mcp__pixellab__create_character', input }] } } as unknown as SDKMessage,
      { type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: `queued (debug: Authorization: Bearer ${TOKEN})` }] } } as unknown as SDKMessage,
    ])
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'completed' }))
    expect(events.find((e) => e.type === 'tool-started')).toMatchObject({ kind: 'other', title: 'PixelLab · Create character “brave knight”' })
    expect(events.find((e) => e.type === 'tool-finished')).toMatchObject({ output: 'queued (debug: Authorization: Bearer [hidden token])' })
    expect(JSON.stringify(events)).not.toContain(TOKEN)
    expect(JSON.stringify(states)).not.toContain(TOKEN)
    await provider.shutdown()
  })

  it('in full access, spending still asks unless the user allowed it', async () => {
    await service.setToken('pixellab', TOKEN)
    const events: AgentEvent[] = []
    const provider = new AgentHost({ emit: (e) => events.push(e), invokeEngine: vi.fn() as never, getProjectDir: () => project, connections: service })
    let q = scriptedQuery()
    await provider.send({ threadId: 'a', provider: 'claude', text: 'go', permissionMode: 'auto', model: null, context: null })
    await vi.waitFor(() => expect(q.setMcpServers).toHaveBeenCalledOnce())
    expect(q.options()).toMatchObject({ permissionMode: 'bypassPermissions' })
    expect(q.options().canUseTool).toBeTypeOf('function')
    const asked = q.options().canUseTool!('mcp__pixellab__create_character', { description: 'tree' }, { signal: new AbortController().signal, toolUseID: 't', requestId: 'r' } as never)
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('permission-request'))
    provider.respondPermission({ requestId: (events.at(-1) as { requestId: string }).requestId, decision: 'deny' })
    expect(await asked).toMatchObject({ behavior: 'deny' })
    q.release([])
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn-finished'))

    await service.setOptions('pixellab', { askBeforeSpending: false })
    q = scriptedQuery()
    await provider.send({ threadId: 'b', provider: 'claude', text: 'go', permissionMode: 'auto', model: null, context: null })
    await vi.waitFor(() => expect(q.setMcpServers).toHaveBeenCalledOnce())
    expect(await q.options().canUseTool!('mcp__pixellab__create_character', { description: 'tree' }, { signal: new AbortController().signal, toolUseID: 't', requestId: 'r' } as never)).toMatchObject({ behavior: 'allow' })
    expect((q.setMcpServers.mock.calls[0] as unknown as [Record<string, McpHttpServerConfig>])[0].pixellab!.tools!.some((p) => p.permission_policy === 'always_ask')).toBe(false)
    q.release([])
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn-finished'))
    await service.setOptions('pixellab', { askBeforeSpending: true })
    await provider.shutdown()
  })

  it('after removal the agent gets no PixelLab tools and no PixelLab text', async () => {
    await service.setToken('pixellab', TOKEN)
    expect((await service.remove('pixellab')).connections[0]).toMatchObject({ connected: false, hint: null })
    expect(await readFile(join(userData, CONNECTIONS_FILE), 'utf8')).not.toMatch(/"token"/)
    const events: AgentEvent[] = []
    const provider = new AgentHost({ emit: (e) => events.push(e), invokeEngine: vi.fn() as never, getProjectDir: () => project, connections: service })
    const q = scriptedQuery()
    await provider.send({ threadId: 'r', provider: 'claude', text: 'go', permissionMode: 'auto', model: null, context: null })
    q.release([])
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn-finished'))
    expect(q.setMcpServers).not.toHaveBeenCalled()
    expect(JSON.stringify(q.options().systemPrompt)).not.toMatch(/pixellab/i)
    expect(q.options().canUseTool).toBeUndefined()
    await provider.shutdown()
  })
})
