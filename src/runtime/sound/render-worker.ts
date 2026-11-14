/**
 * Renders sound recipes off the main thread, so a scene starting with many
 * new sounds never stalls a frame: the synthesizer's self-contained source
 * (`synthCore`, shared/sound/synth.ts) runs in a Web Worker made from a blob
 * (the game page and the editor allow blob workers). Where a worker cannot
 * start (tests in Node, a page that forbids it) or fails, renders happen on
 * the main thread as before.
 */
import type { SoundDoc } from '@shared/sound/format'
import { renderSound, synthCore, type RenderedSound } from '@shared/sound/synth'

interface Job {
  resolve(r: RenderedSound): void
  reject(e: Error): void
}

const WORKER_SOURCE = () => `const core = (${synthCore.toString()})();
self.onmessage = (event) => {
  const { id, doc, sampleRate, seed } = event.data;
  try {
    const r = core.renderSound(doc, { sampleRate, seed });
    self.postMessage({ id, channels: r.channels, loop: r.loop, rawPeak: r.rawPeak, sampleRate: r.sampleRate }, r.channels.map((c) => c.buffer));
  } catch (error) {
    self.postMessage({ id, error: String(error && error.message || error) });
  }
};`

class RenderPool {
  private workers: Worker[] = []
  private next = 0
  private ids = 0
  private readonly jobs = new Map<number, Job>()
  private failed = false
  private url: string | null = null

  private start(): boolean {
    if (this.failed) return false
    if (this.workers.length) return true
    try {
      if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') throw new Error('no workers here')
      this.url = URL.createObjectURL(new Blob([WORKER_SOURCE()], { type: 'text/javascript' }))
      const cores = Math.max(1, Math.min(2, ((globalThis.navigator?.hardwareConcurrency ?? 2) >> 1) || 1))
      for (let i = 0; i < cores; i++) {
        const worker = new Worker(this.url)
        worker.onmessage = (event: MessageEvent) => this.done(event.data)
        worker.onerror = () => this.fail('the sound worker stopped')
        this.workers.push(worker)
      }
      return true
    } catch {
      this.failed = true
      return false
    }
  }

  private done(data: { id: number; error?: string; channels?: Float32Array[]; loop?: boolean; rawPeak?: number; sampleRate?: number }): void {
    const job = this.jobs.get(data.id)
    if (!job) return
    this.jobs.delete(data.id)
    if (data.error || !data.channels) job.reject(new Error(data.error ?? 'nothing rendered'))
    else job.resolve({ channels: data.channels, loop: !!data.loop, rawPeak: data.rawPeak ?? 0, sampleRate: data.sampleRate ?? 48000 })
  }

  /** Workers broke: everything waiting renders on the main thread, and so does everything after. */
  private fail(_why: string): void {
    this.failed = true
    for (const w of this.workers) w.terminate()
    this.workers = []
    const waiting = [...this.jobs.values()]
    this.jobs.clear()
    for (const job of waiting) job.reject(new Error('worker failed'))
  }

  render(doc: SoundDoc, sampleRate: number, seed: number): Promise<RenderedSound> {
    if (!this.start()) return onMainThread(doc, sampleRate, seed)
    const id = ++this.ids
    const worker = this.workers[this.next++ % this.workers.length]!
    return new Promise<RenderedSound>((resolve, reject) => {
      this.jobs.set(id, { resolve, reject })
      // The doc is plain JSON (parsed by zod): it copies as is.
      worker.postMessage({ id, doc, sampleRate, seed })
    }).catch(() => onMainThread(doc, sampleRate, seed))
  }

  /** True while renders go to workers (stats, tests). */
  get offThread(): boolean {
    return this.workers.length > 0 && !this.failed
  }
}

/** Without a worker: one render per task, so frames keep coming between them. */
let queue: Promise<unknown> = Promise.resolve()
function onMainThread(doc: SoundDoc, sampleRate: number, seed: number): Promise<RenderedSound> {
  const next = queue.then(() => new Promise<RenderedSound>((resolve) => setTimeout(() => resolve(renderSound(doc, { sampleRate, seed })), 0)))
  queue = next.catch(() => undefined)
  return next
}

export const soundRenderer = new RenderPool()
