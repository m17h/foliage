import { describe, expect, it } from 'vitest'
import { createPixelDoc, parsePixelDoc, serializePixelDoc, type PixelDoc } from './format'
import { applyPixelOps, setCels, type OpTarget, type PixelOp } from './ops'
import { builtinPalette } from './palettes'
import { approvalsText, approvedFrames, checkAiPixelWrite, matchFrames, scopeSummary, setAnimationApproved, setFramesApproved, stampAiLocks, type PixelScope } from './protect'

const pal = builtinPalette('meadow')!
const PATH = 'art/hero.pixel.json'

/** 16x16, layers Body and Hair, 12 frames, each frame with a distinct mark so frames differ. */
function hero(): PixelDoc {
  let doc = createPixelDoc({ width: 16, height: 16, palette: pal.colors, ramps: pal.ramps, layers: ['Body', 'Hair'], frames: 12, base: 'hero' })
  const ops: (PixelOp & OpTarget)[] = []
  for (let f = 0; f < 12; f++) {
    ops.push({ op: 'rect', x: 4, y: 4, w: 6, h: 8, color: 2, layer: 'Body', frames: f })
    ops.push({ op: 'pixels', points: [[f, 0]], color: 3, layer: 'Body', frames: f })
    ops.push({ op: 'rect', x: 4, y: 2, w: 6, h: 2, color: 4, layer: 'Hair', frames: f })
  }
  doc = applyPixelOps(doc, ops).doc
  return doc
}

const scope = (s: Partial<PixelScope> = {}): PixelScope => ({ path: PATH, frames: null, layer: null, area: null, ...s })
const run = (doc: PixelDoc, ops: (PixelOp & OpTarget)[], sc: PixelScope | null = null, path = PATH) => {
  const after = stampAiLocks(doc, applyPixelOps(doc, ops).doc)
  return checkAiPixelWrite(path, doc, after, sc)
}

describe('request limits (scope)', () => {
  const frames411 = scope({ frames: [4, 5, 6, 7, 8, 9, 10, 11] })

  it('lets edits inside the limit through and refuses a frame outside it, naming the first difference', () => {
    const doc = hero()
    expect(run(doc, [{ op: 'rect', x: 0, y: 12, w: 3, h: 3, color: 5, layer: 'Body', frames: { from: 4, to: 11 } }], frames411)).toBeNull()
    const refused = run(doc, [{ op: 'pixels', points: [[12, 7]], color: 5, layer: 'Body', frames: 3 }], frames411)
    expect(refused).toMatch(/^Left alone: frame 3 is outside the request \(only frames 4–11 may change\); first difference at 12,7/)
    expect(refused).toMatch(/Nothing was changed\./)
    expect(refused).toMatch(/This reply may change only frames 4–11 of art\/hero\.pixel\.json/)
  })

  it('refuses pixels outside the area and on another layer', () => {
    const doc = hero()
    const area = scope({ frames: [5], area: { x: 10, y: 3, w: 13 - 10, h: 12 } })
    expect(run(doc, [{ op: 'pixels', points: [[11, 5]], color: 5, layer: 'Body', frames: 5 }], area)).toBeNull()
    expect(run(doc, [{ op: 'pixels', points: [[2, 5]], color: 5, layer: 'Body', frames: 5 }], area)).toMatch(/the pixel at 2,5 in frame 5 is outside the requested area \(only x 10–12, y 3–14 may change\)/)
    const body = scope({ layer: { id: 'l1', name: 'Body' } })
    expect(run(doc, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Body', frames: 'all' }], body)).toBeNull()
    expect(run(doc, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Hair', frames: 0 }], body)).toMatch(/layer “Hair” is outside the request \(only layer “Body” may change\); first difference in frame 0 at 1,1/)
  })

  it('refuses another document', () => {
    const doc = hero()
    expect(run(doc, [{ op: 'pixels', points: [[1, 1]], color: 5 }], frames411, 'art/other.pixel.json')).toMatch(/art\/other\.pixel\.json is outside the request \(only art\/hero\.pixel\.json may change/)
  })

  it('checks fix operations, polish and cleanup like drawing', () => {
    const doc = hero()
    const area = scope({ area: { x: 4, y: 4, w: 2, h: 2 } })
    expect(run(doc, [{ op: 'outline', color: 1, layer: 'Body', frames: 0 }], area)).toMatch(/outside the requested area/)
    expect(run(doc, [{ op: 'polish', layer: 'Body', frames: 0 }], area)).toMatch(/Left alone:/)
    expect(run(doc, [{ op: 'shift', dx: 1, dy: 0, layer: 'Body', frames: 0 }], area)).toMatch(/outside the requested area/)
  })

  it('refuses palette changes that recolor protected pixels, allows ones that do not', () => {
    const doc = hero()
    expect(run(doc, [{ op: 'setColor', color: 4, value: '#ff00ff' }], frames411)).toMatch(/frame 0 is outside the request.*changing the palette color “.*” recolors it/)
    expect(run(doc, [{ op: 'addColor', name: 'pink', color: '#ff88aa' }], frames411)).toBeNull()
    // Moving a color keeps every pixel's color: nothing protected changes.
    expect(run(doc, [{ op: 'moveColor', color: 2, index: 5 }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'setPalette', palette: 'parchment' }], frames411)).toMatch(/Left alone:/)
    expect(run(doc, [{ op: 'removeColor', color: 4 }], frames411)).toMatch(/Left alone:/)
  })

  it('handles frames added, removed, moved and timing', () => {
    const doc = hero()
    // New frames may be added anywhere outside protected animations, and drawn on.
    expect(run(doc, [{ op: 'addFrames', at: 12, count: 2 }, { op: 'rect', x: 0, y: 0, w: 2, h: 2, color: 5, layer: 'Body', frames: 12 }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'addFrames', at: 6, copyOf: 6 }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'addFrames', at: 0 }], frames411)).toBeNull()
    // Removing or moving frames outside the request is refused; inside it is fine.
    expect(run(doc, [{ op: 'removeFrames', frames: 8 }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'removeFrames', frames: 2 }], frames411)).toMatch(/frame 2 is outside the request \(only frames 4–11 may change\), so it can't be removed/)
    expect(run(doc, [{ op: 'moveFrame', from: 4, to: 7 }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'moveFrame', from: 1, to: 6 }], frames411)).toMatch(/Left alone: frame 1 is outside the request/)
    expect(run(doc, [{ op: 'setDuration', frames: { from: 4, to: 11 }, duration: 160 }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'setDuration', frames: 3, duration: 160 }], frames411)).toMatch(/the timing of frame 3 is outside the request/)
  })

  it('keeps tags over frames outside the request', () => {
    let doc = hero()
    doc = applyPixelOps(doc, [{ op: 'setAnimation', name: 'idle', from: 0, to: 3 }, { op: 'setAnimation', name: 'walk', from: 4, to: 11 }]).doc
    expect(run(doc, [{ op: 'setAnimation', name: 'walk', from: 4, to: 11, loop: false }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'setAnimation', name: 'idle', from: 0, to: 3, loop: false }], frames411)).toMatch(/the animation “idle” covers frame 0, which is outside the request/)
    expect(run(doc, [{ op: 'removeAnimation', name: 'idle' }], frames411)).toMatch(/“idle”/)
    // Adding a frame inside "walk" lengthens it: allowed, it is inside the request.
    expect(run(doc, [{ op: 'addFrames', at: 8, copyOf: 7 }], frames411)).toBeNull()
  })

  it('refuses canvas size and pivot changes under a limit', () => {
    const doc = hero()
    expect(run(doc, [{ op: 'resize', width: 20, height: 20 }], frames411)).toMatch(/canvas size/)
    expect(run(doc, [{ op: 'setPivot', pivot: [0.5, 0.1] }], frames411)).toMatch(/pivot/)
    expect(run(doc, [{ op: 'resize', width: 20, height: 20 }], null)).toBeNull()
  })

  it('refuses layer visibility, order and new-layer pixels that change protected frames', () => {
    const doc = hero()
    expect(run(doc, [{ op: 'updateLayer', layer: 'Hair', visible: false }], frames411)).toMatch(/changing how layer “Hair” shows/)
    expect(run(doc, [{ op: 'moveLayer', layer: 'Hair', index: 0 }], frames411)).toMatch(/moving layer/)
    expect(run(doc, [{ op: 'updateLayer', layer: 'Hair', name: 'Hairdo' }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'addLayer', name: 'Glow' }, { op: 'rect', x: 0, y: 0, w: 2, h: 2, color: 5, layer: 'Glow', frames: 'all' }], frames411)).toMatch(/frame 0 is outside the request/)
    expect(run(doc, [{ op: 'addLayer', name: 'Glow' }, { op: 'rect', x: 0, y: 0, w: 2, h: 2, color: 5, layer: 'Glow', frames: 5 }], frames411)).toBeNull()
    expect(run(doc, [{ op: 'removeLayer', layer: 'Hair' }], frames411)).toMatch(/frame 0 is outside the request/)
  })

  it('catches whole-document replacements (paint scripts, reference redraws)', () => {
    const doc = hero()
    const data = new Uint8Array(16 * 16).fill(5)
    expect(checkAiPixelWrite(PATH, doc, setCels(doc, [{ layer: 'l1', frame: 4, data }]).doc, frames411)).toBeNull()
    expect(checkAiPixelWrite(PATH, doc, setCels(doc, [{ layer: 'l1', frame: 0, data }]).doc, frames411)).toMatch(/frame 0 is outside the request/)
    // A file written on disk: every cel is a new array, unchanged ones still pass.
    const reread = (parsePixelDoc(serializePixelDoc(doc)) as { doc: PixelDoc }).doc
    expect(checkAiPixelWrite(PATH, doc, reread, frames411)).toBeNull()
  })

  it('describes the limit for Claude', () => {
    expect(scopeSummary(scope({ frames: [4, 5, 6], area: { x: 10, y: 3, w: 13, h: 12 }, layer: { id: 'l1', name: 'Body' } }))).toBe('frames 4–6, area x 10–22, y 3–14, layer “Body” of art/hero.pixel.json (new frames may be added; everything else stays as it is)')
  })
})

describe('approvals', () => {
  const approvedWalk = () => {
    let doc = applyPixelOps(hero(), [{ op: 'setAnimation', name: 'walk', from: 4, to: 7 }]).doc
    doc = setAnimationApproved(doc, 'walk', true)
    return setFramesApproved(doc, [10], true)
  }

  it('refuses any change to approved frames, with no request limit at all', () => {
    const doc = approvedWalk()
    expect(run(doc, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Body', frames: 5 }])).toMatch(/frame 5 is approved by the user \(in the approved animation “walk”\), so it can't change; first difference at 1,1/)
    expect(run(doc, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Body', frames: 10 }])).toMatch(/frame 10 is approved by the user, so it can't change/)
    expect(run(doc, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Body', frames: 2 }])).toBeNull()
    expect(run(doc, [{ op: 'removeFrames', frames: 10 }])).toMatch(/frame 10 is approved by the user, so it can't be removed/)
    expect(run(doc, [{ op: 'setDuration', frames: 6, duration: 300 }])).toMatch(/the timing of frame 6 can't change/)
    expect(run(doc, [{ op: 'setColor', color: 2, value: '#123456' }])).toMatch(/approved.*recolors it/)
    expect(run(doc, [{ op: 'updateLayer', layer: 'Body', opacity: 0.5 }])).toMatch(/the approved frame/)
  })

  it('keeps approved animations as they are, while frames move around them', () => {
    const doc = approvedWalk()
    expect(run(doc, [{ op: 'setAnimation', name: 'walk', from: 4, to: 8 }])).toMatch(/the animation “walk” is approved by the user/)
    expect(run(doc, [{ op: 'removeAnimation', name: 'walk' }])).toMatch(/“walk” is approved/)
    expect(run(doc, [{ op: 'addFrames', at: 5 }])).toMatch(/“walk” is approved/)
    // Frames added before it move it along unchanged.
    expect(run(doc, [{ op: 'addFrames', at: 1, count: 2 }])).toBeNull()
    expect(run(doc, [{ op: 'addFrames', at: 12 }, { op: 'pixels', points: [[0, 0]], color: 5, layer: 'Body', frames: 12 }])).toBeNull()
    expect(run(doc, [{ op: 'moveFrame', from: 5, to: 2 }])).toMatch(/Left alone:/)
  })

  it('never lets Claude approve or remove an approval', () => {
    const doc = approvedWalk()
    expect(checkAiPixelWrite(PATH, doc, setFramesApproved(doc, [1], true), null)).toMatch(/only the user can approve frame 1/)
    expect(checkAiPixelWrite(PATH, doc, setFramesApproved(doc, [10], false), null)).toMatch(/Left alone:/)
    expect(checkAiPixelWrite(PATH, doc, setAnimationApproved(doc, 'walk', false), null)).toMatch(/Left alone:/)
    const tagged = applyPixelOps(doc, [{ op: 'setAnimation', name: 'idle', from: 0, to: 1 }]).doc
    expect(checkAiPixelWrite(PATH, tagged, setAnimationApproved(tagged, 'idle', true), null)).toMatch(/only the user can approve the animation “idle”/)
  })

  it('keeps approvals through timing, loop and frame edits by the user, and in the file', () => {
    let doc = approvedWalk()
    doc = applyPixelOps(doc, [{ op: 'setDuration', frames: 'all', duration: 120 }, { op: 'setAnimation', name: 'walk', from: 4, to: 7, loop: false }, { op: 'moveFrame', from: 0, to: 1 }]).doc
    expect([...approvedFrames(doc).keys()].sort((a, b) => a - b)).toEqual([4, 5, 6, 7, 10])
    const reread = (parsePixelDoc(serializePixelDoc(doc)) as { doc: PixelDoc }).doc
    expect(reread.animations[0]!.approved).toBe(true)
    expect(reread.frames[10]!.approved).toBe(true)
    expect(reread.frames[3]!.approved).toBeUndefined()
    expect(approvalsText(reread)).toBe('Approved by the user (you can\'t change them; work around them): animation “walk” (frames 4–7), frame 10.')
    // One click takes the approval back: un-approving a frame of an approved animation lifts the animation's approval too.
    const lifted = setFramesApproved(reread, [5], false)
    expect([...approvedFrames(lifted).keys()]).toEqual([10])
  })
})

describe('locks', () => {
  it('treats old locks as the user\'s: Claude can neither draw on, change nor unlock them', () => {
    // A document from before lock origins.
    const old = (parsePixelDoc(serializePixelDoc(applyPixelOps(hero(), [{ op: 'updateLayer', layer: 'Hair', locked: true }]).doc)) as { doc: PixelDoc }).doc
    expect(old.layers[1]!.lockedBy).toBeUndefined()
    expect(run(old, [{ op: 'updateLayer', layer: 'Hair', locked: false }])).toMatch(/layer “Hair” is locked by the user, so it can't be unlocked by the AI/)
    expect(run(old, [{ op: 'removeLayer', layer: 'Hair' }])).toMatch(/can't be removed/)
    expect(run(old, [{ op: 'updateLayer', layer: 'Hair', name: 'Other' }])).toMatch(/can't change/)
    expect(() => applyPixelOps(old, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Hair' }])).toThrow(/locked by the user.*only the user can unlock it/)
    // A script bypasses the operations but not the check.
    const data = new Uint8Array(16 * 16).fill(5)
    expect(checkAiPixelWrite(PATH, old, setCels(old, [{ layer: 'l2', frame: 0, data }]).doc, null)).toMatch(/layer “Hair” is locked by the user, so it can't change; first difference in frame 0 at 0,0/)
  })

  it('lets Claude lift its own locks', () => {
    const doc = hero()
    const locked = stampAiLocks(doc, applyPixelOps(doc, [{ op: 'updateLayer', layer: 'Hair', locked: true }]).doc)
    expect(locked.layers[1]).toMatchObject({ locked: true, lockedBy: 'ai' })
    expect(run(locked, [{ op: 'updateLayer', layer: 'Hair', locked: false }])).toBeNull()
    expect(() => applyPixelOps(locked, [{ op: 'pixels', points: [[1, 1]], color: 5, layer: 'Hair' }])).toThrow(/Unlock it first/)
    // Saved and read back, the origin stays.
    expect((parsePixelDoc(serializePixelDoc(locked)) as { doc: PixelDoc }).doc.layers[1]!.lockedBy).toBe('ai')
    // The user re-locking it makes it the user's.
    const mine = applyPixelOps(locked, [{ op: 'updateLayer', layer: 'Hair', locked: false }, { op: 'updateLayer', layer: 'Hair', locked: true }]).doc
    expect(mine.layers[1]!.lockedBy).toBeUndefined()
  })
})

describe('frame matching', () => {
  it('pairs unchanged frames by content across inserts and removals', () => {
    const doc = hero()
    const inserted = applyPixelOps(doc, [{ op: 'addFrames', at: 3, count: 2 }]).doc
    const m = matchFrames(doc, inserted)
    expect(m.map.slice(0, 5)).toEqual([0, 1, 2, 5, 6])
    expect(m.added.filter(Boolean).length).toBe(2)
    const removed = applyPixelOps(doc, [{ op: 'removeFrames', frames: [2, 9] }]).doc
    expect(matchFrames(doc, removed).map).toEqual([0, 1, -1, 2, 3, 4, 5, 6, 7, -1, 8, 9])
  })
})
