import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../shared/agent'
import { findCodex } from './codex-discovery'
import { CodexFiles, FILE_TOOLS } from './codex-files'
import { openCodex, type CodexPeer } from './codex-rpc'
import { serverArgs } from './codex-session'
import { CodexTurn } from './codex-turn'
import { codexTools } from './codex-tools'
import { FileWrites } from './file-writes'
import type { EngineInvoker } from './types'

// Real app-server, synthetic provider on loopback. Never inherit the user's
// environment, credentials, project, hooks, service endpoints or Codex home.
const calls = [
  { name: 'describe_scene', args: {} },
  { name: 'exec_command', args: { cmd: 'echo NATIVE_CANARY' } },
  { name: 'apply_patch', args: { input: '*** Begin Patch\n*** Add File: unexpected.txt\n+unexpected\n*** End Patch' } },
]

function fixtureReply(step: number) {
  const call = calls[step - 1]
  const item = call
    ? { type: 'function_call', id: 'fc_' + step, call_id: 'call_' + step, name: call.name, arguments: JSON.stringify(call.args) }
    : { type: 'message', role: 'assistant', id: 'msg_1', content: [{ type: 'output_text', text: 'Scene inspected.' }] }
  const id = 'resp_' + step
  const usage = {
    input_tokens: step === 1 ? 100 : 105, output_tokens: 12, total_tokens: step === 1 ? 112 : 117,
    input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 },
  }
  return [
    { type: 'response.created', response: { id } },
    // OpenAI runs searches itself: they only show up in its answer.
    ...(call ? [] : [{ type: 'response.output_item.done', item: { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', query: 'fixture search' } } }]),
    { type: 'response.output_item.done', item },
    { type: 'response.completed', response: { id, status: 'completed', output: [], usage } },
  ].map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join('')
}

function localPeer(file: string, root: string, cwd: string, home: string, base: string) {
  const peer = openCodex(file, cwd, serverArgs(['fixture_server']), {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root,
    HOME: root, USERPROFILE: root, LOCALAPPDATA: root, APPDATA: root,
    CODEX_HOME: home, OPENAI_BASE_URL: base,
  })
  const request = peer.request
  let approvedId: unknown
  // Substitute the account and provider only in this test. Never permit a turn
  // unless the real client confirmed the loopback fixture thread.
  peer.request = async (method, params) => {
    if (method === 'account/read') return { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }
    if (method === 'thread/start' || method === 'thread/resume') {
      const result = await request(method, { ...params, modelProvider: 'fixture' })
      if (result.modelProvider !== 'fixture') throw Error('Unexpected provider')
      approvedId = (result.thread as { id: string }).id
      return { ...result, modelProvider: 'openai' }
    }
    if (method === 'turn/start' && (!approvedId || params.threadId !== approvedId)) throw Error('Unexpected thread')
    return request(method, params)
  }
  return peer
}

it.skipIf(process.env.FOLIAGE_CODEX_LOCAL !== '1')('checks actual Codex tool exposure and usage with a local provider', async () => {
  const file = await findCodex()
  if (!file) throw Error('Install Codex to run the local provider test.')
  const root = await mkdtemp(join(tmpdir(), 'foliage-codex-local-'))
  const home = join(root, 'home')
  const cwd = join(root, 'workspace')
  const requests: string[] = []
  let unexpected = false
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/responses' || req.headers.authorization || requests.length >= calls.length + 1) {
      unexpected = true
      res.writeHead(403).end()
      return
    }
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(body)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(fixtureReply(requests.length))
  })
  const peers: CodexPeer[] = []
  const stop = () => peers.forEach(peer => peer.close(true))
  const timeout = setTimeout(stop, 30_000)
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Expected loopback')
    const base = 'http://127.0.0.1:' + address.port + '/v1'
    await mkdir(home)
    await mkdir(cwd)
    await writeFile(join(home, 'config.toml'), [
      'model_provider="fixture"', 'model="gpt-5.4"', 'cli_auth_credentials_store="file"',
      'developer_instructions="CONFIG_CANARY"', '[model_providers.fixture]', 'name="Fixture"',
      'wire_api="responses"', 'base_url="' + base + '"', 'request_max_retries=0', 'stream_max_retries=0',
      '[mcp_servers.fixture_server]', 'url="' + base + '/unexpected"',
    ].join('\n'))
    await writeFile(join(home, 'hooks.json'), JSON.stringify({
      hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo hook > hook-ran.txt' }] }] },
    }))
    await writeFile(join(cwd, 'AGENTS.md'), 'PROJECT_CANARY')
    const global = join(home, 'AGENTS.md')
    await writeFile(global, 'HOME_CANARY')
    const events: AgentEvent[] = []
    const invoke = vi.fn().mockResolvedValue({ name: 'FixtureScene' })
    const run = (session?: string, sessionTools?: string) => {
      const peer = localPeer(file, root, cwd, home, base)
      peers.push(peer)
      return new CodexTurn(peer, {
        cwd, session, sessionTools, prompt: 'Inspect the fixture.', instructions: 'Use the Foliage tools.', helperInstructions: 'HELPER_GUIDE',
        signal: new AbortController().signal, invoke: invoke as EngineInvoker, emit: event => events.push(event),
        request: { threadId: 'local', provider: 'codex', permissionMode: 'ask', context: null, model: 'gpt-5.4', text: 'Inspect' },
      }).run()
    }
    expect(await run()).toMatchObject({ outcome: 'error', error: expect.stringContaining('additional instructions') })
    expect(requests).toHaveLength(0)
    await rm(global)
    const result = await run()
    expect(result).toMatchObject({ outcome: 'completed', usage: { inputTokens: 415, outputTokens: 48, costUsd: null } })
    expect(unexpected).toBe(false)
    expect(requests).toHaveLength(calls.length + 1)
    expect(existsSync(join(cwd, 'hook-ran.txt'))).toBe(false)
    expect(existsSync(join(cwd, 'unexpected.txt'))).toBe(false)
    for (const [index, call] of calls.entries()) {
      if (index === 0) continue
      expect(JSON.parse(requests[index + 1]!).input).toContainEqual(expect.objectContaining({
        type: 'function_call_output', call_id: 'call_' + (index + 1), output: 'unsupported call: ' + call.name,
      }))
    }
    const editorTools = codexTools(invoke as EngineInvoker).definitions.map(tool => tool.name).sort()
    const expected = [...editorTools, 'run_sub_agents'].sort()
    for (const body of requests) {
      expect(/HOME_CANARY|PROJECT_CANARY|CONFIG_CANARY/.test(body)).toBe(false)
      const tools = JSON.parse(body).tools as { name: string; type: string; tools?: { name: string }[] }[]
      expect(tools.filter(t => t.type === 'function').map(t => t.name).sort()).toEqual(expected)
      expect(tools.filter(t => t.type === 'web_search')).toMatchObject([{ external_web_access: true }])
      for (const tool of tools.filter(t => t.type !== 'function' && t.type !== 'web_search')) {
        // The CLI may also offer a question, which CodexTurn refuses.
        expect(tool).toMatchObject({ type: 'namespace', name: 'message_user', tools: [{ name: 'request_user_input' }] })
      }
    }
    expect(invoke).toHaveBeenCalledOnce()
    expect(invoke).toHaveBeenCalledWith('scene.describe', {})
    expect(requests[1]!.includes('FixtureScene')).toBe(true)
    expect(events).toContainEqual(expect.objectContaining({ type: 'text-delta', text: 'Scene inspected.' }))
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-started', name: 'WebSearch', title: 'Search web fixture search' }))
    const saved = events.find(event => event.type === 'session')
    if (!saved || saved.type !== 'session') throw Error('No session')
    requests.length = 0
    const resumed = await run(saved.sessionId, saved.tools)
    expect(resumed).toMatchObject({ outcome: 'completed', usage: { inputTokens: 415, outputTokens: 48 } })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(requests[0]!.includes('Scene inspected.')).toBe(true)
  } finally {
    clearTimeout(timeout)
    stop()
    await Promise.all(peers.map(peer => peer.closed))
    server.close()
    server.closeAllConnections()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}, 40_000)

// The client's own sub-agents get no editor tools; these are the ones Foliage runs (codex-turn.ts).
it.skipIf(process.env.FOLIAGE_CODEX_LOCAL !== '1')('runs sub-agents that can use the editor and write game code through the actual client', async () => {
  const file = await findCodex()
  if (!file) throw Error('Install Codex to run the local provider test.')
  const root = await mkdtemp(join(tmpdir(), 'foliage-codex-local-'))
  const home = join(root, 'home')
  const cwd = join(root, 'workspace')
  const seen: { who: string; tools: string[]; body: string }[] = []
  let step = 0
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const { input, tools } = JSON.parse(body) as { input: { type: string }[]; tools: { name: string }[] }
    const who = /PART_(ONE|TWO)/.exec(body.includes('START_HERE') ? '' : body)?.[0] ?? 'main'
    seen.push({ who, tools: tools.map(t => t.name), body })
    const id = ++step
    const answered = input.some(x => x.type === 'function_call_output')
    const call = who === 'main' ? { name: 'run_sub_agents', args: { agents: [{ title: 'One', task: 'PART_ONE' }, { title: 'Two', task: 'PART_TWO' }] } } : who === 'PART_ONE' ? { name: 'write_file', args: { file_path: 'behaviors/Door.ts', content: 'export const open = true\n' } } : { name: 'describe_scene', args: {} }
    const item = answered
      ? { type: 'message', role: 'assistant', id: 'msg_' + id, content: [{ type: 'output_text', text: who + ' finished' }] }
      : { type: 'function_call', id: 'fc_' + id, call_id: 'call_' + id, name: call.name, arguments: JSON.stringify(call.args) }
    const usage = { input_tokens: 100, output_tokens: 10, total_tokens: 110, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end([
      { type: 'response.created', response: { id: 'resp_' + id } }, { type: 'response.output_item.done', item },
      { type: 'response.completed', response: { id: 'resp_' + id, status: 'completed', output: [], usage } },
    ].map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join(''))
  })
  let peer: CodexPeer | undefined
  const timeout = setTimeout(() => peer?.close(true), 30_000)
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Expected loopback')
    const base = 'http://127.0.0.1:' + address.port + '/v1'
    await mkdir(home)
    await mkdir(cwd)
    // The game is not the client's own folder: only Foliage writes in it.
    const game = join(root, 'game')
    await mkdir(game)
    await writeFile(join(home, 'config.toml'), [
      'model_provider="fixture"', 'model="gpt-5.4"', '[model_providers.fixture]', 'name="Fixture"',
      'wire_api="responses"', 'base_url="' + base + '"', 'request_max_retries=0', 'stream_max_retries=0',
    ].join('\n'))
    // Every thread must be one this test opened with the fixture provider.
    peer = openCodex(file, cwd, serverArgs([]), {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root,
      HOME: root, USERPROFILE: root, LOCALAPPDATA: root, APPDATA: root, CODEX_HOME: home,
    })
    const request = peer.request
    const opened = new Set<unknown>()
    peer.request = async (method, params) => {
      if (method === 'account/read') return { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }
      if (method === 'thread/start') {
        const result = await request(method, { ...params, modelProvider: 'fixture' })
        if (result.modelProvider !== 'fixture') throw Error('Unexpected provider')
        opened.add((result.thread as { id: string }).id)
        return { ...result, modelProvider: 'openai' }
      }
      if (method === 'turn/start' && !opened.has(params.threadId)) throw Error('Unexpected thread')
      return request(method, params)
    }
    const events: AgentEvent[] = []
    const invoke = vi.fn().mockResolvedValue({ name: 'FixtureScene' })
    const signal = new AbortController().signal
    const writes = new FileWrites(game, { ai: 'Codex', notice: () => undefined, clash: () => null, wrote: () => undefined })
    const result = await new CodexTurn(peer, {
      cwd: game, clientCwd: cwd, files: new CodexFiles(game, writes, signal, async () => undefined), prompt: 'START_HERE', instructions: 'MAIN_GUIDE', helperInstructions: 'HELPER_GUIDE',
      signal, invoke: invoke as EngineInvoker, emit: event => events.push(event),
      request: { threadId: 'local', provider: 'codex', permissionMode: 'auto', context: null, model: 'gpt-5.4', text: 'Inspect' },
    }).run()
    // Six requests of 100 / 10: two each for the conversation and both parts.
    expect(result).toMatchObject({ outcome: 'completed', usage: { inputTokens: 600, outputTokens: 60 } })
    expect(invoke).toHaveBeenCalledOnce()
    expect(await readFile(join(game, 'behaviors', 'Door.ts'), 'utf8')).toBe('export const open = true\n')
    expect(events.filter(e => e.type === 'sub-agent').map(e => e.state)).toEqual(['working', 'working', 'done', 'done'])
    for (const part of seen.filter(r => r.who !== 'main')) {
      expect(part.tools).toEqual(expect.arrayContaining(['create_entity', ...Object.keys(FILE_TOOLS)]))
      expect(part.tools).not.toContain('run_sub_agents')
      expect(part.body).toContain('HELPER_GUIDE')
      expect(part.body).not.toContain('MAIN_GUIDE')
    }
    const last = seen.filter(r => r.who === 'main').at(-1)!.body
    expect(last).toContain('PART_ONE finished')
    expect(last).toContain('PART_TWO finished')
  } finally {
    clearTimeout(timeout)
    peer?.close(true)
    await peer?.closed
    server.close()
    server.closeAllConnections()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}, 40_000)
