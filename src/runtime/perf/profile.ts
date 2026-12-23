/**
 * Where a frame's time goes, cheaply enough to stay on all the time:
 *
 *   - CPU milliseconds per stage (physics, game code, animation, drawing...),
 *     added up per frame with `performance.now()` around each stage;
 *   - GPU milliseconds per pass (shadows, scene, effects, post), measured
 *     with timer queries when the browser offers them: every frame while
 *     someone looks (`gpu = true`: the breakdown is open, or a benchmark
 *     runs), otherwise one frame in GPU_SAMPLE_EVERY;
 *   - frame intervals (a histogram of how long frames took to come, the
 *     slowest, hitches), draw calls, triangles and JavaScript memory.
 *
 * One profiler per page (the game and the editor each have their own);
 * `summary()` returns averages since the last summary and starts over.
 * Allocation-free per frame.
 */
import type { FrameBreakdown } from '@shared/play'

/** Stages, in the order they run. Indexes into the accumulators. */
export const STAGE_NAMES = [
  'physics',
  'scripts',
  'animation',
  'prepare',
  'matrices',
  'shadowFit',
  'instancing',
  'look',
  'draw',
  'shadows',
  'effects',
  'post',
] as const
export type StageName = (typeof STAGE_NAMES)[number]

export const STAGE = {
  physics: 0,
  scripts: 1,
  animation: 2,
  prepare: 3,
  matrices: 4,
  shadowFit: 5,
  instancing: 6,
  look: 7,
  draw: 8,
  shadows: 9,
  effects: 10,
  post: 11,
} as const satisfies Record<StageName, number>

/** Stages measured inside `draw` (draw's own time is what is left). */
const INSIDE_DRAW = [STAGE.shadows, STAGE.effects, STAGE.post]

/** Plain names for people (the readout) and the AI (game state). */
export const STAGE_LABELS: Record<StageName, string> = {
  physics: 'Physics',
  scripts: 'Game code',
  animation: 'Animation',
  prepare: 'Terrain, sprites and effects',
  matrices: 'Moving objects',
  shadowFit: 'Fitting shadows',
  instancing: 'Grouping alike objects',
  look: 'Sky and light',
  draw: 'Drawing objects',
  shadows: 'Shadows',
  effects: 'Particles',
  post: 'Look (post effects)',
}

export const GPU_PASSES = ['shadows', 'scene', 'effects', 'post'] as const
export type GpuPass = (typeof GPU_PASSES)[number]
export const GPU = { shadows: 0, scene: 1, effects: 2, post: 3 } as const satisfies Record<GpuPass, number>

/** Frame intervals are counted in these buckets (ms, upper bounds; the last is open). */
export const INTERVAL_BUCKETS = [8.4, 16.8, 25, 33.4, 50, 100] as const
/** A frame that took longer than this to come is a hitch (a visible stutter). */
export const HITCH_MS = 50

export interface FrameSummary {
  /** Frames summarized. */
  frames: number
  /** Seconds covered. */
  seconds: number
  /** Average CPU milliseconds per frame (all of the frame's work). */
  cpuMs: number
  /** Average CPU milliseconds per frame by stage (`draw` excludes the stages measured inside it). */
  stages: Record<StageName, number>
  /** Average GPU milliseconds per frame (null: not measured, or not available). */
  gpuMs: number | null
  gpuPasses: Record<GpuPass, number> | null
  /** Milliseconds between frames: average, 95th percentile, slowest. */
  intervalMs: number
  p95Ms: number
  worstMs: number
  /** Frames that took longer than HITCH_MS to come. */
  hitches: number
  /** Counts of frame intervals per INTERVAL_BUCKETS bucket (one more for "longer"). */
  histogram: number[]
  drawCalls: number
  triangles: number
  /** JavaScript heap in use (MB) and how fast it grew between collections (MB/s); null where unknown. */
  heapMb: number | null
  allocMbPerSec: number | null
  /** Garbage collections seen (the heap shrank by more than 0.5 MB between two frames). */
  collections: number
}

interface MemoryInfo {
  usedJSHeapSize: number
}

type TimerExt = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }

const RING = 512
/** Frames between GPU-timed frames while nobody looks (timer queries cost a little). */
export const GPU_SAMPLE_EVERY = 30

export class FrameProfiler {
  private readonly acc = new Float64Array(STAGE_NAMES.length)
  private readonly gpuAcc = new Float64Array(GPU_PASSES.length)
  private gpuFrames = 0
  private frames = 0
  private cpu = 0
  private started = 0
  private lastFrameStart = 0
  private readonly intervals = new Float32Array(RING)
  private intervalCount = 0
  private intervalSum = 0
  private worst = 0
  private hitches = 0
  private readonly histogram = new Array<number>(INTERVAL_BUCKETS.length + 1).fill(0)
  private calls = 0
  private triangles = 0
  private lastHeap = -1
  private grown = 0
  private collections = 0
  private readonly sorted = new Float32Array(RING)

  /** Measure GPU passes (timer queries) every frame while true (else one frame in GPU_SAMPLE_EVERY). */
  gpu = false
  /** This frame's GPU passes are timed. */
  private timing = false
  private gl: WebGL2RenderingContext | null = null
  private ext: TimerExt | null | undefined = undefined
  private readonly pending: { query: WebGLQuery; pass: number; frame: number }[] = []
  private readonly pool: WebGLQuery[] = []
  private active: WebGLQuery | null = null
  private activePass = -1
  private frameIndex = 0
  /** GPU time measured per frame (filled as queries come back, a few frames late). */
  private readonly gpuFrame = new Float64Array(GPU_PASSES.length)
  private gpuFrameIndex = -1

  /** The WebGL context whose passes are timed. */
  attach(gl: WebGL2RenderingContext | WebGLRenderingContext | null): void {
    this.gl = gl && typeof (gl as WebGL2RenderingContext).createQuery === 'function' ? (gl as WebGL2RenderingContext) : null
    this.ext = undefined
  }

  /** Timer queries are available here (after the first GPU-timed frame). */
  get gpuAvailable(): boolean {
    return !!this.timerExt()
  }

  private timerExt(): TimerExt | null {
    if (this.ext !== undefined) return this.ext
    this.ext = (this.gl?.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null) ?? null
    return this.ext
  }

  /** A short batch of diagnostic redraws between frames. Keep their timings,
   * draw calls and the wait for readback out of the next gameplay summary. */
  outsideFrames<T>(run: () => T): T {
    const stages = this.acc.slice(), calls = this.calls, triangles = this.triangles
    const timing = this.timing
    this.timing = false
    try {
      return run()
    } finally {
      this.acc.set(stages)
      this.calls = calls
      this.triangles = triangles
      this.timing = timing
      this.lastFrameStart = 0
    }
  }

  /** A frame begins (`now` from performance.now()). */
  beginFrame(now: number): void {
    this.started = now
    if (this.lastFrameStart > 0) this.interval(now - this.lastFrameStart)
    this.lastFrameStart = now
    this.frameIndex++
    this.timing = this.gpu || this.frameIndex % GPU_SAMPLE_EVERY === 0
    if (this.pending.length) this.collectGpu()
    const memory = (performance as Performance & { memory?: MemoryInfo }).memory
    if (memory) {
      const heap = memory.usedJSHeapSize
      if (this.lastHeap >= 0) {
        const d = heap - this.lastHeap
        if (d > 0) this.grown += d
        else if (d < -512 * 1024) this.collections++
      }
      this.lastHeap = heap
    }
  }

  /** The frame's work ended. */
  endFrame(now: number): void {
    this.cpu += now - this.started
    this.frames++
  }

  /** Adds milliseconds to a stage this frame. */
  add(stage: number, ms: number): void {
    this.acc[stage]! += ms
  }

  /** Milliseconds per stage since the last summary (the stall recorder compares them before and after a frame). */
  get totals(): Float64Array {
    return this.acc
  }

  /** Draw calls and triangles of this frame (renderer.info.render after the frame). */
  counts(calls: number, triangles: number): void {
    this.calls += calls
    this.triangles += triangles
  }

  private interval(ms: number): void {
    const i = this.intervalCount % RING
    this.intervals[i] = ms
    this.intervalCount++
    this.intervalSum += ms
    if (ms > this.worst) this.worst = ms
    if (ms > HITCH_MS) this.hitches++
    let b = 0
    while (b < INTERVAL_BUCKETS.length && ms > INTERVAL_BUCKETS[b]!) b++
    this.histogram[b]!++
  }

  // --- GPU ---------------------------------------------------------------------------

  /** Starts timing a GPU pass (ends the one running). Nothing happens unless `gpu` is on and queries exist. */
  beginGpu(pass: number): void {
    if (!this.timing || !this.gl) return
    const ext = this.timerExt()
    if (!ext) return
    this.endGpu()
    const gl = this.gl
    const query = this.pool.pop() ?? gl.createQuery()
    if (!query) return
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    this.active = query
    this.activePass = pass
  }

  endGpu(): void {
    if (!this.active || !this.gl || !this.ext) return
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT)
    this.pending.push({ query: this.active, pass: this.activePass, frame: this.frameIndex })
    this.active = null
    this.activePass = -1
  }

  /** The pass being timed (to resume it after a nested one), -1 for none. */
  get gpuPass(): number {
    return this.activePass
  }

  private collectGpu(): void {
    const gl = this.gl
    const ext = this.ext
    if (!gl || !ext) return
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean
    let done = 0
    for (const item of this.pending) {
      if (!gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE)) break
      done++
      const ns = gl.getQueryParameter(item.query, gl.QUERY_RESULT) as number
      this.pool.push(item.query)
      if (disjoint) continue
      if (item.frame !== this.gpuFrameIndex) {
        this.flushGpuFrame()
        this.gpuFrameIndex = item.frame
      }
      this.gpuFrame[item.pass]! += ns / 1e6
    }
    if (done) this.pending.splice(0, done)
    // Queries that never come back (context trouble): drop them.
    if (this.pending.length > 256) {
      for (const item of this.pending) gl.deleteQuery(item.query)
      this.pending.length = 0
    }
  }

  private flushGpuFrame(): void {
    if (this.gpuFrameIndex < 0) return
    for (let i = 0; i < this.gpuFrame.length; i++) {
      this.gpuAcc[i]! += this.gpuFrame[i]!
      this.gpuFrame[i] = 0
    }
    this.gpuFrames++
  }

  // --- summary -----------------------------------------------------------------------

  /** Averages since the last summary; starts over. */
  summary(seconds: number): FrameSummary {
    // Timer results only arrive after the page returns to its event loop: take what came back.
    if (this.pending.length) this.collectGpu()
    this.flushGpuFrame()
    this.gpuFrameIndex = -1
    const n = Math.max(1, this.frames)
    const stages = {} as Record<StageName, number>
    let inside = 0
    for (const i of INSIDE_DRAW) inside += this.acc[i]!
    for (let i = 0; i < STAGE_NAMES.length; i++) {
      let v = this.acc[i]!
      if (i === STAGE.draw) v = Math.max(0, v - inside)
      stages[STAGE_NAMES[i]!] = round(v / n)
    }
    let gpuMs: number | null = null
    let gpuPasses: Record<GpuPass, number> | null = null
    if (this.gpuFrames > 0) {
      gpuPasses = {} as Record<GpuPass, number>
      let total = 0
      for (let i = 0; i < GPU_PASSES.length; i++) {
        const v = this.gpuAcc[i]! / this.gpuFrames
        gpuPasses[GPU_PASSES[i]!] = round(v)
        total += v
      }
      gpuMs = round(total)
    }
    const count = Math.min(RING, this.intervalCount)
    this.sorted.set(this.intervals.subarray(0, count))
    const sorted = this.sorted.subarray(0, count).sort()
    const memory = (performance as Performance & { memory?: MemoryInfo }).memory
    const summary: FrameSummary = {
      frames: this.frames,
      seconds: round(seconds),
      cpuMs: round(this.cpu / n),
      stages,
      gpuMs,
      gpuPasses,
      intervalMs: round(this.intervalCount ? this.intervalSum / this.intervalCount : 0),
      p95Ms: round(count ? sorted[Math.min(count - 1, Math.floor(count * 0.95))]! : 0),
      worstMs: round(this.worst),
      hitches: this.hitches,
      histogram: this.histogram.slice(),
      drawCalls: Math.round(this.calls / n),
      triangles: Math.round(this.triangles / n),
      heapMb: memory ? round(memory.usedJSHeapSize / 1048576) : null,
      allocMbPerSec: memory && seconds > 0 ? round(this.grown / 1048576 / seconds) : null,
      collections: this.collections,
    }
    this.reset()
    return summary
  }

  reset(): void {
    this.acc.fill(0)
    this.gpuAcc.fill(0)
    this.gpuFrames = 0
    this.frames = 0
    this.cpu = 0
    this.intervalCount = 0
    this.intervalSum = 0
    this.worst = 0
    this.hitches = 0
    this.histogram.fill(0)
    this.calls = 0
    this.triangles = 0
    this.grown = 0
    this.collections = 0
  }
}

function round(v: number): number {
  return Math.round(v * 100) / 100
}

/** The page's profiler (the game's, or the editor viewport's). */
export const frameProfile = new FrameProfiler()
// For the devtools console and benchmarks (like window.__game).
if (typeof window !== 'undefined') (window as unknown as { __foliageProfile?: FrameProfiler }).__foliageProfile = frameProfile

/** The compact form sent with the game's stats (shared/play.ts FrameBreakdown). */
export function toBreakdown(summary: FrameSummary, quality: string, pixels: [number, number]): FrameBreakdown {
  return {
    cpuMs: summary.cpuMs,
    gpuMs: summary.gpuMs,
    stages: summary.stages,
    gpuPasses: summary.gpuPasses,
    slowest: slowestStage(summary).label,
    drawCalls: summary.drawCalls,
    triangles: summary.triangles,
    p95Ms: summary.p95Ms,
    worstMs: summary.worstMs,
    hitches: summary.hitches,
    heapMb: summary.heapMb,
    quality,
    pixels,
  }
}

/** The stage that took the most CPU time, with its label. */
export function slowestStage(summary: Pick<FrameSummary, 'stages'>): { stage: StageName; label: string; ms: number } {
  let best: StageName = 'draw'
  let ms = -1
  for (const name of STAGE_NAMES) {
    const v = summary.stages[name]
    if (v > ms) {
      ms = v
      best = name
    }
  }
  return { stage: best, label: STAGE_LABELS[best], ms }
}
