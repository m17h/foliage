/**
 * Restore points of a project's own files, so whatever Claude does in a reply
 * can be undone ("Undo Claude's changes") and that undo itself redone.
 *
 * A checkpoint is a list of the project's files (path, size, modification
 * time, sha256 of the content). Contents are stored once per distinct version
 * (content-addressed `objects/ab/<sha256>[.gz]`), so a checkpoint only costs
 * the files that changed since the one before; an unchanged file (same size
 * and modification time as last seen) is not even read again.
 *
 * Where: the app's user data (`<userData>/checkpoints/<project key>/`), not
 * the project folder. Claude works in the project with shell commands and
 * could delete or "clean up" a hidden folder there (`git clean`, `rm -rf`);
 * the project may be a git repository or a synced folder that should not grow
 * with copies of itself; and the project's file watcher stays quiet. Moving a
 * project folder starts it with no restore points.
 *
 * What: every file of the project except what the engine treats as not the
 * user's (dependency and build folders, caches, `.git`, the engine reference
 * in `.foliage/`, temp files of atomic writes), links, and files over
 * `maxFileBytes` (listed by size and time only: such a file can't be brought
 * back, and is never deleted without the system trash).
 *
 * Retention: the newest `maxCheckpoints`, fewer when their contents together
 * pass `maxBytes` (the newest few are always kept). Contents no remaining
 * checkpoint uses are deleted. All work on one store is serialized.
 *
 * Nothing here touches `.git`, follows links out of the project, or writes
 * outside it.
 */
import { createHash, randomBytes } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import type { CheckpointReason, HistoryPicture, ProjectHistory } from '../../shared/project-history'
import { imageSize } from '../connections/files/image'
import { comparable, follow, isOutputFolder, isToolFolder, outputTooBig, type Listing } from '../project/folders'
import { buildReplyReview } from './reply-review'
import { PROJECT_DATA_DIRS } from '../../shared/project'
import type { AgentRestoreConflict, AgentRestorePlan, AgentRestoreRequest } from '../../shared/agent'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

const DATA_DIRS = new Set(PROJECT_DATA_DIRS.map((d) => d.toLowerCase()))
/** Engine files in `.foliage/` that are the project's state (the rest is regenerated, like the engine reference). */
const DATA_FILES_KEPT = new Set(['blender.json'])
const TEMP_FILE = /\.[0-9a-f]{16}\.tmp$/i
/** Formats that are compressed already: stored as they are. */
const PACKED = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.glb', '.zip', '.gz', '.7z', '.ogg', '.mp3', '.m4a', '.aac', '.opus', '.flac', '.mp4', '.webm', '.mov', '.spz', '.ktx2', '.basis', '.woff', '.woff2', '.pack'])
/** Read whole into memory up to this size; bigger files are copied and hashed from the copy. */
const IN_MEMORY_LIMIT = 32 * 1024 * 1024
const MAX_FILES = 100_000
const MAX_DEPTH = 32
/** The newest checkpoints are kept whatever their size. */
const MIN_KEEP = 3
/**
 * A file modified this close to when it was read may change again within the
 * same timestamp tick (whole seconds on some disks) without its size or time
 * changing: it is read again next time rather than trusted.
 */
const RACY_MS = 2000

const windowsLike = process.platform === 'win32' || process.platform === 'darwin'
const lower = (name: string) => (windowsLike ? name.toLowerCase() : name)
const posix = (path: string) => path.split(sep).join('/')

export type { CheckpointReason } from '../../shared/project-history'

export interface FileEntry {
  size: number
  mtimeMs: number
  /** sha256 of the content; null when the file was too large to keep. */
  hash: string | null
}

interface Manifest {
  version: 1
  id: string
  createdAt: number
  reason: CheckpointReason
  picture?: HistoryPicture
  /** False when the project had more files than a checkpoint lists: it can't be restored from. */
  complete: boolean
  /** Output folders too big to save whole: only files saved before are in them (missing: made when no output folder was saved). */
  skipped?: string[]
  /** Files followed in those folders that were gone. */
  absent?: string[]
  files: Record<string, FileEntry>
}

export interface CheckpointStoreOptions {
  /** Folder of this project's checkpoints (created on first use). */
  dir: string
  projectDir: string
  maxCheckpoints?: number
  maxBytes?: number
  maxFileBytes?: number
  /** Moves a file to the system trash: used for files the checkpoint could not keep a copy of. */
  trash?: (absolutePath: string) => Promise<void>
}

export interface CheckpointInfo {
  id: string
  /** True when nothing changed since the latest checkpoint, which is returned instead of a new one. */
  reused: boolean
}

export type RestoreResult =
  /** The files changed since the preview (`request.seen`): nothing was written; `plan` is the new one. */
  | { stale: true; plan: AgentRestorePlan }
  | {
      stale: false
      plan: AgentRestorePlan
      /** The checkpoint taken just before restoring: restoring it brings the undone changes back. */
      savedAs: string
      /** Files that could not be written or removed (left as they were). */
      failed: string[]
      /** Files put back or removed. */
      restored: string[]
    }

export interface ReplyCopy {
  from: string
  to: string
  scope: RestoreScope
}

/**
 * Which of the files that changed are restored (`claude`), offered to the
 * user (`conflicts`) or left alone and listed (`kept`). `existed`: the file
 * was there at `from`. Without one, every changed file is restored.
 */
export type RestoreScope = (changed: string[], existed: (path: string) => boolean) => {
  claude: string[]
  conflicts: { path: string; reason: AgentRestoreConflict['reason'] }[]
  kept: string[]
}

/** How a file is now, as the confirmation of a restore is bound to it (null: missing). */
const seenOf = (state: FileEntry | 'other' | null): string | null =>
  state === null ? null : state === 'other' ? 'other' : state.hash ?? ('~' + state.size + ':' + state.mtimeMs)

/** A message for the user (plain language), as opposed to an unexpected failure. */
export class CheckpointError extends Error {}

/** The folder of a project's checkpoints under `base`, named by a hash of the project's path. */
export function projectCheckpointDir(base: string, projectDir: string): string {
  const key = lower(resolve(projectDir))
  return join(base, createHash('sha256').update(key).digest('hex').slice(0, 24))
}

const sameEntry = (a: FileEntry | null | undefined, b: FileEntry | null | undefined): boolean => {
  if (!a || !b) return !a && !b
  if (a.hash && b.hash) return a.hash === b.hash
  return a.size === b.size && a.mtimeMs === b.mtimeMs
}

/** Paths whose content differs between two file lists. */
export function changedPaths(from: Record<string, FileEntry>, to: Record<string, FileEntry>): string[] {
  const out = new Set<string>()
  for (const [path, entry] of Object.entries(to)) if (!sameEntry(from[path], entry)) out.add(path)
  for (const path of Object.keys(from)) if (!(path in to)) out.add(path)
  return [...out].sort()
}

type Saved = Pick<Manifest, 'files' | 'skipped' | 'absent'>
const listingOf = ({ files, skipped, absent }: Saved): Listing => ({ has: (path) => Object.hasOwn(files, path), skipped, absent })

/** The same between restore points: what one of them did not save is not a change. `others` must know it too. */
function changedBetween(from: Saved, to: Saved, ...others: Saved[]): string[] {
  return changedPaths(from.files, to.files).filter(comparable(...[from, to, ...others].map(listingOf)))
}

async function hashFile(path: string): Promise<string | null> {
  return new Promise((resolveHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', () => resolveHash(null))
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const tempName = (path: string) => `${path}.${randomBytes(8).toString('hex')}.tmp`

/** Renames, retrying briefly where Windows reports a file in use (a reader, the watcher, antivirus). */
async function renameRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (err) {
      if (process.platform !== 'win32' || attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
      await new Promise((r) => setTimeout(r, 30 * (attempt + 1)))
    }
  }
}

/**
 * Every file of the project a checkpoint lists: project-relative POSIX path -> size and time.
 * `skipped`: output folders too big to save, in which only the `earlier` files are listed (`absent`: the ones gone).
 */
export async function scanProject(root: string, earlier: Iterable<string> = []): Promise<{ files: Map<string, { size: number; mtimeMs: number }>; complete: boolean; skipped: string[]; absent: string[] }> {
  const files = new Map<string, { size: number; mtimeMs: number }>()
  const skipped: string[] = []
  const absent: string[] = []
  let complete = true
  const walk = async (dir: string, depth: number, inData: boolean, inOutput = false): Promise<void> => {
    if (depth > MAX_DEPTH) { complete = false; return }
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { complete = false; return }
    for (const entry of entries) {
      if (files.size >= MAX_FILES) { complete = false; return }
      const full = join(dir, entry.name)
      const name = lower(entry.name)
      if (entry.isDirectory()) {
        if (inData || isToolFolder(name)) continue
        const output = !inOutput && isOutputFolder(name)
        if (output && await outputTooBig(full)) {
          const folder = posix(relative(root, full))
          skipped.push(folder)
          await follow(root, folder, earlier, (path, s) => files.set(path, { size: s.size, mtimeMs: s.mtimeMs }), absent)
          continue
        }
        await walk(full, depth + 1, depth === 0 && DATA_DIRS.has(name), inOutput || output)
      } else if (entry.isFile()) {
        if (TEMP_FILE.test(entry.name) || (inData && !DATA_FILES_KEPT.has(name))) continue
        try {
          const s = await lstat(full)
          if (s.isFile()) files.set(posix(relative(root, full)), { size: s.size, mtimeMs: s.mtimeMs })
        } catch { complete = false }
      }
    }
  }
  await walk(root, 0, false)
  return { files, complete, skipped: skipped.sort(), absent: absent.sort() }
}

export class CheckpointStore {
  readonly dir: string
  readonly projectDir: string
  private readonly maxCheckpoints: number
  private readonly maxBytes: number
  private readonly maxFileBytes: number
  private readonly trash?: (absolutePath: string) => Promise<void>
  private queue: Promise<unknown> = Promise.resolve()
  /** Manifests by id (loaded lazily, all of them are small). */
  private manifests: Map<string, Manifest> | null = null
  /** Stored contents: sha256 -> bytes on disk. */
  private objects: Map<string, number> | null = null
  /** Last known entry per path, so unchanged files are not read again. */
  private known = new Map<string, FileEntry>()
  /** Paths of `known` read too soon after they were modified to trust their size and time (RACY_MS). */
  private racy = new Set<string>()
  /** Checkpoints never pruned: the start of each experiment (experiments/registry.ts), by who holds them. */
  private pins: Record<string, string> = {}

  constructor(options: CheckpointStoreOptions) {
    this.dir = options.dir
    this.projectDir = resolve(options.projectDir)
    this.maxCheckpoints = options.maxCheckpoints ?? 40
    this.maxBytes = options.maxBytes ?? 2 * 1024 * 1024 * 1024
    this.maxFileBytes = options.maxFileBytes ?? 64 * 1024 * 1024
    this.trash = options.trash
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation)
    this.queue = result.catch(() => undefined)
    return result
  }

  // --- storage ----------------------------------------------------------------------------------

  private get manifestDir() { return join(this.dir, 'checkpoints') }
  private get objectDir() { return join(this.dir, 'objects') }
  private objectPath(hash: string, packed: boolean) { return join(this.objectDir, hash.slice(0, 2), packed ? `${hash}.gz` : hash) }

  private async load(): Promise<void> {
    if (this.manifests && this.objects) return
    await mkdir(this.manifestDir, { recursive: true })
    await mkdir(this.objectDir, { recursive: true })
    await writeFile(join(this.dir, 'project.json'), JSON.stringify({ path: this.projectDir }, null, 2)).catch(() => undefined)
    const manifests = new Map<string, Manifest>()
    for (const name of await readdir(this.manifestDir).catch(() => [] as string[])) {
      if (!name.endsWith('.json')) continue
      try {
        const m = JSON.parse(await readFile(join(this.manifestDir, name), 'utf8')) as Manifest
        if (m?.version === 1 && typeof m.id === 'string' && m.files && typeof m.files === 'object') manifests.set(m.id, m)
      } catch { /* unreadable: ignored, its contents are collected */ }
    }
    const objects = new Map<string, number>()
    for (const prefix of await readdir(this.objectDir).catch(() => [] as string[])) {
      for (const name of await readdir(join(this.objectDir, prefix)).catch(() => [] as string[])) {
        const hash = name.replace(/\.gz$/, '')
        if (!/^[0-9a-f]{64}$/.test(hash)) {
          // A copy interrupted before it was named: never used.
          if (TEMP_FILE.test(name)) await rm(join(this.objectDir, prefix, name), { force: true }).catch(() => undefined)
          continue
        }
        const size = await stat(join(this.objectDir, prefix, name)).then((s) => s.size, () => -1)
        if (size >= 0) objects.set(hash, size)
      }
    }
    this.manifests = manifests
    this.objects = objects
    try {
      const pins: unknown = JSON.parse(await readFile(join(this.dir, 'pins.json'), 'utf8'))
      if (pins && typeof pins === 'object') this.pins = Object.fromEntries(Object.entries(pins).filter(([, id]) => typeof id === 'string')) as Record<string, string>
    } catch { /* none */ }
    const latest = this.sorted().at(-1)
    if (latest) for (const [path, entry] of Object.entries(latest.files)) if (!entry.hash || objects.has(entry.hash)) this.known.set(path, entry)
    // Contents left by an interrupted checkpoint or prune.
    await this.collect(new Set())
  }

  private sorted(): Manifest[] {
    return [...this.manifests!.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }

  private async putObject(hash: string, data: Uint8Array, path: string): Promise<void> {
    if (this.objects!.has(hash)) return
    const packed = data.length > 512 && !PACKED.has(extname(path).toLowerCase())
    const body = packed ? await gzipAsync(data, { level: 6 }) : data
    const target = this.objectPath(hash, packed)
    await mkdir(dirname(target), { recursive: true })
    const temp = tempName(target)
    try {
      await writeFile(temp, body)
      await renameRetry(temp, target)
    } finally { await rm(temp, { force: true }).catch(() => undefined) }
    this.objects!.set(hash, body.length)
  }

  /** Reads a project file and keeps its content; null when it vanished. */
  private async keep(path: string, stamp: { size: number; mtimeMs: number }): Promise<FileEntry | null> {
    const absolute = join(this.projectDir, path)
    if (stamp.size > this.maxFileBytes) return { size: stamp.size, mtimeMs: stamp.mtimeMs, hash: null }
    if (stamp.size <= IN_MEMORY_LIMIT) {
      let data: Buffer
      try { data = await readFile(absolute) } catch { return null }
      const hash = sha256(data)
      await this.putObject(hash, data, path)
      return { size: data.length, mtimeMs: stamp.mtimeMs, hash }
    }
    // Large: copy first (a clone where the file system can), then hash the copy, so what is kept is what was hashed.
    await mkdir(this.objectDir, { recursive: true })
    const temp = tempName(join(this.objectDir, 'incoming'))
    try {
      try { await copyFile(absolute, temp, constants.COPYFILE_FICLONE) } catch { return null }
      const hash = await hashFile(temp)
      if (!hash) return null
      const size = (await stat(temp)).size
      if (!this.objects!.has(hash)) {
        const target = this.objectPath(hash, false)
        await mkdir(dirname(target), { recursive: true })
        await renameRetry(temp, target)
        this.objects!.set(hash, size)
      }
      return { size, mtimeMs: stamp.mtimeMs, hash }
    } finally { await rm(temp, { force: true }).catch(() => undefined) }
  }

  /** Writes a kept content to a project file (atomically); false when the content is missing or damaged. */
  private async writeBack(hash: string, absolute: string): Promise<boolean> {
    const raw = this.objectPath(hash, false)
    const packed = this.objectPath(hash, true)
    await mkdir(dirname(absolute), { recursive: true })
    const temp = tempName(absolute)
    try {
      if (await stat(packed).then(() => true, () => false)) {
        const data = await gunzipAsync(await readFile(packed))
        if (sha256(data) !== hash) return false
        await writeFile(temp, data, { flag: 'wx' })
      } else if (await stat(raw).then(() => true, () => false)) {
        await copyFile(raw, temp, constants.COPYFILE_FICLONE)
        if ((await hashFile(temp)) !== hash) return false
      } else return false
      await renameRetry(temp, absolute)
      return true
    } finally { await rm(temp, { force: true }).catch(() => undefined) }
  }

  /** The project file for a checkpoint path, or null when the path could leave the project or reach `.git`. */
  async safeTarget(path: string): Promise<string | null> {
    if (!path || path.includes('\0') || path.includes('\\') || isAbsolute(path) || /^[a-z]:/i.test(path)) return null
    const parts = path.split('/')
    if (parts.some((part) => !part || part === '.' || part === '..' || lower(part) === '.git')) return null
    const target = resolve(this.projectDir, ...parts)
    const rel = relative(this.projectDir, target)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
    // No link anywhere on the way may lead out of the project.
    let root: string
    try { root = await realpath(this.projectDir) } catch { return null }
    let cursor = this.projectDir
    for (const part of parts) {
      cursor = join(cursor, part)
      let info
      try { info = await lstat(cursor) } catch { break }
      if (info.isSymbolicLink()) return null
      const real = await realpath(cursor).catch(() => null)
      const within = real && relative(root, real)
      if (within === null || within === undefined || within.startsWith('..') || isAbsolute(within)) return null
    }
    return target
  }

  /** The entry last seen for a file, when its size and time still match and can be trusted. */
  private trusted(path: string, stamp: { size: number; mtimeMs: number }): FileEntry | null {
    const known = this.known.get(path)
    return known && !this.racy.has(path) && known.size === stamp.size && known.mtimeMs === stamp.mtimeMs ? known : null
  }
  private remember(path: string, entry: FileEntry, readAt: number): void {
    this.known.set(path, entry)
    if (readAt - entry.mtimeMs < RACY_MS) this.racy.add(path)
    else this.racy.delete(path)
  }

  /** The file as it is now (hashing it only when it changed since last seen). */
  private async current(path: string): Promise<FileEntry | 'other' | null> {
    const absolute = join(this.projectDir, path)
    let info
    try { info = await lstat(absolute) } catch { return null }
    if (!info.isFile()) return 'other'
    const known = this.trusted(path, info)
    if (known) return known
    if (info.size > this.maxFileBytes) return { size: info.size, mtimeMs: info.mtimeMs, hash: null }
    const hash = await hashFile(absolute)
    return { size: info.size, mtimeMs: info.mtimeMs, hash }
  }

  private async saveManifest(manifest: Manifest): Promise<void> {
    const target = join(this.manifestDir, `${manifest.id}.json`)
    const temp = tempName(target)
    try {
      await writeFile(temp, JSON.stringify(manifest))
      await renameRetry(temp, target)
    } finally { await rm(temp, { force: true }).catch(() => undefined) }
    this.manifests!.set(manifest.id, manifest)
  }

  /** Deletes stored contents no checkpoint uses. */
  private async collect(protect: Set<string>): Promise<void> {
    const used = new Set<string>()
    for (const manifest of this.manifests!.values()) for (const entry of Object.values(manifest.files)) if (entry.hash) used.add(entry.hash)
    for (const id of protect) for (const entry of Object.values(this.manifests!.get(id)?.files ?? {})) if (entry.hash) used.add(entry.hash)
    for (const hash of [...this.objects!.keys()]) {
      if (used.has(hash)) continue
      await rm(this.objectPath(hash, true), { force: true }).catch(() => undefined)
      await rm(this.objectPath(hash, false), { force: true }).catch(() => undefined)
      this.objects!.delete(hash)
    }
    for (const [path, entry] of this.known) if (entry.hash && !this.objects!.has(entry.hash)) this.known.delete(path)
  }

  private async prune(protect: Set<string>): Promise<void> {
    const all = this.sorted()
    const dropped = new Set<string>()
    const pinned = new Set(Object.values(this.pins))
    const removable = (m: Manifest) => !protect.has(m.id) && !pinned.has(m.id) && !dropped.has(m.id)
    for (const m of all.slice(0, Math.max(0, all.length - this.maxCheckpoints))) if (removable(m)) dropped.add(m.id)
    const bytes = () => {
      const used = new Set<string>()
      for (const m of all) if (!dropped.has(m.id)) for (const e of Object.values(m.files)) if (e.hash) used.add(e.hash)
      let total = 0
      for (const hash of used) total += this.objects!.get(hash) ?? 0
      return total
    }
    for (const m of all) {
      if (all.length - dropped.size <= MIN_KEEP || bytes() <= this.maxBytes) break
      if (removable(m)) dropped.add(m.id)
    }
    if (!dropped.size) return
    for (const id of dropped) {
      await rm(join(this.manifestDir, `${id}.json`), { force: true }).catch(() => undefined)
      this.manifests!.delete(id)
    }
    await this.collect(protect)
  }

  // --- checkpoints ------------------------------------------------------------------------------

  /** Files the latest and the given restore points tell about: followed even when their folder has become too big. */
  private earlier(...manifests: (Manifest | undefined)[]): string[] {
    return [this.sorted().at(-1), ...manifests].flatMap((m) => (m ? [...Object.keys(m.files), ...m.absent ?? []] : []))
  }

  private async createLocked(reason: CheckpointReason, protect: Set<string> = new Set()): Promise<CheckpointInfo> {
    await this.load()
    const readAt = Date.now()
    const scan = await scanProject(this.projectDir, this.earlier(...[...protect].map((id) => this.manifests!.get(id))))
    const { files, skipped, absent } = scan
    let complete = scan.complete
    const entries: Record<string, FileEntry> = {}
    const racy = new Set<string>()
    for (const [path, stamp] of files) {
      const known = this.trusted(path, stamp)
      const entry = known && (known.hash ? this.objects!.has(known.hash) : stamp.size > this.maxFileBytes)
        ? known
        : await this.keep(path, stamp)
      if (!entry) { complete = false; continue }
      entries[path] = entry
      if (readAt - entry.mtimeMs < RACY_MS) racy.add(path)
    }
    this.known = new Map(Object.entries(entries))
    this.racy = racy
    // Nothing changed since the latest checkpoint: it already is this one.
    const latest = this.sorted().at(-1)
    if (latest && latest.complete === complete && latest.skipped?.join('\n') === skipped.join('\n') && (latest.absent ?? []).join('\n') === absent.join('\n') && changedPaths(latest.files, entries).length === 0) return { id: latest.id, reused: true }
    const createdAt = Math.max(Date.now(), (latest?.createdAt ?? 0) + 1)
    const manifest: Manifest = { version: 1, id: `${createdAt.toString(36)}-${randomBytes(4).toString('hex')}`, createdAt, reason, complete, skipped, ...(absent.length && { absent }), files: entries }
    await this.saveManifest(manifest)
    await this.prune(new Set([...protect, manifest.id]))
    return { id: manifest.id, reused: false }
  }

  /** Saves the project's files as they are now. */
  create(reason: CheckpointReason, protect?: string | string[]): Promise<CheckpointInfo> {
    return this.serial(() => this.createLocked(reason, new Set(typeof protect === 'string' ? [protect] : protect)))
  }

  /** Attach only an editor view of the exact scene version in this checkpoint. */
  picture(id: string, hash: string, picture: HistoryPicture): Promise<boolean> {
    return this.serial(async () => {
      await this.load()
      const m = this.manifests!.get(id)
      if (!m?.complete || m.picture || !picture || typeof picture.scene !== 'string' ||
        typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash) || m.files[picture.scene]?.hash !== hash ||
        typeof picture.image !== 'string' || picture.image.length > 280_000 ||
        !/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(picture.image)) return false
      const size = imageSize(Buffer.from(picture.image.split(',')[1]!, 'base64'))
      if (!size || size.width > 224 || size.height > 224) return false
      await this.saveManifest({ ...m, picture: { scene: picture.scene, image: picture.image } })
      return true
    })
  }

  history(): Promise<ProjectHistory> {
    return this.serial(async () => {
      await this.load()
      const bytes = [...this.objects!.values()].reduce((sum, size) => sum + size, 0)
      const points = this.sorted().map((m, i, all) => {
        const previous = all[i - 1]
        const paths = previous ? changedBetween(previous, m) : null
        const entries = Object.values(m.files)
        return {
          id: m.id, reason: m.reason, createdAt: m.createdAt, count: entries.length,
          changed: paths?.length ?? null, sample: paths?.slice(0, 12) ?? [],
          unavailable: m.complete ? entries.filter(e => !e.hash || !this.objects!.has(e.hash)).length : entries.length || 1,
          ...(m.picture && { picture: m.picture }),
        }
      }).reverse()
      return { points, bytes, maxBytes: this.maxBytes, maxPoints: this.maxCheckpoints }
    })
  }

  /** Populate only a fresh experiment. Never silently substitute today's file
   * for a missing, oversized or damaged historical version. */
  copyVersion(id: string, dir: string, reply?: ReplyCopy): Promise<void> {
    return this.serial(async () => {
      await this.load()
      const files = { ...this.manifestOf(id).files }
      if (reply) {
        // Start with today's project. Revert only files the ledger attributes
        // exclusively to this reply. Never copy a partially reversed reply.
        const start = this.manifestOf(reply.from)
        const end = this.manifestOf(reply.to)
        const before = start.files
        const after = end.files
        const { claude: owned, conflicts } = reply.scope(changedBetween(start, end, this.manifestOf(id)), p => Object.hasOwn(before, p))
        if (!owned.length || conflicts.length) throw new CheckpointError('The reply shares edits or its ownership is uncertain. Use Project history to inspect an earlier version.')
        for (const path of owned) {
          if (!sameEntry(files[path], after[path]) || after[path]?.hash === null) {
            throw new CheckpointError('A file changed again or is unavailable. Use Project history to compare it without losing work.')
          }
          if (before[path]) files[path] = before[path]
          else delete files[path]
        }
      }
      for (const [path, entry] of Object.entries(files)) {
        const target = resolve(dir, path)
        if (!target.startsWith(resolve(dir) + sep) || path.includes('\\') || path.includes(':') ||
          path.split('/').some(p => !p || p === '.' || p === '..')) throw new CheckpointError('Invalid path in the saved project.')
        const bytes = await this.readKept(entry)
        if (!bytes) throw new CheckpointError('A saved copy of ' + path + ' is unavailable. Your game is unchanged.')
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, bytes, { flag: 'wx' })
      }
    })
  }

  /** Keeps a checkpoint until `unpin` (by `holder`; one per holder): an experiment's start. */
  pin(holder: string, id: string): Promise<void> {
    return this.serial(async () => {
      await this.load()
      if (!this.manifests!.has(id)) throw new CheckpointError('That restore point is no longer kept.')
      this.pins[holder] = id
      await this.savePins()
    })
  }

  unpin(holder: string): Promise<void> {
    return this.serial(async () => {
      await this.load()
      if (!(holder in this.pins)) return
      delete this.pins[holder]
      await this.savePins()
    })
  }

  private async savePins(): Promise<void> {
    const file = join(this.dir, 'pins.json')
    const temp = tempName(file)
    try {
      await writeFile(temp, JSON.stringify(this.pins, null, 2))
      await renameRetry(temp, file)
    } finally { await rm(temp, { force: true }).catch(() => undefined) }
  }

  /** The files a checkpoint lists (path -> size, time, hash). */
  files(id: string): Promise<Record<string, FileEntry>> {
    return this.serial(async () => {
      await this.load()
      return { ...this.manifestOf(id).files }
    })
  }

  /** Which paths it knows about (project/folders.ts `comparable`). */
  listing(id: string): Promise<Listing> {
    return this.serial(async () => {
      await this.load()
      return listingOf(this.manifestOf(id))
    })
  }

  /** True while the checkpoint is still kept. */
  has(id: string): Promise<boolean> {
    return this.serial(async () => { await this.load(); return this.manifests!.has(id) })
  }

  /** A file as it was at a checkpoint: null when it was not there, or no copy is kept. */
  read(id: string, path: string): Promise<Buffer | null> {
    return this.serial(async () => {
      await this.load()
      const entry = this.manifestOf(id).files[path]
      return entry ? this.readKept(entry) : null
    })
  }

  private async readKept({ hash, size }: FileEntry): Promise<Buffer | null> {
    if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null
    const data = await readFile(this.objectPath(hash, true)).then(
      (packed) => gunzipAsync(packed, { maxOutputLength: Math.max(1, size) }),
      () => readFile(this.objectPath(hash, false)).catch(() => null),
    )
    return data && sha256(data) === hash ? data : null
  }

  /** Compare one reply without creating a checkpoint or racing retention. */
  review(from: string, to: string, scope: RestoreScope) {
    return this.serial(async () => {
      await this.load()
      const before = this.manifestOf(from).files
      const after = this.manifestOf(to).files
      const changes = scope(changedBetween(this.manifestOf(from), this.manifestOf(to)), (path) => Object.hasOwn(before, path))
      const result = await buildReplyReview(before, after, changes, (path) => this.safeTarget(path), (entry) => this.readKept(entry))
      for (const file of result.files) {
        const old = this.manifestOf(from).picture
        const next = this.manifestOf(to).picture
        if (old?.scene === file.path && next?.scene === file.path) file.views = { before: old.image, after: next.image }
      }
      return result
    })
  }

  /** Files that differ between two checkpoints. */
  changes(from: string, to: string): Promise<string[]> {
    return this.serial(async () => {
      await this.load()
      return changedBetween(this.manifestOf(from), this.manifestOf(to))
    })
  }

  /** The files that differ between two checkpoints, sorted by `scope` (whose they are). */
  scopedChanges(from: string, to: string, scope: RestoreScope): Promise<ReturnType<RestoreScope>> {
    return this.serial(async () => {
      await this.load()
      const start = this.manifestOf(from)
      return scope(changedBetween(start, this.manifestOf(to)), (path) => !!start.files[path])
    })
  }

  private manifestOf(id: string): Manifest {
    const manifest = this.manifests!.get(id)
    if (!manifest) throw new CheckpointError('This restore point is no longer kept (only the most recent ones are).')
    if (!manifest.complete) throw new CheckpointError('This restore point is incomplete. Some files could not be read or the project exceeded the scan limits.')
    return manifest
  }

  /**
   * What restoring would do: the files that changed between `from` and `to`
   * (`to` null: now), as far as `scope` says they are to be restored, are
   * put back as they are in `target`. `expected` is how those files should
   * be now; any that differ were changed again since, and those later changes
   * are lost too.
   */
  private async planLocked(request: AgentRestoreRequest, saved: Manifest | null, scope?: RestoreScope): Promise<{ plan: AgentRestorePlan; target: Manifest; now: Map<string, FileEntry | 'other' | null> }> {
    await this.load()
    const target = this.manifestOf(request.target)
    const from = this.manifestOf(request.from)
    const to = request.to ? this.manifestOf(request.to) : null
    const expected = request.expected ? this.manifestOf(request.expected) : null
    const now = saved?.files
    let paths: string[]
    const states = new Map<string, FileEntry | 'other' | null>()
    if (to) paths = changedBetween(from, to, target)
    else {
      // No checkpoint after the reply: everything changed since `from`.
      const scan = now ? null : await scanProject(this.projectDir, this.earlier(target, from, ...(expected ? [expected] : [])))
      paths = changedBetween(from, saved ?? { skipped: scan!.skipped, absent: scan!.absent, files: Object.fromEntries(await Promise.all([...scan!.files.keys()].map(async (p) => {
        const c = await this.current(p)
        return [p, c && c !== 'other' ? c : { size: -1, mtimeMs: -1, hash: null }] as const
      }))) }, target)
    }
    const scoped = scope ? scope(paths, (path) => !!from.files[path]) : { claude: paths, conflicts: [], kept: [] }
    const plan: AgentRestorePlan = { revert: [], recreate: [], remove: [], laterEdits: [], unavailable: [], conflicts: [], kept: scoped.kept, seen: {} }
    /** What restoring `path` does: a change, 'same' (already as wanted) or 'unavailable'. */
    const keptNow = saved ? comparable(listingOf(saved)) : () => true
    const evaluate = async (path: string): Promise<{ change: 'same' | 'unavailable' | 'remove' | 'recreate' | 'revert'; later: boolean }> => {
      // Not in the copy taken just before: never replaced, it could not be brought back.
      const kept = keptNow(path)
      const state = now && kept ? (now[path] ?? null) : await this.current(path)
      states.set(path, state)
      plan.seen[path] = seenOf(state)
      const want = target.files[path]
      const later = !!expected && (state === 'other' || !sameEntry(state, expected.files[path]))
      if (state !== 'other' && sameEntry(state, want)) return { change: 'same', later }
      if (!kept || state === 'other' || (want && !want.hash)) return { change: 'unavailable', later }
      return { change: !want ? 'remove' : !state ? 'recreate' : 'revert', later }
    }
    for (const path of scoped.claude) {
      const { change, later } = await evaluate(path)
      if (change === 'same') continue
      if (change === 'unavailable') { plan.unavailable.push(path); continue }
      plan[change].push(path)
      if (later) plan.laterEdits.push(path)
    }
    for (const { path, reason } of scoped.conflicts) {
      const { change, later } = await evaluate(path)
      plan.conflicts.push({ path, reason, change: change === 'same' || change === 'unavailable' ? null : change, later })
    }
    return { plan, target, now: states }
  }

  plan(request: AgentRestoreRequest, scope?: RestoreScope): Promise<AgentRestorePlan> {
    return this.serial(async () => (await this.planLocked(request, null, scope)).plan)
  }

  /**
   * Restores (see `plan`; with the conflicts in `request.include`) after
   * saving the project as it is now, so the restore can be undone the same
   * way (`savedAs`). With `request.seen` (the preview the user confirmed),
   * nothing is written when any file it covers differs now: the new plan
   * comes back instead (`stale`).
   */
  restore(request: AgentRestoreRequest, scope?: RestoreScope): Promise<RestoreResult> {
    return this.serial(async () => {
      await this.load()
      const pinned = new Set([request.target, request.from, request.to, request.expected].filter((id): id is string => !!id))
      for (const id of pinned) this.manifestOf(id)
      const saved = await this.createLocked('before-undo', pinned)
      const now = this.manifests!.get(saved.id)!
      const savedFiles = now.files
      const { plan, target } = await this.planLocked(request, now, scope)
      if (request.seen) {
        const seen = request.seen
        const covered = new Set([...Object.keys(plan.seen), ...Object.keys(seen)])
        for (const path of covered) if (plan.seen[path] !== seen[path]) return { stale: true, plan }
      }
      const include = new Set(request.include ?? [])
      const chosen = plan.conflicts.filter((c) => c.change && include.has(c.path))
      const remove = [...plan.remove, ...chosen.filter((c) => c.change === 'remove').map((c) => c.path)]
      const write = [...plan.revert, ...plan.recreate, ...chosen.filter((c) => c.change === 'revert' || c.change === 'recreate').map((c) => c.path)]
      const failed: string[] = []
      const touchedDirs = new Set<string>()
      // Removals first: on a case-insensitive disk a file put back under another case must not be removed after.
      for (const path of remove) {
        const absolute = await this.safeTarget(path)
        if (!absolute) { failed.push(path); continue }
        try {
          if (savedFiles[path]?.hash) await rm(absolute, { force: true })
          else if (this.trash) await this.trash(absolute)
          else { failed.push(path); continue }
          this.known.delete(path)
          this.racy.delete(path)
          touchedDirs.add(dirname(absolute))
        } catch { failed.push(path) }
      }
      for (const path of write) {
        const absolute = await this.safeTarget(path)
        const hash = target.files[path]?.hash
        if (!absolute || !hash) { failed.push(path); continue }
        try {
          if (!(await this.writeBack(hash, absolute))) { failed.push(path); continue }
          const info = await stat(absolute)
          this.remember(path, { size: info.size, mtimeMs: info.mtimeMs, hash }, Date.now())
        } catch { failed.push(path) }
      }
      // Folders left empty by removing new files go too (never the project folder, never a folder with anything in it).
      for (let dir of [...touchedDirs].sort((a, b) => b.length - a.length)) {
        while (dir !== this.projectDir && !relative(this.projectDir, dir).startsWith('..')) {
          try { await rmdir(dir) } catch { break }
          dir = dirname(dir)
        }
      }
      const failedSet = new Set(failed)
      return { stale: false, plan, savedAs: saved.id, failed, restored: [...remove, ...write].filter((p) => !failedSet.has(p)).sort() }
    })
  }
}

/** One store per project folder, under `base`. */
export class CheckpointManager {
  private readonly stores = new Map<string, CheckpointStore>()
  constructor(private readonly base: string, private readonly options: Omit<CheckpointStoreOptions, 'dir' | 'projectDir'> = {}) {}

  for(projectDir: string): CheckpointStore {
    const key = lower(resolve(projectDir))
    let store = this.stores.get(key)
    if (!store) {
      store = new CheckpointStore({ ...this.options, dir: projectCheckpointDir(this.base, projectDir), projectDir })
      this.stores.set(key, store)
    }
    return store
  }
}
