import { describe, expect, it } from 'vitest'
import { createPixelDoc } from '@shared/pixel/format'
import { applyPixelOps } from '@shared/pixel/ops'
import { friendlyIssue, shownIssues, wherePhrase } from './issues'
import { describeTarget, pixelAgentContext, quickRequestText, targetTag, type PixelTarget } from './requests'
import {
  clearSelected,
  combineSelection,
  extractSelected,
  isRectangular,
  lassoSelection,
  moveSelected,
  pastePiece,
  rectSelection,
  selectionBounds,
  selectionOutline,
  shiftMask,
  wandSelection,
} from './selection'
import { animationAt, celStates, duplicateFramesOps, frameAtTime, framesPhrase, freeAnimationName, playOrder, selectFrames, shiftFramesOps } from './timeline-model'

const W = 6
const H = 4
const count = (m: Uint8Array | null) => (m ? m.reduce((n, v) => n + (v ? 1 : 0), 0) : 0)

describe('selection math', () => {
  it('rectangles include both corners in any drag direction', () => {
    const m = rectSelection(W, H, [4, 3], [1, 1])
    expect(selectionBounds(m, W)).toEqual({ x: 1, y: 1, w: 4, h: 3 })
    expect(isRectangular(m, W)).toBe(true)
  })

  it('lasso selects pixel centers inside the outline and the outline itself', () => {
    const m = lassoSelection(10, 10, [[1, 1], [8, 1], [8, 8], [1, 8]])
    expect(count(m)).toBe(64)
    const thin = lassoSelection(10, 10, [[0, 0], [9, 9]])
    expect(count(thin)).toBe(10)
  })

  it('the magic wand takes the connected color, or every pixel of it', () => {
    const values = new Uint8Array(W * H)
    values[0] = 1
    values[1] = 1
    values[5] = 1
    expect(count(wandSelection(values, W, H, 0, 0, true))).toBe(2)
    expect(count(wandSelection(values, W, H, 0, 0, false))).toBe(3)
  })

  it('Shift adds, Alt subtracts; an empty result clears the selection', () => {
    const a = rectSelection(W, H, [0, 0], [2, 0])
    const b = rectSelection(W, H, [2, 0], [4, 0])
    expect(count(combineSelection(a, b, 'add'))).toBe(5)
    expect(count(combineSelection(a, b, 'subtract'))).toBe(2)
    expect(count(combineSelection(a, b, 'intersect'))).toBe(1)
    expect(combineSelection(a, a, 'subtract')).toBeNull()
    expect(combineSelection(null, b, 'subtract')).toBeNull()
  })

  it('moves selected pixels, leaving transparency behind unless copying', () => {
    const base = new Uint8Array(W * H)
    base[0] = 3
    base[1] = 4
    const mask = rectSelection(W, H, [0, 0], [1, 0])
    const moved = moveSelected(base, mask, W, H, 2, 1, false)
    expect(moved[0]).toBe(0)
    expect(moved[1 * W + 2]).toBe(3)
    expect(moved[1 * W + 3]).toBe(4)
    const copied = moveSelected(base, mask, W, H, 2, 1, true)
    expect(copied[0]).toBe(3)
    expect(count(shiftMask(mask, W, H, 5, 0))).toBe(1)
  })

  it('clears, copies and pastes selected pixels', () => {
    const base = new Uint8Array(W * H).fill(2)
    const mask = rectSelection(W, H, [1, 1], [2, 2])
    expect(count(clearSelected(base, mask))).toBe(W * H - 4)
    const piece = extractSelected(base, mask, W)!
    expect(piece.rect).toEqual({ x: 1, y: 1, w: 2, h: 2 })
    const pasted = pastePiece(null, W, H, { w: 2, h: 2, data: piece.data }, 4, 2)
    expect(count(pasted.data)).toBe(4)
    expect(count(pasted.mask)).toBe(4)
  })

  it('outlines a selection with merged edge runs', () => {
    expect(selectionOutline(rectSelection(W, H, [1, 1], [3, 2]), W, H)).toEqual([
      [1, 1, 4, 1],
      [1, 3, 4, 3],
      [1, 1, 1, 3],
      [4, 1, 4, 3],
    ])
  })
})

describe('timeline', () => {
  const doc = () => {
    let d = createPixelDoc({ width: 4, height: 4, palette: [{ name: 'ink', color: '#000000' }], frames: 4 })
    d = applyPixelOps(d, [{ op: 'pixels', points: [[0, 0]], color: 1, frames: 0 }, { op: 'pixels', points: [[1, 1]], color: 1, frames: 2 }]).doc
    d = applyPixelOps(d, [{ op: 'addFrames', at: 1, copyOf: 0 }]).doc
    return d
  }

  it('shows empty, drawn and linked cels', () => {
    expect(celStates(doc(), 'l1')).toEqual(['drawn', 'linked', 'empty', 'drawn', 'empty'])
  })

  it('plays at real timing, looping or resting on the last frame, forward or ping-pong', () => {
    const durations = [100, 200, 100]
    expect(frameAtTime(durations, [0, 1, 2], 50, true).frame).toBe(0)
    expect(frameAtTime(durations, [0, 1, 2], 250, true).frame).toBe(1)
    expect(frameAtTime(durations, [0, 1, 2], 450, true).frame).toBe(0)
    expect(frameAtTime(durations, [0, 1, 2], 450, false)).toEqual({ frame: 2, done: true })
    expect(playOrder(0, 3, 'pingpong')).toEqual([0, 1, 2, 3, 2, 1])
    expect(playOrder(2, 3, 'pingpong')).toEqual([2, 3])
  })

  it('selects frame ranges and toggles', () => {
    expect(selectFrames([2], 5, 'range', 2)).toEqual([2, 3, 4, 5])
    expect(selectFrames([2, 3], 3, 'toggle', null)).toEqual([2])
    expect(selectFrames([2, 3], 7, 'replace', null)).toEqual([7])
  })

  it('words frames from 0, as the AI counts them', () => {
    expect(framesPhrase([4, 5, 6, 7, 8, 9, 10, 11])).toBe('frames 4–11')
    expect(framesPhrase([3])).toBe('frame 3')
    expect(framesPhrase([1, 3, 6, 7, 8])).toBe('frames 1, 3 and 6–8')
  })

  it('duplicates and moves frame blocks with document operations', () => {
    const d = doc()
    const dup = applyPixelOps(d, duplicateFramesOps([3])).doc
    expect(dup.frames).toHaveLength(6)
    expect(dup.cels.l1![4]).toBe(dup.cels.l1![3])
    const moved = applyPixelOps(d, shiftFramesOps([2, 3], -1, d.frames.length)!).doc
    expect(celStates(moved, 'l1')).toEqual(['drawn', 'empty', 'drawn', 'drawn', 'empty'])
    expect(shiftFramesOps([0], -1, 5)).toBeNull()
    expect(shiftFramesOps([1, 3], 1, 5)).toBeNull()
  })

  it('finds the animation of a frame and free names', () => {
    const anims = [{ name: 'run', from: 0, to: 7, loop: true, direction: 'forward' as const }, { name: 'jump', from: 2, to: 3, loop: false, direction: 'forward' as const }]
    expect(animationAt(anims, 2)?.name).toBe('jump')
    expect(animationAt(anims, 9)).toBeNull()
    expect(freeAnimationName(anims, 'run')).toBe('run 2')
    expect(freeAnimationName(anims, 'idle')).toBe('idle')
  })
})

describe('requests for the AI', () => {
  const target: PixelTarget = {
    path: 'art/hero.pixel.json',
    width: 32,
    height: 32,
    frameCount: 15,
    frames: [4, 5, 6, 7, 8, 9, 10, 11],
    layer: null,
    area: { x: 10, y: 3, w: 13, h: 12 },
  }

  it('names the document and exactly what is selected', () => {
    expect(describeTarget(target)).toBe('art/hero.pixel.json, frames 4–11, the area x 10–22, y 3–14')
    const tag = targetTag({ ...target, layer: { id: 'l2', name: 'Cape' } })
    expect(tag.name).toBe('hero, frames 4–11, Cape, area')
    expect(tag.facts).toMatchObject({ file: 'art/hero.pixel.json', selected: 'art/hero.pixel.json, frames 4–11, the area x 10–22, y 3–14, on layer “Cape”' })
    expect(targetTag({ ...target, frameCount: 1, frames: [0], area: null }).name).toBe('hero')
  })

  it('leaves out what is not narrowed down', () => {
    expect(describeTarget({ ...target, frameCount: 1, frames: [0], area: null })).toBe('art/hero.pixel.json')
    expect(describeTarget({ ...target, frames: Array.from({ length: 15 }, (_, i) => i), area: { x: 0, y: 0, w: 32, h: 32 } })).toBe('art/hero.pixel.json, all 15 frames')
  })

  it('quick requests read as plain sentences', () => {
    expect(quickRequestText('animate', target)).toMatch(/^Animate art\/hero\.pixel\.json, frames 4–11, .*new frames after frame 11/)
    expect(quickRequestText('fix-checks', target, { issues: ['3 stray pixels on the cape: noise.'] })).toContain('\n- 3 stray pixels on the cape: noise.')
    expect(quickRequestText('redraw-reference', target, { reference: 'refs/knight.png' })).toContain('from its reference image refs/knight.png')
    expect(quickRequestText('variations', target)).toContain('Make 3 variations of art/hero.pixel.json')
  })

  it('builds compact context for every message', () => {
    expect(pixelAgentContext({ ...target, frame: 4, animation: 'run', layer: { id: 'l1', name: 'Body' } })).toEqual({
      path: 'art/hero.pixel.json',
      size: [32, 32],
      frame: 4,
      frames: 15,
      layer: { id: 'l1', name: 'Body' },
      selectedFrames: [4, 5, 6, 7, 8, 9, 10, 11],
      selection: { x: 10, y: 3, w: 13, h: 12 },
      animation: 'run',
    })
    expect(pixelAgentContext({ ...target, frames: [2], area: null, frame: 2, animation: null })).toEqual({ path: 'art/hero.pixel.json', size: [32, 32], frame: 2, frames: 15, layer: null })
  })
})

describe('quality findings in plain words', () => {
  const doc = () => {
    const d = createPixelDoc({ width: 8, height: 8, palette: [{ name: 'red', color: '#cc3333' }], layers: ['Layer 1', 'Cape'], frames: 2 })
    return applyPixelOps(d, [{ op: 'pixels', points: [[2, 2]], color: 1, layer: 'Cape' }]).doc
  }

  it('says where, using meaningful layer names only', () => {
    expect(wherePhrase(doc(), 0, [2, 2])).toBe(' on the cape')
    expect(wherePhrase(doc(), 0, [5, 5])).toBe('')
  })

  it('turns check messages into short titles with safe fixes', () => {
    const stray = friendlyIssue({ kind: 'stray', message: '3 stray pixels (a lone pixel...) at (2,2). Fix: pixel_draw op removeStrays.', at: [[2, 2]] }, doc(), 0)
    expect(stray.title).toBe('3 stray pixels on the cape')
    expect(stray.fix?.ops).toEqual([{ op: 'removeStrays', mode: 'noise' }])
    expect(stray.detail).not.toMatch(/pixel_draw/)
    const same = friendlyIssue({ kind: 'animation', message: "Frames 0 and 1 are identical; lengthen frame 0's duration instead." }, doc(), 0)
    expect(same.title).toBe('Frames 0 and 1 are the same')
    expect(same.fix?.ops).toEqual([{ op: 'setDuration', frames: 0, duration: 200 }, { op: 'removeFrames', frames: 1 }])
    const banding = friendlyIssue({ kind: 'banding', message: 'Possible banding: 50 pixels...', at: [[2, 2]] }, doc(), 0)
    expect(banding.title).toBe('Banding on the cape')
    expect(banding.fix).toBeNull()
  })

  it('leaves informational palette notes out', () => {
    expect(shownIssues([{ kind: 'palette', message: '3 palette colors are unused (2, 3, 4). That is fine.' }, { kind: 'jaggy', message: '2 doubled corners' }])).toHaveLength(1)
  })
})

describe('palette notes', () => {
  it('shows look-alike colors only when the art uses both', () => {
    const note = { kind: 'palette', message: 'Nearly identical colors: skin3(4)/gold4(12). Merge them.' }
    expect(shownIssues([note], new Set([4]))).toHaveLength(0)
    expect(shownIssues([note], new Set([4, 12]))).toHaveLength(1)
  })
})
