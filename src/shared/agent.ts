/**
 * Provider-agnostic contract between the agent host (main process) and the
 * agent UI (renderer). Claude Code is the first provider; Codex plugs into the
 * same shapes later.
 *
 * The host drives the user's own locally installed coding agent. The engine
 * never handles credentials: authentication stays with that installation.
 */
import type { AgentConnectionNotice } from './connections'

export const AGENT_PROVIDERS = ['claude', 'codex'] as const
export type AgentProviderId = (typeof AGENT_PROVIDERS)[number]

export interface AgentModelOption {
  /** Value to send back as `AgentSendRequest.model`. */
  id: string
  label: string
  description: string | null
}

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
  /** The user's latest undo steps, newest last (at most 5): what they just did. */
  recent?: string[]
  /** Errors in the console now. */
  consoleErrors?: number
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
  context: AgentEditorContext | null
}

export type AgentToolKind = 'read' | 'edit' | 'command' | 'search' | 'web' | 'engine' | 'task' | 'other'

export interface AgentUsage {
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
}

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
  | { type: 'session'; sessionId: string; model: string | null }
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
  | {
      type: 'turn-finished'
      turnId: string
      outcome: 'completed' | 'interrupted' | 'error'
      /** Present when outcome is "error". */
      error: string | null
      usage: AgentUsage | null
    }
)

export type AgentEventType = AgentEvent['type']
