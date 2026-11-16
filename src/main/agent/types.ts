import type { AgentEvent, AgentPermissionResponse, AgentProviderStatus, AgentSendRequest } from '../../shared/agent'
import type { EngineRpcMethod, EngineRpcParams, EngineRpcResult } from '../../shared/engine-rpc'
import type { Result } from '../../shared/project'
import type { AgentConnections } from '../connections/agent-types'

export type EngineInvoker = <M extends EngineRpcMethod>(method: M, params: EngineRpcParams<M>) => Promise<EngineRpcResult<M>>
export interface AgentHostDependencies {
  emit: (event: AgentEvent) => void
  invokeEngine: EngineInvoker
  getProjectDir: () => string | null
  /** Optional outside services (PixelLab, ...); absent in tests and smoke runs. */
  connections?: AgentConnections
  /** Saves a restore point of the project before each turn; resolves its id. Absent in tests and smoke runs. */
  checkpoints?: { create(projectDir: string): Promise<string> }
}
export interface AgentProvider {
  status(): Promise<AgentProviderStatus>
  send(request: AgentSendRequest): Promise<Result<null>>
  interrupt(threadId: string): Promise<void>
  respondPermission(response: AgentPermissionResponse): void
  disposeThread(threadId: string): Promise<void>
  shutdown(): Promise<void>
}
