/**
 * Hand-over to layered characters (rigs): a pixel document's layers as
 * parts. Each layer tagged `part:<name>` (or every visible layer when none
 * is tagged) becomes a part: its pixels cropped to their bounds as RGBA,
 * with where the crop sits on the canvas, per frame. A rig can use these
 * as part images; drawing a character with one layer per body part (head,
 * torso, arm-left...) and tagging them is all it takes.
 *
 * Entry point for the rig work: `pixelDocParts(doc, { frame })`.
 */
import { compositeCel, newImage, type Rgba8 } from './compose'
import { paletteLut, type PixelDoc } from './format'

export interface PixelPart {
  /** From the layer tag `part:<name>`, else the layer name. */
  name: string
  layerId: string
  /** Crop rectangle on the canvas (pixels, origin top-left). */
  rect: { x: number; y: number; w: number; h: number }
  image: Rgba8
  /** Draw order: 0 is the bottom layer. */
  order: number
}

export function partName(tags: readonly string[]): string | null {
  const tag = tags.find((t) => t.startsWith('part:'))
  return tag ? tag.slice(5) || null : null
}

/** Bounds of the drawn pixels of some cels, or null when they are empty. */
function boundsOf(cels: readonly Uint8Array[], width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (const cel of cels) {
    for (let i = 0; i < cel.length; i++) {
      if (!cel[i]) continue
      const x = i % width
      const y = (i - x) / width
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/**
 * Visible layers with pixels in a frame that are not tagged as parts while
 * others are: left out of `pixelDocParts` unless `untagged: 'body'`.
 */
export function untaggedLayers(doc: PixelDoc, frame = 0): string[] {
  if (!doc.layers.some((l) => partName(l.tags))) return []
  return doc.layers.filter((l) => !partName(l.tags) && l.visible && doc.cels[l.id]?.[frame]?.some((v) => v)).map((l) => l.name)
}

/**
 * The document's parts for one frame (empty layers are left out).
 * `untagged: 'body'` merges the visible layers not tagged as parts (when
 * some are) into one part, "body" (or "rest" when a part is called body).
 */
export function pixelDocParts(doc: PixelDoc, options: { frame?: number; untagged?: 'skip' | 'body' } = {}): PixelPart[] {
  const frame = options.frame ?? 0
  const lut = paletteLut(doc.palette)
  const tagged = doc.layers.some((l) => partName(l.tags))
  const out: PixelPart[] = []
  const rest: { layer: PixelDoc['layers'][number]; cel: Uint8Array; order: number }[] = []
  doc.layers.forEach((layer, order) => {
    const cel = doc.cels[layer.id]?.[frame]
    if (!cel) return
    const name = partName(layer.tags) ?? (tagged ? null : layer.visible ? layer.name : null)
    if (!name) {
      if (tagged && options.untagged === 'body' && layer.visible) rest.push({ layer, cel, order })
      return
    }
    const rect = boundsOf([cel], doc.width, doc.height)
    if (!rect) return
    const image = newImage(rect.w, rect.h)
    compositeCel(image, cel, doc.width, doc.height, lut, layer.opacity, 'normal', -rect.x, -rect.y)
    out.push({ name, layerId: layer.id, rect, image, order })
  })
  const rect = rest.length ? boundsOf(rest.map((r) => r.cel), doc.width, doc.height) : null
  if (rect) {
    const image = newImage(rect.w, rect.h)
    for (const r of rest) compositeCel(image, r.cel, doc.width, doc.height, lut, r.layer.opacity, 'normal', -rect.x, -rect.y)
    const name = out.some((p) => p.name === 'body') ? 'rest' : 'body'
    out.push({ name, layerId: rest[0]!.layer.id, rect, image, order: rest[0]!.order })
    out.sort((a, b) => a.order - b.order)
  }
  return out
}
