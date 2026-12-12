import { describe, expect, it, vi } from 'vitest'
import type { Quality } from '@shared/look/schema'
import { measureQuality } from './quality-comparison'
import { FrameProfiler, STAGE } from './profile'

function fixture(override: Quality | null = null) {
  let time = 0
  let quality = override ?? 'medium'
  const work = [450, 7, 4, 5, 360, 2, 1, 3, 30]
  const host = {
    scene: 'main.scene.json',
    quality,
    override,
    setQuality: vi.fn((value: Quality | null) => { quality = value ?? 'medium' }),
    draw: vi.fn(() => { time += work.shift() ?? 1 }),
    finish: vi.fn((): [number, number] => [800, 600]),
    picture: vi.fn((): string | null => quality),
    now: () => time,
  }
  return host
}

describe('same-view quality comparison', () => {
  it('ignores shader warmup, reports the median and restores the implicit default', () => {
    const host = fixture()
    expect(measureQuality(host)).toEqual({
      scene: host.scene, overridden: false,
      before: { quality: 'medium', min: 4, ms: 5, max: 7, pixels: [800, 600], image: 'medium' },
      after: { quality: 'low', min: 1, ms: 2, max: 3, pixels: [800, 600], image: 'low' },
    })
    expect(host.setQuality.mock.calls).toEqual([['low'], [null]])
    expect(host.draw).toHaveBeenCalledTimes(9)
  })

  it('restores an explicit override after failures in setting, drawing or reading the preview', () => {
    const host = fixture('high')
    host.picture.mockReturnValueOnce('success').mockImplementationOnce(() => { throw Error('no graphics') })
    expect(() => measureQuality(host)).toThrow('no graphics')
    expect(host.setQuality.mock.calls).toEqual([['medium'], ['high']])
    expect(host.picture()).toBe('high')
    const failed = fixture('medium')
    failed.setQuality.mockImplementationOnce(() => { throw Error('interrupted') })
    expect(() => measureQuality(failed)).toThrow('interrupted')
    expect(failed.setQuality).toHaveBeenLastCalledWith('medium')
    const draw = fixture()
    let requests = 0
    draw.draw.mockImplementation(() => { if (++requests === 5) throw Error('failed draw') })
    expect(() => measureQuality(draw)).toThrow('failed draw')
    expect(draw.setQuality).toHaveBeenLastCalledWith(null)
  })

  it('skips the lowest setting, slow redraws and inconsistent views', () => {
    const low = fixture('low')
    expect(measureQuality(low)).toBeNull()
    expect(low.draw).not.toHaveBeenCalled()
    const timeout = fixture()
    timeout.now = vi.fn().mockReturnValueOnce(0).mockReturnValue(3000)
    expect(measureQuality(timeout)).toBeNull()
    expect(timeout.setQuality).not.toHaveBeenCalled()
    const moving = fixture()
    moving.finish.mockReturnValueOnce([400, 300])
    expect(measureQuality(moving)).toBeNull()
    expect(moving.setQuality).not.toHaveBeenCalled()
  })

  it('never counts diagnostic redraws or readback pauses in real frame timings, including on errors', () => {
    const p = new FrameProfiler()
    p.beginFrame(100)
    p.counts(4, 12)
    p.add(STAGE.draw, 8)
    p.endFrame(111)
    expect(() => p.outsideFrames(() => {
      p.counts(100, 2400)
      p.add(STAGE.draw, 910)
      throw Error('missing')
    })).toThrow()
    p.beginFrame(1900)
    p.endFrame(1901)
    expect(p.summary(1)).toMatchObject({ frames: 2, hitches: 0, stages: { draw: 4 }, drawCalls: 2, triangles: 6, cpuMs: 6 })
  })
})
