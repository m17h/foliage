/**
 * Source map lookup for game bundles: turns positions in `game.js` back into
 * project files, so errors point at `behaviors/Foo.ts:12` instead of
 * `game.js:48211`. Only what is needed for stack traces: v3 maps without
 * sections, decoded once per bundle.
 */
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { ConsoleEntry } from '@shared/play'
import { isInside } from './resolve'

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const DIGITS = new Int8Array(128).fill(-1)
for (let i = 0; i < BASE64.length; i++) DIGITS[BASE64.charCodeAt(i)] = i

/** One generated line: flat [column, source, line, column] quadruples sorted by generated column. */
type LineSegments = Int32Array

export interface OriginalPosition {
  /** Index into the map's `sources`. */
  source: number
  /** 1-based. */
  line: number
  /** 1-based. */
  column: number
}

export class SourceMapIndex {
  readonly sources: string[]
  private readonly lines: LineSegments[]

  constructor(map: { sources?: unknown; mappings?: unknown }) {
    this.sources = Array.isArray(map.sources) ? map.sources.map((s) => (typeof s === 'string' ? s : '')) : []
    this.lines = decodeMappings(typeof map.mappings === 'string' ? map.mappings : '')
  }

  /** Original position for a 1-based generated line and column; null when unmapped. */
  lookup(line: number, column: number): OriginalPosition | null {
    const segments = this.lines[line - 1]
    if (!segments || segments.length === 0) return null
    const col = column - 1
    // Last segment whose generated column is <= col.
    let lo = 0
    let hi = segments.length / 4 - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (segments[mid * 4]! <= col) {
        found = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    if (found < 0) found = 0
    const source = segments[found * 4 + 1]!
    if (source < 0) return null
    return { source, line: segments[found * 4 + 2]! + 1, column: segments[found * 4 + 3]! + 1 }
  }
}

export function decodeMappings(mappings: string): LineSegments[] {
  const lines: LineSegments[] = []
  let current: number[] = []
  let source = 0
  let origLine = 0
  let origCol = 0
  let genCol = 0
  let i = 0
  const n = mappings.length
  const flush = () => {
    lines.push(Int32Array.from(current))
    current = []
    genCol = 0
  }
  while (i < n) {
    const c = mappings.charCodeAt(i)
    if (c === 59 /* ; */) {
      flush()
      i++
      continue
    }
    if (c === 44 /* , */) {
      i++
      continue
    }
    const fields: number[] = []
    while (i < n) {
      const ch = mappings.charCodeAt(i)
      if (ch === 44 || ch === 59) break
      let value = 0
      let shift = 0
      for (;;) {
        const digit = DIGITS[mappings.charCodeAt(i++)] ?? -1
        if (digit < 0) return lines
        value += (digit & 31) << shift
        shift += 5
        if (!(digit & 32)) break
        if (i >= n) return lines
      }
      fields.push(value & 1 ? -(value >>> 1) : value >>> 1)
    }
    genCol += fields[0] ?? 0
    if (fields.length >= 4) {
      source += fields[1]!
      origLine += fields[2]!
      origCol += fields[3]!
      current.push(genCol, source, origLine, origCol)
    } else current.push(genCol, -1, 0, 0)
  }
  flush()
  return lines
}

// --- stacks -----------------------------------------------------------------

export interface MappedLocation {
  file: string
  line?: number
  column?: number
}

export interface MappedStack {
  /** The stack with bundle positions replaced by project (or engine) positions. */
  stack: string
  /** First frame inside project code. */
  location: MappedLocation | null
}

export interface StackMapperOptions {
  /** Real path of the project folder; map `sources` are relative to it. */
  projectRoot: string
  /** Labels for engine folders, e.g. { "engine/runtime": <runtimeDir> }. */
  engineFolders: Record<string, string>
  runtimeMapper?(file: string): StackMapper | null
}

/** Matches `game.js?build=3:120:7` and `age-game://game/game.js:120:7` in a stack frame. */
const BUNDLE_POSITION = /(?:age-game:\/\/game\/)?(game\.js|play-(?:core|three|chunk)-[A-Z0-9]{8}\.js)(?:\?[^\s:)]*)?:(\d+):(\d+)/g
const MAX_STACK = 8000

export class StackMapper {
  private readonly display: Array<{ label: string; project: boolean }>

  constructor(private readonly index: SourceMapIndex, private readonly options: StackMapperOptions) {
    this.display = index.sources.map((source) => describeSource(source, options))
  }

  /** Maps a single bundle position. */
  map(line: number, column: number): { label: string; project: boolean; line: number; column: number } | null {
    const pos = this.index.lookup(line, column)
    if (!pos) return null
    const info = this.display[pos.source]
    if (!info) return null
    return { ...info, line: pos.line, column: pos.column }
  }

  mapStack(stack: string): MappedStack {
    let location: MappedLocation | null = null
    const text = stack.slice(0, MAX_STACK).replace(BUNDLE_POSITION, (whole, file: string, l: string, c: string) => {
      const mapper = file === 'game.js' ? this : this.options.runtimeMapper?.(file)
      const mapped = mapper?.map(Number(l), Number(c))
      if (!mapped) return whole
      if (!location && mapped.project) location = { file: mapped.label, line: mapped.line, column: mapped.column }
      return `${mapped.label}:${mapped.line}:${mapped.column}`
    })
    return { stack: text, location }
  }
}

const toPosix = (path: string) => path.split(sep).join('/')

/** Display label for a source map entry, and whether it is project code. */
export function describeSource(source: string, options: StackMapperOptions): { label: string; project: boolean } {
  if (!source || source.startsWith('foliage:') || source.startsWith('play-runtime:')) return { label: 'game entry', project: false }
  const absolute = isAbsolute(source) ? source : resolve(options.projectRoot, source)
  for (const [label, dir] of Object.entries(options.engineFolders)) {
    if (isInside(dir, absolute)) {
      const rel = toPosix(relative(dir, absolute))
      return { label: rel ? `${label}/${rel}` : label, project: false }
    }
  }
  if (isInside(options.projectRoot, absolute)) {
    const rel = toPosix(relative(options.projectRoot, absolute))
    return { label: rel, project: !rel.startsWith('node_modules/') }
  }
  return { label: toPosix(source), project: false }
}

export type StackLocation = ConsoleEntry['location']
