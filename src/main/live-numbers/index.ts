/**
 * Live numbers in the main process: `live:scan` (a code file's values) and
 * `live:write` (one value written back). Writes go through the project's own
 * write path, so they count as the editor's (the user's) writes: tracked for
 * "Undo Claude's changes" and the lock guards, seen by the watcher, rebuilt.
 * Writes to one file wait for each other.
 */
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { posix } from 'node:path'
import type { LiveScan, LiveWriteRequest, LiveWriteResult } from '@shared/live-numbers/format'
import { handle } from '../context'
import { resolveInProject, writeProjectFile } from '../project/service'
import { MAX_SCAN_BYTES, scanLiveNumbers, sha1, type ScanResult } from './scan'
import type { NumberTable } from '@shared/reach'
import { numberTables } from './tables'
import { publicNumber, publicScan, rewriteLiveNumber } from './write'

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/i
const CACHE_SIZE = 64

/** Recent scans by file, reused while the text is the same. */
const cache = new Map<string, ScanResult>()

function scanCached(text: string, file: string): ScanResult {
  const hash = sha1(text)
  const hit = cache.get(file)
  if (hit && hit.hash === hash) return hit
  const scan = scanLiveNumbers(text, file)
  cache.delete(file)
  cache.set(file, scan)
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  return scan
}

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')

function codePath(path: unknown): { file: string; absolute: string } | null {
  if (typeof path !== 'string' || path.length > 500) return null
  const file = normalize(path)
  if (!CODE_FILE.test(file) || /\.d\.[cm]?ts$/i.test(file) || file.split('/').some((p) => p.startsWith('.') || p === 'node_modules')) return null
  const absolute = resolveInProject(file)
  return absolute ? { file, absolute } : null
}

async function readText(absolute: string): Promise<string | null> {
  try {
    const text = await readFile(absolute, 'utf8')
    return text.length > MAX_SCAN_BYTES ? null : text
  } catch {
    return null
  }
}

/** The scan as the renderer gets it, with the files it uses found on disk (`../lib/lines` is lib/lines.ts). */
function shownScan(scan: ScanResult): LiveScan {
  const { uses, ...rest } = publicScan(scan)
  const found = (uses ?? []).flatMap((from) => {
    const base = posix.join(posix.dirname(scan.file), from.replace(/\?.*$/, ''))
    const names = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs'].map((e) => base + e), base.replace(/\.js$/, '.ts'), `${base}/index.ts`, `${base}/index.js`]
    const hit = names.find((name) => {
      const where = codePath(name)
      return where && existsSync(where.absolute) && statSync(where.absolute).isFile()
    })
    return hit ? [hit] : []
  })
  return { ...rest, ...(found.length ? { uses: [...new Set(found)] } : {}) }
}

export async function scanProjectFile(path: unknown): Promise<LiveScan | null> {
  const where = codePath(path)
  if (!where) return null
  const text = await readText(where.absolute)
  return text === null ? null : shownScan(scanCached(text, where.file))
}

const queues = new Map<string, Promise<unknown>>()

export function writeLiveNumber(request: LiveWriteRequest): Promise<LiveWriteResult> {
  const where = codePath(request?.file)
  if (!where || typeof request.anchor !== 'string' || typeof request.label !== 'string') return Promise.resolve({ ok: false, error: 'That file is not a code file of this project.' })
  const run = async (): Promise<LiveWriteResult> => {
    const text = await readText(where.absolute)
    if (text === null) return { ok: false, error: `${where.file} could not be read.` }
    const rewrite = rewriteLiveNumber(text, { ...request, file: where.file, section: typeof request.section === 'string' ? request.section : '' })
    if (!rewrite.ok) return { ok: false, error: rewrite.error, scan: shownScan(rewrite.scan) }
    const written = await writeProjectFile(where.file, rewrite.text)
    if (!written.ok) return { ok: false, error: `${where.file} could not be saved: ${written.error}`, scan: shownScan(rewrite.scan) }
    cache.set(where.file, rewrite.scan)
    return { ok: true, scan: shownScan(rewrite.scan), number: publicNumber(rewrite.number), from: rewrite.from, to: rewrite.to }
  }
  const previous = queues.get(where.file) ?? Promise.resolve()
  const next = previous.then(run, run)
  queues.set(where.file, next)
  void next.finally(() => {
    if (queues.get(where.file) === next) queues.delete(where.file)
  })
  return next
}

/** The lists of positions in the given code files (shared/reach.ts). */
export async function tablesOf(paths: unknown): Promise<NumberTable[]> {
  if (!Array.isArray(paths)) return []
  const out: NumberTable[] = []
  for (const path of paths.slice(0, 200)) {
    const where = codePath(path)
    const text = where ? await readText(where.absolute) : null
    if (where && text) out.push(...numberTables(text, where.file))
  }
  return out.slice(0, 200)
}

export function registerLiveNumbers(): void {
  handle('live:tables', (paths) => tablesOf(paths))
  handle('live:scan', (path) => scanProjectFile(path))
  handle('live:write', (request) => writeLiveNumber(request))
}
