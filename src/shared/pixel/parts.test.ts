import { describe, expect, it } from 'vitest'
import { createPixelDoc } from './format'
import { setCels } from './ops'
import { pixelDocParts, untaggedLayers } from './parts'

describe('parts from layers', () => {
  it('names visible untagged layers and merges them into one body part on request', () => {
    let doc = createPixelDoc({ width: 8, height: 8, palette: [{ name: 'a', color: '#ff0000' }, { name: 'b', color: '#00ff00' }], layers: ['Head', 'Cloak', 'Boots'] })
    const [head, cloak, boots] = doc.layers
    doc = { ...doc, layers: doc.layers.map((l) => (l.id === head!.id ? { ...l, tags: ['part:head'] } : l)) }
    const cel = (x: number, y: number) => {
      const d = new Uint8Array(64)
      d[y * 8 + x] = 1
      return d
    }
    doc = setCels(doc, [{ layer: head!.id, frame: 0, data: cel(3, 1) }, { layer: cloak!.id, frame: 0, data: cel(2, 4) }, { layer: boots!.id, frame: 0, data: cel(5, 7) }]).doc
    expect(untaggedLayers(doc)).toEqual(['Cloak', 'Boots'])
    expect(pixelDocParts(doc).map((p) => p.name)).toEqual(['head'])
    const merged = pixelDocParts(doc, { untagged: 'body' })
    expect(merged.map((p) => p.name).sort()).toEqual(['body', 'head'])
    expect(merged.find((p) => p.name === 'body')!.rect).toEqual({ x: 2, y: 4, w: 4, h: 4 })
  })
})
