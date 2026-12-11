/**
 * One connection's behavior. A new service (for example another image
 * generator) adds an adapter and lists it in `ADAPTERS` (service.ts) plus its
 * entry in `src/shared/connections.ts`; nothing else changes.
 */
import type { AgentPermissionMode } from '../../shared/agent'
import type { ConnectionCheck, ConnectionId, ProgramId, ProgramOptions, ProgramStatus } from '../../shared/connections'
import type { Result } from '../../shared/project'
import type { AgentConnectionsTurn } from './agent-types'

export interface ConnectionOptionsState {
  askBeforeSpending: boolean
}

export interface ConnectionAdapter {
  id: ConnectionId
  /** Checks a token with the service's cheapest call. Never throws, never echoes the token. */
  check(token: string): Promise<ConnectionCheck>
  /** What the agent gets in one turn: servers, guide text, tools, permission verdicts. */
  turn(token: string, mode: AgentPermissionMode, options: ConnectionOptionsState): Promise<AgentConnectionsTurn>
}

/**
 * A program on this computer (Blender, ...): no token. It reports where it
 * stands, can look again, lets the user pick an installation, and gives the
 * agent its part of a turn (always the guide; tools while it is usable).
 */
export interface ProgramAdapter {
  id: ProgramId
  status(): Promise<ProgramStatus>
  /** Full check now ("Check again"). */
  check(): Promise<ProgramStatus>
  /** The user's own installation (a path), or null to find it automatically again. */
  choose(path: string | null): Promise<Result<ProgramStatus>>
  setOptions(options: ProgramOptions): Promise<ProgramStatus>
  /** `signal` ends with the turn: runs still going are stopped. */
  turn(mode: AgentPermissionMode, signal?: AbortSignal): Promise<AgentConnectionsTurn>
  /** A copy the engine downloads itself (Blender: Foliage's own 3D tools). */
  builtIn?: {
    /** Starts the download (or joins it); resolves once it started. */
    download(): void
    cancel(): void
    remove(): Promise<ProgramStatus>
  }
}
