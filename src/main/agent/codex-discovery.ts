import { constants } from 'node:fs'
import { access, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { AGENT_EFFORTS, type AgentProviderStatus, type AgentModelOption } from '../../shared/agent'
import { initialize, openCodex, type CodexPeer } from './codex-rpc'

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
  id: 'codex', label: 'Codex', supported: true, installed: false, authenticated: null,
  executablePath: null, version: null, problem: null, models: [],
})

type Result = Pick<AgentProviderStatus, 'authenticated' | 'problem' | 'version'>
const failed: Result = {
  authenticated: null, version: null, problem: 'Could not check Codex. Update the Codex CLI and try again.',
}

export function codexAccount(result: unknown): Result {
  if (!result || typeof result !== 'object' || !('account' in result)) return failed
  const info = result.account
  if (info === null) return { ...failed, authenticated: false, problem: 'Sign in with your ChatGPT account to use Codex.' }
  if (typeof info !== 'object' || !('type' in info)) return failed
  if (info.type === 'apiKey') return { ...failed, authenticated: false,
    problem: 'Codex is using an API key. Sign in with ChatGPT for subscription access.' }
  if (info.type !== 'chatgpt' || !('requiresOpenaiAuth' in result) || result.requiresOpenaiAuth !== true) {
    return { ...failed, problem: 'This Codex configuration does not confirm ChatGPT subscription access.' }
  }
  return { ...failed, authenticated: true, problem: null }
}

// One short-lived stdio session, no project or turn. Never forward raw CLI
// output, errors, email, plan details or account identifiers to the editor.
async function listModels(peer: CodexPeer): Promise<AgentModelOption[]> {
  const { data } = await peer.request('model/list', { includeHidden: false, limit: 100 })
  if (!Array.isArray(data)) return []
  const options: AgentModelOption[] = []
  for (const model of data) {
    if (model?.hidden || typeof model?.model !== 'string' || !model.model) continue
    const levels = Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts : []
    const efforts = AGENT_EFFORTS.filter(e => levels.some((level: { reasoningEffort?: string }) => level?.reasoningEffort === e))
    const entry = { id: model.model, label: model.displayName || model.model, description: model.description || null, efforts: efforts.length ? efforts : null }
    options.push(entry)
    if (model.isDefault) options.unshift({ ...entry, id: 'default' })
  }
  return options
}

type OpenClient = (file: string) => CodexPeer

export async function readCodexAccount(file: string, signal: AbortSignal, open?: OpenClient): Promise<Result & { models?: AgentModelOption[] }> {
  if (signal.aborted) return failed
  const peer = (open ?? openCodex)(file)
  const stop = () => peer.close(true)
  const timer = setTimeout(stop, 8000)
  signal.addEventListener('abort', stop, { once: true })
  try {
    const version = await initialize(peer)
    const result = await peer.request('account/read', { refreshToken: false })
    const account = codexAccount(result)
    if (open && result.account === null) account.problem = null
    const models = open && account.authenticated ? await listModels(peer).catch(() => []) : []
    return { ...account, version, models }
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
  constructor(private open?: OpenClient) {}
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
    if (!file) return { ...empty(), problem: 'Install the Codex CLI, then check accounts again.' }
    const status = await readCodexAccount(file, this.abort.signal, this.open)
    return { ...empty(), ...status, installed: true, executablePath: file }
  }
}
