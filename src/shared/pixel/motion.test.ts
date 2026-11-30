import { describe, expect, it } from 'vitest'
import { animateParts, motionPreset } from './animate'
import { craftReport } from './craft'
import { createPixelDoc, type PixelDoc } from './format'
import { analyzeMotion, motionText } from './motion'
import { applyPixelOps, type OpTarget, type PixelOp } from './ops'
import { builtinPalette } from './palettes'
import { renderPreview } from './render'

const pal = builtinPalette('meadow')!

/** A 32x32 figure: body, plus an arm drawn per frame at `armX[f]`, `armY[f]`; durations per frame. */
function figure(arms: [number, number][], durations: number[], options: { layers?: boolean; name?: string; loop?: boolean } = {}): PixelDoc {
  const n = arms.length
  let doc = createPixelDoc({ width: 32, height: 32, palette: pal.colors, ramps: pal.ramps, layers: options.layers ? ['Body', 'Arm'] : ['Art'], frames: n, base: 'fig' })
  const ops: (PixelOp & OpTarget)[] = []
  for (let f = 0; f < n; f++) {
    ops.push({ op: 'rect', x: 12, y: 8, w: 8, h: 18, color: 'leaf3', layer: options.layers ? 'Body' : 'Art', frames: f })
    ops.push({ op: 'rect', x: 13, y: 2, w: 6, h: 6, color: 'skin2', layer: options.layers ? 'Body' : 'Art', frames: f })
    ops.push({ op: 'rect', x: arms[f]![0], y: arms[f]![1], w: 3, h: 7, color: 'red3', layer: options.layers ? 'Arm' : 'Art', frames: f })
    ops.push({ op: 'setDuration', frames: f, duration: durations[f]! })
  }
  ops.push({ op: 'setAnimation', name: options.name ?? 'swing', from: 0, to: n - 1, loop: options.loop ?? false })
  doc = applyPixelOps(doc, ops).doc
  return doc
}
const run = (doc: PixelDoc) => analyzeMotion(doc, doc.animations[0]!, doc.frames.map((_, i) => i))
const ids = (doc: PixelDoc) => run(doc).findings.map((f) => f.id)

describe('motion checks', () => {
  const even = [120, 120, 160, 120, 120, 120, 160]

  it('A10: finds the one step that changes far more than the rest', () => {
    // The arm moves 1 px a frame, then 12 px at once.
    const arms: [number, number][] = [[21, 10], [21, 11], [21, 12], [21, 13], [25, 22], [25, 23], [25, 24]]
    const doc = figure(arms, even, { loop: true, name: 'wave' })
    const m = run(doc)
    expect(m.findings.find((f) => f.id === 'A10')?.message).toMatch(/"wave": frame 3 to 4 changes \d+ pixels, about \d+x the usual step\. A pose between them is probably missing/)
    expect(m.findings.find((f) => f.id === 'A10')?.frame).toBe(4)
    // Moving the whole drawing one pixel is not a change of pose.
    const bob = figure([[21, 10], [21, 10], [21, 10], [21, 10], [21, 10], [21, 10], [21, 10]], even, { loop: true, name: 'idle' })
    const shifted = applyPixelOps(bob, [{ op: 'shift', dx: 0, dy: 1, layer: 'Art', frames: 3 }]).doc
    expect(ids(shifted)).not.toContain('A10')
  })

  it('A10 keeps quiet for smears, effects and hit flashes', () => {
    const arms: [number, number][] = [[21, 10], [21, 11], [21, 12], [21, 13], [25, 22], [25, 23], [25, 24]]
    expect(ids(figure(arms, even, { loop: true, name: 'hit flash' }))).not.toContain('A10')
    // A one-frame flat blob along the move (a smear) covers it.
    const doc = applyPixelOps(figure(arms, even, { loop: true, name: 'wave' }), [{ op: 'rect', x: 21, y: 10, w: 8, h: 16, color: 'white', layer: 'Art', frames: 4 }]).doc
    expect(ids(doc)).not.toContain('A10')
  })

  it('A10 keeps quiet for a squash-to-stretch snap and for poses held then snapped', () => {
    // A blob that is wide and flat, then tall and narrow (about the same size), then back: squash and stretch.
    let doc = createPixelDoc({ width: 32, height: 32, palette: pal.colors, ramps: pal.ramps, layers: ['Art'], frames: 6, base: 'blob' })
    const shapes: [number, number, number, number][] = [[8, 20, 16, 8], [9, 19, 14, 9], [10, 18, 12, 10], [12, 6, 8, 22], [11, 7, 10, 19], [10, 9, 12, 16]]
    doc = applyPixelOps(doc, [...shapes.map(([x, y, w, h], f) => ({ op: 'rect' as const, x, y, w, h, color: 'leaf3', layer: 'Art', frames: f })), { op: 'setAnimation', name: 'walk', from: 0, to: 5 }]).doc
    expect(ids(doc)).not.toContain('A10')
    // Held, snap, held, snap: the rhythm of a bobbing pickup.
    const arms: [number, number][] = [[21, 10], [21, 10], [21, 10], [24, 20], [24, 20], [24, 20], [21, 10], [21, 10]]
    const held = figure(arms, [120, 120, 120, 120, 120, 120, 120, 120], { loop: true, name: 'idle' })
    // A pixel of shimmer on the held frames.
    const shimmer = applyPixelOps(held, [{ op: 'pixels', points: [[14, 20]], color: 'white', layer: 'Art', frames: [1, 4, 7] }]).doc
    expect(ids(shimmer)).not.toContain('A10')
  })

  it('A11: a part (layer) that jumps much further than it usually moves', () => {
    const arms: [number, number][] = [[21, 10], [21, 11], [21, 12], [21, 24], [21, 25], [21, 24]]
    const doc = figure(arms, [120, 120, 160, 120, 120, 160], { layers: true, name: 'reach', loop: true })
    const f = run(doc).findings.find((x) => x.id === 'A11')
    expect(f?.message).toMatch(/"reach": the part “Arm” jumps \d+ px into frame 3, much further than the rest of the drawing/)
    // Moving steadily, even far, is fine.
    const steady = figure([[21, 2], [21, 6], [21, 10], [21, 14], [21, 18], [21, 22]], [120, 120, 160, 120, 120, 160], { layers: true, name: 'reach', loop: true })
    expect(ids(steady)).not.toContain('A11')
  })

  it('A12: a brief frame that mostly undoes itself reads as a twitch', () => {
    const arms: [number, number][] = [[21, 10], [21, 10], [24, 20], [21, 10], [21, 10], [21, 10]]
    const doc = figure(arms, [160, 120, 60, 120, 120, 160], { name: 'cast' })
    expect(run(doc).findings.find((f) => f.id === 'A12')?.message).toMatch(/"cast": frame 2 changes \d+ pixels and mostly undoes them in frame 3, so it reads as a twitch/)
    // In a loop at even timing, a pose that comes back is the cycle.
    expect(ids(figure(arms, [120, 120, 120, 120, 120, 120], { name: 'idle', loop: true }))).not.toContain('A12')
    // A flash is meant to.
    expect(ids(figure(arms, [160, 120, 60, 120, 120, 160], { name: 'hurt' }))).not.toContain('A12')
  })

  it('A13 and A14: follow-through and holds in actions', () => {
    const arms: [number, number][] = [[21, 10], [22, 11], [23, 12], [24, 13], [25, 14]]
    const rushed = figure(arms, [120, 110, 100, 80, 50], { name: 'throw' })
    const found = run(rushed).findings
    expect(found.find((f) => f.id === 'A13')?.message).toMatch(/"throw": the fastest frame \(frame 4, 50 ms\) is at the very end/)
    expect(found.find((f) => f.id === 'A14')?.message).toMatch(/no frame is held for 140 ms or more \(the longest is 120 ms\)/)
    const good = figure(arms, [200, 90, 50, 90, 220], { name: 'throw' })
    expect(ids(good)).toEqual([])
    // Loops and even timing are other checks' business.
    expect(ids(figure(arms, [120, 110, 100, 80, 50], { name: 'throw', loop: true }))).not.toContain('A13')
    expect(ids(figure(arms, [90, 90, 90, 90, 90], { name: 'throw' }))).not.toContain('A14')
  })

  it('passes the built-in motions (animateParts with every preset)', () => {
    let doc = createPixelDoc({ width: 32, height: 32, palette: pal.colors, ramps: pal.ramps, layers: ['Body', 'Head'], base: 'p' })
    doc = applyPixelOps(doc, [{ op: 'rect', x: 10, y: 14, w: 12, h: 16, color: 'leaf3', layer: 'Body' }, { op: 'circle', cx: 16, cy: 9, r: 6, color: 'skin2', layer: 'Head' }]).doc
    for (const preset of ['bob', 'breathe', 'squash-hop', 'sway', 'shake', 'spin', 'float'] as const) {
      for (const frames of [4, 8]) {
        const res = animateParts(doc, { from: 0, frames, name: preset, loop: preset !== 'squash-hop', duration: 100, tracks: [{ layer: 'Head', keys: motionPreset(preset, frames, 2) }] })
        const clip = res.doc.animations.find((a) => a.name === preset)!
        expect(analyzeMotion(res.doc, clip, res.frames).findings, `${preset} ${frames}`).toEqual([])
      }
    }
  })

  it('reaches the craft report, the motion text and the onion picture', () => {
    const arms: [number, number][] = [[21, 10], [21, 11], [21, 12], [21, 13], [25, 22], [25, 23], [25, 24]]
    const doc = figure(arms, even, { loop: true, name: 'wave' })
    expect(craftReport(doc).findings.map((f) => f.id)).toContain('A10')
    const text = motionText([run(doc)])
    expect(text).toMatch(/^"wave" steps \(pixels changed, last one loops back\): 0>1 \d+, .*3>4 \d+!/)
    expect(text).toMatch(/- \[A10\]/)
    const img = renderPreview(doc, { mode: 'onion' })
    expect(img.width).toBeGreaterThan(32)
  })
})
