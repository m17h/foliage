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
import { comparable } from '../project/folders'
import { ProjectReferences, SCRIPT } from '../project/references'
import type { StoredExperiment } from './registry'

/** Larger files are listed as skipped and stay in place. */
const READ_LIMIT = 32 * 1024 * 1024

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const abs = (root: string, path: string) => {
  const full = resolve(root, ...path.split('/'))
  if (!full.startsWith(resolve(root) + sep)) throw new Error(`Not a path in the game: ${path}`)
  return full
}

/** Only used for explicit comparisons and merges. A length/time cache cannot
 * detect a same-size edit with a preserved modification time. */
async function scan(root: string, earlier: Iterable<string>) {
  const { files, complete, skipped, absent } = await scanProject(root, earlier)
  if (!complete) throw new Error('Some files could not be listed. Check that both project folders are available and try again.')
  const out = new Map<string, { size: number; hash: string | null }>()
  for (const [path, stamp] of files) {
    const hash = stamp.size > READ_LIMIT ? null : sha(await readFile(abs(root, path)))
    out.set(path, { size: stamp.size, hash })
  }
  return { files: out, listing: { has: (path: string) => out.has(path), skipped, absent } }
}

interface Sides {
  base: Record<string, FileEntry>
  exp: Map<string, { size: number; hash: string | null }>
  mine: Map<string, { size: number; hash: string | null }>
  /** Paths all three know about; the others stay as they are in the game. */
  listed: (path: string) => boolean
}

async function sides(experiment: StoredExperiment, store: CheckpointStore): Promise<Sides> {
  const base = await store.files(experiment.base)
  const [baseListing, exp, mine] = await Promise.all([store.listing(experiment.base), scan(experiment.dir, Object.keys(base)), scan(experiment.home, Object.keys(base))])
  const listed = comparable(baseListing, exp.listing, mine.listing)
  const only = <T>(entries: Iterable<[string, T]>) => [...entries].filter(([path]) => listed(path))
  return { base: Object.fromEntries(only(Object.entries(base))), exp: new Map(only(exp.files)), mine: new Map(only(mine.files)), listed }
}

const hashOf = (entry: { hash: string | null; size: number } | undefined): string | null => (entry ? entry.hash ?? `size:${entry.size}` : null)

/** Files whose content differs between the base and the experiment, grouped into the parts' files. */
function changedFiles(s: Sides): Map<string, string[]> {
  const groups = new Map<string, Set<string>>()
  const changed = new Set<string>()
  for (const path of new Set([...Object.keys(s.base), ...s.exp.keys(), ...s.mine.keys()])) {
    const file = partFileOf(path)
    if (s.exp.get(path)?.hash === null || s.base[path]?.hash === null ||
        hashOf(s.base[path]) !== hashOf(s.exp.get(path))) changed.add(file)
    let group = groups.get(file)
    if (!group) groups.set(file, group = new Set([file]))
    group.add(path)
  }
  return new Map([...changed].map(file => [file, [...groups.get(file)!]]))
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

/** Find direct links in bounded documents and scripts. Only group existing choices.
 * A reference can be optional. Never make an automatic merge decision. */
async function linkParts(parts: MergePart[], files: Sides['exp'], read: Reader) {
  const candidates = new Map<string, MergePart>()
  const groups = new Map<string, MergePart[]>()
  for (const part of parts) {
    if (part.change === 'removed') continue
    if (part.kind === 'file') candidates.set(part.file, part)
    if ((!part.file.endsWith('.json') && !SCRIPT.test(part.file)) || (part.kind !== 'object' && part.kind !== 'file')) continue
    let group = groups.get(part.file)
    if (!group) groups.set(part.file, group = [])
    group.push(part)
  }
  const refs = new ProjectReferences(new Set(candidates.keys()), new Set(files.keys()))
  let budget = 16 * 1024 * 1024
  for (const [file, group] of groups) {
    const size = files.get(file)?.size
    if (!size) continue
    if (size > 2 * 1024 * 1024 || size > budget) {
      refs.uncertain.add(file)
      continue
    }
    budget -= size
    const bytes = await read.exp(file)
    if (!bytes || sha(bytes) !== files.get(file)?.hash) {
      refs.uncertain.add(file)
      continue
    }
    if (SCRIPT.test(file)) {
      refs.scan(file, bytes.toString('utf8'))
      continue
    }
    let root
    try { root = JSON.parse(bytes.toString('utf8')) } catch {
      refs.uncertain.add(file)
      continue
    }
    const objects = new Map<string, { id: string; parent?: string }>()
    if (Array.isArray(root?.entities)) {
      for (const object of root.entities) if (typeof object?.id === 'string') objects.set(object.id, object)
    }
    const objectParts = new Map(group.filter(p => p.kind === 'object').map(p => [p.key, p.id]))
    for (const part of group) {
      const data = part.kind === 'object' ? objects.get(part.key!) : root
      refs.document(file, data, part.id)
      const parent = part.kind === 'object' && data?.parent && objectParts.get(data.parent)
      if (parent && parent !== part.id) part.related = [parent]
    }
  }
  for (const [file, group] of groups) {
    for (const part of group) {
      const links = refs.paths(SCRIPT.test(file) ? file : part.id)
      for (const path of links) {
        const id = candidates.get(path)!.id
        if (id !== part.id) (part.related ??= []).push(id)
      }
      if (refs.uncertain.has(file)) part.checkReferences = true
    }
  }
}

/** Everything the experiment changed, as parts (parts of one file come together, in file order). */
export async function experimentChanges(experiment: StoredExperiment, store: CheckpointStore): Promise<ExperimentChanges & { sides: Sides }> {
  const s = await sides(experiment, store)
  const entries = (files: Sides['mine']) => Array.from(files, ([path, entry]) => [path, hashOf(entry)] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  const revision = sha(Buffer.from(JSON.stringify([experiment.id, experiment.base, entries(s.mine), entries(s.exp)])))
  const read = reader(experiment, store)
  const parts: MergePart[] = []
  const skipped: string[] = []
  for (const [file, paths] of [...changedFiles(s)].sort(([a], [b]) => a.localeCompare(b))) {
    // Never remove/overwrite an unverified large file or a tile/terrain
    // chunk the creator added on their side without showing it as a conflict.
    if (paths.some(p => s.mine.get(p)?.hash === null || s.exp.get(p)?.hash === null || s.base[p]?.hash === null)) {
      skipped.push(file)
      continue
    }
    const extra = paths.filter((p) => p !== file).sort()
    const structured = (isScene(file) || isEntryDoc(file)) && !extra.length
    if (structured) {
      const [base, exp, mine] = await Promise.all([read.base(file), read.exp(file), read.mine(file)])
      // A missing read is not a deletion.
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
  await linkParts(parts, s.exp, read)
  return { parts, skipped, sides: s, revision }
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
export async function bringIn(experiment: StoredExperiment, store: CheckpointStore, choices: Record<string, PartChoice>, expected: string, checkpoint: () => Promise<string>): Promise<BringInResult & { parts: number }> {
  const before = await checkpoint()
  const saved = await store.files(before)
  const { parts, sides: s, revision } = await experimentChanges(experiment, store)
  if (revision !== expected || Object.keys(saved).filter(s.listed).length !== s.mine.size ||
    [...s.mine].some(([path, entry]) => !Object.hasOwn(saved, path) || (entry.hash && saved[path]!.hash !== entry.hash))) {
    throw new Error('The game or experiment changed after the preview. Reopen Bring into my game to review the latest changes.')
  }
  const chosen = new Map(Object.entries(choices).filter(([id]) => parts.some((p) => p.id === id)))
  const picked = parts.filter((p) => chosen.get(p.id) === 'experiment')
  const read = reader(experiment, store)
  const written = new Map<string, string | null>()
  const byFile = new Map<string, MergePart[]>()
  for (const part of parts) byFile.set(part.file, [...(byFile.get(part.file) ?? []), part])

  // A merge can span files. If a later write fails, only roll back content
  // we still own. Keep a newer hand edit even on the error path.
  async function apply(path: string, data: Buffer | null, expectedHash: string | null) {
    const target = await store.safeTarget(path)
    if (!target) throw new Error('Cannot restore this project path: ' + path)
    const current = await readFile(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if ((current ? sha(current) : null) !== expectedHash) throw new Error('File changed during recovery: ' + path)
    if (data === null) await rm(target)
    else await writeAtomic(target, data)
  }
  async function change(path: string, data: Buffer | null) {
    const previous = s.mine.get(path)?.hash ?? null
    const next = data ? sha(data) : null
    if (previous === next) return
    await apply(path, data, previous)
    written.set(path, next)
  }
  async function mergedDocument(file: string, fileParts: MergePart[]) {
    const [base, exp, mine] = await Promise.all([read.base(file), read.exp(file), read.mine(file)])
    if (!exp || sha(exp) !== s.exp.get(file)?.hash || (mine ? sha(mine) : undefined) !== s.mine.get(file)?.hash ||
        (base ? sha(base) : undefined) !== s.base[file]?.hash) throw new Error('The document changed during recovery: ' + file)
    const text = !mine ? decode(exp) : isScene(file)
      ? applyScene(decode(base) ?? '', decode(exp)!, decode(mine)!, chosen, fileParts)
      : applyEntries(decode(exp)!, decode(mine)!, chosen, fileParts)
    if (text === null) throw new Error('Could not merge the selected parts of ' + file)
    return text
  }

  const selectedFiles = new Set(picked.map(p => p.file))
  const removed = new Set(picked.filter(p => p.kind === 'file' && p.change === 'removed').map(p => p.file))
  // Validate direct references in the resulting documents, not just the
  // incoming files. A retained scene may use an image selected for removal.
  // This bounded check cannot infer code-generated paths.
  if (removed.size) {
    let budget = 16 * 1024 * 1024
    const files = new Set([...selectedFiles, ...s.mine.keys()])
    const refs = new ProjectReferences(removed, files)
    const retained: string[] = []
    for (const file of files) {
      if (!file.endsWith('.json') && !SCRIPT.test(file)) continue
      if (removed.has(file) && !SCRIPT.test(file)) continue
      const size = Math.max(s.mine.get(file)?.size ?? 0, s.exp.get(file)?.size ?? 0)
      if (size > 2 * 1024 * 1024 || size > budget) continue
      budget -= size
      // Read the old definition of removed scripts so we can identify
      // retained objects that still need them, regardless of filename.
      const incoming = !removed.has(file) && selectedFiles.has(file) && byFile.get(file)
      const content = incoming && incoming[0]!.kind !== 'file' ? await mergedDocument(file, incoming)
        : decode(await (incoming ? read.exp(file) : read.mine(file)))
      refs.scan(file, content)
      if (!removed.has(file)) retained.push(file)
    }
    for (const file of retained) {
      for (const path of refs.paths(file)) {
        throw new Error(file + ' still refers to ' + path + '. Keep the file or change the reference first.')
      }
    }
  }
  try {
    for (const [file, fileParts] of byFile) {
      if (!selectedFiles.has(file)) continue
      if (fileParts[0]!.kind !== 'file') {
        await change(file, Buffer.from(await mergedDocument(file, fileParts)))
        continue
      }
      // Include only members of the reviewed group, including map chunks.
      for (const path of [file, ...(fileParts[0]!.extra ?? [])]) {
        const data = s.exp.has(path) ? await readFile(abs(experiment.dir, path)) : null
        if (data && sha(data) !== s.exp.get(path)?.hash) throw new Error('The experiment changed during recovery: ' + path)
        await change(path, data)
      }
    }
    const after = written.size ? await checkpoint() : before
    return { written: [...written.keys()], before, after, parts: picked.length }
  } catch (error) {
    const failed: string[] = []
    for (const [path, expectedHash] of [...written].reverse()) {
      try {
        const original = await store.read(before, path)
        if ((original ? sha(original) : undefined) !== saved[path]?.hash) throw new Error('Missing original')
        await apply(path, original, expectedHash)
      } catch { failed.push(path) }
    }
    if (failed.length) throw new Error('Some changes could not be rolled back. Review Project history before continuing. Check ' + failed.slice(0, 3).join(', '))
    throw error
  }
}
