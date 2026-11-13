import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineRpcRequest, EngineRpcResponse } from '@shared/engine-rpc'

const mocks = vi.hoisted(() => ({ emit: vi.fn(), getMainWindow: vi.fn(), listen: vi.fn() }))
vi.mock('./context', () => mocks)
import { invokeEngine, registerEngineRpc, registerLocalEngineMethod } from './engine-rpc'
class Contents extends EventEmitter {
  isDestroyed = () => false
  isLoadingMainFrame = () => false
}
let contents: Contents
let respond: (response: EngineRpcResponse) => void
const request = () => mocks.emit.mock.calls.at(-1)?.[1] as EngineRpcRequest
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  contents = new Contents()
  mocks.emit.mockReturnValue(true)
  mocks.getMainWindow.mockReturnValue({ webContents: contents })
  registerEngineRpc()
  respond = mocks.listen.mock.calls.at(-1)?.[1] as typeof respond
})
afterEach(() => { contents.emit('destroyed'); vi.useRealTimers() })

describe('main Engine RPC lifecycle', () => {
  it('matches replies by id, ignores unknown/duplicate replies and rejects tool errors', async () => {
    const first = invokeEngine('scene.describe', {})
    const id = request().id
    const second = invokeEngine('scene.describe', {})
    const secondId = request().id
    respond({ id: -1, ok: true, result: 'ignored' })
    respond({ id, ok: true, result: 'first' })
    respond({ id, ok: true, result: 'duplicate' })
    await expect(first).resolves.toBe('first')
    const rejected = expect(second).rejects.toThrow('tool failed')
    respond({ id: secondId, ok: false, error: 'tool failed' })
    await rejected
    expect(vi.getTimerCount()).toBe(0)
  })
  it('times out and removes the pending entry', async () => {
    const pending = invokeEngine('scene.describe', {}, { timeoutMs: 20 })
    const id = request().id
    const rejected = expect(pending).rejects.toThrow('in time')
    await vi.advanceTimersByTimeAsync(20)
    await rejected
    respond({ id, ok: true, result: 'too late' })
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['render-process-gone', 'destroyed', 'reload'])('rejects outstanding requests on %s without reusing ids', async (event) => {
    const pending = invokeEngine('scene.describe', {})
    const oldId = request().id
    const rejected = expect(pending).rejects.toThrow('reloaded or disconnected')
    if (event === 'reload') contents.emit('did-start-navigation', {}, 'file:///index.html', false, true)
    else contents.emit(event)
    await rejected
    const next = invokeEngine('scene.describe', {})
    expect(request().id).toBeGreaterThan(oldId)
    respond({ id: oldId, ok: true, result: 'stale' })
    respond({ id: request().id, ok: true, result: 'fresh' })
    await expect(next).resolves.toBe('fresh')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('rejects unavailable/loading renderers and failed sends without leaking timers', async () => {
    mocks.getMainWindow.mockReturnValueOnce(null)
    await expect(invokeEngine('scene.describe', {})).rejects.toThrow('not ready')
    contents.isLoadingMainFrame = () => true
    await expect(invokeEngine('scene.describe', {})).rejects.toThrow('not ready')
    contents.isLoadingMainFrame = () => false
    mocks.emit.mockReturnValueOnce(false)
    await expect(invokeEngine('scene.describe', {})).rejects.toThrow('not available')
    mocks.emit.mockImplementationOnce(() => { throw new Error('send failed') })
    await expect(invokeEngine('scene.describe', {})).rejects.toThrow('send failed')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('runs main-process methods locally without a renderer round trip', async () => {
    const handler = vi.fn().mockResolvedValue({ ok: true, buildId: 1, durationMs: 1, errors: [], warnings: [], behaviorFiles: [] })
    registerLocalEngineMethod('game.check', handler)
    await expect(invokeEngine('game.check', {})).resolves.toMatchObject({ ok: true, buildId: 1 })
    expect(handler).toHaveBeenCalledWith({})
    expect(mocks.emit).not.toHaveBeenCalled()
  })
  it('gives play calls a longer default timeout', async () => {
    const pending = invokeEngine('game.play', {})
    const rejected = expect(pending).rejects.toThrow('in time')
    await vi.advanceTimersByTimeAsync(15_000)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(75_000)
    await rejected
  })
})
