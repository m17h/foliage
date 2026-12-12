import { randomUUID } from 'node:crypto'
import type { CodexPeer, Params } from './codex-rpc'
import { disabledFeatures } from './codex-session'
import type { ToolAnswer } from './codex-tools'

// Development automation only. Replays app-server requests, never opens a
// process or makes a model request. The editor still performs the real edits.
export class ScriptedCodex implements CodexPeer {
  readonly threadId = randomUUID()
  readonly turnId = randomUUID()
  readonly requests: { method: string; params: Params }[] = []
  readonly answers: ToolAnswer[] = []
  onEvent?: CodexPeer['onEvent']
  onRequest?: CodexPeer['onRequest']
  private end!: () => void
  readonly closed = new Promise<void>(resolve => { this.end = resolve })
  private stopped = false
  private cwd?: unknown
  constructor(private readonly calls?: [string, unknown][]) {}

  notify() {}
  close() { this.stopped = true; this.end() }

  async request(method: string, params: Params): Promise<Params> {
    this.requests.push({ method, params })
    switch (method) {
      case 'initialize': return { userAgent: 'codex/0.177.1' }
      case 'account/read': return { account: { type: 'chatgpt' }, requiresOpenaiAuth: true }
      case 'config/read': this.cwd = params.cwd; return { config: {
        web_search: 'disabled', notify: [], project_doc_max_bytes: 0,
        skills: { include_instructions: false },
        features: { skip_host_skill_discovery: true, ...Object.fromEntries(disabledFeatures.map(name => [name, false])) },
      } }
      case 'experimentalFeature/list': return { data: disabledFeatures.map(name => ({ name, enabled: false })), nextCursor: null }
      case 'hooks/list': return { data: [{ hooks: [], errors: [], warnings: [] }] }
      case 'mcpServerStatus/list': return { data: [], nextCursor: null }
      case 'thread/read': return { thread: { id: params.threadId, cwd: this.cwd } }
      case 'thread/start':
      case 'thread/resume':
        return { instructionSources: [], thread: { id: params.threadId ?? this.threadId, environments: [] }, approvalPolicy: 'never', cwd: params.cwd, model: 'scripted',
          modelProvider: 'openai', sandbox: { type: 'readOnly', networkAccess: false } }
      case 'turn/start':
        this.onEvent?.('turn/started', { threadId: params.threadId, turn: { id: this.turnId } })
        if (this.calls) void this.replay(params.threadId, this.calls)
        return { turn: { id: this.turnId } }
      case 'turn/steer': return { turnId: this.turnId }
      case 'turn/interrupt': return {}
      default: throw Error('Unexpected method')
    }
  }

  private async replay(threadId: unknown, calls: [string, unknown][]) {
    const identity = { threadId, turnId: this.turnId }
    try {
      for (const [tool, args] of calls) {
        if (this.stopped) return
        const answer = await this.onRequest!('item/tool/call', {
          ...identity, callId: randomUUID(), namespace: null, tool, arguments: args,
        }) as ToolAnswer
        this.answers.push(answer)
        if (!answer.success) throw Error('Editor refused a call')
      }
      if (this.stopped) return
      const itemId = randomUUID()
      for (const delta of ['Scripted Codex ', 'reply complete.']) {
        this.onEvent?.('item/agentMessage/delta', { ...identity, itemId, delta })
      }
      this.onEvent?.('turn/completed', { threadId, turn: { id: this.turnId, status: 'completed' } })
    } catch {
      this.onEvent?.('turn/completed', { threadId, turn: { id: this.turnId, status: 'failed' } })
    }
  }
}
