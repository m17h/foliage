/**
 * The editor's song workers. One renders songs for the game in the background, the other answers
 * what someone is waiting for (hearing a change, checking a song), so neither holds up the other.
 * Each goes away when it has been idle for a while: rendering keeps a lot of audio in memory.
 */
import { bridge } from '@/lib/bridge'
import type { TrackJob } from '@shared/music/code/jobs'
import type { PlayedTrack, SongAnswer, SongJob, SongNeeds, SongOrder, SongResult } from './protocol'

const IDLE_MS = { background: 5_000, live: 60_000 }

/** What instruments written as code played last, by the key of their job: most changes to a song leave them as they are. */
const played = new Map<string, Promise<{ L: Float32Array<ArrayBuffer>; R: Float32Array<ArrayBuffer>; warnings: string[] }>>()
const KEEP_SAMPLES = 48_000 * 60 * 14
const sizes = new Map<string, number>()

function playTrack(job: TrackJob): ReturnType<typeof played.get> & object {
  const known = played.get(job.key)
  if (known) {
    // The one used last goes last.
    played.delete(job.key)
    played.set(job.key, known)
    return known
  }
  const { key, ...order } = job
  const audio = bridge.invoke('song:playInstrument', order).then((answer) => {
    if (!answer.ok) throw new Error(answer.error)
    return answer as typeof answer & { L: Float32Array<ArrayBuffer>; R: Float32Array<ArrayBuffer> }
  })
  audio.catch(() => played.delete(key))
  played.set(key, audio)
  sizes.set(key, job.samples)
  let total = [...played.keys()].reduce((sum, k) => sum + (sizes.get(k) ?? 0), 0)
  for (const old of played.keys()) {
    if (total <= KEEP_SAMPLES || old === key) break
    total -= sizes.get(old) ?? 0
    played.delete(old)
    sizes.delete(old)
  }
  return audio
}

/** The instruments a song needs, each played by its code in the sandbox or known from before. */
async function playTracks({ id, needs }: SongNeeds): Promise<SongOrder> {
  try {
    const answers = await Promise.all(needs.map(playTrack))
    return {
      id,
      played: needs.map((job, i): PlayedTrack => ({ track: job.track, sampleRate: job.sampleRate, L: answers[i]!.L, R: answers[i]!.R })),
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
