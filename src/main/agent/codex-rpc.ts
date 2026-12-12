import { codexAccessError } from './codex-errors'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { childEnvironment } from './discovery'

declare const __APP_VERSION__: string

export type Params = Record<string, unknown>
export interface CodexPeer {
  request(method: string, params: Params): Promise<Params>
  notify(method: string, params?: Params): void
  onEvent?: (method: string, params: Params) => void
  onRequest?: (method: string, params: Params) => Promise<unknown>
  closed: Promise<void>
  close(force?: boolean): void
}

export async function initialize(peer: CodexPeer, tools = false) {
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
  const result = await peer.request('initialize', {
    clientInfo: { name: 'foliage', title: 'Foliage', version },
    ...(tools ? { capabilities: { experimentalApi: true } } : {}),
  })
  if (typeof result.userAgent !== 'string') throw Error('Invalid Codex handshake')
  peer.notify('initialized')
  return result.userAgent.match(/\/(\d+\.\d+\.\d+)\b/)?.[1] ?? null
}

// One process per operation. Server request IDs are independent of ours.
// Never log stdout, stderr, account details or raw RPC errors.
export function openCodex(file: string, cwd = homedir(), overrides: string[] = [], env = childEnvironment()): CodexPeer {
  for (const key of Object.keys(env)) if (key.startsWith('FOLIAGE_')) delete env[key]
  const child = spawn(file, ['app-server', '--listen', 'stdio://', ...overrides], {
    cwd, windowsHide: true, env, stdio: ['pipe', 'pipe', 'ignore'],
  })
  let nextId = 0
  let closing = false
  let ended = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const pending = new Map<number, { resolve: (value: Params) => void; reject: (error: Error) => void }>()
  const write = (message: Params) => {
    if (!closing) child.stdin.write(JSON.stringify(message) + '\n')
  }
  const stop = () => {
    closing = true
    if (!ended && !child.killed && child.exitCode == null) child.kill('SIGKILL')
  }
  const peer: CodexPeer = {
    request(method, params) {
      if (closing) return Promise.reject(Error('Codex closed'))
      return new Promise((resolve, reject) => {
        const id = ++nextId
        pending.set(id, { resolve, reject })
        write({ id, method, params })
      })
    },
    notify: (method, params) => write({ method, params }),
    close(force) {
      if (force) return stop()
      if (closing) return
      closing = true
      timer = setTimeout(stop, 1500)
      child.stdin.end()
    },
    closed: new Promise<void>(resolve => {
      child.once('close', () => {
        closing = ended = true
        clearTimeout(timer)
        for (const call of pending.values()) call.reject(Error('Codex closed'))
        pending.clear()
        resolve()
      })
    }),
  }
  child.once('error', stop)
  child.stdin.on('error', stop)
  child.stdout.on('error', stop)
  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    if (closing) return
    buffer += chunk
    if (buffer.length > 8 * 1024 * 1024) return stop()
    let newline: number
    while (!closing && (newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      try {
        const { id, method, params, result, error } = JSON.parse(line)
        if (typeof method === 'string') {
          if (id == null) peer.onEvent?.(method, params ?? {})
          else {
            const deny = () => write({ id, error: { code: -32601, message: 'Unsupported request' } })
            if (!peer.onRequest) deny()
            else void peer.onRequest(method, params ?? {}).then(value => write({ id, result: value }), deny)
          }
        } else {
          const call = pending.get(id)
          if (!call) continue
          pending.delete(id)
          if (error || !result || typeof result !== 'object') call.reject(codexAccessError(error) ?? Error('Codex rejected ' + id))
          else call.resolve(result)
        }
      } catch { return stop() }
    }
  })
  return peer
}
