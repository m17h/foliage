import { randomUUID } from 'node:crypto'
import type { AgentEvent, AgentSendRequest, AgentUsage } from '../../shared/agent'
import { CodexSetupError, prepareCodexSession } from './codex-session'
import type { CodexPeer, Params } from './codex-rpc'
import { codexTools, refused, type ToolAnswer } from './codex-tools'
import { object, toolLabel } from './mapping'
import type { EngineInvoker } from './types'

interface Options {
  cwd: string
  clientCwd?: string
  request: AgentSendRequest
  prompt: string
  instructions: string
  session?: string
  signal: AbortSignal
  emit(event: AgentEvent): void
  invoke: EngineInvoker
  extra?: Parameters<typeof codexTools>[1]
  news?(): string | null
  cancelTools?(): void
  authorize?(name: string, input: Params, toolCallId: string): Promise<string | null>
}

interface Outcome {
  outcome: 'completed' | 'interrupted' | 'error'
  error: string | null
  usage: AgentUsage | null
}

const input = (text: string) => [{ type: 'text', text, text_elements: [] }]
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
  const info = object(turn.error).codexErrorInfo
  if (info === 'usageLimitExceeded') return failure('Codex usage is currently limited. Check your ChatGPT usage before trying again.')
  if (info === 'unauthorized') return failure('Codex sign-in expired. Sign in with ChatGPT and check AI accounts again.')
  return failure('Codex could not finish this reply. Check your connection and try again.')
}

// An app-server session belongs to one local turn. Its opaque thread and turn
// IDs never identify editor operations, approvals or undo checkpoints.
export class CodexTurn {
  private threadId?: string
  private turnId?: string
  private ended = false
  private readonly calls = new Set<string>()
  private readonly streamed = new Set<string>()
  private readonly active = new Set<Promise<ToolAnswer>>()
  private readonly tools
  private readonly started = Date.now()
  private baseline?: Counts
  private usage: AgentUsage | null = null
  private resolve!: (result: Outcome) => void
  private readonly done = new Promise<Outcome>(resolve => { this.resolve = resolve })

  constructor(private readonly peer: CodexPeer, private readonly options: Options) {
    this.tools = codexTools(options.invoke, options.extra)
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
        this.finish(error instanceof CodexSetupError ? failure(error.message) : disconnected)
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
    const { peer, options: { request, cwd, session, prompt, instructions, emit } } = this
    const { id, model } = await prepareCodexSession(peer, {
      cwd: this.options.clientCwd ?? cwd, model: request.model, session, instructions, definitions: this.tools.definitions,
    })
    if (this.ended) return
    this.threadId = id
    emit({ threadId: request.threadId, type: 'session', sessionId: id, model })
    if (this.ended) return
    const started = await peer.request('turn/start', {
      threadId: id, environments: [], input: input(prompt), ...(request.effort ? { effort: request.effort } : {}),
    })
    const turnId = object(started.turn).id
    if (typeof turnId !== 'string' || !turnId || (this.turnId && this.turnId !== turnId)) return this.finish(disconnected)
    this.turnId = turnId
  }

  async steer(text: string): Promise<boolean> {
    if (this.ended || !this.threadId || !this.turnId) return false
    try {
      const result = await this.peer.request('turn/steer', {
        threadId: this.threadId, expectedTurnId: this.turnId, input: input(text),
      })
      return result.turnId === this.turnId && !this.ended
    } catch { return false }
  }

  private event(method: string, p: Params) {
    if (this.ended || !this.threadId || p.threadId !== this.threadId) return
    const { emit, request: { threadId } } = this.options
    const turn = object(p.turn)
    if (method === 'turn/started' && !this.turnId && typeof turn.id === 'string') this.turnId = turn.id
    if (!this.turnId) return
    if (method === 'turn/completed' && turn.id === this.turnId) {
      if (turn.status === 'interrupted') this.finish(stopped)
      else if (turn.status === 'completed') this.finish({ outcome: 'completed', error: null, usage: this.usage })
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
        const first = this.options.session ? counts(usage.last) : total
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
    if (this.ended || signal.aborted || !this.turnId || p.threadId !== this.threadId || p.turnId !== this.turnId ||
      p.namespace != null || typeof p.callId !== 'string' || !p.callId || this.calls.has(p.callId) ||
      typeof p.tool !== 'string' || !this.tools.definitions.some(t => t.name === p.tool)) {
      return refused('Invalid, duplicate or inactive editor call.')
    }
    this.calls.add(p.callId)
    const toolCallId = randomUUID()
    const name = 'mcp__engine__' + p.tool
    emit({ threadId, type: 'tool-started', toolCallId, name, ...toolLabel(name, p.arguments, cwd), input: p.arguments })
    const authorize = this.options.authorize
    const answer = await this.tools.call(p.tool, p.arguments, signal,
      authorize && (args => authorize(name, args, toolCallId)),
    ).catch(() => refused('The editor could not complete this operation.'))
    if (!signal.aborted && !this.ended) {
      const news = this.options.news?.()
      if (news) answer.contentItems.push({ type: 'inputText', text: news })
      const output = answer.contentItems.map(x => x.type === 'inputText' ? x.text : '[image]').join('\n').slice(0, 4000)
      emit({ threadId, type: 'tool-finished', toolCallId, ok: answer.success, output })
    }
    return answer
  }
}
