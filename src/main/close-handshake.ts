/**
 * Window-close handshake with the renderer. Closing asks the renderer
 * (`app:closeRequested`) to write unsaved work; it answers with
 * `app:closeReady` (close), `app:closeCancelled` (the user chose to keep
 * working) or first `app:closeWaiting` (it is asking the user, so the flush
 * timeout stops: a person deciding must not be cut off). A renderer that
 * never answers is given `timeoutMs`, then the window closes anyway.
 */
export type CloseOutcome = 'close' | 'cancel'

interface Timers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export class CloseHandshake {
  private pending: { promise: Promise<CloseOutcome>; finish(outcome: CloseOutcome): void; timer: unknown } | null = null

  constructor(
    /** Sends `app:closeRequested`; false when there is no renderer to ask. */
    private readonly ask: () => boolean,
    private readonly timeoutMs: number,
    private readonly timers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
  ) {}

  /** Asks the renderer; a request already in flight (window close, then quit) is shared. */
  request(): Promise<CloseOutcome> {
    if (this.pending) return this.pending.promise
    let resolve!: (outcome: CloseOutcome) => void
    const promise = new Promise<CloseOutcome>((r) => (resolve = r))
    const pending = {
      promise,
      timer: null as unknown,
      finish: (outcome: CloseOutcome) => {
        if (this.pending !== pending) return
        this.timers.clearTimeout(pending.timer)
        this.pending = null
        resolve(outcome)
      },
    }
    this.pending = pending
    pending.timer = this.timers.setTimeout(() => pending.finish('close'), this.timeoutMs)
    if (!this.ask()) pending.finish('close')
    return promise
  }

  /** `app:closeReady`: unsaved work is written. */
  ready(): void {
    this.pending?.finish('close')
  }

  /** `app:closeWaiting`: the user is being asked; no timeout until they answer. */
  waiting(): void {
    if (this.pending) this.timers.clearTimeout(this.pending.timer)
  }

  /** `app:closeCancelled`: keep the window open. */
  cancelled(): void {
    this.pending?.finish('cancel')
  }
}
