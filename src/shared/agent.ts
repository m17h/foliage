/**
 * Provider-agnostic contract between the agent host (main process) and the
 * agent UI (renderer). Claude Code is the first provider; Codex plugs into the
 * same shapes later.
 *
 * The host drives the user's own locally installed coding agent. The engine
 * never handles credentials: authentication stays with that installation.
 */
import type { AgentTag } from './agent-tags'
import type { AgentConnectionNotice } from './connections'
import type { PixelScope } from './pixel/protect'

export const AGENT_PROVIDERS = ['claude', 'codex'] as const
export type AgentProviderId = (typeof AGENT_PROVIDERS)[number]

export interface AgentModelOption {
  /** Value to send back as `AgentSendRequest.model`. */
  id: string
  label: string
  description: string | null
  /** Reasoning levels the model takes; null: it has none. Omitted: not known yet (every level is offered). */
  efforts?: AgentEffort[] | null
}

/** How much the model thinks before and while it works (Claude Code's effort levels), least first. */
export const AGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type AgentEffort = (typeof AGENT_EFFORTS)[number]

export interface AgentProviderStatus {
  id: AgentProviderId
  /** Human readable name, e.g. "Claude Code". */
  label: string
  /** True when the provider is implemented in this build of the engine. */
  supported: boolean
  /** True when a usable local installation was found. */
  installed: boolean
  executablePath: string | null
  version: string | null
  /** null = could not be determined. */
  authenticated: boolean | null
  /** Short user-presentable explanation when something is wrong. */
  problem: string | null
  /** Models the user can pick. Empty when unknown; the provider default is always available. */
  models: AgentModelOption[]
}

/**
 * How much the agent may do without asking.
 * - ask: every file edit and command needs approval.
 * - accept-edits: file edits inside the project are automatic, commands ask.
 * - auto: nothing asks.
 * Engine tools (scene/viewport) never ask.
 */
export const AGENT_PERMISSION_MODES = ['ask', 'accept-edits', 'auto'] as const
export type AgentPermissionMode = (typeof AGENT_PERMISSION_MODES)[number]

/** Editor state attached to a message so the agent knows what the user sees. */
export interface AgentEditorContext {
  /** Project-relative path of the open scene. */
  scenePath: string | null
  selection: { id: string; name: string }[]
  /** The plan board the user is looking at (Plan screen open) or has cards selected on; omitted otherwise. */
  board?: AgentBoardContext | null
  /** The pixel art document open in the Pixel Studio; omitted otherwise. */
  pixel?: AgentPixelContext | null
  /** The layered character open in the character editor; omitted otherwise. */
  character?: AgentCharacterContext | null
  /** The screen in front when it is not the world (plan, controls, pixel, character, sprites, bake). */
  screen?: string
  /** Play state when not stopped (playing, paused, starting). */
  play?: string
  /** While the user has the game paused to change it: what they picked there. Omitted otherwise. */
  pausedGame?: AgentPausedGameContext
  /** The user's latest undo steps, newest last (at most 5): what they just did. */
  recent?: string[]
  /** Errors in the console now. */
  consoleErrors?: number
  /** Replies of this conversation the user undid (or brought back) since the last message: the files are as listed now. */
  undone?: AgentUndoNote[]
  /**
   * What the user changed by hand since this conversation's last message, one
   * line per object or document (store/hand-edits.ts; at most 25 lines).
   * Omitted when nothing changed, and with a conversation's first message.
   */
  handEdits?: string[]
  /**
   * The user's limit for this reply in pixel art ("Claude may change: frames 4–11 · area … · layer …"):
   * the editor refuses Claude's pixel changes outside it until the reply ends. Omitted when there is none.
   */
  pixelLimit?: PixelScope | null
}

/** The paused game the user is changing (BUILD-PLAN 4g; docs/design/2026-12-08-pause-edit.md §7). */
export interface AgentPausedGameContext {
  /** The scene the game plays. */
  scene: string
  /** Selected objects of the scene (at most 20): where they are in the game when that differs from where they start. */
  selected?: { id: string; name: string; at?: [number, number, number]; startsAt?: [number, number, number] }[]
  /** A selected object the game made while running (not in the scene file), and what made it. */
  spawned?: { id: string; name: string; madeBy: string }
  /** A selected piece of the game's own UI: its setting (`param`), UI document and node, or the code that made it. */
  ui?: { label: string; param?: string; doc?: string; node?: string; madeBy?: string }
}

/** Who made a change: the reply (its turn id) and the action within it (an engine call, a file tool or command). */
export interface EditOrigin {
  reply: string
  action: string
}

/** The user undid one of Claude's replies (`brought back`: redid it) with "Undo Claude's changes". */
export interface AgentUndoNote {
  /** The reply's number in the conversation (1 = first). */
  reply: number
  action: 'undone' | 'brought back'
  /** Files put back (at most 40 listed; `more` counts the rest). */
  files: string[]
  more?: number
}

export interface AgentPixelContext {
  /** Project-relative path of the `*.pixel.json` document. */
  path: string
  size: [number, number]
  /** Frame on the canvas (from 0) and how many frames there are. */
  frame: number
  frames: number
  /** Layer being drawn on. */
  layer: { id: string; name: string } | null
  /** Frames selected in the timeline, when more than one. */
  selectedFrames?: number[]
  /** Bounds of the selected pixels, when something is selected. */
  selection?: { x: number; y: number; w: number; h: number }
  /** Animation the current frame belongs to. */
  animation?: string
  /** What the user approved (Claude can't change it): approved animations by name, and every approved frame. */
  approved?: { animations: string[]; frames: number[] }
  /** Layers the user locked (Claude can't change or unlock them), by name. */
  lockedByUser?: string[]
}

export interface AgentCharacterContext {
  /** Project-relative path of the `*.rig.json` file. */
  path: string
  /** "rest" while the rest pose is being edited, "animate" while animating. */
  mode: 'rest' | 'animate'
  /** Animation shown and the entry edits go to (e.g. "walk@up"), when animating. */
  animation?: string
  /** Frame shown (from 0) and the animation's length. */
  frame?: number
  frames?: number
  /** Facing shown, for characters with facings. */
  facing?: string
  /** Selected parts (at most 30). */
  parts?: string[]
  /** Frames of selected keys (first, last), when keys are selected in the timeline. */
  frameRange?: [number, number]
}

export interface AgentBoardContext {
  /** Project-relative path of the board file. */
  path: string
  title: string
  /** True while the Plan screen shows this board. */
  open: boolean
  /** Selected cards (at most 50). */
  cards: { id: string; title: string; status: string }[]
}

export interface AgentSendRequest {
  /** Conversation id chosen by the renderer. A new id starts a new session. */
  threadId: string
  provider: AgentProviderId
  text: string
  permissionMode: AgentPermissionMode
  /** Provider model id/alias; null uses the provider default. */
  model: string | null
  /** Reasoning level; null or omitted: the user's Claude Code default. */
  effort?: AgentEffort | null
  /** The conversation's name, for the others (main/agent/conversations.ts). */
  title?: string
  /** Foliage's own check of conversations that changed the same things (shared/agent-review.ts), not a message of the user's. */
  review?: boolean
  /** A conversation kept from an earlier run of the app: the provider session to go on with. */
  resume?: AgentResume | null
  /** It works in this experiment's copy of the game (shared/experiments), not in the game itself. */
  experiment?: string | null
  context: AgentEditorContext | null
  /** What the user tagged in the message (shared/agent-tags.ts). */
  tags?: AgentTag[]
}

export interface AgentResume {
  sessionId: string
  /** Codex: the tools it was started with (the `session` event's). With other tools now, a new session starts, told `recap`. */
  tools?: string
  recap?: string | null
  /** The session's totals when it was last used (its next result counts them again). */
  totals?: AgentSessionTotals | null
}
/** Both counts are already part of input. Older conversations lack this breakdown. */
interface InputCache {
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
}
export interface AgentSessionTotals extends InputCache { input: number; output: number; cost: number }

/** Only show or carry forward a complete, consistent split. Missing data is not zero usage. */
export function inputCache(input: number, read: unknown, created: unknown): InputCache {
  if (typeof read !== 'number' || !Number.isSafeInteger(read) || read < 0 ||
    typeof created !== 'number' || !Number.isSafeInteger(created) || created < 0 ||
    !Number.isSafeInteger(input) || read + created > input) return {}
  return { cacheReadInputTokens: read, cacheCreationInputTokens: created }
}

/** A message for the reply in progress: Claude reads it at its next step and goes on with it. */
export interface AgentSteerRequest {
  threadId: string
  /** The message's id (a UUID): `steer` events say what became of it. */
  id: string
  text: string
  context: AgentEditorContext | null
  tags?: AgentTag[]
}

/** A conversation kept with the project (main/agent/conversation-store.ts), as listed. */
export interface AgentConversationInfo {
  id: string
  title: string
  /** When it last changed (ms since 1970). */
  updatedAt: number
  /** Shown as a tab. */
  open: boolean
  /** The start of the last thing said in it. */
  preview: string
}
/** The whole conversation; `data` is the chat panel's own (store/agent-persist.ts). */
export interface AgentConversationRecord extends AgentConversationInfo {
  data: unknown
}

export type AgentToolKind = 'read' | 'edit' | 'command' | 'search' | 'web' | 'engine' | 'task' | 'other'

export interface CodexCompatibility {
  tools: number
  inheritedInstructions: boolean
}

export interface AgentUsage extends InputCache {
  /** Total across the reply's requests, including cache reads and cache creation. */
  inputTokens: number
  outputTokens: number
  /** Null when the provider does not report it. */
  costUsd: number | null
  durationMs: number
  /** Model requests in the turn (the SDK's num_turns), when reported. */
  turns?: number
}

/**
 * Putting files back from a restore point (main/agent/checkpoints.ts). The
 * files that differ between checkpoints `from` and `to` (`to` null: as they
 * are now) are restored as they are in `target`. Undoing a reply: target =
 * from = before it, to = expected = after it. Bringing it back: target = the
 * checkpoint saved by the undo, from/to as before, expected = before.
 */
export interface AgentRestoreRequest {
  target: string
  from: string
  to: string | null
  /** How those files should be now; ones that differ were changed again since (listed in `laterEdits`). */
  expected: string | null
  /**
   * The reply (its turn id): only the files Claude changed in it are restored,
   * plus the conflicts listed in `include`. Without it, every file that changed.
   */
  reply?: string | null
  /** Conflicts (see `AgentRestorePlan.conflicts`) the user chose to restore too. */
  include?: string[]
  /** Bringing back an undone reply: `redo` restores exactly the files the undo put back. */
  redo?: boolean
  /**
   * The files as the user saw them in the preview (`AgentRestorePlan.seen`).
   * When any differs now, nothing is written and the new plan comes back to review.
   */
  seen?: Record<string, string | null> | null
  /** The reply was made in this experiment's copy: its restore points are there. */
  experiment?: string | null
}

/** A file both Claude and someone else changed during a reply: restored only if the user chooses. */
export interface AgentRestoreConflict {
  path: string
  /**
   * both: the user changed it in the editor too (restoring undoes their edit as well);
   * unknown: changed during the reply, but nothing of Claude's is known to have changed it (another program, a background job);
   * unsure: the editor saved it during the reply, and it is not known for whom;
   * conversation: another conversation that worked at the same time changed it too.
   */
  reason: 'both' | 'unknown' | 'unsure' | 'conversation'
  /** What restoring it would do; null when it is already as it was. */
  change: 'revert' | 'recreate' | 'remove' | null
  /** Changed again since the reply. */
  later: boolean
}

/** What a restore does, by project-relative path. */
export interface AgentRestorePlan {
  /** Changed files that go back to how they were. */
  revert: string[]
  /** Deleted files that come back. */
  recreate: string[]
  /** New files that are removed. */
  remove: string[]
  /** Files (among the above) changed again since: those later changes are undone too. */
  laterEdits: string[]
  /** Files that can't be put back (too large to keep a copy of, or in the way). */
  unavailable: string[]
  /** Files others changed too: not in the lists above, restored only when chosen (`AgentRestoreRequest.include`). */
  conflicts: AgentRestoreConflict[]
  /** Files changed during the reply only by the user, or only by another conversation: left as they are. */
  kept: string[]
  /** How every file this plan covers is now (content hash; null: missing): the confirmation is bound to it. */
  seen: Record<string, string | null>
}

/** What a restore did. `stale`: the files changed since the preview; nothing was written, `plan` is the new one. */
export type AgentRestoreOutcome =
  | { stale: true; plan: AgentRestorePlan }
  | { stale: false; plan: AgentRestorePlan; savedAs: string; failed: string[]; restored: string[] }

/** What the editor did during a reply, reported when it ends (store/turn-edits.ts). */
export interface AgentReplyReport {
  turnId: string
  /** Documents changed through engine tools (project-relative); null: not known (the editor did not follow the reply). */
  ai: string[] | null
  /** Documents the user changed by hand meanwhile. */
  user: string[]
  /** Documents other conversations' engine calls changed meanwhile. */
  others?: string[]
  /** Documents each of Claude's engine calls changed (action id: paths), from the stamps on the editor's history steps. */
  actions?: Record<string, string[]>
}

/** One thing Claude did in a reply (main/agent/reply-ledger.ts). */
export interface ReplyAction {
  /** Unique in the reply: the engine call's operation id, or the tool use id of a file tool or command. */
  id: string
  /** engine: a call into the editor; file: Write / Edit / MultiEdit; command: a shell command; tool: Blender or a connected service. */
  kind: 'engine' | 'file' | 'command' | 'tool'
  /** The engine method or the tool's name. */
  tool: string
  /** A short description (the command, the file, the object's name). */
  summary: string
  /** Project files it changed (project-relative). */
  files: string[]
  /** Scene objects it named (ids). */
  objects: string[]
  /** When it started (ms since 1970). */
  at: number
}

/** stopped: the reply ended or was stopped first. */
export type AgentSubAgentState = 'working' | 'done' | 'failed' | 'stopped'

export type AgentPermissionDecision = 'allow' | 'allow-always' | 'deny'

export interface AgentPermissionResponse {
  requestId: string
  decision: AgentPermissionDecision
  /** Optional note passed to the agent when denying. */
  message?: string
}

/**
 * Stream of events for one thread. Within a turn, text/thinking deltas with
 * the same `blockId` belong to the same block and arrive in order; a new
 * `blockId` starts a new block. Tool calls are separate blocks, ordered by
 * the arrival of their `tool-started` event.
 */
export type AgentEvent = { threadId: string } & (
  | { type: 'turn-started'; turnId: string }
  /**
   * The project was saved before the turn worked on it (a restore point for
   * "Undo Claude's changes"). `checkpointId` is null when that failed (`error`).
   */
  | { type: 'checkpoint'; turnId: string; checkpointId: string | null; error: string | null }
  /** The provider session backing this thread was created or resumed. */
  | { type: 'session'; sessionId: string; model: string | null; /** Codex: which tools it has (AgentResume). */ tools?: string }
  | { type: 'text-delta'; blockId: string; text: string }
  | { type: 'thinking-delta'; blockId: string; text: string }
  | {
      type: 'tool-started'
      toolCallId: string
      /** Raw provider tool name, e.g. "Edit" or "mcp__engine__create_entity". */
      name: string
      kind: AgentToolKind
      /** Short human readable summary, e.g. "Edit scenes/main.scene.json". */
      title: string
      input: unknown
    }
  | {
      type: 'tool-finished'
      toolCallId: string
      ok: boolean
      /** Plain-text output, truncated by the host to a reasonable size. */
      output: string
    }
  /**
   * A sub-agent the reply started: sent when it starts and when it ends (`id` stays).
   * Its own steps are not reported. One may go on again after it ended.
   */
  | { type: 'sub-agent'; id: string; title: string; state: AgentSubAgentState }
  | {
      type: 'permission-request'
      requestId: string
      toolCallId: string | null
      name: string
      kind: AgentToolKind
      title: string
      input: unknown
      /** Present when the call goes to a connected outside service (e.g. it may spend PixelLab credits). */
      connection?: AgentConnectionNotice
    }
  | { type: 'permission-resolved'; requestId: string; decision: AgentPermissionDecision }
  /**
   * A message sent into the reply (`AgentSteerRequest.id`): `read` once Claude has it,
   * `missed` when the reply ended first (it was never read).
   */
  | { type: 'steer'; id: string; state: 'read' | 'missed' }
  /** Another conversation handed this to the reply in progress (the `other_conversations` tool). */
  | { type: 'relay'; id: string; from: { id: string; title: string }; text: string }
  /**
   * Conversations working at the same time changed the same things: sent to each of them, and
   * again when another one joins or more things are shared (`group` stays). They are checked
   * together once all are done.
   */
  | { type: 'together'; group: string; members: { id: string; title: string }[]; things: string[] }
  /** Something the user must know about the reply (a lock check that could not be done...), shown in the chat. */
  | { type: 'notice'; tone: 'error' | 'info'; text: string }
  | {
      type: 'turn-finished'
      turnId: string
      outcome: 'completed' | 'interrupted' | 'error'
      /** Present when outcome is "error". */
      error: string | null
      usage: AgentUsage | null
      /** The session's running totals (kept to go on with it after a restart: `AgentResume`). */
      totals?: AgentSessionTotals
    }
)

export type AgentEventType = AgentEvent['type']
