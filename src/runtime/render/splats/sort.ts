/**
 * Back-to-front ordering of every drawn splat, off the main thread. All splat
 * objects drawn together are sorted together, so overlapping splats (two
 * scans side by side, a statue inside a room) blend correctly.
 *
 * The worker holds each file's centres (sent once). A request lists the
 * drawn splats as items (an object: its file, its file-to-world matrix and
 * the runs picked by the level of detail); their concatenation is the "drawn
 * list", and the answer is a permutation of drawn-list positions, farthest
 * first. Splats are sorted by their distance to the camera (not by depth
 * along the view direction), so turning the camera needs no new order, only
 * moving it; buckets are logarithmic in distance (fine near the camera,
 * coarser far away) and a 16-bit counting sort orders them in two passes.
 *
 * `sortCore` is self-contained (no imports) so it can run in a blob worker in
 * the editor and in the game page alike, and on the main thread where
 * workers are not available (tests, one-off pictures).
 */

export interface SortItem {
  cloud: number
  /** File frame -> world, rows of the 3x4: [m00 m01 m02 m03, m10 ..., m20 ...]. */
  m: number[]
  /** Camera position (world). */
  cam: [number, number, number]
  /** Flat [start, count, start, count, ...]. */
  runs: number[]
}

export interface SortRequest {
  id: number
  items: SortItem[]
  total: number
}

export interface SortResult {
  id: number
  order: Uint32Array
  count: number
  ms: number
}

/** The sorting engine: keep clouds, sort requests. Self-contained (stringified into the worker). */
export function sortCore() {
  const clouds = new Map<number, Float32Array>()
  let keys = new Float32Array(0)
  let bucket = new Uint16Array(0)
  const counts = new Uint32Array(65536)
  return {
    setCloud(id: number, positions: Float32Array) {
      clouds.set(id, positions)
    },
    dropCloud(id: number) {
      clouds.delete(id)
    },
    sort(req: { id: number; total: number; items: { cloud: number; m: number[]; cam: number[]; runs: number[] }[] }, reuse?: Uint32Array) {
      const t0 = performance.now()
      const total = req.total
      if (keys.length < total) {
        keys = new Float32Array(Math.ceil(total * 1.25))
        bucket = new Uint16Array(keys.length)
      }
      let n = 0
      let lo = Infinity
      let hi = -Infinity
      for (const item of req.items) {
        const p = clouds.get(item.cloud)
        const m = item.m
        const m0 = m[0]!, m1 = m[1]!, m2 = m[2]!, m3 = m[3]! - item.cam[0]!
        const m4 = m[4]!, m5 = m[5]!, m6 = m[6]!, m7 = m[7]! - item.cam[1]!
        const m8 = m[8]!, m9 = m[9]!, m10 = m[10]!, m11 = m[11]! - item.cam[2]!
        const runs = item.runs
        for (let r = 0; r < runs.length; r += 2) {
          const start = runs[r]!, end = start + runs[r + 1]!
          if (!p) {
            for (let i = start; i < end; i++) keys[n++] = 0
            continue
          }
          for (let i = start; i < end; i++) {
            const x = p[i * 3]!, y = p[i * 3 + 1]!, z = p[i * 3 + 2]!
            const dx = m0 * x + m1 * y + m2 * z + m3
            const dy = m4 * x + m5 * y + m6 * z + m7
            const dz = m8 * x + m9 * y + m10 * z + m11
            // Farther first: negative log distance ascending.
            const key = -Math.log2(1 + Math.sqrt(dx * dx + dy * dy + dz * dz))
            keys[n++] = key
            if (key < lo) lo = key
            if (key > hi) hi = key
          }
        }
      }
      const order = reuse && reuse.length >= n ? reuse : new Uint32Array(Math.max(1, n))
      if (n === 0) return { id: req.id, order, count: 0, ms: performance.now() - t0 }
      counts.fill(0)
      const range = hi - lo
      const scale = range > 0 ? 65535 / range : 0
      for (let i = 0; i < n; i++) {
        const b = ((keys[i]! - lo) * scale) | 0
        bucket[i] = b
        counts[b]!++
      }
      let sum = 0
      for (let b = 0; b < 65536; b++) {
        const c = counts[b]!
        counts[b] = sum
        sum += c
      }
      for (let i = 0; i < n; i++) order[counts[bucket[i]!]!++] = i
      return { id: req.id, order, count: n, ms: performance.now() - t0 }
    },
  }
}

type Core = ReturnType<typeof sortCore>

const WORKER_SOURCE = () => `const core = (${sortCore.toString()})();
self.onmessage = (event) => {
  const m = event.data;
  if (m.type === 'cloud') core.setCloud(m.id, m.positions);
  else if (m.type === 'drop') core.dropCloud(m.id);
  else if (m.type === 'sort') {
    const r = core.sort(m.req, m.reuse);
    self.postMessage(r, [r.order.buffer]);
  }
};`

/**
 * One sorting worker (or the main thread when workers cannot start). At most
 * one sort is in flight; a newer request replaces a waiting one, so a fast
 * camera never builds a queue.
 */
export class SplatSorter {
  private worker: Worker | null = null
  private url: string | null = null
  private local: Core | null = null
  private busy = false
  private pending: SortRequest | null = null
  private nextId = 1
  /** Spare buffer handed back to the worker to avoid allocating each sort. */
  private spare: Uint32Array | null = null
  /** Mirror of the clouds for synchronous sorts (one-off renders and fallbacks). */
  private readonly mirror = sortCore()
  onResult: ((r: SortResult) => void) | null = null
  lastMs = 0

  constructor() {
    try {
      if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') throw new Error('no workers')
      this.url = URL.createObjectURL(new Blob([WORKER_SOURCE()], { type: 'text/javascript' }))
      this.worker = new Worker(this.url, { name: 'splat-sort' })
      this.worker.onmessage = (e: MessageEvent<SortResult>) => this.done(e.data)
      this.worker.onerror = () => this.fallBack()
    } catch {
      this.fallBack()
    }
  }

  private fallBack(): void {
    this.worker?.terminate()
    this.worker = null
    this.local = this.mirror
    this.busy = false
  }

  /** Hands a cloud's centres to the sorter (copied into the worker). */
  setCloud(id: number, positions: Float32Array): void {
    this.mirror.setCloud(id, positions)
    this.worker?.postMessage({ type: 'cloud', id, positions })
  }

  dropCloud(id: number): void {
    this.mirror.dropCloud(id)
    this.worker?.postMessage({ type: 'drop', id })
  }

  /** Queues a sort; the result arrives through `onResult`. */
  request(items: SortItem[], total: number): number {
    const req: SortRequest = { id: this.nextId++, items, total }
    if (this.local) {
      const r = this.local.sort(req)
      this.lastMs = r.ms
      queueMicrotask(() => this.onResult?.(r))
      return req.id
    }
    if (this.busy) {
      this.pending = req
      return req.id
    }
    this.send(req)
    return req.id
  }

  /** Sorts now on this thread (thumbnails, captures, a first frame that must be right). */
  sortNow(items: SortItem[], total: number): SortResult {
    const r = this.mirror.sort({ id: this.nextId++, items, total })
    this.lastMs = r.ms
    return r
  }

  get inFlight(): boolean {
    return this.busy
  }

  private send(req: SortRequest): void {
    this.busy = true
    const reuse = this.spare && this.spare.length >= req.total ? this.spare : undefined
    this.spare = null
    if (reuse) this.worker!.postMessage({ type: 'sort', req, reuse }, [reuse.buffer])
    else this.worker!.postMessage({ type: 'sort', req })
  }

  private done(r: SortResult): void {
    this.busy = false
    this.lastMs = r.ms
    this.onResult?.(r)
    const next = this.pending
    this.pending = null
    if (next) this.send(next)
  }

  /** Gives a finished order buffer back for reuse. */
  recycle(buffer: Uint32Array): void {
    if (!this.spare || buffer.length > this.spare.length) this.spare = buffer
  }

  dispose(): void {
    this.worker?.terminate()
    this.worker = null
    if (this.url) URL.revokeObjectURL(this.url)
  }
}
