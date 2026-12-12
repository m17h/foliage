/**
 * Walks the project folder for an export: every regular file with its size,
 * never anything outside the project (links that lead out are skipped), never
 * into dot folders or node_modules.
 */
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { isInside } from '../game/resolve'
import { isCorpusFile, type ProjectFile } from './plan'

export interface CollectedFile extends ProjectFile {
  /** Real absolute path (links resolved). */
  absolute: string
}

const MAX_FILES = 20000
const MAX_DEPTH = 24
const MAX_CORPUS_FILE = 8 * 1024 * 1024
const MAX_CORPUS_TOTAL = 96 * 1024 * 1024

export async function collectProjectFiles(projectRoot: string): Promise<{ root: string; files: CollectedFile[]; truncated: boolean }> {
  const root = await realpath(projectRoot)
  const files: CollectedFile[] = []
  const seenDirs = new Set<string>()
  let truncated = false
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) return
    const real = await realpath(dir).catch(() => null)
    if (!real || !isInside(root, real) || seenDirs.has(real.toLowerCase())) return
    seenDirs.add(real.toLowerCase())
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (files.length >= MAX_FILES) {
        truncated = true
        return
      }
      if (entry.name.startsWith('.') || entry.name.toLowerCase() === 'node_modules') continue
      const full = join(dir, entry.name)
      const info = await lstat(full).catch(() => null)
      if (!info) continue
      let target = full
      let isDir = info.isDirectory()
      let isFile = info.isFile()
      if (info.isSymbolicLink()) {
        const resolved = await realpath(full).catch(() => null)
        // Links that lead outside the project are never followed.
        if (!resolved || !isInside(root, resolved)) continue
        const targetInfo = await stat(resolved).catch(() => null)
        target = resolved
        isDir = targetInfo?.isDirectory() ?? false
        isFile = targetInfo?.isFile() ?? false
      }
      if (isDir) await walk(full, depth + 1)
      else if (isFile) {
        const size = target === full ? info.size : (await stat(target)).size
        files.push({ path: relative(root, full).split(sep).join('/'), size, absolute: target })
      }
    }
  }
  await walk(root, 0)
  return { root, files, truncated }
}

/** Text of the files that can name other files (JSON and code), for planExport's corpus. */
export async function readCorpus(files: readonly CollectedFile[], extra: readonly string[] = [], visit?: (path: string, text: string) => void): Promise<string> {
  const parts: string[] = [...extra]
  let total = parts.reduce((sum, part) => sum + part.length, 0)
  for (const file of files) {
    if (!isCorpusFile(file.path) || file.size > MAX_CORPUS_FILE || total + file.size > MAX_CORPUS_TOTAL) continue
    const text = await readFile(file.absolute, 'utf8').catch(() => '')
    visit?.(file.path, text)
    total += text.length
    parts.push(text)
  }
  return parts.join('\n')
}
