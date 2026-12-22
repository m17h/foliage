/**
 * The editor's song workers. One renders songs for the game in the background, the other answers
 * what someone is waiting for (hearing a change, checking a song), so neither holds up the other.
 * Each goes away when it has been idle for a while: rendering keeps a lot of audio in memory.
 */
import { bridge } from '@/lib/bridge'
import type { TrackJob } from '@shared/music/code/jobs'
import type { HandedSound, PlayedAudio } from '@shared/music/code/rpc'
import { decodeProjectSound } from './song-code'
import type { PlayedTrack, SongAnswer, SongDecoded, SongJob, SongNeeds, SongOrder, SongResult } from './protocol'

const IDLE_MS = { background: 5_000, live: 60_000 }

/** What instruments written as code played last, by the key of their job: most changes to a song leave them as they are. */
const played = new Map<string, { samples: number; audio: Promise<PlayedAudio & { warnings: string[] }> }>()
/** Tracks of other songs and versions are kept up to this many samples (15 minutes). */
const KEEP_SAMPLES = 48_000 * 60 * 15
const FORGET_MS = 300_000
let forget: ReturnType<typeof setTimeout> | undefined

/** Decodes a bundled recording off the editor's main thread. */
type Decode = (name: string) => Promise<HandedSound | null>
const handing = new Map<string, Promise<void>>()

/** Gives the sandbox a sound it wants: a file of the project (its id says which version) or a bundled recording. */
function hand(id: string, decode: Decode): Promise<void> {
  let job = handing.get(id)
  if (!job) {
    job = (async () => {
      const sound = id.includes('#') ? await decodeProjectSound(id) : await decode(id)
      if (!sound) throw new Error(`The recording "${id}" could not be loaded.`)
      const answer = await bridge.invoke('song:handSound', id, sound)
      if (!answer.ok) throw new Error(answer.error)
    })().finally(() => handing.delete(id))
    handing.set(id, job)
  }
  return job
}

async function play(job: Omit<TrackJob, 'key'>, decode: Decode): Promise<PlayedAudio & { warnings: string[] }> {
  // The sandbox forgets its sounds when it ends, which it may do between two tracks.
  for (let round = 0; ; round++) {
    const answer = await bridge.invoke('song:playInstrument', job)
    if (answer.ok) return answer
    if (!answer.wants || round >= 4) throw new Error(answer.error)
    await Promise.all(answer.wants.map((id) => hand(id, decode)))
  }
}

function playTrack({ key, ...job }: TrackJob, decode: Decode): Promise<PlayedAudio & { warnings: string[] }> {
  const known = played.get(key)
  played.delete(key)
  const entry = known ?? { samples: job.samples, audio: play(job, decode) }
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
async function playTracks({ id, needs }: SongNeeds, decode: Decode): Promise<SongOrder> {
  try {
    // A few play side by side: the ones with the most to do first, so none is left alone at the end.
    const started = new Map([...needs].sort((a, b) => b.notes.length - a.notes.length).map((job) => [job, playTrack(job, decode)]))
    const playing = needs.map((job) => started.get(job)!)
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
  private readonly checks = new Set<Promise<unknown>>()
  private readonly decoding = new Map<number, (sound: HandedSound | null) => void>()
  private readonly waiting = new Map<number, { resolve(result: SongResult): void; reject(error: Error): void }>()

  constructor(private readonly role: keyof typeof IDLE_MS) {}

  /** Resolves when no song is being checked. Someone waits for that, and two songs at once take twice the memory. */
  async checked(): Promise<void> {
    while (this.checks.size) await Promise.allSettled(this.checks)
  }

  run<K extends SongJob['kind']>(job: Extract<SongJob, { kind: K }>): Promise<Extract<SongResult, { kind: K }>> {
    clearTimeout(this.idle)
    const worker = (this.worker ??= this.start())
    const id = this.nextId++
    const answer = new Promise<Extract<SongResult, { kind: K }>>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (result: SongResult) => void, reject })
      worker.postMessage({ id, job } satisfies SongOrder)
    })
    if (job.kind === 'check') {
      this.checks.add(answer)
      const over = (): boolean => this.checks.delete(answer)
      answer.then(over, over)
    }
    return answer
  }

  private readonly decode: Decode = (name) =>
    new Promise((resolve) => {
      if (!this.worker) return resolve(null)
      const id = this.nextId++
      this.decoding.set(id, resolve)
      this.worker.postMessage({ id, decode: name } satisfies SongOrder)
    })

  private start(): Worker {
    const worker = new Worker(new URL('./song.worker.ts', import.meta.url), { type: 'module', name: `songs-${this.role}` })
    worker.onmessage = (event: MessageEvent<SongAnswer | SongNeeds | SongDecoded>) => {
      const answer = event.data
      if ('sound' in answer) {
        this.decoding.get(answer.id)?.(answer.sound)
        this.decoding.delete(answer.id)
        return
      }
      if ('needs' in answer) {
        void playTracks(answer, this.decode).then((order) => {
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
    for (const resolve of this.decoding.values()) resolve(null)
    this.decoding.clear()
  }
}

export const backgroundSongs = new SongWorker('background')
export const liveSongs = new SongWorker('live')
