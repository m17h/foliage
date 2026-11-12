import type { AgentEvent, AgentPermissionResponse, AgentProviderStatus, AgentSendRequest } from '../../shared/agent'
import type { EngineRpcMethod, EngineRpcParams, EngineRpcResult } from '../../shared/engine-rpc'
import type { Result } from '../../shared/project'

export type EngineInvoker = <M extends EngineRpcMethod>(method: M, params: EngineRpcParams<M>) => Promise<EngineRpcResult<M>>
export interface AgentHostDependencies {
  emit: (event: AgentEvent) => void
  invokeEngine: EngineInvoker
  getProjectDir: () => string | null
}
export interface AgentProvider {
  status(): Promise<AgentProviderStatus>
  send(request: AgentSendRequest): Promise<Result<null>>
  interrupt(threadId: string): Promise<void>
  respondPermission(response: AgentPermissionResponse): void
  disposeThread(threadId: string): Promise<void>
  shutdown(): Promise<void>
}
