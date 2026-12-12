/**
 * Editor hosts: every project folder a conversation works in has exactly one live editor, the
 * main window when it shows that folder, otherwise a hidden editor host process (a second Foliage
 * started with FOLIAGE_EDITOR_HOST, host-main.ts). Engine calls carry their folder and are sent
 * where it is open (engine-rpc.ts asks `route`); two editors never have the same folder.
 *
 * Hosts start when a reply begins in a folder not in view, open it, and quit after IDLE_MS
 * without work. Switching what the window shows: `release` (the host that has the folder saves
 * and lets it go; calls for the folders on the move wait), then the window opens it and says
 * `shown`. See docs/design/2026-12-10-experiments.md.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { ROUTED_TO_WINDOW, type EngineCallOptions } from '../engine-rpc'
import { samePath } from './registry'

/** At most this many hidden editors; another folder waits until one is free. */
export const MAX_HOSTS = 3
/** A host with nothing to do for this long quits (it takes most of a second editor's memory; starting one again takes seconds). */
const IDLE_MS = 2 * 60_000
/** Starting the app and opening a game (the first time takes longest). */
const START_MS = 90_000
const OPEN_MS = 120_000
/** A move of the window from one folder to another never holds calls longer than this. */
const MOVE_MS = 60_000

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }

export interface HostDependencies {
  /** The folder the main window shows now (null: none). */
  shownDir(): string | null
  /** A reply works in this folder (its host stays). */
  working(dir: string): boolean
  /** Where the hosts' own profiles and logs go. */
  dataDir(): string
  /** The command line that starts this app again (process.execPath and its arguments). */
  command(): { file: string; args: string[]; env: NodeJS.ProcessEnv }
  /** A host started or stopped (the panel shows them). */
  changed(): void
}

class HostProcess {
  dir: string | null = null
  /** Claimed synchronously, before the process starts or an old folder closes. */
  reserved: string | null = null
  /** Engine calls and opens in progress (it is never idle meanwhile). */
  calls = 0
  lastUsed = Date.now()
  readonly started: Promise<void>
  private child: ChildProcess | null = null
  private server: Server | null = null
  private socket: Socket | null = null
  private log: WriteStream | null = null
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  private gone = false
  /** Queue of open/close work: one at a time. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(readonly index: number, private readonly deps: HostDependencies, private readonly onExit: (host: HostProcess) => void) {
    this.started = this.start()
    this.started.catch(() => this.stop())
  }

  get pid(): number { return this.child?.pid ?? 0 }
  get alive(): boolean { return !this.gone }

  private async start(): Promise<void> {
    const address = process.platform === 'win32'
      ? `\\\\.\\pipe\\foliage-host-${process.pid}-${this.index}-${randomBytes(4).toString('hex')}`
      : join(tmpdir(), `foliage-host-${process.pid}-${this.index}-${randomBytes(4).toString('hex')}.sock`)
    let connected!: () => void
    const ready = new Promise<void>((resolve) => { connected = resolve })
    this.server = createServer((socket) => {
      if (this.socket) { socket.destroy(); return }
      this.socket = socket
      socket.setEncoding('utf8')
      let buffer = ''
      socket.on('data', (chunk: string) => {
        buffer += chunk
        for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
          const line = buffer.slice(0, nl).trim()
          buffer = buffer.slice(nl + 1)
          if (!line) continue
          let message: { ready?: boolean; id?: number; ok?: boolean; error?: string; value?: unknown }
          try { message = JSON.parse(line) } catch { continue }
          if (message.ready) connected()
          else if (typeof message.id === 'number') {
            const entry = this.pending.get(message.id)
            if (!entry) continue
            this.pending.delete(message.id)
            clearTimeout(entry.timer)
            if (message.ok) entry.resolve(message.value)
            else entry.reject(new Error(message.error ?? 'The hidden editor could not do it.'))
          }
        }
      })
      socket.on('error', () => undefined)
      socket.on('close', () => this.stop())
    })
    await new Promise<void>((resolve, reject) => this.server!.listen(address, resolve).once('error', reject))
    const { file, args, env } = this.deps.command()
    const dir = this.deps.dataDir()
    await mkdir(dir, { recursive: true }).catch(() => undefined)
    this.log = createWriteStream(join(dir, `.host-${this.index}.log`))
    this.log.on('error', () => undefined)
    this.child = spawn(file, args, { env: { ...env, FOLIAGE_EDITOR_HOST: address, FOLIAGE_HOST_INDEX: String(this.index) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.child.stdout?.pipe(this.log, { end: false })
    this.child.stderr?.pipe(this.log, { end: false })
    this.child.once('exit', () => this.stop())
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([ready, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The hidden editor did not start in time.')), START_MS) })])
    } finally { clearTimeout(timer) }
    if (this.gone) throw new Error('The hidden editor stopped while starting.')
  }

  /** One request to the host; rejects when it times out or the host goes away. */
  request<T = unknown>(message: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    if (this.gone || !this.socket) return Promise.reject(new Error('The hidden editor is not running.'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(id)) return
        clearTimeout(timer)
        this.write({ type: 'cancel', id })
        reject(new Error('The turn was stopped.'))
      }
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return
        signal?.removeEventListener('abort', onAbort)
        this.write({ type: 'cancel', id })
        reject(new Error('The hidden editor did not answer in time.'))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (v) => { signal?.removeEventListener('abort', onAbort); resolve(v as T) },
        reject: (e) => { signal?.removeEventListener('abort', onAbort); reject(e) },
        timer,
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      this.write({ ...message, id })
    })
  }

  private write(message: Record<string, unknown>): void {
    try { this.socket?.write(`${JSON.stringify(message)}\n`) } catch { /* gone: its calls fail with it */ }
  }

  /** Opens a folder (after letting the one it has go). */
  open(dir: string): Promise<void> {
    return this.serial(async () => {
      await this.started
      if (this.dir && samePath(this.dir, dir)) return
      // Reassignment is one queued operation. Do not open a second folder
      // if saving and closing the previous one failed.
      if (this.dir) await this.request({ type: 'close' }, OPEN_MS)
      this.dir = dir
      try { await this.request({ type: 'open', path: dir }, OPEN_MS) } catch (error) {
        this.dir = null
        throw error
      }
    })
  }

  /** Saves and closes the folder it has. */
  close(): Promise<void> {
    return this.serial(async () => {
      if (!this.dir) return
      await this.request({ type: 'close' }, OPEN_MS).catch(() => undefined)
      this.dir = null
    })
  }

  flush(): Promise<void> {
    return this.serial(async () => { if (this.dir) await this.request({ type: 'flush' }, 60_000) })
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => undefined)
    return result
  }

  /** Asks it to save and quit; ended anyway if it does not. */
  quit(): void {
    if (this.gone) return
    this.write({ type: 'quit' })
    const child = this.child
    setTimeout(() => { if (child && child.exitCode === null) child.kill() }, 15_000).unref()
  }

  stop(): void {
    if (this.gone) return
    this.gone = true
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(new Error('The hidden editor stopped.'))
    }
    this.pending.clear()
    this.socket?.destroy()
    this.server?.close()
    if (this.child && this.child.exitCode === null) this.child.kill()
    this.log?.end()
    this.dir = null
    this.onExit(this)
  }
}

export class EditorHosts {
  private readonly hosts: HostProcess[] = []
  /** Folders on their way into or out of the window: their calls wait (by folder). */
  private moving: { dirs: string[]; done: Promise<void>; finish: () => void; timer: NodeJS.Timeout } | null = null
  private timer: NodeJS.Timeout | null = null
  /** Called with a host's folder before it opens one (the window must not have it). */
  private nextIndex = 1

  constructor(private readonly deps: HostDependencies) {}

  private hostOf(dir: string): HostProcess | undefined {
    return this.hosts.find((h) => {
      const folder = h.reserved ?? h.dir
      return h.alive && folder && samePath(folder, dir)
    })
  }

  private isMoving(dir: string): boolean {
    return !!this.moving?.dirs.some((d) => samePath(d, dir))
  }

  /**
   * Where an engine call for `dir` goes: null for the main window (it shows the folder), or the
   * call's promise when a host takes it (started and opened as needed). Waits while the folder moves.
   */
  route(dir: string, send: (host: { request: HostProcess['request'] }) => Promise<unknown>): Promise<unknown> | null {
    const shown = this.deps.shownDir()
    if (!this.isMoving(dir) && shown && samePath(shown, dir)) return null
    return (async () => {
      while (this.moving && this.isMoving(dir)) await this.moving.done
      const now = this.deps.shownDir()
      if (now && samePath(now, dir)) return ROUTED_TO_WINDOW
      return this.withHost(dir, send)
    })()
  }

  /** Calls for the same folder share its opening editor. A different folder
   * cannot reuse that editor until every waiting call has finished. */
  private async withHost(dir: string, send?: (host: HostProcess) => Promise<unknown>): Promise<unknown> {
    const known = this.hostOf(dir)
    let host = known ?? this.hosts.find((h) => h.alive && !h.dir && h.calls === 0)
      ?? this.hosts.filter((h) => h.alive && h.calls === 0 && h.dir && !this.deps.working(h.dir)).sort((a, b) => a.lastUsed - b.lastUsed)[0]
    if (!host) {
      if (this.hosts.filter((h) => h.alive).length >= MAX_HOSTS) throw new Error(`${MAX_HOSTS} experiments are being worked on already. Wait for one to finish, then try again.`)
      host = new HostProcess(this.nextIndex++, this.deps, (gone) => this.forget(gone))
      this.hosts.push(host)
      this.tick()
    }
    host.reserved = dir
    host.calls++
    try {
      const opened = host.open(dir)
      if (!known) this.deps.changed()
      await opened
      if (!known) this.deps.changed()
      return await send?.(host)
    } finally {
      if (--host.calls === 0) host.reserved = null
      host.lastUsed = Date.now()
    }
  }

  /** A reply starts in `dir`: its host gets ready while Claude thinks. */
  prepare(dir: string): void {
    const shown = this.deps.shownDir()
    if (shown && samePath(shown, dir)) return
    void this.withHost(dir).catch(() => undefined)
  }

  /**
   * The window is about to show `dir` (and leave the one it shows): calls for both wait, and the
   * host that has `dir` saves and lets it go.
   */
  async release(dir: string): Promise<void> {
    const leaving = this.deps.shownDir()
    this.moving?.finish()
    let finish!: () => void
    const done = new Promise<void>((resolve) => { finish = resolve })
    const timer = setTimeout(() => this.shown(), MOVE_MS)
    this.moving = { dirs: [dir, ...(leaving ? [leaving] : [])], done, finish, timer }
    const host = this.hostOf(dir)
    if (host) await host.close()
    this.deps.changed()
  }

  /** The window shows `dir` now (or nothing): waiting calls go on. */
  shown(_dir?: string | null): void {
    const moving = this.moving
    this.moving = null
    if (!moving) return
    clearTimeout(moving.timer)
    moving.finish()
  }

  async flush(dir: string): Promise<void> {
    await this.hostOf(dir)?.flush()
  }

  /** Files the hosts wrote for a reply. */
  async replyWrites(turnId: string): Promise<string[]> {
    const lists = await Promise.all(this.hosts.filter((h) => h.alive && h.dir).map((h) => h.request<string[]>({ type: 'writes', turn: turnId }, 10_000).catch(() => [])))
    return [...new Set(lists.flat().filter((p): p is string => typeof p === 'string'))]
  }

  async list(): Promise<{ dir: string; pid: number; memoryMB: number; busy: boolean }[]> {
    return Promise.all(this.hosts.filter((h) => h.alive).map(async (h) => ({
      dir: h.dir ?? '', pid: h.pid, busy: h.calls > 0 || (!!h.dir && this.deps.working(h.dir)),
      memoryMB: await h.request<number>({ type: 'stats' }, 5000).catch(() => 0),
    })))
  }

  /** The host of a folder that is going away (an experiment thrown away) quits. */
  async forgetDir(dir: string): Promise<void> {
    const host = this.hostOf(dir)
    if (!host) return
    await host.close()
    host.quit()
  }

  private forget(host: HostProcess): void {
    const index = this.hosts.indexOf(host)
    if (index >= 0) this.hosts.splice(index, 1)
    this.deps.changed()
  }

  /** Quits hosts with nothing to do. */
  private tick(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      for (const host of [...this.hosts]) {
        if (!host.alive || host.calls > 0 || Date.now() - host.lastUsed < IDLE_MS) continue
        if (host.dir && this.deps.working(host.dir)) continue
        void host.close().finally(() => host.quit())
      }
      if (!this.hosts.length && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
    }, 30_000)
    this.timer.unref()
  }

  /** The app quits: every host saves and quits with it. */
  async shutdown(): Promise<void> {
    await Promise.allSettled(this.hosts.map((h) => h.close()))
    for (const host of [...this.hosts]) host.quit()
  }
}

/** The engine call a host runs for the main process. */
export function hostEngineMessage(method: string, params: unknown, options: EngineCallOptions): Record<string, unknown> {
  return { type: 'engine', method, params, ...(options.turn ? { op: { id: options.action, turn: options.turn } } : {}), ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) }
}
