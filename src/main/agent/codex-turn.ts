import { randomUUID } from 'node:crypto'
import type { AgentEvent, AgentSendRequest, AgentUsage } from '../../shared/agent'
import { codexAccount } from './codex-discovery'
import { initialize, type CodexPeer, type Params } from './codex-rpc'
import { codexTools, refused, type ToolAnswer } from './codex-tools'
import { object, toolLabel } from './mapping'
import type { EngineInvoker } from './types'

interface Options {
  cwd: string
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
      else void this.start().catch(() => this.finish(disconnected)).finally(() => clearTimeout(timer))
      const result = await this.done
      if (this.active.size && result.outcome !== 'completed') this.options.cancelTools?.()
      await Promise.allSettled(this.active)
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
    await initialize(peer, true)
    if (this.ended) return
    const account = codexAccount(await peer.request('account/read', { refreshToken: false }))
    if (this.ended) return
    if (account.authenticated !== true) return this.finish(failure(account.problem ?? 'Sign in to Codex with ChatGPT.'))
    const setup = {
      cwd, model: request.model, modelProvider: 'openai', approvalPolicy: 'never', sandbox: 'read-only',
      developerInstructions: instructions,
      config: { web_search: 'disabled', 'features.multi_agent': false },
    }
    const opened = session
      ? await peer.request('thread/resume', { ...setup, threadId: session, excludeTurns: true })
      : await peer.request('thread/start', { ...setup, allowProviderModelFallback: false, dynamicTools: this.tools.definitions })
    if (this.ended) return
    const id = object(opened.thread).id
    const sandbox = object(opened.sandbox)
    if (typeof id !== 'string' || !id || (session && id !== session) || opened.cwd !== cwd ||
      opened.modelProvider !== 'openai' || sandbox.type !== 'readOnly' || sandbox.networkAccess !== false) {
      return this.finish(failure('Codex did not confirm the requested project and read-only settings. No prompt was sent.'))
    }
    this.threadId = id
    emit({ threadId: request.threadId, type: 'session', sessionId: id, model: typeof opened.model === 'string' ? opened.model : null })
    if (this.ended) return
    const started = await peer.request('turn/start', {
      threadId: id, input: input(prompt), ...(request.effort ? { effort: request.effort } : {}),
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
      const { inputTokens, outputTokens } = object(object(p.tokenUsage).last)
      if (typeof inputTokens === 'number' && typeof outputTokens === 'number') {
        this.usage = { inputTokens, outputTokens, costUsd: null, durationMs: Date.now() - this.started }
      }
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
    const answer = await this.tools.call(p.tool, p.arguments, signal).catch(() => refused('The editor could not complete this operation.'))
    if (!signal.aborted && !this.ended) {
      const news = this.options.news?.()
      if (news) answer.contentItems.push({ type: 'inputText', text: news })
      const output = answer.contentItems.map(x => x.type === 'inputText' ? x.text : '[image]').join('\n').slice(0, 4000)
      emit({ threadId, type: 'tool-finished', toolCallId, ok: answer.success, output })
    }
    return answer
  }
}
