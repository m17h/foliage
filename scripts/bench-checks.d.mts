/** Types of scripts/bench-checks.mjs (structured live-benchmark checks). */
import type { GamePlayReport, GameStateReport } from '../src/shared/engine-rpc'
import type { SnapshotEntity } from '../src/shared/play'

export function findPlayer(entities: readonly SnapshotEntity[]): SnapshotEntity | null
export function runtimeErrors(reports: readonly (GameStateReport | null | undefined)[]): number
export interface PlayOutcome {
  pass: boolean
  plays: boolean
  runtimeErrors: number
  buildErrors: number
  playerFound: boolean
  playerMoved: boolean
  /** null unless expect is "chase". */
  enemyCloser: boolean | null
  failures: string[]
}
export function playOutcome(start: GamePlayReport | null | undefined, after: GameStateReport | null | undefined, expect?: 'move' | 'chase'): PlayOutcome
