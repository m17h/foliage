/**
 * What the agent host needs from connections, as types only: the host stays
 * free of Electron and of any connection's details.
 */
import type { McpServerConfig, SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import type { AgentPermissionMode } from '../../shared/agent'
import type { AgentConnectionNotice } from '../../shared/connections'

/** How a call to a connection's tool is handled in this turn. */
export type ConnectionVerdict =
  | { action: 'allow' }
  | { action: 'deny'; reason: string }
  /**
   * Needs the user's OK. `grantKey` is what "Allow for this conversation" remembers.
   * `decline`: a "no" is remembered for the rest of the conversation under `key` (later calls
   * are refused with `message`, never asked again). `onAllow` runs when the user says yes,
   * before the call goes ahead (e.g. starting a download the call then waits for).
   */
  | { action: 'ask'; notice: AgentConnectionNotice; grantKey: string; decline?: { key: string; message: string }; onAllow?: () => void }

export interface AgentConnectionsTurn {
  /** Remote MCP servers to add for this turn (they carry the token: never log or emit them). */
  servers: Record<string, McpServerConfig>
  /** Appended to the system prompt; empty when nothing is connected. */
  guide: string
  /** Extra in-process engine tools (bringing results into the project). */
  tools: SdkMcpToolDefinition<any>[]
  /** Null when `toolName` is not a connection's tool. */
  verdict(toolName: string, input: unknown): ConnectionVerdict | null
}

export interface AgentConnections {
  /**
   * Everything connected and enabled, and programs on this computer, for one
   * turn in `mode`; null when there is nothing. `signal` ends with the turn.
   * `strict`: fails when a program's rules can't be loaded (default: the turn goes on without that program).
   */
  forTurn(mode: AgentPermissionMode, signal?: AbortSignal, strict?: boolean): Promise<AgentConnectionsTurn | null>
  /** Replaces any saved token found in `value` (deeply) before it leaves the main process. */
  redact<T>(value: T): T
}
