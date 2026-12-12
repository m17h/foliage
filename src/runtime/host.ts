/**
 * Messaging with the editor that hosts the game page (`window.parent`).
 * Exports have no editor connection, even inside a site's iframe.
 */
import {
  GAME_CHANNEL,
  type ErrorOrigin,
  type GameEnvelope,
  type GameMessage,
  type HostMessage,
  type LogLevel,
} from '@shared/play'

const MAX_TEXT = 8000
/** Log messages sent per second before further ones are dropped (and counted). */
const LOG_BUDGET_PER_SECOND = 120

export class Host {
  private readonly parent: Window | null
  private dropped = 0
  private windowStart = 0
  private sentInWindow = 0

  constructor(private readonly win: Window | null) {
    this.parent = win && win.parent !== win ? win.parent : null
  }

  /** True when an editor hosts this page. */
  get connected(): boolean {
    return this.parent !== null
  }

  post(message: GameMessage): void {
    if (!this.parent) return
    const envelope: GameEnvelope<GameMessage> = { channel: GAME_CHANNEL, message }
    try {
      this.parent.postMessage(envelope, '*')
    } catch {
      // Unclonable payloads are a bug in the runtime; never let them break the game.
    }
  }

  /**
   * Sends a log message unless the per-second budget is used up. Text and
   * stack may be functions so dropped messages cost nothing to format.
   */
  log(level: LogLevel, text: string | (() => string), stack?: string | (() => string | undefined)): void {
    const now = performance.now()
    if (now - this.windowStart >= 1000) {
      if (this.dropped > 0) {
        const count = this.dropped
        this.dropped = 0
        this.post({ type: 'log', level: 'warn', text: `${count} more console message${count === 1 ? ' was' : 's were'} dropped (more than ${LOG_BUDGET_PER_SECOND} per second).` })
      }
      this.windowStart = now
      this.sentInWindow = 0
    }
    if (this.sentInWindow >= LOG_BUDGET_PER_SECOND) {
      this.dropped++
      return
    }
    this.sentInWindow++
    const body = typeof text === 'function' ? text() : text
    const trace = typeof stack === 'function' ? stack() : stack
    this.post({ type: 'log', level, text: clip(body), ...(trace ? { stack: clip(trace) } : {}) })
  }

  error(message: string, stack?: string, origin?: ErrorOrigin, fatal?: boolean): void {
    this.post({
      type: 'error',
      message: clip(message),
      ...(stack ? { stack: clip(stack) } : {}),
      ...(origin ? { origin } : {}),
      ...(fatal ? { fatal: true } : {}),
    })
  }

  /** Calls `handler` for each valid message from the hosting editor. */
  listen(handler: (message: HostMessage) => void): () => void {
    const win = this.win
    if (!win || !this.parent) return () => {}
    const onMessage = (event: MessageEvent) => {
      if (!this.parent || event.source !== this.parent) return
      const data = event.data as GameEnvelope<HostMessage> | null
      if (!data || typeof data !== 'object' || data.channel !== GAME_CHANNEL) return
      const message = data.message
      if (!message || typeof message !== 'object' || typeof (message as { type?: unknown }).type !== 'string') return
      handler(message)
    }
    win.addEventListener('message', onMessage)
    return () => win.removeEventListener('message', onMessage)
  }
}

function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}… (${text.length - MAX_TEXT} more characters)` : text
}

// --- formatting ------------------------------------------------------------------------------

/** Readable text for console arguments, safe for cycles and big three.js objects. */
export function formatArgs(args: readonly unknown[]): string {
  return args.map((arg) => (typeof arg === 'string' ? arg : formatValue(arg, 0))).join(' ')
}

export function formatValue(value: unknown, depth: number): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'string':
      return depth === 0 ? value : JSON.stringify(value)
    case 'number':
    case 'boolean':
    case 'bigint':
    case 'symbol':
      return String(value)
    case 'undefined':
      return 'undefined'
    case 'function':
      return `[function ${(value as { name?: string }).name || 'anonymous'}]`
  }
  if (value instanceof Error) return value.stack && depth === 0 ? `${value.name}: ${value.message}` : `${value.name}: ${value.message}`
  const obj = value as Record<string, unknown>
  // Vectors, quaternions and colors print compactly.
  if (typeof obj.x === 'number' && typeof obj.y === 'number') {
    const name = obj.constructor?.name && obj.constructor.name !== 'Object' ? obj.constructor.name : ''
    const parts = [obj.x, obj.y, obj.z, obj.w].filter((n) => typeof n === 'number') as number[]
    return `${name}(${parts.map((n) => +n.toFixed(4)).join(', ')})`
  }
  if (typeof (obj as { toJSON?: unknown }).toJSON === 'function' && obj.constructor?.name !== 'Object') {
    try {
      const json = (obj as { toJSON(): unknown }).toJSON()
      if (typeof json === 'string') return json
    } catch {
      // fall through
    }
  }
  if (depth >= 3) return Array.isArray(value) ? `[Array(${value.length})]` : `{…}`
  if (Array.isArray(value)) {
    const items = value.slice(0, 20).map((item) => formatValue(item, depth + 1))
    if (value.length > 20) items.push(`… ${value.length - 20} more`)
    return `[${items.join(', ')}]`
  }
  const ctor = obj.constructor?.name
  if (ctor && ctor !== 'Object' && depth > 0) return `${ctor} {…}`
  const keys = Object.keys(obj)
  const parts = keys.slice(0, 20).map((key) => {
    let item: unknown
    try {
      item = obj[key]
    } catch {
      item = '[unreadable]'
    }
    return `${key}: ${formatValue(item, depth + 1)}`
  })
  if (keys.length > 20) parts.push(`… ${keys.length - 20} more`)
  return `${ctor && ctor !== 'Object' ? `${ctor} ` : ''}{ ${parts.join(', ')} }`
}

export function errorParts(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack }
  return { message: formatValue(error, 0) }
}

/**
 * Forwards console output to the host while still printing it. Returns a
 * function that restores the original console methods.
 */
export function forwardConsole(host: Host): () => void {
  const levels: LogLevel[] = ['debug', 'log', 'info', 'warn', 'error']
  const originals = new Map<LogLevel, (...args: unknown[]) => void>()
  let inside = false
  for (const level of levels) {
    const original = console[level].bind(console) as (...args: unknown[]) => void
    originals.set(level, original)
    console[level] = (...args: unknown[]) => {
      original(...args)
      if (inside) return
      inside = true
      try {
        const error = args.find((a) => a instanceof Error) as Error | undefined
        // The call site's stack lets the editor show the project file and line of every console line.
        const site = error ? undefined : new Error()
        host.log(
          level,
          () => formatArgs(args),
          () => error?.stack ?? site?.stack,
        )
      } catch {
        // Formatting must never break the caller.
      } finally {
        inside = false
      }
    }
  }
  return () => {
    for (const [level, original] of originals) console[level] = original
  }
}
