import { describe, expect, it } from 'vitest'
import { autoCut, contentBounds, detectIslands, emptyFrames, gridRects, maskFromRgba, maskFromRows, readingOrder, suggestGrids } from './sheet-analysis'
import type { AlphaMask } from './sheet-analysis'

/** A sheet of `cols` × `rows` cells, each with a square blob of `blob` px centered in it. */
function sheet(cols: number, rows: number, cell: number, blob: number, margin = 0, gap = 0, filled = cols * rows): AlphaMask {
  const width = 2 * margin + cols * cell + (cols - 1) * gap
  const height = 2 * margin + rows * cell + (rows - 1) * gap
  const data = new Uint8Array(width * height)
  for (let i = 0; i < filled; i++) {
    const c = i % cols
    const r = Math.floor(i / cols)
    const x0 = margin + c * (cell + gap) + Math.floor((cell - blob) / 2)
    const y0 = margin + r * (cell + gap) + Math.floor((cell - blob) / 2)
    for (let y = y0; y < y0 + blob; y++) for (let x = x0; x < x0 + blob; x++) data[y * width + x] = 1
  }
  return { width, height, data }
}

describe('maskFromRgba', () => {
  it('marks pixels above the alpha threshold as drawn', () => {
    const rgba = new Uint8ClampedArray([0, 0, 0, 0, 9, 9, 9, 255, 1, 1, 1, 8, 1, 1, 1, 9])
    expect([...maskFromRgba(rgba, 4, 1).data]).toEqual([0, 1, 0, 1])
  })
})

describe('suggestGrids', () => {
  it('finds the cell size of a regular sheet from its transparent gutters', () => {
    const mask = sheet(8, 4, 32, 20)
    const [best] = suggestGrids(mask.width, mask.height, mask)
    expect(best).toMatchObject({ frameWidth: 32, frameHeight: 32, margin: 0, spacing: 0, columns: 8, rows: 4, basis: 'gutters' })
  })

  it('still finds cells when drawings touch the cell edges here and there', () => {
    const mask = sheet(8, 4, 32, 20)
    // A few pixels in each row reach the bottom edge of their cell, touching the drawing below.
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 8; c++) {
        const x = c * 32 + 15
        for (let y = r * 32 + 26; y < r * 32 + 38; y++) mask.data[y * mask.width + x] = 1
      }
    expect(suggestGrids(mask.width, mask.height, mask)[0]).toMatchObject({ frameWidth: 32, frameHeight: 32 })
  })

  it('prefers the real cell over half or double sizes', () => {
    const mask = sheet(6, 2, 24, 18)
    expect(suggestGrids(mask.width, mask.height, mask)[0]!.frameWidth).toBe(24)
  })

  it('detects margin and spacing', () => {
    const mask = sheet(5, 3, 16, 16, 2, 2)
    const [best] = suggestGrids(mask.width, mask.height, mask)
    expect(best).toMatchObject({ frameWidth: 16, frameHeight: 16, margin: 2, spacing: 2, columns: 5, rows: 3 })
  })

  it('handles tall frames in a single strip', () => {
    const width = 6 * 48
    const height = 64
    const data = new Uint8Array(width * height)
    for (let c = 0; c < 6; c++) for (let y = 10; y < 60; y++) for (let x = c * 48 + 8; x < c * 48 + 40; x++) data[y * width + x] = 1
    const [best] = suggestGrids(width, height, { width, height, data })
    expect(best).toMatchObject({ frameWidth: 48, frameHeight: 64, columns: 6, rows: 1 })
  })

  it('skips empty cells at the end with a frame count', () => {
    const mask = sheet(4, 3, 16, 10, 0, 0, 10)
    const [best] = suggestGrids(mask.width, mask.height, mask)
    expect(best).toMatchObject({ frameWidth: 16, columns: 4, rows: 3, count: 10 })
  })

  it('falls back to sizes that divide an opaque image, square and common sizes first', () => {
    const suggestions = suggestGrids(256, 128, null)
    expect(suggestions.length).toBeGreaterThan(0)
    expect(suggestions[0]!.basis).toBe('size')
    expect(suggestions[0]!.frameWidth).toBe(suggestions[0]!.frameHeight)
    for (const s of suggestions) {
      expect(256 % s.frameWidth).toBe(0)
      expect(128 % s.frameHeight).toBe(0)
    }
  })

  it('returns nothing for an empty image size', () => {
    expect(suggestGrids(0, 10)).toEqual([])
  })
})

describe('emptyFrames and contentBounds', () => {
  it('reports cells without drawn pixels', () => {
    const mask = sheet(3, 1, 8, 4, 0, 0, 2)
    const rects = gridRects({ frameWidth: 8, frameHeight: 8, margin: 0, spacing: 0, columns: 3, rows: 1 })
    expect(emptyFrames(mask, rects)).toEqual([false, false, true])
    expect(contentBounds(mask, rects[0]!)).toEqual({ x: 2, y: 2, width: 4, height: 4 })
    expect(contentBounds(mask, rects[2]!)).toBeNull()
  })
})

describe('detectIslands', () => {
  it('finds separate sprites in reading order', () => {
    const mask = maskFromRows(['..........', '.##....##.', '.##....##.', '..........', '....###...', '....###...'])
    expect(detectIslands(mask, { minPixels: 1, joinDistance: 0 })).toEqual([
      { x: 1, y: 1, width: 2, height: 2 },
      { x: 7, y: 1, width: 2, height: 2 },
      { x: 4, y: 4, width: 3, height: 2 },
    ])
  })

  it('treats diagonal touches as connected and joins nearby parts', () => {
    const mask = maskFromRows(['#.....', '.#....', '..#.#.', '......'])
    expect(detectIslands(mask, { minPixels: 1, joinDistance: 0 })).toHaveLength(2)
    expect(detectIslands(mask, { minPixels: 1, joinDistance: 1 })).toEqual([{ x: 0, y: 0, width: 5, height: 3 }])
  })

  it('drops specks smaller than minPixels and pads within the image', () => {
    const mask = maskFromRows(['#.......', '........', '....##..', '....##..'])
    expect(detectIslands(mask, { minPixels: 2, joinDistance: 0, padding: 1 })).toEqual([{ x: 3, y: 1, width: 4, height: 3 }])
  })
})

describe('readingOrder', () => {
  it('groups rectangles into rows by their middle', () => {
    const rects = [
      { x: 50, y: 2, width: 10, height: 10 },
      { x: 0, y: 30, width: 10, height: 10 },
      { x: 10, y: 0, width: 10, height: 14 },
    ]
    expect(readingOrder(rects).map((r) => r.x)).toEqual([10, 50, 0])
  })
})

describe('autoCut', () => {
  const rgba = (rows: readonly string[]) => {
    const width = rows[0]!.length
    const data = new Uint8ClampedArray(width * rows.length * 4)
    rows.forEach((row, y) => [...row].forEach((c, x) => { if (c !== '.') data.set([200, 50, 50, 255], (y * width + x) * 4) }))
    return { width, height: rows.length, data }
  }
  it('cuts a strip of drawings along the empty space between them', () => {
    const strip = rgba([
      '........................',
      '.####....####....####...',
      '.####....####....####...',
      '..##......##......##....',
      '........................',
      '........................',
    ])
    const cut = autoCut(strip)
    expect(cut?.frames.length).toBe(3)
    expect(cut?.frames[0]).toEqual({ x: 0, y: 0, width: 8, height: 6 })
    expect(cut?.frames[2]?.x).toBe(16)
  })
  it('leaves a single picture alone', () => {
    expect(autoCut(rgba(['......', '.####.', '.####.', '......']))).toBeNull()
  })
})
