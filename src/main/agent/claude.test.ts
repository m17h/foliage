import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolve } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, AgentProviderStatus, AgentSendRequest } from '../../shared/agent'
import type { EngineInvoker } from './types'

const mock = vi.hoisted(() => ({ status: vi.fn(), invalidate: vi.fn(), rememberModels: vi.fn(), query: vi.fn() }))
vi.mock('./discovery', async (original) => ({
  ...await original<typeof import('./discovery')>(),
  ClaudeDiscovery: class {
    status = mock.status
    invalidate = mock.invalidate
    rememberModels = mock.rememberModels
  },
}))
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
  ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(), query: mock.query,
}))
import { ClaudeProvider } from './claude'

const cwd = process.cwd()
const status: AgentProviderStatus = { id: 'claude', label: 'Claude Code', supported: true, installed: true, executablePath: resolve('claude.exe'), version: '2.1.322', authenticated: true, problem: null, models: [] }
const request: AgentSendRequest = { threadId: 't', provider: 'claude', text: 'hello', permissionMode: 'ask', model: 'haiku', context: null }
const frame = (message: unknown) => message as SDKMessage
const result = (n = 1) => frame({ type: 'result', subtype: 'success', session_id: 'session-one', is_error: false, result: 'ok', duration_ms: 10, modelUsage: {}, usage: { input_tokens: n * 10, output_tokens: n }, total_cost_usd: n * 0.01 })
const init = frame({ type: 'system', subtype: 'init', session_id: 'session-one', model: 'haiku' })
const tick = () => new Promise<void>((r) => setImmediate(r))

function harness() {
  const events: AgentEvent[] = []
  let project: string | null = cwd
  const invoke = vi.fn().mockResolvedValue({}) as unknown as EngineInvoker
  const provider = new ClaudeProvider({ emit: (e) => events.push(e), invokeEngine: invoke, getProjectDir: () => project })
  return { provider, events, setProject: (path: string | null) => { project = path } }
}
function setQuery(messages: SDKMessage[] = [init, result()]) {
  let options!: Options
  const prompts: SDKUserMessage[] = []
  const close = vi.fn()
  mock.query.mockImplementation((args: { options: Options; prompt: AsyncIterable<SDKUserMessage> }) => {
    options = args.options
    const gen = (async function* () {
      const first = await args.prompt[Symbol.asyncIterator]().next()
      if (!first.done) prompts.push(first.value)
      for (const m of messages) yield m
    })()
    return Object.assign(gen, { close, supportedModels: vi.fn().mockResolvedValue([]) })
  })
  return { options: () => options, prompts, close }
}
beforeEach(() => {
  vi.clearAllMocks()
  mock.status.mockResolvedValue(status)
})
describe('Claude provider lifecycle (no Electron or live model requests)', () => {
  it('accepts promptly, rejects concurrent sends, resumes explicit sessions and changes mode', async () => {
    const h = harness()
    const q = setQuery()
    expect(await h.provider.send(request)).toEqual({ ok: true, value: null })
    expect(await h.provider.send(request)).toMatchObject({ ok: false, error: expect.stringContaining('still running') })
    await tick()
    expect(h.events.map((e) => e.type)).toEqual(['turn-started', 'session', 'turn-finished'])
    expect(q.options()).toMatchObject({ cwd, pathToClaudeCodeExecutable: status.executablePath, includePartialMessages: true, permissionMode: 'default', settingSources: ['user', 'project', 'local'], strictMcpConfig: true, env: expect.objectContaining({ ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }), model: 'haiku', systemPrompt: { type: 'preset', preset: 'claude_code', append: expect.stringContaining('mcp__engine__') } })
    expect(q.options().resume).toBeUndefined()
    expect(q.close).toHaveBeenCalledOnce()
    setQuery([init, result(2)])
    expect(await h.provider.send({ ...request, permissionMode: 'auto', model: 'sonnet' })).toMatchObject({ ok: true })
    await tick()
    const secondOptions = mock.query.mock.calls[1]?.[0].options as Options
    expect(secondOptions).toMatchObject({ resume: 'session-one', permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true, model: 'sonnet' })
    expect(secondOptions.canUseTool).toBeUndefined()
    expect(h.events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'completed', usage: { inputTokens: 10, outputTokens: 1 } })
    await h.provider.shutdown()
  })

  it('passes the open screens’ context to the agent, including the character editor’s', async () => {
    const h = harness()
    const q = setQuery()
    const character = { path: 'assets/hero.rig.json', mode: 'animate' as const, animation: 'walk@up', frame: 2, frames: 8, facing: 'up', parts: ['head'] }
    expect(await h.provider.send({ ...request, context: { scenePath: 'scenes/main.scene.json', selection: [], character } })).toEqual({ ok: true, value: null })
    await tick()
    expect(JSON.stringify(q.prompts[0]?.message.content)).toContain('walk@up')
    await h.provider.shutdown()
  })
  it('returns Result for malformed requests/no project, emits friendly missing install/auth errors', async () => {
    const h = harness()
    expect(await h.provider.send({ ...request, text: '' })).toMatchObject({ ok: false })
    h.setProject(null)
    expect(await h.provider.send(request)).toMatchObject({ ok: false, error: expect.stringContaining('Open a project') })
    h.setProject(cwd)
    mock.status.mockResolvedValue({ ...status, installed: false, executablePath: null, problem: 'Install Claude Code.' })
    expect(await h.provider.send(request)).toMatchObject({ ok: true })
    await tick()
    expect(h.events.at(-1)).toMatchObject({ outcome: 'error', error: expect.stringContaining('Install Claude Code') })
    mock.status.mockResolvedValue({ ...status, authenticated: false, problem: 'Open a terminal, run `claude`, and sign in.' })
    await h.provider.send(request)
    await tick()
    expect(h.events.at(-1)).toMatchObject({ outcome: 'error', error: expect.stringContaining('sign in') })
    expect(mock.query).not.toHaveBeenCalled()
    expect(mock.invalidate).toHaveBeenCalled()
  })
  it('handles crashes and result errors with exactly one terminal event', async () => {
    const h = harness()
    mock.query.mockImplementation(() => { throw new Error('native process crashed (exit 1)') })
    await h.provider.send(request)
    await tick()
    expect(h.events.at(-1)).toMatchObject({ outcome: 'error', error: expect.stringContaining('exit 1') })
    setQuery([init, frame({ ...result(), subtype: 'error_during_execution', is_error: true, errors: ['rate_limit: quota exhausted'] })])
    await h.provider.send(request)
    await tick()
    expect(h.events.at(-1)).toMatchObject({ outcome: 'error', error: expect.stringContaining('limited') })
    expect(h.events.filter((e) => e.type === 'turn-finished')).toHaveLength(2)
  })
  it('interrupts during startup and disposal forgets the session', async () => {
    const h = harness()
    let release!: (s: AgentProviderStatus) => void
    mock.status.mockImplementationOnce(() => new Promise((r) => { release = r }))
    await h.provider.send(request)
    const stopped = h.provider.interrupt('t')
    await tick()
    expect(h.events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'interrupted' })
    release(status)
    await stopped
    expect(mock.query).not.toHaveBeenCalled()
    const q = setQuery()
    await h.provider.send(request)
    await tick()
    await h.provider.disposeThread('t')
    await h.provider.send(request)
    await tick()
    expect(q.options().resume).toBeUndefined()
    await h.provider.shutdown()
  })
  it('denies a parked permission on interrupt before the terminal event and prevents late content', async () => {
    const h = harness()
    let options!: Options
    mock.query.mockImplementation((args: { options: Options }) => {
      options = args.options
      const gen = (async function* () {
        yield init
        await options.canUseTool?.('Write', { file_path: 'a' }, { requestId: 'p', toolUseID: 'tool', signal: new AbortController().signal })
        yield frame({ type: 'assistant', message: { id: 'late', content: [{ type: 'text', text: 'not emitted' }] } })
      })()
      return Object.assign(gen, { close: vi.fn(), supportedModels: vi.fn().mockResolvedValue([]) })
    })
    await h.provider.send(request)
    await tick()
    expect(h.events.at(-1)?.type).toBe('permission-request')
    await h.provider.interrupt('t')
    expect(h.events.slice(-2).map((e) => e.type)).toEqual(['permission-resolved', 'turn-finished'])
    expect(h.events.filter((e) => e.type === 'turn-finished')).toHaveLength(1)
    expect(h.events.some((e) => e.type === 'text-delta')).toBe(false)
  })
  it('forces asks for safe commands/edits despite CLI allow rules and scopes accept-edits', async () => {
    const h = harness()
    const q = setQuery()
    await h.provider.send({ ...request, permissionMode: 'accept-edits' })
    await tick()
    const hook = q.options().hooks?.PreToolUse?.[0]?.hooks[0]
    expect(hook).toBeDefined()
    const base = { hook_event_name: 'PreToolUse', tool_use_id: 'tool', session_id: 's', transcript_path: '', cwd } as const
    const opts = { signal: new AbortController().signal }
    expect(await hook?.({ ...base, tool_name: 'Bash', tool_input: { command: 'pwd' } }, 'tool', opts)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } })
    expect(await hook?.({ ...base, tool_name: 'Write', tool_input: { file_path: 'a' } }, 'tool', opts)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'allow' } })
    expect(await hook?.({ ...base, tool_name: 'Write', tool_input: { file_path: '../outside' } }, 'tool', opts)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } })
    h.setProject(resolve('other-project'))
    expect(await h.provider.send(request)).toMatchObject({ ok: false, error: expect.stringContaining('another project') })
    await h.provider.shutdown()
  })
  it('scrubs Electron env and reaps a real child process AND its grandchild on forced close', async () => {
    // Real OS processes, but no Claude/model/network: exercise the custom SDK
    // spawn/kill adapter using a tiny Node stand-in and its own descendant.
    const h = harness()
    let child: ChildProcess | undefined
    let grandchild = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    mock.query.mockImplementation((args: { options: Options }) => {
      const gen = (async function* () {
        child = args.options.spawnClaudeCodeProcess?.({ command: process.execPath,
          args: ['-e', `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true}); console.log(JSON.stringify({pid:c.pid,electron:process.env.ELECTRON_RUN_AS_NODE??null})); setInterval(()=>{},1000)`],
          cwd, env: { ...args.options.env, ELECTRON_RUN_AS_NODE: '1' }, signal: new AbortController().signal,
        }) as ChildProcess
        const payload = await new Promise<string>((r, reject) => {
          let text = ''
          timer = setTimeout(() => reject(new Error('Stand-in process did not start')), 5000)
          child?.once('error', reject)
          child?.stdout?.on('data', (chunk) => { text += String(chunk); if (text.includes('\n')) { clearTimeout(timer); r(text.trim()) } })
        })
        const data = JSON.parse(payload) as { pid: number; electron: null }
        expect(data.electron).toBeNull()
        grandchild = data.pid
        yield init
        yield result()
      })()
      return Object.assign(gen, { close: () => { child?.kill('SIGTERM') }, supportedModels: vi.fn().mockResolvedValue([]) })
    })
    try {
      await h.provider.send(request)
      await vi.waitFor(() => expect(h.events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'completed' }), { timeout: 6000 })
      await h.provider.shutdown()
      expect(grandchild).toBeGreaterThan(0)
      expect(child?.exitCode !== null || child?.signalCode !== null).toBe(true)
      await vi.waitFor(() => expect(() => process.kill(grandchild, 0)).toThrow(), { timeout: 3000 })
    } finally {
      clearTimeout(timer)
      await h.provider.shutdown()
      if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
  }, 15000)
})

describe('restore points and the file check after commands', () => {
  it('saves a restore point before the turn works on the project, and says when that fails without stopping it', async () => {
    const order: string[] = []
    const events: AgentEvent[] = []
    const create = vi.fn(async () => { order.push('checkpoint'); return 'cp-1' })
    const provider = new ClaudeProvider({ emit: (e) => events.push(e), invokeEngine: vi.fn() as unknown as EngineInvoker, getProjectDir: () => cwd, checkpoints: { create } })
    setQuery()
    const impl = mock.query.getMockImplementation()!
    mock.query.mockImplementation((args) => { order.push('query'); return impl(args) })
    await provider.send(request)
    await tick()
    expect(create).toHaveBeenCalledWith(cwd)
    expect(order).toEqual(['checkpoint', 'query'])
    expect(events.map((e) => e.type)).toEqual(['turn-started', 'checkpoint', 'session', 'turn-finished'])
    expect(events[1]).toMatchObject({ type: 'checkpoint', checkpointId: 'cp-1', error: null })

    create.mockRejectedValueOnce(new Error('The disk is full.'))
    events.length = 0
    await provider.send(request)
    await tick()
    expect(events[1]).toMatchObject({ type: 'checkpoint', checkpointId: null, error: 'The disk is full.' })
    expect(events.at(-1)).toMatchObject({ type: 'turn-finished', outcome: 'completed' })
    await provider.shutdown()
  })

  it('lets one conversation change a project at a time, until the reply after it is saved', async () => {
    const events: AgentEvent[] = []
    const h = { events, provider: new ClaudeProvider({ emit: (e) => events.push(e), invokeEngine: vi.fn() as unknown as EngineInvoker, getProjectDir: () => cwd, checkpoints: { create: async () => 'cp' } }) }
    // A turn that stays open until released.
    let release!: () => void
    const held = new Promise<void>((r) => { release = r })
    mock.query.mockImplementation((args: { prompt: AsyncIterable<SDKUserMessage> }) => Object.assign((async function* () {
      await args.prompt[Symbol.asyncIterator]().next()
      yield init
      await held
      yield result()
    })(), { close: vi.fn(), supportedModels: vi.fn().mockResolvedValue([]) }))
    expect(await h.provider.send({ ...request, threadId: 'a' })).toEqual({ ok: true, value: null })
    await tick()
    const busy = await h.provider.send({ ...request, threadId: 'b' })
    expect(busy).toMatchObject({ ok: false, error: expect.stringContaining('another conversation') })
    release()
    await tick()
    await tick()
    // Finished, but the editor has not saved the restore point after it yet: still held.
    const turnId = (h.events.find((e) => e.type === 'turn-finished') as { turnId: string }).turnId
    expect(await h.provider.send({ ...request, threadId: 'b' })).toMatchObject({ ok: false, error: expect.stringContaining('finishing a reply') })
    expect(h.provider.busy()).toBe(true)
    h.provider.replyFinished(turnId)
    setQuery()
    expect(await h.provider.send({ ...request, threadId: 'b' })).toEqual({ ok: true, value: null })
    await tick()
    await h.provider.shutdown()
  })

  it('tells Claude which of its replies the user undid, and which files are back', async () => {
    const h = harness()
    const q = setQuery()
    const undone = [{ reply: 2, action: 'undone' as const, files: ['scenes/main.scene.json', 'scripts/bat.ts'] }]
    expect(await h.provider.send({ ...request, context: { scenePath: null, selection: [], undone, recent: ['Move'] } })).toEqual({ ok: true, value: null })
    await tick()
    const text = JSON.stringify(q.prompts[0]?.message.content)
    expect(text).toContain('The user undid your reply 2; these files are back as they were before it: scenes/main.scene.json, scripts/bat.ts.')
    // The editor's other context reaches Claude too (it used to be dropped).
    expect(text).toContain('Move')
    await h.provider.shutdown()
  })

  it('tells Claude what the user changed by hand since its last reply (not dropped by the request check)', async () => {
    const h = harness()
    const q = setQuery()
    const handEdits = ['Enemy (e1): moved to [3, 0, -2.5]; Enemy.speed 3 → 5', 'sliders.json: Jump height 4 → 6']
    expect(await h.provider.send({ ...request, context: { scenePath: null, selection: [], handEdits } })).toEqual({ ok: true, value: null })
    await tick()
    const text = JSON.stringify(q.prompts[0]?.message.content)
    expect(text).toContain('changedByUserSinceYourLastReply')
    expect(text).toContain('Enemy.speed 3 → 5')
    expect(text).toContain('Jump height 4 → 6')
    // Too many lines is a malformed request, not a silently shortened one.
    expect((await h.provider.send({ ...request, threadId: 't2', context: { scenePath: null, selection: [], handEdits: Array(26).fill('x') } })).ok).toBe(false)
    await h.provider.shutdown()
  })

  it('tells Claude what the user picked in the paused game (not dropped by the request check), bounded', async () => {
    const h = harness()
    const q = setQuery()
    const pausedGame = { scene: 'scenes/main.scene.json', ui: { label: '“Start” button on the title screen', param: 'startText' } }
    expect(await h.provider.send({ ...request, context: { scenePath: null, selection: [], play: 'paused', pausedGame } })).toEqual({ ok: true, value: null })
    await tick()
    const text = JSON.stringify(q.prompts[0]?.message.content)
    expect(text).toContain('pausedGame')
    expect(text).toContain('startText')
    const many = { scene: 's', selected: Array.from({ length: 21 }, (_, i) => ({ id: `e${i}`, name: 'E' })) }
    expect((await h.provider.send({ ...request, threadId: 't2', context: { scenePath: null, selection: [], pausedGame: many } })).ok).toBe(false)
    await h.provider.shutdown()
  })

  it('refuses a scene write whose locks cannot be checked, records what Claude wrote, and tells the user', async () => {
    const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { replyLedger } = await import('./reply-ledger')
    const dir = await mkdtemp(join(tmpdir(), 'foliage-claude-locks-'))
    try {
      // A folder where a scene should be: reading it fails (not "missing").
      await mkdir(join(dir, 'scenes', 'odd.scene.json'), { recursive: true })
      const events: AgentEvent[] = []
      const provider = new ClaudeProvider({ emit: (e) => events.push(e), invokeEngine: vi.fn() as unknown as EngineInvoker, getProjectDir: () => dir, checkpoints: { create: async () => 'cp' } })
      const q = setQuery()
      await provider.send(request)
      await tick()
      const hooks = q.options().hooks!
      const pre = hooks.PreToolUse?.find((m) => m.matcher === 'Write|Edit|MultiEdit')?.hooks[0]
      const post = hooks.PostToolUse?.find((m) => m.matcher === 'Write|Edit|MultiEdit')?.hooks[0]
      const opts = { signal: new AbortController().signal }
      const write = { tool_use_id: 'w1', session_id: 's', transcript_path: '', cwd: dir, tool_name: 'Write', tool_input: { file_path: join(dir, 'scenes', 'odd.scene.json'), content: '{}' } } as const
      expect(await pre!({ ...write, hook_event_name: 'PreToolUse' }, 'w1', opts)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('could not be checked') } })
      expect(events.some((e) => e.type === 'notice' && /couldn't be checked/.test(e.text))).toBe(true)
      // A write that went through is Claude's (for "Undo Claude's changes").
      await writeFile(join(dir, 'notes.md'), 'by Claude')
      const note = { ...write, tool_use_id: 'w2', tool_input: { file_path: join(dir, 'notes.md'), content: 'by Claude' } }
      await post!({ ...note, hook_event_name: 'PostToolUse', tool_response: '' }, 'w2', opts)
      const turnId = (events.find((e) => e.type === 'turn-started') as { turnId: string }).turnId
      replyLedger.finish(turnId, 0, { ai: [], user: [] })
      expect(replyLedger.scope(turnId, ['notes.md', 'other.md'], () => true)).toEqual({ claude: ['notes.md'], conflicts: [{ path: 'other.md', reason: 'unknown' }], kept: [] })
      expect(replyLedger.actions(turnId).map((a) => [a.id, a.kind, a.tool, a.files])).toEqual([['w2', 'file', 'Write', ['notes.md']]])
      await provider.shutdown()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('checks the project files a shell command changed, like a file Claude writes', async () => {
    const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { SHELL_START_TOOLS, SHELL_TOOLS } = await import('./shell-file-check')
    const dir = await mkdtemp(join(tmpdir(), 'foliage-claude-shell-'))
    try {
      await mkdir(join(dir, 'scenes'))
      const provider = new ClaudeProvider({ emit: () => undefined, invokeEngine: vi.fn() as unknown as EngineInvoker, getProjectDir: () => dir })
      const q = setQuery()
      await provider.send(request)
      await tick()
      const hooks = q.options().hooks!
      const pre = hooks.PreToolUse?.find((m) => m.matcher === SHELL_START_TOOLS.source)?.hooks[0]
      const post = hooks.PostToolUse?.find((m) => m.matcher === SHELL_TOOLS.source)?.hooks[0]
      expect(pre && post).toBeTruthy()
      const opts = { signal: new AbortController().signal }
      const base = { tool_use_id: 'b1', session_id: 's', transcript_path: '', cwd: dir, tool_name: 'Bash', tool_input: { command: 'node rewrite.js' } } as const
      await pre!({ ...base, hook_event_name: 'PreToolUse' }, 'b1', opts)
      await writeFile(join(dir, 'scenes', 'level.scene.json'), '{ "entities": [ }')
      const answer = await post!({ ...base, hook_event_name: 'PostToolUse', tool_response: '' }, 'b1', opts)
      expect(answer).toMatchObject({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: expect.stringContaining('scenes/level.scene.json') } })
      await provider.shutdown()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
