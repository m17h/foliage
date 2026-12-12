/**
 * Where experiments live and how a copy is made (docs/design/2026-12-10-experiments.md).
 *
 * `<root>/<game key>/<id>/experiment.json` and `<root>/<game key>/<id>/game/`, the copy, under the
 * app's user data: never in the game's folder, never in git, next to the restore points. Each
 * experiment's start is a restore point of the game, pinned until it is thrown away: the base of
 * the three-way merge.
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import type { ExperimentInfo } from '../../shared/experiments/types'
import { projectCheckpointDir, type CheckpointStore, type ReplyCopy } from '../agent/checkpoints'

const ID = /^[a-z0-9-]{6,40}$/
const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
const key = (path: string) => (caseInsensitive ? resolve(path).toLowerCase() : resolve(path))
export const samePath = (a: string, b: string): boolean => key(a) === key(b)

export interface StoredExperiment extends ExperimentInfo {
  version: 1
  /** The game's restore point the experiment started from (pinned). */
  base: string
}

export class ExperimentRegistry {
  /** Experiments by id, as last read or written. */
  private readonly known = new Map<string, StoredExperiment>()
  constructor(readonly root: string, private readonly checkpoints: (projectDir: string) => CheckpointStore, private readonly trash: (path: string) => Promise<void>) {}

  private folderOf(home: string): string {
    return projectCheckpointDir(this.root, home)
  }
  private fileOf(home: string, id: string): string {
    return join(this.folderOf(home), id, 'experiment.json')
  }

  /** The experiment whose copy `dir` is (or contains); null for any other folder. */
  ofDir(dir: string): StoredExperiment | null {
    const target = key(dir)
    for (const e of this.known.values()) if (target === key(e.dir) || target.startsWith(key(e.dir) + sep)) return e
    return null
  }

  /** The game a folder belongs to: itself, or the game of the experiment it is the copy of. */
  homeOf(dir: string): string {
    return this.ofDir(dir)?.home ?? dir
  }

  get(id: string): StoredExperiment | null {
    return this.known.get(id) ?? null
  }

  /** The game's experiments, oldest first (read from disk). */
  async list(home: string): Promise<StoredExperiment[]> {
    const folder = this.folderOf(home)
    const out: StoredExperiment[] = []
    for (const name of await readdir(folder).catch(() => [] as string[])) {
      if (!ID.test(name)) continue
      const stored = await this.read(home, name)
      if (stored) out.push(stored)
    }
    for (const [id, e] of this.known) if (samePath(e.home, home) && !out.some((o) => o.id === id)) this.known.delete(id)
    return out.sort((a, b) => a.createdAt - b.createdAt)
  }

  private async read(home: string, id: string): Promise<StoredExperiment | null> {
    try {
      const raw = JSON.parse(await readFile(this.fileOf(home, id), 'utf8')) as Partial<StoredExperiment>
      if (raw.version !== 1 || raw.id !== id || typeof raw.name !== 'string' || typeof raw.base !== 'string') return null
      // The copy is where it is now (user data may have moved with the profile).
      const dir = join(this.folderOf(home), id, 'game')
      await stat(dir)
      const stored: StoredExperiment = {
        version: 1, id, name: raw.name, home, dir, base: raw.base, createdAt: Number(raw.createdAt) || 0,
        ...(raw.fromHistory === true && { fromHistory: true }),
        ...(raw.reversedReply === true && { reversedReply: true }),
        threads: Array.isArray(raw.threads) ? raw.threads.filter((t): t is string => typeof t === 'string') : [],
        broughtIn: raw.broughtIn && typeof raw.broughtIn === 'object' ? raw.broughtIn : null,
      }
      this.known.set(id, stored)
      return stored
    } catch {
      return null
    }
  }

  async save(stored: StoredExperiment): Promise<void> {
    const file = this.fileOf(stored.home, stored.id)
    const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`
    await mkdir(dirname(file), { recursive: true })
    try {
      await writeFile(temp, JSON.stringify(stored, null, 2), { encoding: 'utf8', flag: 'wx' })
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true }).catch(() => undefined)
    }
    this.known.set(stored.id, stored)
  }

  /** A name not taken yet among the game's experiments ("Night version 2"). */
  private async freeName(home: string, name: string): Promise<string> {
    const taken = new Set((await this.list(home)).map((e) => e.name.toLowerCase()))
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 48) || 'Experiment'
    if (!taken.has(clean.toLowerCase())) return clean
    for (let n = 2; ; n++) if (!taken.has(`${clean} ${n}`.toLowerCase())) return `${clean} ${n}`
  }

  /**
   * Makes an experiment of the game at `home` (its editor saved first): a pinned restore point of
   * the game, then its files copied (copy-on-write where the disk can) and checked against it.
   */
  async create(home: string, name: string, threads: string[], fromVersion?: string, reply?: ReplyCopy): Promise<StoredExperiment> {
    const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
    const folder = join(this.folderOf(home), id)
    const dir = join(folder, 'game')
    const store = this.checkpoints(home)
    const point = await store.create('experiment', reply ? [reply.from, reply.to] : fromVersion)
    await store.pin(`experiment:${id}`, point.id)
    try {
      const files = await store.files(point.id)
      await mkdir(dir, { recursive: true })
      // Base the merge on the game today, so choosing changes from an
      // earlier copy also detects edits made after opening that copy.
      if (reply) await store.copyVersion(point.id, dir, reply)
      else if (fromVersion) await store.copyVersion(fromVersion, dir)
      else await copyAll(home, dir, files, (path) => store.read(point.id, path))
      const stored: StoredExperiment = { version: 1, id, name: await this.freeName(home, name), home, dir, base: point.id, createdAt: Date.now(), threads, broughtIn: null, ...(fromVersion && { fromHistory: true }), ...(reply && { reversedReply: true }) }
      await this.save(stored)
      return stored
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
      await store.unpin(`experiment:${id}`).catch(() => undefined)
      throw error
    }
  }

  /** Throws an experiment away: its copy to the system trash (removed when there is none), its start no longer kept. */
  async discard(id: string): Promise<void> {
    const stored = this.known.get(id)
    if (!stored) return
    const folder = dirname(stored.dir)
    // The record goes first: a half-trashed copy is never listed as an experiment again.
    await rm(join(folder, 'experiment.json'), { force: true })
    this.known.delete(id)
    try { await this.trash(folder) } catch { await rm(folder, { recursive: true, force: true }).catch(() => undefined) }
    await this.checkpoints(stored.home).unpin(`experiment:${id}`).catch(() => undefined)
  }
}

/** How many files are copied at once. */
const PARALLEL = 16

/**
 * Copies the files a restore point lists from `from` to `to`, copy-on-write where the file system
 * can (APFS, ReFS, Btrfs). A file that changed after the restore point was taken is written from
 * it instead, so the copy is exactly the base.
 */
export async function copyAll(from: string, to: string, files: Record<string, { size: number; mtimeMs: number; hash: string | null }>, kept: (path: string) => Promise<Buffer | null>): Promise<void> {
  const paths = Object.keys(files)
  let next = 0
  const one = async (path: string) => {
    const entry = files[path]!
    const source = join(from, ...path.split('/'))
    const target = join(to, ...path.split('/'))
    if (!target.startsWith(resolve(to) + sep)) return
    await mkdir(dirname(target), { recursive: true })
    const now = await stat(source).catch(() => null)
    if (now && now.size === entry.size && Math.abs(now.mtimeMs - entry.mtimeMs) < 1) {
      await copyFile(source, target, constants.COPYFILE_FICLONE)
      return
    }
    const data = entry.hash ? await kept(path) : null
    if (data) await writeFile(target, data)
    // Too large to keep and changed since: the copy has it as it is now.
    else if (now) await copyFile(source, target, constants.COPYFILE_FICLONE)
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, paths.length) }, async () => {
    while (next < paths.length) await one(paths[next++]!)
  }))
}
