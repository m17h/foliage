/**
 * Compact text descriptions of documents for agents: everything needed to
 * draw the next step (size, palette with indices and grid keys, ramps,
 * layers, frames, animations, scripts, references, quality warnings),
 * in as few tokens as possible.
 */
import { checkDocument } from './analysis'
import { toHex } from './color'
import type { PixelDoc } from './format'
import { compactFrames } from './ops'
import { formatGrid } from './textgrid'
import type { Rect } from './raster'
import { mergedFrame } from './analysis'
import { approvalsText } from './protect'

const lightName = ([x, y]: [number, number]) => `${y < -0.3 ? 'top' : y > 0.3 ? 'bottom' : ''}${Math.abs(x) > 0.3 && Math.abs(y) > 0.3 ? '-' : ''}${x < -0.3 ? 'left' : x > 0.3 ? 'right' : ''}` || 'front'

export function describePalette(doc: PixelDoc): string {
  if (!doc.palette.length) return 'Palette: empty (add colors with addColor / addRamp / setPalette).'
  const inRamp = new Map<number, string>()
  for (const r of doc.ramps) for (const v of r.colors) inRamp.set(v, r.name)
  const lines = ['Palette (index key name hex; 0 or "." = transparent):']
  const used = new Set<number>()
  for (const r of doc.ramps) {
    lines.push(`  ${r.name}: ${r.colors.map((v) => {
      used.add(v)
      const p = doc.palette[v - 1]!
      return `${v} "${p.key}" ${p.name} ${toHex(p.color)}`
    }).join(' | ')}${r.cycle ? `  [cycles: ${r.cycle.speed} steps/s, ${r.cycle.mode}${r.cycle.unevenness ? `, unevenness ${r.cycle.unevenness}` : ''}${r.cycle.reverse ? ', reversed' : ''}${r.cycle.smooth ? ', smooth' : ''}${r.cycle.on ? '' : ', off'}]` : ''}`)
  }
  const rest = doc.palette.map((_, i) => i + 1).filter((v) => !used.has(v))
  if (rest.length) lines.push(`  ${doc.ramps.length ? 'other' : 'colors'}: ${rest.map((v) => `${v} "${doc.palette[v - 1]!.key}" ${doc.palette[v - 1]!.name} ${toHex(doc.palette[v - 1]!.color)}`).join(' | ')}`)
  return lines.join('\n')
}

export function describeDoc(doc: PixelDoc, path: string, options: { checks?: boolean; scripts?: boolean } = {}): string {
  const lines: string[] = []
  const e = doc.export
  lines.push(`${path}: ${doc.width}x${doc.height} px, ${doc.layers.length} layer${doc.layers.length === 1 ? '' : 's'}, ${doc.frames.length} frame${doc.frames.length === 1 ? '' : 's'}; pivot [${doc.pivot.join(', ')}]; light from ${lightName(doc.light)}; export ${e.enabled ? `${e.image} + ${e.sheet}${e.normalMap ? ` + normal map ${e.normalMap}` : ''}, ${e.pixelsPerUnit} px/unit` : 'off'}.`)
  if (doc.notes) lines.push(`Notes: ${doc.notes.slice(0, 600)}`)
  lines.push(describePalette(doc))
  lines.push(`Layers (bottom to top): ${doc.layers.map((l) => {
    const n = (doc.cels[l.id] ?? []).filter(Boolean).length
    const flags = [!l.visible && 'hidden', l.locked && (l.lockedBy === 'ai' ? 'locked by you' : 'locked by the user: leave it'), l.opacity < 1 && `opacity ${l.opacity}`, l.blend !== 'normal' && l.blend, l.tags.length && `tags ${l.tags.join(',')}`].filter(Boolean)
    return `${l.id} "${l.name}" (${n ? `${n} cel${n === 1 ? '' : 's'}` : 'empty'}${flags.length ? `, ${flags.join(', ')}` : ''})`
  }).join('; ')}`)
  // Frames: group runs of equal duration.
  const groups: string[] = []
  for (let i = 0; i < doc.frames.length;) {
    let j = i
    while (j + 1 < doc.frames.length && doc.frames[j + 1]!.duration === doc.frames[i]!.duration) j++
    groups.push(`${j > i ? `${i}-${j}` : i}: ${doc.frames[i]!.duration} ms`)
    i = j + 1
  }
  lines.push(`Frames: ${groups.join(', ')}`)
  if (doc.animations.length) lines.push(`Animations: ${doc.animations.map((a) => `${a.name} ${a.from}-${a.to}${a.loop ? ' loop' : ' once'}${a.direction === 'pingpong' ? ' pingpong' : ''}${a.approved ? ' (approved)' : ''}`).join('; ')}`)
  const approvals = approvalsText(doc)
  if (approvals) lines.push(approvals)
  if (doc.references.length) lines.push(`References (not exported): ${doc.references.map((r) => `${r.id} ${r.image} -> canvas ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}${r.crop ? ` (crop ${r.crop.x},${r.crop.y} ${r.crop.w}x${r.crop.h})` : ''}`).join('; ')}`)
  if (doc.scripts.length) {
    lines.push(`Scripts: ${doc.scripts.map((s) => `${s.id} "${s.name}" -> ${s.layers.join(',') || 'nothing yet'}${s.uses.length ? ` uses ${s.uses.join(',')}` : ''} (seed ${s.seed}, ${s.source.split('\n').length} lines)`).join('; ')}`)
    if (options.scripts) for (const s of doc.scripts) lines.push(`--- script ${s.id} "${s.name}" ---\n${s.source}`)
  }
  if (options.checks !== false) {
    const report = checkDocument(doc)
    lines.push(report.issues.length ? `Quality checks:\n${report.issues.slice(0, 10).map((i) => `- ${i.message}`).join('\n')}` : 'Quality checks: no problems found.')
  }
  return lines.join('\n')
}

/** Grid rows of one layer (or the merged frame) as text, with a header naming the area. */
export function describeGrid(doc: PixelDoc, options: { layer?: string; frame?: number; rect?: Rect; merged?: boolean }): string {
  const frame = options.frame ?? 0
  const r = options.merged || !options.layer
    ? mergedFrame(doc, frame)
    : { width: doc.width, height: doc.height, data: doc.cels[options.layer]?.[frame] ?? new Uint8Array(doc.width * doc.height) }
  const rect = options.rect ?? { x: 0, y: 0, w: doc.width, h: doc.height }
  const rows = formatGrid(r, doc.palette, rect)
  const head = `${options.merged || !options.layer ? 'All visible layers' : `Layer ${options.layer}`}, frame ${frame}, x ${rect.x}-${rect.x + rect.w - 1}, y ${rect.y}-${rect.y + rect.h - 1} (one row per y; "." transparent):`
  // Column ruler (tens and units) so x positions can be read off exactly.
  const xs = Array.from({ length: rect.w }, (_, i) => rect.x + i)
  const tens = xs.map((x) => (x % 10 === 0 ? String(Math.floor(x / 10) % 10) : ' ')).join('')
  const units = xs.map((x) => String(x % 10)).join('')
  return `${head}\n  x ${tens}\n  x ${units}\n${rows.map((row, i) => `${String(rect.y + i).padStart(3)} ${row}`).join('\n')}`
}

export { compactFrames }
