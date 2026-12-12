/** Types of scripts/bench-score.mjs (the A/B live benchmark's pure parts). */

export interface UsageTotals { input: number; output: number; cost: number }
export interface BenchTool { name: string; title: string; inputChars: number; ok: boolean | null; error?: string }
export interface BenchTurn {
  outcome: 'completed' | 'interrupted' | 'error' | 'timeout' | 'refused'
  error: string | null
  wallMs: number
  usage: { inputTokens: number; outputTokens: number; costUsd: number | null; durationMs: number; turns?: number } | null
  tools: BenchTool[]
  textChars: number
  inputChars: number
  permissionRequests: number
  model: string | null
  sessionId: string | null
  totals: UsageTotals | null
}
export function resultTotals(result: unknown): UsageTotals
export function summarizeStreamJson(input: string | readonly string[], previous?: UsageTotals): BenchTurn
export interface TurnNumbers {
  outcome: string
  error: string | null
  wallMs: number | null
  modelRequests: number | null
  toolCalls: number
  toolErrors: number
  toolErrorList: string[]
  inputTokens: number | null
  outputTokens: number | null
  costUsd: number | null
  charsWritten: number | null
  permissionRequests: number
  model: string | null
  byTool: [string, number][]
}
export function turnNumbers(turn: Partial<BenchTurn> | null | undefined): TurnNumbers

export interface SceneHandEdit {
  id: string
  kind: 'move' | 'param' | 'rotate' | 'resize' | 'recolor' | 'environment'
  label: string
  /** null: the scene itself (environment). */
  entity: string | null
  entityName: string | null
  path: string[]
  before: unknown
  value: unknown
  applied?: boolean
  ms?: number
  error?: string
}
export function planSceneHandEdits(doc: unknown): SceneHandEdit[]
export function sceneValueAt(doc: unknown, edit: Pick<SceneHandEdit, 'entity' | 'path'>): { missing: true } | { missing?: undefined; value: unknown }
export function sameValue(a: unknown, b: unknown): boolean
export function applySceneHandEdits(store: { getState(): any }, edits: readonly SceneHandEdit[], valueAt: typeof sceneValueAt, same: typeof sameValue): Promise<(SceneHandEdit & { applied: boolean; ms: number })[]>

export interface SurvivalDetail { id: string; kind: string; label: string; survived: boolean; expected: unknown; now: unknown }
export interface Survival { checked: number; survived: number; lost: string[]; details: SurvivalDetail[] }
export function checkSceneSurvival(edits: readonly SceneHandEdit[] | null | undefined, doc: unknown): Survival

/** Page code of the Foliage arm's dev:eval steps. */
export const FOLIAGE_PAGE_CODE: { hand: string; readScene: string; undo: string }

export interface SourceFile { path: string; text: string }
export interface CodeTunable { file: string; index: number; end: number; text: string; line: number; lineText: string; kind: string; name?: string; value?: number; nums?: number[]; hex?: string; style?: string }
export function findCodeTunables(files: readonly SourceFile[]): CodeTunable[]
export interface CodeHandEdit {
  id: string
  kind: 'move' | 'param' | 'resize' | 'recolor' | 'number'
  label: string
  file: string
  line: number
  index: number
  find: string
  replace: string
  check: { pattern: string; flags: string }
  applied?: boolean
  error?: string
}
export function planCodeHandEdits(files: readonly SourceFile[]): CodeHandEdit[]
export function applyCodeHandEdits(files: readonly SourceFile[], edits: readonly CodeHandEdit[]): { files: SourceFile[]; edits: (CodeHandEdit & { applied: boolean })[] }
export function checkCodeSurvival(edits: readonly CodeHandEdit[] | null | undefined, files: readonly SourceFile[] | null | undefined): Survival

export interface WebPlayResult {
  loaded: boolean
  error?: string | null
  errors: string[]
  hook?: { before: Record<string, number> | null; after: Record<string, number> | null } | null
  pixels?: { idle: number; input: number } | null
}
export interface WebPlayOutcome { pass: boolean; plays: boolean; runtimeErrors: number; playerFound: boolean; playerMoved: boolean; method: 'hook' | 'pixels' | 'none'; failures: string[] }
export function webPlayOutcome(build: { ok: boolean; error?: string | null } | null | undefined, play: WebPlayResult | null | undefined): WebPlayOutcome

/** One session's record (live-bench.mjs); loosely typed: both arms fill it. */
export interface BenchRun {
  arm: string
  prompt: string
  run: number
  build: Partial<TurnNumbers> | null
  followUp?: Partial<TurnNumbers> | null
  /** Files the follow-up changed (0: nothing, so its undo tests nothing); null or absent when unknown. */
  followUpFiles?: number | null
  buildPlay?: { plays: boolean; pass: boolean; failures: string[] } | null
  handEdits?: { planned: number; applied: number; list: { id: string; kind: string; label: string; applied?: boolean; ms?: number; error?: string }[] }
  survival?: Survival | null
  play?: { plays: boolean; pass: boolean; failures: string[] } | null
  undo?: { ok: boolean; error?: string | null; survival?: Survival | null; play?: { plays: boolean } | null; /** Files not as they were before the follow-up after the undo (null: not compared). */ leftovers?: string[] | null; leftoversError?: string | null } | null
  pictures?: string[]
  errors?: string[]
}
export function median(values: readonly number[]): number | null
/** Said for a run whose follow-up left every file as it was. */
export const FOLLOW_UP_UNCHANGED: string
/** Files that differ between two snapshots (path -> text): changed, added or removed. */
export function changedFileCount(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): number
/** Files the Foliage follow-up changed, from the undo's plan; null when unknown. */
export function undoPlanFileCount(undoResult: { ok: boolean; files?: { revert?: number; remove?: number; recreate?: number; conflicts?: number; kept?: number } | null; error?: string } | null | undefined): number | null
export function followUpChangedNothing(run: BenchRun): boolean
export function undoTested(run: BenchRun): boolean
export const UNDO_INCOMPLETE: string
/** Files that differ between the project before the follow-up and after its undo, sorted. */
export function undoLeftovers(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, ignore?: readonly string[] | ((path: string) => boolean)): string[]
/** true: put back exactly; false: files differ; null: not compared (or the undo tested nothing). */
export function undoComplete(run: BenchRun): boolean | null
/** A tested undo not known to be complete: a hard failure. */
export function undoIncomplete(run: BenchRun): boolean
export function keptAllHandEdits(run: BenchRun): boolean
export function lostHandEdits(run: BenchRun): number
export interface ArmSummary {
  runs: number
  buildMinutesMedian: number
  followUpMinutesMedian: number
  modelRequestsMean: number | null
  toolCallsMean: number | null
  toolErrors: number
  tokens: number | null
  costUsd: number | null
  playsAfterBuild: number
  plays: number
  checksPassed: number
  handApplied: number
  handSurvived: number
  keptAll: number
  lost: number
  undoRuns: number
  playsAfterUndo: number
  /** Tested undos that left files different, failed, or were not compared (hard fail). */
  undoIncomplete: number
  /** Of those, the ones not compared at all. */
  undoUnchecked: number
  /** Follow-ups that changed no files (their undo is not counted). */
  followUpsUnchanged: number
  models: string[]
  errors: number
}
export function summarizeArm(runs: readonly BenchRun[]): ArmSummary
export interface Comparison { prompts: { id: string; foliage: ArmSummary; plain: ArmSummary }[]; overall: { foliage: ArmSummary; plain: ArmSummary } }
export function compareArms(runs: readonly BenchRun[]): Comparison
export interface Criterion { id: 'speed' | 'survival' | 'no-loss' | 'undo-complete' | 'model'; criterion: string; pass: boolean | null; detail: string }
export function judgeCriteria(comparison: Comparison): Criterion[]

export function plainSessionSettings(enabledPlugins?: readonly string[]): Record<string, unknown>
export const PLAIN_ALLOWED_COMMANDS: string[]
export function plainClaudeArgs(options: { text: string; model?: string | null; permission?: 'edits' | 'full'; resume?: string | null; settings?: Record<string, unknown> }): string[]

export interface PlannedRun { arm: string; prompt: string; run: number }
export function splitTrials(plan: readonly PlannedRun[], records: readonly BenchRun[]): { complete: BenchRun[]; pending: PlannedRun[] }
export function quotaFailure(record: BenchRun): boolean
export function buildPlan(prompts: readonly { id: string }[], options?: { runs?: number; arms?: readonly string[] }): PlannedRun[]
type Range = [number, number, number]
export const COST_MODEL: {
  build: { minutes: Range; inputTokens: Range; outputTokens: Range; usd: Range }
  followUp: { minutes: Range; inputTokens: Range; outputTokens: Range; usd: Range }
  overheadMinutes: Record<string, number>
}
export function estimateCost(plan: readonly PlannedRun[], model?: typeof COST_MODEL): { runs: number; realTurns: number; minutes: Range; inputTokens: Range; outputTokens: Range; usd: Range }
export function renderReport(input: { when: string; model: string; runs: readonly BenchRun[]; comparison: Comparison; criteria: readonly Criterion[]; notes?: readonly string[] }): string
/** The scripted hand edits of one run, in arm-neutral words for blind reviewers (applied edits only). */
export function describeHandEditsForReview(list: Array<{ kind?: string; label?: string; applied?: boolean }> | undefined | null): string[]
