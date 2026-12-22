import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const engine = vi.hoisted(() => ({ calls: [] as string[], ready: true }))
vi.mock('../engine-rpc', () => ({
  invokeEngine: async (method: string, params: { drawn?: boolean }) => {
    engine.calls.push(params?.drawn ? `${method} drawn` : method)
    if (method === 'game.pictureBegin') return { x: 1600, y: 0, width: 1280, height: 720, page: { width: 2880, height: 980 } }
    if (method === 'game.pictureReady') return { ok: engine.ready, subjects: [] }
    return { ok: true }
  },
}))
import { closeLayout, inTurn, isLaidOut, withLayout } from './picture-layout'

const WIDE = { width: 1280, height: 720 }

function fakeWindow({ attached = false, fails = false } = {}) {
  const pages: string[] = []
  let on = attached
  const window = {
    isDestroyed: () => false,
    getContentSize: () => [1600, 980],
    webContents: {
      isDestroyed: () => false,
      getZoomFactor: () => 1,
      debugger: {
        isAttached: () => on,
        attach() { if (fails) throw new Error('Another debugger is attached'); on = true },
        detach() { on = false },
        sendCommand: async (_: string, size: { width: number; height: number }) => { pages.push(`${size.width}x${size.height}`) },
      },
    },
  } as unknown as BrowserWindow
  return { window, pages, attached: () => on }
}

beforeEach(() => {
  engine.calls = []
  engine.ready = true
})
afterEach(async () => {
  await closeLayout()
  vi.useRealTimers()
})

describe('room for a picture of the game', () => {
  it('gives the page the room, takes the picture there, and gives everything back', async () => {
    const t = fakeWindow()
    const laid = await withLayout(t.window, WIDE, {}, async ({ area }) => area)
    expect(laid?.value).toEqual({ x: 1600, y: 0, width: 1280, height: 720 })
    expect(t.pages).toEqual(['2880x980', '1600x980'])
    expect(t.attached()).toBe(false)
    // The last one waits for the game to be drawn in its panel again: the next picture may be of that.
    expect(engine.calls).toEqual(['game.pictureBegin', 'game.pictureReady', 'game.pictureEnd', 'game.pictureEnd drawn'])
  })

  it('gives everything back when the picture fails, and when the game does not follow', async () => {
    const t = fakeWindow()
    await expect(withLayout(t.window, WIDE, {}, async () => { throw new Error('no picture') })).rejects.toThrow('no picture')
    expect(t.pages.at(-1)).toBe('1600x980')
    expect(t.attached()).toBe(false)
    engine.ready = false
    const take = vi.fn()
    expect(await withLayout(t.window, WIDE, {}, take)).toBeNull()
    expect(take).not.toHaveBeenCalled()
    expect(t.pages.at(-1)).toBe('1600x980')
    expect(isLaidOut(WIDE)).toBe(false)
  })

  it('without a debugger to be had there is no room (the panel is pictured then); one that was attached stays', async () => {
    expect(await withLayout(fakeWindow({ fails: true }).window, WIDE, {}, async () => 1)).toBeNull()
    expect(engine.calls).toEqual([])
    const t = fakeWindow({ attached: true })
    await withLayout(t.window, WIDE, {}, async () => 1)
    expect(t.attached()).toBe(true)
  })

  it('a strip of frames shares one layout, which goes by itself when no more come', async () => {
    vi.useFakeTimers()
    const t = fakeWindow()
    for (let i = 0; i < 3; i++) await inTurn(() => withLayout(t.window, WIDE, { keep: true }, async () => i))
    expect(engine.calls).toEqual(['game.pictureBegin', 'game.pictureReady', 'game.pictureReady', 'game.pictureReady'])
    expect(isLaidOut(WIDE)).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(isLaidOut(WIDE)).toBe(false)
    expect(t.pages.at(-1)).toBe('1600x980')
  })
})
