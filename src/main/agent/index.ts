import type { AgentEvent, AgentProviderStatus, AgentUsage } from '../../shared/agent'
import { emit, handle } from '../context'
import { invokeEngine } from '../engine-rpc'
import { getCurrentProject, onCurrentProjectChanged } from '../project/state'
import { agentConnections } from '../connections'
import { ClaudeProvider } from './claude'

/** Local listeners of agent events (the development live benchmark); the chat panel gets them over IPC. */
const listeners = new Set<(event: AgentEvent) => void>()
const claude = new ClaudeProvider({ emit: (event) => { emit('agent:event', event); for (const listener of listeners) listener(event) }, invokeEngine, getProjectDir: () => getCurrentProject()?.path ?? null, connections: agentConnections })
const codex: AgentProviderStatus = { id: 'codex', label: 'Codex', supported: false, installed: false,
  executablePath: null, version: null, authenticated: null, problem: 'Codex support is coming later.', models: [] }
let registered = false
let projectReset: Promise<void> = Promise.resolve()

export function registerAgentIpc(): void {
  if (registered) return
  registered = true
  onCurrentProjectChanged(() => { projectReset = projectReset.then(() => claude.shutdown()).catch(() => undefined) })
  handle('agent:getStatus', async () => [await claude.status(), codex])
  handle('agent:send', async (request) => {
    try {
      await projectReset
      return request?.provider === 'claude' ? await claude.send(request) : { ok: false, error: 'Codex support is coming later.' }
    } catch { return { ok: false, error: 'The agent host could not accept this message.' } }
  })
  handle('agent:interrupt', async (id) => { await claude.interrupt(id).catch(() => undefined) })
  handle('agent:respondPermission', (response) => { claude.respondPermission(response) })
  handle('agent:disposeThread', async (id) => { await claude.disposeThread(id).catch(() => undefined) })
}

export async function shutdownAgents(): Promise<void> {
  await projectReset
  await claude.shutdown()
}

export interface LiveTurnReport {
  outcome: 'completed' | 'interrupted' | 'error' | 'timeout' | 'refused'
  error: string | null
  wallMs: number
  usage: AgentUsage | null
  /** Every tool call: name, characters of its input, whether it worked. */
  tools: { name: string; title: string; inputChars: number; ok: boolean | null; error?: string }[]
  /** Characters the AI wrote: text to the user, and tool inputs (scripts, files, calls). */
  textChars: number
  inputChars: number
  permissionRequests: number
}

/**
 * Development only (the automation step dev:agent, which requires FOLIAGE_LIVE_AGENT=1): ONE real
 * turn through the same provider the chat panel uses (the user's installed Claude Code and their
 * subscription), in the open project, in full-auto mode so nothing waits for a click; asks for
 * outside services that spend credits are refused. Interrupted cleanly at the time limit.
 */
export async function devAgentTurn(text: string, options: { timeoutMs?: number; model?: string | null; scenePath?: string | null } = {}): Promise<LiveTurnReport> {
  const threadId = `live-bench-${Date.now()}`
  const started = Date.now()
  const report: LiveTurnReport = { outcome: 'error', error: null, wallMs: 0, usage: null, tools: [], textChars: 0, inputChars: 0, permissionRequests: 0 }
  const byCall = new Map<string, LiveTurnReport['tools'][number]>()
  let done!: () => void
  const finished = new Promise<void>((r) => { done = r })
  const listener = (event: AgentEvent): void => {
    if (event.threadId !== threadId) return
    if (event.type === 'text-delta') report.textChars += event.text.length
    else if (event.type === 'tool-started') {
      const entry: LiveTurnReport['tools'][number] = { name: event.name.replace(/^mcp__engine__/, ''), title: event.title, inputChars: JSON.stringify(event.input ?? {}).length, ok: null }
      report.inputChars += entry.inputChars
      byCall.set(event.toolCallId, entry)
      report.tools.push(entry)
    } else if (event.type === 'tool-finished') {
      const entry = byCall.get(event.toolCallId)
      if (entry) {
        entry.ok = event.ok
        if (!event.ok) entry.error = event.output.slice(0, 300)
      }
    } else if (event.type === 'permission-request') {
      report.permissionRequests++
      claude.respondPermission({ requestId: event.requestId, decision: 'deny', message: 'Benchmark run: no outside services.' })
    } else if (event.type === 'turn-finished') {
      report.outcome = event.outcome
      report.error = event.error
      report.usage = event.usage
      done()
    }
  }
  listeners.add(listener)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await projectReset
    const accepted = await claude.send({ threadId, provider: 'claude', text, permissionMode: 'auto', model: options.model ?? null,
      context: { scenePath: options.scenePath ?? 'scenes/main.scene.json', selection: [] } })
    if (!accepted.ok) return { ...report, outcome: 'refused', error: accepted.error, wallMs: Date.now() - started }
    const timedOut = await Promise.race([finished.then(() => false), new Promise<boolean>((r) => { timer = setTimeout(() => r(true), options.timeoutMs ?? 1_200_000) })])
    if (timedOut) {
      await claude.interrupt(threadId).catch(() => undefined)
      report.outcome = 'timeout'
    }
    return { ...report, wallMs: Date.now() - started }
  } finally {
    clearTimeout(timer)
    listeners.delete(listener)
    await claude.disposeThread(threadId).catch(() => undefined)
  }
}
