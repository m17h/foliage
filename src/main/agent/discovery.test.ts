import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'

const mock = vi.hoisted(() => ({ files: new Set<string>(), exec: vi.fn() }))
vi.mock('node:fs/promises', () => ({
  access: vi.fn(async (path: string) => { if (!mock.files.has(path)) throw new Error('ENOENT') }),
  realpath: vi.fn(async (path: string) => path),
}))
vi.mock('node:child_process', () => ({ execFile: mock.exec }))
import { childEnvironment, ClaudeDiscovery, findClaude, findNode } from './discovery'

const bin = resolve('fake-bin')
const native = join(bin, process.platform === 'win32' ? 'claude.exe' : 'claude')
beforeEach(() => {
  vi.clearAllMocks()
  mock.files.clear()
  vi.stubEnv('PATH', bin)
  mock.exec.mockImplementation((_path, args, _options, callback) => {
    callback(null, args[0] === '--version' ? '2.1.322 (Claude Code)\n' : JSON.stringify({ loggedIn: true, email: 'never-return-this-field' }))
  })
})
afterEach(() => vi.unstubAllEnvs())

describe('local installation discovery (no real CLI/network)', () => {
  it('finds PATH first, then the native install fallback', async () => {
    mock.files.add(native)
    expect(await findClaude()).toBe(native)
    mock.files.clear()
    const local = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude')
    mock.files.add(local)
    expect(await findClaude()).toBe(local)
  })
  it('resolves Windows npm shims to JS rather than executing cmd.exe', async () => {
    if (process.platform !== 'win32') return
    mock.files.add(join(bin, 'claude.cmd'))
    const js = join(bin, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js')
    mock.files.add(js)
    expect(await findClaude()).toBe(js)
    const node = join(bin, 'node.exe')
    mock.files.add(node)
    expect(await findNode()).toBe(node)
  })
  it('returns only auth boolean, caches success, refreshes failures and lists SDK models when known', async () => {
    mock.files.add(native)
    const d = new ClaudeDiscovery()
    expect(await d.status()).toMatchObject({ installed: true, executablePath: native, version: '2.1.322 (Claude Code)', authenticated: true, problem: null })
    expect(JSON.stringify(await d.status())).not.toContain('never-return-this-field')
    expect(mock.exec).toHaveBeenCalledTimes(2)
    d.rememberModels([{ value: 'haiku', displayName: 'Haiku from CLI', description: 'Fast' }])
    expect((await d.status()).models[0]?.label).toBe('Haiku from CLI')
    d.invalidate()
    mock.exec.mockImplementation((_path, args, _options, callback) => callback(null, args[0] === '--version' ? '2.1.322' : '{"loggedIn":false}'))
    expect(await d.status()).toMatchObject({ authenticated: false, problem: expect.stringContaining('not signed in') })
    const count = mock.exec.mock.calls.length
    await d.status()
    expect(mock.exec.mock.calls.length).toBe(count + 2)
  })
  it('keeps a good answer for the app session and checks again only on refresh or failure', async () => {
    mock.files.add(native)
    const d = new ClaudeDiscovery()
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now')
    try {
      clock.mockReturnValue(now)
      expect(await d.status()).toMatchObject({ installed: true, problem: null })
      expect(mock.exec).toHaveBeenCalledTimes(2)
      // An hour later: no new Claude Code processes before the turn.
      clock.mockReturnValue(now + 60 * 60_000)
      await d.status()
      await d.status()
      expect(mock.exec).toHaveBeenCalledTimes(2)
      // The user asks to check again.
      await d.status(true)
      expect(mock.exec).toHaveBeenCalledTimes(4)
      // A failed turn invalidates it.
      d.invalidate()
      await d.status()
      expect(mock.exec).toHaveBeenCalledTimes(6)
    } finally { clock.mockRestore() }
  })
  it('supports old auth commands, missing installs and failed version probes', async () => {
    const d = new ClaudeDiscovery()
    expect(await d.status()).toMatchObject({ installed: false, executablePath: null, problem: expect.stringContaining('Install Claude Code') })
    mock.files.add(native)
    mock.exec.mockImplementation((_path, args, _options, callback) => callback(args[0] === '--version' ? null : new Error('unknown command'), args[0] === '--version' ? '2.1.322' : ''))
    expect(await d.status()).toMatchObject({ installed: true, authenticated: null, problem: null })
    d.invalidate()
    mock.exec.mockImplementation((_path, _args, _options, callback) => callback(new Error('timeout'), ''))
    expect(await d.status()).toMatchObject({ installed: false, executablePath: native, problem: expect.stringContaining('could not start') })
  })
  it('scrubs Electron and injected Node startup variables without mutating the host', () => {
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    vi.stubEnv('ELECTRON_NO_ASAR', '1')
    vi.stubEnv('NODE_OPTIONS', '--inspect')
    vi.stubEnv('CLAUDECODE', '1')
    const env = childEnvironment()
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.ELECTRON_NO_ASAR).toBeUndefined()
    expect(env.NODE_OPTIONS).toBeUndefined()
    expect(env.CLAUDECODE).toBeUndefined()
    expect(env.PATH).toBe(bin)
    expect(process.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(mock.exec).not.toHaveBeenCalled()
  })
})
