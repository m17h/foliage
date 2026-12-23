import { describe, expect, it } from 'vitest'
import type { GameStats } from './play'
import { compareAdvice, frameAdvice, lowerQuality, performanceDraft, type QualityComparison } from './performance-help'

const game: GameStats = {
  fps: 60, frameMs: 7, entities: 40, bodies: 5, breakdown: {
    cpuMs: 7, gpuMs: null, gpuPasses: null, stages: { draw: 4, scripts: 1 },
    slowest: 'Drawing', drawCalls: 15, triangles: 455, p95Ms: 16.7, worstMs: 17,
    hitches: 0, heapMb: null, quality: 'medium', pixels: [800, 600],
  },
}
const picture = { ms: 5, min: 4, max: 6, pixels: [1000, 680] as [number, number], image: 'AAAA' }
const pair: QualityComparison = {
  scene: 'main.scene.json', overridden: false, before: { ...picture, quality: 'medium' },
  after: { ...picture, quality: 'low', ms: 2, min: 1, max: 3 },
}

describe('performance help', () => {
  it('keeps healthy readings, brief stalls, missing timers and unknown time separate', () => {
    expect(frameAdvice(game).title).toMatch(/smoothly/)
    expect(frameAdvice({ ...game, fps: 0 }).title).toMatch(/Waiting/)
    expect(frameAdvice({ ...game, fps: 41 }).detail).toMatch(/unavailable/)
    expect(frameAdvice({ ...game, breakdown: { ...game.breakdown!, hitches: 1, worstMs: 81 } }).detail).toContain('81 ms')
    expect(frameAdvice({ ...game, breakdown: { ...game.breakdown!, cpuMs: 26, stages: { constructor: 25 } } }).title).toMatch(/spread out/)
  })

  it('tells the longest stop, what it waited for and for which object', () => {
    const stop = { ms: 1823, at: 12.4, count: 3, causes: [{ kind: 'program', ms: 1700, what: ['Lantern\n"now": glass'] }, { kind: 'stage', stage: 'draw', ms: 20, what: ['Drawing objects'] }] }
    const stats = { ...game, breakdown: { ...game.breakdown!, stop } }
    expect(frameAdvice(stats)).toEqual({
      title: 'The game stopped for 1.8 seconds',
      detail: 'This was 12 s into the game, the longest of 3 stops. Then a new material was made ready for drawing: "Lantern now : glass". Place one in the scene from the start (it can be hidden), so it is ready before it is needed.',
    })
    const physics = { ...stop, count: 1, causes: [{ kind: 'stage', stage: 'physics', ms: 1800, what: ['Physics'] }] }
    expect(frameAdvice({ ...stats, breakdown: { ...stats.breakdown, stop: physics } }).detail).toMatch(/Most of it was physics\. Try simpler/)
    expect(frameAdvice({ ...stats, breakdown: { ...stats.breakdown, stop: { ...stop, causes: [{ kind: 'constructor', ms: 1, what: [] }] } } }).detail).toMatch(/Repeat/)
    // A game that is slow all the time hears of that first; the draft has both.
    const slow = { ...stats, fps: 30, breakdown: { ...stats.breakdown, cpuMs: 24, stages: { scripts: 16 } } }
    expect(frameAdvice(slow).title).toMatch(/Game code/)
    expect(performanceDraft(slow)).toMatch(/Game code[^]*stopped for 1\.8 seconds/)
  })

  it('names the leading measured stage and offers a concrete action', () => {
    const report = { ...game, fps: 30, breakdown: { ...game.breakdown!, cpuMs: 24, stages: { scripts: 16, physics: 6 } } }
    expect(frameAdvice(report)).toMatchObject({ title: expect.stringMatching(/Game code/), detail: expect.stringMatching(/16.0 ms.*CPU.*scan/) })
    const gpu = { ...report, breakdown: { ...report.breakdown, gpuMs: 29, gpuPasses: { shadows: 20, post: 8 } } }
    expect(frameAdvice(gpu)).toMatchObject({ title: expect.stringMatching(/Shadows/), detail: expect.stringMatching(/20.0 ms.*GPU/) })
    expect(frameAdvice({ ...gpu, breakdown: { ...gpu.breakdown, gpuPasses: null } }).title).toMatch(/spread out/)
  })

  it('treats overlapping and very small differences as inconclusive', () => {
    expect(compareAdvice(pair).title).toContain('3.0 ms faster')
    expect(compareAdvice({ ...pair, after: pair.before, before: pair.after }).title).toContain('slower')
    expect(compareAdvice({ ...pair, after: { ...pair.after, max: 4.1 } }).title).toMatch(/No clear/)
    expect(compareAdvice({ ...pair, before: { ...pair.before, ms: 2.1, min: 2.1 }, after: { ...pair.after, max: 2 } }).title).toMatch(/No clear/)
    expect(['high', 'medium', 'low', 'unknown'].map(lowerQuality)).toEqual(['medium', 'low', null, null])
  })

  it('drafts from measured facts and trusted labels only, without paths, images or game-provided free text', () => {
    const draft = performanceDraft({ ...game, breakdown: { ...game.breakdown!, slowest: 'arbitrary text' } }, pair)
    expect(draft).toContain('GPU unavailable')
    expect(draft).toContain('15 draw calls')
    expect(draft).toContain('3.0 ms faster')
    expect(draft).not.toMatch(/AAAA|main.scene|arbitrary text/)
  })
})
