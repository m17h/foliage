import { randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, AgentPermissionResponse, AgentSendRequest, AgentUsage } from '../../shared/agent'
import type { Result } from '../../shared/project'
import { buildAgentSystemGuide } from '../../shared/agent-guide'
import { z } from 'zod'
import { ClaudeDiscovery, childEnvironment, findNode } from './discovery'
import { createEngineServer } from './engine-tools'
import { createMappingState, friendlyError, mapMessage, object, resultTotals, turnUsage, userPrompt } from './mapping'
import type { UsageTotals } from './mapping'
import { ThreadPermissions } from './permissions'
import { checkWrittenFile } from './file-check-hook'
import { SHELL_START_TOOLS, SHELL_TOOLS, ShellFileCheck } from './shell-file-check'
import { SceneWriteGuard } from './scene-lock-guard'
import { isolationOptions } from './session-options'
import type { AgentHostDependencies, AgentProvider } from './types'

const requestSchema = z.object({
  threadId: z.string().min(1).max(200),
  provider: z.literal('claude'),
  text: z.string().min(1),
  permissionMode: z.enum(['ask', 'accept-edits', 'auto']),
  model: z.string().min(1).nullable(),
  context: z.object({
    scenePath: z.string().nullable(),
    selection: z.array(z.object({ id: z.string(), name: z.string() })),
    board: z.object({
      path: z.string().max(500),
      title: z.string().max(200),
      open: z.boolean(),
      cards: z.array(z.object({ id: z.string().max(300), title: z.string().max(300), status: z.string().max(20) })).max(50),
    }).nullable().optional(),
    pixel: z.object({
      path: z.string().max(500),
      size: z.tuple([z.number().int(), z.number().int()]),
      frame: z.number().int().min(0),
      frames: z.number().int().min(1),
      layer: z.object({ id: z.string().max(40), name: z.string().max(80) }).nullable(),
      selectedFrames: z.array(z.number().int().min(0)).max(256).optional(),
      selection: z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int() }).optional(),
      animation: z.string().max(60).optional(),
    }).nullable().optional(),
    character: z.object({
      path: z.string().max(500),
      mode: z.enum(['rest', 'animate']),
      animation: z.string().max(100).optional(),
      frame: z.number().int().min(0).optional(),
      frames: z.number().int().min(0).optional(),
      facing: z.string().max(40).optional(),
      parts: z.array(z.string().max(80)).max(30).optional(),
      frameRange: z.tuple([z.number().int(), z.number().int()]).optional(),
    }).nullable().optional(),
  }).nullable(),
})
const SYSTEM_GUIDE = buildAgentSystemGuide()

interface Turn {
  id: string
  abort: AbortController
  query?: Query
  child?: ChildProcess
  exited?: Promise<void>
  treeKill?: Promise<void>
  done?: Promise<void>
  interrupted: boolean
  finished: boolean
}
interface Thread {
  cwd: string
  session?: string
  totals: UsageTotals
  permissions: ThreadPermissions
  turn?: Turn
  disposed: boolean
}
async function exitedWithin(exited: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([exited.then(() => true), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), ms) })])
  } finally { clearTimeout(timer) }
}

export class ClaudeProvider implements AgentProvider {
  private readonly threads = new Map<string, Thread>()
  private readonly discovery = new ClaudeDiscovery()
  private closing = false
  constructor(private readonly host: AgentHostDependencies) {}
  status() { return this.discovery.status() }
  private emit(event: AgentEvent): void {
    // Renderer teardown must never break the SDK or leave a permission parked.
    // Connection tokens never leave the main process, even if a tool echoed one.
    try { this.host.emit(this.host.connections ? this.host.connections.redact(event) : event) } catch { /* window is closing */ }
  }
  async send(request: AgentSendRequest): Promise<Result<null>> {
    try {
      const parsed = requestSchema.safeParse(request)
      if (!parsed.success) return { ok: false, error: 'Invalid Claude Code message request.' }
      request = parsed.data
      if (this.closing) return { ok: false, error: 'The agent host is stopping. Try again shortly.' }
      const cwd = this.host.getProjectDir()
      if (!cwd) return { ok: false, error: 'Open a project before sending a message.' }
      let thread = this.threads.get(request.threadId)
      if (thread && thread.cwd !== cwd) return { ok: false, error: 'This thread belongs to another project. Start a new thread.' }
      if (thread?.turn || thread?.disposed) return { ok: false, error: 'This thread is still running or stopping. Interrupt it or wait for it to finish.' }
      if (!thread) {
        thread = { cwd, totals: { input: 0, output: 0, cost: 0 }, disposed: false,
          permissions: new ThreadPermissions(request.threadId, cwd, (e) => this.emit(e)) }
        this.threads.set(request.threadId, thread)
      }
      const turn: Turn = { id: randomUUID(), abort: new AbortController(), interrupted: false, finished: false }
      thread.turn = turn
      this.emit({ threadId: request.threadId, type: 'turn-started', turnId: turn.id })
      turn.done = this.run(thread, turn, request)
      return { ok: true, value: null }
    } catch (error) { return { ok: false, error: friendlyError(error) } }
  }

  private finish(threadId: string, turn: Turn, outcome: 'completed' | 'interrupted' | 'error', error: string | null = null, usage: AgentUsage | null = null): void {
    if (turn.finished) return
    turn.finished = true
    this.emit({ threadId, type: 'turn-finished', turnId: turn.id, outcome, error, usage })
  }
  private async run(thread: Thread, turn: Turn, request: AgentSendRequest): Promise<void> {
    let state = createMappingState(request.threadId, turn.id, thread.cwd)
    // Project file checks after writes and commands; scenes the user locked things in are guarded (scene-lock-guard.ts).
    const shellCheck = new ShellFileCheck(thread.cwd)
    const sceneWrites = new SceneWriteGuard(thread.cwd)
    let releaseInput!: () => void
    const inputDone = new Promise<void>((r) => { releaseInput = r })
    try {
      // A restore point of the project before Claude works on it ("Undo Claude's changes").
      // The renderer wrote its unsaved edits before sending. A failure is said, never blocks the turn.
      if (this.host.checkpoints) {
        let checkpointId: string | null = null
        let checkpointError: string | null = null
        try { checkpointId = await this.host.checkpoints.create(thread.cwd) } catch (error) { checkpointError = error instanceof Error ? error.message : String(error) }
        this.emit({ threadId: request.threadId, type: 'checkpoint', turnId: turn.id, checkpointId, error: checkpointError })
      }
      if (turn.abort.signal.aborted) return
      const status = await this.discovery.status()
      if (turn.abort.signal.aborted) return
      if (!status.installed || !status.executablePath || status.authenticated === false) throw new Error(status.problem ?? 'Claude Code is not installed.')
      const executable = /\.[cm]?js$/i.test(status.executablePath) ? await findNode() : undefined
      // Connected outside services (PixelLab, ...) and programs on this computer (Blender).
      const connections = await this.host.connections?.forTurn(request.permissionMode, turn.abort.signal).catch(() => null) ?? null
      if (turn.abort.signal.aborted) return
      const canUseTool = thread.permissions.callback(request.permissionMode, turn.abort.signal, connections?.verdict)
      const engine = createEngineServer((method, params) => {
        if (turn.abort.signal.aborted || this.host.getProjectDir() !== thread.cwd) return Promise.reject(new Error('The project or turn is no longer active.'))
        return this.host.invokeEngine(method, params)
      }, connections?.tools)
      const options: Options = {
        cwd: thread.cwd, pathToClaudeCodeExecutable: status.executablePath,
        ...(thread.session ? { resume: thread.session } : {}),
        ...(request.model ? { model: request.model } : {}),
        abortController: turn.abort, includePartialMessages: true,
        // The user's login, provider and model settings and the project's CLAUDE.md; not their
        // connectors, MCP servers, plugins or skills (session-options.ts).
        ...isolationOptions(childEnvironment()),
        // The core only: the rest of the engine reference is read on demand from .foliage/ENGINE_GUIDE.md.
        systemPrompt: { type: 'preset', preset: 'claude_code', append: [SYSTEM_GUIDE, ...(connections?.guide ? [connections.guide] : [])].join('\n\n') },
        permissionMode: request.permissionMode === 'auto' ? 'bypassPermissions' : 'default',
        allowDangerouslySkipPermissions: request.permissionMode === 'auto',
        // Full access still routes connection calls that need consent (spending credits) to the user.
        ...(request.permissionMode === 'auto' && !connections ? {} : { canUseTool }),
        // Remote connection servers are added after start (setMcpServers below), over the
        // control channel: their auth header never appears on the CLI's command line.
        mcpServers: { engine },
        // Default mode alone auto-allows safe commands and settings allow-rules.
        // Force an ask via the SDK callback for EVERY non-read action our mode
        // requires, even if a user/project permission rule otherwise allows it.
        hooks: { PreToolUse: [{ onFailure: 'block', hooks: [async (input) => {
          if (input.hook_event_name !== 'PreToolUse') return {}
          const connection = connections?.verdict(input.tool_name, input.tool_input) ?? null
          if (connection) {
            return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: connection.action === 'deny' ? 'deny'
              : connection.action === 'allow' || thread.permissions.granted(connection.grantKey) ? 'allow' : 'ask',
            ...(connection.action === 'deny' ? { permissionDecisionReason: connection.reason } : {}) } }
          }
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision:
            await thread.permissions.shouldAsk(input.tool_name, input.tool_input, request.permissionMode) ? 'ask' : 'allow' } }
        }] },
        // Lists the project files the editor reads before a command, to check the ones it changes (shell-file-check.ts).
        { matcher: SHELL_START_TOOLS.source, hooks: [async (input) => {
          if (input.hook_event_name === 'PreToolUse') await shellCheck.start(input.tool_use_id)
          return {}
        }] },
        // A write to a scene that would change what the user locked is refused before it touches the disk.
        { matcher: 'Write|Edit|MultiEdit', hooks: [async (input) => {
          if (input.hook_event_name !== 'PreToolUse') return {}
          const refusal = await sceneWrites.before(input.tool_use_id, input.tool_name, input.tool_input).catch(() => null)
          return refusal ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refusal } } : {}
        }] }],
        // A project file the agent just wrote that the editor cannot read (or reads with changes) is said right there.
        PostToolUse: [{ matcher: 'Write|Edit|MultiEdit', hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUse') return {}
          // One that got through anyway (its result could not be worked out beforehand) is put back.
          const refused = await sceneWrites.after(input.tool_use_id).catch(() => null)
          const problem = refused ?? await checkWrittenFile(input.tool_name, input.tool_input, thread.cwd).catch(() => null)
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: problem } } : {}
        }] },
        // The same check for project files a command changed (a script rewriting a scene, ...).
        { matcher: SHELL_TOOLS.source, hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUse') return {}
          const problem = await shellCheck.finish(input.tool_use_id).catch(() => null)
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: problem } } : {}
        }] }],
        // A command that failed may still have changed files.
        PostToolUseFailure: [{ matcher: SHELL_TOOLS.source, hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUseFailure') return {}
          const problem = await shellCheck.finish(input.tool_use_id).catch(() => null)
          return problem ? { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: problem } } : {}
        }] },
        { matcher: 'Write|Edit|MultiEdit', hooks: [async (input) => {
          if (input.hook_event_name !== 'PostToolUseFailure') return {}
          const refused = await sceneWrites.after(input.tool_use_id).catch(() => null)
          return refused ? { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: refused } } : {}
        }] }] },
        spawnClaudeCodeProcess: (opts) => {
          // SDK launches native paths directly and JS via its runtime (normally
          // process.execPath, which is Electron in production). Substitute real
          // Node only for npm JS installations. No shell / cmd.exe wrappers.
          const child = spawn(executable ?? opts.command, opts.args, { cwd: opts.cwd,
            env: { ...opts.env, ELECTRON_RUN_AS_NODE: undefined, ELECTRON_NO_ASAR: undefined },
            stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32', signal: opts.signal })
          turn.child = child
          turn.exited = new Promise<void>((r) => { child.once('close', () => r()) })
          const originalKill = child.kill.bind(child)
          // SDK's grace-window fallback calls .kill(). Make that operation a
          // tree/group kill too; otherwise a hung Bash/sub-agent can survive the
          // SDK killing only its immediate parent, especially on Windows.
          child.kill = (signal = 'SIGTERM') => {
            if (!child.pid || child.exitCode !== null || child.signalCode !== null) return false
            const pid = child.pid
            if (process.platform === 'win32') {
              turn.treeKill ??= new Promise<void>((r) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, (error) => {
                if (error) originalKill(signal)
                r()
              }))
              return true
            }
            try { process.kill(-pid, signal); return true } catch { return originalKill(signal) }
          }
          // Drain without logging: stderr may contain private account context.
          child.stderr.on('data', () => undefined)
          return child
        },
      }
      // One query per turn + explicit resume preserves the on-disk conversation
      // without keeping idle subprocesses alive. Streaming input stays open until
      // result so MCP and permission control requests retain their transport.
      const prompt = userPrompt(request)
      let releasePrompt!: () => void
      const promptReady = new Promise<void>((r) => { releasePrompt = r })
      async function* input(): AsyncGenerator<SDKUserMessage> {
        // Connection servers are in place before the model sees the message.
        await promptReady
        yield { type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null, session_id: thread.session ?? '' }
        await inputDone
      }
      turn.query = query({ prompt: input(), options })
      if (connections && Object.keys(connections.servers).length) {
        // A connection that fails to start never blocks the turn: the agent just lacks its tools.
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([turn.query.setMcpServers({ engine, ...connections.servers }), new Promise((r) => { timer = setTimeout(r, 20_000) })])
        } catch { /* the guide tells the agent what to say */ } finally { clearTimeout(timer) }
      }
      releasePrompt()
      let assistantError: string | undefined
      for await (const message of turn.query) {
        if (turn.finished || turn.abort.signal.aborted) break
        if (message.type === 'system' && message.subtype === 'init') {
          thread.session = message.session_id
          // Model listing requires an initialized CLI, so status starts with
          // aliases and upgrades cheaply here (no extra process/model request).
          void turn.query.supportedModels().then((models) => this.discovery.rememberModels(models)).catch(() => undefined)
        }
        if (message.type === 'assistant' && !message.parent_tool_use_id && message.error) {
          assistantError = `${message.error}: ${message.message.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ')}`
        }
        const mapped = mapMessage(state, message)
        state = mapped.state
        for (const event of mapped.events) this.emit(event)
        if (message.type === 'result') {
          thread.session = message.session_id
          const usage = turnUsage(message, thread.totals)
          const total = resultTotals(message)
          // A zeroed startup/crash result does not erase the known transcript
          // baseline; doing so would bill the old turns again on the next resume.
          if (!message.is_error || total.input || total.output || total.cost) thread.totals = total
          const error = message.is_error ? ('errors' in message ? message.errors.join('\n') : message.result) : assistantError
          if (error || message.is_error) this.discovery.invalidate()
          this.finish(request.threadId, turn, turn.interrupted ? 'interrupted' : error || message.is_error ? 'error' : 'completed', error ? friendlyError(error) : message.is_error ? friendlyError(message.subtype) : null, usage)
          break
        }
      }
      if (!turn.finished && !turn.interrupted) throw new Error('The Claude Code process ended before reporting a result.')
    } catch (error) {
      this.discovery.invalidate()
      this.finish(request.threadId, turn, turn.interrupted ? 'interrupted' : 'error', turn.interrupted ? null : friendlyError(error))
    } finally {
      releaseInput()
      thread.permissions.denyPending()
      shellCheck.dispose()
      sceneWrites.dispose()
      try { turn.query?.close() } catch { /* still reap our child */ }
      await this.reap(turn)
      if (thread.turn === turn) thread.turn = undefined
    }
  }
  private async reap(turn: Turn): Promise<void> {
    if (!turn.child || !turn.exited) return
    // close() sends stdin EOF first, giving the CLI time to clean its own tools.
    // Fallback kills the full tree/group, not just the host process.
    const exited = await exitedWithin(turn.exited, 2500)
    if (!exited && turn.child.pid) {
      const pid = turn.child.pid
      if (process.platform === 'win32') await new Promise<void>((r) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => r()))
      else { try { process.kill(-pid, 'SIGKILL') } catch { /* already exited */ } }
      await exitedWithin(turn.exited, 1000)
    }
    await turn.treeKill
  }
  /** True while any conversation has a turn running or stopping (restoring files then is refused). */
  busy(): boolean {
    for (const thread of this.threads.values()) if (thread.turn) return true
    return false
  }
  async interrupt(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId)
    const turn = thread?.turn
    if (!turn || !thread) return
    turn.interrupted = true
    thread.permissions.denyPending()
    // Abort closes the transport/process even while startup or a permission is
    // blocked. A new turn resumes the transcript, including interrupted history.
    turn.abort.abort()
    // Let permission callbacks publish their denied resolution before the
    // terminal event. No streamed content is emitted after abort is signaled.
    await Promise.resolve()
    this.finish(threadId, turn, 'interrupted')
    await turn.done
  }
  respondPermission(response: AgentPermissionResponse): void {
    const p = object(response)
    if (typeof p.requestId !== 'string' || !['allow', 'allow-always', 'deny'].includes(String(p.decision)) || (p.message !== undefined && typeof p.message !== 'string')) return
    for (const thread of this.threads.values()) thread.permissions.respond(response)
  }
  async disposeThread(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId)
    if (!thread) return
    thread.disposed = true
    await this.interrupt(threadId)
    this.threads.delete(threadId)
  }
  async shutdown(): Promise<void> {
    this.closing = true
    try { await Promise.all([...this.threads.keys()].map((id) => this.disposeThread(id))) }
    finally { this.closing = false }
  }
}
