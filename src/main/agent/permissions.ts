import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import type { AgentEvent, AgentPermissionMode, AgentPermissionResponse } from '../../shared/agent'
import type { ConnectionVerdict } from '../connections/agent-types'
import { insideProject, object, toolLabel } from './mapping'
import { PACKAGE_TOOL } from './package-tool'

const READ_ONLY = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'LSP', 'ToolSearch', 'WebSearch', 'WebFetch',
  'TaskGet', 'TaskList', 'TaskOutput', 'CronList', 'ReadNotifications',
  'ListMcpResources', 'ListMcpResourcesTool', 'ReadMcpResource', 'ReadMcpResourceTool',
  'ReadMcpResourceDir', 'RefreshMcpTools', 'TodoWrite',
])
const FILE_EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
export function needsApproval(name: string, input: unknown, mode: AgentPermissionMode, cwd: string): boolean {
  if (mode === 'auto' || READ_ONLY.has(name)) return false
  // Engine tools change what the user sees and can undo. Other people's code from the internet is asked about.
  if (name.startsWith('mcp__engine__')) return name === `mcp__engine__${PACKAGE_TOOL}`
  if (mode === 'accept-edits' && FILE_EDITS.has(name)) {
    const p = object(input)
    const path = p.file_path ?? p.notebook_path
    if (typeof path === 'string' && insideProject(path, cwd)) return false
  }
  // Unknown tools fail closed: external MCP, shell variants, Agent/Task etc.
  return true
}

/** Follow existing parents for newly created files too. A symlink/junction
 * inside the project must not silently grant writes to an external directory. */
export async function physicallyInsideProject(path: string, cwd: string): Promise<boolean> {
  try {
    const root = await realpath(cwd)
    let candidate = resolve(cwd, path)
    for (;;) {
      try { return insideProject(await realpath(candidate), root) }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'ENOENT' && code !== 'ENOTDIR') return false
        const parent = dirname(candidate)
        if (parent === candidate) return false
        candidate = parent
      }
    }
  } catch { return false }
}

interface PendingPermission { resolve: (response: AgentPermissionResponse) => void }
export class ThreadPermissions {
  private pending = new Map<string, PendingPermission>()
  // Exact tool+input approvals, not broad persistent settings. Deliberately
  // survives resumed processes but never thread disposal/project switches.
  private allowed = new Set<string>()
  // "Allow for this conversation" on a connection's call (e.g. "pixellab:spend"): covers
  // that kind of call to that service until the thread is disposed, not just identical input.
  private grants = new Set<string>()
  // A "no" that holds for the rest of the conversation (e.g. "Not now" to downloading the 3D tools).
  private declinedKeys = new Set<string>()
  constructor(private readonly threadId: string, private readonly cwd: string, private readonly emit: (event: AgentEvent) => void) {}
  needsApproval(name: string, input: unknown, mode: AgentPermissionMode): boolean {
    return needsApproval(name, input, mode, this.cwd) && !this.allowed.has(this.key(name, input))
  }
  async shouldAsk(name: string, input: unknown, mode: AgentPermissionMode): Promise<boolean> {
    if (this.allowed.has(this.key(name, input))) return false
    if (needsApproval(name, input, mode, this.cwd)) return true
    if (mode === 'accept-edits' && FILE_EDITS.has(name)) {
      const p = object(input)
      const path = p.file_path ?? p.notebook_path
      return typeof path !== 'string' || !await physicallyInsideProject(path, this.cwd)
    }
    return false
  }
  private key(name: string, input: unknown): string { return `${name}:${JSON.stringify(input)}` }
  granted(grantKey: string): boolean { return this.grants.has(grantKey) }
  /** The refusal for a call whose kind the user already declined in this conversation; null otherwise. */
  declined(verdict: ConnectionVerdict | null): string | null {
    return verdict?.action === 'ask' && verdict.decline && this.declinedKeys.has(verdict.decline.key) ? verdict.decline.message : null
  }
  /** `verdict` decides calls to connected services (PixelLab, ...) before the usual rules. */
  callback(mode: AgentPermissionMode, turnSignal: AbortSignal, verdict?: (name: string, input: unknown) => ConnectionVerdict | null): CanUseTool {
    return async (name, input, options): Promise<PermissionResult> => {
      if (turnSignal.aborted || options.signal.aborted) return { behavior: 'deny', message: 'Turn interrupted.' }
      const connection = verdict?.(name, input) ?? null
      if (connection?.action === 'deny') return { behavior: 'deny', message: connection.reason }
      const declined = this.declined(connection)
      if (declined) return { behavior: 'deny', message: declined }
      if (connection ? connection.action === 'allow' || this.grants.has(connection.grantKey) : !await this.shouldAsk(name, input, mode)) {
        return { behavior: 'allow', updatedInput: input }
      }
      // Filesystem checks above can yield while the turn is being cancelled.
      if (turnSignal.aborted || options.signal.aborted) return { behavior: 'deny', message: 'Turn interrupted.' }
      const requestId = randomUUID()
      let resolve!: (response: AgentPermissionResponse) => void
      const response = new Promise<AgentPermissionResponse>((r) => { resolve = r })
      const cancel = () => resolve({ requestId, decision: 'deny', message: 'Turn interrupted.' })
      this.pending.set(requestId, { resolve })
      turnSignal.addEventListener('abort', cancel, { once: true })
      options.signal.addEventListener('abort', cancel, { once: true })
      this.emit({ threadId: this.threadId, type: 'permission-request', requestId,
        toolCallId: options.toolUseID || null, name, ...toolLabel(name, input, this.cwd), input,
        ...(connection?.action === 'ask' ? { connection: connection.notice } : {}) })
      const answer = await response
      this.pending.delete(requestId)
      turnSignal.removeEventListener('abort', cancel)
      options.signal.removeEventListener('abort', cancel)
      const decision = turnSignal.aborted || options.signal.aborted ? 'deny' : answer.decision
      this.emit({ threadId: this.threadId, type: 'permission-resolved', requestId, decision })
      if (decision === 'allow-always') {
        if (connection?.action === 'ask') this.grants.add(connection.grantKey)
        else this.allowed.add(this.key(name, input))
      }
      if (decision === 'deny') {
        // Only the user's own "no" is remembered, not a turn that ended.
        if (connection?.action === 'ask' && connection.decline && !turnSignal.aborted && !options.signal.aborted) {
          this.declinedKeys.add(connection.decline.key)
          return { behavior: 'deny', message: connection.decline.message }
        }
        return { behavior: 'deny', message: answer.message || 'The user denied this action.' }
      }
      if (connection?.action === 'ask') {
        try { connection.onAllow?.() } catch { /* the call says what went wrong */ }
      }
      return { behavior: 'allow', updatedInput: input }
    }
  }
  respond(response: AgentPermissionResponse): void { this.pending.get(response.requestId)?.resolve(response) }
  denyPending(): void {
    for (const [requestId, p] of this.pending) p.resolve({ requestId, decision: 'deny', message: 'Turn interrupted or thread closed.' })
  }
}
