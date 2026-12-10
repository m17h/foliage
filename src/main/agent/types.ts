import type { AgentEvent, AgentPermissionResponse, AgentProviderStatus, AgentSendRequest, AgentSteerRequest } from '../../shared/agent'
import type { EngineRpcMethod, EngineRpcParams, EngineRpcResult } from '../../shared/engine-rpc'
import type { Result } from '../../shared/project'
import type { AgentConnections } from '../connections/agent-types'

export type EngineInvoker = <M extends EngineRpcMethod>(method: M, params: EngineRpcParams<M>) => Promise<EngineRpcResult<M>>
/** turn: the agent turn making the call (the editor checks it before applying); signal: stopping the turn cancels the call. */
export interface EngineCallIdentity { turn?: string; action?: string; signal?: AbortSignal }
export interface AgentHostDependencies {
  emit: (event: AgentEvent) => void
  invokeEngine: <M extends EngineRpcMethod>(method: M, params: EngineRpcParams<M>, options?: EngineCallIdentity) => Promise<EngineRpcResult<M>>
  getProjectDir: () => string | null
  /** Optional outside services (PixelLab, ...); absent in tests and smoke runs. */
  connections?: AgentConnections
  /** Saves a restore point of the project before each turn; resolves its id. Absent in tests and smoke runs. */
  checkpoints?: { create(projectDir: string): Promise<string> }
}
export interface AgentProvider {
  status(refresh?: boolean): Promise<AgentProviderStatus>
  send(request: AgentSendRequest): Promise<Result<null>>
  steer(request: AgentSteerRequest): Promise<Result<null>>
  interrupt(threadId: string): Promise<void>
  respondPermission(response: AgentPermissionResponse): void
  disposeThread(threadId: string): Promise<void>
  shutdown(): Promise<void>
}
