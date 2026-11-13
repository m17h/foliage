import { randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, AgentPermissionResponse, AgentSendRequest, AgentUsage } from '../../shared/agent'
import type { Result } from '../../shared/project'
import { BOARD_GUIDE, ENGINE_TOOLS_GUIDE, GAME_CODE_GUIDE, PROJECT_LAYOUT_GUIDE, SCENE_FORMAT_GUIDE } from '../../shared/agent-guide'
import { z } from 'zod'
import { ClaudeDiscovery, childEnvironment, findNode } from './discovery'
import { createEngineServer } from './engine-tools'
import { createMappingState, friendlyError, mapMessage, object, resultTotals, turnUsage, userPrompt } from './mapping'
import type { UsageTotals } from './mapping'
import { ThreadPermissions } from './permissions'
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
  }).nullable(),
})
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
    try { this.host.emit(event) } catch { /* window is closing */ }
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
    let releaseInput!: () => void
    const inputDone = new Promise<void>((r) => { releaseInput = r })
    try {
      const status = await this.discovery.status()
      if (turn.abort.signal.aborted) return
      if (!status.installed || !status.executablePath || status.authenticated === false) throw new Error(status.problem ?? 'Claude Code is not installed.')
      const executable = /\.[cm]?js$/i.test(status.executablePath) ? await findNode() : undefined
      const canUseTool = thread.permissions.callback(request.permissionMode, turn.abort.signal)
      const options: Options = {
        cwd: thread.cwd, pathToClaudeCodeExecutable: status.executablePath,
        ...(thread.session ? { resume: thread.session } : {}),
        ...(request.model ? { model: request.model } : {}),
        abortController: turn.abort, includePartialMessages: true,
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code', append: [ENGINE_TOOLS_GUIDE, PROJECT_LAYOUT_GUIDE, SCENE_FORMAT_GUIDE, GAME_CODE_GUIDE, BOARD_GUIDE].join('\n\n') },
        env: childEnvironment(),
        permissionMode: request.permissionMode === 'auto' ? 'bypassPermissions' : 'default',
        allowDangerouslySkipPermissions: request.permissionMode === 'auto',
        ...(request.permissionMode === 'auto' ? {} : { canUseTool }),
        mcpServers: { engine: createEngineServer((method, params) => {
          if (turn.abort.signal.aborted || this.host.getProjectDir() !== thread.cwd) return Promise.reject(new Error('The project or turn is no longer active.'))
          return this.host.invokeEngine(method, params)
        }) },
        // Default mode alone auto-allows safe commands and settings allow-rules.
        // Force an ask via the SDK callback for EVERY non-read action our mode
        // requires, even if a user/project permission rule otherwise allows it.
        hooks: { PreToolUse: [{ onFailure: 'block', hooks: [async (input) => {
          if (input.hook_event_name !== 'PreToolUse') return {}
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision:
            await thread.permissions.shouldAsk(input.tool_name, input.tool_input, request.permissionMode) ? 'ask' : 'allow' } }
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
      async function* input(): AsyncGenerator<SDKUserMessage> {
        yield { type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null, session_id: thread.session ?? '' }
        await inputDone
      }
      turn.query = query({ prompt: input(), options })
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
