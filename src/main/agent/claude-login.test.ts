import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { expect, it, vi } from 'vitest'
import type { AgentProviderStatus } from '../../shared/agent'
import { ClaudeLogin, type ClaudeLoginDependencies } from './claude-login'
import { CLAUDE_CODE_UPDATE } from './mapping'

function fakeChild() {
  const child = new EventEmitter() as ChildProcess & { typed: string[]; exit(code: number | null): void; out: PassThrough; err: PassThrough }
  const stdin = new PassThrough()
  child.typed = []
  stdin.on('data', (chunk: Buffer) => child.typed.push(String(chunk)))
  const out = new PassThrough()
  const err = new PassThrough()
  Object.assign(child, { stdin, stdout: out, stderr: err, out, err })
  child.exit = (code) => child.emit('close', code)
  child.kill = vi.fn(() => { child.exit(null); return true })
  return child
}

function setup(over: Partial<ClaudeLoginDependencies> = {}) {
  const child = fakeChild()
  const deps = {
    executable: vi.fn(async () => 'C:/claude.exe'),
    confirm: vi.fn(async () => ({ authenticated: true }) as AgentProviderStatus),
    busy: vi.fn(() => false),
    browse: vi.fn(async () => undefined),
    start: vi.fn(() => child),
    ...over,
  }
  return { child, deps, login: new ClaudeLogin(deps) }
}
const tick = () => new Promise((r) => setImmediate(r))

it('runs Claude Code\'s own browser sign-in and confirms it', async () => {
  const { child, deps, login } = setup()
  const done = login.start()
  expect(login.start()).toBe(done)
  await tick()
  expect(deps.start).toHaveBeenCalledWith('C:/claude.exe', ['auth', 'login', '--claudeai'])
  child.out.write('Opening browser to sign in…\nIf the browser didn\'t open, visit:\nhttps://claude.ai/oauth/authorize?z-abc\nPaste code here if prompted > ')
  await tick()
  // The page opens again from the main process; the address never leaves it.
  expect(await login.open()).toBe(true)
  expect(deps.browse).toHaveBeenCalledWith('https://claude.ai/oauth/authorize?z-abc')
  // A code the page shows goes to Claude Code's prompt, one line.
  expect(login.code('  abc#123  ').ok).toBe(true)
  expect(login.code('a\nb').ok).toBe(false)
  await tick()
  expect(child.typed.join('')).toBe('abc#123\n')
  child.exit(0)
  expect(await done).toEqual({ ok: true, value: null })
  expect(deps.confirm).toHaveBeenCalled()
  expect(await login.open()).toBe(false)
})

it('opens only claude.ai and Anthropic pages', async () => {
  const { child, login, deps } = setup()
  const done = login.start()
  await tick()
  child.out.write('visit https://evil.example/claude.ai and https://user:pw@claude.ai/x\n')
  await tick()
  expect(await login.open()).toBe(false)
  child.out.write('https://claude.com/cai/oauth/authorize?code=true\n')
  await tick()
  expect(await login.open()).toBe(true)
  expect(deps.browse).toHaveBeenCalledWith('https://claude.com/cai/oauth/authorize?code=true')
  child.exit(0)
  await done
})

it('cancels, and says when the sign-in was not confirmed or failed', async () => {
  const first = setup()
  const cancelled = first.login.start()
  await tick()
  await first.login.cancel()
  expect(first.child.kill).toHaveBeenCalled()
  expect(await cancelled).toEqual({ ok: false, error: 'Sign-in cancelled.' })

  const unconfirmed = setup({ confirm: vi.fn(async () => ({ authenticated: false }) as AgentProviderStatus) })
  const a = unconfirmed.login.start()
  await tick()
  unconfirmed.child.exit(0)
  expect(await a).toMatchObject({ ok: false, error: expect.stringContaining('did not confirm') })

  const failed = setup()
  const b = failed.login.start()
  await tick()
  failed.child.out.write('Login failed: private@example.com\n')
  failed.child.exit(1)
  const result = await b
  expect(result).toEqual({ ok: false, error: 'Sign-in did not finish. Try again.' })
})

it('asks for an update when Claude Code is too old to sign in this way', async () => {
  const { child, login } = setup()
  const done = login.start()
  await tick()
  child.err.write("error: unknown command 'auth'\n")
  child.exit(1)
  expect(await done).toEqual({ ok: false, error: CLAUDE_CODE_UPDATE })
})

it('waits for a running reply, and needs Claude Code installed', async () => {
  expect(await setup({ busy: () => true }).login.start()).toMatchObject({ ok: false, error: expect.stringContaining('finish its reply') })
  const missing = setup({ executable: async () => null })
  expect(await missing.login.start()).toMatchObject({ ok: false, error: expect.stringContaining('Install Claude Code') })
  expect(missing.deps.start).not.toHaveBeenCalled()
})
