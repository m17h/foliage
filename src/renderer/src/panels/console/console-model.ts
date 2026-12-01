/**
 * Pure console logic: level buckets, filtering, unread error counting, the
 * plain-language wording of entries, the text copied for an entry and the
 * request handed to the coding agent by "Fix with AI". Unit tested.
 */
import type { ConsoleEntry, LogLevel } from '@shared/play'

export type LevelBucket = 'error' | 'warning' | 'message'
export const LEVEL_BUCKETS: readonly LevelBucket[] = ['error', 'warning', 'message']

export function bucketOf(level: LogLevel): LevelBucket {
  if (level === 'error') return 'error'
  if (level === 'warn') return 'warning'
  return 'message'
}

export interface ConsoleFilter {
  levels: ReadonlySet<LevelBucket>
  query: string
}

export function entryMatches(entry: ConsoleEntry, filter: ConsoleFilter): boolean {
  if (!filter.levels.has(bucketOf(entry.level))) return false
  const needle = filter.query.trim().toLowerCase()
  if (!needle) return true
  const haystack = [
    entry.text,
    entry.location?.file,
    entry.origin?.behavior,
    entry.origin?.entityName,
    entry.origin?.entityId,
    entry.source === 'build' ? (entry.check === 'types' ? 'possible mistake in the code' : "the game's code has a problem") : undefined,
  ]
  return haystack.some((part) => typeof part === 'string' && part.toLowerCase().includes(needle))
}

export function filterEntries(entries: readonly ConsoleEntry[], filter: ConsoleFilter): ConsoleEntry[] {
  const allLevels = LEVEL_BUCKETS.every((b) => filter.levels.has(b))
  if (allLevels && !filter.query.trim()) return entries as ConsoleEntry[]
  return entries.filter((entry) => entryMatches(entry, filter))
}

export function bucketCounts(entries: readonly ConsoleEntry[]): Record<LevelBucket, number> {
  const counts: Record<LevelBucket, number> = { error: 0, warning: 0, message: 0 }
  for (const entry of entries) counts[bucketOf(entry.level)] += 1
  return counts
}

/** Error entries newer than the last one the user has seen. */
export function countUnreadErrors(entries: readonly ConsoleEntry[], seenId: number): number {
  let count = 0
  // Entries are oldest first with increasing ids: walk back from the end.
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!
    if (entry.id <= seenId) break
    if (entry.level === 'error') count += 1
  }
  return count
}

// --- wording ------------------------------------------------------------------------

export function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim())?.trim() ?? text.trim()
}

export function formatLocation(location: ConsoleEntry['location']): string | null {
  if (!location?.file) return null
  let out = location.file
  if (location.line !== undefined) out += `:${location.line}`
  if (location.line !== undefined && location.column !== undefined) out += `:${location.column}`
  return out
}

/** "line 12 of behaviors/player.ts" */
export function describeLocation(location: ConsoleEntry['location']): string | null {
  if (!location?.file) return null
  return location.line !== undefined ? `line ${location.line} of ${location.file}` : location.file
}

export interface EntryWording {
  /** Main line, in plain words. */
  title: string
  /** Secondary line (where it happened), or null. */
  detail: string | null
  /** The original text when the title replaced it (build problems). */
  technical: string | null
}

export function describeEntry(entry: ConsoleEntry, behaviorName?: (name: string) => string): EntryWording {
  const where = describeLocation(entry.location)
  if (entry.source === 'build' && entry.check === 'types') {
    // From the type check: worth fixing, but the game still runs.
    if (!where) return { title: firstLine(entry.text), detail: null, technical: null }
    return { title: 'Possible mistake in the code', detail: `${capitalize(where)}: ${firstLine(entry.text)}`, technical: entry.text }
  }
  if (entry.source === 'build') {
    return {
      title: "The game's code has a problem",
      detail: where ? `${capitalize(where)}: ${firstLine(entry.text)}` : firstLine(entry.text),
      technical: entry.text,
    }
  }
  const origin = entry.origin
  const parts: string[] = []
  if (origin?.behavior) parts.push(`In ${behaviorName ? behaviorName(origin.behavior) : origin.behavior}`)
  if (origin?.entityName || origin?.entityId) parts.push(`${parts.length ? 'on' : 'On'} “${origin.entityName || origin.entityId}”`)
  if (where && entry.level !== 'log' && entry.level !== 'debug' && entry.level !== 'info') parts.push(`(${where})`)
  return { title: firstLine(entry.text), detail: parts.length ? parts.join(' ') : null, technical: null }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const LEVEL_NAMES: Record<LogLevel, string> = { debug: 'Debug', log: 'Message', info: 'Info', warn: 'Warning', error: 'Error' }

export function formatTime(time: number): string {
  const d = new Date(time)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** Plain text for "Copy": level, time, message, where, and the stack trace. */
export function entryToText(entry: ConsoleEntry): string {
  const lines = [`[${formatTime(entry.time)}] ${LEVEL_NAMES[entry.level]}${entry.count > 1 ? ` (×${entry.count})` : ''}: ${entry.text}`]
  const location = formatLocation(entry.location)
  if (location) lines.push(`at ${location}`)
  const origin = entry.origin
  if (origin && (origin.behavior || origin.entityName || origin.entityId)) {
    const bits = [
      origin.behavior ? `behavior ${origin.behavior}${origin.hook ? ` (${origin.hook})` : ''}` : null,
      origin.entityName || origin.entityId ? `entity "${origin.entityName ?? origin.entityId}"${origin.entityId ? ` (id ${origin.entityId})` : ''}` : null,
    ].filter(Boolean)
    lines.push(`in ${bits.join(' on ')}`)
  }
  if (entry.stack?.trim()) lines.push('', entry.stack.trim())
  return lines.join('\n')
}

// --- hand-off to the agent ---------------------------------------------------------------------------

export interface FixContext {
  /** Project-relative path of the scene that was playing (or open). */
  scene?: string | null
}

/**
 * The request "Fix with AI" puts into the agent composer. Written for the
 * agent: it gets the exact error, where it happened and the stack, plus a
 * clear ask, while staying readable for the user who sees it before sending.
 */
export function fixRequest(entry: ConsoleEntry, context: FixContext = {}): string {
  const location = formatLocation(entry.location)
  const lines: string[] = []
  if (entry.source === 'build' && entry.check === 'types') {
    lines.push("The type check found a possible mistake in my game's code (the game still runs). Please fix it if it is a real mistake.", '')
    lines.push(`Problem: ${entry.text.trim()}`)
    if (location) lines.push(`File: ${location}`)
  } else if (entry.source === 'build') {
    lines.push("My game's code doesn't build. Please find the cause and fix it.", '')
    lines.push(`Problem: ${entry.text.trim()}`)
    if (location) lines.push(`File: ${location}`)
  } else {
    lines.push(
      entry.level === 'error'
        ? 'My game hit an error while playing. Please find the cause and fix it.'
        : 'My game reported this while playing. Please look into it and fix the cause if something is wrong.',
      '',
    )
    lines.push(`${entry.level === 'warn' ? 'Warning' : 'Error'}: ${entry.text.trim()}`)
    const origin = entry.origin
    if (origin?.behavior) lines.push(`Behavior: ${origin.behavior}${origin.hook ? ` (in ${origin.hook})` : ''}`)
    if (origin?.entityName || origin?.entityId) {
      lines.push(`Entity: "${origin.entityName ?? origin.entityId}"${origin.entityId ? ` (id ${origin.entityId})` : ''}`)
    }
    if (location) lines.push(`File: ${location}`)
  }
  if (context.scene) lines.push(`Scene: ${context.scene}`)
  if (entry.count > 1) lines.push(`It happened ${entry.count} times in a row.`)
  if (entry.stack?.trim()) lines.push('', 'Stack trace:', '```', entry.stack.trim(), '```')
  return lines.join('\n')
}
