/**
 * Bindings and conditions of UI documents (`ui/*.ui.json`): how a text, a bar
 * or a "shows when" reads the game. They are read-only paths into the game's
 * state ("inventory.gold", "player.health", "settings.volume.music"), never
 * code: nothing here evaluates JavaScript, and anything that is not one of
 * the forms below is refused with a message that says what is allowed.
 *
 *   Text with values:  "Gold: {inventory.gold}", "{rules.time|clock}", "{settings.volume.music|percent}"
 *   Conditions:        "inventory.gold >= 5", "!game.paused", "rules.saved and not rules.checkpoint",
 *                      "settings.difficulty == 'hard'", "(player.health < 2 or rules.lives == 1)"
 *
 * Pure: the runtime, the editor's previews and the file check all parse with it.
 */

/** Where a path starts: what part of the game it reads. */
export const BIND_ROOTS = ['inventory', 'player', 'rules', 'settings', 'save', 'sliders', 'data', 'tables', 'inventories', 'scene', 'game', 'item', 'index'] as const
export type BindRoot = (typeof BIND_ROOTS)[number]

/** What each root reads, for messages and the reference. */
export const BIND_ROOT_HELP: Readonly<Record<BindRoot, string>> = {
  inventory: 'inventory.<name> (a counter: inventory.gold), inventory.<name>.total (with what the level still holds), inventory.items (a list)',
  player: 'player.health, player.maxHealth, player.name',
  rules: 'rules.lives, rules.time (seconds played), rules.timeLeft, rules.goal (the goal line), rules.text (the card’s line), rules.state, rules.saved, rules.checkpoint, rules.next, rules.title',
  settings: 'settings.volume.<master|music|effects|interface|ambience|voice>, settings.fullscreen, settings.<key>',
  save: 'save.<key> (values the game keeps with its save)',
  sliders: 'sliders.<id>',
  data: 'data.<key> (set by game code: game.screens.data.set)',
  tables: 'tables.<table> (a list of its rows, each with its fields, label and picture), tables.<table>.<rowId>.<field> (game data)',
  inventories: 'inventories.<kind>.spaces / .slots (lists: index, empty, item, label, picture, count, countText, slot, slotName and its row fields), inventories.<kind>.stats.<field>, .used, .size, .count.<table>.<id>; inventories.<kind>.of.<owner>.<...> for another owner (a name without spaces: a car, a shop)',
  scene: 'scene.name, scene.path',
  game: 'game.paused, game.device (keyboard | gamepad), game.name',
  item: 'item.<field> (inside a list: the item shown)',
  index: 'index (inside a list: 0, 1, 2...)',
}

/** Roots a `set` or `toggle` action may write to. */
export const WRITABLE_ROOTS: readonly BindRoot[] = ['settings', 'save', 'sliders', 'data', 'inventory']

/** A read-only path into the game's state: its root and the keys after it. */
export interface BindPath {
  root: BindRoot
  keys: string[]
  /** As written ("inventory.gold"). */
  text: string
}

export const FORMATS = ['clock', 'percent', 'int', 'upper', 'lower'] as const
/** How a value is shown: a named format or a number pattern ("0", "0.0", "0.00"). */
export type ValueFormat = (typeof FORMATS)[number] | { decimals: number }

export type TemplatePart = string | { path: BindPath; format: ValueFormat | null }

export type Literal = number | string | boolean | null
export type Condition =
  | { kind: 'path'; path: BindPath }
  | { kind: 'literal'; value: Literal }
  | { kind: 'not'; of: Condition }
  | { kind: 'and' | 'or'; left: Condition; right: Condition }
  | { kind: 'compare'; op: CompareOp; left: Condition; right: Condition }

export type CompareOp = '==' | '!=' | '>=' | '<=' | '>' | '<'

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/
const MAX_EXPRESSION = 300

const ALLOWED_PATHS = `paths start with ${BIND_ROOTS.join(', ')} (e.g. inventory.gold, player.health, settings.volume.music)`

/** "inventory.gold" → its root and keys; anything else is refused with what is allowed. */
export function parsePath(text: string): Parsed<BindPath> {
  const t = text.trim()
  if (!t) return { ok: false, error: `an empty path: ${ALLOWED_PATHS}` }
  if (t.length > 120) return { ok: false, error: `"${t.slice(0, 40)}…" is too long for a path` }
  const parts = t.split('.')
  const root = parts[0] as BindRoot
  if (!(BIND_ROOTS as readonly string[]).includes(root)) return { ok: false, error: `"${t}" is not a path the game can show: ${ALLOWED_PATHS}` }
  for (const p of parts) if (!SEGMENT.test(p)) return { ok: false, error: `"${t}" is not a path: each part is letters, digits, _ or - (like inventory.gold_key or sliders.grass-height)` }
  if (root === 'index' && parts.length > 1) return { ok: false, error: `"${t}": index is a number on its own (inside a list)` }
  if (root !== 'index' && root !== 'item' && parts.length < 2) return { ok: false, error: `"${t}" needs a part after it: ${BIND_ROOT_HELP[root]}` }
  return { ok: true, value: { root, keys: parts.slice(1), text: t } }
}

function parseFormat(text: string): Parsed<ValueFormat> {
  const f = text.trim()
  if ((FORMATS as readonly string[]).includes(f)) return { ok: true, value: f as ValueFormat }
  const m = /^0(?:\.(0{1,4}))?$/.exec(f)
  if (m) return { ok: true, value: { decimals: m[1]?.length ?? 0 } }
  return { ok: false, error: `"${f}" is not a format: ${FORMATS.join(', ')}, or a number pattern like 0 or 0.0` }
}

/**
 * A text with values in braces: "Gold: {inventory.gold}", "{rules.time|clock}". `{{` and `}}` write
 * a brace. Only paths and formats go in braces.
 */
export function parseTemplate(text: string): Parsed<TemplatePart[]> {
  const parts: TemplatePart[] = []
  let plain = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '{' && text[i + 1] === '{') {
      plain += '{'
      i += 2
      continue
    }
    if (c === '}' && text[i + 1] === '}') {
      plain += '}'
      i += 2
      continue
    }
    if (c === '}') return { ok: false, error: `a "}" without its "{" in "${clip(text)}" (write }} for a brace)` }
    if (c !== '{') {
      plain += c
      i++
      continue
    }
    const end = text.indexOf('}', i + 1)
    if (end < 0) return { ok: false, error: `a "{" without its "}" in "${clip(text)}" (write {{ for a brace)` }
    const inner = text.slice(i + 1, end)
    const [pathText, formatText, extra] = inner.split('|')
    if (extra !== undefined) return { ok: false, error: `"{${inner}}" has more than one format` }
    const path = parsePath(pathText ?? '')
    if (!path.ok) return { ok: false, error: `in "{${inner}}": ${path.error}. Braces hold a path to show, never code.` }
    let format: ValueFormat | null = null
    if (formatText !== undefined) {
      const f = parseFormat(formatText)
      if (!f.ok) return f
      format = f.value
    }
    if (plain) parts.push(plain)
    plain = ''
    parts.push({ path: path.value, format })
    i = end + 1
  }
  if (plain) parts.push(plain)
  return { ok: true, value: parts }
}

const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}…` : s)

/** True when a text has values to fill in ({...}). */
export function hasBindings(parts: readonly TemplatePart[]): boolean {
  return parts.some((p) => typeof p !== 'string')
}

// --- conditions -----------------------------------------------------------------------------------

type Token = { t: 'path' | 'num' | 'str' | 'bool' | 'null' | 'op' | 'not' | 'and' | 'or' | '(' | ')'; v: string; at: number }

const CONDITION_HELP = 'conditions read game values only: a path (inventory.gold), a comparison with a number, a word in quotes or true/false (inventory.gold >= 5, settings.mode == "hard"), ! or not, and, or, and parentheses'

function tokenize(text: string): Parsed<Token[]> {
  const out: Token[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    const two = text.slice(i, i + 2)
    if (two === '&&' || two === '||') {
      out.push({ t: two === '&&' ? 'and' : 'or', v: two, at: i })
      i += 2
      continue
    }
    if (['==', '!=', '>=', '<='].includes(two)) {
      out.push({ t: 'op', v: two, at: i })
      i += 2
      continue
    }
    if (two === '=>' || (c === '=' && text[i + 1] !== '=')) return { ok: false, error: `"=" is not allowed (write == to compare): ${CONDITION_HELP}` }
    if (c === '>' || c === '<') {
      out.push({ t: 'op', v: c, at: i })
      i++
      continue
    }
    if (c === '!') {
      out.push({ t: 'not', v: c, at: i })
      i++
      continue
    }
    if (c === '(' || c === ')') {
      out.push({ t: c, v: c, at: i })
      i++
      continue
    }
    if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1)
      if (end < 0) return { ok: false, error: `a quote without its end in "${clip(text)}"` }
      out.push({ t: 'str', v: text.slice(i + 1, end), at: i })
      i = end + 1
      continue
    }
    const num = /^-?\d+(?:\.\d+)?/.exec(text.slice(i))
    if (num && (c === '-' ? /\d/.test(text[i + 1] ?? '') : true) && /[\d-]/.test(c)) {
      out.push({ t: 'num', v: num[0], at: i })
      i += num[0].length
      continue
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(text.slice(i))
    if (word) {
      const w = word[0]
      const after = text.slice(i + w.length).trimStart()
      if (after.startsWith('(') && w !== 'and' && w !== 'or' && w !== 'not') return { ok: false, error: `"${w}(...)": calls are not allowed, conditions never run code: ${CONDITION_HELP}` }
      if (w === 'and' || w === 'or' || w === 'not') out.push({ t: w, v: w, at: i })
      else if (w === 'true' || w === 'false') out.push({ t: 'bool', v: w, at: i })
      else if (w === 'null') out.push({ t: 'null', v: w, at: i })
      else out.push({ t: 'path', v: w, at: i })
      i += w.length
      continue
    }
    return { ok: false, error: `"${c}" is not allowed in "${clip(text)}": ${CONDITION_HELP}` }
  }
  return { ok: true, value: out }
}

/** A condition ("shows when"): paths, comparisons with literals, !, and/or, parentheses. Never code. */
export function parseCondition(text: string): Parsed<Condition> {
  const src = text.trim()
  if (!src) return { ok: false, error: `an empty condition: ${CONDITION_HELP}` }
  if (src.length > MAX_EXPRESSION) return { ok: false, error: `the condition is too long (${src.length} characters, at most ${MAX_EXPRESSION})` }
  const tokens = tokenize(src)
  if (!tokens.ok) return tokens
  const list = tokens.value
  let pos = 0
  const peek = () => list[pos]
  const fail = (why: string): Parsed<Condition> => ({ ok: false, error: `${why} in "${clip(src)}": ${CONDITION_HELP}` })

  const parseOr = (): Parsed<Condition> => {
    let left = parseAnd()
    while (left.ok && peek()?.t === 'or') {
      pos++
      const right = parseAnd()
      if (!right.ok) return right
      left = { ok: true, value: { kind: 'or', left: left.value, right: right.value } }
    }
    return left
  }
  const parseAnd = (): Parsed<Condition> => {
    let left = parseNot()
    while (left.ok && peek()?.t === 'and') {
      pos++
      const right = parseNot()
      if (!right.ok) return right
      left = { ok: true, value: { kind: 'and', left: left.value, right: right.value } }
    }
    return left
  }
  const parseNot = (): Parsed<Condition> => {
    if (peek()?.t === 'not') {
      pos++
      const of = parseNot()
      return of.ok ? { ok: true, value: { kind: 'not', of: of.value } } : of
    }
    return parseCompare()
  }
  const parseCompare = (): Parsed<Condition> => {
    const left = parseAtom()
    if (!left.ok) return left
    const op = peek()
    if (op?.t !== 'op') return left
    pos++
    const right = parseAtom()
    if (!right.ok) return right
    if (peek()?.t === 'op') return fail('two comparisons in a row (join them with and)')
    return { ok: true, value: { kind: 'compare', op: op.v as CompareOp, left: left.value, right: right.value } }
  }
  const parseAtom = (): Parsed<Condition> => {
    const tok = peek()
    if (!tok) return fail('it ends too early')
    pos++
    if (tok.t === '(') {
      const inner = parseOr()
      if (!inner.ok) return inner
      if (peek()?.t !== ')') return fail('a "(" without its ")"')
      pos++
      return inner
    }
    if (tok.t === 'num') return { ok: true, value: { kind: 'literal', value: Number(tok.v) } }
    if (tok.t === 'str') return { ok: true, value: { kind: 'literal', value: tok.v } }
    if (tok.t === 'bool') return { ok: true, value: { kind: 'literal', value: tok.v === 'true' } }
    if (tok.t === 'null') return { ok: true, value: { kind: 'literal', value: null } }
    if (tok.t === 'path') {
      const p = parsePath(tok.v)
      if (!p.ok) return { ok: false, error: p.error }
      return { ok: true, value: { kind: 'path', path: p.value } }
    }
    return fail(`"${tok.v}" is out of place`)
  }

  const result = parseOr()
  if (!result.ok) return result
  if (pos < list.length) return fail(`"${list[pos]!.v}" is out of place`)
  return result
}

// --- reading ------------------------------------------------------------------------------------

/** Reads a path's value from the game (or from sample values in previews). */
export type BindReader = (path: BindPath) => unknown

function truthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0
  return !!v
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v)
  return null
}

function valueOf(c: Condition, read: BindReader): unknown {
  switch (c.kind) {
    case 'literal':
      return c.value
    case 'path':
      return read(c.path)
    default:
      return evalCondition(c, read)
  }
}

/** Whether a condition holds now. Missing values are false; numbers compare as numbers, the rest as text. */
export function evalCondition(c: Condition, read: BindReader): boolean {
  switch (c.kind) {
    case 'literal':
      return truthy(c.value)
    case 'path':
      return truthy(read(c.path))
    case 'not':
      return !evalCondition(c.of, read)
    case 'and':
      return evalCondition(c.left, read) && evalCondition(c.right, read)
    case 'or':
      return evalCondition(c.left, read) || evalCondition(c.right, read)
    case 'compare': {
      const a = valueOf(c.left, read)
      const b = valueOf(c.right, read)
      const na = asNumber(a)
      const nb = asNumber(b)
      if (c.op === '==' || c.op === '!=') {
        const same = na !== null && nb !== null && typeof a !== 'boolean' && typeof b !== 'boolean' ? na === nb : (a ?? null) === (b ?? null) || String(a ?? '') === String(b ?? '')
        return c.op === '==' ? same : !same
      }
      if (na === null || nb === null) return false
      return c.op === '>' ? na > nb : c.op === '<' ? na < nb : c.op === '>=' ? na >= nb : na <= nb
    }
  }
}

/** "1:05" from seconds. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-6))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** A value as text in a format (none: as it is; numbers keep at most two decimals). */
export function formatValue(v: unknown, format: ValueFormat | null): string {
  if (v === undefined || v === null) return ''
  if (format === null) {
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)
    if (typeof v === 'boolean') return v ? 'On' : 'Off'
    if (Array.isArray(v)) return String(v.length)
    return typeof v === 'object' ? '' : String(v)
  }
  const n = asNumber(v)
  if (format === 'upper') return String(v).toUpperCase()
  if (format === 'lower') return String(v).toLowerCase()
  if (n === null) return String(v)
  if (format === 'clock') return clockText(n)
  if (format === 'percent') return `${Math.round(n * 100)}%`
  if (format === 'int') return String(Math.round(n))
  return n.toFixed(format.decimals)
}

/** A template's text now. */
export function fillTemplate(parts: readonly TemplatePart[], read: BindReader): string {
  let out = ''
  for (const p of parts) out += typeof p === 'string' ? p : formatValue(read(p.path), p.format)
  return out
}

/** A number from a binding: a path ("player.health") or a number written as text ("10"). */
export function parseNumberSource(value: string | number): Parsed<number | BindPath> {
  if (typeof value === 'number') return Number.isFinite(value) ? { ok: true, value } : { ok: false, error: 'not a finite number' }
  const t = value.trim()
  if (t && Number.isFinite(Number(t))) return { ok: true, value: Number(t) }
  return parsePath(t)
}

/** Reads a number source now (missing: 0). */
export function readNumber(source: number | BindPath, read: BindReader): number {
  if (typeof source === 'number') return source
  return asNumber(read(source)) ?? 0
}
