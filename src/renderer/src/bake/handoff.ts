/**
 * "Continue in Pixel Studio": one baked animation in one direction becomes
 * an ordinary pixel document (`*.pixel.json`) for free-hand work: the bake's
 * palette, one frame per drawing with its timing, the sheet's pivot. The
 * document is the user's from then on: it is written beside the recipe under
 * its own name, exports to its own files, and is never touched by re-bakes
 * (the recipe keeps baking its own outputs, unchanged by this).
 */
import { toHex } from '@shared/pixel/color'
import { createPixelDoc, serializePixelDoc } from '@shared/pixel/format'
import { dirOf, recipeName } from '@shared/bake'
import { bridge } from '@/lib/bridge'
import type { PreparedBake, SequenceOut } from './engine'

export async function takeOverAnimation(recipePath: string, prepared: PreparedBake, sequence: SequenceOut, taken: ReadonlySet<string>): Promise<string> {
  const dir = dirOf(recipePath)
  const at = (file: string) => (dir ? `${dir}/${file}` : file)
  const stem = `${recipeName(recipePath)}-${sequence.animation}${sequence.direction ? `-${sequence.direction}` : ''}`.replace(/[^\w.-]+/g, '-').toLowerCase()
  let base = stem
  for (let n = 2; taken.has(at(`${base}.pixel.json`)) || taken.has(at(`${base}.png`)); n++) base = `${stem}-${n}`
  const { width, height, pivot } = prepared.canvas
  const palette = prepared.palette.colors.map((c, i) => ({ name: `c${i + 1}`, color: toHex(c) }))
  const ramps = prepared.palette.ramps.map((r, i) => ({ name: prepared.classes[i]?.key.replace('#', 'ramp-') ?? `ramp${i + 1}`, colors: [...new Set(r)] }))
  const frames = sequence.result.frames
  const doc = createPixelDoc({
    width,
    height,
    palette,
    ramps: ramps.filter((r) => r.colors.length > 1),
    layers: ['Baked'],
    frames: frames.length,
    base,
    normalMap: true,
    pixelsPerUnit: prepared.resolved.sheetPixelsPerUnit,
    pivot: [pivot[0] / width, (height - pivot[1]) / height],
  })
  doc.frames = sequence.plan.repeats.map((r) => ({ duration: Math.round((Math.max(1, r) / sequence.plan.fps) * 1000) }))
  const layer = doc.layers[0]!.id
  doc.cels[layer] = frames.map((f) => f.pixels.slice())
  doc.animations = [{ name: sequence.animation, from: 0, to: frames.length - 1, loop: sequence.plan.loop, direction: 'forward' }]
  doc.notes = `Taken over from the pixel-art bake ${recipePath} (${sequence.animation}${sequence.direction ? ` facing ${sequence.direction}` : ''}). This document no longer re-bakes when the model changes.`
  const path = at(`${base}.pixel.json`)
  const result = await bridge.invoke('project:writeFile', path, serializePixelDoc(doc))
  if (!result.ok) throw new Error(`Could not write ${path}: ${result.error}`)
  return path
}
