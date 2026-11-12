/**
 * Single source of truth for IPC between the main process and the renderer.
 * Channel names, argument tuples and result types are all derived from the
 * three maps below; the preload bridge only forwards allow-listed channels.
 */
import type {
  AgentEvent,
  AgentPermissionResponse,
  AgentProviderStatus,
  AgentSendRequest,
} from './agent'
import type { EngineRpcRequest, EngineRpcResponse } from './engine-rpc'
import type {
  CreateProjectOptions,
  FileChangeEvent,
  FileNode,
  ProjectInfo,
  RecentProject,
  Result,
  SceneReadResult,
} from './project'

export interface AppInfo {
  name: string
  version: string
  platform: 'win32' | 'darwin' | 'linux'
  /** True when running from the dev server. */
  dev: boolean
}

/** Renderer -> main, request/response (`ipcRenderer.invoke`). */
export interface IpcInvokeMap {
  'app:getInfo': { args: []; result: AppInfo }

  'project:listRecent': { args: []; result: RecentProject[] }
  'project:removeRecent': { args: [path: string]; result: RecentProject[] }
  /** Shows a folder picker. Resolves null when cancelled. */
  'project:pickDirectory': { args: [options?: { title?: string }]; result: string | null }
  /** Default parent folder suggested for new projects. */
  'project:getDefaultParentDir': { args: []; result: string }
  'project:create': { args: [options: CreateProjectOptions]; result: Result<ProjectInfo> }
  /** Opens the project at `path` and makes it current. */
  'project:open': { args: [path: string]; result: Result<ProjectInfo> }
  'project:close': { args: []; result: void }
  'project:getCurrent': { args: []; result: ProjectInfo | null }
  /** File tree of the current project (ignores node_modules, .git, etc). */
  'project:listFiles': { args: []; result: FileNode[] }
  'project:readScene': { args: [relativePath: string]; result: SceneReadResult }
  /** Writes exact text to a project-relative path, creating folders. */
  'project:writeFile': { args: [relativePath: string, text: string]; result: Result<null> }
  /** Reveals a project-relative path (or the project root) in the OS file manager. */
  'project:reveal': { args: [relativePath?: string]; result: void }

  'agent:getStatus': { args: []; result: AgentProviderStatus[] }
  /** Resolves once the turn has been accepted; progress arrives as `agent:event`. */
  'agent:send': { args: [request: AgentSendRequest]; result: Result<null> }
  'agent:interrupt': { args: [threadId: string]; result: void }
  'agent:respondPermission': { args: [response: AgentPermissionResponse]; result: void }
  /** Forgets a thread and stops anything it is running. */
  'agent:disposeThread': { args: [threadId: string]; result: void }
}

/** Main -> renderer, push events (`webContents.send`). */
export interface IpcEventMap {
  'project:fileChanged': FileChangeEvent
  'agent:event': AgentEvent
  'engine-rpc:request': EngineRpcRequest
  /** The window is about to close: flush unsaved work, then send `app:closeReady`. */
  'app:closeRequested': null
}

/** Renderer -> main, fire and forget (`ipcRenderer.send`). */
export interface IpcSendMap {
  'engine-rpc:response': EngineRpcResponse
  'app:closeReady': null
}

export type IpcInvokeChannel = keyof IpcInvokeMap
export type IpcEventChannel = keyof IpcEventMap
export type IpcSendChannel = keyof IpcSendMap

export const IPC_INVOKE_CHANNELS = [
  'app:getInfo',
  'project:listRecent',
  'project:removeRecent',
  'project:pickDirectory',
  'project:getDefaultParentDir',
  'project:create',
  'project:open',
  'project:close',
  'project:getCurrent',
  'project:listFiles',
  'project:readScene',
  'project:writeFile',
  'project:reveal',
  'agent:getStatus',
  'agent:send',
  'agent:interrupt',
  'agent:respondPermission',
  'agent:disposeThread',
] as const satisfies readonly IpcInvokeChannel[]

export const IPC_EVENT_CHANNELS = [
  'project:fileChanged',
  'agent:event',
  'engine-rpc:request',
  'app:closeRequested',
] as const satisfies readonly IpcEventChannel[]

export const IPC_SEND_CHANNELS = ['engine-rpc:response', 'app:closeReady'] as const satisfies readonly IpcSendChannel[]

/** The object exposed on `window.bridge` by the preload script. */
export interface IpcBridge {
  invoke<C extends IpcInvokeChannel>(
    channel: C,
    ...args: IpcInvokeMap[C]['args']
  ): Promise<IpcInvokeMap[C]['result']>
  /** Subscribes to a push event. Returns an unsubscribe function. */
  on<C extends IpcEventChannel>(channel: C, listener: (payload: IpcEventMap[C]) => void): () => void
  send<C extends IpcSendChannel>(channel: C, payload: IpcSendMap[C]): void
}
