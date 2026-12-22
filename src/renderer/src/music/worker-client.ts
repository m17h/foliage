/**
 * The editor's song workers. One renders songs for the game in the background, the other answers
 * what someone is waiting for (hearing a change, checking a song), so neither holds up the other.
 * Each goes away when it has been idle for a while: rendering keeps a lot of audio in memory.
 */
import { bridge } from '@/lib/bridge'
import type { TrackJob } from '@shared/music/code/jobs'
import type { PlayedAudio, PlayedTrack, SongAnswer, SongJob, SongNeeds, SongOrder, SongResult } from './protocol'

const IDLE_MS = { background: 5_000, live: 60_000 }

/** What instruments written as code played last, by the key of their job: most changes to a song leave them as they are. */
const played = new Map<string, { samples: number; audio: Promise<PlayedAudio & { warnings: string[] }> }>()
/** Tracks of other songs and versions are kept up to this many samples (15 minutes). */
const KEEP_SAMPLES = 48_000 * 60 * 15
const FORGET_MS = 300_000
let forget: ReturnType<typeof setTimeout> | undefined

function small(L: Float32Array, R: Float32Array): PlayedAudio {
  let peak = 0
  for (const x of [L, R]) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!))
  const scale = (peak || 1) / 32767
  const to = (x: Float32Array): Int16Array<ArrayBuffer> => {
    const out = new Int16Array(x.length)
    for (let i = 0; i < x.length; i++) out[i] = Math.round(x[i]! / scale)
    return out
  }
  return { scale, L: to(L), R: to(R) }
}

function playTrack({ key, ...job }: TrackJob): Promise<PlayedAudio & { warnings: string[] }> {
  const known = played.get(key)
  played.delete(key)
  const entry = known ?? {
    samples: job.samples,
    audio: bridge.invoke('song:playInstrument', job).then((answer) => {
      if (!answer.ok) throw new Error(answer.error)
      return { ...small(answer.L, answer.R), warnings: answer.warnings }
    }),
  }
  if (!known) entry.audio.catch(() => played.delete(key))
  // The ones used last are at the end.
  played.set(key, entry)
  return entry.audio
}

/** Lets go of the oldest tracks, never of those just asked for. */
function tidy(needs: readonly TrackJob[]): void {
  const now = new Set(needs.map((n) => n.key))
  let total = [...played.values()].reduce((sum, { samples }) => sum + samples, 0)
  for (const [key, { samples }] of played) {
    if (total <= KEEP_SAMPLES) break
    if (now.has(key)) continue
    total -= samples
    played.delete(key)
  }
  clearTimeout(forget)
  forget = setTimeout(() => played.clear(), FORGET_MS)
}

/** The instruments a song needs, each played by its code in the sandbox or known from before. */
async function playTracks({ id, needs }: SongNeeds): Promise<SongOrder> {
  try {
    const playing = needs.map(playTrack)
    tidy(needs)
    const answers = await Promise.all(playing)
    return {
      id,
      played: needs.map((job, i): PlayedTrack => {
        const { scale, L, R } = answers[i]!
        return { track: job.track, sampleRate: job.sampleRate, scale, L, R }
      }),
      warnings: [...new Set(answers.flatMap((a) => a.warnings))],
    }
  } catch (error) {
    return { id, failed: error instanceof Error ? error.message : String(error) }
  }
}

class SongWorker {
  private worker: Worker | null = null
  private idle: ReturnType<typeof setTimeout> | undefined
  private nextId = 1
  private readonly waiting = new Map<number, { resolve(result: SongResult): void; reject(error: Error): void }>()

  constructor(private readonly role: keyof typeof IDLE_MS) {}

  run<K extends SongJob['kind']>(job: Extract<SongJob, { kind: K }>): Promise<Extract<SongResult, { kind: K }>> {
    clearTimeout(this.idle)
    const worker = (this.worker ??= this.start())
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (result: SongResult) => void, reject })
      worker.postMessage({ id, job } satisfies SongOrder)
    })
  }

  private start(): Worker {
    const worker = new Worker(new URL('./song.worker.ts', import.meta.url), { type: 'module', name: `songs-${this.role}` })
    worker.onmessage = (event: MessageEvent<SongAnswer | SongNeeds>) => {
      const answer = event.data
      if ('needs' in answer) {
        void playTracks(answer).then((order) => {
          if (this.worker === worker) worker.postMessage(order)
        })
        return
      }
      const job = this.waiting.get(answer.id)
      this.waiting.delete(answer.id)
      if (answer.ok) job?.resolve(answer.result)
      else job?.reject(new Error(answer.error))
      if (this.waiting.size === 0) this.idle = setTimeout(() => this.stop(new Error('stopped')), IDLE_MS[this.role])
    }
    worker.onerror = (event) => this.stop(new Error(event.message || 'The music renderer stopped.'))
    return worker
  }

  private stop(why: Error): void {
    clearTimeout(this.idle)
    this.worker?.terminate()
    this.worker = null
    for (const job of this.waiting.values()) job.reject(why)
    this.waiting.clear()
  }
}

export const backgroundSongs = new SongWorker('background')
export const liveSongs = new SongWorker('live')
