/**
 * Single source of truth for IPC between the main process and the renderer.
 * Channel names, argument tuples and result types are all derived from the
 * three maps below; the preload bridge only forwards allow-listed channels.
 */
import type { ReplyReview } from './reply-review'
import type {
  AgentEvent,
  AgentPermissionResponse,
  AgentProviderStatus,
  CodexCompatibility,
  AgentRestorePlan,
  AgentRestoreRequest,
  AgentRestoreOutcome,
  AgentReplyReport,
  ReplyAction,
  EditOrigin,
  AgentConversationInfo, AgentConversationRecord, AgentSendRequest, AgentSteerRequest,
} from './agent'
import type { ConnectionId, ConnectionOptions, ConnectionsState, ProgramId, ProgramOptions } from './connections'
import type { DemoCopy, DemoId } from './demos'
import type { UpdateState } from './updates'
import type { NumberTable } from './reach'
import type { LiveBuildInfo, LiveScan, LiveWriteRequest, LiveWriteResult } from './live-numbers/format'
import type { ModelConversion, ModelConversionsState } from './model-convert'
import type { ExportDefaults, ExportOptions, ExportProgress, ExportResult } from './export'
import type { EngineRpcCancel, EngineRpcRequest, EngineRpcResponse } from './engine-rpc'
import type { PaintRunRequest, PaintRunResult } from './pixel/rpc'
import type { MotionPackInfo } from './motion/format'
import type { MyEffectExportRequest, MyEffectImportRequest, MyEffectImportResult, MyEffectInfo, MyEffectPreview, MyEffectSaveRequest, MyEffectSaveResult, MyEffectUseResult } from './effects/my-effects'
import type { BuildMessage, BuildResult } from './play'
import { EXPERIMENT_EVENT_CHANNELS, EXPERIMENT_INVOKE_CHANNELS, EXPERIMENT_SEND_CHANNELS, type ExperimentEventMap, type ExperimentInvokeMap, type ExperimentSendMap } from './experiments/types'
import type {
  CreateProjectOptions,
  FileChangeEvent,
  FileNode,
  FileVersion,
  FileWriteResult,
  ImportResult,
  MadeFiles,
  NewProjectFile,
  ProjectInfo,
  RecentProject,
  Result,
  SceneReadResult,
} from './project'

/** Shortcuts the main process forwards from anywhere in the window (`app:shortcut`). */
export type AppShortcut = 'palette' | 'play.toggle' | 'play.pause' | 'play.step' | 'play.restart' | 'agent.point'

export interface AppInfo {
  name: string
  version: string
  platform: 'win32' | 'darwin' | 'linux'
  /** True when running from the dev server. */
  dev: boolean
  /** A hidden editor of an experiment or of a game not in view (main/experiments/host-main.ts): no AI panel, never shown. */
  host?: boolean
}

/** A finished build of the open project's game code. */
export interface GameBuildInfo {
  /** Absolute path of the project the build belongs to. */
  projectPath: string
  result: BuildResult
  /** Content hash of the bundle; null when the build failed. Equal hashes mean the game did not change. */
  hash: string | null
  /** Id of the newest successful build (may be older than `result` when `result` failed); null when none. */
  latestOkId: number | null
  /** Why the build ran: the project opened, its code changed, or someone asked for it. */
  trigger: 'open' | 'change' | 'request'
  /** Live numbers of a successful Play build (main/live-numbers): a build whose `live.shape` is the same differs only in their values. */
  live?: LiveBuildInfo
}

/** The type check of a successful build's game code (main/game/type-console.ts), for the Console. */
export interface GameTypesInfo {
  projectPath: string
  /** The build that was checked. */
  buildId: number
  /** False when the check could not run (nothing is reported then). */
  checked: boolean
  /** The first errors, most useful first (capped; `total` counts all). */
  errors: BuildMessage[]
  total: number
}

/** A stack trace with bundle positions mapped back to source files. */
export interface MappedStack {
  stack: string
  /** First frame in project code. */
  location: { file: string; line?: number; column?: number } | null
}

/** Renderer -> main, request/response (`ipcRenderer.invoke`). */
export interface IpcInvokeMap extends ExperimentInvokeMap {
  'app:getInfo': { args: []; result: AppInfo }
  /** A part of the editor's own window as it is drawn now (CSS pixels of the page): the picture of a tagged thing. Null when the window is not drawn. */
  'app:pictureArea': { args: [area: { x: number; y: number; width: number; height: number }]; result: { base64: string; width: number; height: number } | null }

  /** Foliage's own updates (main/updates). Each answers with the state it led to; `updates:changed` tells the steps between. */
  'updates:getState': { args: []; result: UpdateState }
  /** `automatic`: the check after opening (once per start, silent when it fails). */
  'updates:check': { args: [automatic?: boolean]; result: UpdateState }
  'updates:download': { args: []; result: UpdateState }
  'updates:cancel': { args: []; result: void }
  /** Saves the user's work, closes Foliage, installs and opens it again. */
  'updates:install': { args: []; result: UpdateState }

  'project:listRecent': { args: []; result: RecentProject[] }
  'project:removeRecent': { args: [path: string]; result: RecentProject[] }
  /** Shows a folder picker. Resolves null when cancelled. */
  'project:pickDirectory': { args: [options?: { title?: string }]; result: string | null }
  /** Default parent folder suggested for new projects. */
  'project:getDefaultParentDir': { args: []; result: string }
  'project:create': { args: [options: CreateProjectOptions]; result: Result<ProjectInfo> }
  /** The copy of a demo made last time, if it still exists; null when there is none. */
  'project:findDemoCopy': { args: [demo: DemoId]; result: DemoCopy | null }
  /** Copies a demo into a new folder (never an existing one) under the default projects folder and opens it. */
  'project:copyDemo': { args: [demo: DemoId]; result: Result<ProjectInfo> }
  /** Opens the project at `path` and makes it current. */
  'project:open': { args: [path: string]; result: Result<ProjectInfo> }
  'project:close': { args: []; result: void }
  'project:getCurrent': { args: []; result: ProjectInfo | null }
  /** File tree of the current project (ignores node_modules, .git, etc). */
  'project:listFiles': { args: []; result: FileNode[] }
  'project:readScene': { args: [relativePath: string]; result: SceneReadResult }
  /** Text of one of the engine's own JSON files in the project's `.foliage` folder (`name` like "art.json"), or null. */
  'project:readDataFile': { args: [name: string]; result: string | null }
  /** With an expected version, replace only an existing file that still matches. */
  'project:writeFile': { args: [relativePath: string, text: string, origin?: EditOrigin | null, expected?: FileVersion]; result: FileWriteResult }
  /** Keeps a song, or a sound made by a program, that the editor rendered, for Play and exports (main/music/song-cache.ts). */
  'song:saveRender': { args: [render: import('./program/rendered').AnyRender, files: { name: string; data: Uint8Array }[]]; result: Result<null> }
  /** The audio of a song or sound that was rendered before, in whatever project, put into this one; null when there is none with this key. */
  'song:recallRender': { args: [path: string, key: string]; result: import('./program/rendered').AnyRender | null }
  /** A finished track of a song kept on this computer, by its key (main/music/track-store.ts). */
  'song:readTrack': { args: [key: string]; result: import('./music/kept').KeptTrack | null }
  'song:keepTrack': { args: [key: string, track: import('./music/kept').KeptTrack]; result: null }
  /** Forgets the renders of songs and sounds that are not in this list. */
  'song:prune': { args: [songs: string[]]; result: void }
  /** Plays one track whose instrument is code, in the instrument sandbox (see src/main/music/instrument-sandbox.ts). */
  'song:playInstrument': { args: [job: import('./music/code/rpc').CodeJob]; result: import('./music/code/rpc').PlayedInstrument }
  /** Hands the instrument sandbox a decoded sound it asked for (`wants`), under its id. */
  'song:handSound': { args: [id: string, sound: import('./music/code/rpc').HandedSound]; result: { ok: boolean; error?: string } }
  /** Runs a program that makes a sound or song, or finds the run it made before (main/music/program-runs.ts). `fresh`: not one from before. */
  'song:runProgram': { args: [job: import('./program/job').ProgramJob, fresh?: boolean]; result: import('./program/job').ProgramAnswer }
  /** One part of a run by its key; null when it is gone (run it again). */
  /** An npm package of the open project as one script (main/music/packages.ts); null: not installed. */
  'song:package': { args: [file: string]; result: string | null }
  'song:programPart': { args: [key: string, index: number]; result: import('./music/code/rpc').PlayedAudio | null }
  /** Where the project's sounds are used (the Sounds page). */
  'project:soundUses': { args: []; result: import('./sound/usage').SoundUses }
  /** Writes binary content (base64) to a project-relative path, creating folders. */
  'project:writeBytes': { args: [relativePath: string, base64: string, origin?: EditOrigin | null]; result: Result<null> }
  /** Reveals a project-relative path (or the project root) in the OS file manager. */
  'project:reveal': { args: [relativePath?: string]; result: void }
  /** Opens a project file (never a folder or anything outside the project) in the user's code editor at `line`, else a safe app for it (main/project/open-in-editor.ts). */
  'project:openInEditor': { args: [relativePath: string, line?: number]; result: Result<{ app: string }> }
  /** Moves a project file (not a folder) to the system trash, so the user can still get it back. */
  'project:trashFile': { args: [relativePath: string, origin?: EditOrigin | null]; result: Result<null> }
  /** Makes several files, all or none, never over an existing one; `replacing`: copies just made that these stand in for (main/project/make-files.ts). */
  'project:makeFiles': { args: [files: NewProjectFile[], replacing?: string[] | null, origin?: EditOrigin | null]; result: Result<MadeFiles> }
  /** Takes files made that way back (to the system trash), with the folders made for them. */
  'project:removeFiles': { args: [paths: string[], folders: string[], origin?: EditOrigin | null]; result: Result<null> }
  /** Shows the system file picker (several files; `sound`: one audio file). Resolves the chosen absolute paths; empty when cancelled. */
  'project:pickFilesToImport': { args: [only?: 'sound']; result: string[] }
  /** The npm packages the open game uses, and adding or removing some (File › Packages). */
  'project:packages': { args: []; result: import('./packages').GamePackage[] }
  'project:changePackages': { args: [change: import('./packages').PackageChange]; result: Result<{ packages: import('./packages').GamePackage[]; notes: string[] }> }
  /**
   * Copies files from this computer (absolute paths, from the picker or a drop)
   * into a project folder: never overwriting, files already in the project are
   * not copied again. Reports each file.
   */
  'project:importFiles': { args: [paths: string[], folder: string]; result: Result<ImportResult> }

  /** Claude Code's own browser sign-in; resolves when it is over (signed in, cancelled or failed). */
  'agent:loginClaude': { args: []; result: Result<null> }
  'agent:cancelClaudeLogin': { args: []; result: void }
  /** Opens the sign-in page of the running sign-in again; false when there is none. */
  'agent:openClaudeLogin': { args: []; result: boolean }
  /** The code the sign-in page shows when it cannot finish by itself, for Claude Code's prompt. */
  'agent:claudeLoginCode': { args: [code: string]; result: Result<null> }
  'agent:logoutCodex': { args: []; result: Result<null> }
  'agent:loginCodex': { args: []; result: Result<null> }
  'agent:cancelCodexLogin': { args: []; result: void }
  /** Check editor tool registration in an empty directory without requesting a reply. */
  'agent:checkCodexTools': { args: []; result: Result<CodexCompatibility> }
  /** Refresh Claude on demand. Only inspect Codex when explicitly requested. */
  'agent:getStatus': { args: [refresh?: boolean, checkCodex?: boolean]; result: AgentProviderStatus[] }
  /** Resolves once the turn has been accepted; progress arrives as `agent:event`. */
  'agent:send': { args: [request: AgentSendRequest]; result: Result<null> }
  /** Hands a message to the reply in progress. An error when there is none (send it as a message instead). */
  'agent:steer': { args: [request: AgentSteerRequest]; result: Result<null> }
  /** What the user just changed by hand, for the reply in progress (store/hand-edits.ts lines). */
  'agent:userEdits': { args: [threadId: string, lines: string[]]; result: void }
  /** For checking conversations together: puts the shared files as they were at a restore point in `.foliage/review/`; the folder and the files there (null: none could be put there). */
  'agent:prepareReview': { args: [checkpoint: string, files: string[]]; result: { dir: string; files: string[] } | null }
  'agent:interrupt': { args: [threadId: string]; result: void }
  'agent:respondPermission': { args: [response: AgentPermissionResponse]; result: void }
  /** Forgets a thread and stops anything it is running. */
  'agent:disposeThread': { args: [threadId: string]; result: void }
  /** Saves the project as it is now (after a reply, once the editor has written its edits). `changed`: files that differ from checkpoint `since`. */
  'agent:history': { args: [home: string, save: boolean]; result: Result<import('./project-history').ProjectHistory> }
  'agent:historyPicture': { args: [project: string, id: string, hash: string, picture: import('./project-history').HistoryPicture]; result: boolean }
  'agent:saveCheckpoint': { args: [since: string | null, report?: AgentReplyReport | null]; result: Result<{ id: string; changed: number }> }
  /** What restoring a checkpoint would change ("Undo Claude's changes"), without changing anything. */
  'agent:reviewReply': { args: [request: AgentRestoreRequest]; result: Result<ReplyReview> }
  'agent:planRestore': { args: [request: AgentRestoreRequest]; result: Result<AgentRestorePlan> }
  /** Restores, after saving the project as it is (`savedAs`, to bring the changes back). Refused while Claude is working; `stale` when the files changed since the preview (nothing written). */
  'agent:restore': { args: [request: AgentRestoreRequest]; result: Result<AgentRestoreOutcome> }
  /** A reply's end is handled without a restore point after it (none before it, or saving failed): other conversations may start. */
  'agent:replyFinished': { args: [turnId: string]; result: void }
  /** The open project's conversations kept on this computer, newest first (main/agent/conversation-store.ts). */
  'agent:listConversations': { args: []; result: AgentConversationInfo[] }
  'agent:readConversation': { args: [id: string]; result: AgentConversationRecord | null }
  /** Keeps a conversation (`project`: the folder it belongs to, so a late save never lands in another project). */
  'agent:saveConversation': { args: [project: string, record: AgentConversationRecord]; result: void }
  'agent:deleteConversation': { args: [project: string, id: string]; result: void }
  /** Everything Claude did in a reply (its turn id), action by action: tool, summary, files and objects touched. */
  'agent:replyActions': { args: [replyId: string]; result: Result<ReplyAction[]> }

  /** Motion packs installed on this computer (src/main/motion): list, install (path, or a picker for a .zip or a folder), remove, read a file, copy one clip into the project (and list it in a model's sidecar), show the folder. */
  'motion:listPacks': { args: []; result: MotionPackInfo[] }
  'motion:installPack': { args: [path?: string | null, how?: 'zip' | 'folder']; result: Result<MotionPackInfo | null> }
  'motion:removePack': { args: [id: string]; result: Result<null> }
  'motion:readPackFile': { args: [id: string, file: string]; result: Uint8Array }
  'motion:useClip': { args: [request: { ref: string; model?: string | null }]; result: Result<{ library: string; clip: string; added: boolean; clips: number; bytes: number; sidecar: string | null }> }
  'motion:revealPacks': { args: []; result: void }

  /** My effects (src/main/my-effects): the person's own effects, kept in the app's data for every project. List, read one (for its moving picture), save a project effect or built-in, use one (copied into the project), rename, remove and bring back, its still picture, show the folder, and `.effect` files out and in. */
  'myEffects:list': { args: []; result: MyEffectInfo[] }
  'myEffects:read': { args: [id: string]; result: Result<MyEffectPreview> }
  'myEffects:save': { args: [request: MyEffectSaveRequest]; result: Result<MyEffectSaveResult> }
  'myEffects:use': { args: [id: string]; result: Result<MyEffectUseResult> }
  'myEffects:rename': { args: [id: string, name: string]; result: Result<MyEffectInfo> }
  'myEffects:remove': { args: [id: string]; result: Result<{ token: string }> }
  'myEffects:restore': { args: [token: string]; result: Result<MyEffectInfo> }
  'myEffects:setThumbnail': { args: [id: string, png: Uint8Array]; result: Result<null> }
  'myEffects:reveal': { args: [id?: string | null]; result: void }
  'myEffects:export': { args: [request: MyEffectExportRequest]; result: Result<{ path: string; missing: string[] } | null> }
  'myEffects:import': { args: [request: MyEffectImportRequest]; result: Result<MyEffectImportResult | null> }

  /** Runs a paint script in the isolated paint sandbox (see src/main/pixel/sandbox.ts). */
  'pixel:runScript': { args: [request: PaintRunRequest]; result: PaintRunResult }
  /** A thumbnail cached in the user's app data (main/thumbs.ts): the PNG as base64, or null. The key names exactly what was drawn. */
  'thumbs:read': { args: [kind: 'effects', key: string]; result: string | null }
  /** Keeps a thumbnail (PNG as base64) in the cache; old ones are pruned. */
  'thumbs:write': { args: [kind: 'effects', key: string, base64: string]; result: void }

  /** Optional outside services (per user). The renderer never receives a token back. */
  'connections:getState': { args: []; result: ConnectionsState }
  /** Encrypts and saves a pasted token, then checks it. */
  'connections:setToken': { args: [id: ConnectionId, token: string]; result: Result<ConnectionsState> }
  'connections:check': { args: [id: ConnectionId]; result: ConnectionsState }
  'connections:remove': { args: [id: ConnectionId]; result: ConnectionsState }
  'connections:setOptions': { args: [id: ConnectionId, options: ConnectionOptions]; result: ConnectionsState }
  /** Opens the service's token page or home page in the browser. */
  'connections:openPage': { args: [id: ConnectionId, page: 'token' | 'home']; result: void }
  /** Programs on this computer: look again, pick an installation (file dialog) or go back to automatic, options, pages. */
  'connections:checkProgram': { args: [id: ProgramId]; result: ConnectionsState }
  /** 'pick' opens a file dialog; 'built-in' is Foliage's own copy; { path } one of the installations found. */
  'connections:chooseProgram': { args: [id: ProgramId, how: 'pick' | 'automatic' | 'built-in' | { path: string }]; result: Result<ConnectionsState> }
  /** Foliage's own copy (Blender: the 3D tools): download it (or join the download), cancel, remove. */
  'connections:programBuiltIn': { args: [id: ProgramId, action: 'download' | 'cancel' | 'remove']; result: ConnectionsState }
  'connections:setProgramOptions': { args: [id: ProgramId, options: ProgramOptions]; result: ConnectionsState }
  'connections:openProgramPage': { args: [id: ProgramId, page: 'download' | 'home' | 'license' | 'source']; result: void }

  /**
   * Builds the open project's game code. Without `force`, returns the latest
   * build at once when no code changed since; otherwise waits for a fresh one.
   * Null when no project is open.
   */
  'game:build': { args: [options?: { force?: boolean }]; result: GameBuildInfo | null }
  /** Maps stack traces from a running game (bundle positions) back to project files. */
  'game:mapStacks': { args: [buildId: number, stacks: string[]]; result: MappedStack[] }
  /**
   * Ends the renderer processes of removed game frames (by frame `name`) that
   * stopped responding, e.g. stuck in an endless loop. Chromium would keep them
   * running for seconds and could place the next game frame in them. Resolves
   * once they have exited, with how many were ended.
   */
  'game:endFrames': { args: [names: string[]]; result: number }
  /** The newest type check result of the open project's game code, or null (the editor catching up after opening). */
  'game:types': { args: []; result: GameTypesInfo | null }
  /** Live numbers (main/live-numbers): the values written in a project code file, people's names for them and where they are. */
  'live:scan': { args: [path: string]; result: LiveScan | null }
  /** Writes one live number back into its file (found again by its anchor; refused, with why, when it changed meanwhile). An editor write. */
  /** Lists of positions written in code files, for the editability check (shared/reach.ts). */
  'live:tables': { args: [paths: string[]]; result: NumberTable[] }
  'live:write': { args: [request: LiveWriteRequest]; result: LiveWriteResult }

  /** Export game (src/main/export): the dialog's starting values; null when no project is open. */
  'export:defaults': { args: []; result: ExportDefaults | null }
  /** Exports the open project as a standalone game; progress arrives as `export:progress`. */
  'export:run': { args: [options: ExportOptions]; result: ExportResult }
  /** Preview the most recent web build in a private browser session. */
  'export:preview': { args: [webFolder: string]; result: string | null }
  /** Shows a finished export in the file manager (only paths of exports made in this session). */
  'export:reveal': { args: [path: string]; result: void }

  /** FBX / OBJ / Collada files of the open project converted to .glb through Blender (src/main/blender/converter.ts). */
  'models:conversions': { args: []; result: ModelConversionsState }
  /** Converts one now (`force`: again, even when up to date); resolves when finished. */
  'models:convert': { args: [path: string, options?: { force?: boolean }]; result: ModelConversion }
}

/** Main -> renderer, push events (`webContents.send`). */
export interface IpcEventMap extends ExperimentEventMap {
  'project:fileChanged': FileChangeEvent
  'agent:event': AgentEvent
  'connections:changed': ConnectionsState
  'updates:changed': UpdateState
  'engine-rpc:request': EngineRpcRequest
  /** Main gave up on a request (the turn was stopped, or it timed out): the editor must not apply it if it has not yet. */
  'engine-rpc:cancel': EngineRpcCancel
  /** The window is about to close: flush unsaved work, then send `app:closeReady` (or `app:closeWaiting` while asking the user, and `app:closeCancelled` if they keep working). */
  'app:closeRequested': null
  /** A build of the open project's game code started. */
  'game:buildStarted': { projectPath: string }
  /** A build finished (successfully or not). */
  'game:built': GameBuildInfo
  /** The game code of a successful build was type-checked (possible mistakes for the Console). */
  'game:types': GameTypesInfo
  /**
   * An app-wide shortcut pressed anywhere in the window, including inside the
   * running game's frame, which editor key listeners never see (Mod+K: Find anything;
   * F5, F6, F7, Shift+F5: the play commands).
   */
  'app:shortcut': { command: AppShortcut }
  /** How far an export is (Export game, from the dialog or the AI). */
  'export:progress': ExportProgress
  /** An export started by the AI: write unsaved edits now, then answer `export:flushed` with the id. */
  'export:flushRequest': { id: number }
  /** A model conversion started, finished or failed (or Blender came or went). */
  'models:conversionsChanged': ModelConversionsState
}

/** Renderer -> main, fire and forget (`ipcRenderer.send`). */
export interface IpcSendMap extends ExperimentSendMap {
  'engine-rpc:response': EngineRpcResponse
  'app:closeReady': null
  /** Asking the user about unsaved changes before closing: no flush timeout until they answer. */
  'app:closeWaiting': null
  /** The user cancelled closing: the window stays open. */
  'app:closeCancelled': null
  /** A game is starting or playing (true) or not (false): while it is, the window keeps full speed when covered or minimized. */
  'game:running': boolean
  /** Answer to `export:flushRequest`: the editor's edits are on disk, or `error`: why some are not (the export stops). */
  'export:flushed': { id: number; error?: string }
}

export type IpcInvokeChannel = keyof IpcInvokeMap
export type IpcEventChannel = keyof IpcEventMap
export type IpcSendChannel = keyof IpcSendMap

export const IPC_INVOKE_CHANNELS = [
  ...EXPERIMENT_INVOKE_CHANNELS,
  'app:getInfo',
  'app:pictureArea',
  'updates:getState',
  'updates:check',
  'updates:download',
  'updates:cancel',
  'updates:install',
  'project:listRecent',
  'project:removeRecent',
  'project:pickDirectory',
  'project:getDefaultParentDir',
  'project:create',
  'project:findDemoCopy',
  'project:copyDemo',
  'project:open',
  'project:close',
  'project:getCurrent',
  'project:listFiles',
  'project:readScene',
  'project:readDataFile',
  'project:writeFile',
  'project:writeBytes',
  'song:saveRender',
  'song:recallRender',
  'song:readTrack',
  'song:keepTrack',
  'song:prune',
  'song:playInstrument',
  'song:handSound',
  'song:runProgram',
  'song:package',
  'song:programPart',
  'project:soundUses',
  'project:reveal',
  'project:openInEditor',
  'project:trashFile',
  'project:makeFiles',
  'project:removeFiles',
  'project:pickFilesToImport',
  'project:packages',
  'project:changePackages',
  'project:importFiles',
  'agent:loginClaude',
  'agent:cancelClaudeLogin',
  'agent:openClaudeLogin',
  'agent:claudeLoginCode',
  'agent:logoutCodex',
  'agent:loginCodex',
  'agent:cancelCodexLogin',
  'agent:checkCodexTools',
  'agent:getStatus',
  'agent:send',
  'agent:steer',
  'agent:userEdits',
  'agent:prepareReview',
  'agent:interrupt',
  'agent:respondPermission',
  'agent:disposeThread',
  'agent:history',
  'agent:historyPicture',
  'agent:saveCheckpoint',
  'agent:reviewReply',
  'agent:planRestore',
  'agent:restore',
  'agent:replyFinished',
  'agent:listConversations',
  'agent:readConversation',
  'agent:saveConversation',
  'agent:deleteConversation',
  'agent:replyActions',
  'motion:listPacks',
  'motion:installPack',
  'motion:removePack',
  'motion:readPackFile',
  'motion:useClip',
  'motion:revealPacks',
  'myEffects:list',
  'myEffects:read',
  'myEffects:save',
  'myEffects:use',
  'myEffects:rename',
  'myEffects:remove',
  'myEffects:restore',
  'myEffects:setThumbnail',
  'myEffects:reveal',
  'myEffects:export',
  'myEffects:import',
  'pixel:runScript',
  'thumbs:read',
  'thumbs:write',
  'connections:getState',
  'connections:setToken',
  'connections:check',
  'connections:remove',
  'connections:setOptions',
  'connections:openPage',
  'connections:checkProgram',
  'connections:chooseProgram',
  'connections:programBuiltIn',
  'connections:setProgramOptions',
  'connections:openProgramPage',
  'game:build',
  'game:mapStacks',
  'game:endFrames',
  'game:types',
  'live:scan',
  'live:tables',
  'live:write',
  'export:defaults',
  'export:run',
  'export:preview',
  'export:reveal',
  'models:conversions',
  'models:convert',
] as const satisfies readonly IpcInvokeChannel[]

export const IPC_EVENT_CHANNELS = [
  ...EXPERIMENT_EVENT_CHANNELS,
  'project:fileChanged',
  'agent:event',
  'connections:changed',
  'updates:changed',
  'engine-rpc:request',
  'engine-rpc:cancel',
  'app:closeRequested',
  'game:buildStarted',
  'game:built',
  'game:types',
  'app:shortcut',
  'export:progress',
  'export:flushRequest',
  'models:conversionsChanged',
] as const satisfies readonly IpcEventChannel[]

export const IPC_SEND_CHANNELS = [...EXPERIMENT_SEND_CHANNELS, 'engine-rpc:response', 'app:closeReady', 'app:closeWaiting', 'app:closeCancelled', 'game:running', 'export:flushed'] as const satisfies readonly IpcSendChannel[]

/** The object exposed on `window.bridge` by the preload script. */
export interface IpcBridge {
  invoke<C extends IpcInvokeChannel>(
    channel: C,
    ...args: IpcInvokeMap[C]['args']
  ): Promise<IpcInvokeMap[C]['result']>
  /** Subscribes to a push event. Returns an unsubscribe function. */
  on<C extends IpcEventChannel>(channel: C, listener: (payload: IpcEventMap[C]) => void): () => void
  send<C extends IpcSendChannel>(channel: C, payload: IpcSendMap[C]): void
  /**
   * The path on this computer of a file dropped from the file manager (empty
   * for files that have none, e.g. made in the page). The sandboxed page has
   * no `File.path`; Electron's `webUtils.getPathForFile` provides it.
   */
  pathForFile(file: File): string
}
