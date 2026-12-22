/**
 * Writing a live number back into its file: exactly that literal changes, the
 * rest of the file stays byte for byte (formatting, line endings, comments).
 *
 * Safety first: the value is found again by its anchor and must still be what
 * the editor saw (`expect`); if Claude changed the code meanwhile and the
 * anchor moved, it is found by its name, behavior, kind and value, but only
 * when exactly one place matches. Otherwise nothing is written and the answer
 * says why in plain words. The new text is read again before it is written:
 * it must parse and have the new value at the same place.
 */
import {
  fitsKind,
  literalText,
  sameLiveValue,
  type LiveNumber,
  type LiveScan,
  type LiveValue,
  type LiveWriteRequest,
} from '@shared/live-numbers/format'
import { isKeptWords, keepWords, scanLiveNumbers, type ScanResult, type ScannedNumber } from './scan'

export type LiveRewrite =
  | { ok: true; text: string; scan: ScanResult; number: ScannedNumber; from: string; to: string }
  | { ok: false; error: string; scan: ScanResult }

/** `default.setup.update.wobble@n1` → "wobble@n1". */
const anchorTail = (anchor: string) => anchor.slice(anchor.lastIndexOf('.', anchor.indexOf('@')) + 1)

const shown = (n: Pick<LiveNumber, 'kind'>, value: LiveValue) => (n.kind === 'text' ? JSON.stringify(value) : String(value))

/** Finds the value the editor saw (by anchor, else by name when exactly one place matches). */
export function locate(scan: ScanResult, request: Pick<LiveWriteRequest, 'anchor' | 'kind' | 'expect' | 'label' | 'section'>): { number: ScannedNumber } | { error: string } {
  const at = scan.numbers.find((n) => n.anchor === request.anchor && n.kind === request.kind)
  if (at && sameLiveValue(at.value, request.expect)) return { number: at }
  // Found again by what it is: the same kind, behavior and value, under the same name (its label, or the last part of its anchor).
  const tail = anchorTail(request.anchor)
  const alike = scan.numbers.filter((n) => n.kind === request.kind && n.section === request.section && sameLiveValue(n.value, request.expect) && (n.label === request.label || anchorTail(n.anchor) === tail))
  if (alike.length === 1) return { number: alike[0]! }
  const name = `"${request.label}"`
  if (alike.length > 1) return { error: `The code around ${name} changed and ${alike.length} places now look like it, so nothing was written (to be sure the right number changes).` }
  if (at) return { error: `${name} is ${shown(at, at.value)} in the code now (it was changed meanwhile), so it was left as it is.` }
  return { error: `${name} isn't in ${scan.file} anymore (the code changed), so nothing was written.` }
}

/** The literal's new code, with brackets where a minus sign would join the one before (`a-(-2)`). */
function codeFor(text: string, n: ScannedNumber, value: LiveValue): string {
  let code = literalText(n, value)
  if (n.kind === 'number' && code.startsWith('-')) {
    const joins = n.span[0] > 0 && (text[n.span[0] - 1] === '-' || text[n.span[0] - 1] === '+')
    const after = text.slice(n.span[1]).trimStart()
    if (joins || after.startsWith('**')) code = `(${code})`
  }
  return code
}

/** The file's text with one live number changed (or why it can't be). */
export function rewriteLiveNumber(text: string, request: LiveWriteRequest): LiveRewrite {
  const scan = scanLiveNumbers(text, request.file)
  if (scan.error) return { ok: false, error: `${request.file} can't be read as code right now (${scan.error.split('\n')[0]}), so nothing was written.`, scan }
  if (!fitsKind(request.kind, request.value)) return { ok: false, error: `That isn't a value "${request.label}" can take.`, scan }
  const found = locate(scan, request)
  if ('error' in found) return { ok: false, error: found.error, scan }
  const n = found.number
  const code = codeFor(text, n, request.value)
  const next = text.slice(0, n.span[0]) + code + text.slice(n.span[1])
  // Read the result again: it must parse and have the new value where the old one was.
  // Words stay words whatever they say now ("Go"): the anchor is kept for this session.
  const words = n.words ? (n.wordsAnchor ?? n.anchor) : null
  const kept = words !== null && !isKeptWords(request.file, words)
  if (kept) keepWords(request.file, words)
  const after = scanLiveNumbers(next, request.file)
  const again = words !== null ? after.numbers.find((m) => m.words && m.span[0] === n.span[0]) : after.numbers.find((m) => m.anchor === n.anchor && m.kind === n.kind)
  const expected = n.kind === 'number' ? Number(code.replace(/[()]/g, '')) : request.value
  const reads = n.words
    ? !!again && next.slice(again.span[0], again.span[1]) === code
    : !!again && sameLiveValue(again.value, expected) && after.numbers.length === scan.numbers.length
  if (after.error || !again || !reads) {
    if (kept) keepWords(request.file, words, false)
    return { ok: false, error: `"${request.label}" couldn't be written safely (the code would read differently), so nothing was changed.`, scan }
  }
  return { ok: true, text: next, scan: after, number: again, from: text.slice(n.span[0], n.span[1]), to: code }
}

/** A scan as the renderer gets it (without the build's own fields). */
export function publicScan(scan: ScanResult): LiveScan {
  return {
    file: scan.file,
    hash: scan.hash,
    ...(scan.error ? { error: scan.error } : {}),
    ...(scan.uses ? { uses: scan.uses } : {}),
    numbers: scan.numbers.map(publicNumber),
  }
}

export function publicNumber(n: ScannedNumber): LiveNumber {
  const { span: _span, binding: _binding, live: _live, still: _still, wordsAnchor: _wordsAnchor, ...rest } = n
  return rest
}
