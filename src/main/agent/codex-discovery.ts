import { constants } from 'node:fs'
import { access, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import type { AgentProviderStatus } from '../../shared/agent'
import { initialize, openCodex } from './codex-rpc'

// Launch the native program directly. Windows .cmd shims require a shell and
// an npm wrapper could leave its app-server child running after a timeout.
export async function findCodex(): Promise<string | null> {
  const home = homedir()
  const win = process.platform === 'win32'
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter),
    join(home, '.local', 'bin'),
    ...(win ? [
      join(process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Programs', 'OpenAI', 'Codex', 'bin'),
      join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm'),
    ] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', join(home, '.npm-global', 'bin')]),
  ]
  const exe = win ? 'codex.exe' : 'codex'
  for (const dir of new Set(dirs.map(d => d.replace(/^"|"$/g, '')).filter(isAbsolute))) {
    const path = join(dir, exe)
    let root: string
    try {
      await access(path, win ? constants.F_OK : constants.X_OK)
      const file = await realpath(path)
      if (!file.endsWith('/bin/codex.js')) return file
      root = dirname(dirname(file))
    } catch {
      if (!win) continue
      try { await access(join(dir, 'codex.cmd')) } catch { continue }
      root = join(dir, 'node_modules', '@openai', 'codex')
    }
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
    const target = arch + (win ? '-pc-windows-msvc' : process.platform === 'darwin' ? '-apple-darwin' : '-unknown-linux-musl')
    const pkg = `codex-${process.platform}-${process.arch}`
    for (const base of [join(root, 'node_modules', '@openai', pkg), join(dirname(root), pkg), root]) {
      for (const folder of ['bin', 'codex']) {
        const file = join(base, 'vendor', target, folder, exe)
        try {
          await access(file, win ? constants.F_OK : constants.X_OK)
          return await realpath(file)
        } catch { /* another packaging layout */ }
      }
    }
  }
  return null
}

const empty = (): AgentProviderStatus => ({
  id: 'codex', label: 'Codex', supported: false, installed: false, authenticated: null,
  executablePath: null, version: null, problem: null, models: [],
})

type Result = Pick<AgentProviderStatus, 'authenticated' | 'problem' | 'version'>
const failed: Result = {
  authenticated: null, version: null, problem: 'Could not check Codex. Update the Codex CLI and try again.',
}

export function codexAccount(result: unknown): Result {
  if (!result || typeof result !== 'object' || !('account' in result)) return failed
  const info = result.account
  if (info === null) return { ...failed, authenticated: false, problem: 'Run codex login in a terminal and choose ChatGPT.' }
  if (typeof info !== 'object' || !('type' in info)) return failed
  if (info.type === 'apiKey') return { ...failed, authenticated: false,
    problem: 'Codex is using an API key. For subscription access, run codex login and choose ChatGPT.' }
  if (info.type !== 'chatgpt' || !('requiresOpenaiAuth' in result) || result.requiresOpenaiAuth !== true) {
    return { ...failed, problem: 'This Codex configuration does not confirm ChatGPT subscription access.' }
  }
  return { ...failed, authenticated: true, problem: null }
}

// One short-lived stdio session, no project or turn. Never forward raw CLI
// output, errors, email, plan details or account identifiers to the editor.
export async function readCodexAccount(file: string, signal: AbortSignal): Promise<Result> {
  if (signal.aborted) return failed
  const peer = openCodex(file)
  const stop = () => peer.close(true)
  const timer = setTimeout(stop, 8000)
  signal.addEventListener('abort', stop, { once: true })
  try {
    const version = await initialize(peer)
    const result = await peer.request('account/read', { refreshToken: false })
    return { ...codexAccount(result), version }
  } catch {
    return failed
  } finally {
    peer.close()
    await peer.closed
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

export class CodexDiscovery {
  private last = empty()
  private pending?: Promise<AgentProviderStatus>
  private readonly abort = new AbortController()

  // Opening the editor or refreshing Claude alone must never launch Codex.
  status(check = false): Promise<AgentProviderStatus> {
    if (!check) return Promise.resolve(this.last)
    return this.pending ??= this.inspect().catch(() => ({ ...empty(), ...failed }))
      .then(result => this.last = result).finally(() => { this.pending = undefined })
  }

  async shutdown(): Promise<void> {
    this.abort.abort()
    await this.pending
  }

  private async inspect(): Promise<AgentProviderStatus> {
    const file = await findCodex()
    if (!file) return { ...empty(), problem: 'Install the Codex CLI, then run codex login in a terminal.' }
    const status = await readCodexAccount(file, this.abort.signal)
    return { ...empty(), ...status, installed: true, executablePath: file }
  }
}
