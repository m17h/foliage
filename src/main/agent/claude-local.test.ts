import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../shared/agent'
import { ClaudeDiscovery } from './discovery'
import { AgentHost } from './host'
import type { EngineInvoker } from './types'

// The installed Claude Code with a synthetic service on loopback: a temporary
// config folder and a made-up key, so no sign-in, settings or tokens are used.
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

interface Seen { sub: boolean; guide: boolean; role: boolean; tools: string[]; text: string; all: string }

async function localClaude(background: boolean | undefined, slowMs: number) {
  // Found with the real home folder, before it is replaced.
  const found = await new ClaudeDiscovery().status()
  if (!found.executablePath) throw Error('Install Claude Code to run the local service test.')
  const root = await mkdtemp(join(tmpdir(), 'foliage-claude-local-'))
  const project = join(root, 'project')
  await mkdir(project)
  const seen: Seen[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{}')
      return
    }
    const request = JSON.parse(body) as { model: string; tools?: { name: string }[]; messages: { content: unknown }[]; system?: unknown }
    const text = JSON.stringify(request.messages)
    const sub = text.includes('PART_TASK') && !text.includes('START_HERE')
    const answered = text.includes('"tool_result"')
    const all = JSON.stringify([request.system, request.messages])
    seen.push({ sub, guide: all.includes('## Working in Foliage'), role: all.includes('You are a sub-agent'), tools: (request.tools ?? []).map(t => t.name), text, all })
    const id = seen.length
    if (sub) await new Promise(r => setTimeout(r, slowMs))
    const use = sub ? { name: 'mcp__engine__describe_scene', input: {} }
      : { name: 'Agent', input: { description: 'Build trees', prompt: 'PART_TASK', subagent_type: 'general-purpose', ...(background === undefined ? {} : { run_in_background: background }) } }
    const content = answered || !request.tools?.some(t => t.name === use.name) ? { type: 'text', text: sub ? 'TEN_TREES' : `Reply ${id}.` } : { type: 'tool_use', id: 'toolu_' + id, ...use }
    const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end([
      event('message_start', { message: { id: 'msg_' + id, type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }),
      event('content_block_start', { index: 0, content_block: 'text' in content ? { type: 'text', text: '' } : { ...content, input: {} } }),
      event('content_block_delta', { index: 0, delta: 'text' in content ? { type: 'text_delta', text: content.text } : { type: 'input_json_delta', partial_json: JSON.stringify(use.input) } }),
      event('content_block_stop', { index: 0 }),
      event('message_delta', { delta: { stop_reason: 'text' in content ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } }),
      event('message_stop', {}),
    ].join(''))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Expected loopback')
  for (const key of Object.keys(process.env)) if (/^(ANTHROPIC|CLAUDE|AWS|GOOGLE|VERTEX|BEDROCK)/i.test(key)) vi.stubEnv(key, undefined)
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']) vi.stubEnv(key, root)
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, 'config'))
  vi.stubEnv('ANTHROPIC_BASE_URL', 'http://127.0.0.1:' + address.port)
  vi.stubEnv('ANTHROPIC_API_KEY', 'fixture-key')
  vi.stubEnv('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', '1')
  vi.spyOn(ClaudeDiscovery.prototype, 'status').mockResolvedValue({ ...found, authenticated: true, problem: null })
  const events: AgentEvent[] = []
  const invoke = vi.fn().mockResolvedValue({ name: 'FixtureScene' })
  const host = new AgentHost({ emit: e => events.push(e), invokeEngine: invoke as EngineInvoker, getProjectDir: () => project })
  return {
    host, events, seen, invoke,
    async close() {
      await host.shutdown()
      server.close()
      server.closeAllConnections()
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
    },
  }
}
const message = { threadId: 'local', provider: 'claude' as const, text: 'START_HERE', permissionMode: 'auto' as const, model: null, context: null }

it.skipIf(process.env.FOLIAGE_CLAUDE_LOCAL !== '1').each([['in the background, the default', undefined], ['waited for', false]] as const)(
  'keeps the reply open for a sub-agent that knows Foliage: %s', async (_, background) => {
    const { host, events, seen, invoke, close } = await localClaude(background, 1500)
    try {
      expect(await host.send(message)).toEqual({ ok: true, value: null })
      await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn-finished'), { timeout: 40_000 })
      expect(events.at(-1)).toMatchObject({ outcome: 'completed', error: null })
      expect(events.filter(e => e.type === 'sub-agent')).toMatchObject([{ title: 'Build trees', state: 'working' }, { state: 'done' }])
      // Claude has the web, commands and packages here (the web by name, loaded when needed).
      const first = seen.find(r => !r.sub && r.tools.length)!
      expect([...first.tools.filter(name => name.startsWith('Web')), /calling them:[^"]*WebFetch\\nWebSearch/.test(first.all) ? 'listed' : '']).not.toEqual([''])
      expect(first.tools.filter(name => /^(?:Bash|PowerShell)$/.test(name))).not.toEqual([])
      expect(first.tools).toContain('mcp__engine__install_packages')
      // It worked in the editor with the guide, and Claude got its report before the reply ended.
      const parts = seen.filter(r => r.sub)
      expect(parts.length).toBeGreaterThan(1)
      for (const part of parts) expect(part).toMatchObject({ guide: true, role: true, tools: expect.arrayContaining(['mcp__engine__create_entity']) })
      expect(invoke).toHaveBeenCalledWith('scene.describe', {}, expect.anything())
      expect(seen.at(-1)).toMatchObject({ sub: false, role: false, text: expect.stringContaining('TEN_TREES') })
      const ends = events.filter(e => e.type === 'tool-finished')
      expect(ends).toHaveLength(1)
      expect(ends[0]).toMatchObject({ ok: true, output: expect.stringContaining('TEN_TREES') })
      expect(ends[0]!.output).not.toContain('Async agent launched')
    } finally { await close() }
  }, 60_000)

it.skipIf(process.env.FOLIAGE_CLAUDE_LOCAL !== '1')('stops a background sub-agent with the reply', async () => {
  const { host, events, close } = await localClaude(undefined, 20_000)
  try {
    await host.send(message)
    await vi.waitFor(() => expect(events.some(e => e.type === 'text-delta')).toBe(true), { timeout: 30_000 })
    await new Promise(r => setTimeout(r, 1000))
    expect(events.some(e => e.type === 'turn-finished')).toBe(false)
    await host.interrupt('local')
    expect(events.filter(e => e.type === 'turn-finished')).toMatchObject([{ outcome: 'interrupted' }])
  } finally { await close() }
}, 60_000)
