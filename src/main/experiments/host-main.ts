/**
 * Host mode: this app runs as a hidden editor for the main Foliage (experiments/hosts.ts), started
 * with FOLIAGE_EDITOR_HOST=<pipe>. It is an ordinary Foliage that opens the folder it is given, so
 * the project service, the game, local engine methods and the editor are all right for that
 * folder with no change; it runs no Claude and is never seen. It answers on the pipe:
 *
 *   open { path }      the page opens the project (host:command), saving the one it had
 *   close / flush      the page saves (and closes)
 *   engine { method, params, op, timeoutMs }   an engine call, stamped like the main window's
 *   cancel { id }      a stopped turn: the call is dropped
 *   writes { turn }    files this editor wrote for a reply (the reply's undo)
 *   stats              memory in MB
 *   quit               saves and quits; so does losing the pipe (the main app is gone)
 */
import { app, type BrowserWindow } from 'electron'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import type { HostReply } from '../../shared/experiments/types'
import type { EngineRpcMethod, EngineRpcParams } from '../../shared/engine-rpc'
import { emit, listen } from '../context'
import { invokeEngine } from '../engine-rpc'
import { editorWritesSince } from '../project/editor-writes'

export const hostAddress = (): string | null => process.env.FOLIAGE_EDITOR_HOST || null

/** Before the app is ready: its own Chromium profile, and drawing at full speed while never shown. */
export function prepareHostApp(): void {
  const index = Number(process.env.FOLIAGE_HOST_INDEX) || 0
  app.setPath('sessionData', join(app.getPath('userData'), 'experiments', `.host-profile-${index}`))
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

/** The window is there, off-screen and never focused. */
export function hideHostWindow(window: BrowserWindow): void {
  window.setSkipTaskbar(true)
  window.setFocusable(false)
  window.webContents.setBackgroundThrottling(false)
  window.setPosition(-32000, -32000)
  window.showInactive()
}

/** Talks to the main app over the pipe until it goes. */
export function runHost(address: string): void {
  let nextCommand = 1
  const commands = new Map<number, (reply: HostReply) => void>()
  const calls = new Map<number, AbortController>()
  let pageReady!: () => void
  const ready = new Promise<void>((resolve) => { pageReady = resolve })
  listen('host:reply', (reply) => {
    if (!reply || typeof reply.id !== 'number') return
    // id 0: the page is up and listens for commands.
    if (reply.id === 0) return pageReady()
    commands.get(reply.id)?.(reply)
    commands.delete(reply.id)
  })
  const page = (command: { type: 'open'; path: string } | { type: 'close' } | { type: 'flush' }) => new Promise<HostReply>((resolve) => {
    const id = nextCommand++
    commands.set(id, resolve)
    if (!emit('host:command', { id, ...command })) {
      commands.delete(id)
      resolve({ id, ok: false, error: 'The hidden editor has no page.' })
    }
  })

  void ready.then(() => connectMain(address, page, calls))
}

function connectMain(address: string, page: (command: { type: 'open'; path: string } | { type: 'close' } | { type: 'flush' }) => Promise<HostReply>, calls: Map<number, AbortController>): void {
  const socket: Socket = connect(address)
  socket.setEncoding('utf8')
  const answer = (id: number, ok: boolean, value?: unknown, error?: string) => {
    try { socket.write(`${JSON.stringify({ id, ok, ...(ok ? { value } : { error }) })}\n`) } catch { /* the main app is gone */ }
  }
  const handle = async (message: Record<string, unknown>) => {
    const id = Number(message.id)
    switch (message.type) {
      case 'open':
      case 'close':
      case 'flush': {
        const reply = await page(message.type === 'open' ? { type: 'open', path: String(message.path) } : { type: message.type })
        answer(id, reply.ok, null, reply.error)
        return
      }
      case 'engine': {
        const abort = new AbortController()
        calls.set(id, abort)
        const op = message.op as { id?: string; turn?: string } | undefined
        try {
          const value = await invokeEngine(message.method as EngineRpcMethod, message.params as EngineRpcParams<EngineRpcMethod>, {
            ...(op?.turn ? { turn: op.turn, ...(op.id ? { action: op.id } : {}) } : {}),
            ...(typeof message.timeoutMs === 'number' ? { timeoutMs: message.timeoutMs } : {}),
            signal: abort.signal,
          })
          answer(id, true, value)
        } catch (error) {
          answer(id, false, undefined, error instanceof Error ? error.message : String(error))
        } finally { calls.delete(id) }
        return
      }
      case 'cancel':
        calls.get(id)?.abort()
        return
      case 'writes':
        answer(id, true, editorWritesSince(0).filter((w) => w.origin?.reply === message.turn).map((w) => w.path))
        return
      case 'stats': {
        // Its own memory (private where the system says, else the working set): what it adds to the machine.
        const bytes = app.getAppMetrics().reduce((sum, m) => sum + (m.memory?.privateBytes ?? m.memory?.workingSetSize ?? 0), 0)
        answer(id, true, Math.round(bytes / 1024))
        return
      }
      case 'quit':
        app.quit()
        return
    }
  }
  let buffer = ''
  socket.on('connect', () => socket.write(`${JSON.stringify({ ready: true })}\n`))
  socket.on('data', (chunk: string) => {
    buffer += chunk
    for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line) continue
      try { void handle(JSON.parse(line) as Record<string, unknown>) } catch { /* not ours */ }
    }
  })
  // The main app is gone: save and quit.
  socket.on('close', () => app.quit())
  socket.on('error', () => app.quit())
}
