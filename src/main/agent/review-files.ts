/**
 * What conversations that changed the same files started from, for the one
 * that checks them together: the shared files as they were before any of them
 * (from a restore point), in `.foliage/review/<time>/`. The folder is the
 * engine's own: not part of the game, of restore points or of exports. Old
 * ones go when the project opens and when a new one is made.
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { PROJECT_DATA_DIR } from '../../shared/project'

const REVIEW_DIR = `${PROJECT_DATA_DIR}/review`
/** Only what can be read and compared as text, and is not huge. */
const READABLE = /\.(?:[cm]?[jt]sx?|json|md|txt|css|html|glsl|csv)$/i
const MAX_BYTES = 2 * 1024 * 1024
const MAX_FILES = 30
const KEEP_MS = 24 * 60 * 60 * 1000

export async function writeReviewFiles(root: string, files: readonly string[], read: (path: string) => Promise<Buffer | null>, now = Date.now()): Promise<{ dir: string; files: string[] } | null> {
  await pruneReviews(root, now).catch(() => undefined)
  const dir = `${REVIEW_DIR}/${now.toString(36)}`
  const written: string[] = []
  for (const path of files) {
    const parts = path.split('/')
    if (written.length >= MAX_FILES || !READABLE.test(path) || isAbsolute(path) || /\\/.test(path) || parts.some((p) => !p || p === '.' || p === '..' || p.includes(':'))) continue
    const data = await read(path)
    if (!data || data.byteLength > MAX_BYTES) continue
    const target = join(root, ...dir.split('/'), ...parts)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
    written.push(path)
  }
  return written.length ? { dir, files: written } : null
}

export async function pruneReviews(root: string, now = Date.now()): Promise<void> {
  const base = join(root, ...REVIEW_DIR.split('/'))
  for (const name of await readdir(base).catch(() => [] as string[])) {
    const made = parseInt(name, 36)
    if (!/^[0-9a-z]+$/.test(name) || now - made > KEEP_MS) await rm(join(base, name), { recursive: true, force: true }).catch(() => undefined)
  }
}
