/**
 * "Did you mean": the names closest to a wrong one, for error messages the
 * AI reads (a ramp, an export of `engine`, a layer...). Case-insensitive edit
 * distance, with names that contain the wrong one (or the other way round)
 * ranked first.
 */
export function editDistance(a: string, b: string): number {
  const s = a.toLowerCase()
  const t = b.toLowerCase()
  const row = Array.from({ length: t.length + 1 }, (_, j) => j)
  for (let i = 1; i <= s.length; i++) {
    let prev = row[0]!
    row[0] = i
    for (let j = 1; j <= t.length; j++) {
      const keep = row[j]!
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (s[i - 1] === t[j - 1] ? 0 : 1))
      prev = keep
    }
  }
  return row[t.length]!
}

/** Up to `limit` candidates near `name`, closest first; none when nothing is reasonably close. */
export function nearestNames(name: string, candidates: readonly string[], limit = 3): string[] {
  const lower = name.toLowerCase()
  const mine = new Set(words(name))
  const maxScore = Math.max(2, Math.ceil(name.length / 2))
  const scored = candidates.map((c) => {
    const cl = c.toLowerCase()
    const contains = cl.includes(lower) || lower.includes(cl) ? -2 : 0
    // Shared words ("TopDown", "Motor") count: TopDownMotor is near TopDownCharacter and PlatformerMotor.
    const shared = words(c).filter((w) => mine.has(w)).length
    const distance = editDistance(name, c) + contains
    return { c, shared, distance, close: distance <= maxScore || shared > 0 }
  })
  return scored.filter((s) => s.close).sort((a, b) => (a.distance <= 1 ? -1 : 0) - (b.distance <= 1 ? -1 : 0) || b.shared - a.shared || a.distance - b.distance || a.c.localeCompare(b.c)).slice(0, limit).map((s) => s.c)
}

/** camelCase / snake / kebab words of a name, lower case, 3+ letters ("TopDownMotor" -> top, down, motor). */
function words(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3)
}

/** " Did you mean "a" or "b"?" or "" when nothing is close. */
export function didYouMean(name: string, candidates: readonly string[]): string {
  const near = nearestNames(name, candidates)
  return near.length ? ` Did you mean ${near.map((n) => `"${n}"`).join(' or ')}?` : ''
}
