/**
 * Which folders of a project hold work, for restore points, the check after
 * commands and the AI's file tools. They agree, so whatever an AI may change
 * can also be undone.
 *
 * Output folders (`build`, `dist`...) are usually made by a program, but the
 * name proves nothing: a game can keep real files there. They count as work
 * unless they are so big that they are clearly output (an exported Windows
 * game, a compiler's cache); files saved before a folder grew that big still do.
 */
import type { Stats } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const windowsLike = process.platform === 'win32' || process.platform === 'darwin'
const lower = (name: string) => (windowsLike ? name.toLowerCase() : name)

/** Other programs' folders, at any depth: installed code, history, caches. Never saved. */
const TOOL_FOLDERS = new Set(['node_modules', '.git', '.hg', '.svn', '.vs', '__pycache__', '.venv', '.cache'])
const OUTPUT_FOLDERS = new Set(['target', 'build', 'dist', 'out', 'bin', 'obj'])

export const OUTPUT_LIMIT = { files: 5000, bytes: 200 * 1024 * 1024 }

export const isToolFolder = (name: string): boolean => TOOL_FOLDERS.has(lower(name))
export const isOutputFolder = (name: string): boolean => OUTPUT_FOLDERS.has(lower(name))

/** Whether an output folder is too big to save with the game. */
export async function outputTooBig(dir: string, limit = OUTPUT_LIMIT): Promise<boolean> {
  let files = 0
  let bytes = 0
  const walk = async (folder: string): Promise<boolean> => {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const full = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (!isToolFolder(entry.name) && await walk(full)) return true
      } else if (entry.isFile()) {
        bytes += (await lstat(full).catch(() => null))?.size ?? 0
        if (++files > limit.files || bytes > limit.bytes) return true
      }
    }
    return false
  }
  return walk(dir)
}

/** The folder that keeps a project file out of restore points (project-relative), or null when it is saved. */
export async function unsavedFolder(root: string, path: string): Promise<string | null> {
  const folders = path.split('/').slice(0, -1)
  const tool = folders.findIndex(isToolFolder)
  if (tool >= 0) return folders.slice(0, tool + 1).join('/')
  const output = folders.findIndex(isOutputFolder)
  if (output < 0) return null
  const folder = folders.slice(0, output + 1).join('/')
  return await outputTooBig(join(root, folder)) ? folder : null
}

/** A list of a project's files, as far as it can tell which were there. */
export interface Listing {
  has: (path: string) => boolean
  /** Output folders too big to list whole; undefined in restore points made before output folders were saved. */
  skipped?: readonly string[]
  /** Files in those folders that earlier lists had and that were gone. */
  absent?: readonly string[]
}

/** Folders older restore points left out, at any depth. */
const oldSkipped = (name: string) => isOutputFolder(name) || ['.vscode', '.idea'].includes(lower(name))

/** Paths all the lists know about: there, or surely not there. Others can't be compared. */
export function comparable(...lists: Listing[]): (path: string) => boolean {
  const known = lists.map(({ has, skipped, absent }) => {
    const folders = skipped?.map((folder) => `${folder}/`)
    const gone = new Set(absent)
    return (path: string) => has(path) || gone.has(path) ||
      !(folders ? folders.some((folder) => path.startsWith(folder)) : path.split('/').slice(0, -1).some(oldSkipped))
  })
  return (path) => known.every((knows) => knows(path))
}

/**
 * Files earlier lists had in an output folder that has since outgrown the limit: they are still
 * followed one by one, so work that was saved once never drops out of Undo.
 */
export async function follow(root: string, folder: string, paths: Iterable<string>, found: (path: string, info: Stats) => void, absent: string[]): Promise<void> {
  for (const path of new Set(paths)) {
    if (!path.startsWith(`${folder}/`)) continue
    const info = await lstat(join(root, path)).catch(() => null)
    if (info?.isFile()) found(path, info)
    else absent.push(path)
  }
}
