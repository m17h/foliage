import type { AgentEvent, AgentPermissionResponse, AgentProviderStatus, AgentSendRequest, AgentSteerRequest } from '../../shared/agent'
import type { EngineRpcMethod, EngineRpcParams, EngineRpcResult } from '../../shared/engine-rpc'
import type { Result } from '../../shared/project'
import type { AgentConnections } from '../connections/agent-types'

export type EngineInvoker = <M extends EngineRpcMethod>(method: M, params: EngineRpcParams<M>) => Promise<EngineRpcResult<M>>
/** turn: the agent turn making the call (the editor checks it before applying); signal: stopping the turn cancels the call. */
export interface EngineCallIdentity { turn?: string; action?: string; signal?: AbortSignal; /** The project folder the call acts on (the conversation's; an experiment's copy is not the one in view). */ project?: string }
export interface AgentHostDependencies {
  emit: (event: AgentEvent) => void
  invokeEngine: <M extends EngineRpcMethod>(method: M, params: EngineRpcParams<M>, options?: EngineCallIdentity) => Promise<EngineRpcResult<M>>
  getProjectDir: () => string | null
  /** Read design references from the conversation's project, including experiment copies. */
  readGuideContext?(project: string): Promise<import('./art-guide').GuideContext | undefined>
  codexClient?(project: string, threadId: string): Promise<{ peer: import('./codex-rpc').CodexPeer; cwd: string }>
  /**
   * Experiments (main/experiments): the folder of a conversation that works in one (null: unknown
   * or not of the open game), whether a folder is still the open game's or one of its experiments',
   * a note for Claude about where it works, and starting the hidden editor of a folder not in view.
   */
  experiments?: {
    dirOf(id: string): string | null
    active(dir: string): boolean
    note(dir: string): string | null
    prepare(dir: string): void
  }
  /** Optional outside services (PixelLab, ...); absent in tests and smoke runs. */
  connections?: AgentConnections
  /** Moves a file to the system trash (Codex's delete_file). */
  trashFile?(path: string): Promise<void>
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
