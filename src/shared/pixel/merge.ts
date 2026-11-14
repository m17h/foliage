/**
 * Three-way merge of pixel documents: what someone else wrote to the file
 * (`theirs`), what the editor has unsaved (`ours`) and what both started
 * from (`base`). Cel by cel: a cel only one side changed takes that side;
 * a cel both changed keeps ours (the user's open work wins) and is reported.
 * Document settings merge the same way, field by field. When the canvas
 * size, layer set or frame count changed on both sides, the structure
 * follows theirs and our pixel edits are kept where the layer and frame
 * still exist.
 */
import type { PixelDoc } from './format'

function sameCel(a: Uint8Array | null | undefined, b: Uint8Array | null | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return !a && !b ? true : isEmpty(a ?? b!)
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function isEmpty(c: Uint8Array): boolean {
  for (let i = 0; i < c.length; i++) if (c[i]) return false
  return true
}

const json = (v: unknown) => JSON.stringify(v)

export interface PixelMergeResult {
  doc: PixelDoc
  /** Cels both sides changed, where ours was kept: "l1 frame 3". */
  conflicts: string[]
}

export function mergePixelDocs(base: PixelDoc, ours: PixelDoc, theirs: PixelDoc): PixelMergeResult {
  const conflicts: string[] = []
  const pick = <K extends keyof PixelDoc>(key: K): PixelDoc[K] => {
    const b = json(base[key])
    if (json(ours[key]) === b) return theirs[key]
    if (json(theirs[key]) === b) return ours[key]
    if (json(ours[key]) !== json(theirs[key])) conflicts.push(`${String(key)} (kept yours)`)
    return ours[key]
  }
  const sameShape = (a: PixelDoc, b: PixelDoc) => a.width === b.width && a.height === b.height && a.frames.length === b.frames.length &&
    json(a.layers.map((l) => l.id)) === json(b.layers.map((l) => l.id))
  // Structure: whoever changed it wins; theirs when both did.
  const structureFrom = sameShape(ours, base) ? theirs : sameShape(theirs, base) ? ours : theirs
  if (!sameShape(ours, base) && !sameShape(theirs, base) && !sameShape(ours, theirs)) conflicts.push('canvas size, layers or frames changed on both sides (kept the file\'s)')
  const doc: PixelDoc = {
    ...structureFrom,
    palette: pick('palette'),
    ramps: pick('ramps'),
    animations: structureFrom.frames.length === ours.frames.length && structureFrom.frames.length === theirs.frames.length ? pick('animations') : structureFrom.animations,
    pivot: pick('pivot'),
    light: pick('light'),
    export: pick('export'),
    references: pick('references'),
    scripts: pick('scripts'),
    notes: pick('notes'),
    frames: structureFrom.frames.length === ours.frames.length && structureFrom.frames.length === theirs.frames.length ? pick('frames') : structureFrom.frames,
    layers: structureFrom.layers.map((layer) => {
      const b = base.layers.find((l) => l.id === layer.id)
      const o = ours.layers.find((l) => l.id === layer.id)
      const t = theirs.layers.find((l) => l.id === layer.id)
      if (!b || !o || !t) return t ?? o ?? layer
      if (json(o) === json(b)) return t
      if (json(t) === json(b)) return o
      return o
    }),
    cels: {},
  }
  // The palette must cover every pixel value used: if the merged palette is shorter, the cels are theirs.
  const maxValue = doc.palette.length
  for (const layer of doc.layers) {
    const list: (Uint8Array | null)[] = []
    for (let f = 0; f < doc.frames.length; f++) {
      const b = base.cels[layer.id]?.[f]
      const o = ours.cels[layer.id]?.[f]
      const t = theirs.cels[layer.id]?.[f]
      const fits = (c: Uint8Array | null | undefined) => !c || (c.length === doc.width * doc.height && c.every((v) => v <= maxValue))
      let cel: Uint8Array | null | undefined
      if (structureFrom !== theirs && structureFrom !== ours) cel = t
      else if (sameCel(o, b)) cel = t
      else if (sameCel(t, b)) cel = o
      else if (sameCel(o, t)) cel = o
      else {
        cel = o
        conflicts.push(`${layer.id} frame ${f}`)
      }
      if (!fits(cel)) cel = fits(t) ? t : null
      list.push(cel ?? null)
    }
    doc.cels[layer.id] = list
  }
  return { doc, conflicts }
}
