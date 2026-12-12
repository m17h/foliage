/**
 * Connections service (no Electron imports): saved state, token entry,
 * checks, and what the agent gets per turn. `index.ts` wires it to IPC.
 *
 * Token rules: it arrives once from the renderer when the user pastes it,
 * is encrypted at rest, is decrypted only in this process when checking or
 * starting an agent turn, and is never returned, emitted, logged or put in an
 * error. `redact` removes it from anything leaving for the renderer.
 */
import type { AgentPermissionMode } from '../../shared/agent'
import {
  CONNECTIONS,
  MAX_TOKEN_LENGTH,
  connectionInfo,
  isConnectionId,
  isProgramId,
  type ConnectionCheck,
  type ConnectionId,
  type ConnectionOptions,
  type ConnectionsState,
  type ConnectionStatus,
  type ProgramOptions,
  type ProgramStatus,
} from '../../shared/connections'
import type { Result } from '../../shared/project'
import type { ConnectionAdapter, ProgramAdapter } from './adapter'
import type { AgentConnections, AgentConnectionsTurn } from './agent-types'
import { SecureStorageUnavailable, type TokenStore } from './token-store'

const UNCHECKED: ConnectionCheck = { state: 'unchecked', at: null, message: null, balance: null }
const REDACTED = '[hidden token]'

/** Accepts what people paste: surrounding spaces, quotes, or a whole "Bearer …" / "Authorization: Bearer …" line. */
export function cleanToken(raw: unknown): { ok: true; token: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Paste your token into the field.' }
  let token = raw.trim().replace(/^authorization:\s*/i, '').replace(/^bearer\s+/i, '').trim().replace(/^["'`]+|["'`]+$/g, '').trim()
  if (!token) return { ok: false, error: 'Paste your token into the field.' }
  if (token.length > MAX_TOKEN_LENGTH) return { ok: false, error: 'That is much longer than a token. Copy just the token from your account page.' }
  if (/\s/.test(token) || /[\u0000-\u001f\u007f]/.test(token)) return { ok: false, error: 'A token has no spaces or line breaks. Copy just the token from your account page.' }
  if (token.length < 8) return { ok: false, error: 'That is too short to be a token. Copy the whole token from your account page.' }
  token = token.normalize('NFC')
  return { ok: true, token }
}

/** Deeply replaces each secret in strings; returns `value` itself when nothing matched. */
export function redactSecrets<T>(value: T, secrets: Iterable<string>): T {
  const list = [...secrets].filter((s) => s.length >= 8)
  if (!list.length) return value
  // Fast path: a JSON dump without the secret means no string holds it (secrets JSON would escape are checked the slow way).
  let text: string | undefined
  try { text = JSON.stringify(value) } catch { text = undefined }
  if (text !== undefined && list.every((s) => !/["\\]|[^\x20-\x7e]/.test(s)) && !list.some((s) => text!.includes(s))) return value
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return list.reduce((acc, s) => acc.split(s).join(REDACTED), v)
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]))
    return v
  }
  return walk(value) as T
}

export interface ConnectionsServiceDeps {
  store: TokenStore
  adapters: readonly ConnectionAdapter[]
  /** Programs on this computer (Blender, ...). */
  programs?: readonly ProgramAdapter[]
  /** Pushes the new state to the renderer. */
  emit: (state: ConnectionsState) => void
}

export class ConnectionsService implements AgentConnections {
  private readonly checks = new Map<ConnectionId, ConnectionCheck>()
  private readonly secrets = new Set<string>()
  private readonly running = new Map<ConnectionId, Promise<ConnectionCheck>>()

  constructor(private readonly deps: ConnectionsServiceDeps) {}

  private adapter(id: ConnectionId): ConnectionAdapter {
    const adapter = this.deps.adapters.find((a) => a.id === id)
    if (!adapter) throw new Error(`No adapter for ${id}`)
    return adapter
  }

  async state(): Promise<ConnectionsState> {
    const problem = await this.deps.store.secureStorageProblem()
    const all = await this.deps.store.all()
    const connections: ConnectionStatus[] = []
    for (const info of CONNECTIONS) {
      const saved = all[info.id]
      const connected = !!saved.token
      const unreadable = connected && (await this.deps.store.readToken(info.id)).unreadable
      connections.push({
        id: info.id,
        connected,
        enabled: saved.enabled,
        askBeforeSpending: saved.askBeforeSpending,
        hint: connected ? saved.hint ?? '••••' : null,
        check: connected ? this.checks.get(info.id) ?? UNCHECKED : UNCHECKED,
        unreadable,
      })
    }
    const programs: ProgramStatus[] = await Promise.all((this.deps.programs ?? []).map((p) => p.status()))
    return { secureStorage: problem === null, secureStorageProblem: problem, connections, programs }
  }

  /** Pushes the current state to the renderer (a program's status changed by itself). */
  refresh(): Promise<ConnectionsState> {
    return this.publish()
  }

  private async publish(): Promise<ConnectionsState> {
    const state = await this.state()
    try { this.deps.emit(state) } catch { /* window closing */ }
    return state
  }

  async setToken(id: unknown, raw: unknown): Promise<Result<ConnectionsState>> {
    if (!isConnectionId(id)) return { ok: false, error: 'Unknown connection.' }
    const cleaned = cleanToken(raw)
    if (!cleaned.ok) return cleaned
    this.secrets.add(cleaned.token)
    try {
      await this.deps.store.setToken(id, cleaned.token)
    } catch (error) {
      if (error instanceof SecureStorageUnavailable) return { ok: false, error: error.message }
      return { ok: false, error: redactSecrets(error instanceof Error ? error.message : 'The token could not be saved.', this.secrets) }
    }
    this.checks.delete(id)
    await this.publish()
    await this.check(id)
    return { ok: true, value: await this.state() }
  }

  /** Checks the saved token now (free call). Concurrent requests share one check. */
  async check(id: unknown): Promise<ConnectionsState> {
    if (!isConnectionId(id)) return this.state()
    let pending = this.running.get(id)
    if (!pending) {
      pending = (async () => {
        const { token, unreadable } = await this.deps.store.readToken(id)
        if (!token) {
          return unreadable
            ? { state: 'error', at: Date.now(), message: 'The saved token can’t be read on this computer anymore. Paste it again.', balance: null } satisfies ConnectionCheck
            : UNCHECKED
        }
        this.secrets.add(token)
        this.checks.set(id, { ...(this.checks.get(id) ?? UNCHECKED), state: 'checking' })
        await this.publish()
        const result = await this.adapter(id).check(token).catch((): ConnectionCheck => ({ state: 'error', at: Date.now(), message: `Couldn’t check ${connectionInfo(id).name}.`, balance: null }))
        return redactSecrets(result, this.secrets)
      })()
      this.running.set(id, pending)
    }
    try {
      const result = await pending
      if (result.state === 'unchecked') this.checks.delete(id)
      else this.checks.set(id, result)
    } finally {
      this.running.delete(id)
    }
    return this.publish()
  }

  async remove(id: unknown): Promise<ConnectionsState> {
    if (!isConnectionId(id)) return this.state()
    await this.deps.store.removeToken(id)
    this.checks.delete(id)
    return this.publish()
  }

  async setOptions(id: unknown, options: unknown): Promise<ConnectionsState> {
    if (!isConnectionId(id) || !options || typeof options !== 'object') return this.state()
    const o = options as ConnectionOptions
    await this.deps.store.setOptions(id, {
      ...(typeof o.enabled === 'boolean' ? { enabled: o.enabled } : {}),
      ...(typeof o.askBeforeSpending === 'boolean' ? { askBeforeSpending: o.askBeforeSpending } : {}),
    })
    return this.publish()
  }

  // --- programs on this computer ----------------------------------------------------

  private program(id: unknown): ProgramAdapter | null {
    return isProgramId(id) ? this.deps.programs?.find((p) => p.id === id) ?? null : null
  }

  /** Looks for the program again ("Check again"). */
  async checkProgram(id: unknown): Promise<ConnectionsState> {
    await this.program(id)?.check()
    return this.publish()
  }

  /** The user's own installation, or null for automatic. */
  async chooseProgram(id: unknown, path: string | null): Promise<Result<ConnectionsState>> {
    const program = this.program(id)
    if (!program) return { ok: false, error: 'Unknown program.' }
    const result = await program.choose(path)
    if (!result.ok) return result
    return { ok: true, value: await this.publish() }
  }

  /** Foliage's own copy of a program: download (or join the download), cancel it, or remove the copy. */
  async programBuiltIn(id: unknown, action: unknown): Promise<ConnectionsState> {
    const builtIn = this.program(id)?.builtIn
    if (builtIn) {
      if (action === 'download') builtIn.download()
      else if (action === 'cancel') builtIn.cancel()
      else if (action === 'remove') await builtIn.remove()
    }
    return this.publish()
  }

  async setProgramOptions(id: unknown, options: unknown): Promise<ConnectionsState> {
    const program = this.program(id)
    if (program && options && typeof options === 'object') await program.setOptions(options as ProgramOptions)
    return this.publish()
  }

  // --- the agent ----------------------------------------------------------------

  async forTurn(mode: AgentPermissionMode, signal?: AbortSignal, scope?: 'programs'): Promise<AgentConnectionsTurn | null> {
    const parts: AgentConnectionsTurn[] = []
    for (const program of this.deps.programs ?? []) {
      try { parts.push(await program.turn(mode, signal)) } catch (error) {
        // Codex depends on these decisions even for built-in engine tools.
        if (scope === 'programs') throw error
      }
    }
    // A local program check must never load a service token.
    for (const info of scope === 'programs' ? [] : CONNECTIONS) {
      const saved = await this.deps.store.get(info.id)
      if (!saved.token || !saved.enabled) continue
      const { token } = await this.deps.store.readToken(info.id)
      if (!token) continue
      this.secrets.add(token)
      try {
        parts.push(await this.adapter(info.id).turn(token, mode, { askBeforeSpending: saved.askBeforeSpending }))
      } catch { /* a broken connection never blocks the agent */ }
    }
    if (!parts.length) return null
    return {
      servers: Object.assign({}, ...parts.map((p) => p.servers)),
      guide: parts.map((p) => p.guide).filter(Boolean).join('\n\n'),
      tools: parts.flatMap((p) => p.tools),
      verdict: (name, input) => {
        for (const part of parts) {
          const verdict = part.verdict(name, input)
          if (verdict) return verdict
        }
        return null
      },
    }
  }

  /** The saved token of a connected, enabled connection, for main-process work (never leaves this process). */
  async tokenFor(id: ConnectionId): Promise<string | null> {
    const saved = await this.deps.store.get(id)
    if (!saved.token || !saved.enabled) return null
    const { token } = await this.deps.store.readToken(id)
    if (token) this.secrets.add(token)
    return token
  }

  redact<T>(value: T): T {
    return redactSecrets(value, this.secrets)
  }
}
