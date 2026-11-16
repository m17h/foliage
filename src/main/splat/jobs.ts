/**
 * Long splat jobs in the main process, one at a time per kind:
 *
 * - photos: a folder of photos, frames of a video (taken by the editor with
 *   Chromium's own decoder: `splat.frames`), or a folder that already has
 *   camera data. Without camera data COLMAP finds the cameras first; then
 *   Brush trains; the result is saved as `assets/splats/<name>.spz` and placed.
 * - prompt: a world from World Labs (the user's own key), saved with its
 *   collider (`<name>.collider.glb`) and placed.
 * - refine: "Turn into a splat" at Good and Best: views the editor rendered
 *   (cameras known exactly) plus its direct result as the starting splats,
 *   trained by Brush; the caller waits for it.
 *
 * Everything that touches the computer or a service comes in through `deps`
 * (tests and the development fakes swap them). Job folders live in the app's
 * user data (`splat-jobs/<id>`), removed when the job ends.
 */
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { readSplat, readSplatWithInfo, writeSplat } from '../../shared/splat/io'
import { pruneToSurface, type PruneStats } from '../../shared/splat/from-mesh'
import { upFromHint, type SplatUpAxis } from '../../shared/splat/component'
import { frameFile, padPng, transformsJson } from '../../shared/splat/dataset'
import { slugify } from '../../shared/objects/format'
import { TRAIN_QUALITY, minutesText, type SplatJobQuality, type SplatJobStartParams, type SplatJobStatus, type SplatSourceInfo } from '../../shared/splat/jobs'
import type { TrainerFlags } from './trainers/types'
import { BRUSH, BRUSH_DEFAULT_FLAGS } from './trainers/brush'
import { readColmapImages } from './trainers/colmap-cameras'
import { captureIsPoor, pruneCaptured, serializeSplatCameras, splatCamerasPath, type SplatCameraPose } from '../../shared/splat/cameras'
import { subsetCloud } from '../../shared/splat/data'
import { runColmap, runTrainer, type SpawnLike } from './train'
import { spzForQuality, type WorldGenerator } from './worlds/marble'

export interface ToolHandle { path: string; version: string; flags?: TrainerFlags }

export interface SplatJobDeps {
  root: string
  projectDir(): string | null
  /** Brush ready to run (managed or installed); null when missing. */
  brush(): Promise<ToolHandle | null>
  colmap(): Promise<ToolHandle | null>
  /** The world generator with the user's key, or null when not connected. */
  worlds(): Promise<{ generator: WorldGenerator; key: string } | null>
  /** The open scene's Quality ("low" | "medium" | "high"). */
  quality(): Promise<'low' | 'medium' | 'high'>
  /** Places a splat file in the open scene; returns the object id. */
  place(p: { file: string; name: string; up: SplatUpAxis; scale?: number; followMood?: boolean }): Promise<string | null>
  /** Frames of a video in the project (JPEG bytes), taken by the editor. */
  frames(video: string, count: number): Promise<{ frames: Uint8Array[]; width: number; height: number; seconds: number }>
  emit(status: SplatJobStatus): void
  spawnFn?: SpawnLike
}

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v'])

export class SplatJobError extends Error {}

/** What a photos source holds, with plain advice. */
export async function inspectSource(path: string): Promise<SplatSourceInfo> {
  const s = await stat(path).catch(() => null)
  if (!s) throw new SplatJobError(`There is nothing at ${path}.`)
  if (s.isFile()) {
    if (!VIDEO_EXT.has(extname(path).toLowerCase())) throw new SplatJobError('Choose a folder of photos or a video (mp4, mov, webm).')
    return { path, kind: 'video', photos: 0, cameraData: null, videoSeconds: null, advice: ['Walk slowly around the subject, keeping it in view; 30 to 90 seconds is plenty.'] }
  }
  const names = await readdir(path)
  const hasTransforms = names.some((n) => /transforms(_train)?\.json$/i.test(n))
  const hasSparse = (await readdir(join(path, 'sparse', '0')).catch(() => [] as string[])).some((n) => /^images\.(bin|txt)$/.test(n))
  const imageDir = names.includes('images') ? join(path, 'images') : path
  const photos = (await readdir(imageDir).catch(() => [] as string[])).filter((n) => IMAGE_EXT.has(extname(n).toLowerCase())).length
  const advice: string[] = []
  if (photos < 20) advice.push(`Only ${photos} photo${photos === 1 ? '' : 's'}: take 40 or more, going around the subject with lots of overlap.`)
  if (photos > 600) advice.push(`${photos} photos will take a long time; 100 to 300 is usually enough.`)
  return { path, kind: hasTransforms || hasSparse ? 'camera-data' : 'photos', photos, cameraData: hasSparse ? 'colmap' : hasTransforms ? 'nerfstudio' : null, videoSeconds: null, advice }
}

function now(): number { return Date.now() }

interface Running { status: SplatJobStatus; controller: AbortController }

export class SplatJobs {
  private readonly jobs = new Map<string, Running>()

  constructor(private readonly deps: SplatJobDeps) {}

  list(): SplatJobStatus[] {
    return [...this.jobs.values()].map((j) => j.status).sort((a, b) => b.startedAt - a.startedAt)
  }

  get(id: string): SplatJobStatus | null {
    return this.jobs.get(id)?.status ?? null
  }

  cancel(id: string): SplatJobStatus | null {
    const job = this.jobs.get(id)
    if (!job) return null
    if (!['done', 'failed', 'cancelled'].includes(job.status.state)) job.controller.abort()
    return job.status
  }

  private update(job: Running, patch: Partial<SplatJobStatus>): void {
    job.status = { ...job.status, ...patch }
    try { this.deps.emit(job.status) } catch { /* window closing */ }
  }

  private busy(kind: SplatJobStatus['kind']): SplatJobStatus | null {
    for (const j of this.jobs.values()) if (j.status.kind === kind && !['done', 'failed', 'cancelled'].includes(j.status.state)) return j.status
    return null
  }

  private create(kind: SplatJobStatus['kind'], name: string, by: string): Running {
    const running = this.busy(kind)
    if (running) throw new SplatJobError(`A ${kind === 'prompt' ? 'world' : 'splat'} is already being made ("${running.name}"): wait for it or stop it first.`)
    const status: SplatJobStatus = { id: randomUUID().slice(0, 8), kind, state: 'preparing', step: 'Getting ready', progress: null, startedAt: now(), secondsLeft: null, name, preview: null, result: null, error: null, by, log: [] }
    const job: Running = { status, controller: new AbortController() }
    this.jobs.set(status.id, job)
    // Old finished jobs are forgotten.
    const finished = [...this.jobs.values()].filter((j) => ['done', 'failed', 'cancelled'].includes(j.status.state))
    for (const j of finished.slice(0, Math.max(0, finished.length - 8))) this.jobs.delete(j.status.id)
    this.update(job, {})
    return job
  }

  private async finish(job: Running, work: () => Promise<void>): Promise<void> {
    const folder = join(this.deps.root, 'splat-jobs', job.status.id)
    try {
      await work()
    } catch (error) {
      const cancelled = job.controller.signal.aborted
      this.update(job, { state: cancelled ? 'cancelled' : 'failed', step: cancelled ? 'Stopped' : 'Failed', error: cancelled ? null : error instanceof Error ? error.message : String(error), secondsLeft: null })
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private projectDir(): string {
    const dir = this.deps.projectDir()
    if (!dir) throw new SplatJobError('Open a project first.')
    return dir
  }

  /** A free project-relative `assets/splats/<slug>.spz`. */
  private async freeFile(name: string, ext = 'spz'): Promise<string> {
    const dir = this.projectDir()
    const slug = slugify(name, 'splat')
    for (let n = 1; ; n++) {
      const rel = `assets/splats/${n === 1 ? slug : `${slug}-${n}`}.${ext}`
      if (!await stat(join(dir, rel)).catch(() => null)) return rel
    }
  }

  private async writeProject(rel: string, bytes: Uint8Array): Promise<void> {
    const dir = this.projectDir()
    const full = resolve(dir, rel)
    if (!full.startsWith(resolve(dir) + sep)) throw new SplatJobError('Refusing to write outside the project.')
    await mkdir(resolve(full, '..'), { recursive: true })
    await writeFile(full, bytes)
  }

  /** Starts a job; resolves once it is running (the work goes on). */
  async start(p: SplatJobStartParams): Promise<SplatJobStatus> {
    if (p.kind === 'photos') return this.startPhotos(p)
    return this.startPrompt(p)
  }

  // ------------------------------------------------------------- photos

  private resolveSource(source: string): string {
    if (isAbsolute(source)) return source
    return resolve(this.projectDir(), source)
  }

  private async startPhotos(p: SplatJobStartParams): Promise<SplatJobStatus> {
    if (!p.source) throw new SplatJobError('Give a folder of photos or a video (source).')
    const source = this.resolveSource(p.source)
    const info = await inspectSource(source)
    const brush = await this.deps.brush()
    if (!brush) throw new SplatJobError('Brush, the splat trainer, is not set up yet: open "Splat from photos…" once (it gets it), or Settings › Connections.')
    const needsPoses = info.kind !== 'camera-data'
    const colmap = needsPoses ? await this.deps.colmap() : null
    if (needsPoses && !colmap) throw new SplatJobError('Photos without camera data need COLMAP to work out where each was taken; "Splat from photos…" gets it (free, 128 MB), or Settings › Connections.')
    if (info.kind === 'photos' && info.photos < 8) throw new SplatJobError(`Only ${info.photos} photos were found there: a splat needs at least 20, taken all around the subject.`)
    const quality: SplatJobQuality = p.quality ?? 'good'
    const q = TRAIN_QUALITY[quality]
    const name = p.name?.trim() || basename(source).replace(/\.[^.]+$/, '') || 'Photos'
    const job = this.create('photos', name, `Brush ${brush.version}${colmap ? ` · COLMAP ${colmap.version}` : ''}`)
    this.update(job, { step: `Starting (${minutesText(q.minutes)} on a recent graphics card)` })
    void this.finish(job, async () => {
      const signal = job.controller.signal
      const work = join(this.deps.root, 'splat-jobs', job.status.id)
      await mkdir(work, { recursive: true })
      let dataset = source
      let up: SplatUpAxis = 'y'
      if (needsPoses) {
        const images = join(work, 'images')
        await mkdir(images, { recursive: true })
        let photos = 0
        if (info.kind === 'video') {
          const rel = source.startsWith(resolve(this.projectDir()) + sep) ? source.slice(resolve(this.projectDir()).length + 1).replace(/\\/g, '/') : null
          if (!rel) throw new SplatJobError('Put the video in the project first (Assets › Import…), then make the splat from it.')
          this.update(job, { step: 'Taking frames from the video' })
          const f = await this.deps.frames(rel, quality === 'quick' ? 80 : quality === 'good' ? 150 : 240)
          for (const [i, bytes] of f.frames.entries()) await writeFile(join(images, `frame_${String(i + 1).padStart(4, '0')}.jpg`), bytes)
          photos = f.frames.length
        } else {
          const from = (await readdir(join(source, 'images')).catch(() => null)) ? join(source, 'images') : source
          for (const n of await readdir(from)) if (IMAGE_EXT.has(extname(n).toLowerCase())) { await copyFile(join(from, n), join(images, n)); photos++ }
        }
        this.update(job, { state: 'finding-cameras', step: 'Finding where each photo was taken', progress: 0 })
        const started = now()
        const r = await runColmap({
          executable: colmap!.path, photos, signal, spawnFn: this.deps.spawnFn,
          request: { workspace: work, images, video: info.kind === 'video', quality: quality === 'best' ? 'high' : quality === 'good' ? 'medium' : 'low', gpu: false },
          onProgress: (fraction, text) => this.update(job, { step: text, progress: fraction * 0.3, secondsLeft: fraction > 0.05 ? Math.round(((now() - started) / 1000) * (1 / fraction - 1)) : null }),
        })
        this.update(job, { log: r.log.slice(-40) })
        if (!r.ok) throw new SplatJobError(r.error ?? 'COLMAP failed.')
        dataset = work
        // COLMAP's frame: Y points down.
        up = '-y'
      } else if (info.cameraData === 'colmap') up = '-y'
      const out = join(work, 'exports')
      await mkdir(out, { recursive: true })
      const steps = q.steps
      this.update(job, { state: 'training', step: 'Training: starting', progress: needsPoses ? 0.3 : 0 })
      const started = now()
      const base = needsPoses ? 0.3 : 0
      const r = await runTrainer({
        executable: brush.path, adapter: BRUSH, flags: brush.flags ?? BRUSH_DEFAULT_FLAGS, signal, spawnFn: this.deps.spawnFn,
        request: { dataset, outputDir: out, steps, maxSplats: q.maxSplats, shDegree: q.shDegree, maxResolution: q.maxResolution, previews: 4, evalEvery: 16 },
        yDown: up === '-y',
        events: {
          onProgress: (e) => this.update(job, { step: e.text, progress: base + e.fraction * (0.97 - base), secondsLeft: e.fraction > 0.03 ? Math.round(((now() - started) / 1000) * (1 / e.fraction - 1)) : null }),
          onPreview: (url) => this.update(job, { preview: url }),
        },
      })
      this.update(job, { log: r.log.slice(-40) })
      if (!r.ok || !r.exportFile) throw new SplatJobError(r.error ?? 'Brush failed.')
      const imagesBin = join(dataset, 'sparse', '0', 'images.bin')
      const cameras = await readFile(imagesBin).then((b) => readColmapImages(new Uint8Array(b))).catch(() => null)
      await this.saveAndPlace(job, r.exportFile, name, up, true, cameras)
    })
    return job.status
  }

  /** Reads a trained PLY, saves it as SPZ in the project and places it. */
  private async saveAndPlace(job: Running, ply: string, name: string, up: SplatUpAxis | null, followMood: boolean, cameras: SplatCameraPose[] | null = null): Promise<void> {
    this.update(job, { state: 'placing', step: 'Saving the splat', progress: 0.98 })
    const read = readSplatWithInfo(new Uint8Array(await readFile(ply)), basename(ply))
    // Photos: the sky shell, floaters in front of the lenses, needles and what too few photos saw go.
    let quality: NonNullable<SplatJobStatus['result']>['quality'] = null
    if (cameras?.length) {
      const pruned = pruneCaptured(read.cloud, cameras)
      read.cloud = subsetCloud(read.cloud, pruned.keep)
      quality = { poor: captureIsPoor(pruned.stats), needleShare: pruned.stats.needleShare, fewViewShare: pruned.stats.fewViewShare, removed: pruned.stats.before - pruned.stats.kept }
    }
    let bytes: Uint8Array
    let file = await this.freeFile(name)
    try { bytes = writeSplat(read.cloud, 'spz') } catch {
      file = file.replace(/\.spz$/, '.ply')
      bytes = new Uint8Array(await readFile(ply))
    }
    await this.writeProject(file, bytes)
    if (cameras?.length) await this.writeProject(splatCamerasPath(file), new TextEncoder().encode(serializeSplatCameras(cameras)))
    const entity = await this.deps.place({ file, name, up: up ?? (read.info.upHint === '-z' ? '-z' : upFromHint(read.info.upHint === 'y' || read.info.upHint === '-y' || read.info.upHint === 'z' ? read.info.upHint : 'unknown')), followMood }).catch(() => null)
    this.update(job, { state: 'done', step: quality?.poor ? 'Done, but the capture came out poor' : 'Done', progress: 1, secondsLeft: 0, result: { file, collider: null, entity, count: read.cloud.count, quality } })
  }

  // ------------------------------------------------------------- refine

  /**
   * Trains on views the editor rendered (exact cameras) from its own direct
   * result; resolves with the trained file's bytes (SPZ). One at a time.
   */
  async refine(p: { name: string; quality: 'good' | 'best'; size: number; fov: number; frames: { png: Uint8Array; cameraMatrix: number[]; fov?: number }[]; init: Uint8Array; spacing?: number }): Promise<{ bytes: Uint8Array; count: number; seconds: number; status: SplatJobStatus; pruned: PruneStats | null }> {
    const brush = await this.deps.brush()
    if (!brush) throw new SplatJobError('Brush is not set up.')
    const job = this.create('refine', p.name, `Brush ${brush.version}`)
    const work = join(this.deps.root, 'splat-jobs', job.status.id)
    const started = now()
    try {
      const data = join(work, 'dataset')
      await mkdir(join(data, 'images'), { recursive: true })
      for (const [i, f] of p.frames.entries()) await writeFile(join(data, frameFile(i)), padPng(f.png))
      await writeFile(join(data, 'init.ply'), p.init)
      await writeFile(join(data, 'transforms.json'), transformsJson({ width: p.size, height: p.size, fov: p.fov, init: 'init.ply', frames: p.frames.map((f, i) => ({ file: frameFile(i), cameraMatrix: f.cameraMatrix, fov: f.fov })) }))
      const steps = p.quality === 'best' ? 15000 : 6000
      const out = join(work, 'exports')
      await mkdir(out, { recursive: true })
      this.update(job, { state: 'training', step: 'Training: starting', progress: 0 })
      const r = await runTrainer({
        executable: brush.path, adapter: BRUSH, flags: brush.flags ?? BRUSH_DEFAULT_FLAGS, signal: job.controller.signal, spawnFn: this.deps.spawnFn,
        // Growth stops early: the starting splats already cover every surface.
        request: { dataset: data, outputDir: out, steps, maxSplats: p.quality === 'best' ? 3_000_000 : 1_500_000, shDegree: p.quality === 'best' ? 3 : 1, maxResolution: p.size, previews: 3 },
        events: {
          onProgress: (e) => this.update(job, { step: e.text, progress: e.fraction, secondsLeft: e.fraction > 0.03 ? Math.round(((now() - started) / 1000) * (1 / e.fraction - 1)) : null }),
          onPreview: (url) => this.update(job, { preview: url }),
        },
      })
      this.update(job, { log: r.log.slice(-40) })
      if (!r.ok || !r.exportFile) throw new SplatJobError(r.error ?? 'Brush failed.')
      const read = readSplatWithInfo(new Uint8Array(await readFile(r.exportFile)), basename(r.exportFile))
      // Floaters and needles off the true surfaces go (the trainer grows them where pictures show sky or nothing).
      const pruned = p.spacing ? pruneToSurface(read.cloud, readSplat(p.init, 'init.ply'), p.spacing) : { cloud: read.cloud, stats: null }
      const bytes = writeSplat(pruned.cloud, 'spz')
      this.update(job, { state: 'done', step: 'Done', progress: 1, secondsLeft: 0, result: { file: '', collider: null, entity: null, count: pruned.cloud.count } })
      return { bytes, count: pruned.cloud.count, seconds: Math.round((now() - started) / 100) / 10, status: job.status, pruned: pruned.stats }
    } catch (error) {
      const cancelled = job.controller.signal.aborted
      this.update(job, { state: cancelled ? 'cancelled' : 'failed', step: cancelled ? 'Stopped' : 'Failed', error: cancelled ? null : error instanceof Error ? error.message : String(error) })
      throw error
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  // ------------------------------------------------------------- prompt

  private async readImage(path: string): Promise<{ bytes: Uint8Array; name: string }> {
    const full = this.resolveSource(path)
    const bytes = new Uint8Array(await readFile(full).catch(() => { throw new SplatJobError(`There is no picture at ${path}.`) }))
    if (bytes.length > 20 * 1048576) throw new SplatJobError(`${basename(full)} is larger than 20 MB; use a smaller picture.`)
    return { bytes, name: basename(full) }
  }

  private async startPrompt(p: SplatJobStartParams): Promise<SplatJobStatus> {
    const worlds = await this.deps.worlds()
    if (!worlds) throw new SplatJobError('Worlds from a prompt use World Labs with your own key: connect it in Settings › Connections first.')
    if (!p.prompt && !p.images?.length) throw new SplatJobError('Say what the world shows (prompt), or give pictures (images).')
    const images: { bytes: Uint8Array; name: string; azimuth?: number }[] = []
    for (const img of p.images ?? []) images.push({ ...(await this.readImage(img.path)), azimuth: img.azimuth })
    const name = p.name?.trim() || (p.prompt ? p.prompt.split(/\s+/).slice(0, 4).join(' ') : 'World')
    const job = this.create('prompt', name, worlds.generator.name)
    const quality = await this.deps.quality().catch(() => 'medium' as const)
    void this.finish(job, async () => {
      const signal = job.controller.signal
      const { generator, key } = worlds
      this.update(job, { state: 'generating', step: 'Sending the request', progress: 0.02 })
      const operation = await generator.start({ name, text: p.prompt, images, panorama: p.panorama, plus: p.quality === 'best' }, key, signal)
      const started = now()
      let worldId: string | null = null
      // About five minutes: check every 5 s, give up after 30 minutes.
      for (;;) {
        if (signal.aborted) throw new SplatJobError('Stopped.')
        await new Promise((r) => setTimeout(r, this.pollMs))
        const s = await generator.poll(operation, key, signal)
        if (s.error) throw new SplatJobError(`World Labs could not make it: ${s.error}`)
        worldId = s.worldId ?? worldId
        const elapsed = (now() - started) / 1000
        this.update(job, { step: s.description || 'World Labs is making the world', progress: Math.min(0.85, 0.05 + (elapsed / 300) * 0.8), secondsLeft: Math.max(10, Math.round(300 - elapsed)) })
        if (s.done) break
        if (elapsed > 1800) throw new SplatJobError('World Labs took more than 30 minutes; the world may still appear in your World Labs account.')
      }
      if (!worldId) throw new SplatJobError('World Labs finished but gave no world.')
      const world = await generator.world(worldId, key, signal)
      const url = spzForQuality(world.spz, quality)
      if (!url) throw new SplatJobError('World Labs gave no splat file for this world.')
      this.update(job, { state: 'downloading', step: 'Bringing the world in', progress: 0.9 })
      const spz = await generator.download(url, signal)
      const file = await this.freeFile(name)
      await this.writeProject(file, spz)
      let collider: string | null = null
      if (world.collider) {
        const glb = await generator.download(world.collider, signal).catch(() => null)
        if (glb) { collider = file.replace(/\.spz$/, '.collider.glb'); await this.writeProject(collider, glb) }
      }
      let count: number | null = null
      try { count = readSplatWithInfo(spz, basename(file)).cloud.count } catch { /* still placed; the renderer reports problems */ }
      this.update(job, { state: 'placing', step: 'Placing it', progress: 0.97 })
      // Marble's SPZ files are y-down (OpenCV); their scale factor makes metres.
      const entity = await this.deps.place({ file, name, up: '-y', scale: world.metricScale ?? undefined, followMood: true }).catch(() => null)
      this.update(job, { state: 'done', step: 'Done', progress: 1, secondsLeft: 0, result: { file, collider, entity, count } })
    })
    return job.status
  }

  /** Poll interval for outside services (tests shorten it). */
  pollMs = 5000
}
