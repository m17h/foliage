import { describe, expect, it } from 'vitest'
import { createPixelDoc, parsePixelDoc, serializePixelDoc, validatePixelDoc, type PixelDoc } from './format'
import { applyPixelOps } from './ops'
import { builtinPalette } from './palettes'
import { mergePixelDocs } from './merge'

const pal = builtinPalette('meadow')!
function sample(): PixelDoc {
  const doc = createPixelDoc({ width: 8, height: 6, palette: pal.colors, ramps: pal.ramps, layers: ['Body', 'Face'], frames: 3, base: 'hero' })
  return applyPixelOps(doc, [
    { op: 'rect', x: 1, y: 1, w: 4, h: 3, color: 'skin2', frames: 'all' },
    { op: 'pixels', points: [[2, 2]], color: 'outline', layer: 'Face', frames: 1 },
    { op: 'setAnimation', name: 'idle', from: 0, to: 2 },
  ], { layer: 'Body' }).doc
}

describe('pixel document format', () => {
  it('round-trips exactly and deterministically', () => {
    const doc = sample()
    const text = serializePixelDoc(doc)
    const parsed = parsePixelDoc(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.warnings).toEqual([])
    expect(serializePixelDoc(parsed.doc)).toBe(text)
    expect(Array.from(parsed.doc.cels.l1![2]!)).toEqual(Array.from(doc.cels.l1![2]!))
    expect(parsed.doc.cels.l2![0]).toBeNull()
    expect(parsed.doc.animations).toEqual([{ name: 'idle', from: 0, to: 2, loop: true, direction: 'forward' }])
  })

  it('writes one cel per line and identical cels once', () => {
    const text = serializePixelDoc(sample())
    const lines = text.split('\n')
    // Body: frame 0 encoded, frames 1 and 2 refer to it.
    expect(lines.filter((l) => l.trim() === '"=0",' || l.trim() === '"=0"').length).toBe(2)
    // Changing one cel changes one line of the file.
    const changed = serializePixelDoc(applyPixelOps(sample(), [{ op: 'pixels', points: [[0, 0]], color: 'red3', layer: 'Face', frames: 1 }]).doc).split('\n')
    const diff = changed.filter((l, i) => l !== lines[i])
    expect(diff.length).toBe(1)
  })

  it('is lenient: defaults, broken cels and out-of-range data are repaired with warnings', () => {
    const text = serializePixelDoc(sample())
    const raw = JSON.parse(text)
    delete raw.export
    delete raw.light
    raw.layers[1].cels = ['zNOTBASE64!!', '=7']
    raw.animations.push({ name: 'run', from: 1, to: 9 })
    raw.unknownField = 42
    const parsed = parsePixelDoc(JSON.stringify(raw), 'hero')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.export.image).toBe('hero.png')
    expect(parsed.doc.cels.l2).toEqual([null, null, null])
    expect(parsed.doc.animations.find((a) => a.name === 'run')!.to).toBe(2)
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(3)
  })

  it('rejects what is not a document, and a truncated (interrupted) file, without throwing', () => {
    const text = serializePixelDoc(sample())
    expect(parsePixelDoc(text.slice(0, Math.floor(text.length / 2))).ok).toBe(false)
    expect(parsePixelDoc('{"width": 0}').ok).toBe(false)
    expect(parsePixelDoc('not json').ok).toBe(false)
  })

  it('validates before saving', () => {
    const doc = sample()
    expect(validatePixelDoc(doc)).toEqual([])
    expect(() => serializePixelDoc({ ...doc, palette: [...doc.palette, { ...doc.palette[0]!, name: 'dup' }] })).toThrow(/key/)
  })

  it('merges outside edits cel by cel, keeping unsaved work', () => {
    const base = sample()
    const ours = applyPixelOps(base, [{ op: 'pixels', points: [[0, 0]], color: 'red3', layer: 'Body', frames: 0 }]).doc
    const theirs = applyPixelOps(base, [{ op: 'pixels', points: [[7, 5]], color: 'leaf3', layer: 'Face', frames: 2 }, { op: 'setNotes', notes: 'from the agent' }]).doc
    const { doc, conflicts } = mergePixelDocs(base, ours, theirs)
    expect(doc.cels.l1![0]).toBe(ours.cels.l1![0])
    expect(doc.cels.l2![2]).toBe(theirs.cels.l2![2])
    expect(doc.notes).toBe('from the agent')
    expect(conflicts).toEqual([])
    const both = applyPixelOps(base, [{ op: 'pixels', points: [[0, 0]], color: 'sky3', layer: 'Body', frames: 0 }]).doc
    const merged = mergePixelDocs(base, ours, both)
    expect(merged.doc.cels.l1![0]).toBe(ours.cels.l1![0])
    expect(merged.conflicts).toEqual(['l1 frame 0'])
  })
})
