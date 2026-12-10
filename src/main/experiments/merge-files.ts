/**
 * What an experiment changed, file by file, and bringing the chosen parts into the game
 * (the pure merging is shared/experiments/merge.ts). Base: the game's restore point the
 * experiment started from; mine: the game's folder now; experiment: the copy now.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { applyEntries, applyScene, filePart, isEntryDoc, isScene, partFileOf, partsOfFile, type MergePart, type PartChoice } from '../../shared/experiments/merge'
import type { BringInResult, ExperimentChanges } from '../../shared/experiments/types'
import { scanProject, type CheckpointStore, type FileEntry } from '../agent/checkpoints'
import type { StoredExperiment } from './registry'

/** Larger files are compared by content hash only, never read whole into memory here. */
const READ_LIMIT = 32 * 1024 * 1024
const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
const fold = (p: string) => (caseInsensitive ? p.toLowerCase() : p)

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const abs = (root: string, path: string) => {
  const full = resolve(root, ...path.split('/'))
  if (!full.startsWith(resolve(root) + sep)) throw new Error(`Not a path in the game: ${path}`)
  return full
}

/** Hashes of a folder's files, reusing the last ones for files whose size and time did not change. */
class FolderHashes {
  private readonly known = new Map<string, { size: number; mtimeMs: number; hash: string }>()
  async scan(root: string): Promise<Map<string, { size: number; hash: string | null }>> {
    const { files } = await scanProject(root)
    const out = new Map<string, { size: number; hash: string | null }>()
    for (const [path, stamp] of files) {
      const key = `${root}\n${path}`
      const known = this.known.get(key)
      if (known && known.size === stamp.size && known.mtimeMs === stamp.mtimeMs) {
        out.set(path, { size: stamp.size, hash: known.hash })
        continue
      }
      if (stamp.size > READ_LIMIT) {
        out.set(path, { size: stamp.size, hash: null })
        continue
      }
      const data = await readFile(abs(root, path)).catch(() => null)
      if (!data) continue
      const hash = sha(data)
      this.known.set(key, { size: stamp.size, mtimeMs: stamp.mtimeMs, hash })
      out.set(path, { size: stamp.size, hash })
    }
    return out
  }
}
const hashes = new FolderHashes()

interface Sides {
  base: Record<string, FileEntry>
  exp: Map<string, { size: number; hash: string | null }>
  mine: Map<string, { size: number; hash: string | null }>
}

async function sides(experiment: StoredExperiment, store: CheckpointStore): Promise<Sides> {
  const [base, exp, mine] = await Promise.all([store.files(experiment.base), hashes.scan(experiment.dir), hashes.scan(experiment.home)])
  return { base, exp, mine }
}

const hashOf = (entry: { hash: string | null; size: number } | undefined): string | null => (entry ? entry.hash ?? `size:${entry.size}` : null)

/** Files whose content differs between the base and the experiment, grouped into the parts' files. */
function changedFiles(s: Sides): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const paths = new Set([...Object.keys(s.base), ...s.exp.keys()])
  for (const path of paths) {
    if (hashOf(s.base[path]) === hashOf(s.exp.get(path))) continue
    const file = partFileOf(path)
    out.set(file, [...(out.get(file) ?? []), path])
  }
  return out
}

const decode = (data: Buffer | null) => (data ? data.toString('utf8') : null)

export interface Reader {
  base(path: string): Promise<Buffer | null>
  exp(path: string): Promise<Buffer | null>
  mine(path: string): Promise<Buffer | null>
}
export function reader(experiment: StoredExperiment, store: CheckpointStore): Reader {
  const read = (root: string) => async (path: string) => {
    const s = await stat(abs(root, path)).catch(() => null)
    if (!s?.isFile() || s.size > READ_LIMIT) return null
    return readFile(abs(root, path)).catch(() => null)
  }
  return { base: (path) => store.read(experiment.base, path).catch(() => null), exp: read(experiment.dir), mine: read(experiment.home) }
}

/** Everything the experiment changed, as parts (parts of one file come together, in file order). */
export async function experimentChanges(experiment: StoredExperiment, store: CheckpointStore): Promise<ExperimentChanges & { sides: Sides }> {
  const s = await sides(experiment, store)
  const read = reader(experiment, store)
  const parts: MergePart[] = []
  const skipped: string[] = []
  for (const [file, paths] of [...changedFiles(s)].sort(([a], [b]) => a.localeCompare(b))) {
    const extra = paths.filter((p) => p !== file)
    const structured = (isScene(file) || isEntryDoc(file)) && !extra.length
    if (structured) {
      const [base, exp, mine] = await Promise.all([read.base(file), read.exp(file), read.mine(file)])
      // Present but too large to read on some side: offered whole.
      const tooBig = (side: Buffer | null, entry: unknown) => side === null && entry !== undefined
      if (tooBig(base, s.base[file]) || tooBig(exp, s.exp.get(file)) || tooBig(mine, s.mine.get(file))) {
        skipped.push(file)
        continue
      }
      parts.push(...partsOfFile(file, decode(base), decode(exp), decode(mine)))
      continue
    }
    // Whole file (and its folder): compared by content.
    const all = [file, ...extra]
    const sig = (side: (p: string) => string | null) => {
      const each = all.map((p) => `${p}=${side(p) ?? '-'}`)
      return each.every((e) => e.endsWith('=-')) ? null : each.join('\n')
    }
    const base = sig((p) => hashOf(s.base[p]))
    const exp = sig((p) => hashOf(s.exp.get(p)))
    const mine = sig((p) => hashOf(s.mine.get(p)))
    // The document itself decides added and removed; its folder only changes it.
    const docBase = hashOf(s.base[file])
    const docExp = hashOf(s.exp.get(file))
    const part = filePart(file, docBase === null && docExp !== null ? null : base, docExp === null && docBase !== null ? null : exp, mine, extra)
    parts.push(part)
  }
  return { parts, skipped, sides: s }
}

async function writeAtomic(target: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
  try {
    await writeFile(temp, data)
    await rename(temp, target)
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

/**
 * Puts the chosen parts into the game. `before`/`after`: restore points taken around it (the
 * caller's), so one restore undoes all of it. Parts not chosen, and the user's own version of a
 * part they also changed unless they picked the experiment's, stay as they are.
 */
export async function bringIn(experiment: StoredExperiment, store: CheckpointStore, choices: Record<string, PartChoice>, checkpoint: () => Promise<string>): Promise<BringInResult & { parts: number }> {
  const { parts, sides: s } = await experimentChanges(experiment, store)
  const chosen = new Map(Object.entries(choices).filter(([id]) => parts.some((p) => p.id === id)))
  const picked = parts.filter((p) => chosen.get(p.id) === 'experiment')
  const before = await checkpoint()
  const read = reader(experiment, store)
  const written: string[] = []
  const byFile = new Map<string, MergePart[]>()
  for (const part of parts) byFile.set(part.file, [...(byFile.get(part.file) ?? []), part])
  for (const [file, fileParts] of byFile) {
    if (!fileParts.some((p) => chosen.get(p.id) === 'experiment')) continue
    const target = abs(experiment.home, file)
    if (fileParts[0]!.kind !== 'file') {
      const [base, exp, mine] = await Promise.all([read.base(file), read.exp(file), read.mine(file)])
      let text: string | null = null
      if (exp === null) {
        // The experiment deleted the file: only when the file is gone as a whole (scenes and documents removed whole).
      } else if (mine === null) text = decode(exp)
      else if (isScene(file)) text = applyScene(decode(base) ?? '', decode(exp)!, decode(mine)!, chosen, fileParts)
      else text = applyEntries(decode(exp)!, decode(mine)!, chosen, fileParts)
      if (text === null) continue
      await writeAtomic(target, text)
      written.push(file)
      continue
    }
    // A whole file, with its data folder: as it is in the experiment (gone where it is gone there).
    const part = fileParts[0]!
    const folderPrefix = fold(file.replace(/\.json$/i, '/'))
    const mineFolder = part.extra || isEntryDocLike(file) ? [...s.mine.keys()].filter((p) => fold(p).startsWith(folderPrefix)) : []
    const all = [...new Set([file, ...(part.extra ?? []), ...mineFolder])]
    for (const path of all) {
      const inExp = s.exp.has(path)
      const full = abs(experiment.home, path)
      if (!inExp) {
        if (s.mine.has(path)) {
          await rm(full, { force: true })
          written.push(path)
        }
        continue
      }
      const data = await readFile(abs(experiment.dir, path))
      await writeAtomic(full, data)
      written.push(path)
    }
  }
  const after = written.length ? await checkpoint() : before
  return { written, before, after, parts: picked.length }
}

/** Tile maps and terrains keep a data folder beside their document. */
const isEntryDocLike = (file: string) => /\.(tilemap|terrain)\.json$/i.test(file)
