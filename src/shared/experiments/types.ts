/**
 * Experiments ("Try it separately"): a conversation works in a copy of the
 * game kept out of sight (docs/design/2026-12-10-experiments.md). Contracts
 * between main (src/main/experiments) and the panel (store/experiments.ts).
 */
import type { AgentRestoreRequest } from '../agent'
import type { Result } from '../project'
import type { MergePart, PartChoice } from './merge'

export interface ExperimentInfo {
  id: string
  /** Its name in the switch ("Night version"). */
  name: string
  /** The game it is an experiment of. */
  home: string
  /** The copy: where its conversations work. */
  dir: string
  createdAt: number
  /** Created from project history. Restoring files is a local action by default. */
  fromHistory?: boolean
  /** This copy backs out one reply. Choose the changes to undo explicitly. */
  reversedReply?: boolean
  /** Its conversations (the first one started it). */
  threads: string[]
  /** The last time parts of it were brought into the game, and how many. */
  broughtIn: { at: number; parts: number; before: string; after: string | null } | null
}

export interface ExperimentChanges {
  revision: string
  parts: MergePart[]
  /** Files too large to compare or read (listed, left as they are). */
  skipped: string[]
}

export interface BringInResult {
  /** Files written in the game. */
  written: string[]
  /** Restore point of the game before (the undo) and after. */
  before: string
  after: string | null
}

export type ExperimentSide = 'base' | 'experiment' | 'mine'

export interface ExperimentInvokeMap {
  'experiments:list': { args: [home: string]; result: ExperimentInfo[] }
  /** Makes the copy (the editor saved first). */
  'experiments:create': { args: [request: { home: string; name: string; threads: string[]; fromVersion?: string; fromReply?: AgentRestoreRequest }]; result: Result<ExperimentInfo> }
  'experiments:update': { args: [id: string, patch: { name?: string; threads?: string[] }]; result: Result<ExperimentInfo> }
  /** Throws it away: the copy goes to the system trash. */
  'experiments:discard': { args: [id: string]; result: Result<null> }
  'experiments:changes': { args: [id: string]; result: Result<ExperimentChanges> }
  /** A file of one side, for showing: a picture as a data URL, a text as it is (null: none, or too big). */
  'experiments:file': { args: [id: string, side: ExperimentSide, path: string]; result: string | null }
  'experiments:bringIn': { args: [id: string, choices: Record<string, PartChoice>, revision: string]; result: Result<BringInResult> }
  'experiments:undoBringIn': { args: [id: string]; result: Result<{ restored: string[] }> }
  /** Before the window shows `dir`: the hidden editor that has it saves and lets it go. */
  'experiments:release': { args: [dir: string]; result: Result<null> }
  /** The window shows `dir` now (null: nothing): engine calls for it come here again. */
  'experiments:shown': { args: [dir: string | null]; result: void }
  /** Saves what the hidden editor of `dir` still holds (before a message, after a reply). */
  'experiments:flush': { args: [dir: string]; result: Result<null> }
  /** Files the editors wrote for a reply (stamped with it), wherever its project was open. */
  'experiments:replyWrites': { args: [turnId: string]; result: string[] }
  /** Hidden editors at work: for the status and for measuring. */
  'experiments:hosts': { args: []; result: { dir: string; pid: number; memoryMB: number; busy: boolean }[] }
}

/** What the main process asks a hidden editor's page to do (host mode only). */
export type HostCommand =
  | { id: number; type: 'open'; path: string; scene?: string | null }
  | { id: number; type: 'close' }
  | { id: number; type: 'flush' }
export interface HostReply { id: number; ok: boolean; error?: string; scene?: string | null }

export interface ExperimentEventMap {
  'host:command': HostCommand
  /** An experiment changed (made, renamed, thrown away) or a hidden editor started or stopped. */
  'experiments:changed': { home: string }
}
export interface ExperimentSendMap {
  'host:reply': HostReply
}

export const EXPERIMENT_INVOKE_CHANNELS = [
  'experiments:list', 'experiments:create', 'experiments:update', 'experiments:discard', 'experiments:changes', 'experiments:file',
  'experiments:bringIn', 'experiments:undoBringIn', 'experiments:release', 'experiments:shown', 'experiments:flush',
  'experiments:replyWrites', 'experiments:hosts',
] as const satisfies readonly (keyof ExperimentInvokeMap)[]
export const EXPERIMENT_EVENT_CHANNELS = ['host:command', 'experiments:changed'] as const satisfies readonly (keyof ExperimentEventMap)[]
export const EXPERIMENT_SEND_CHANNELS = ['host:reply'] as const satisfies readonly (keyof ExperimentSendMap)[]
