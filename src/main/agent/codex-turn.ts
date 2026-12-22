import { createHash, randomUUID } from 'node:crypto'
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { AgentEvent, AgentSendRequest, AgentSubAgentState, AgentUsage } from '../../shared/agent'
import type { AgentTag } from '../../shared/agent-tags'
import { CodexAccessError, codexAccessError } from './codex-errors'
import { FILE_TOOLS, type CodexFiles } from './codex-files'
import { CodexSetupError, openCodexThread, prepareCodexSession } from './codex-session'
import type { CodexPeer, Params } from './codex-rpc'
import { codexTools, refused, type CodexProgram, type ToolAnswer } from './codex-tools'
import { codexInput, object, toolLabel } from './mapping'
import type { EngineInvoker } from './types'

interface Options {
  cwd: string
  clientCwd?: string
  request: AgentSendRequest
  prompt: string
  instructions: string
  /** For the sub-agents it starts: the same knowledge, for one part of the task (turn-guide.ts). */
  helperInstructions: string
  session?: string
  /** The tools that session was started with (`toolSet`), and what was said in it, for when they are no longer the same. */
  sessionTools?: string
  recap?: string | null
  signal: AbortSignal
  emit(event: AgentEvent): void
  invoke: EngineInvoker
  /** The same for one of its sub-agents (by id). */
  helperInvoke?(helper: string): EngineInvoker
  /** Only for the conversation's own AI. */
  extra?: Parameters<typeof codexTools>[1]
  /** The game's files; commands, programs on this computer (Blender) and connected services: for its sub-agents too. */
  files?: CodexFiles
  programs?: CodexProgram[]
  news?(tool: string): string | null
  cancelTools?(): void
  authorize?(name: string, input: Params, toolCallId: string): Promise<string | null>
}

interface Outcome {
  outcome: 'completed' | 'interrupted' | 'error'
  error: string | null
  usage: AgentUsage | null
}

const failure = (error: string): Outcome => ({ outcome: 'error', error, usage: null })
const stopped: Outcome = { outcome: 'interrupted', error: null, usage: null }
const disconnected = failure('Codex stopped before completing this reply. Check AI accounts and try again.')

type Counts = Pick<AgentUsage, 'inputTokens' | 'outputTokens'>

function counts(value: unknown): Counts | null {
  const { inputTokens, outputTokens } = object(value)
  if (typeof inputTokens !== 'number' || !Number.isSafeInteger(inputTokens) || inputTokens < 0 ||
    typeof outputTokens !== 'number' || !Number.isSafeInteger(outputTokens) || outputTokens < 0) return null
  return { inputTokens, outputTokens }
}

function turnError(turn: Params): Outcome {
  return failure(codexAccessError(turn.error)?.message ?? 'Codex could not finish this reply. Check your connection and try again.')
}

/** A step of Codex's web search, as Claude's tool for the same. */
function webStep(item: Params): { name: string; input: Params } {
  const { url, query, queries } = object(item.action)
  if (typeof url === 'string' && url) return { name: 'WebFetch', input: { url } }
  const list = Array.isArray(queries) ? queries.filter(q => typeof q === 'string') : []
  return { name: 'WebSearch', input: { query: typeof item.query === 'string' && item.query || typeof query === 'string' && query || list.join(', ') } }
}

type ToolSet = ReturnType<typeof codexTools> & { check?: (name: string, args: unknown) => Promise<string | null> }

/** Which tools a thread was started with: Codex can't be given others later. */
const toolSet = ({ definitions }: ToolSet) => createHash('sha256').update(definitions.map(t => t.name).sort().join()).digest('hex').slice(0, 16)

/** At work at the same time in one reply. Each uses the user's limit. */
export const MAX_SUB_AGENTS = 6
const MAX_REPORT = 40_000

const subAgentsInput = {
  agents: z.array(z.object({
    title: z.string().trim().min(1).max(200).describe('2-5 words the user sees, e.g. "Village houses"'),
    task: z.string().trim().min(1).max(100_000).describe('The whole task: they see nothing else of this conversation'),
  })).min(1).max(MAX_SUB_AGENTS),
}
const SUB_AGENTS_TOOL = `Start sub-agents on independent parts of a big task, all at once, and get their reports when every one is done. They know Foliage and have your tools, but see only the task you write. The user sees how many are working. When and how: "Sub-agents" in your instructions.`

/** One sub-agent: its own thread on the reply's client, with the same tools but none to start more. */
interface Helper {
  readonly tools: ToolSet
  turnId?: string
  over: boolean
  report: string
  usage: Counts
  readonly calls: Set<string>
  /** null: it finished; otherwise why not. */
  end(error: string | null): void
}

// Codex can start sub-agents by itself, but those get none of the editor tools
// (checked with 0.177.1: "unsupported call"), so its own feature stays off and
// Foliage runs them: one `run_sub_agents` call starts them together and returns
// their reports. codex-local.test.ts checks this against the installed client.
//
// An app-server session belongs to one local turn. Its opaque thread and turn
// IDs never identify editor operations, approvals or undo checkpoints.
export class CodexTurn {
  private threadId?: string
  private turnId?: string
  private ended = false
  private readonly calls = new Set<string>()
  private readonly streamed = new Set<string>()
  private readonly active = new Set<Promise<ToolAnswer>>()
  private readonly tools: ToolSet
  private session?: string
  /** By their Codex thread. */
  private readonly helpers = new Map<string, Helper>()
  private working = 0
  private servers: string[] = []
  private readonly started = Date.now()
  private baseline?: Counts
  private usage: AgentUsage | null = null
  private resolve!: (result: Outcome) => void
  private readonly done = new Promise<Outcome>(resolve => { this.resolve = resolve })

  constructor(private readonly peer: CodexPeer, private readonly options: Options) {
    const subAgents = tool('run_sub_agents', SUB_AGENTS_TOOL, subAgentsInput, ({ agents }) => this.runHelpers(agents))
    this.tools = this.toolsFor([...options.extra ?? [], subAgents])
    this.session = options.session
  }

  /** Each AI gets its own file tools: what one has read, another has not. */
  private toolsFor(extra: Parameters<typeof codexTools>[1] = [], helper?: string): ToolSet {
    const { invoke, helperInvoke, files, programs = [] } = this.options
    const reader = files?.reader(helper)
    return { ...codexTools(helper && helperInvoke ? helperInvoke(helper) : invoke, [...reader?.tools ?? [], ...programs.map(p => p.tool), ...extra]), check: reader?.check }
  }

  private finish(result: Outcome) {
    if (this.ended) return
    this.ended = true
    this.resolve(result)
  }

  async run(): Promise<Outcome> {
    const { peer, options: { signal } } = this
    const cancel = () => {
      if (this.threadId && this.turnId && !this.ended) {
        void peer.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }).catch(() => undefined)
      }
      this.finish(stopped)
      peer.close()
    }
    const timer = setTimeout(() => {
      this.finish(failure('Codex took too long to start. Check AI accounts and try again.'))
      peer.close(true)
    }, 30_000)
    signal.addEventListener('abort', cancel, { once: true })
    void peer.closed.then(() => this.finish(disconnected))
    peer.onEvent = (method, params) => this.event(method, params)
    peer.onRequest = async (method, params) => {
      // No native command, file access, extra permission or credential requests.
      if (method !== 'item/tool/call') throw Error('Unsupported request')
      const call = this.tool(params)
      this.active.add(call)
      try { return await call } finally { this.active.delete(call) }
    }
    try {
      if (signal.aborted) cancel()
      else void this.start().catch(error => {
        this.finish(error instanceof CodexSetupError || error instanceof CodexAccessError ? failure(error.message) : disconnected)
      }).finally(() => clearTimeout(timer))
      const result = await this.done
      if (this.active.size) {
        this.options.cancelTools?.()
        await Promise.allSettled(this.active)
        if (result.outcome === 'completed') return disconnected
      }
      return result
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      peer.close()
      await peer.closed
    }
  }

  private async start() {
    const { peer, options: { request, cwd, sessionTools, recap, instructions, emit } } = this
    const tools = toolSet(this.tools)
    let { prompt } = this.options
    // Started with other tools (an older Foliage, or 3D tools since added): a fresh thread, told what was said.
    const restarted = !!this.session && sessionTools !== tools
    if (restarted) {
      this.session = undefined
      if (recap) prompt = `${recap}\n\n${prompt}`
    }
    const { session } = this
    const { id, model, servers } = await prepareCodexSession(peer, {
      cwd: this.options.clientCwd ?? cwd, model: request.model, session, instructions, definitions: this.tools.definitions,
    })
    if (this.ended) return
    this.servers = servers
    this.threadId = id
    const opened = () => emit({ threadId: request.threadId, type: 'session', sessionId: id, model, tools })
    if (!restarted) opened()
    if (this.ended) return
    const started = await peer.request('turn/start', {
      threadId: id, environments: [], input: codexInput(prompt, request.tags), ...(request.effort ? { effort: request.effort } : {}),
    })
    const turnId = object(started.turn).id
    if (typeof turnId !== 'string' || !turnId || (this.turnId && this.turnId !== turnId)) return this.finish(disconnected)
    this.turnId = turnId
    // Only now does the fresh thread know what was said. Until then the old one is kept, to be recapped again.
    if (restarted) opened()
  }

  async steer(text: string, tags?: readonly AgentTag[]): Promise<boolean> {
    if (this.ended || !this.threadId || !this.turnId) return false
    try {
      const result = await this.peer.request('turn/steer', {
        threadId: this.threadId, expectedTurnId: this.turnId, input: codexInput(text, tags),
      })
      return result.turnId === this.turnId && !this.ended
    } catch { return false }
  }

  private async runHelpers(agents: { title: string; task: string }[]) {
    if (this.working + agents.length > MAX_SUB_AGENTS) {
      return { isError: true, content: [{ type: 'text' as const, text: `Not started: at most ${MAX_SUB_AGENTS} sub-agents work at once, and ${this.working} are working.` }] }
    }
    this.working += agents.length
    const results = await Promise.all(agents.map(agent => this.runHelper(agent).finally(() => { this.working-- })))
    const text = results.map((r, i) => `## ${agents[i]!.title}: ${r.error === null ? 'done' : 'not finished'}\n${[r.error, r.report].filter(Boolean).join('\n') || 'No report.'}`).join('\n\n')
    return { isError: results.every(r => r.error !== null), content: [{ type: 'text' as const, text }] }
  }

  private async runHelper({ title, task }: { title: string; task: string }): Promise<{ error: string | null; report: string }> {
    const { peer, options: { request, cwd, clientCwd, helperInstructions, emit } } = this
    const id = randomUUID()
    const say = (state: AgentSubAgentState) => emit({ threadId: request.threadId, type: 'sub-agent', id, title, state })
    let end!: Helper['end']
    const over = new Promise<string | null>(resolve => { end = resolve })
    const tools = this.toolsFor([], id)
    const helper: Helper = { tools, over: false, report: '', usage: { inputTokens: 0, outputTokens: 0 }, calls: new Set(), end }
    say('working')
    let error: string | null
    try {
      const opened = await openCodexThread(peer, {
        cwd: clientCwd ?? cwd, model: request.model, instructions: helperInstructions,
        definitions: tools.definitions, ephemeral: true,
      }, this.servers)
      // Only the settings check may go on with instructions from elsewhere.
      if (opened.inheritedInstructions) throw new CodexSetupError('Codex loaded additional instructions.')
      if (this.ended) return { error: 'Stopped.', report: '' }
      this.helpers.set(opened.id, helper)
      const started = await peer.request('turn/start', {
        threadId: opened.id, environments: [], input: codexInput(task), ...(request.effort ? { effort: request.effort } : {}),
      })
      const turnId = object(started.turn).id
      if (typeof turnId !== 'string' || !turnId || (helper.turnId && helper.turnId !== turnId)) throw Error('Unexpected turn')
      helper.turnId = turnId
      // The reply ending (stopped, disconnected) ends its sub-agents with it.
      error = await Promise.race([over, this.done.then(() => 'Stopped.')])
    } catch (failure) {
      error = failure instanceof CodexSetupError || failure instanceof CodexAccessError ? failure.message : 'It could not start or lost its connection.'
    }
    helper.over = true
    if (!this.ended) say(error === null ? 'done' : 'failed')
    return { error, report: helper.report.length > MAX_REPORT ? helper.report.slice(0, MAX_REPORT) + '…' : helper.report }
  }

  private helperEvent(helper: Helper, method: string, p: Params) {
    if (helper.over) return
    const turn = object(p.turn)
    if (method === 'turn/started' && !helper.turnId && typeof turn.id === 'string') helper.turnId = turn.id
    if (!helper.turnId) return
    if (method === 'turn/completed' && turn.id === helper.turnId) {
      helper.over = true
      helper.end(turn.status === 'completed' ? null : turn.status === 'interrupted' ? 'Stopped.' : turnError(turn).error)
      return
    }
    if (p.turnId !== helper.turnId) return
    if (method === 'item/completed') {
      const item = object(p.item)
      // Its last message is its report; the ones before say what it is doing.
      if (item.type === 'agentMessage' && typeof item.text === 'string' && item.text.trim()) helper.report = item.text.trim()
    }
    if (method === 'thread/tokenUsage/updated') {
      // A fresh thread: its total is this task's.
      const total = counts(object(p.tokenUsage).total)
      if (total && total.inputTokens >= helper.usage.inputTokens && total.outputTokens >= helper.usage.outputTokens) helper.usage = total
    }
  }

  /** The reply's usage with its sub-agents', as Claude Code reports it. */
  private total(): AgentUsage | null {
    if (!this.usage) return null
    const total = { ...this.usage }
    for (const { usage } of this.helpers.values()) {
      total.inputTokens += usage.inputTokens
      total.outputTokens += usage.outputTokens
    }
    return total
  }

  private event(method: string, p: Params) {
    if (this.ended || !this.threadId) return
    const helper = typeof p.threadId === 'string' ? this.helpers.get(p.threadId) : undefined
    if (helper) return this.helperEvent(helper, method, p)
    if (p.threadId !== this.threadId) return
    const { emit, request: { threadId } } = this.options
    const turn = object(p.turn)
    if (method === 'turn/started' && !this.turnId && typeof turn.id === 'string') this.turnId = turn.id
    if (!this.turnId) return
    if (method === 'turn/completed' && turn.id === this.turnId) {
      if (turn.status === 'interrupted') this.finish(stopped)
      else if (turn.status === 'completed') this.finish({ outcome: 'completed', error: null, usage: this.total() })
      else this.finish(turnError(turn))
      return
    }
    if (p.turnId !== this.turnId) return
    if (method === 'item/agentMessage/delta' && typeof p.itemId === 'string' && typeof p.delta === 'string' && p.delta) {
      this.streamed.add(p.itemId)
      emit({ threadId, type: 'text-delta', blockId: p.itemId, text: p.delta })
    }
    if (method === 'item/completed') {
      const item = object(p.item)
      if (item.type === 'webSearch') {
        // OpenAI ran it. What it looked for is only complete at the end.
        const shown = webStep(item)
        const toolCallId = randomUUID()
        emit({ threadId, type: 'tool-started', toolCallId, name: shown.name, ...toolLabel(shown.name, shown.input, this.options.cwd), input: shown.input })
        emit({ threadId, type: 'tool-finished', toolCallId, ok: true, output: '' })
      }
      if (item.type === 'agentMessage' && typeof item.id === 'string' && typeof item.text === 'string' && !this.streamed.has(item.id)) {
        this.streamed.add(item.id)
        emit({ threadId, type: 'text-delta', blockId: item.id, text: item.text })
      }
    }
    if (method === 'thread/tokenUsage/updated') {
      // Totals span the thread. The first update of a resumed turn includes
      // earlier replies, while "last" only covers the latest model request.
      const usage = object(p.tokenUsage)
      const total = counts(usage.total)
      if (!total) return
      if (!this.baseline) {
        const first = this.session ? counts(usage.last) : total
        if (!first || first.inputTokens > total.inputTokens || first.outputTokens > total.outputTokens) return
        this.baseline = {
          inputTokens: total.inputTokens - first.inputTokens,
          outputTokens: total.outputTokens - first.outputTokens,
        }
      }
      const inputTokens = total.inputTokens - this.baseline.inputTokens
      const outputTokens = total.outputTokens - this.baseline.outputTokens
      if (this.usage && (inputTokens < this.usage.inputTokens || outputTokens < this.usage.outputTokens)) return
      this.usage = { inputTokens, outputTokens, costUsd: null, durationMs: Date.now() - this.started }
    }
  }

  private async tool(p: Params): Promise<ToolAnswer> {
    const { emit, request: { threadId }, cwd, signal } = this.options
    const helper = typeof p.threadId === 'string' ? this.helpers.get(p.threadId) : undefined
    const turnId = helper ? helper.turnId : this.turnId
    const calls = helper ? helper.calls : this.calls
    const tools = helper?.tools ?? this.tools
    if (this.ended || signal.aborted || !turnId || (helper ? helper.over : p.threadId !== this.threadId) || p.turnId !== turnId ||
      p.namespace != null || typeof p.callId !== 'string' || !p.callId || calls.has(p.callId) ||
      typeof p.tool !== 'string' || !tools.definitions.some(t => t.name === p.tool)) {
      return refused('Invalid, duplicate or inactive editor call.')
    }
    calls.add(p.callId)
    const toolCallId = randomUUID()
    // Files and sub-agents are asked about and shown as Claude's own tools for them are (permissions.ts).
    const tool = p.tool
    const program = this.options.programs?.find(p => p.tool.name === tool)
    const show = (args: unknown) => program?.shown?.(object(args)) ?? { name: tool === 'run_sub_agents' ? 'Agent' : FILE_TOOLS[tool] ?? 'mcp__engine__' + tool, input: args }
    const { name, input } = show(p.arguments)
    // A sub-agent's steps are not listed; one that needs the user's OK shows as its own card.
    if (!helper) emit({ threadId, type: 'tool-started', toolCallId, name, ...toolLabel(name, input, cwd), input })
    const authorize = this.options.authorize
    const answer = await tools.call(tool, p.arguments, signal,
      async args => await tools.check?.(tool, args) ?? await authorize?.(show(args).name, object(show(args).input), toolCallId) ?? null, toolCallId,
    ).catch(() => refused('The editor could not complete this operation.'))
    if (!signal.aborted && !this.ended) {
      const news = helper ? null : this.options.news?.(tool)
      if (news) answer.contentItems.push({ type: 'inputText', text: news })
      const output = answer.contentItems.map(x => x.type === 'inputText' ? x.text : '[image]').join('\n').slice(0, 4000)
      emit({ threadId, type: 'tool-finished', toolCallId, ok: answer.success, output })
    }
    return answer
  }
}
