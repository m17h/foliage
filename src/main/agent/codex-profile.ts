import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Result } from '../../shared/project'
import { findCodex } from './codex-discovery'
import { initialize, openCodex, type CodexPeer } from './codex-rpc'
import { serverArgs } from './codex-session'

// Codex owns the sign-in and its storage. Use a stable, empty working folder
// per conversation so a game cannot contribute CLI config, hooks or instructions.
export function profileClient(root: string, file: string, project?: string, thread?: string) {
  const home = join(root, 'codex-home')
  const work = project && thread
    ? createHash('sha256').update(JSON.stringify([project, thread])).digest('hex')
    : 'account'
  const cwd = join(root, 'codex-work', work)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMPDIR|TEMP|TMP|LANG|LC_ALL)$/i.test(key)))
  return { cwd, peer: openCodex(file, cwd, serverArgs([]), { ...env, CODEX_HOME: home }) }
}

const cancelled = { ok: false as const, error: 'Sign-in cancelled.' }

export class CodexLogin {
  private pending?: Promise<Result<null>>
  private controller?: AbortController

  constructor(private open: (file: string) => CodexPeer, private browse: (url: string) => Promise<void>) {}

  start() {
    if (this.pending) return this.pending
    this.controller = new AbortController()
    return this.pending = this.login(this.controller.signal).finally(() => {
      this.pending = undefined
      this.controller = undefined
    })
  }

  async cancel() {
    this.controller?.abort()
    await this.pending
  }

  async signOut(): Promise<Result<null>> {
    if (this.pending) return { ok: false, error: 'Cancel sign-in first.' }
    let peer: CodexPeer | undefined
    const timer = setTimeout(() => peer?.close(true), 10_000)
    try {
      const file = await findCodex()
      if (!file) throw Error()
      peer = this.open(file)
      await initialize(peer)
      await peer.request('account/logout', {})
      return { ok: true, value: null }
    } catch {
      return { ok: false, error: 'Could not sign out of Codex. Check accounts and try again.' }
    } finally {
      clearTimeout(timer)
      peer?.close()
      await peer?.closed
    }
  }

  private async login(signal: AbortSignal): Promise<Result<null>> {
    let peer: CodexPeer | undefined
    let id: string | undefined
    let timedOut = false
    const stop = () => {
      if (id) void peer?.request('account/login/cancel', { loginId: id }).catch(() => undefined)
      peer?.close()
    }
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(() => { timedOut = true; stop() }, 180_000)
    try {
      const file = await findCodex()
      if (!file) return { ok: false, error: 'Install the Codex CLI first.' }
      if (signal.aborted || timedOut) return cancelled
      peer = this.open(file)
      await initialize(peer)
      // Completion can arrive before the start response. Only this login ID
      // can finish this attempt. Keep both the ID and URL in the main process.
      const early = new Map<string, boolean>()
      const completed = new Promise<boolean>(resolve => {
        peer!.onEvent = (method, params) => {
          if (method !== 'account/login/completed' || typeof params.loginId !== 'string') return
          if (!id) early.set(params.loginId, params.success === true)
          else if (id === params.loginId) resolve(params.success === true)
        }
      })
      const login = await peer.request('account/login/start', { type: 'chatgpt' })
      if (typeof login.loginId !== 'string' || !login.loginId || typeof login.authUrl !== 'string') throw Error()
      id = login.loginId
      const url = new URL(login.authUrl)
      if (!['https://auth.openai.com', 'https://chatgpt.com'].includes(url.origin) || url.username || url.password) throw Error()
      if (signal.aborted || timedOut) return cancelled
      if (!early.has(id)) await this.browse(url.href)
      const success = early.get(id) ?? await Promise.race([completed, peer.closed.then(() => false)])
      if (!success || signal.aborted || timedOut) throw Error()
      return { ok: true, value: null }
    } catch {
      if (signal.aborted) return cancelled
      return { ok: false, error: timedOut ? 'Sign-in expired. Try again.' : 'Could not sign in with ChatGPT. Update Codex and try again.' }
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      peer?.close()
      await peer?.closed
    }
  }
}
