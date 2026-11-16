/**
 * One list for Find (Mod+K): commands and how-to answers together. A command
 * whose name starts with what was typed comes first (people who know the
 * name get it at once); otherwise the best answer to the question leads.
 * At most four answers are listed, so the commands stay in view. Pure.
 */
import { paletteStrength, rankPalette, type PaletteEntry } from '@/shell/palette'
import type { HowTo, SceneKind } from './howto'
import { searchHowTos } from './search'

/** An answer must be at least this good to be listed. */
export const ANSWER_MIN = 0.45
export const ANSWERS_SHOWN = 4

export type FindResult<T> = { kind: 'command'; row: T } | { kind: 'answer'; entry: HowTo; score: number }

export function findAll<T extends PaletteEntry>(rows: readonly T[], answers: readonly HowTo[], query: string, mode: SceneKind | null): FindResult<T>[] {
  const commands = rankPalette(rows, query).map((row, at) => {
    const strength = row.disabled ? 0 : paletteStrength(row, query)
    // A name typed from its start beats any answer.
    return { result: { kind: 'command' as const, row }, score: strength + (strength >= 0.9 ? 0.6 : 0), at }
  })
  const hits = searchHowTos(answers, query, { mode, limit: ANSWERS_SHOWN })
    .filter((h) => h.score >= ANSWER_MIN)
    .map((h, at) => ({ result: { kind: 'answer' as const, entry: h.entry, score: h.score }, score: h.score, at: at + 0.5 }))
  return [...commands, ...hits].sort((a, b) => b.score - a.score || a.at - b.at).map((x) => x.result)
}
