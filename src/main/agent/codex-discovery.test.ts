import { EventEmitter } from 'node:events'
import { resolve, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ files: new Set<string>(), spawn: vi.fn() }))
vi.mock('node:fs/promises', () => ({
  access: vi.fn(async (file: string) => { if (!mock.files.has(file)) throw new Error('missing') }),
  realpath: vi.fn(async (file: string) => file),
}))
vi.mock('node:child_process', () => ({ spawn: mock.spawn }))
import { CodexDiscovery, findCodex, readCodexAccount } from './codex-discovery'
import { openCodex } from './codex-rpc'

const dir = resolve('Tools with spaces')
const file = join(dir, process.platform === 'win32' ? 'codex.exe' : 'codex')
function server() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn((): boolean => child.emit('close', 1)),
  })
  const requests: { id?: number; method: string; params?: unknown }[] = []
  child.stdin.on('data', chunk => requests.push(JSON.parse(chunk.toString())))
  child.stdin.on('finish', () => child.emit('close', 0))
  mock.spawn.mockReturnValueOnce(child)
  const answer = (account: unknown) => {
    child.stdout.write('{"id":1,"result":{"userAgent":"codex/0.177.1 private-path"}}\n{"method":"notice"}\n')
    const result = JSON.stringify({ id: 2, result: { account, requiresOpenaiAuth: true } })
    setImmediate(() => {
      child.stdout.write(result.slice(0, 20))
      child.stdout.write(result.slice(20) + '\n')
    })
  }
  return { child, requests, answer }
}

beforeEach(() => {
  vi.stubEnv('PATH', dir)
  mock.files.add(file)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  mock.files.clear()
  mock.spawn.mockReset()
})

describe('Codex app-server transport', () => {
  it('keeps server calls separate from pending client requests even with the same id', async () => {
    const { child, requests } = server()
    const peer = openCodex(file)
    const events: unknown[] = []
    peer.onEvent = (method, params) => events.push({ method, params })
    peer.onRequest = async (_method, params) => ({ success: params.tool === 'describe_scene' })
    const first = peer.request('first', {})
    const second = peer.request('second', {})
    child.stdout.write('{"id":1,"method":"item/tool/call","params":{"tool":"describe_scene"}}\n')
    child.stdout.write('{"method":"progress","params":{"step":2}}\n{"id":2,"result":{"n":2}}\n{"id":1,"result":{"n":1}}\n')
    expect(await Promise.all([first, second])).toEqual([{ n: 1 }, { n: 2 }])
    expect(requests.at(-1)).toEqual({ id: 1, result: { success: true } })
    expect(events).toEqual([{ method: 'progress', params: { step: 2 } }])
    peer.close()
    await peer.closed
  })

  it('sanitizes server errors and rejects outstanding requests on disconnect', async () => {
    const { child } = server()
    const peer = openCodex(file)
    const rejected = peer.request('test', {})
    child.stdout.write('{"id":1,"error":{"message":"private account data"}}\n')
    await expect(rejected).rejects.toThrow(/^Codex rejected 1$/)
    const pending = peer.request('another', {})
    child.emit('close', 1)
    await expect(pending).rejects.toThrow('Codex closed')
    await expect(peer.request('late', {})).rejects.toThrow('Codex closed')
  })
})

describe('Codex account discovery', () => {
  it('does no work by default, shares simultaneous checks and rechecks after sign-out', async () => {
    const probe = new CodexDiscovery()
    expect(await probe.status()).toMatchObject({ authenticated: null, supported: false })
    expect(mock.spawn).not.toHaveBeenCalled()
    const first = server()
    const result = probe.status(true)
    expect(probe.status(true)).toBe(result)
    await vi.waitFor(() => expect(first.requests).toHaveLength(1))
    first.answer({ type: 'chatgpt', email: 'private-email', planType: 'private-plan' })
    const checked = await result
    expect(checked).toMatchObject({ version: '0.177.1', installed: true, authenticated: true, supported: false })
    expect(JSON.stringify(checked)).not.toContain('private-')
    expect(first.requests.map(r => r.method)).toEqual(['initialize', 'initialized', 'account/read'])
    expect(first.requests[2]?.params).toEqual({ refreshToken: false })
    expect(await probe.status()).toBe(checked)
    const second = server()
    const next = probe.status(true)
    await vi.waitFor(() => expect(second.requests).toHaveLength(1))
    second.answer(null)
    expect(await next).toMatchObject({ authenticated: false, problem: expect.stringContaining('codex login') })
    expect(mock.spawn).toHaveBeenCalledTimes(2)
  })

  it('does not accept an API key as subscription sign-in', async () => {
    const { answer } = server()
    const result = readCodexAccount(file, new AbortController().signal)
    answer({ type: 'apiKey' })
    expect(await result).toMatchObject({ authenticated: false, problem: expect.stringContaining('API key') })
  })

  it('handles missing clients without launching a command', async () => {
    mock.files.clear()
    expect(await findCodex()).toBeNull()
    expect(await new CodexDiscovery().status(true)).toMatchObject({ installed: false, problem: expect.stringContaining('Install') })
    expect(mock.spawn).not.toHaveBeenCalled()
  })

  it('resolves the Windows npm binary without invoking a shell', () => {
    if (process.platform !== 'win32') return
    mock.files.clear()
    mock.files.add(join(dir, 'codex.cmd'))
    const target = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
    const exe = join(dir, 'node_modules', '@openai', 'codex', 'node_modules', '@openai',
      'codex-win32-' + process.arch, 'vendor', target + '-pc-windows-msvc', 'bin', 'codex.exe')
    mock.files.add(exe)
    return expect(findCodex()).resolves.toBe(exe)
  })

  it('rejects malformed replies and never forwards raw errors', async () => {
    const { child } = server()
    const result = readCodexAccount(file, new AbortController().signal)
    child.stdout.write('private server output\n')
    expect(await result).toMatchObject({ authenticated: null, problem: expect.not.stringContaining('private') })
    expect(child.kill).toHaveBeenCalledOnce()
  })

  it('ends stalled probes on timeout and application shutdown', async () => {
    vi.useFakeTimers()
    const timed = server()
    const result = readCodexAccount(file, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(8000)
    expect((await result).authenticated).toBeNull()
    expect(timed.child.kill).toHaveBeenCalledOnce()
    const stopped = server()
    const abort = new AbortController()
    const pending = readCodexAccount(file, abort.signal)
    abort.abort()
    expect((await pending).authenticated).toBeNull()
    expect(stopped.child.kill).toHaveBeenCalledOnce()
  })
})
