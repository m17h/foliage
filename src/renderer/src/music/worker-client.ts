/**
 * The editor's song workers. One renders songs for the game in the background, the other answers
 * what someone is waiting for (hearing a change, checking a song), so neither holds up the other.
 * Each goes away when it has been idle for a while: rendering keeps a lot of audio in memory.
 */
import type { SongAnswer, SongJob, SongResult } from './protocol'

const IDLE_MS = { background: 5_000, live: 60_000 }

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
      worker.postMessage({ id, job })
    })
  }

  private start(): Worker {
    const worker = new Worker(new URL('./song.worker.ts', import.meta.url), { type: 'module', name: `songs-${this.role}` })
    worker.onmessage = (event: MessageEvent<SongAnswer>) => {
      const answer = event.data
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
