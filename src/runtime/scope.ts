/**
 * Ownership of everything game code subscribes to through the engine
 * (events, timers, UI elements), and error containment.
 *
 * While a behavior's setup or hook runs, it is the "current owner": every
 * subscription made then belongs to it and is removed when its entity is
 * destroyed. Callbacks run under their owner again, so subscriptions made
 * inside an event handler or timer are owned too. Code outside behaviors (the
 * project's game.ts) runs under a persistent owner that lives as long as the
 * game.
 */
import type { ErrorOrigin } from '@shared/play'
import type { Events } from './api'

export interface Owner {
  /** False after a failure (behavior instances) or disposal: its callbacks are no longer called. */
  readonly live: boolean
  /** Registers cleanup to run when the owner is disposed. */
  own(dispose: () => void): void
  /** Reports an error raised by this owner's code. */
  fail(error: unknown, hook: string): void
}

export type ErrorReporter = (error: unknown, origin: ErrorOrigin | undefined) => void

/** An owner that is never muted by errors: it reports them and keeps running. */
export class Scope implements Owner {
  private disposers: (() => void)[] = []
  private disposed = false
  constructor(
    private readonly report: ErrorReporter,
    readonly origin?: ErrorOrigin,
  ) {}
  get live(): boolean {
    return !this.disposed
  }
  own(dispose: () => void): void {
    if (this.disposed) dispose()
    else this.disposers.push(dispose)
  }
  fail(error: unknown, hook: string): void {
    this.report(error, { ...this.origin, hook })
  }
  /** Runs all cleanups. The scope can be reused afterwards. */
  disposeAll(): void {
    const list = this.disposers
    this.disposers = []
    for (let i = list.length - 1; i >= 0; i--) {
      try {
        list[i]!()
      } catch {
        // Cleanup failures must not stop the rest of the cleanup.
      }
    }
  }
}

let current: Owner | null = null
let fallback: Owner | null = null

/** Owner used when no behavior code is running. */
export function setFallbackOwner(owner: Owner | null): void {
  fallback = owner
}

export function currentOwner(): Owner | null {
  return current ?? fallback
}

/**
 * Runs `fn` as `owner`, catching anything it throws and reporting it through
 * the owner. Returns false when it threw.
 */
export function runAs(owner: Owner, hook: string, fn: (arg?: any) => unknown, arg?: unknown, self?: unknown): boolean {
  const previous = current
  current = owner
  try {
    fn.call(self, arg)
    return true
  } catch (error) {
    owner.fail(error, hook)
    return false
  } finally {
    current = previous
  }
}

/** Makes `owner` current and returns the previous one (restore it with another swap). For hot loops. */
export function swapOwner(owner: Owner | null): Owner | null {
  const previous = current
  current = owner
  return previous
}

/** Runs `fn` as `owner` without catching (for code whose errors the caller handles). */
export function withOwner<T>(owner: Owner, fn: () => T): T {
  const previous = current
  current = owner
  try {
    return fn()
  } finally {
    current = previous
  }
}

// --- events --------------------------------------------------------------------------

interface Listener {
  fn: (payload: unknown) => void
  owner: Owner | null
  once: boolean
  removed: boolean
}

export class EventBus implements Events {
  private readonly listeners = new Map<string, Listener[]>()
  private emitting = 0
  private dirty = new Set<string>()

  on(name: string, handler: (payload: any) => void): () => void {
    return this.add(name, handler, false)
  }

  once(name: string, handler: (payload: any) => void): () => void {
    return this.add(name, handler, true)
  }

  private add(name: string, handler: (payload: unknown) => void, once: boolean): () => void {
    if (typeof name !== 'string' || !name) throw new TypeError('events.on(name, handler) needs an event name string, e.g. events.on("coin-collected", ...).')
    if (typeof handler !== 'function') throw new TypeError(`events.on("${name}", handler) needs a function as the handler.`)
    const listener: Listener = { fn: handler, owner: currentOwner(), once, removed: false }
    let list = this.listeners.get(name)
    if (!list) this.listeners.set(name, (list = []))
    list.push(listener)
    const off = () => {
      if (listener.removed) return
      listener.removed = true
      this.dirty.add(name)
      if (this.emitting === 0) this.compact()
    }
    listener.owner?.own(off)
    return off
  }

  /** Hears every emit with its listener count (the event trace, runtime/trace.ts); null: nothing extra runs. */
  onEmit: ((name: string, payload: unknown, listeners: number) => void) | null = null

  /** `others`: who else hears it (a menu's own listeners), for the event trace. */
  emit(name: string, payload?: unknown, others = 0): void {
    if (this.onEmit) this.onEmit(name, payload, this.listenerCount(name) + others)
    const list = this.listeners.get(name)
    if (!list || list.length === 0) return
    this.emitting++
    try {
      // Listeners added during emit are not called for this emit.
      const count = list.length
      for (let i = 0; i < count; i++) {
        const listener = list[i]!
        if (listener.removed) continue
        if (listener.once) {
          listener.removed = true
          this.dirty.add(name)
        }
        const owner = listener.owner
        if (owner) {
          if (!owner.live) continue
          runAs(owner, `event "${name}"`, listener.fn, payload)
        } else {
          listener.fn(payload)
        }
      }
    } finally {
      this.emitting--
      if (this.emitting === 0) this.compact()
    }
  }

  private compact(): void {
    if (this.dirty.size === 0) return
    for (const name of this.dirty) {
      const list = this.listeners.get(name)
      if (!list) continue
      const kept = list.filter((l) => !l.removed)
      if (kept.length) this.listeners.set(name, kept)
      else this.listeners.delete(name)
    }
    this.dirty.clear()
  }

  /** Number of live listeners (for tests and stats). */
  listenerCount(name?: string): number {
    let n = 0
    for (const [key, list] of this.listeners) {
      if (name !== undefined && key !== name) continue
      for (const l of list) if (!l.removed) n++
    }
    return n
  }

  clear(): void {
    this.listeners.clear()
    this.dirty.clear()
  }
}

// --- timers --------------------------------------------------------------------------

interface Timer {
  due: number
  /** 0 for one-shot timers. */
  interval: number
  fn: () => void
  owner: Owner | null
  cancelled: boolean
}

/** `after` / `every` timers on game time. Times are in seconds. */
export class Timers {
  private list: Timer[] = []
  private now = 0

  /** Current game time the timers are measured against. */
  get time(): number {
    return this.now
  }

  after(seconds: number, fn: () => void): () => void {
    return this.add(seconds, 0, fn, 'after')
  }

  every(seconds: number, fn: () => void): () => void {
    if (!(seconds > 0)) throw new RangeError(`game.every(seconds, fn) needs a positive number of seconds (got ${String(seconds)}).`)
    return this.add(seconds, seconds, fn, 'every')
  }

  private add(seconds: number, interval: number, fn: () => void, kind: string): () => void {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
      throw new TypeError(`game.${kind}(seconds, fn) needs a number of seconds (got ${String(seconds)}).`)
    }
    if (typeof fn !== 'function') throw new TypeError(`game.${kind}(seconds, fn) needs a function to call.`)
    const timer: Timer = { due: this.now + Math.max(0, seconds), interval, fn, owner: currentOwner(), cancelled: false }
    this.list.push(timer)
    const cancel = () => {
      timer.cancelled = true
    }
    timer.owner?.own(cancel)
    return cancel
  }

  /** Advances to game time `now`, firing due timers in order of their due time. */
  advance(now: number): void {
    this.now = now
    if (this.list.length === 0) return
    let due: Timer[] | null = null
    for (const timer of this.list) {
      if (!timer.cancelled && timer.due <= now) (due ??= []).push(timer)
    }
    if (due) {
      due.sort((a, b) => a.due - b.due)
      for (const timer of due) {
        if (timer.cancelled) continue
        if (timer.interval > 0) {
          timer.due += timer.interval
          // Never fire a burst to catch up; skip missed intervals.
          if (timer.due <= now) timer.due = now + timer.interval
        } else {
          timer.cancelled = true
        }
        const owner = timer.owner
        if (owner) {
          if (owner.live) runAs(owner, timer.interval > 0 ? 'every' : 'after', timer.fn)
        } else timer.fn()
      }
    }
    if (this.list.some((t) => t.cancelled)) this.list = this.list.filter((t) => !t.cancelled)
  }

  /** Restarts at time 0 without removing timers that are still owned (persistent ones keep their remaining time). */
  rebase(now: number): void {
    const shift = now - this.now
    for (const timer of this.list) timer.due += shift
    this.now = now
  }

  get count(): number {
    let n = 0
    for (const t of this.list) if (!t.cancelled) n++
    return n
  }

  clear(): void {
    this.list = []
  }
}
