import { describe, expect, it } from 'vitest'
import { FrameProfiler, HITCH_MS, slowestStage, STAGE, toBreakdown } from './profile'

describe('FrameProfiler', () => {
  it('averages stages per frame, with draw excluding what is measured inside it', () => {
    const p = new FrameProfiler()
    let t = 1000
    for (let i = 0; i < 10; i++) {
      p.beginFrame(t)
      p.add(STAGE.physics, 2)
      p.add(STAGE.draw, 5)
      p.add(STAGE.shadows, 1)
      p.add(STAGE.post, 1.5)
      p.endFrame(t + 8)
      t += i === 6 ? 80 : 16
    }
    const s = p.summary(0.2)
    expect(s.frames).toBe(10)
    expect(s.cpuMs).toBe(8)
    expect(s.stages.physics).toBe(2)
    expect(s.stages.draw).toBe(2.5)
    expect(s.stages.shadows).toBe(1)
    expect(s.hitches).toBe(1)
    expect(s.worstMs).toBe(80)
    expect(s.histogram.reduce((a, b) => a + b, 0)).toBe(9)
    expect(slowestStage(s).label).toBe('Drawing objects')
    expect(80).toBeGreaterThan(HITCH_MS)
    // Starts over.
    expect(p.summary(1).frames).toBe(0)
  })

  it('makes the compact breakdown sent with the stats', () => {
    const p = new FrameProfiler()
    p.beginFrame(0)
    p.add(STAGE.scripts, 3)
    p.counts(20, 5000)
    p.endFrame(4)
    const b = toBreakdown(p.summary(0.5), 'medium', [800, 600])
    expect(b).toMatchObject({ cpuMs: 4, gpuMs: null, slowest: 'Game code', drawCalls: 20, triangles: 5000, quality: 'medium', pixels: [800, 600] })
  })
})
