/**
 * Search for the command palette (Mod+K): every command, every thing the Add
 * menu can make and every screen, found by any word of its name, by words
 * people use for it ("collider" finds Collision), or by where it lives.
 * Pure, so it is tested without a window.
 */

export interface PaletteEntry {
  id: string
  label: string
  /** Where it also lives in the interface, e.g. "File menu" (taught on every row). */
  where: string
  /** Other words that should find it (technical names, synonyms). */
  keywords?: string
  shortcut?: string
  disabled?: boolean
}

const norm = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[…]/g, '')

const words = (text: string) => norm(text).split(/[^a-z0-9]+/).filter(Boolean)

/**
 * How well one search word matches an entry: higher is better, 0 is no match.
 * The label beats the keywords, which beat "where"; the start of a word beats
 * the middle of one.
 */
function tokenScore(token: string, entry: PaletteEntry): number {
  const label = norm(entry.label)
  const labelWords = words(entry.label)
  if (labelWords[0] === token) return 100
  if (label.startsWith(token)) return 90
  if (labelWords.some((w) => w === token)) return 80
  if (labelWords.some((w) => w.startsWith(token))) return 70
  const keywordWords = words(entry.keywords ?? '')
  if (keywordWords.some((w) => w === token)) return 60
  if (keywordWords.some((w) => w.startsWith(token))) return 50
  if (token.length >= 3 && label.includes(token)) return 40
  if (words(entry.where).some((w) => w.startsWith(token))) return 20
  if (token.length >= 3 && norm(entry.keywords ?? '').includes(token)) return 10
  return 0
}

/**
 * How strongly an entry matches `query`, from 0 (some word does not match) to
 * 1 (the label starts with the whole query); used to weigh commands against
 * how-to answers in Find (learn/find.ts).
 */
export function paletteStrength(entry: PaletteEntry, query: string): number {
  const tokens = words(query)
  if (!tokens.length) return 0
  let score = 0
  for (const token of tokens) {
    const s = tokenScore(token, entry)
    if (!s) return 0
    score += s
  }
  if (norm(entry.label).startsWith(norm(query.trim()))) score += 25
  return score / (tokens.length * 100 + 25)
}

/** Entries matching every word of `query`, best first; ties keep the given order. Disabled entries sink. */
export function rankPalette<T extends PaletteEntry>(entries: readonly T[], query: string): T[] {
  const tokens = words(query)
  if (!tokens.length) return [...entries]
  const scored: { entry: T; score: number; index: number }[] = []
  entries.forEach((entry, index) => {
    let score = 0
    for (const token of tokens) {
      const s = tokenScore(token, entry)
      if (!s) return
      score += s
    }
    // The whole query as typed, at the start of the label, wins over scattered words.
    if (norm(entry.label).startsWith(norm(query.trim()))) score += 25
    if (entry.disabled) score -= 1000
    scored.push({ entry, score, index })
  })
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).map((s) => s.entry)
}
