import { spawn, type ChildProcess } from 'node:child_process'
import type { AgentProviderStatus } from '../../shared/agent'
import type { Result } from '../../shared/project'
import { childEnvironment, findNode } from './discovery'
import { CLAUDE_CODE_UPDATE } from './mapping'

/**
 * Signs in to Claude Code from Foliage, with Claude Code's own browser sign-in (`claude auth login`).
 * Claude Code opens claude.ai, finishes the sign-in itself and keeps it; Foliage never sees the account.
 * The sign-in page's address stays in the main process (for "Open the page again"). When the browser
 * cannot hand the sign-in back by itself, claude.ai shows a code: it goes straight to Claude Code's prompt.
 */
export interface ClaudeLoginDependencies {
  /** The installation to sign in to (null: not installed). */
  executable(): Promise<string | null>
  /** Checks again after the sign-in: true when Claude Code now says it is signed in. */
  confirm(): Promise<AgentProviderStatus>
  /** A reply is running: signing in now could disturb it. */
  busy(): boolean
  browse(url: string): Promise<void>
  /** Starts a program; tests replace it. */
  start?(file: string, args: string[]): ChildProcess
}

/** How long a sign-in may wait for the browser. */
export const CLAUDE_LOGIN_MS = 10 * 60_000
const SIGN_IN_PAGE = /https:\/\/[^\s"'<>]+/g
const TRUSTED = new Set(['claude.ai', 'claude.com', 'platform.claude.com', 'console.anthropic.com', 'www.anthropic.com', 'anthropic.com'])
const cancelled = { ok: false as const, error: 'Sign-in cancelled.' }

function signInPage(text: string): string | null {
  for (const [match] of text.matchAll(SIGN_IN_PAGE)) {
    try {
      const url = new URL(match)
      if (url.protocol === 'https:' && TRUSTED.has(url.hostname) && !url.username && !url.password) return url.href
    } catch { /* not an address */ }
  }
  return null
}

export class ClaudeLogin {
  private pending?: Promise<Result<null>>
  private child?: ChildProcess
  private url: string | null = null
  private stopped = false

  constructor(private deps: ClaudeLoginDependencies) {}

  /** Resolves when the sign-in is over: signed in, cancelled, expired or failed. */
  start(): Promise<Result<null>> {
    if (this.pending) return this.pending
    if (this.deps.busy()) return Promise.resolve({ ok: false, error: 'Wait for the AI to finish its reply, then sign in.' })
    this.stopped = false
    this.url = null
    return this.pending = this.login().finally(() => {
      this.pending = undefined
      this.child = undefined
      this.url = null
    })
  }

  /** Opens the sign-in page again (the browser did not open, or was closed). */
  async open(): Promise<boolean> {
    if (!this.pending || !this.url) return false
    await this.deps.browse(this.url)
    return true
  }

  /** The code claude.ai shows when it cannot hand the sign-in back to Claude Code by itself. */
  code(text: unknown): Result<null> {
    const code = typeof text === 'string' ? text.trim() : ''
    if (!code || code.length > 4000 || /[\r\n\0]/.test(code)) return { ok: false, error: 'Paste the code from the sign-in page.' }
    const stdin = this.child?.stdin
    if (!this.pending || !stdin || stdin.destroyed) return { ok: false, error: 'Start signing in first.' }
    stdin.write(`${code}\n`)
    return { ok: true, value: null }
  }

  async cancel(): Promise<void> {
    if (!this.pending) return
    this.stopped = true
    this.child?.kill()
    await this.pending
  }

  private async login(): Promise<Result<null>> {
    const file = await this.deps.executable().catch(() => null)
    if (!file) return { ok: false, error: 'Install Claude Code first, then check again.' }
    if (this.stopped) return cancelled
    const args = ['auth', 'login', '--claudeai']
    let child: ChildProcess
    try {
      const js = /\.[cm]?js$/i.test(file)
      const [program, all] = js ? [await findNode(), [file, ...args]] : [file, args]
      if (this.stopped) return cancelled
      child = this.deps.start ? this.deps.start(program, all) : spawn(program, all, { env: childEnvironment(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch {
      return { ok: false, error: 'Claude Code could not start its sign-in. Check accounts and try again.' }
    }
    this.child = child
    // Only what is needed: the page's address and whether Claude Code knows the command. Never logged or returned.
    let said = ''
    const read = (chunk: Buffer | string) => {
      if (said.length < 64 * 1024) said += String(chunk)
      this.url ??= signInPage(said)
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
    child.stdin?.on('error', () => undefined)
    let expired = false
    const timer = setTimeout(() => { expired = true; child.kill() }, CLAUDE_LOGIN_MS)
    const code = await new Promise<number | null>((resolve) => {
      child.once('error', () => resolve(null))
      child.once('close', (exit) => resolve(exit))
    })
    clearTimeout(timer)
    if (this.stopped) return cancelled
    if (expired) return { ok: false, error: 'Sign-in expired. Try again.' }
    if (code !== 0) {
      // A Claude Code from before `claude auth login`.
      if (/unknown (?:command|option)|unrecognized|did you mean/i.test(said)) return { ok: false, error: CLAUDE_CODE_UPDATE }
      return { ok: false, error: 'Sign-in did not finish. Try again.' }
    }
    const status = await this.deps.confirm().catch(() => null)
    return status?.authenticated === true ? { ok: true, value: null }
      : { ok: false, error: 'Claude Code did not confirm the sign-in. Try again.' }
  }
}
