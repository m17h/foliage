/**
 * The play console as a pure reducer: identical consecutive entries are
 * coalesced into `count`, the list is capped (oldest dropped), and the error
 * and warning counts follow along without rescanning.
 */
import type { BuildMessage, ConsoleEntry } from '@shared/play'

export const CONSOLE_LIMIT = 2000

export type ConsoleInput = Omit<ConsoleEntry, 'id' | 'count'> & { count?: number }

export interface ConsoleState {
  console: ConsoleEntry[]
  errorCount: number
  warningCount: number
}

function sameLocation(a: ConsoleEntry['location'], b: ConsoleEntry['location']): boolean {
  if (!a || !b) return a === b
  return a.file === b.file && a.line === b.line && a.column === b.column
}

function sameOrigin(a: ConsoleEntry['origin'], b: ConsoleEntry['origin']): boolean {
  if (!a || !b) return a === b
  return a.behavior === b.behavior && a.hook === b.hook && a.entityId === b.entityId && a.entityName === b.entityName
}

export function sameEntry(a: Omit<ConsoleEntry, 'id' | 'count' | 'time'>, b: Omit<ConsoleEntry, 'id' | 'count' | 'time'>): boolean {
  return a.level === b.level && a.source === b.source && a.text === b.text && a.stack === b.stack &&
    sameLocation(a.location, b.location) && sameOrigin(a.origin, b.origin)
}

const isError = (entry: ConsoleEntry) => entry.level === 'error'
const isWarning = (entry: ConsoleEntry) => entry.level === 'warn'

/** Counts of errors and warnings, one per entry (repeats of an entry count once). */
export function countLevels(entries: readonly ConsoleEntry[]): { errorCount: number; warningCount: number } {
  let errorCount = 0
  let warningCount = 0
  for (const entry of entries) {
    if (isError(entry)) errorCount++
    else if (isWarning(entry)) warningCount++
  }
  return { errorCount, warningCount }
}

/**
 * Appends entries. `nextId` allocates ids for new entries. Returns the same
 * state object when nothing changed.
 */
export function appendConsole(
  state: ConsoleState,
  inputs: readonly ConsoleInput[],
  nextId: () => number,
  limit = CONSOLE_LIMIT,
): ConsoleState {
  if (inputs.length === 0) return state
  const list = state.console.slice()
  let { errorCount, warningCount } = state
  for (const input of inputs) {
    const count = Math.max(1, input.count ?? 1)
    const last = list.at(-1)
    if (last && sameEntry(last, input)) {
      list[list.length - 1] = { ...last, count: last.count + count, time: input.time }
      continue
    }
    const entry: ConsoleEntry = { ...input, id: nextId(), count }
    if (entry.location === undefined) delete entry.location
    if (entry.stack === undefined) delete entry.stack
    if (entry.origin === undefined) delete entry.origin
    list.push(entry)
    if (isError(entry)) errorCount++
    else if (isWarning(entry)) warningCount++
  }
  const overflow = list.length - limit
  if (overflow > 0) {
    for (const dropped of list.slice(0, overflow)) {
      if (isError(dropped)) errorCount--
      else if (isWarning(dropped)) warningCount--
    }
    list.splice(0, overflow)
  }
  return { console: list, errorCount, warningCount }
}

/** Removes entries matching `predicate` (e.g. the previous build's errors). */
export function removeConsole(state: ConsoleState, predicate: (entry: ConsoleEntry) => boolean): ConsoleState {
  if (!state.console.some(predicate)) return state
  const list = state.console.filter((entry) => !predicate(entry))
  return { console: list, ...countLevels(list) }
}

/** Console entries for a build's errors and warnings. */
export function buildEntries(errors: readonly BuildMessage[], warnings: readonly BuildMessage[], time: number): ConsoleInput[] {
  const entry = (message: BuildMessage, level: 'error' | 'warn'): ConsoleInput => ({
    time,
    level,
    source: 'build',
    text: message.text,
    ...(message.file ? { location: { file: message.file, line: message.line, column: message.column } } : {}),
  })
  return [...errors.map((m) => entry(m, 'error')), ...warnings.map((m) => entry(m, 'warn'))]
}

/** "behaviors/Foo.ts:12:5" */
export function formatLocation(location: ConsoleEntry['location']): string | undefined {
  if (!location) return undefined
  return `${location.file}${location.line ? `:${location.line}${location.column ? `:${location.column}` : ''}` : ''}`
}

/** One line per message, e.g. `behaviors/Foo.ts:12:5: Expected ";"`. */
export function formatBuildMessage(message: BuildMessage): string {
  const at = message.file ? formatLocation({ file: message.file, line: message.line, column: message.column }) : undefined
  return at ? `${at}: ${message.text}` : message.text
}
