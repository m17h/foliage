import { describe, expect, it } from 'vitest'
import { STAGE_NAMES } from './profile'
import { StallRecorder } from './stalls'

const none = new Float64Array(STAGE_NAMES.length)
const spent = (stage: (typeof STAGE_NAMES)[number], ms: number) => {
  const totals = new Float64Array(STAGE_NAMES.length)
  totals[STAGE_NAMES.indexOf(stage)] = ms
  return totals
}

describe('long frames', () => {
  it('keep what held them up; quick ones leave no trace', () => {
    const s = new StallRecorder()
    s.begin(1000, none)
    s.note('program', 12, 'Quick')
    s.end(1014, none)
    s.begin(1016, none)
    s.note('program', 300, 'Lantern: point lights 2 to 3')
    s.note('program', 200, 'Hero')
    s.note('sound', 40, 'boom.ogg')
    s.end(1560, spent('draw', 520))
    s.begin(1566, none)
    expect(s.count).toBe(1)
    expect(s.list[0]).toMatchObject({ at: 16, ms: 550, loading: false })
    expect(s.list[0]!.causes.map((c) => [c.kind, c.ms, c.count, c.what])).toEqual([
      ['program', 500, 2, ['Lantern: point lights 2 to 3', 'Hero']], ['sound', 40, 1, ['boom.ogg']],
    ])
  })

  it('that nobody noted are told by their stage, or by what was new just before when the game itself was quick', () => {
    const s = new StallRecorder()
    s.begin(1000, none)
    s.end(1180, spent('scripts', 170))
    s.begin(1185, none)
    s.note('texture', 0.4, 'Sky')
    s.end(1190, none)
    s.begin(1200, none)
    s.end(1203, none)
    s.begin(1700, none)
    expect(s.list).toHaveLength(2)
    expect(s.list[0]!.causes).toMatchObject([{ kind: 'stage', stage: 'scripts', ms: 170 }])
    expect(s.list[1]!.causes).toMatchObject([{ kind: 'elsewhere', what: ['texture just before: Sky'] }])
  })

  it('tell the longest stop to the readout, scenes being read left out', () => {
    const s = new StallRecorder()
    let loading = true
    s.loading = () => loading
    s.begin(1000, none)
    s.end(1002, none)
    s.begin(4000, none)
    expect(s.longest()).toBeUndefined()
    loading = false
    s.end(4001, none)
    s.begin(4070, none)
    expect(s.longest()).toBeUndefined()
    s.note('model', 180, 'boss.glb')
    s.end(4260, none)
    s.begin(4270, none)
    expect(s.longest()).toMatchObject({ ms: 200, at: 3.1, count: 1, causes: [{ kind: 'model', what: ['boss.glb'] }] })
    s.reset()
    expect(s.longest()).toBeUndefined()
  })

  it('do not count time the game did not run', () => {
    const s = new StallRecorder()
    s.begin(1000, none)
    s.skip()
    s.begin(9000, none)
    expect(s.count).toBe(0)
  })

  it("take the browser's word for scripts outside the frame", () => {
    const s = new StallRecorder()
    s.begin(1000, none)
    s.end(1002, none)
    s.begin(1200, none)
    s.browserSays(1010, 180, [{ duration: 170, invoker: 'Worker.onmessage', sourceFunctionName: 'unpack', sourceURL: 'https://x/game.js?1' }, { duration: 20, invoker: 'FrameRequestCallback' }])
    expect(s.list[0]!.causes).toContainEqual({ kind: 'script', ms: 170, count: 1, what: ['unpack in game.js'] })
  })
})
