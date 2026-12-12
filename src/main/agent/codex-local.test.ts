import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../shared/agent'
import { findCodex } from './codex-discovery'
import { openCodex, type CodexPeer } from './codex-rpc'
import { serverArgs } from './codex-session'
import { CodexTurn } from './codex-turn'
import { codexTools } from './codex-tools'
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
    const run = (session?: string) => {
      const peer = localPeer(file, root, cwd, home, base)
      peers.push(peer)
      return new CodexTurn(peer, {
        cwd, session, prompt: 'Inspect the fixture.', instructions: 'Use the Foliage tools.',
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
    const expected = codexTools(invoke as EngineInvoker).definitions.map(tool => tool.name).sort()
    for (const body of requests) {
      expect(/HOME_CANARY|PROJECT_CANARY|CONFIG_CANARY/.test(body)).toBe(false)
      const tools = JSON.parse(body).tools as { name: string; type: string; tools?: { name: string }[] }[]
      expect(tools.filter(t => t.type === 'function').map(t => t.name).sort()).toEqual(expected)
      for (const tool of tools.filter(t => t.type !== 'function')) {
        // The CLI may also offer a question, which CodexTurn refuses.
        expect(tool).toMatchObject({ type: 'namespace', name: 'message_user', tools: [{ name: 'request_user_input' }] })
      }
    }
    expect(invoke).toHaveBeenCalledOnce()
    expect(invoke).toHaveBeenCalledWith('scene.describe', {})
    expect(requests[1]!.includes('FixtureScene')).toBe(true)
    expect(events).toContainEqual(expect.objectContaining({ type: 'text-delta', text: 'Scene inspected.' }))
    const saved = events.find(event => event.type === 'session')
    if (!saved || saved.type !== 'session') throw Error('No session')
    requests.length = 0
    const resumed = await run(saved.sessionId)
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
