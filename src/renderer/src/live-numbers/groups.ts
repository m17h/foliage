/**
 * How the values written in a behavior's code are laid out for a person: the
 * few that matter most first, the rest in named groups (its named values, what
 * runs when it starts, every frame, each function, its words), and the values
 * of the project files it uses ("From lib/lines.ts"), all of them searchable.
 */
import { humanizeName, type LiveNumber, type LiveScan } from '@shared/live-numbers/format'

/** Rows shown before More. */
export const SHOWN_ROWS = 6
/** Files read for one behavior, and how far its imports are followed. */
export const MAX_FILES = 8
const MAX_DEPTH = 3
/** A group with fewer rows than this joins "Other values". */
const SMALL_GROUP = 3

export interface CodeGroup {
  /** Stable, for remembering that it is open. */
  key: string
  title: string
  rows: LiveNumber[][]
}

/** The values of one file, in groups. */
export interface CodeFileGroups {
  file: string
  groups: CodeGroup[]
  count: number
}

/** What functions the engine calls are, in plain words. */
const PLACES: Record<string, string> = {
  Update: 'Every frame',
  'Late update': 'Every frame, after the others',
  'Fixed update': 'Every physics step',
  Constructor: 'When it starts',
  Setup: 'When it starts',
  'On destroy': 'When it goes away',
}

/** Rows for a list of values: a vector's parts together, the rest one row each. */
export function groupLiveRows(numbers: readonly LiveNumber[]): LiveNumber[][] {
  const rows: LiveNumber[][] = []
  const vectors = new Map<string, LiveNumber[]>()
  for (const n of numbers) {
    if (n.vector && n.vector.size <= 3) {
      const key = `${n.file}|${n.vector.key}`
      const row = vectors.get(key)
      if (row) {
        row.push(n)
        continue
      }
      const fresh = [n]
      vectors.set(key, fresh)
      rows.push(fresh)
    } else rows.push([n])
  }
  return rows
}

/** The named thing of the file a value is in: `PRESETS.recruit.bots@n0` is in PRESETS (null: a name of its own). */
function ownerOf(n: LiveNumber): string | null {
  const path = n.anchor.slice(0, n.anchor.lastIndexOf('@'))
  const dot = path.indexOf('.')
  return dot > 0 ? path.slice(0, dot) : null
}

function titleOf(n: LiveNumber): string {
  if (n.css) return 'Colors on the screen'
  if (n.section !== '' || n.place) {
    // Words said in the middle of the code: together, whichever function says them.
    if (n.words) return 'Words'
    return n.place ? (PLACES[n.place] ?? n.place) : 'When it starts'
  }
  const owner = ownerOf(n)
  return owner && owner !== 'default' ? humanizeName(owner) : 'Named values'
}

/** A file's values in named groups, in the order of the code; the plainer values of each group first. */
export function groupValues(file: string, numbers: readonly LiveNumber[]): CodeGroup[] {
  const byTitle = new Map<string, LiveNumber[]>()
  for (const n of numbers) {
    const title = titleOf(n)
    const list = byTitle.get(title)
    if (list) list.push(n)
    else byTitle.set(title, [n])
  }
  const groups: CodeGroup[] = []
  const others: LiveNumber[] = []
  for (const [title, list] of byTitle) {
    const rows = groupLiveRows([...list.filter((n) => !n.minor), ...list.filter((n) => n.minor)])
    if (rows.length < SMALL_GROUP && title !== 'Words' && title !== 'Colors on the screen' && title !== 'Named values' && byTitle.size > 1) others.push(...rows.flat())
    else groups.push({ key: `${file}:${title}`, title, rows })
  }
  if (others.length) groups.push({ key: `${file}:other`, title: groups.length ? 'Other values' : 'Values', rows: groupLiveRows(others) })
  return groups
}

const countOf = (groups: readonly CodeGroup[]) => groups.reduce((n, g) => n + g.rows.length, 0)

/** The project files a behavior's file uses, nearest first (as far as they are read). */
export function usedFiles(file: string, scans: Readonly<Record<string, LiveScan | null | undefined>>): string[] {
  const found: string[] = []
  let from = [file]
  for (let depth = 0; depth < MAX_DEPTH && from.length; depth++) {
    const next: string[] = []
    for (const f of from) {
      for (const used of scans[f]?.uses ?? []) {
        if (used === file || found.includes(used)) continue
        if (found.length >= MAX_FILES) return found
        found.push(used)
        next.push(used)
      }
    }
    from = next
  }
  return found
}

export interface CodeValues {
  file: string | null
  /** The first few, shown with the behavior's settings. */
  rows: LiveNumber[][]
  /** Everything else, its own file first. */
  files: CodeFileGroups[]
  /** How many are in `files`. */
  extra: number
}

export const NO_VALUES: CodeValues = { file: null, rows: [], files: [], extra: 0 }

export function codeValues(file: string, behavior: string, scans: Readonly<Record<string, LiveScan | null | undefined>>): CodeValues {
  const scan = scans[file]
  if (!scan) return NO_VALUES
  const mine = scan.numbers.filter((n) => n.section === behavior || n.section === '')
  const rows = groupLiveRows(mine.filter((n) => !n.minor && !n.words && !n.css)).slice(0, SHOWN_ROWS)
  const shown = new Set(rows.flat().map((n) => n.id))
  const files: CodeFileGroups[] = []
  const add = (path: string, numbers: readonly LiveNumber[]) => {
    const groups = groupValues(path, numbers)
    if (groups.length) files.push({ file: path, groups, count: countOf(groups) })
  }
  add(file, mine.filter((n) => !shown.has(n.id)))
  for (const used of usedFiles(file, scans)) add(used, (scans[used]?.numbers ?? []).filter((n) => n.section === ''))
  return { file, rows, files, extra: files.reduce((n, f) => n + f.count, 0) }
}

/** Rows whose name, words, note, group or value has every word of `query`, the ones named so first. */
export function searchValues(values: CodeValues, query: string): LiveNumber[][] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const named: LiveNumber[][] = []
  const rest: LiveNumber[][] = []
  const look = (row: LiveNumber[], title: string) => {
    const name = row.map((n) => `${n.vector?.label ?? ''} ${n.words ? String(n.value) : n.label}`).join(' ').toLowerCase()
    const all = `${name} ${title} ${row.map((n) => `${n.note ?? ''} ${n.value}`).join(' ')}`.toLowerCase()
    if (words.every((w) => name.includes(w))) named.push(row)
    else if (words.every((w) => all.includes(w))) rest.push(row)
  }
  for (const row of values.rows) look(row, '')
  for (const f of values.files) for (const g of f.groups) for (const row of g.rows) look(row, g.title)
  return [...named, ...rest]
}
