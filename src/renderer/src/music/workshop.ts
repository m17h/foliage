/**
 * Runs the steps of a song (@shared/music/work) with everything that was made before: a track that
 * did not change comes from memory or from disk, the rest is made side by side. What decides whether
 * two tracks are the same is their key, which names all their sound depends on.
 */
import type { TrackJob } from '@shared/music/code/jobs'
import type { Made } from '@shared/music/engine/music/index'
import type { TrackAudio } from '@shared/music/engine/types'
import type { TrackMeasure } from '@shared/music/measure'
import { RecentTracks } from '@shared/music/render'
import type { SongWork, Steps } from '@shared/music/work'

/** A track that is made faster than this is not worth its place on disk. */
const WORTH_KEEPING_MS = 250
const MOST_MEASURES = 400

export interface WorkshopTools {
  /** Does one piece of work somewhere. `standIn`: not with the recording it asked for. */
  do(work: SongWork, urgent: boolean): Promise<{ result: unknown; ms: number; standIn: boolean }>
  /** Plays an instrument written as code. */
  play(job: TrackJob): Promise<Made>
  read(key: string): Promise<Made | null>
  keep(key: string, made: Made): void
}

/** `sure`: made with all it asked for, so it may be used again under its key. */
interface Sound {
  made: Made
  sure: boolean
}

/** The tracks with the most to do first, so none is left alone at the end; the rest in the order it comes. */
const size = (work: SongWork): number => (work.kind === 'track' ? work.notes.length : 0)

export class Workshop {
  private readonly tracks: RecentTracks
  private readonly measures = new Map<string, TrackMeasure>()
  /** Two songs, or a check and a listener, may want the same track at once. */
  private readonly making = new Map<string, Promise<Sound>>()

  /** `memory`: bytes of tracks to have at hand. */
  constructor(private readonly tools: WorkshopTools, memory: number) {
    this.tracks = new RecentTracks(memory)
  }

  private find(key: string, make: () => Promise<Sound & { ms: number }>): Promise<Sound> {
    const known = this.tracks.get(key)
    if (known) return Promise.resolve({ made: known, sure: true })
    let job = this.making.get(key)
    if (!job) {
      job = (async (): Promise<Sound> => {
        const kept = await this.tools.read(key).catch(() => null)
        if (kept) {
          this.tracks.set(key, kept)
          return { made: kept, sure: true }
        }
        const { made, sure, ms } = await make()
        if (sure) {
          this.tracks.set(key, made)
          if (ms >= WORTH_KEEPING_MS) this.tools.keep(key, made)
        }
        return { made, sure }
      })().finally(() => this.making.delete(key))
      this.making.set(key, job)
    }
    return job
  }

  /** What the instruments written as code play, by track. */
  async play(jobs: readonly TrackJob[]): Promise<{ played: Map<string, TrackAudio>; warnings: string[] }> {
    const largest = [...jobs].sort((a, b) => b.notes.length - a.notes.length)
    const started = new Map(largest.map((job) => [job, this.find(job.key, async () => ({ made: await this.tools.play(job), sure: true, ms: Infinity }))]))
    const sounds = await Promise.all(jobs.map((job) => started.get(job)!))
    return {
      played: new Map(jobs.map((job, i) => [job.track, sounds[i]!.made.audio])),
      warnings: [...new Set(sounds.flatMap(({ made }) => made.warnings))],
    }
  }

  private async do(work: SongWork, urgent: boolean): Promise<{ result: unknown; sure: boolean; ms: number }> {
    const { result, ms, standIn } = await this.tools.do(work, urgent)
    return { result, ms, sure: !standIn }
  }

  private async one(work: SongWork, urgent: boolean): Promise<{ result: unknown; sure: boolean }> {
    if (work.kind === 'track') {
      const { made, sure } = await this.find(work.key, async () => {
        const { result, ...how } = await this.do(work, urgent)
        return { made: result as Made, ...how }
      })
      return { result: made, sure }
    }
    if (work.kind !== 'measure') return this.do(work, urgent)
    const measure = this.measures.get(work.key) ?? ((await this.do(work, urgent)).result as TrackMeasure)
    // The ones used last are at the end.
    this.measures.delete(work.key)
    this.measures.set(work.key, measure)
    if (this.measures.size > MOST_MEASURES) this.measures.delete(this.measures.keys().next().value!)
    return { result: measure, sure: true }
  }

  /** `sure` is false when a stand-in played for a recording that could not be loaded. */
  async run<T>(steps: Steps<T>, urgent: boolean): Promise<{ value: T; sure: boolean }> {
    let sure = true
    let turn = steps.next()
    while (!turn.done) {
      const round = turn.value
      // What follows a stand-in was made from it: its key no longer says what is in it.
      const start = (work: SongWork): Promise<{ result: unknown; sure: boolean }> => (sure ? this.one(work, urgent) : this.do(work, urgent))
      const busy = new Map([...round].sort((a, b) => size(b) - size(a)).map((work) => [work, start(work)]))
      const done = await Promise.all(round.map((work) => busy.get(work)!))
      sure &&= done.every((d) => d.sure)
      turn = steps.next(done.map((d) => d.result))
    }
    return { value: turn.value, sure }
  }
}
