/**
 * Words written in game code, as people edit them. A line of speech, a hint,
 * a button's name: a string, a template with values in it
 * (`Steer with ${keys.move}.`), or the text between the tags of some HTML.
 * People see "Steer with {move}.": each `${…}` is a named hole they can move
 * or leave out, never the code in it.
 *
 * This is the pure part: holes, how words are written as code, how the
 * running game gets them (a pattern whose holes are filled in where the code
 * runs), and finding which words of the code are the ones on the screen.
 */

/** A value the game puts into words: its short name and the code it comes from. */
export interface WordHole {
  name: string
  code: string
}

/** What a text in code needs besides its value to be written back. */
export interface WordsInCode {
  /** The code as it is written (with its quotes; for text between HTML tags: without). */
  raw: string
  holes?: readonly WordHole[]
  /** Text between the tags of HTML in the code: `&`, `<` and `>` are written as entities. */
  html?: boolean
  /** The quote around the string the words are in, when `raw` does not start with it (HTML). */
  quote?: string
}

const HOLE = /\{([^{}]{1,40})\}/g

/** "Steer with {move}." as its texts and the holes between them (by index); an unknown {name} is plain text. */
export function splitHoles(value: string, holes: readonly WordHole[] | undefined): (string | number)[] {
  if (!holes?.length) return [value]
  const out: (string | number)[] = []
  let at = 0
  for (const m of value.matchAll(HOLE)) {
    const index = holes.findIndex((h) => h.name === m[1])
    if (index < 0) continue
    if (m.index > at) out.push(value.slice(at, m.index))
    out.push(index)
    at = m.index + m[0].length
  }
  if (at < value.length) out.push(value.slice(at))
  return out
}

/** The holes that `value` no longer has: what the game would not show any more. */
export function missingHoles(value: string, holes: readonly WordHole[] | undefined): string[] {
  const used = new Set(splitHoles(value, holes).filter((p) => typeof p === 'number'))
  return [...new Set((holes ?? []).filter((_, i) => !used.has(i)).map((h) => h.name))].filter((name) => !(holes ?? []).some((h, i) => h.name === name && used.has(i)))
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: '\u00a0' }

export function decodeHtml(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, name: string) => ENTITIES[name]!)
}

export function encodeHtml(text: string): string {
  return text
    .replace(/&(?![a-z]{2,8};|#\d{1,6};)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\u00a0/g, '&nbsp;')
}

/** Text as it stands between the quotes of a string (or the backticks of a template). */
export function escapeText(text: string, quote: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '\\') out += '\\\\'
    else if (ch === quote) out += `\\${quote}`
    else if (quote === '`' && ch === '$' && text[i + 1] === '{') out += '\\$'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (ch < ' ' || ch === '\u2028' || ch === '\u2029') out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    else out += ch
  }
  return out
}

/** What a string's raw code says (`it\'s` → "it's"); null for escapes that are not handled. */
export function unescapeText(raw: string): string | null {
  let ok = true
  const text = raw.replace(/\\(?:u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]{1,6})\}|x([0-9a-fA-F]{2})|\r\n|([\s\S]))/g, (all, u4?: string, u?: string, x?: string, ch?: string) => {
    const code = u4 ?? u ?? x
    if (code !== undefined) {
      const n = parseInt(code, 16)
      if (n > 0x10ffff) return (ok = false), ''
      return String.fromCodePoint(n)
    }
    if (ch === undefined || ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029') return ''
    if (ch === 'n') return '\n'
    if (ch === 't') return '\t'
    if (ch === 'r') return '\r'
    if (/[0-9bfvux]/.test(ch)) ok = false
    return ch
  })
  return ok ? text : null
}

/** The code for new words, written the way the old ones were (quotes, template, HTML). */
export function wordsCode(n: WordsInCode, value: string): string {
  const quote = n.quote ?? (n.raw[0] === "'" || n.raw[0] === '`' ? n.raw[0] : '"')
  const inner = splitHoles(value, n.holes)
    .map((part) => (typeof part === 'number' ? `\${${n.holes![part]!.code}}` : escapeText(n.html ? encodeHtml(part) : part, quote)))
    .join('')
  return n.html ? inner : `${quote}${inner}${quote}`
}

/** Marks a hole in the pattern the game reads: "Steer with \u00010\u0001.". */
export const HOLE_MARK = '\u0001'

/** The words as the running game reads them: holes as marks, HTML as HTML. */
export function wordsPattern(n: Pick<WordsInCode, 'holes' | 'html'>, value: string): string {
  if (!n.holes?.length && !n.html) return value
  return splitHoles(value, n.holes)
    .map((part) => (typeof part === 'number' ? `${HOLE_MARK}${part}${HOLE_MARK}` : n.html ? encodeHtml(part) : part))
    .join('')
}

// --- finding the words on the screen ------------------------------------------------------------------

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/** A test for "these words, whatever is in their holes"; null when they have no letters of their own. */
export function wordsMatcher(value: string, holes: readonly WordHole[] | undefined): { test: RegExp; inside: RegExp; letters: number } | null {
  const parts = splitHoles(value, holes)
  const letters = parts.reduce<number>((n, p) => n + (typeof p === 'string' ? (p.match(/[\p{L}\p{N}]/gu)?.length ?? 0) : 0), 0)
  if (!letters) return null
  const body = parts
    .map((p) => (typeof p === 'number' ? '[\\s\\S]*?' : escapeRegExp(p.replace(/\s+/g, ' ')).replace(/ /g, '\\s*')))
    .join('')
    .replace(/^(?:\\s\*)+|(?:\\s\*)+$/g, '')
  return { test: new RegExp(`^\\s*${body}\\s*$`, 'iu'), inside: new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'iu'), letters }
}

export interface WordsLike {
  value: unknown
  holes?: readonly WordHole[]
}

/**
 * The words of the code that `said` (what is on the screen) is made of, best first: the ones that
 * say exactly this, else the ones found inside it, longest first.
 */
export function matchWords<T extends WordsLike>(said: string, items: readonly T[], max = 6): T[] {
  const text = flat(said)
  if (!text) return []
  const whole: { item: T; letters: number }[] = []
  const inside: { item: T; letters: number; at: number; end: number }[] = []
  for (const item of items) {
    if (typeof item.value !== 'string') continue
    const m = wordsMatcher(item.value, item.holes)
    if (!m) continue
    // A line that is mostly holes ("{a}: {b}") fits anything: only as good as its own letters.
    if (m.test.test(text)) whole.push({ item, letters: m.letters })
    else if (m.letters >= 3) {
      const hit = m.inside.exec(text)
      if (hit) inside.push({ item, letters: m.letters, at: hit.index, end: hit.index + hit[0].length })
    }
  }
  if (whole.length) {
    const best = Math.max(...whole.map((w) => w.letters))
    return whole.filter((w) => w.letters === best).slice(0, max).map((w) => w.item)
  }
  inside.sort((a, b) => b.letters - a.letters)
  const taken: { at: number; end: number }[] = []
  const out: typeof inside = []
  for (const hit of inside) {
    if (taken.some((t) => hit.at < t.end && hit.end > t.at)) continue
    taken.push(hit)
    out.push(hit)
  }
  return out.sort((a, b) => a.at - b.at).slice(0, max).map((h) => h.item)
}

/**
 * Text on the screen with one set of words changed for another, the values in its holes kept
 * ("Steer with WASD." and "Steer with {move}." → "Use {move} to steer." is "Use WASD to steer.");
 * null when these words are not in it. `from` and `to` are patterns (`wordsPattern`).
 */
export function swapWords(shown: string, from: string, to: string): string | null {
  if (!from.includes(HOLE_MARK)) {
    if (!from || !shown.includes(from)) return null
    return shown.replace(from, () => to)
  }
  const marks: number[] = []
  const parts = from.split(new RegExp(`${HOLE_MARK}(\\d+)${HOLE_MARK}`))
  let source = ''
  parts.forEach((p, i) => {
    if (i % 2) {
      marks.push(Number(p))
      source += '([\\s\\S]*?)'
    } else source += escapeRegExp(p)
  })
  if (parts.every((p, i) => i % 2 || !/[\p{L}\p{N}]/u.test(p))) return null
  const hit = new RegExp(`^${source}$`).exec(shown)
  if (!hit) return null
  const values = new Map(marks.map((m, i) => [m, hit[i + 1] ?? '']))
  return to.replace(new RegExp(`${HOLE_MARK}(\\d+)${HOLE_MARK}`, 'g'), (_, i: string) => values.get(Number(i)) ?? '')
}
