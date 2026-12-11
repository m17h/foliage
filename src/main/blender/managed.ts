/**
 * Foliage's own Blender: the official portable build pinned in
 * `shared/blender.ts`, downloaded once into the app's user data when the user
 * says yes, and then used exactly like an installed Blender (a separate
 * process, only while working, one at a time). No Electron.
 *
 * Folder (`root`, normally `<userData>/blender`):
 *   downloads/<file>.part     the download so far (kept when it stops, to resume)
 *   .install-<random>/        unpacking, trimming and the test run (removed when done or on the next start)
 *   <version>/                the installed copy; usable only with its `foliage-install.json`
 *
 * - Download: mirror after mirror with byte ranges (a stopped download resumes
 *   from its `.part`, also after the app closed), a stall timeout, progress,
 *   cancel. Space is checked first.
 * - The SHA-256 kept in Foliage's code must match, or the file is thrown away
 *   (and the next mirror tried).
 * - Install: unpack into a fresh folder, trim (Windows), run
 *   `blender --version`, write the marker, then rename into place. A folder
 *   without the marker (the app closed mid-way) is never used and is removed.
 * - One job at a time: everyone who needs it waits for the same one.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { aboutBytes, buildUrls, type BlenderBuild, type BuiltInState, type BuiltInStatus } from '../../shared/blender'

export const INSTALL_MARKER = 'foliage-install.json'

export interface DownloadResponse {
  /** HTTP status: 200 (whole file), 206 (the rest from `from`), anything else is a failure. */
  status: number
  body: AsyncIterable<Uint8Array>
}

/** Everything that reaches outside the user-data folder, fake-able in tests. */
export interface BuiltInSystem {
  /** GET `url` from byte `from` (a range request when > 0). Rejects when the server can't be reached. */
  fetch(url: string, from: number, signal: AbortSignal): Promise<DownloadResponse>
  /** Unpacks the archive into the empty folder `into`. */
  unpack(archive: string, kind: BlenderBuild['archive'], into: string, signal: AbortSignal): Promise<void>
  /** `blender --version` of the unpacked program: its first line ("Blender 5.2.5 LTS"), or a plain reason it failed. */
  version(exe: string): Promise<{ ok: true; label: string } | { ok: false; problem: string }>
  /** Free space on the drive of `dir`, in bytes; null when unknown. */
  freeBytes(dir: string): Promise<number | null>
}

export interface BuiltInDeps {
  root: string
  system: BuiltInSystem
  /** The build for this computer; null where Foliage has none. */
  build: BlenderBuild | null
  mirrors?: readonly string[]
  /** Status changed (progress at most every `progressMs`). */
  onChange?: (status: BuiltInStatus) => void
  /** No data for this long: that mirror is given up (default 30 s). */
  stallMs?: number
  progressMs?: number
  /** Development seam only: sizes shown as a real download's while a small stand-in is fetched. */
  display?: { scale: number; diskBytes: number }
}

export type InstallOutcome = { ok: true; exe: string } | { ok: false; cancelled: boolean; error: string }

interface Marker { version: string; label: string; sha256: string; diskBytes: number; installedAt: number }

class Cancelled extends Error { constructor() { super('cancelled') } }
/** A plain-words failure that ends the whole attempt (no other mirror would help). */
class Final extends Error {}

const NOT_REACHED = 'Couldn’t reach Blender’s download servers. Check your internet connection, then try again: the download picks up where it stopped.'
const MISMATCH = 'The download didn’t match Blender’s official file, so it wasn’t used. Try again later.'

function isNoSpace(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOSPC'
}

async function sizeOf(path: string): Promise<number> {
  try { return (await stat(path)).size } catch { return 0 }
}

/** Total size of the files in a folder (what it takes on disk, roughly). */
export async function folderBytes(dir: string): Promise<number> {
  let total = 0
  const walk = async (d: string): Promise<void> => {
    let entries
    try { entries = await readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = join(d, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile()) total += await sizeOf(p)
    }
  }
  await walk(dir)
  return total
}

async function sha256Of(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) {
    if (signal.aborted) throw new Cancelled()
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

/** Windows may hold a just-unpacked folder for a moment (antivirus scanning it): try a few times. */
async function renameRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await rename(from, to); return } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 8 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)))
    }
  }
}

function write(stream: WriteStream, chunk: Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error)
    stream.once('error', onError)
    const ok = stream.write(chunk, (error) => { if (error) reject(error) })
    if (ok) { stream.off('error', onError); resolve() } else stream.once('drain', () => { stream.off('error', onError); resolve() })
  })
}

function close(stream: WriteStream): Promise<void> {
  return new Promise((resolve, reject) => {
    if (stream.closed || stream.destroyed) { resolve(); return }
    stream.end((error?: Error | null) => (error ? reject(error) : resolve()))
  })
}

export class BuiltInBlender {
  private state: BuiltInState
  private received = 0
  private error: string | null = null
  private diskBytes: number
  private exePath: string | null = null
  private job: Promise<InstallOutcome> | null = null
  private abort: AbortController | null = null
  private loading: Promise<void> | null = null
  private lastProgress = 0

  constructor(private readonly deps: BuiltInDeps) {
    this.state = deps.build ? 'absent' : 'unavailable'
    this.diskBytes = deps.build?.diskBytes ?? 0
  }

  get build(): BlenderBuild | null { return this.deps.build }
  private get partFile(): string { return join(this.deps.root, 'downloads', `${this.deps.build!.file}.part`) }
  private get installDir(): string { return join(this.deps.root, this.deps.build!.version) }

  status(): BuiltInStatus {
    const b = this.deps.build
    const d = this.deps.display
    return {
      state: this.state, version: b?.label ?? null, error: this.error,
      downloadBytes: Math.round((b?.bytes ?? 0) * (d?.scale ?? 1)), receivedBytes: Math.round(this.received * (d?.scale ?? 1)), diskBytes: d?.diskBytes ?? this.diskBytes,
    }
  }

  /** The installed program, when ready. */
  exe(): string | null {
    return this.state === 'ready' ? this.exePath : null
  }

  /** The job in progress, if any (to wait for it). */
  running(): Promise<InstallOutcome> | null {
    return this.job
  }

  /** Looks at what is on disk once: an installed copy, a download to resume; removes half-finished installs. */
  load(): Promise<void> {
    this.loading ??= (async () => {
      const build = this.deps.build
      if (!build) return
      // Unpacking interrupted (the app closed or crashed): never used, removed.
      for (const name of await readdir(this.deps.root).catch(() => [] as string[])) {
        if (name.startsWith('.install-')) await rm(join(this.deps.root, name), { recursive: true, force: true }).catch(() => undefined)
      }
      const marker = await this.readMarker()
      const exe = join(this.installDir, ...build.exe.split('/'))
      if (marker && marker.version === build.version && marker.sha256 === build.sha256 && (await stat(exe).catch(() => null))?.isFile()) {
        this.state = 'ready'
        this.exePath = exe
        this.diskBytes = marker.diskBytes || build.diskBytes
        this.received = build.bytes
        return
      }
      // A folder without its marker is not a finished install.
      if ((await stat(this.installDir).catch(() => null))?.isDirectory()) await rm(this.installDir, { recursive: true, force: true }).catch(() => undefined)
      this.received = Math.min(await sizeOf(this.partFile), build.bytes)
    })()
    return this.loading
  }

  private async readMarker(): Promise<Marker | null> {
    try {
      const raw = JSON.parse(await readFile(join(this.installDir, INSTALL_MARKER), 'utf8')) as Partial<Marker>
      return typeof raw.version === 'string' && typeof raw.sha256 === 'string' ? (raw as Marker) : null
    } catch { return null }
  }

  private changed(force = true): void {
    const now = Date.now()
    if (!force && now - this.lastProgress < (this.deps.progressMs ?? 300)) return
    this.lastProgress = now
    try { this.deps.onChange?.(this.status()) } catch { /* window closing */ }
  }

  /** Downloads and installs (or joins the job already running). Never throws. */
  install(): Promise<InstallOutcome> {
    if (this.job) return this.job
    const build = this.deps.build
    if (!build) return Promise.resolve({ ok: false, cancelled: false, error: 'Foliage has no 3D tools for this computer. Install Blender 4.2 or newer from blender.org; Foliage finds it by itself.' })
    const abort = new AbortController()
    this.abort = abort
    // Downloading from this moment on (the status says so before the first byte).
    if (this.state !== 'ready') { this.state = 'downloading'; this.error = null }
    this.job = (async (): Promise<InstallOutcome> => {
      await this.load()
      if (this.state === 'ready' && this.exePath) return { ok: true, exe: this.exePath }
      this.changed()
      try {
        await this.download(build, abort.signal)
        this.state = 'installing'
        this.changed()
        const exe = await this.unpackAndInstall(build, abort.signal)
        this.state = 'ready'
        this.exePath = exe
        return { ok: true, exe }
      } catch (error) {
        if (error instanceof Cancelled || abort.signal.aborted) {
          this.state = 'absent'
          return { ok: false, cancelled: true, error: 'The download of Foliage’s 3D tools was cancelled.' }
        }
        this.state = 'failed'
        this.error = error instanceof Final ? error.message : isNoSpace(error) ? this.noSpace(build) : `The 3D tools couldn’t be set up: ${error instanceof Error ? error.message : String(error)}`
        return { ok: false, cancelled: false, error: this.error }
      } finally {
        this.received = this.state === 'ready' ? build.bytes : Math.min(await sizeOf(this.partFile), build.bytes)
        this.abort = null
        this.job = null
        this.changed()
      }
    })()
    return this.job
  }

  /** Stops the download or install in progress (a download so far is kept, to resume). */
  cancel(): void {
    this.abort?.abort()
  }

  /** Deletes the installed copy and any download so far. The caller makes sure Blender isn't running. */
  async remove(): Promise<void> {
    if (!this.deps.build) return
    this.cancel()
    await this.job?.catch(() => undefined)
    await rm(this.installDir, { recursive: true, force: true })
    await rm(this.partFile, { force: true })
    this.state = 'absent'
    this.exePath = null
    this.received = 0
    this.error = null
    this.diskBytes = this.deps.build.diskBytes
    this.changed()
  }

  /** Other versions left by an older Foliage (never the current one). */
  async pruneOld(): Promise<void> {
    const build = this.deps.build
    if (!build) return
    for (const name of await readdir(this.deps.root).catch(() => [] as string[])) {
      if (/^\d+\.\d+(\.\d+)?$/.test(name) && name !== build.version) await rm(join(this.deps.root, name), { recursive: true, force: true }).catch(() => undefined)
    }
    for (const name of await readdir(join(this.deps.root, 'downloads')).catch(() => [] as string[])) {
      if (name !== `${build.file}.part`) await rm(join(this.deps.root, 'downloads', name), { force: true }).catch(() => undefined)
    }
  }

  private noSpace(build: BlenderBuild): string {
    return `Not enough free space: Foliage’s 3D tools need ${aboutBytes(build.installBytes)} free while they install (${aboutBytes(build.diskBytes)} afterwards). Free some space, then try again.`
  }

  // --- download ---------------------------------------------------------------------

  private async download(build: BlenderBuild, signal: AbortSignal): Promise<void> {
    await mkdir(join(this.deps.root, 'downloads'), { recursive: true })
    let have = await sizeOf(this.partFile)
    if (have > build.bytes) { await rm(this.partFile, { force: true }); have = 0 }
    const free = await this.deps.system.freeBytes(this.deps.root).catch(() => null)
    if (free !== null && free < build.installBytes - have) throw new Final(this.noSpace(build))

    let mismatches = 0
    let lastProblem = NOT_REACHED
    for (const url of buildUrls(build, this.deps.mirrors)) {
      if (signal.aborted) throw new Cancelled()
      try {
        have = await this.fetchInto(url, build, signal)
      } catch (error) {
        if (error instanceof Cancelled || signal.aborted) throw new Cancelled()
        if (isNoSpace(error)) throw new Final(this.noSpace(build))
        if (error instanceof Final) throw error
        lastProblem = NOT_REACHED
        continue // next mirror, resuming from what arrived
      }
      if (have !== build.bytes) { lastProblem = NOT_REACHED; continue }
      const sum = await sha256Of(this.partFile, signal)
      if (sum === build.sha256) return
      // A wrong file: thrown away; another mirror may have the right one.
      mismatches++
      lastProblem = MISMATCH
      await rm(this.partFile, { force: true })
      this.received = 0
      this.changed()
      if (mismatches >= 2) break
    }
    throw new Final(lastProblem)
  }

  /** One mirror: resumes the part file; returns its size afterwards. */
  private async fetchInto(url: string, build: BlenderBuild, signal: AbortSignal): Promise<number> {
    let have = await sizeOf(this.partFile)
    if (have === build.bytes) return have
    const inner = new AbortController()
    const stopInner = () => inner.abort()
    signal.addEventListener('abort', stopInner, { once: true })
    const stallMs = this.deps.stallMs ?? 30_000
    let stall: ReturnType<typeof setTimeout> | null = null
    const arm = () => { if (stall) clearTimeout(stall); stall = setTimeout(() => inner.abort(), stallMs) }
    let out: WriteStream | null = null
    try {
      arm()
      const response = await this.deps.system.fetch(url, have, inner.signal)
      if (response.status === 416 && have > 0) {
        // The server says the range is past the end: start this file again.
        await rm(this.partFile, { force: true })
        have = 0
        this.received = 0
        return have
      }
      if (response.status !== 200 && response.status !== 206) throw new Error(`HTTP ${response.status}`)
      if (response.status === 200) have = 0 // the whole file again (the server ignored the range)
      out = createWriteStream(this.partFile, { flags: have ? 'a' : 'w' })
      this.received = have
      this.changed(false)
      for await (const chunk of response.body) {
        if (signal.aborted) throw new Cancelled()
        arm()
        if (have + chunk.byteLength > build.bytes) throw new Error('more data than expected')
        await write(out, chunk)
        have += chunk.byteLength
        this.received = have
        this.changed(false)
      }
      await close(out)
      out = null
      return await sizeOf(this.partFile)
    } catch (error) {
      if (signal.aborted) throw new Cancelled()
      throw error
    } finally {
      if (stall) clearTimeout(stall)
      signal.removeEventListener('abort', stopInner)
      if (out) await close(out).catch(() => undefined)
      this.received = Math.min(await sizeOf(this.partFile), build.bytes)
    }
  }

  // --- install ----------------------------------------------------------------------

  private async unpackAndInstall(build: BlenderBuild, signal: AbortSignal): Promise<string> {
    const archive = join(this.deps.root, 'downloads', build.file)
    // The verified download under its real name (hdiutil wants a .dmg).
    await rm(archive, { force: true })
    await rename(this.partFile, archive)
    const staging = join(this.deps.root, `.install-${randomBytes(6).toString('hex')}`)
    await mkdir(staging, { recursive: true })
    try {
      try {
        await this.deps.system.unpack(archive, build.archive, staging, signal)
      } catch (error) {
        if (signal.aborted) throw new Cancelled()
        if (isNoSpace(error)) throw error
        throw new Final(`The download couldn’t be unpacked (${error instanceof Error ? error.message : String(error)}). Try again; if it keeps failing, your antivirus may be holding the files.`)
      }
      if (signal.aborted) throw new Cancelled()
      // A zip holds one folder ("blender-5.2.5-windows-x64/"); a dmg gives "Blender.app" directly.
      const entries = await readdir(staging, { withFileTypes: true })
      const content = entries.length === 1 && entries[0]!.isDirectory() && !entries[0]!.name.endsWith('.app') ? join(staging, entries[0]!.name) : staging
      for (const item of build.trim) await rm(join(content, ...item.split('/')), { recursive: true, force: true })
      const exe = join(content, ...build.exe.split('/'))
      if (!(await stat(exe).catch(() => null))?.isFile()) throw new Final('The download didn’t contain Blender where it should. Try again later.')
      const checked = await this.deps.system.version(exe)
      if (signal.aborted) throw new Cancelled()
      if (!checked.ok) throw new Final(`Blender didn’t start after unpacking (${checked.problem}). Your antivirus may have blocked it. Try again, or use your own Blender (Settings → 3D tools → More).`)
      if (!checked.label.startsWith(`Blender ${build.version}`)) throw new Final(`The unpacked Blender reports “${checked.label}”, not ${build.label}. Try again later.`)
      const diskBytes = await folderBytes(content)
      const marker: Marker = { version: build.version, label: build.label, sha256: build.sha256, diskBytes, installedAt: Date.now() }
      await writeFile(join(content, INSTALL_MARKER), JSON.stringify(marker, null, 2), 'utf8')
      await rm(this.installDir, { recursive: true, force: true })
      await renameRetry(content, this.installDir)
      this.diskBytes = diskBytes
      await rm(archive, { force: true })
      return join(this.installDir, ...build.exe.split('/'))
    } catch (error) {
      // A failed install keeps the verified download, so "Try again" doesn't download it again.
      await rename(archive, this.partFile).catch(() => undefined)
      throw error
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
