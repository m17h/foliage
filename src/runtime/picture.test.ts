import { OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import type { ViewSize } from '@shared/player-view'
import { homeViewOf, PictureLayout, type PictureHost } from './picture'

const PANEL = { width: 400, height: 800 }
const WIDE = { width: 1280, height: 720 }

function setup(over: Partial<PictureHost> = {}, camera: PerspectiveCamera | OrthographicCamera = new OrthographicCamera(-3, 3, 6, -6)) {
  let size: ViewSize = { ...PANEL }
  let frames = 0
  let now = 0
  const object = { position: new Vector3(1, 2, 3), quaternion: new Quaternion(), behaviors: [] as unknown[] }
  const answer = vi.fn()
  const ended = vi.fn()
  const host: PictureHost = {
    size: () => size,
    camera: () => camera,
    cameraObject: () => object,
    fit(to) {
      const aspect = to.width / to.height
      if (camera instanceof OrthographicCamera) Object.assign(camera, { left: -6 * aspect, right: 6 * aspect, top: 6, bottom: -6 })
      else camera.aspect = aspect
    },
    still: () => false,
    loading: () => false,
    frames: () => frames,
    draw: () => undefined,
    boxes: () => [{ x: 0, y: 0, width: 10, height: 10 }],
    answer,
    ended,
    ...over,
  }
  const layout = new PictureLayout(host, () => now)
  return {
    layout, camera, object, answer, ended,
    /** The page got this size: as the game's own resize does it. */
    resize(to: ViewSize) {
      size = { ...to }
      host.fit(size)
      layout.resized()
    },
    turn(ms = 16) {
      now += ms
      frames++
      layout.frame()
    },
  }
}

describe('the game laid out for a picture', () => {
  it('answers once it is drawn at the size, with the HUD of that size, and again once it is back', () => {
    const t = setup()
    t.layout.request(1, WIDE, PANEL)
    t.turn()
    t.turn()
    t.turn()
    expect(t.answer).not.toHaveBeenCalled()
    t.resize(WIDE)
    t.turn()
    t.turn()
    t.turn()
    expect(t.answer).toHaveBeenCalledTimes(1)
    expect(t.answer).toHaveBeenLastCalledWith(1, WIDE, [{ x: 0, y: 0, width: 10, height: 10 }])
    expect(t.layout.active).toBe(true)
    t.layout.request(2, null, PANEL)
    t.resize(PANEL)
    for (let i = 0; i < 4; i++) t.turn()
    expect(t.answer).toHaveBeenLastCalledWith(2, PANEL, [])
    expect(t.layout.active).toBe(false)
    expect(t.ended).toHaveBeenCalledTimes(1)
  })

  it('a page that never gets the size still answers, with the size it has', () => {
    const t = setup()
    t.layout.request(1, WIDE, PANEL)
    t.turn(1000)
    expect(t.answer).not.toHaveBeenCalled()
    t.turn(1000)
    expect(t.answer).toHaveBeenCalledWith(1, PANEL, expect.anything())
  })

  it('a request that another one overtakes is answered too: nobody waits for it in vain', () => {
    const t = setup()
    t.layout.request(1, WIDE, PANEL)
    t.layout.request(2, null, PANEL)
    expect(t.answer).toHaveBeenCalledWith(1, PANEL, [])
    for (let i = 0; i < 4; i++) t.turn()
    expect(t.answer).toHaveBeenLastCalledWith(2, PANEL, [])
  })

  it.each([['orthographic', new OrthographicCamera(-3, 3, 6, -6)], ['perspective', new PerspectiveCamera(50, 0.5, 0.1, 100)]] as const)('tells an %s camera how much of the view the panel shows, only meanwhile', (_, camera) => {
    const t = setup({}, camera)
    t.layout.request(1, WIDE, PANEL)
    expect(homeViewOf(camera)).toBeNull()
    t.resize(WIDE)
    const [x, y] = homeViewOf(camera)!
    expect(x).toBeCloseTo(PANEL.width / PANEL.height / (WIDE.width / WIDE.height))
    expect(y).toBeCloseTo(1)
    t.layout.request(2, null, PANEL)
    t.resize(PANEL)
    expect(homeViewOf(camera)).toBeNull()
  })

  it('a world that stands still: the camera is framed for the picture and put back exactly', () => {
    const t = setup({ still: () => true })
    t.object.behaviors = [{ reframe: () => t.object.position.set(9, 9, 9) }, { reframe() { throw new Error('a game\'s own camera') } }, null]
    t.layout.request(1, WIDE, PANEL)
    t.resize(WIDE)
    expect(t.object.position.toArray()).toEqual([9, 9, 9])
    t.layout.request(2, null, PANEL)
    t.resize(PANEL)
    expect(t.object.position.toArray()).toEqual([1, 2, 3])
  })

  it('a window nobody sees: drawn at the size in one go, and back also when drawing fails', () => {
    const t = setup()
    const forced: (ViewSize | null)[] = []
    const force = (size: ViewSize | null) => { forced.push(size) }
    expect(t.layout.instant(WIDE, PANEL, force, () => 'picture')).toBe('picture')
    expect(() => t.layout.instant(WIDE, PANEL, force, () => { throw new Error('lost') })).toThrow('lost')
    expect(forced).toEqual([WIDE, null, WIDE, null])
    expect(t.layout.active).toBe(false)
  })
})
