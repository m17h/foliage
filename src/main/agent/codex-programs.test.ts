import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentEvent, AgentPermissionMode } from '../../shared/agent'
import type { AgentConnections } from '../connections/agent-types'
import { startFakePixelLab } from '../connections/fake/pixellab-fake'
import { pixelLabVerdict } from '../connections/pixellab/adapter'
import { CheckpointStore } from './checkpoints'
import { SHELL_NAME } from './commands'
import { AgentHost } from './host'
import { replyLedger } from './reply-ledger'
import { ScriptedCodex } from './scripted-codex'

const windows = process.platform === 'win32'
let root = ''
let dir = ''
let host: AgentHost
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-codex-programs-'))
  dir = join(root, 'game')
  await mkdir(join(dir, 'build'), { recursive: true })
  await writeFile(join(dir, 'build', 'level.txt'), 'mine')
})
afterEach(async () => {
  await host.shutdown()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

async function reply(calls: [string, unknown][], mode: AgentPermissionMode, answer: 'allow' | 'deny' = 'allow', connections?: AgentConnections, helper?: [string, unknown][]) {
  const events: AgentEvent[] = []
  const store = new CheckpointStore({ dir: join(root, 'store'), projectDir: dir })
  const peer = new ScriptedCodex(calls, { calls: helper })
  host = new AgentHost({
    connections, invokeEngine: vi.fn().mockResolvedValue({}), getProjectDir: () => dir,
    checkpoints: { create: async () => (await store.create('before-reply')).id },
    emit: (event) => {
      events.push(event)
      if (event.type === 'permission-request') setTimeout(() => host.respondPermission({ requestId: event.requestId, decision: answer }), 0)
    },
  })
  host.scriptCodexTurn(() => peer)
  expect(await host.send({ threadId: 't', provider: 'codex', text: 'go', permissionMode: mode, model: null, context: null })).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn-finished'), { timeout: 30_000 })
  const asked = events.filter((e) => e.type === 'permission-request')
  const before = events.find((e) => e.type === 'checkpoint')!
  return { events, peer, asked, store, before: before.type === 'checkpoint' ? before.checkpointId! : '', turn: before.type === 'checkpoint' ? before.turnId : '' }
}
const change = { command: windows ? "Set-Content build/level.txt theirs -NoNewline" : 'printf theirs > build/level.txt', description: 'Change the level' }

it('asks before a command as for Claude\'s, and Undo brings back what it changed, in any folder', async () => {
  const { events, asked, store, before, turn } = await reply([['run_command', change]], 'accept-edits')
  expect(asked).toMatchObject([{ name: SHELL_NAME, kind: 'command', title: `Run ${change.command}`, input: change }])
  expect(events.at(-1)).toMatchObject({ outcome: 'completed' })
  expect(await readFile(join(dir, 'build', 'level.txt'), 'utf8')).toBe('theirs')
  const after = (await store.create('after-reply')).id
  const scope = (paths: string[], existed: (path: string) => boolean) => replyLedger.scope(turn, paths, existed)
  expect(await store.scopedChanges(before, after, scope)).toMatchObject({ claude: ['build/level.txt'], conflicts: [], kept: [] })
  await store.restore({ target: before, from: before, to: after, expected: after }, scope)
  expect(await readFile(join(dir, 'build', 'level.txt'), 'utf8')).toBe('mine')
}, 60_000)

it('runs nothing the user refused, from sub-agents either, and asks nothing in Full auto', async () => {
  const refused = await reply([['run_command', change]], 'ask', 'deny')
  expect(refused.peer.answers[0]).toMatchObject({ success: false })
  expect(await readFile(join(dir, 'build', 'level.txt'), 'utf8')).toBe('mine')
  await host.shutdown()
  const parts = await reply([['run_sub_agents', { agents: [{ title: 'One', task: 'x' }] }]], 'ask', 'allow', undefined, [['run_command', change]])
  expect(parts.asked.map((e) => e.type === 'permission-request' && e.name)).toEqual(['Agent', SHELL_NAME])
  await host.shutdown()
  await writeFile(join(dir, 'build', 'level.txt'), 'mine')
  expect((await reply([['run_command', change]], 'auto')).asked).toEqual([])
  expect(await readFile(join(dir, 'build', 'level.txt'), 'utf8')).toBe('theirs')
}, 60_000)

it('asks before adding packages, also when edits are automatic', async () => {
  const { asked, peer } = await reply([['install_packages', { packages: ['simplex-noise', 'alea@1'] }]], 'accept-edits', 'deny')
  expect(asked).toMatchObject([{ name: 'mcp__engine__install_packages', title: 'Add simplex-noise, alea@1' }])
  expect(peer.answers[0]).toMatchObject({ success: false })
}, 60_000)

it('uses a connected service by its rules: free calls pass, spending asks, and the token stays here', async () => {
  const token = 'fake-pixellab-token'
  const fake = await startFakePixelLab({ tokens: [token] })
  const connections: AgentConnections = {
    redact: (value) => JSON.parse(JSON.stringify(value).replaceAll(token, '[hidden token]')),
    forTurn: async (mode) => ({ servers: { pixellab: { type: 'http', url: `${fake.origin}/mcp`, headers: { Authorization: `Bearer ${token}` } } }, guide: 'PIXELLAB_GUIDE', tools: [], verdict: (name, input) => pixelLabVerdict(name, input, mode, { askBeforeSpending: true }) }),
  }
  const use = (tool: string, input: object): [string, unknown] => ['use_service_tool', { name: `mcp__pixellab__${tool}`, input }]
  try {
    const { events, asked, peer } = await reply([use('get_balance', {}), use('create_character', { description: 'brave knight' }), use('sandbox_bash', { command: 'x' })], 'auto', 'allow', connections)
    expect(asked).toMatchObject([{ name: 'mcp__pixellab__create_character', title: 'PixelLab · Create character “brave knight”', input: { description: 'brave knight' }, connection: { spends: true } }])
    expect(fake.charged()).toBeGreaterThan(0)
    expect(fake.calls.some((c) => c.tool === 'sandbox_bash')).toBe(false)
    expect(peer.answers.map((a) => a.success)).toEqual([true, true, false])
    const { developerInstructions } = peer.requests.find((r) => r.method === 'thread/start')!.params
    expect(developerInstructions).toContain('## Connected services')
    expect(developerInstructions).toContain('PIXELLAB_GUIDE')
    expect(JSON.stringify([events, peer.requests, peer.answers])).not.toContain(token)
  } finally { await fake.close() }
}, 60_000)
