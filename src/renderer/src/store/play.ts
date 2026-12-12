/**
 * Play store: the play session (status, console, stats), the latest build of
 * the project's game code and the behaviors that code defines.
 *
 * UI reads this store and calls its actions; the play controller
 * (`@/play`) implements them and keeps the state up to date.
 */
import { create } from 'zustand'
import type { BehaviorInfo } from '@shared/behavior'
import type { PlaySaveOwner } from '../play/saved-progress'
import type { BuildResult, ConsoleEntry, GameSnapshot, GameStats, PlayStatus, SnapshotReading, SyntheticInput } from '@shared/play'

export type BuildStatus =
  /** No project open, or nothing built yet. */
  | 'idle'
  | 'building'
  | 'ok'
  | 'failed'

export interface PlayStartResult {
  ok: boolean
  /** Why the game did not start (build errors, no scene open, ...). */
  error?: string
}

export interface PlayState {
  status: PlayStatus
  /** Project-relative path of the scene being played; null when stopped. */
  scene: string | null
  buildStatus: BuildStatus
  /** Result of the most recent build, successful or not. */
  build: BuildResult | null
  /**
   * Behaviors defined by the project's code, from the last build that
   * evaluated successfully. Kept (stale) while a newer build is failing.
   */
  behaviors: BehaviorInfo[]
  /** False until the first behavior list for the open project has arrived. */
  behaviorsLoaded: boolean
  /** Oldest first. Capped; older entries are dropped. */
  console: ConsoleEntry[]
  /** Errors and warnings currently in `console`. */
  errorCount: number
  warningCount: number
  stats: GameStats | null
  /** True while the game has captured the mouse (Esc releases it). */
  pointerLocked: boolean

  /**
   * Saves pending edits, builds if needed and starts the open scene. Resolves once it is running or has failed.
   * `by`: who plays (default the person; Claude's play tests keep saved progress of their own).
   */
  start(by?: PlaySaveOwner): Promise<PlayStartResult>
  stop(): void
  /** Stops and starts again from the saved scene (`by` as for start). */
  restart(by?: PlaySaveOwner): Promise<PlayStartResult>
  pause(): void
  resume(): void
  /** While paused: advance one step. */
  step(): void
  clearConsole(): void
  /** Injects input into the running game (agent play-testing). */
  sendInput(events: SyntheticInput[]): void
  /** Asks the running game for its current state. Resolves null when not playing or on timeout. */
  snapshot(watch?: string[], reading?: SnapshotReading): Promise<GameSnapshot | null>
}

/** The actions, implemented by the play controller (`@/play`). */
export type PlayActions = Pick<
  PlayState,
  'start' | 'stop' | 'restart' | 'pause' | 'resume' | 'step' | 'clearConsole' | 'sendInput' | 'snapshot'
>

const notReady = (): PlayStartResult => ({ ok: false, error: 'Play mode is not available yet.' })
let controller: PlayActions | null = null

/** Connects the play controller to the store's actions. Pass null to disconnect. */
export function bindPlayController(actions: PlayActions | null): void {
  controller = actions
}

export const usePlayStore = create<PlayState>(() => ({
  status: 'stopped',
  scene: null,
  buildStatus: 'idle',
  build: null,
  behaviors: [],
  behaviorsLoaded: false,
  console: [],
  errorCount: 0,
  warningCount: 0,
  stats: null,
  pointerLocked: false,

  start: (by) => controller?.start(by) ?? Promise.resolve(notReady()),
  stop: () => controller?.stop(),
  restart: (by) => controller?.restart(by) ?? Promise.resolve(notReady()),
  pause: () => controller?.pause(),
  resume: () => controller?.resume(),
  step: () => controller?.step(),
  clearConsole: () => controller?.clearConsole(),
  sendInput: (events) => controller?.sendInput(events),
  snapshot: (watch, reading) => controller?.snapshot(watch, reading) ?? Promise.resolve(null),
}))

/** Non-React access to the play store. */
export const playStore = usePlayStore

export const selectIsPlaying = (state: PlayState): boolean => state.status !== 'stopped'

/** Looks up a behavior by name in the current list. */
export function findBehavior(behaviors: readonly BehaviorInfo[], name: string): BehaviorInfo | undefined {
  return behaviors.find((behavior) => behavior.name === name)
}
