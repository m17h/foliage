/**
 * Play builds in the editor: every live number of a project file becomes a
 * read from the game's live table, so the editor can change it while the
 * game runs (`set-live-value`), with no restart.
 *
 *   const JUMP = 7          →  let   JUMP = __flv(0, 7)
 *   { speed: 4.5 }          →  { speed: __flv(1, 4.5) }
 *   (last line, added)          function __flv(i, v) { … }  + JUMP's setter
 *
 * The literal stays as the fallback (what the game reads until the editor
 * changes it). `const` becomes `let  ` (same length) only for module-level
 * names the game changes in place (`binding`). Lines never move: the reads
 * are written on the literal's own line and the helper after the last line,
 * and an inline source map points every column back at the file, so errors
 * and stack traces show the code as it is on disk.
 *
 * Exported games never use this: only the editor's Play build adds the
 * plugin (main/game/builder.ts), never main/export.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, relative, sep } from 'node:path'
import type { Loader, Plugin } from 'esbuild'
import type { LiveBuildInfo, LiveValue } from '@shared/live-numbers/format'
import { wordsPattern } from '@shared/live-numbers/words'
import { FILL_HELPER } from './words'
import { scanLiveNumbers, type ScanResult, type ScannedNumber } from './scan'

/** Name of the read helper each transformed file gets (esbuild renames it per module when needed). */
export const READ_HELPER = '__flv'

export interface TransformResult {
  code: string
  /** The numbers made live, in helper slot order (slot i is `ids[i]`). */
  numbers: ScannedNumber[]
}

// --- source map --------------------------------------------------------------------------------------

/** Where tokens start on a line (words, numbers, each other character). */
const TOKEN = /[A-Za-z_$][\w$]*|\d[\w.]*|[^\s\w$]/g

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function vlq(value: number): string {
  let v = value < 0 ? (-value << 1) | 1 : value << 1
  let out = ''
  do {
    let digit = v & 31
    v >>>= 5
    if (v > 0) digit |= 32
    out += B64[digit]
  } while (v > 0)
  return out
}

/**
 * Mappings for a text whose lines are the source's lines with some spans
 * replaced (`edits`, sorted, each on one line), plus added lines at the end.
 */
function mappingsFor(source: string, edits: readonly { start: number; end: number; text: string }[], addedLines: number): string {
  const lineStarts = [0]
  for (let i = 0; i < source.length; i++) {
    const ch = source.charCodeAt(i)
    if (ch === 10) lineStarts.push(i + 1)
    else if (ch === 13) {
      if (source.charCodeAt(i + 1) === 10) i++
      lineStarts.push(i + 1)
    }
  }
  const lineOf = (offset: number) => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid]! <= offset) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const byLine = new Map<number, { start: number; end: number; text: string }[]>()
  for (const e of edits) {
    const line = lineOf(e.start)
    byLine.set(line, [...(byLine.get(line) ?? []), e])
  }
  let prevSrcLine = 0
  let prevSrcCol = 0
  const lines: string[] = []
  for (let line = 0; line < lineStarts.length; line++) {
    let prevGenCol = 0
    const segs: string[] = []
    const seg = (genCol: number, srcCol: number) => {
      segs.push(vlq(genCol - prevGenCol) + vlq(0) + vlq(line - prevSrcLine) + vlq(srcCol - prevSrcCol))
      prevGenCol = genCol
      prevSrcLine = line
      prevSrcCol = srcCol
    }
    // A segment where each token starts (so every position maps exactly), and around each replaced literal.
    const from = lineStarts[line]!
    const to = line + 1 < lineStarts.length ? lineStarts[line + 1]! : source.length
    const lineText = source.slice(from, to)
    const lineEdits = byLine.get(line) ?? []
    const points: { col: number; kind: 0 | 1 | 2; edit?: (typeof lineEdits)[number] }[] = [{ col: 0, kind: 0 }]
    for (const m of lineText.matchAll(TOKEN)) points.push({ col: m.index, kind: 0 })
    for (const e of lineEdits) {
      points.push({ col: e.start - from, kind: 1, edit: e })
      points.push({ col: e.end - from, kind: 2, edit: e })
    }
    points.sort((a, b) => a.col - b.col || b.kind - a.kind)
    let shift = 0
    let inside = 0
    let last = -1
    for (const p of points) {
      if (p.kind === 1) {
        if (p.col + shift > last) seg(p.col + shift, p.col)
        last = p.col + shift
        inside++
        shift += p.edit!.text.length - (p.edit!.end - p.edit!.start)
        continue
      }
      if (p.kind === 2) {
        inside--
        if (p.col + shift > last) seg(p.col + shift, p.col)
        last = p.col + shift
        continue
      }
      if (inside > 0 || p.col + shift <= last) continue
      seg(p.col + shift, p.col)
      last = p.col + shift
    }
    lines.push(segs.join(','))
  }
  for (let i = 0; i < addedLines; i++) lines.push('')
  return lines.join(';')
}

// --- the transform -----------------------------------------------------------------------------------

/**
 * The file's text with its live numbers made live (null when it has none or
 * starts with a `#!` line). `scan` must be of this exact text.
 */
export function transformLiveNumbers(text: string, scan: ScanResult): TransformResult | null {
  // A #! line must stay first; a file that already uses the helper's name is left as it is.
  if (text.startsWith('#!') || text.includes(READ_HELPER) || text.includes(FILL_HELPER)) return null
  // A literal over two lines (a string with a line break escape) stays as it is.
  const numbers = scan.numbers.filter((n) => !n.still && (n.live || !/[\r\n]/.test(text.slice(n.span[0], n.span[1]))))
  if (!numbers.length) return null
  const edits: { start: number; end: number; text: string }[] = []
  const lets = new Set<number>()
  numbers.forEach((n, slot) => {
    if (n.live) edits.push(...n.live(slot))
    else edits.push({ start: n.span[0], end: n.span[1], text: `${READ_HELPER}(${slot}, ${text.slice(n.span[0], n.span[1])})` })
    if (n.binding?.constAt !== undefined && text.startsWith('const', n.binding.constAt)) lets.add(n.binding.constAt)
  })
  for (const at of lets) edits.push({ start: at, end: at + 5, text: 'let  ' })
  edits.sort((a, b) => a.start - b.start)
  for (let i = 1; i < edits.length; i++) if (edits[i]!.start < edits[i - 1]!.end) return null
  let code = ''
  let cursor = 0
  for (const e of edits) {
    code += text.slice(cursor, e.start) + e.text
    cursor = e.end
  }
  code += text.slice(cursor)
  const ids = JSON.stringify(numbers.map((n) => n.id))
  const binds = numbers
    .map((n, slot) => (n.binding ? `__fl.bind(${slot}, (v) => { ${n.binding.code} })` : null))
    .filter(Boolean)
  const tail = [
    '',
    `;function ${READ_HELPER}(i, v) { const t = ${READ_HELPER}.t || (${READ_HELPER}.t = globalThis.__foliageLive?.file(${ids})); return t ? t(i, v) : v }${numbers.some((n) => n.live && n.holes) ? ` function ${FILL_HELPER}(i, p, h) { return ${READ_HELPER}(i, p).replace(/\\x01(\\d+)\\x01/g, (_, k) => String(h[k])) }` : ''}`,
    binds.length ? `{ const __fl = globalThis.__foliageLive?.file(${ids}); if (__fl) { ${binds.join('; ')} } }` : '',
  ]
  code += tail.join('\n')
  const map = {
    version: 3,
    sources: [basename(scan.file)],
    sourcesContent: [text],
    names: [],
    mappings: mappingsFor(text, edits, tail.length - 1),
  }
  code += `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}\n`
  return { code, numbers }
}

// --- the bundle's shape --------------------------------------------------------------------------------

/** A value as esbuild prints it in `__flv(3, <value>)`. */
const PRINTED_VALUE = String.raw`(?:-?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|-?0x[\da-f]+|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\x60(?:[^\x60\\$]|\\.)*\x60|true|false|!0|!1)`
const READ_CALL = new RegExp(String.raw`\b((?:${READ_HELPER}|${FILL_HELPER})\d*)\((\d+), ${PRINTED_VALUE}(?=[,)])`, 'gi')

/** A hash of the bundle with every live value blanked: two bundles with the same shape differ only in live values. */
export function liveShape(js: Uint8Array): string {
  // The helper, delimiters and escapes are ASCII. Use a one-byte string
  // for the regex and hash the same bytes back, including any UTF-8 text.
  // This avoids decoding and re-encoding the entire engine for each edit.
  const bytes = Buffer.from(js.buffer, js.byteOffset, js.byteLength).toString('latin1')
  return createHash('sha1').update(bytes.replace(READ_CALL, '$1($2,_'), 'latin1').digest('hex')
}

// --- the esbuild plugin -----------------------------------------------------------------------------------

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/i

function loaderFor(path: string): Loader {
  const lower = path.toLowerCase()
  if (lower.endsWith('.tsx')) return 'tsx'
  if (/\.[cm]?ts$/.test(lower)) return 'ts'
  if (lower.endsWith('.jsx')) return 'jsx'
  return 'js'
}

export interface LivePluginOptions {
  projectRoot: string
  /** True for a path inside the project folder (not its node_modules). */
  isProjectFile(path: string): boolean
}

export interface LivePlugin {
  plugin: Plugin
  /** What the last build made live (call after it ends, with its output and project inputs). */
  info(js: Uint8Array, inputs: readonly string[]): LiveBuildInfo
}

/** Scans kept between builds, by file and content (a rebuild only scans what changed). */
interface Cached {
  hash: string
  result: TransformResult | null
}

export function createLivePlugin(options: LivePluginOptions): LivePlugin {
  const cache = new Map<string, Cached>()
  const toPosix = (path: string) => path.split(sep).join('/')
  const plugin: Plugin = {
    name: 'foliage-live-numbers',
    setup(build) {
      build.onLoad({ filter: CODE_FILE, namespace: 'file' }, async (args) => {
        const path = args.path
        if (/\.d\.[cm]?ts$/i.test(path) || !options.isProjectFile(path)) return undefined
        const file = toPosix(relative(options.projectRoot, path))
        if (file.split('/').some((part) => part.startsWith('.') || part === 'node_modules')) return undefined
        let text: string
        try {
          text = await readFile(path, 'utf8')
        } catch {
          return undefined
        }
        const hash = createHash('sha1').update(text).digest('hex')
        let cached = cache.get(file)
        if (!cached || cached.hash !== hash) {
          const scan = scanLiveNumbers(text, file)
          cached = { hash, result: scan.error ? null : transformLiveNumbers(text, scan) }
          cache.set(file, cached)
        }
        if (!cached.result) return { contents: text, loader: loaderFor(path) }
        return { contents: cached.result.code, loader: loaderFor(path) }
      })
    },
  }
  return {
    plugin,
    info(js, inputs) {
      const files: Record<string, string> = {}
      const values: Record<string, LiveValue> = {}
      const used = new Set(inputs)
      for (const [file, cached] of cache) {
        if (!used.has(file)) {
          cache.delete(file)
          continue
        }
        files[file] = cached.hash
        for (const n of cached.result?.numbers ?? []) values[n.id] = gameValueOf(n)
      }
      return { shape: liveShape(js), files, values }
    },
  }
}

/** A number's value as the game reads it from the code (a `0x` color is a number, a string color its text). */
export function gameValueOf(n: ScannedNumber): LiveValue {
  if (n.kind === 'text') return wordsPattern(n, String(n.value))
  if (n.kind === 'color') return n.colorStyle === 'number' ? parseInt(n.raw.slice(2), 16) : n.css ? n.raw : n.raw.slice(1, -1)
  return n.value
}
