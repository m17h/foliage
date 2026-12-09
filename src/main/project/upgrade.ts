/**
 * Project upgrades applied when a project opens (shared/project-upgrades.ts):
 * a game made before a behavior default changed keeps the value it had, written
 * into its scenes' and reusable objects' behaviors, so it plays exactly as it did.
 *
 * Safety: only settings nobody chose are written (nothing the person set is
 * touched); each file is replaced whole (written beside it, then renamed over
 * it), and only when it changes; a file that can't be read as JSON is left as
 * it is. The manifest's `upgrades` is raised only after every changed file is
 * written, so an upgrade cut short runs again at the next open (writing only
 * what is still missing). Never fails the open. No Electron here.
 */
import { randomBytes } from 'node:crypto'
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { PROJECT_DATA_DIRS } from '@shared/project'
import { defaultsToKeep, keepOldDefaults, PROJECT_UPGRADE_LEVEL, PROJECT_UPGRADES, upgradeLevelOf } from '@shared/project-upgrades'
import { stringifyPretty } from '@shared/scene'
import { manifestPathOf } from './migrate'

const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.idea', '.vscode', '.vs', 'target', 'build', 'dist', 'out', 'bin', 'obj', '__pycache__', '.venv', '.cache', 'export', 'exports', ...PROJECT_DATA_DIRS])
const FILES = /\.(?:scene|object)\.json$/i
const MAX_FILES = 5000
const MAX_DEPTH = 16

export interface UpgradeOutcome {
  /** Project-relative paths of the files written. */
  written: string[]
  /** Behavior settings written into them. */
  settings: number
  /** Files that could not be read or written (the upgrade runs again next time when a write failed). */
  failed: string[]
  /** The level the manifest has now. */
  level: number
  /** One line for the person, when something was kept; null otherwise. */
  notice: string | null
}

const lower = (name: string) => (process.platform === 'win32' || process.platform === 'darwin' ? name.toLowerCase() : name)

async function sceneFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(lower(entry.name))) await walk(full, depth + 1)
      } else if (entry.isFile() && FILES.test(entry.name)) out.push(full)
    }
  }
  await walk(root, 0)
  return out.sort()
}

/** Replaces a file whole: written beside it, then renamed over it. */
async function replaceFile(path: string, text: string): Promise<void> {
  const temp = `${path}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temp, text, 'utf8')
  try {
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

/** The text a file gets back: the same line endings and final newline as it had. */
function textLike(before: string, json: unknown): string {
  const eol = before.includes('\r\n') ? '\r\n' : '\n'
  const body = stringifyPretty(json).replace(/\r?\n/g, eol)
  return /\r?\n$/.test(before) ? `${body}${eol}` : body
}

/** Brings a project's behaviors up to the engine's upgrades (see the top of this file). Never throws. */
export async function upgradeProject(root: string): Promise<UpgradeOutcome> {
  const manifestPath = manifestPathOf(root)
  const none = (level: number): UpgradeOutcome => ({ written: [], settings: 0, failed: [], level, notice: null })
  if (!manifestPath) return none(PROJECT_UPGRADE_LEVEL)
  let manifestText: string
  let manifest: Record<string, unknown>
  try {
    manifestText = await readFile(manifestPath, 'utf8')
    const parsed: unknown = JSON.parse(manifestText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return none(0)
    manifest = parsed as Record<string, unknown>
  } catch {
    return none(0)
  }
  const level = upgradeLevelOf(manifest)
  if (level >= PROJECT_UPGRADE_LEVEL) return none(level)

  const keep = defaultsToKeep(level)
  const written: string[] = []
  const failed: string[] = []
  let settings = 0
  let writeFailed = false
  for (const file of await sceneFiles(root)) {
    const path = relative(root, file).split(sep).join('/')
    let text: string
    let json: unknown
    try {
      text = await readFile(file, 'utf8')
      json = JSON.parse(text)
    } catch {
      // Broken or unreadable: left as it is (the editor says what is wrong with it).
      failed.push(path)
      continue
    }
    const n = keepOldDefaults(json, keep)
    if (!n) continue
    try {
      await replaceFile(file, textLike(text, json))
      written.push(path)
      settings += n
    } catch {
      failed.push(path)
      writeFailed = true
    }
  }
  // Raised only when every change is on disk: a write that failed is tried again next time.
  if (writeFailed) return { written, settings, failed, level, notice: written.length ? noticeFor(level, written) : null }
  try {
    const eol = manifestText.includes('\r\n') ? '\r\n' : '\n'
    await replaceFile(manifestPath, `${JSON.stringify({ ...manifest, upgrades: PROJECT_UPGRADE_LEVEL }, null, 2).replace(/\n/g, eol)}${eol}`)
  } catch {
    return { written, settings, failed, level, notice: written.length ? noticeFor(level, written) : null }
  }
  return { written, settings, failed, level: PROJECT_UPGRADE_LEVEL, notice: written.length ? noticeFor(level, written) : null }
}

function noticeFor(level: number, written: readonly string[]): string {
  const what = PROJECT_UPGRADES.slice(level).map((u) => u.label).join(', ')
  return `This game was made with an earlier Foliage, so it keeps ${what} as they were (written into ${written.length === 1 ? written[0] : `${written.length} files`}); new objects get the new ones.`
}
