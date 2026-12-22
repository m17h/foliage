/**
 * The game's files for Codex and its sub-agents: find, search, read, write,
 * edit, delete. Codex's own shell and file tools stay off (codex-session.ts)
 * because they know nothing of the user's locks, permission mode or Undo;
 * these go through the same protection as Claude's writes (file-writes.ts).
 *
 * - Only inside the conversation's game folder. Every path is followed to the
 *   file it really is (links, Windows short names, "name." and "name:stream"),
 *   and that path is the one checked, changed and recorded.
 * - The user is asked about a change only when it can be made, and it is worked
 *   out again after they answered: the file may have changed meanwhile.
 * - A whole file is replaced only when all of its current version was read, so
 *   what the user saved since is never written over unseen.
 */
import { randomBytes } from 'node:crypto'
import { access, chmod, constants, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { createContext, Script } from 'node:vm'
import { tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { PROJECT_DATA_DIRS } from '../../shared/project'
import { sha256Hex } from '../project/editor-writes'
import { writeTurn } from '../project/write-turn'
import type { FileWrites } from './file-writes'
import { insideProject } from './mapping'
import { editedText, isScenePath, sceneRefusal, sceneTextProblems } from './scene-lock-guard'
import { listCheckable } from './shell-file-check'

/** The names Claude Code has for the same actions: permissions, labels and diffs in chat work by them. */
export const FILE_TOOLS: Readonly<Record<string, string>> = {
  find_files: 'Glob', search_files: 'Grep', read_file: 'Read',
  write_file: 'Write', edit_file: 'MultiEdit', delete_file: 'Delete',
}

const MAX_TEXT = 10 * 1024 * 1024
const MAX_IMAGE = 5 * 1024 * 1024
const MAX_WRITE = 2_000_000
/** One answer: Codex cuts longer ones in the middle. */
const MAX_SHOWN = 30_000
const MAX_FOUND = 300
const MAX_MATCHES = 200
const MAX_SEARCHED = 2 * 1024 * 1024
/** For one file, and for a whole search: some patterns would never end. */
const FILE_MS = 500
const SEARCH_MS = 4000

const IMAGES: Readonly<Record<string, string>> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
const HISTORY = ['.git', '.hg', '.svn']
/** Not the game: the history, what other programs run or keep here, and Foliage's own data. */
const NOT_WRITTEN = new Set([...HISTORY, 'node_modules', '.claude', '.codex', '.vscode', '.idea', ...PROJECT_DATA_DIRS])
const BAD_NAME = /[<>:"|?*\x00-\x1f]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i

class Refusal extends Error {}
const refuse = (text: string): never => { throw new Refusal(text) }
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

interface Target { full: string; path: string }
interface Plan extends Target {
  name: string
  /** As Claude's tool would have it, with the file's real path and line endings. */
  input: Record<string, unknown>
  /** null: there is no such file yet (or it is to be deleted). */
  before: Buffer | null
  /** The file to delete, as it was looked at (it may be too big to read). */
  stamp?: string
  /** null: deleted. */
  after: string | null
}
/** What one AI (the conversation's, or a sub-agent) has read of a file: from its first line up to `lines`. */
type Seen = Map<string, { hash: string; lines: number }>

const file_path = z.string().min(1).max(1000).describe('Project-relative, e.g. "behaviors/Door.ts"')
const schemas = {
  find_files: {
    pattern: z.string().min(1).max(300).describe('Glob: "behaviors/*.ts", "*.scene.json" (any folder), "**/*" for all'),
  },
  search_files: {
    pattern: z.string().min(1).max(500).describe('Regular expression, matched line by line'),
    literal: z.boolean().optional().describe('The pattern is plain text'),
    ignore_case: z.boolean().optional(),
    files: z.string().min(1).max(300).optional().describe('Only files matching this glob'),
  },
  read_file: {
    file_path,
    offset: z.number().int().min(1).optional().describe('First line (default 1)'),
    limit: z.number().int().min(1).max(5000).optional().describe('Lines (default 2000)'),
  },
  write_file: { file_path, content: z.string().max(MAX_WRITE) },
  edit_file: {
    file_path,
    edits: z.array(z.object({
      old_string: z.string().min(1).max(MAX_WRITE).describe('Exact text, with enough around it to be found once'),
      new_string: z.string().max(MAX_WRITE),
      replace_all: z.boolean().optional(),
    })).min(1).max(500).describe('Applied in order; all or none'),
  },
  delete_file: { file_path },
}
type Input<K extends keyof typeof schemas> = z.infer<z.ZodObject<(typeof schemas)[K]>>

// These run with a time limit, which also ends a pattern that backtracks forever.
const FILTER = new Script('names.flatMap((name, i) => pattern.test(name) ? [i] : [])')

/** The files matching a glob; one without "/" matches the name in any folder. */
export function matching(glob: string, paths: readonly string[]): string[] {
  const clean = glob.replaceAll('\\', '/').replace(/^\.?\//, '')
  let depth = 0
  let source = ''
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!
    if (c === '*' && clean[i + 1] === '*') {
      while (clean[i + 1] === '*') i++
      if (clean[i + 1] === '/') { i++; source += '(?:[^/]+/)*' } else source += '.*'
    } else if (c === '*') source += '[^/]*'
    else if (c === '?') source += '[^/]'
    else if (c === '{' && clean.indexOf('}', i) > 0) { depth++; source += '(?:' }
    else if (c === '}' && depth) { depth--; source += ')' }
    else if (c === ',' && depth) source += '|'
    else source += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  const pattern = new RegExp(`^${source}${')'.repeat(depth)}$`, 'i')
  const names = clean.includes('/') ? paths : paths.map((path) => basename(path))
  try { return (FILTER.runInNewContext({ names, pattern }, { timeout: FILE_MS }) as number[]).map((i) => paths[i]!) } catch {
    return refuse('That file pattern takes too long. Use a simpler one.')
  }
}

const MATCH = new Script(`{
  const found = []
  for (let i = 0; i < lines.length && found.length < max; i++) {
    const hit = pattern.exec(lines[i])
    if (hit) found.push([i, hit.index])
  }
  found
}`)

/** A file's text; null when it isn't text. */
function decode(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8192).includes(0)) return null
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { return null }
}
const linesOf = (text: string) => {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines
}
const count = (lines: number) => `${lines} line${lines === 1 ? '' : 's'}`
/** AIs write \n; a file that has Windows line endings throughout keeps them. */
const endings = (current: string | null, text: string) =>
  current !== null && current.includes('\r\n') && !/(?:^|[^\r])\n/.test(current) ? text.replace(/\r?\n/g, '\r\n') : text

/** `same`: the file is still the one to replace, asked before every try. False when it no longer is. */
async function renameOver(from: string, to: string, same: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    if (!await same()) return false
    try { await rename(from, to); return true } catch (error) {
      // Windows: in use for a moment (the watcher, antivirus).
      if (process.platform !== 'win32' || attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error) ?? '')) throw error
      await new Promise((r) => setTimeout(r, 30 * (attempt + 1)))
    }
  }
}

const said = (...texts: (string | null)[]) => ({ content: texts.filter((t) => t !== null).map((text) => ({ type: 'text' as const, text })) })

type Answer = { isError?: boolean; content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] }

export interface FileReader {
  tools: SdkMcpToolDefinition<any>[]
  /** Why this call can't be made, before the user is asked about it. */
  check(tool: string, args: unknown): Promise<string | null>
}

/** One reply's file tools. */
export class CodexFiles {
  /** One change at a time, also between sub-agents. */
  private last: Promise<unknown> = Promise.resolve()

  constructor(private readonly cwd: string, private readonly writes: FileWrites, private readonly signal: AbortSignal,
    /** To the system trash, so the user can still get it back. */
    private readonly trash: (full: string) => Promise<void>) {}

  /** The tools for one AI (`helper`: a sub-agent): each has read its own files. */
  reader(helper?: string): FileReader {
    const seen: Seen = new Map()
    const answer = <A>(run: (args: A, id: string) => Promise<Answer>) => async (args: A, extra: unknown): Promise<Answer> => {
      try { return await run(args, (extra as { callId?: string } | undefined)?.callId ?? randomBytes(8).toString('hex')) } catch (error) {
        const text = error instanceof Refusal ? error.message : `Not done: ${codeOf(error) ?? 'the file could not be used'}.`
        return { isError: true, ...said(text) }
      }
    }
    const change = (kind: 'write_file' | 'edit_file' | 'delete_file') => answer((args: unknown, id) => {
      const next = this.last.then(() => this.change(kind, args, { id, helper }, seen))
      this.last = next.catch(() => undefined)
      return next
    })
    return {
      check: async (name, args) => {
        if (name !== 'write_file' && name !== 'edit_file' && name !== 'delete_file') return null
        try {
          const plan = await this.plan(name, args, seen)
          return await this.writes.check({ name: plan.name, input: plan.input, helper })
        } catch (error) {
          return error instanceof Refusal ? error.message : `Not done: ${codeOf(error) ?? 'the file could not be used'}.`
        }
      },
      tools: [
        tool('find_files', 'List the game\'s files by name (not dependencies, builds or history).', schemas.find_files, answer((p) => this.find(p))),
        tool('search_files', 'Search inside the game\'s text files. Answers path:line: text.', schemas.search_files, answer((p) => this.search(p))),
        tool('read_file', 'Read a text file of the game as it is on disk, or look at an image (png, jpg, webp).', schemas.read_file, answer((p) => this.read(p, seen))),
        tool('write_file', 'Create a text file, or replace a whole one after reading all of it. Checked at once: the answer says what the editor or the type check finds wrong. Small changes: edit_file.', schemas.write_file, change('write_file')),
        tool('edit_file', 'Replace exact pieces of a text file, checked like write_file.', schemas.edit_file, change('edit_file')),
        tool('delete_file', 'Move one file to the system trash.', schemas.delete_file, change('delete_file')),
      ],
    }
  }

  /** The file a path really names, inside the game folder. */
  private async resolve(path: string): Promise<Target> {
    const outside = () => refuse(`${path} is not in this game's folder. Use paths inside the project, like "game.ts".`)
    if (path.includes('\0') || !insideProject(path, this.cwd)) return outside()
    const root = await realpath(this.cwd)
    const rest: string[] = []
    let there = resolve(this.cwd, path)
    for (;;) {
      try { there = await realpath(there); break } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(codeOf(error) ?? '') || dirname(there) === there) return refuse(`${path} can't be used (${codeOf(error)}).`)
        rest.unshift(basename(there))
        there = dirname(there)
      }
    }
    const real = join(there, ...rest)
    if (!insideProject(real, root)) return outside()
    const names = relative(root, real).split(sep)
    if (names.some((name) => BAD_NAME.test(name))) return refuse(`${path} is not a file name that works everywhere.`)
    if (names.some((name) => HISTORY.includes(name.toLowerCase()))) return refuse('The project\'s version history is not part of the game.')
    return { path: names.join('/'), full: join(this.cwd, ...names) }
  }

  private async info({ full, path }: Target) {
    const info = await stat(full).catch((error: unknown) => codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR' ? null : refuse(`${path} can't be read (${codeOf(error)}).`))
    if (info && !info.isFile()) return refuse(`${path || 'That'} is a folder, not a file.`)
    return info
  }

  private async bytes(target: Target): Promise<Buffer | null> {
    const { full, path } = target
    const info = await this.info(target)
    if (!info) return null
    if (info.size > MAX_TEXT) return refuse(`${path} is too big to open here (${Math.round(info.size / 1024 / 1024)} MB).`)
    return readFile(full).catch((error: unknown) => refuse(`${path} can't be read (${codeOf(error)}).`))
  }

  private async stamp(target: Target): Promise<string | undefined> {
    const info = await this.info(target)
    return info ? `${info.size}:${info.mtimeMs}:${info.ino}` : undefined
  }

  /** The file is still as it was when the change was worked out. */
  private async same(plan: Plan): Promise<boolean> {
    if (plan.after === null) return await this.stamp(plan) === plan.stamp
    const now = await this.bytes(plan)
    return plan.before ? !!now?.equals(plan.before) : now === null
  }

  /** What a change would do to the file as it is now, or why it can't be made. */
  private async plan(kind: 'write_file' | 'edit_file' | 'delete_file', args: unknown, seen: Seen): Promise<Plan> {
    const input = args as Input<'write_file'> & Input<'edit_file'>
    const target = await this.resolve(input.file_path)
    const { path } = target
    const folder = path.split('/').find((part) => NOT_WRITTEN.has(part.toLowerCase()))
    if (folder) refuse(`${path} was left alone: ${folder} isn't part of the game. Change the game's own files.`)
    const stamp = await this.stamp(target)
    if (kind === 'delete_file') {
      if (!stamp) return refuse(`There is no ${path}.`)
      const scene = isScenePath(path) ? await this.bytes(target) : null
      const problems = scene ? sceneTextProblems(scene.toString('utf8'), null) : []
      if (problems.length) refuse(sceneRefusal(path, problems))
      return { ...target, name: FILE_TOOLS[kind]!, input: { file_path: path }, before: null, stamp, after: null }
    }
    const before = await this.bytes(target)
    if (before) await access(target.full, constants.W_OK).catch(() => refuse(`${path} is read-only, so it was left alone.`))
    const plan = { ...target, name: FILE_TOOLS[kind]!, before }
    const current = before && decode(before)
    if (before && current === null) return refuse(`${path} is not a text file. Use the editor's tools for art, sounds and models.`)
    if (kind === 'write_file') {
      if (before) {
        const read = seen.get(path)
        if (!read) refuse(`${path} exists. Read all of it first, or change parts of it with edit_file.`)
        if (read!.hash !== sha256Hex(before)) refuse(`${path} changed since you read it (the user, the editor or another AI). Read it again and keep their changes.`)
        if (read!.lines < linesOf(current!).length) refuse(`You have read only the first ${count(read!.lines)} of ${path}. Read the rest before replacing it, or use edit_file.`)
      }
      const content = endings(current, input.content)
      return { ...plan, input: { file_path: path, content }, after: content }
    }
    if (current === null) return refuse(`There is no ${path}. find_files lists what there is; write_file makes a new one.`)
    const edits = input.edits.map((edit) => ({ ...edit, old_string: endings(current, edit.old_string), new_string: endings(current, edit.new_string) }))
    let after = current
    for (const [i, edit] of edits.entries()) {
      // Checked before the text is made: repeated replacements can grow it past what the app survives.
      const grows = edit.new_string.length - edit.old_string.length
      let size = after.length
      for (let at = grows > 0 ? after.indexOf(edit.old_string) : -1; at >= 0 && size <= MAX_TEXT; at = after.indexOf(edit.old_string, at + edit.old_string.length)) size += grows
      if (size > MAX_TEXT) refuse(`${path} would get too big. Nothing was changed.`)
      const next = editedText(after, [edit])
      if (next === null) {
        const which = edits.length > 1 ? `Edit ${i + 1}: old_string` : 'old_string'
        refuse(after.includes(edit.old_string)
          ? `${which} is in ${path} more than once. Give more of the text around it, or replace_all. Nothing was changed.`
          : `${which} is not in ${path} as it is now. Read that part again and copy it exactly. Nothing was changed.`)
      }
      after = next!
    }
    return { ...plan, input: { file_path: path, edits }, after }
  }

  private async change(kind: 'write_file' | 'edit_file' | 'delete_file', args: unknown, { id, helper }: { id: string; helper?: string }, seen: Seen) {
    for (let attempt = 0; attempt < 3; attempt++) {
      this.going()
      const plan = await this.plan(kind, args, seen)
      const { path, full, before, after } = plan
      if (before && after !== null && before.equals(Buffer.from(after))) return said(`${path} already says exactly that.`)
      const call = { id, name: plan.name, input: plan.input, helper }
      const refusal = await this.writes.before(call)
      if (refusal) refuse(refusal)
      const temp = join(dirname(full), `.${randomBytes(8).toString('hex')}.tmp`)
      let written = false
      let release: (() => void) | undefined
      try {
        if (after !== null) {
          await mkdir(dirname(full), { recursive: true })
          await writeFile(temp, after)
          // A script stays one that can be run.
          if (before && process.platform !== 'win32') await chmod(temp, (await stat(full)).mode)
        }
        // Only over the version this was worked out from: the user may have saved meanwhile.
        release = await writeTurn(full)
        this.going()
        if (after !== null) { if (!await renameOver(temp, full, () => this.same(plan))) continue }
        else {
          if (!await this.same(plan)) continue
          await this.trash(full)
        }
        written = true
      } catch (error) {
        if (error instanceof Refusal) throw error
        return refuse(`${path} could not be ${after === null ? 'deleted' : 'written'} (${codeOf(error) ?? 'it may be in use'}). Nothing was changed.`)
      } finally {
        release?.()
        if (!written) {
          this.writes.cancel(id)
          await rm(temp, { force: true }).catch(() => undefined)
        }
      }
      const read = seen.get(path)
      const whole = kind === 'write_file' || (!!read && !!before && read.hash === sha256Hex(before) && read.lines >= linesOf(decode(before) ?? '').length)
      if (after !== null && whole) seen.set(path, { hash: sha256Hex(after), lines: linesOf(after).length })
      else seen.delete(path)
      const problem = await this.writes.after(call)
      return said(`${after === null ? 'Moved to the trash:' : before ? 'Changed' : 'Created'} ${path}${after === null ? '' : ` (${count(linesOf(after).length)})`}.`, problem)
    }
    return refuse('The file kept changing while it was written. Nothing was changed. Read it again, then decide.')
  }

  private async read({ file_path: asked, offset = 1, limit = 2000 }: Input<'read_file'>, seen: Seen): Promise<Answer> {
    const target = await this.resolve(asked)
    const { path } = target
    const bytes = await this.bytes(target) ?? refuse(`There is no ${path}. find_files lists what there is.`)
    const mimeType = IMAGES[extname(path).toLowerCase()]
    if (mimeType) {
      if (bytes.length > MAX_IMAGE) refuse(`${path} is too big to look at here.`)
      return { content: [{ type: 'text', text: `${path} (${Math.ceil(bytes.length / 1024)} KB)` }, { type: 'image', data: bytes.toString('base64'), mimeType }] }
    }
    const lines = linesOf(decode(bytes) ?? refuse(`${path} is not a text file or an image this can show.`))
    if (offset > lines.length) refuse(`${path} has ${lines.length} lines.`)
    const shown: string[] = []
    let size = 0
    for (const line of lines.slice(offset - 1, offset - 1 + limit)) {
      if (size + line.length > MAX_SHOWN && shown.length) break
      shown.push(line)
      size += line.length + 1
    }
    // One line longer than an answer (data in a single line) is cut, and then not read whole.
    const cut = size > MAX_SHOWN + 1
    const end = offset - 1 + shown.length
    const hash = sha256Hex(bytes)
    const known = seen.get(path)
    const upTo = known?.hash === hash ? known.lines : 0
    seen.set(path, { hash, lines: offset - 1 <= upTo && !cut ? Math.max(upTo, end) : upTo })
    const more = end < lines.length ? ` Go on with offset ${end + 1}.` : ''
    return said(`${path}, lines ${offset}-${end} of ${lines.length}.${cut ? ' The line is too long to show whole; find parts of it with search_files.' : ''}${more}`,
      cut ? shown.join('\n').slice(0, MAX_SHOWN) : shown.join('\n'))
  }

  /** `cut`: this game has more files than are listed. */
  private async paths(glob?: string): Promise<{ paths: string[]; cut: string | null }> {
    let cut: string | null = null
    const listed = [...(await listCheckable(this.cwd, false, () => { cut = 'This game has too many files to list them all, so some may be missing here.' })).keys()]
      .filter((path) => !NOT_WRITTEN.has(path.split('/')[0]!.toLowerCase())).sort()
    this.going()
    return { paths: glob ? matching(glob, listed) : listed, cut }
  }

  private async find({ pattern }: Input<'find_files'>) {
    const { paths, cut } = await this.paths(pattern)
    const more = paths.length - MAX_FOUND
    return said(paths.length ? paths.slice(0, MAX_FOUND).join('\n') + (more > 0 ? `\nand ${more} more: use a narrower pattern.` : '') : 'No files match.', cut)
  }

  private async search(p: Input<'search_files'>) {
    let pattern: RegExp
    try { pattern = new RegExp(p.literal ? p.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : p.pattern, p.ignore_case ? 'i' : '') } catch {
      return refuse('That is not a valid regular expression. For plain text, set literal.')
    }
    const scope: { pattern: RegExp; max: number; lines: string[] } = { pattern, max: 0, lines: [] }
    const context = createContext(scope)
    const found: string[] = []
    const skipped: string[] = []
    let left = SEARCH_MS
    let size = 0
    const { paths, cut } = await this.paths(p.files)
    for (const path of paths) {
      this.going()
      const full = join(this.cwd, ...path.split('/'))
      const info = await stat(full).catch(() => null)
      if (!info?.isFile()) continue
      if (info.size > MAX_SEARCHED) { skipped.push(path); continue }
      const text = await readFile(full).then(decode, () => null)
      if (text === null) continue
      scope.lines = linesOf(text)
      scope.max = MAX_MATCHES - found.length
      const started = performance.now()
      let hits: [number, number][]
      try { hits = MATCH.runInContext(context, { timeout: Math.max(1, Math.ceil(Math.min(FILE_MS, left))) }) as [number, number][] } catch {
        return refuse('This search takes too long. Use a simpler pattern, or name the files.')
      }
      left -= performance.now() - started
      for (const [line, at] of hits) {
        const whole = scope.lines[line]!
        const from = Math.max(0, at - 100)
        const row = `${path}:${line + 1}: ${from ? '…' : ''}${whole.slice(from, from + 300)}${whole.length > from + 300 ? '…' : ''}`
        size += row.length
        found.push(row)
      }
      if (found.length >= MAX_MATCHES || size > MAX_SHOWN) {
        found.push('More may match: use a narrower pattern or name the files.')
        break
      }
    }
    return said(found.join('\n') || 'Nothing matches.', skipped.length ? `Not searched, too big: ${skipped.slice(0, 10).join(', ')}${skipped.length > 10 ? '…' : ''}` : null, cut)
  }

  private going(): void {
    if (this.signal.aborted) refuse('Reply stopped.')
  }
}
