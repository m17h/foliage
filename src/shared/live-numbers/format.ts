/**
 * Live numbers: the meaningful values written straight into game code
 * (`const JUMP_POWER = 7`, `{ speed: 4.5 }`, `'#ff8800'`, `game.after(1.5, …)`,
 * `new Vector3(0, 2, 0)`, `const SHOW_TRAIL = true`, `title: 'Level 1'`) as hand
 * controls: a slider, a typed value, a switch, a color, a short text.
 *
 * The main process finds them (main/live-numbers/scan.ts, a real parser), the
 * Play build turns each into a read from a small table (transform.ts, editor
 * Play only, never exported games) so a change shows at once, and a release
 * writes exactly that literal back into the file (write.ts), found again by
 * its anchor if the file changed meanwhile.
 *
 * This file is the shared, pure part: the shapes the renderer and main
 * exchange, ids and anchors, how a value is written as code, ranges and the
 * names people see.
 *
 * Ids: `<file>#<anchor>`. The anchor is the path of named things around the
 * value (declarations, properties, methods, calls: `default.setup.update.wobble`),
 * a kind letter and its order among values of that kind under the same path
 * (`@n0`), so it survives edits elsewhere in the file. A write always checks
 * the value is still what the editor saw before changing anything.
 */

import { escapeText, wordsCode, wordsPattern, type WordHole } from './words'

export type LiveKind = 'number' | 'color' | 'boolean' | 'text'
export type LiveValue = number | string | boolean

/** How a color is written in the code (kept when it is written back). */
export type ColorStyle = 'hex' | 'hex-short' | 'hex-alpha' | 'number' | 'rgb'

/** How the running game reads a value. */
export type LiveReads =
  /** A module-level name (`const SPEED = 4`, `CONFIG.speed`): every read everywhere follows a change at once. */
  | 'binding'
  /** Read where it is written, each time that code runs (every frame in `update`, once in `setup`). */
  | 'inline'

export interface LiveNumber {
  /** `<file>#<anchor>`. */
  id: string
  /** Project-relative path, forward slashes. */
  file: string
  anchor: string
  kind: LiveKind
  /** The value as people edit it: numbers, '#rrggbb' colors, booleans, text. */
  value: LiveValue
  /** The literal as written in the file now (`-7.5`, `'#ff8800'`, `0xff8800`, `true`). */
  raw: string
  /** Color literals: how it is written. */
  colorStyle?: ColorStyle
  /** Plain name: "Jump power", "Delay (after)". */
  label: string
  /** The code around it, one line, trimmed: `const JUMP_POWER = 7`. */
  context: string
  /** 1-based line and 0-based columns (UTF-16) of the literal. */
  line: number
  column: number
  endColumn: number
  /** Offsets in the file text. */
  start: number
  end: number
  /** Less obvious values (a factor inside a formula, a threshold): listed after the others, under More. */
  minor: boolean
  /** The behavior it belongs to (the name given to `defineBehavior`), or '' for the file's own values. */
  section: string
  reads: LiveReads
  /** Numbers: the slider's range (people can type any value; the range widens). */
  min?: number
  max?: number
  step?: number
  unit?: string
  /** Words people read (speech, hints, names on the screen): kept apart from the numbers. */
  words?: true
  /** Words with values in them (`Steer with ${keys.move}.` is "Steer with {move}."). */
  holes?: WordHole[]
  /** Words between the tags of HTML in the code, and the quote around that HTML. */
  html?: true
  quote?: string
  /** The function it is written in ("Say line", "Update"), for telling a long file's values apart. */
  place?: string
  /** The comment beside or above it in the code, in the author's words. */
  note?: string
  /** A color in styling text (CSS in the code): its property and the rule or classes it is for. */
  css?: { property: string; selector?: string }
  /** The name of an easing curve (`ease: 'backOut'`): picked from the curves (shared/tween/ease.ts). */
  ease?: true
  /** Parts of one vector (`new Vector3(0, 2, 0)`, `{ x: 1, y: 2 }`): shown as one x/y/z row. */
  vector?: { key: string; axis: number; size: number; label: string }
}

export interface LiveScan {
  file: string
  /** sha1 of the text the scan was made from (the running game's copy of a file is compared by it). */
  hash: string
  numbers: LiveNumber[]
  /** Project files this one uses (`import … from '../lib/lines'`), project-relative. */
  uses?: string[]
  /** The file could not be read as code (a syntax error): no values until it can. */
  error?: string
}

/** What a Play build knows about its live values (sent with the build to the editor). */
export interface LiveBuildInfo {
  /** Hash of the bundle with every live value blanked: equal means only live values differ. */
  shape: string
  /** sha1 of each transformed file's text, as built. */
  files: Record<string, string>
  /** Each value as the build has it, as the game reads it (colors as the code writes them). */
  values: Record<string, LiveValue>
}

export const MAX_LIVE_ID = 400
export const MAX_LIVE_TEXT = 2000
/** Values per file at most (the rest are left as they are). */
export const MAX_LIVE_PER_FILE = 400
/** Words per file at most (counted apart: a file of dialogue does not push its numbers out). */
export const MAX_WORDS_PER_FILE = 600

export function liveId(file: string, anchor: string): string {
  return `${file}#${anchor}`
}

export function splitLiveId(id: string): { file: string; anchor: string } | null {
  const at = id.indexOf('#')
  if (at <= 0 || at === id.length - 1) return null
  return { file: id.slice(0, at), anchor: id.slice(at + 1) }
}

// --- names --------------------------------------------------------------------------------------

const ACRONYMS = new Set(['HP', 'XP', 'MP', 'UI', 'HUD', 'FOV', 'FPS', 'AI', 'ID', 'UV', 'RGB', 'NPC', 'SFX', 'VFX', 'DPS', 'MS', 'X', 'Y', 'Z'])

/** `JUMP_POWER` → "Jump power", `maxHP` → "Max HP", `spin_speed` → "Spin speed", `fov` → "FOV". */
export function humanizeName(name: string): string {
  const clean = name.replace(/^[_$]+|[_$]+$/g, '')
  if (!clean) return name
  const words: string[] = []
  for (const part of clean.split(/[_\s-]+/).filter(Boolean)) {
    // SCREAMING parts are words, not acronyms (JUMP, POWER); camelCase splits on capitals.
    const pieces = part === part.toUpperCase() ? [part] : (part.match(/\d+[dD](?![a-z])|[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [part])
    words.push(...pieces)
  }
  return words
    .map((w, i) => {
      const upper = w.toUpperCase()
      if (ACRONYMS.has(upper) && (w === upper || upper.length <= 3) && !(i === 0 && upper.length === 1)) return upper === 'MS' ? 'ms' : upper
      if (/^\d+[dD]$/.test(w)) return w.toUpperCase()
      const lower = w.toLowerCase()
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower
    })
    .join(' ')
}

// --- colors ---------------------------------------------------------------------------------------

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const RGB = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i

/** A color written in a string the editor can show and write back, as '#rrggbb' and its style; null otherwise. */
export function readColorString(text: string): { hex: string; style: ColorStyle } | null {
  const t = text.trim()
  if (t !== text) return null
  if (HEX.test(t)) {
    const body = t.slice(1)
    if (body.length === 3) return { hex: `#${[...body].map((c) => c + c).join('')}`.toLowerCase(), style: 'hex-short' }
    if (body.length === 8) return { hex: `#${body.slice(0, 6)}`.toLowerCase(), style: 'hex-alpha' }
    return { hex: t.toLowerCase(), style: 'hex' }
  }
  const m = RGB.exec(t)
  if (m) {
    const parts = [m[1], m[2], m[3]].map(Number)
    if (parts.some((n) => n > 255)) return null
    return { hex: `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`, style: 'rgb' }
  }
  return null
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
}

// --- writing values as code -------------------------------------------------------------------------

const decimalsOf = (n: number) => {
  if (!Number.isFinite(n)) return 0
  const s = String(n)
  if (s.includes('e')) return Math.min(10, Number(s.split('e-')[1] ?? 0))
  const dot = s.indexOf('.')
  return dot < 0 ? 0 : s.length - dot - 1
}

/** A number as written in code: no float noise (0.30000000000000004 → 0.3), never "-0", at most 6 decimals. */
export function formatNumber(value: number, step?: number): string {
  if (!Number.isFinite(value)) return '0'
  const decimals = Math.min(6, Math.max(step ? decimalsOf(step) : 0, decimalsOf(Number(value.toFixed(6)))))
  let text = value.toFixed(decimals)
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '')
  if (text === '-0') text = '0'
  return text
}

function quoteLike(raw: string, text: string): string {
  // A color inside a longer text (CSS) has no quotes of its own.
  if (raw[0] === '#') return text
  const q = raw[0] === "'" ? "'" : '"'
  return `${q}${escapeText(text, q)}${q}`
}

/** True when the literal's letters are upper case (0xFF8800, '#FF8800'): kept when written. */
const upperHex = (raw: string) => /[A-F]/.test(raw) && !/[a-f]/.test(raw.replace(/^0x/i, ''))

/**
 * The code for a new value of a live number, written the way the old one was
 * (quotes, hex case, short hex, `0x`, rgb()). Throws when the value does not
 * fit the kind (the caller checks first).
 */
export function literalText(n: Pick<LiveNumber, 'kind' | 'raw' | 'colorStyle' | 'step' | 'holes' | 'html' | 'quote'>, value: LiveValue): string {
  switch (n.kind) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Expected a number.')
      return formatNumber(value, n.step)
    }
    case 'boolean':
      if (typeof value !== 'boolean') throw new Error('Expected true or false.')
      return value ? 'true' : 'false'
    case 'text':
      if (typeof value !== 'string') throw new Error('Expected text.')
      return wordsCode(n, value)
    case 'color': {
      if (!isHexColor(value)) throw new Error('Expected a color like "#aabbcc".')
      const hex = value.slice(1).toLowerCase()
      const upper = upperHex(n.raw)
      const cased = (s: string) => (upper ? s.toUpperCase() : s)
      switch (n.colorStyle) {
        case 'number':
          return `0x${cased(hex)}`
        case 'rgb': {
          const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
          const spaced = /,\s/.test(n.raw)
          return quoteLike(n.raw, `rgb(${[r, g, b].join(spaced ? ', ' : ',')})`)
        }
        case 'hex-short': {
          const short = hex[0] === hex[1] && hex[2] === hex[3] && hex[4] === hex[5]
          return quoteLike(n.raw, `#${cased(short ? `${hex[0]}${hex[2]}${hex[4]}` : hex)}`)
        }
        case 'hex-alpha': {
          const inner = n.raw[0] === '#' ? n.raw : n.raw.slice(1, -1)
          return quoteLike(n.raw, `#${cased(hex)}${inner.slice(7, 9)}`)
        }
        default:
          return quoteLike(n.raw, `#${cased(hex)}`)
      }
    }
  }
}

/** The value as the game reads it (a `0x` color is a number there, a string color stays a string). */
export function runtimeValue(n: Pick<LiveNumber, 'kind' | 'colorStyle' | 'raw' | 'holes' | 'html'>, value: LiveValue): LiveValue {
  if (n.kind === 'text' && typeof value === 'string') return wordsPattern(n, value)
  if (n.kind !== 'color' || typeof value !== 'string') return value
  if (n.colorStyle === 'number') return parseInt(value.slice(1), 16)
  // The same text the code would have: what `literalText` writes, without its quotes.
  const text = literalText({ kind: 'color', raw: n.raw, colorStyle: n.colorStyle }, value)
  return n.raw[0] === '#' ? text : text.slice(1, -1)
}

/** Whether `value` is something this live number can take. */
export function fitsKind(kind: LiveKind, value: unknown): value is LiveValue {
  switch (kind) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e15
    case 'boolean':
      return typeof value === 'boolean'
    case 'color':
      return isHexColor(value)
    case 'text':
      return typeof value === 'string' && value.length <= MAX_LIVE_TEXT
  }
}

/** Two values are the same setting (numbers to 9 significant places). */
export function sameLiveValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
  if (typeof a === 'string' && typeof b === 'string' && a.startsWith('#') && b.startsWith('#')) return a.toLowerCase() === b.toLowerCase()
  return a === b
}

// --- ranges --------------------------------------------------------------------------------------------

/** 1, 2, 5, 10, 20, 50 ... at or above `n`. */
export function niceCeil(n: number): number {
  if (n <= 0) return 0
  const p = 10 ** Math.floor(Math.log10(n))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= n - 1e-12) return m * p
  return 10 * p
}

const RATIO = /(chance|alpha|opacity|ratio|percent|fraction|strength|amount|volume|damp|friction|bounce|restitution|blend|mix|weight|probability|smooth|lerp|intensity|darkness|brightness)/i
const COUNT = /(count|lives|number|num|max|min|amount|total|waves?|enemies|coins|points|score|level|hp|health|ammo|damage|size|rows|cols|columns|limit|capacity)/i
const ANGLE = /(angle|rotation|degrees|deg|yaw|pitch|roll|turn|fov|spread|arc)/i
const MS = /(\bms\b|millis|milliseconds|timeout|interval ms|delay ms)/i

export interface RangeHint {
  /** The value's name ("Jump power"). */
  label: string
  /** The literal as written ("7", "4.50", "0.15"). */
  raw: string
  /** Milliseconds (setTimeout, setInterval). */
  ms?: boolean
}

/**
 * A sensible slider range and step for a number found in code: from its size,
 * how it is written (decimals) and its name. People can type values outside it.
 */
export function inferRange(value: number, hint: RangeHint): { min: number; max: number; step: number; unit?: string } {
  const label = hint.label
  const rawDecimals = hint.raw.includes('.') ? hint.raw.replace(/^-/, '').split('.')[1]!.replace(/e.*$/i, '').length : 0
  const integer = Number.isInteger(value) && rawDecimals === 0
  const abs = Math.abs(value)
  const ms = hint.ms || MS.test(label)
  if (ms) return { min: 0, max: Math.max(1000, niceCeil(abs * 3)), step: abs >= 100 ? 10 : 1, unit: 'ms' }
  if (ANGLE.test(label) && abs > 1 && abs <= 360 && integer) return { min: value < 0 ? -360 : 0, max: 360, step: 1, unit: '°' }
  if (value >= 0 && value <= 1 && !integer && RATIO.test(label)) return { min: 0, max: 1, step: 0.01 }
  let step: number
  if (integer && (abs >= 20 || COUNT.test(label))) step = 1
  else if (rawDecimals >= 2 || (abs > 0 && abs < 1)) step = abs > 0 && abs < 0.1 ? 0.001 : 0.01
  else step = 0.1
  if (value === 0) return { min: 0, max: integer ? 10 : 1, step: integer ? 1 : 0.01 }
  const reach = niceCeil(abs * 3)
  if (value > 0) return { min: 0, max: Math.max(reach, step * 10), step }
  return { min: -Math.max(reach, step * 10), max: 0, step }
}

/** A range that also holds `value` (typed past the end): it widens to a nice bound. */
export function widenRange(range: { min: number; max: number }, value: number): { min: number; max: number } {
  let { min, max } = range
  if (value > max) max = value <= 0 ? 0 : niceCeil(value * 1.25)
  if (value < min) min = value >= 0 ? 0 : -niceCeil(-value * 1.25)
  return { min, max }
}

// --- slider targets -----------------------------------------------------------------------------------

/** Tuning target address of a live number: `on: "code:<file>"`, `field: "<anchor>"`. */
export const CODE_TARGET_PREFIX = 'code:'

export function codeTargetOf(id: string): { on: string; field: string } | null {
  const parts = splitLiveId(id)
  return parts ? { on: `${CODE_TARGET_PREFIX}${parts.file}`, field: parts.anchor } : null
}

// --- reading and writing (live:scan, live:write) ---------------------------------------------------------

export interface LiveWriteRequest {
  file: string
  anchor: string
  kind: LiveKind
  /** The value the editor saw there (in people's form): nothing is written unless the file still has it. */
  expect: LiveValue
  value: LiveValue
  /** Its name and behavior, to find it again by when Claude changed the code around it. */
  label: string
  section: string
}

export type LiveWriteResult =
  | {
      ok: true
      /** The file's values after the write. */
      scan: LiveScan
      /** The value as it is now (its anchor may have changed if it was found again by name). */
      number: LiveNumber
      /** The literal before and after (`7` → `9`). */
      from: string
      to: string
    }
  | { ok: false; error: string; scan?: LiveScan }
