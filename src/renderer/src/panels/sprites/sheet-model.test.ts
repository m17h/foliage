import { describe, expect, it } from 'vitest'
import { SpriteSheetSchema, parseSpriteSheet } from '@shared/sprite'
import type { SpriteSheet } from '@shared/sprite'
import {
  addAnimation,
  addListFrame,
  animationFromRow,
  deleteAnimation,
  draftOf,
  gridShape,
  moveItem,
  newSheet,
  normalizePath,
  patchAnimation,
  relativeFrom,
  removeAt,
  removeListFrames,
  renameAnimation,
  renameListFrame,
  resolveFrom,
  resolveRefs,
  rowFrames,
  setGrid,
  sheetPathForImage,
  sheetProblems,
  sheetText,
  switchDiscards,
  switchMode,
  uniqueAnimationName,
} from './sheet-model'

const grid = (patch: Partial<SpriteSheet> = {}): SpriteSheet =>
  SpriteSheetSchema.parse({ image: 'hero.png', frames: { type: 'grid', frameWidth: 16, frameHeight: 16 }, ...patch })

describe('paths', () => {
  it('normalizes and resolves relative to the sheet folder', () => {
    expect(normalizePath('a\\b/./c/../d.png')).toBe('a/b/d.png')
    expect(resolveFrom('art/chars/hero.sprite.json', '../img/hero.png')).toBe('art/img/hero.png')
    expect(resolveFrom('hero.sprite.json', 'hero.png')).toBe('hero.png')
    expect(relativeFrom('art/chars/hero.sprite.json', 'art/img/hero.png')).toBe('../img/hero.png')
    expect(relativeFrom('art/hero.sprite.json', 'art/hero.png')).toBe('hero.png')
  })
  it('names the sheet next to the image and avoids taken names', () => {
    expect(sheetPathForImage('art/hero.png')).toBe('art/hero.sprite.json')
    expect(sheetPathForImage('art/hero.png', new Set(['art/hero.sprite.json']))).toBe('art/hero 2.sprite.json')
  })
})

describe('new sheets', () => {
  it('uses a grid suggestion and guesses pixel art from small frames', () => {
    const sheet = newSheet('hero.png', 128, 64, { frameWidth: 32, frameHeight: 32, margin: 0, spacing: 0, columns: 4, rows: 2, basis: 'gutters', score: 1 })
    expect(sheet.frames).toEqual({ type: 'grid', frameWidth: 32, frameHeight: 32, margin: 0, spacing: 0 })
    expect(sheet.filter).toBe('pixel')
    expect(sheet.pixelsPerUnit).toBe(32)
    expect(sheet.pivot).toEqual([0.5, 0])
  })
  it('keeps big painted images whole and smooth', () => {
    const sheet = newSheet('bg.png', 1920, 1080, null)
    expect(sheet.frames).toBeUndefined()
    expect(sheet.filter).toBe('smooth')
    expect(sheet.pixelsPerUnit).toBe(100)
  })
})

describe('grid settings', () => {
  it('rounds and clamps edits, and counts cells', () => {
    const draft = setGrid(draftOf(grid()), { frameWidth: 31.6, margin: -3 })
    expect(draft.sheet.frames).toMatchObject({ frameWidth: 32, margin: 0 })
    expect(gridShape(draft.sheet, 128, 64)).toEqual({ columns: 4, rows: 4 })
    expect(setGrid(draftOf(grid()), { frameWidth: 16 }).sheet).toEqual(grid())
  })
  it('removes the count when set to undefined', () => {
    const limited = setGrid(draftOf(grid()), { count: 5 })
    expect(limited.sheet.frames).toMatchObject({ count: 5 })
    expect(setGrid(limited, { count: undefined }).sheet.frames).not.toHaveProperty('count')
  })
})

describe('switching how the image is cut', () => {
  it('turns grid cells into free frames without losing animations', () => {
    const start = draftOf(grid({ animations: { walk: { frames: [1, 2], fps: 8, loop: true } } }))
    const free = switchMode(start, 'list', 32, 32)
    expect(free.sheet.frames).toEqual({
      type: 'list',
      frames: [
        { name: 'frame 0', x: 0, y: 0, width: 16, height: 16 },
        { name: 'frame 1', x: 16, y: 0, width: 16, height: 16 },
        { name: 'frame 2', x: 0, y: 16, width: 16, height: 16 },
        { name: 'frame 3', x: 16, y: 16, width: 16, height: 16 },
      ],
    })
    expect(free.sheet.animations.walk!.frames).toEqual([1, 2])
    expect(switchDiscards(start, 'list')).toBe(0)
  })
  it('warns before dropping free frames and restores them from the stash', () => {
    let draft = switchMode(draftOf(grid()), 'list', 32, 32)
    draft = addListFrame(draft, { x: 1, y: 1, width: 4, height: 4 }, 'gem')
    draft = { ...draft, sheet: { ...draft.sheet, animations: { shine: { frames: ['gem', 0], fps: 10, loop: true } } } }
    expect(switchDiscards(draft, 'grid')).toBe(5)
    const back = switchMode(draft, 'grid', 32, 32)
    expect(back.sheet.frames?.type).toBe('grid')
    expect(back.sheet.animations.shine!.frames).toEqual([4, 0])
    const again = switchMode(back, 'list', 32, 32)
    expect(again.sheet.frames?.type === 'list' && again.sheet.frames.frames.at(-1)?.name).toBe('gem')
  })
  it('uses the whole image when frames are removed', () => {
    const whole = switchMode(draftOf(grid()), 'whole', 32, 32)
    expect(whole.sheet).not.toHaveProperty('frames')
    expect(switchMode(whole, 'grid', 32, 32).sheet.frames).toEqual(grid().frames)
  })
})

describe('free frames', () => {
  const base = () =>
    draftOf(
      SpriteSheetSchema.parse({
        image: 'a.png',
        frames: {
          type: 'list',
          frames: [
            { name: 'a', x: 0, y: 0, width: 4, height: 4 },
            { name: 'b', x: 4, y: 0, width: 4, height: 4 },
            { name: 'c', x: 8, y: 0, width: 4, height: 4 },
          ],
        },
        animations: { run: { frames: [0, 'b', 2, 'c'] } },
      }),
    )
  it('renames frames and the animation references to them', () => {
    const renamed = renameListFrame(base(), 1, 'jump')
    expect(typeof renamed).not.toBe('string')
    if (typeof renamed === 'string') return
    expect(renamed.sheet.animations.run!.frames).toEqual([0, 'jump', 2, 'c'])
    expect(renameListFrame(base(), 1, 'c')).toMatch(/already called/)
    expect(renameListFrame(base(), 1, '  ')).toMatch(/needs a name/)
  })
  it('removes frames and keeps animations pointing at the same pictures', () => {
    const next = removeListFrames(base(), [1])
    expect(next.sheet.frames?.type === 'list' && next.sheet.frames.frames.map((f) => f.name)).toEqual(['a', 'c'])
    expect(next.sheet.animations.run!.frames).toEqual([0, 1, 'c'])
  })
  it('resolves references to indices', () => {
    expect(resolveRefs(base().sheet, [0, 'c', 'zzz', 9], 3)).toEqual([0, 2, -1, -1])
  })
})

describe('animations', () => {
  it('creates, renames, patches and deletes', () => {
    const { draft, name } = addAnimation(draftOf(grid()), [0, 1])
    expect(name).toBe('animation')
    expect(uniqueAnimationName(draft.sheet)).toBe('animation-2')
    const renamed = renameAnimation(draft, 'animation', 'walk')
    if (typeof renamed === 'string') throw new Error(renamed)
    expect(Object.keys(renamed.sheet.animations)).toEqual(['walk'])
    expect(renameAnimation(renamed, 'walk', '')).toMatch(/needs a name/)
    const fast = patchAnimation(renamed, 'walk', { fps: 500 })
    expect(fast.sheet.animations.walk!.fps).toBe(240)
    expect(deleteAnimation(fast, 'walk').sheet.animations).toEqual({})
  })
  it('keeps order when renaming', () => {
    let d = addAnimation(draftOf(grid()), [0], 'idle').draft
    d = addAnimation(d, [1], 'walk').draft
    d = addAnimation(d, [2], 'jump').draft
    const renamed = renameAnimation(d, 'walk', 'run')
    if (typeof renamed === 'string') throw new Error(renamed)
    expect(Object.keys(renamed.sheet.animations)).toEqual(['idle', 'run', 'jump'])
  })
  it('builds a row animation, skipping empty cells', () => {
    expect(rowFrames(4, 10, 2)).toEqual([8, 9])
    const empty = [false, false, false, false, false, true, false, true]
    expect(rowFrames(4, 8, 1, empty)).toEqual([4, 6])
    const made = animationFromRow(draftOf(grid()), 4, 8, 1, empty)
    expect(made?.name).toBe('row-2')
    expect(made?.draft.sheet.animations['row-2']!.frames).toEqual([4, 6])
    expect(animationFromRow(draftOf(grid()), 4, 8, 1, [false, false, false, false, true, true, true, true])).toBeNull()
  })
  it('reorders and removes strip items', () => {
    expect(moveItem([0, 1, 2, 3], 0, 2)).toEqual([1, 2, 0, 3])
    expect(moveItem([0, 1, 2, 3], 3, 0)).toEqual([3, 0, 1, 2])
    expect(removeAt([5, 6, 7], [1])).toEqual([5, 7])
  })
})

describe('validation and saving', () => {
  it('blocks saving animations without frames and missing frames', () => {
    const empty = addAnimation(draftOf(grid()), []).draft.sheet
    expect(sheetProblems(empty, 32, 32).map((p) => p.level)).toEqual(['error'])
    const missing = addAnimation(draftOf(grid()), [7]).draft.sheet
    expect(sheetProblems(missing, 32, 32)[0]!.message).toMatch(/do not exist/)
    expect(sheetProblems(grid(), 32, 32)).toEqual([])
    expect(sheetProblems(grid(), 8, 8)[0]!.message).toMatch(/bigger than the image/)
  })
  it('writes text the contract parses back to the same sheet', () => {
    const sheet = addAnimation(draftOf(grid()), [0, 3], 'blink').draft.sheet
    const parsed = parseSpriteSheet(sheetText(sheet))
    expect(parsed.ok && parsed.sheet).toEqual(sheet)
  })
})
