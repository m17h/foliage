/**
 * Long frames and what they waited for. Always on: a game that stands still for a moment can be asked why,
 * by the person (Frame time), by an agent (play_game's performance advice) and by `npm run bench:smooth`.
 *
 * Whatever is known to hold up a frame says so as it happens (`note`): shaders built or waited for (with
 * what changed: "point lights 2 to 3"), pictures and shapes sent to the graphics card, effects, models and
 * sounds made ready, scenes read. A frame that came late keeps those notes; everything else forgets them.
 * What nobody noted is told by the frame's stages (game code, physics...), by the browser's own list of
 * long scripts (long-animation-frame: which function), or is left as the graphics card or the computer.
 */
import type { LongStop } from '../../shared/play'
import { STAGE_LABELS, STAGE_NAMES, type StageName } from './profile'

/** A frame that took longer than this to come is kept (the readout's "stutter" too). */
export const STALL_MS = 50
/** From here on a person sees the game stop: told in the readout and to the agent. */
export const STOP_MS = 100
/** Long frames kept, the first ones: what happens early (first uses) matters most. */
const KEPT = 200

/** What held up a frame, in the order they are told. */
export type StallKind = 'program' | 'texture' | 'buffer' | 'readback' | 'effect' | 'model' | 'sprite' | 'sound' | 'scene' | 'memory' | 'driver'

export interface StallCause {
  kind: StallKind | 'stage' | 'script' | 'elsewhere'
  /** Milliseconds measured (0: only known to have happened). */
  ms: number
  /** How often. */
  count: number
  /** What it was for, in words: the object, the file, what changed. */
  what: string[]
  /** For kind "stage": which one. */
  stage?: StageName
}

export interface Stall {
  /** Milliseconds since the first frame, and the frame's number. */
  at: number
  frame: number
  /** Time until the next frame came, and how much of it was the game's own work. */
  ms: number
  workMs: number
  /** A scene was being read or built (its cover or loading screen shows). */
  loading: boolean
  causes: StallCause[]
}

interface Note {
  kind: StallKind
  ms: number
  count: number
  what: Set<string>
}

interface LongFrameScript {
  duration: number
  invoker?: string
  sourceURL?: string
  sourceFunctionName?: string
}

const WHAT_MAX = 6

export class StallRecorder {
  /** Long frames since the start (`reset`), oldest first. */
  readonly list: Stall[] = []
  /** How many there were (the list keeps the first ones). */
  count = 0
  worst: Stall | null = null
  /** How many over STOP_MS, scenes being read left out. */
  stops = 0
  /** A scene is loading: its long frames are marked. */
  loading: () => boolean = () => false

  /** What is being drawn right now, in words (set by render/warmup.ts). */
  subject: () => string | undefined = () => undefined

  private readonly notes = new Map<StallKind, Note>()
  /** Things used for the first time a frame ago: the graphics card may only get to them now. */
  private readonly earlier = new Map<StallKind, Note>()
  private readonly stages = new Float64Array(STAGE_NAMES.length)
  private readonly before = new Float64Array(STAGE_NAMES.length)
  private last = 0
  private first = 0
  private frame = 0
  private work = 0
  private observer: PerformanceObserver | null = null

  /** Something that can hold up a frame happened, and how long it took. `what` is only asked for when kept. */
  note(kind: StallKind, ms: number, what?: string): void {
    let note = this.notes.get(kind)
    if (!note) this.notes.set(kind, (note = { kind, ms: 0, count: 0, what: new Set() }))
    note.ms += ms
    note.count++
    if (what && note.what.size < WHAT_MAX) note.what.add(what)
  }

  /** Runs `make` and notes how long it took (only when it took a while). */
  time<T>(kind: StallKind, what: string, make: () => T): T {
    const t = performance.now()
    try {
      return make()
    } finally {
      const ms = performance.now() - t
      if (ms >= 1) this.note(kind, ms, what)
    }
  }

  /** A frame begins; `stages` are the profiler's running totals. The frame before it is judged. */
  begin(now: number, stages: Float64Array): void {
    const ms = now - this.last
    if (this.last > 0 && ms > STALL_MS) this.keep(ms)
    if (!this.first) {
      this.first = now
      this.observe()
    }
    this.last = now
    this.frame++
    if (this.earlier.size) this.earlier.clear()
    if (this.notes.size) {
      for (const [kind, note] of this.notes) this.earlier.set(kind, note)
      this.notes.clear()
    }
    this.before.set(stages)
  }

  /** The frame's work ended (before the profiler's totals are summed up and start over). */
  end(now: number, stages: Float64Array): void {
    this.work = now - this.last
    for (let i = 0; i < this.stages.length; i++) this.stages[i] = stages[i]! - this.before[i]!
  }

  /** The time until the next frame does not count (a comparison's redraws, a hidden page, a pause in the debugger). */
  skip(): void {
    this.last = 0
    this.notes.clear()
    this.earlier.clear()
  }

  /** The longest stop so far, for the stats (undefined: none worth telling). */
  longest(): LongStop | undefined {
    const { worst } = this
    if (!worst || worst.ms < STOP_MS) return undefined
    return {
      ms: Math.round(worst.ms), at: Math.round(worst.at / 100) / 10, count: this.stops,
      causes: worst.causes.map(({ kind, ms, stage, what }) => ({ kind, ms, ...(stage && { stage }), what: what.map((w) => w.slice(0, 200)) })),
    }
  }

  reset(): void {
    this.list.length = 0
    this.count = 0
    this.stops = 0
    this.worst = null
    this.first = 0
    this.frame = 0
    this.skip()
  }

  private keep(ms: number): void {
    const causes: StallCause[] = []
    let known = 0
    for (const note of this.notes.values()) {
      if (note.ms < 0.5 && !(note.kind === 'program')) continue
      causes.push({ kind: note.kind, ms: round(note.ms), count: note.count, what: [...note.what] })
      known += note.ms
    }
    // Stages hold what was noted inside them too: only one that explains more than the notes do is told.
    let stage = 0
    for (let i = 0; i < this.stages.length; i++) if (this.stages[i]! > this.stages[stage]!) stage = i
    const longest = this.stages[stage]!
    if (longest > Math.max(15, known * 1.5)) causes.push({ kind: 'stage', ms: round(longest), count: 1, what: [STAGE_LABELS[STAGE_NAMES[stage] as StageName]], stage: STAGE_NAMES[stage] as StageName })
    // The game's own work was short: the graphics card was busy, most likely with what was new a frame ago.
    if (this.work < ms * 0.5) {
      const what = [...this.earlier.values()].flatMap((n) => [...n.what].map((w) => `${n.kind} just before: ${w}`))
      causes.push({ kind: 'elsewhere', ms: round(ms - this.work), count: 1, what: what.slice(0, WHAT_MAX) })
    }
    causes.sort((a, b) => b.ms - a.ms)
    const stall: Stall = { at: Math.round(this.last - this.first), frame: this.frame, ms: round(ms), workMs: round(this.work), loading: this.loading(), causes }
    this.count++
    if (!stall.loading && ms >= STOP_MS) this.stops++
    if (this.list.length < KEPT) this.list.push(stall)
    if (!stall.loading && (!this.worst || stall.ms > this.worst.ms)) this.worst = stall
    stamps.set(stall, this.last)
  }

  /** The browser's own word on long frames (Chromium): which functions ran, also outside the game's frames. */
  private observe(): void {
    if (this.observer || typeof PerformanceObserver !== 'function' || !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) return
    this.observer = new PerformanceObserver((entries) => {
      for (const entry of entries.getEntries()) this.browserSays(entry.startTime, entry.duration, (entry as PerformanceEntry & { scripts?: LongFrameScript[] }).scripts ?? [])
    })
    this.observer.observe({ type: 'long-animation-frame' })
  }

  /** Public for tests: scripts of a long frame, added to the stall they overlap. */
  browserSays(start: number, duration: number, scripts: readonly LongFrameScript[]): void {
    const stall = this.list.findLast((s) => stamps.get(s)! < start + duration && stamps.get(s)! + s.ms > start)
    if (!stall || stall.causes.some((c) => c.kind === 'script')) return
    // The game's frame itself is told in detail already.
    const others = scripts.filter((s) => s.duration >= 15 && !/requestAnimationFrame|FrameRequestCallback/.test(s.invoker ?? ''))
    if (!others.length) return
    const name = (s: LongFrameScript) => [s.sourceFunctionName || s.invoker || 'a script', s.sourceURL ? s.sourceURL.replace(/^.*\//, '').replace(/\?.*$/, '') : ''].filter(Boolean).join(' in ')
    stall.causes.push({ kind: 'script', ms: round(others.reduce((sum, s) => sum + s.duration, 0)), count: others.length, what: [...new Set(others.map(name))].slice(0, WHAT_MAX) })
    stall.causes.sort((a, b) => b.ms - a.ms)
  }
}

/** When each stall's frame began (performance.now()), to match what the browser says later. */
const stamps = new WeakMap<Stall, number>()

const round = (v: number) => Math.round(v * 10) / 10

/** The page's recorder (the game's, or the editor viewport's). */
export const stalls = new StallRecorder()
// For the devtools console and scripts/smooth-bench.mjs (like window.__foliageProfile).
if (typeof window !== 'undefined') (window as unknown as { __foliageStalls?: StallRecorder }).__foliageStalls = stalls
