/**
 * Helpers of the song worker: a few more workers that each make one piece of a song at a time
 * (@shared/music/work), so its tracks are made side by side. They are the song worker's own script
 * under another name. They start when there is work and go when there is none for a while, with the
 * recordings they hold.
 */
import { instrumentRecordings } from '@shared/music/engine/presets/index'
import { recording } from '@shared/music/recorded'
import { doWork, type SongWork } from '@shared/music/work'
import { loadRecordings } from './recordings'
import type { FromHelper, ToHelper } from './protocol'

export const HELPER_NAME = 'song-helper'
const IDLE_MS = 10_000

/** Half the processors and no more than six: the editor and the game go on, and each takes memory. */
export const helperCount = (processors: number, memoryGb: number): number => Math.max(1, Math.min(memoryGb < 8 ? 2 : 6, Math.floor(processors / 2)))

const recordingsOf = (work: SongWork): string[] => (work.kind === 'track' ? instrumentRecordings(work.instrument) : [])

/** Memory that goes along instead of being copied: what is sent to a bus is needed by nobody else. */
const handedOver = (work: SongWork): Transferable[] => (work.kind === 'bus' ? [work.input.L.buffer, work.input.R.buffer] : [])

type Done = Extract<FromHelper, { ok: true }>
interface Task {
  work: SongWork
  urgent: boolean
  /** Recordings it plays. */
  needs: string[]
  /** What makes a helper that did the same before the better one: its recordings, or the room of its reverb. */
  likes: string[]
  resolve(done: Done): void
  reject(error: Error): void
}
interface Helper {
  worker: Worker
  task: Task | null
  /** What it has at hand from earlier work, as in `likes`. */
  has: Set<string>
}

export class Helpers {
  private readonly all: Helper[] = []
  private readonly queue: Task[] = []
  private idle: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly most: number) {}

  do(work: SongWork, urgent: boolean): Promise<Done> {
    return new Promise((resolve, reject) => {
      const needs = recordingsOf(work)
      const task: Task = { work, urgent, needs, likes: work.kind === 'bus' ? [`bus ${work.name}`] : needs, resolve, reject }
      // What someone waits for goes before what is made in the background.
      const at = urgent ? this.queue.findIndex((t) => !t.urgent) : -1
      if (at < 0) this.queue.push(task)
      else this.queue.splice(at, 0, task)
      this.next()
    })
  }

  private next(): void {
    clearTimeout(this.idle)
    for (;;) {
      const first = this.queue[0]
      if (!first) break
      const free = this.all.filter((h) => !h.task)
      if (!free.length && this.all.length >= this.most) return
      const ready = (t: Task): Helper | undefined => (t.likes.length ? free.find((h) => t.likes.every((name) => h.has.has(name))) : undefined)
      const task = this.queue.find((t) => t.urgent === first.urgent && ready(t)) ?? first
      this.queue.splice(this.queue.indexOf(task), 1)
      const another = this.all.length < this.most && (task.needs.length > 0 || !free.length)
      this.give(ready(task) ?? (another ? this.start() : free[0]!), task)
    }
    if (this.all.every((h) => !h.task)) this.idle = setTimeout(() => this.stop(), IDLE_MS)
  }

  private give(helper: Helper, task: Task): void {
    helper.task = task
    for (const name of task.likes) helper.has.add(name)
    helper.worker.postMessage(task.work satisfies ToHelper, handedOver(task.work))
  }

  private start(): Helper {
    const helper: Helper = { worker: new Worker(self.location.href, { type: 'module', name: HELPER_NAME }), task: null, has: new Set() }
    this.all.push(helper)
    helper.worker.onmessage = ({ data }: MessageEvent<FromHelper>) => {
      const { task } = helper
      helper.task = null
      if (data.ok) task?.resolve(data)
      else task?.reject(new Error(data.error))
      this.next()
    }
    helper.worker.onerror = (event) => {
      event.preventDefault()
      helper.worker.terminate()
      this.all.splice(this.all.indexOf(helper), 1)
      helper.task?.reject(new Error(event.message || 'A helper of the music renderer stopped.'))
      this.next()
    }
    return helper
  }

  private stop(): void {
    for (const { worker } of this.all.splice(0)) worker.terminate()
  }
}

/** The memory of an answer goes along with it, each piece once. */
function memoryOf(result: unknown): Transferable[] {
  const { audio } = (result ?? {}) as { audio?: { L: Float32Array; R: Float32Array } }
  return audio ? [...new Set([audio.L.buffer, audio.R.buffer])] : []
}

/** What a helper does: one piece of work after the other. */
export function beHelper(scope: DedicatedWorkerGlobalScope): void {
  const answer = (message: FromHelper, transfer: Transferable[] = []): void => scope.postMessage(message, transfer)
  scope.onmessage = async ({ data: work }: MessageEvent<ToHelper>) => {
    try {
      const needs = recordingsOf(work)
      await loadRecordings(needs)
      const started = performance.now()
      const result = doWork(work)
      answer({ ok: true, result, ms: performance.now() - started, standIn: needs.some((name) => !recording(name)) }, memoryOf(result))
    } catch (error) {
      answer({ ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
}
