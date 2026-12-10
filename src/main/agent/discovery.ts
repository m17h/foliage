import { execFile } from 'node:child_process'
import { access, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import type { AgentModelOption, AgentProviderStatus } from '../../shared/agent'
import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'

/** Do not mutate the host environment or inspect credentials. Native CLI paths
 * are spawned directly by the SDK; JS entrypoints use a real Node executable,
 * never Electron's process.execPath. */
export function childEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !key.toUpperCase().startsWith('ELECTRON_') && !['NODE_OPTIONS', 'NODE_INSPECT_RESUME_ON_START', 'CLAUDECODE'].includes(key.toUpperCase()),
  ))
}

export async function runCli(path: string, args: string[]): Promise<{ stdout: string; ok: boolean }> {
  const js = /\.[cm]?js$/i.test(path)
  const node = js ? await findNode() : null
  return new Promise((resolveRun) => {
    execFile(node ?? path, js ? [path, ...args] : args, {
      env: childEnvironment(), timeout: 8000, maxBuffer: 512 * 1024, windowsHide: true,
    }, (error, stdout) => resolveRun({ stdout, ok: !error }))
  })
}

async function exists(path: string): Promise<boolean> {
  try { await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK); return true } catch { return false }
}

export async function findNode(): Promise<string> {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const file = join(dir.replace(/^"|"$/g, ''), process.platform === 'win32' ? 'node.exe' : 'node')
    if (await exists(file)) return file
  }
  throw new Error('This npm Claude Code installation needs Node.js on PATH. Install Node.js or use the native Claude Code installer.')
}

export async function findClaude(): Promise<string | null> {
  const home = homedir()
  const dirs = [...(process.env.PATH ?? '').split(delimiter).filter(Boolean),
    join(home, '.local', 'bin'), join(home, '.claude', 'local'),
    ...(process.env.APPDATA ? [join(process.env.APPDATA, 'npm')] : []),
    ...(process.env.npm_config_prefix ? [process.env.npm_config_prefix, join(process.env.npm_config_prefix, 'bin')] : []),
    join(home, '.npm-global', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin',
  ]
  for (const raw of new Set(dirs)) {
    const dir = raw.replace(/^"|"$/g, '')
    for (const name of process.platform === 'win32' ? ['claude.exe', 'claude.cmd', 'claude'] : ['claude']) {
      const file = resolve(dir, name)
      if (!await exists(file)) continue
      // Windows npm shims are not executables for spawn(shell:false). Resolve
      // their installed JS entrypoint rather than introducing cmd.exe quoting.
      if (name.endsWith('.cmd') || (process.platform === 'win32' && name === 'claude')) {
        const entry = join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js')
        try { await access(entry, constants.F_OK); return entry } catch { continue }
      }
      try { return await realpath(file) } catch { /* try next candidate */ }
    }
  }
  return null
}

export const CLAUDE_MODELS = [
  { id: 'haiku', label: 'Haiku', description: 'Fast, economical model' },
  { id: 'sonnet', label: 'Sonnet', description: 'Balanced coding model' },
  { id: 'opus', label: 'Opus', description: 'Most capable coding model' },
]

export class ClaudeDiscovery {
  private cached: { at: number; value: AgentProviderStatus } | undefined
  private pending: Promise<AgentProviderStatus> | undefined
  private models: AgentModelOption[] = CLAUDE_MODELS
  rememberModels(models: ModelInfo[]): void {
    if (!models.length) return
    this.models = models.map((m) => ({ id: m.value, label: m.displayName, description: m.description || null,
      efforts: m.supportedEffortLevels ?? (m.supportsEffort ? undefined : null) }))
    if (this.cached) this.cached.value = { ...this.cached.value, models: this.models }
  }
  invalidate(): void { this.cached = undefined }
  /**
   * The installation and sign-in state. A good answer is kept for the whole app
   * session (checking starts two Claude Code processes): it is checked again
   * after a turn fails (`invalidate`), when the last check found a problem, or
   * when the user asks (`refresh`).
   */
  async status(refresh = false): Promise<AgentProviderStatus> {
    if (refresh && !this.pending) this.cached = undefined
    if (this.cached) return this.cached.value
    if (this.pending) return this.pending
    this.pending = this.inspect().catch((): AgentProviderStatus => ({
      ...this.base(), problem: 'Unable to check Claude Code. Open a terminal and run `claude --version`.',
    }))
    try {
      const value = await this.pending
      // A failed probe is retried on the next getStatus (e.g. after sign-in).
      this.cached = value.problem ? undefined : { at: Date.now(), value }
      return value
    } finally { this.pending = undefined }
  }
  private base(): AgentProviderStatus {
    return { id: 'claude', label: 'Claude Code', supported: true, installed: false,
      executablePath: null, version: null, authenticated: null, problem: null, models: this.models }
  }
  private async inspect(): Promise<AgentProviderStatus> {
    const value = this.base()
    const path = await findClaude()
    if (!path) return { ...value, problem: 'Install Claude Code from https://claude.ai/install, then run `claude` to sign in.' }
    value.executablePath = path
    const version = await runCli(path, ['--version'])
    value.installed = version.ok
    value.version = version.ok ? version.stdout.trim().slice(0, 120) : null
    if (!version.ok) return { ...value, problem: 'Claude Code could not start. Open a terminal and run `claude --version`.' }
    // This supported CLI command is local/non-interactive and makes no model
    // request. Retain ONLY the boolean, never return/log account metadata.
    const auth = await runCli(path, ['auth', 'status', '--json'])
    try {
      const parsed: unknown = JSON.parse(auth.stdout)
      if (parsed && typeof parsed === 'object' && 'loggedIn' in parsed && typeof parsed.loggedIn === 'boolean') value.authenticated = parsed.loggedIn
    } catch { /* Older CLIs: unknown, not unauthenticated. */ }
    if (value.authenticated === false) value.problem = 'Open a terminal, run `claude`, and sign in.'
    return value
  }
}
