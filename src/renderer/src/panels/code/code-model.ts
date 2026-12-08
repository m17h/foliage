/**
 * Pure logic of the code view (panels/code): which files it opens, their
 * language, syntax tokens per line, search, what changed when the file did,
 * line jumps, links from error text to files, and the request "Ask the AI
 * about this" drafts. Unit tested (code-model.test.ts).
 */
import { parse, type ParsedToken, type TokenType } from 'sugar-high/core'
import { lang, languages } from 'sugar-high/lang'
import type { FileNode } from '@shared/project'
import { fileKind } from '../assets/file-types'

/** Larger files are not shown in the app ("Open in my editor" still works). */
export const MAX_VIEW_BYTES = 2 * 1024 * 1024
/** Above this the text shows without colors (tokenizing stays instant below it). */
export const MAX_HIGHLIGHT_CHARS = 400_000
/** Search stops counting here. */
export const MAX_MATCHES = 5000
/** "Ask the AI" quotes at most this many lines; longer selections are referred to by line numbers. */
export const MAX_QUOTED_LINES = 40

// --- which files -------------------------------------------------------------------

export interface CodeViewEntry {
  /** Double-click in Assets opens it in the code view (code and text files); otherwise only the menu offers it. */
  open: boolean
  /** Menu label. */
  label: 'View code' | 'View as text'
}

/**
 * How Assets offers a file to the code view. Code, JSON, config and text
 * files open on double-click; other JSON files the app has its own editor
 * for (scenes, reusable objects, sprite sheets...) are one menu item away
 * ("View as text"). Folders, images, models and sounds are not text.
 */
export function codeViewEntry(node: Pick<FileNode, 'kind' | 'name' | 'path' | 'ext'>): CodeViewEntry | null {
  if (node.kind !== 'file') return null
  const kind = fileKind(node as FileNode)
  if (kind === 'code') return { open: true, label: 'View code' }
  if (kind === 'json' || kind === 'config' || kind === 'markdown') return { open: true, label: 'View as text' }
  if (/\.json$/i.test(node.name)) return { open: false, label: 'View as text' }
  return null
}

// --- language and tokens -----------------------------------------------------------

const EXTRA_LANGUAGES: Record<string, string> = {
  mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  jsonc: 'json', json5: 'json', md: 'markdown', mdx: 'markdown', txt: 'plaintext', rst: 'plaintext', yml: 'yaml',
  htm: 'html', frag: 'glsl', vert: 'glsl', shader: 'glsl', hlsl: 'glsl', wgsl: 'rust', gd: 'python', gdscript: 'python',
  ps1: 'powershell', h: 'c', hpp: 'cpp', cc: 'cpp', cs: 'csharp', rs: 'rust', py: 'python', rb: 'ruby', kt: 'kotlin',
  ini: 'toml', cfg: 'toml', env: 'shell', gitignore: 'shell', editorconfig: 'toml',
}

/** sugar-high language name for a path (by extension); 'plaintext' when unknown. */
export function languageFor(path: string): string {
  const name = path.split('/').pop() ?? path
  const dot = name.lastIndexOf('.')
  const ext = (dot >= 0 ? name.slice(dot + 1) : name).toLowerCase()
  return EXTRA_LANGUAGES[ext] ?? lang(ext) ?? 'plaintext'
}

/** Short language label for the status line ("TypeScript", "JSON"). */
export function languageLabel(language: string): string {
  const labels: Record<string, string> = { javascript: 'JavaScript', typescript: 'TypeScript', json: 'JSON', markdown: 'Markdown', plaintext: 'Text', css: 'CSS', html: 'HTML', glsl: 'Shader', yaml: 'YAML', toml: 'Settings' }
  return labels[language] ?? language.charAt(0).toUpperCase() + language.slice(1)
}

/** Lines of a text, whatever the line endings. */
export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/)
}

export interface Token {
  type: TokenType | 'plain'
  value: string
}

/** Syntax tokens for every line (plain lines for very large files or text). */
export function tokenizeLines(text: string, language: string): Token[][] {
  const lines = splitLines(text)
  if (language === 'plaintext' || text.length > MAX_HIGHLIGHT_CHARS) return lines.map((line) => (line ? [{ type: 'plain', value: line }] : []))
  const config = languages.find((l) => l.id === language)?.config
  try {
    const parsed = parse(lines.join('\n'), config)
    const out = parsed.lines.map((line) => line.tokens.filter((t: ParsedToken) => t.type !== 'break' && t.value).map((t) => ({ type: t.type, value: t.value })))
    // The lexer keeps every character; if it ever disagrees with the text, show the text as it is.
    if (out.length !== lines.length || out.some((tokens, i) => tokens.map((t) => t.value).join('') !== lines[i])) throw new Error('mismatch')
    return out
  } catch {
    return lines.map((line) => (line ? [{ type: 'plain', value: line }] : []))
  }
}

// --- search ------------------------------------------------------------------------

export interface Match {
  /** 0-based line. */
  line: number
  start: number
  end: number
}

/** Places where `query` appears (any case), in reading order. */
export function findMatches(lines: readonly string[], query: string): Match[] {
  const needle = query.toLowerCase()
  if (!needle) return []
  const out: Match[] = []
  for (let line = 0; line < lines.length && out.length < MAX_MATCHES; line++) {
    const hay = lines[line]!.toLowerCase()
    let from = 0
    for (;;) {
      const at = hay.indexOf(needle, from)
      if (at < 0 || out.length >= MAX_MATCHES) break
      out.push({ line, start: at, end: at + needle.length })
      from = at + needle.length
    }
  }
  return out
}

/** The match to show first: the first one at or after `line` (0-based), else the first. */
export function nearestMatch(matches: readonly Match[], line: number): number {
  if (!matches.length) return -1
  const index = matches.findIndex((m) => m.line >= line)
  return index < 0 ? 0 : index
}

/** "Go to line": a find query like ":42" names a line (1-based). */
export function lineQuery(query: string): number | null {
  const m = /^\s*:(\d{1,7})\s*$/.exec(query)
  return m ? Number(m[1]) : null
}

export interface Segment {
  type: Token['type']
  text: string
  /** 0: none, 1: a search hit, 2: the current hit. */
  mark: 0 | 1 | 2
}

/** Splits a line's tokens where search hits start and end. `ranges` are [start, end, mark] in the line, sorted. */
export function segmentLine(tokens: readonly Token[], ranges: ReadonlyArray<readonly [number, number, 1 | 2]>): Segment[] {
  if (!ranges.length) return tokens.map((t) => ({ type: t.type, text: t.value, mark: 0 }))
  const out: Segment[] = []
  let offset = 0
  for (const token of tokens) {
    const end = offset + token.value.length
    let cursor = offset
    for (const [rs, re, mark] of ranges) {
      if (re <= cursor || rs >= end) continue
      const s = Math.max(rs, cursor)
      const e = Math.min(re, end)
      if (s > cursor) out.push({ type: token.type, text: token.value.slice(cursor - offset, s - offset), mark: 0 })
      out.push({ type: token.type, text: token.value.slice(s - offset, e - offset), mark })
      cursor = e
    }
    if (cursor < end) out.push({ type: token.type, text: token.value.slice(cursor - offset), mark: 0 })
    offset = end
  }
  return out
}

/** A line's segments with the parts that are live numbers grouped (each keeps its own colors and marks). */
export function liveSegments<L extends { column: number; endColumn: number }>(segments: readonly Segment[], live: readonly L[]): Array<Segment | { live: L; segments: Segment[] }> {
  const sorted = [...live].sort((a, b) => a.column - b.column)
  const out: Array<Segment | { live: L; segments: Segment[] }> = []
  let offset = 0
  let k = 0
  let group: { live: L; segments: Segment[] } | null = null
  for (const s of segments) {
    let text = s.text
    let at = offset
    while (text.length) {
      while (k < sorted.length && sorted[k]!.endColumn <= at) {
        if (group && group.live === sorted[k]) group = null
        k++
      }
      const next = sorted[k]
      if (!next || next.column >= at + text.length) {
        out.push({ ...s, text })
        at += text.length
        text = ''
        break
      }
      if (next.column > at) {
        const cut = next.column - at
        out.push({ ...s, text: text.slice(0, cut) })
        text = text.slice(cut)
        at += cut
        continue
      }
      // Inside the live number.
      const cut = Math.min(text.length, next.endColumn - at)
      if (!group || group.live !== next) {
        group = { live: next, segments: [] }
        out.push(group)
      }
      group.segments.push({ ...s, text: text.slice(0, cut) })
      text = text.slice(cut)
      at += cut
    }
    offset += s.text.length
  }
  return out
}

// --- live reload -------------------------------------------------------------------

/**
 * The lines of `next` that differ from `previous` (0-based, end exclusive),
 * found by trimming the lines both share at the start and the end; null when
 * nothing changed. Lights up what the AI just changed.
 */
export function changedLines(previous: string, next: string): { start: number; end: number } | null {
  if (previous === next) return null
  const a = splitLines(previous)
  const b = splitLines(next)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let tailA = a.length
  let tailB = b.length
  while (tailA > start && tailB > start && a[tailA - 1] === b[tailB - 1]) {
    tailA--
    tailB--
  }
  // Only lines removed: mark the line where they were.
  if (tailB === start) return { start: Math.min(start, b.length - 1), end: Math.min(start, b.length - 1) + 1 }
  return { start, end: tailB }
}

/** Whether a file change event is about the shown file (paths compared as the project writes them). */
export function sameFile(a: string, b: string): boolean {
  const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '')
  return norm(a) === norm(b)
}

/** A requested line (1-based) kept inside the file. */
export function clampLine(line: number | undefined, count: number): number | null {
  if (line === undefined || !Number.isFinite(line)) return null
  return Math.min(Math.max(1, Math.floor(line)), Math.max(1, count))
}

// --- errors link to code -----------------------------------------------------------

export interface TextPart {
  text: string
  link?: { file: string; line?: number }
}

const LOCATION = /([A-Za-z0-9_.\-/]+\.(?:ts|tsx|js|jsx|mjs|cjs|json)):(\d+)(?::\d+)?/g

/**
 * Splits text (a stack trace, a build message) into plain parts and links
 * for `file:line` places that are project files (`exists`), so engine and
 * library places stay plain text.
 */
export function linkLocations(text: string, exists: (file: string) => boolean): TextPart[] {
  const out: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(LOCATION)) {
    const file = m[1]!.replace(/^\.\//, '')
    if (!exists(file)) continue
    if (m.index! > last) out.push({ text: text.slice(last, m.index) })
    out.push({ text: m[0], link: { file, line: Number(m[2]) } })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

// --- "Ask the AI about this" -------------------------------------------------------

export interface AskInput {
  /** What the file is, for the request: a project path or "the engine's built-in Patroller behavior (Patroller.ts)". */
  label: string
  /** 1-based line range; omitted for the whole file. */
  from?: number
  to?: number
  /** The lines asked about (quoted when short). */
  code?: string
  language?: string
}

/** The request drafted into the AI's message box (the user adds their question and sends it). */
export function askRequest(input: AskInput): string {
  if (!input.from) return `About ${input.label} (the whole file):\n\nMy question: `
  const to = input.to && input.to > input.from ? input.to : input.from
  const where = to === input.from ? `line ${input.from}` : `lines ${input.from}–${to}`
  const lines = input.code === undefined ? [] : splitLines(input.code)
  const quote = input.code !== undefined && lines.length <= MAX_QUOTED_LINES
    ? `\n\n\`\`\`${input.language && input.language !== 'plaintext' ? input.language : ''}\n${input.code.replace(/\s+$/, '')}\n\`\`\``
    : ''
  return `About ${input.label}, ${where}:${quote}\n\nMy question: `
}

// --- behavior cards ----------------------------------------------------------------

/**
 * Where a behavior's code is, from its registry source: a project file
 * ("behaviors/Player.ts") or an engine behavior ("engine:Patroller.ts") whose
 * built-in code the app has (`hasBuiltin`); null when there is none to show.
 */
export function codeSource(source: string | undefined, name: string, hasBuiltin: (name: string) => boolean): { path: string } | { engine: string } | null {
  if (!source) return null
  if (source.startsWith('engine:')) return hasBuiltin(name) ? { engine: name } : null
  if (/^[a-z]+:/i.test(source) || source.startsWith('/') || source.includes('..')) return null
  return { path: source.replaceAll('\\', '/') }
}

/**
 * The file Find's "Show me" opens: the code of the first behavior on the
 * selected object (`behaviorSources`, in card order), else the game's entry
 * file, else the first code file in behaviors/.
 */
export function firstCodeFile(
  behaviorSources: ReadonlyArray<ReturnType<typeof codeSource>>,
  projectFiles: readonly string[],
): { path: string } | { engine: string } | null {
  const own = behaviorSources.find((s) => s && 'path' in s && projectFiles.includes(s.path))
  if (own) return own
  const engine = behaviorSources.find((s) => s && 'engine' in s)
  if (engine) return engine
  const entry = ['game.ts', 'game.js'].find((f) => projectFiles.includes(f))
  if (entry) return { path: entry }
  const behavior = projectFiles.filter((f) => /^behaviors\/.+\.(ts|js)$/i.test(f)).sort()[0]
  return behavior ? { path: behavior } : null
}

export type ReloadResult =
  | { kind: 'missing' }
  | { kind: 'same' }
  | { kind: 'too-large'; size: number }
  /** `lines`: what changed (0-based, end exclusive), null when there was no earlier text to compare with. */
  | { kind: 'changed'; text: string; lines: { start: number; end: number } | null }

/** What the code view does when the shown file changed on disk: `previous` is the text shown, `next` the file now (null: gone). */
export function reloadResult(previous: string | null, next: string | null): ReloadResult {
  if (next === null) return { kind: 'missing' }
  if (next === previous) return { kind: 'same' }
  if (next.length > MAX_VIEW_BYTES) return { kind: 'too-large', size: next.length }
  return { kind: 'changed', text: next, lines: previous === null ? null : changedLines(previous, next) }
}
