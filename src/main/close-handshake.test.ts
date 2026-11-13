import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CloseHandshake } from './close-handshake'

describe('close handshake', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('closes when the renderer has written its work', async () => {
    const ask = vi.fn(() => true)
    const handshake = new CloseHandshake(ask, 3000)
    const outcome = handshake.request()
    expect(ask).toHaveBeenCalledOnce()
    handshake.ready()
    await expect(outcome).resolves.toBe('close')
  })

  it('closes after the timeout when the renderer does not answer, and right away without a renderer', async () => {
    const silent = new CloseHandshake(() => true, 3000).request()
    vi.advanceTimersByTime(3000)
    await expect(silent).resolves.toBe('close')
    await expect(new CloseHandshake(() => false, 3000).request()).resolves.toBe('close')
  })

  it('waits for the user without timing out, and keeps the window open when they cancel', async () => {
    const handshake = new CloseHandshake(() => true, 3000)
    const settled = vi.fn()
    const outcome = handshake.request().then((value) => (settled(value), value))
    handshake.waiting() // "Save your changes?" is showing
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).not.toHaveBeenCalled()
    handshake.cancelled()
    await expect(outcome).resolves.toBe('cancel')
    // A later close asks again.
    const again = handshake.request()
    handshake.ready()
    await expect(again).resolves.toBe('close')
  })

  it('shares one request between a window close and the quit that follows', async () => {
    const ask = vi.fn(() => true)
    const handshake = new CloseHandshake(ask, 3000)
    const first = handshake.request()
    const second = handshake.request()
    expect(ask).toHaveBeenCalledOnce()
    handshake.ready()
    await expect(Promise.all([first, second])).resolves.toEqual(['close', 'close'])
  })
})
