/**
 * Running a trainer (Brush) and the pose step (COLMAP) as child processes:
 * progress from their output, exports picked up as they appear (preview
 * pictures from the newest), cancel kills the whole process tree. Spawning
 * is injectable: tests and the development fake (fake-trainer.ts) use
 * in-process stand-ins.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { killTree } from '../blender/process'
import { readSplatWithInfo } from '../../shared/splat/io'
import { robustBounds, subsetCloud, transformCloud, type SplatCloud } from '../../shared/splat/data'
import { renderCloudCpu } from '../../shared/splat/render-cpu'
import { encodePng } from '../../shared/pixel/png'
import type { TrainerAdapter, TrainerFlags, TrainRequest } from './trainers/types'
import { colmapArgs, parseColmapLine, type ColmapRequest } from './trainers/colmap'

export type SpawnLike = (command: string, args: string[], options: SpawnOptions) => ChildProcess

export interface RunEvents {
  onLine?(line: string): void
  onProgress?(p: { step: number | null; splats: number | null; psnr: number | null; fraction: number; text: string }): void
  onPreview?(dataUrl: string, step: number): void
}


export interface RunResult {
  ok: boolean
  error: string | null
  /** Newest export file (absolute). */
  exportFile: string | null
  log: string[]
  ms: number
}

/** Splits a stream into lines (CR or LF: progress bars rewrite one line). */
function lines(onLine: (l: string) => void): (chunk: Buffer | string) => void {
  let rest = ''
  return (chunk) => {
    rest += chunk.toString()
    const parts = rest.split(/\r\n|\r|\n/)
    rest = parts.pop() ?? ''
    for (const p of parts) if (p.trim()) onLine(p)
  }
}

/** A small picture of a splat from above at an angle, as a PNG data URL. */
export function previewOf(cloud: SplatCloud, size = 224, yDown = false): string {
  const step = Math.max(1, Math.ceil(cloud.count / 120_000))
  const idx: number[] = []
  for (let i = 0; i < cloud.count; i += step) idx.push(i)
  let sample = step > 1 ? subsetCloud(cloud, idx) : cloud
  // Trainers' COLMAP frame is y-down: turned upright for the picture.
  if (yDown) sample = transformCloud(sample, [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
  // Framed on where most splats are: far-away sky and floaters would make the subject a dot.
  const b = robustBounds(sample, 0.1, 0.9)
  const c: [number, number, number] = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
  const r = Math.max(0.3, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2)
  const d = r / Math.sin((22 * Math.PI) / 180)
  const img = renderCloudCpu(sample, { position: [c[0] + d * 0.6, c[1] + d * 0.55, c[2] + d * 0.6], target: c, fov: 44, width: size, height: size }, [0.12, 0.13, 0.15])
  return `data:image/png;base64,${Buffer.from(encodePng({ width: size, height: size, data: img.rgba })).toString('base64')}`
}

const keepLog = (log: string[], line: string) => {
  log.push(line.length > 400 ? `${line.slice(0, 400)}…` : line)
  if (log.length > 400) log.splice(0, log.length - 400)
}

/** Waits for a child; resolves its exit code (null when killed). */
function waitFor(child: ChildProcess): Promise<{ code: number | null; spawnError: string | null }> {
  return new Promise((resolve) => {
    let done = false
    child.once('error', (e) => { if (!done) { done = true; resolve({ code: null, spawnError: e.message }) } })
    child.once('exit', (code) => { if (!done) { done = true; resolve({ code, spawnError: null }) } })
  })
}

export interface TrainOptions {
  executable: string
  adapter: TrainerAdapter
  flags: TrainerFlags
  request: TrainRequest
  spawnFn?: SpawnLike
  signal?: AbortSignal
  events?: RunEvents
  /** Looks for new exports this often (ms). */
  pollMs?: number
  /** Exports are y-down (COLMAP data): previews are turned upright. */
  yDown?: boolean
}

/** Trains; exports land in `request.outputDir`. */
export async function runTrainer(o: TrainOptions): Promise<RunResult> {
  const started = Date.now()
  const log: string[] = []
  const args = o.adapter.buildArgs(o.request, o.flags)
  const child = (o.spawnFn ?? (spawn as SpawnLike))(o.executable, args, {
    windowsHide: true,
    // Brush prints progress through its log at "info" (nothing without it, measured with 0.3.0).
    env: { ...process.env, ...o.adapter.environment, RUST_LOG: 'info,naga=warn,wgpu_core=warn,wgpu_hal=warn,cubecl=warn' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let step: number | null = null, splats: number | null = null, psnr: number | null = null, problem: string | null = null
  const report = () => o.events?.onProgress?.({ step, splats, psnr, fraction: step ? Math.min(1, step / o.request.steps) : 0, text: step ? `Training: step ${step.toLocaleString('en-US')} of ${o.request.steps.toLocaleString('en-US')}${splats ? `, ${splats.toLocaleString('en-US')} splats` : ''}` : 'Training: starting' })
  const onLine = (line: string) => {
    if (/naga::|wgpu|cubecl/.test(line)) return
    keepLog(log, line)
    o.events?.onLine?.(line)
    const p = o.adapter.parseLine(line, o.request.steps)
    if (!p) return
    if (p.step !== undefined) step = p.step
    if (p.splats !== undefined) splats = p.splats
    if (p.psnr !== undefined) psnr = p.psnr
    if (p.problem) problem = p.problem
    report()
  }
  child.stdout?.on('data', lines(onLine))
  child.stderr?.on('data', lines(onLine))
  const abort = () => void killTree(child)
  o.signal?.addEventListener('abort', abort, { once: true })
  // Exports as they appear: the newest becomes the preview picture.
  let lastExport: string | null = null
  let lastEval: string | null = null
  const poll = async () => {
    // Brush's own pictures of held-back photos (export path/eval_<step>/<photo>.png): the truest preview.
    const evals = (await readdir(o.request.outputDir).catch(() => [] as string[])).filter((f) => /^eval_\d+$/.test(f)).sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
    const newestEval = evals[evals.length - 1]
    if (newestEval && newestEval !== lastEval) {
      const pics = (await readdir(join(o.request.outputDir, newestEval)).catch(() => [] as string[])).filter((f) => /\.png$/i.test(f)).sort()
      if (pics.length) {
        try {
          const bytes = await readFile(join(o.request.outputDir, newestEval, pics[Math.floor(pics.length / 2)]!))
          lastEval = newestEval
          o.events?.onPreview?.(`data:image/png;base64,${bytes.toString('base64')}`, Number(newestEval.slice(5)))
          return
        } catch { /* being written */ }
      }
    }
    if (lastEval) return
    const files = (await readdir(o.request.outputDir).catch(() => [] as string[])).filter((f) => o.adapter.exportStep(f) !== null)
    files.sort((a, b) => o.adapter.exportStep(a)! - o.adapter.exportStep(b)!)
    const newest = files[files.length - 1]
    if (!newest || newest === lastExport) return
    const path = join(o.request.outputDir, newest)
    try {
      const cloud = readSplatWithInfo(new Uint8Array(await readFile(path)), newest).cloud
      lastExport = newest
      o.events?.onPreview?.(previewOf(cloud, 224, o.yDown), o.adapter.exportStep(newest)!)
    } catch { /* still being written: next time */ }
  }
  const timer = setInterval(() => void poll(), o.pollMs ?? 3000)
  const { code, spawnError } = await waitFor(child)
  clearInterval(timer)
  o.signal?.removeEventListener('abort', abort)
  const files = (await readdir(o.request.outputDir).catch(() => [] as string[])).filter((f) => o.adapter.exportStep(f) !== null)
  files.sort((a, b) => o.adapter.exportStep(a)! - o.adapter.exportStep(b)!)
  const newest = files[files.length - 1] ?? null
  const ms = Date.now() - started
  if (o.signal?.aborted) return { ok: false, error: 'Stopped.', exportFile: null, log, ms }
  if (spawnError) return { ok: false, error: `${o.adapter.name} did not start: ${spawnError}`, exportFile: null, log, ms }
  if (code !== 0 || !newest) {
    const last = problem ?? log.filter((l) => /error|caused by|failed/i.test(l)).slice(-3).join(' ') ?? ''
    return { ok: false, error: `${o.adapter.name} stopped${code !== null ? ` (code ${code})` : ''}${last ? `: ${last.replace(/\s+/g, ' ').slice(0, 300)}` : ''}.`, exportFile: null, log, ms }
  }
  return { ok: true, error: null, exportFile: join(o.request.outputDir, newest), log, ms }
}

export interface ColmapOptions {
  executable: string
  request: ColmapRequest
  photos: number
  spawnFn?: SpawnLike
  signal?: AbortSignal
  onProgress?(fraction: number, text: string): void
}

/** Finds camera positions; the result is `<workspace>/sparse/0`. */
export async function runColmap(o: ColmapOptions): Promise<RunResult> {
  const started = Date.now()
  const log: string[] = []
  // The Windows release keeps its libraries next to colmap.exe (bin/) and plugins one level up.
  const child = (o.spawnFn ?? (spawn as SpawnLike))(o.executable, colmapArgs(o.request), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } })
  const onLine = (line: string) => {
    keepLog(log, line)
    const p = parseColmapLine(line, o.photos)
    if (p) o.onProgress?.(p.fraction, p.step)
  }
  child.stdout?.on('data', lines(onLine))
  child.stderr?.on('data', lines(onLine))
  const abort = () => void killTree(child)
  o.signal?.addEventListener('abort', abort, { once: true })
  const { code, spawnError } = await waitFor(child)
  o.signal?.removeEventListener('abort', abort)
  const ms = Date.now() - started
  if (o.signal?.aborted) return { ok: false, error: 'Stopped.', exportFile: null, log, ms }
  if (spawnError) return { ok: false, error: `COLMAP did not start: ${spawnError}`, exportFile: null, log, ms }
  const sparse = await readdir(join(o.request.workspace, 'sparse', '0')).catch(() => [] as string[])
  if (code !== 0 || !sparse.some((f) => /^images\.(bin|txt)$/.test(f))) {
    return { ok: false, error: 'COLMAP could not work out where the photos were taken. Use more photos with more overlap (each part seen in three or more), steady and sharp, going around the subject.', exportFile: null, log, ms }
  }
  return { ok: true, error: null, exportFile: null, log, ms }
}
