/**
 * One short line per 2D layer for `describe_scene`: what the AI needs to see
 * without reading the scene file (order, parallax, fill, who locked it, how
 * many objects it holds). Settings at their defaults are left out.
 */
import type { SceneDoc } from '../scene'
import { layerLockedBy } from '../scene-locks'
import { entityLayers, isLayered, sceneLayers } from './ops'

type Doc = Pick<SceneDoc, 'mode' | 'entities' | 'layers'>

const vec = (v: readonly number[]) => v.map((n) => Math.round(n * 100) / 100).join(',')

/** Lines back to front, e.g. `sky "Sky": parallax 0,0; fill gradient; 1 object; locked by the engine (yours to change)`. Empty for scenes without layers (3D, or 2D without `layers`). */
export function layerSummary(doc: Doc): string[] {
  if (!isLayered(doc)) return []
  const counts = new Map<string, number>()
  for (const id of entityLayers(doc).values()) counts.set(id, (counts.get(id) ?? 0) + 1)
  return sceneLayers(doc).map((l) => {
    const parts: string[] = []
    if (!l.visible) parts.push('hidden')
    if (l.parallax[0] !== 1 || l.parallax[1] !== 1) parts.push(`parallax ${vec(l.parallax)}`)
    if (l.opacity !== 1) parts.push(`opacity ${vec([l.opacity])}`)
    if (l.mix !== 'normal') parts.push(`mix ${l.mix}`)
    if (l.tint.toLowerCase() !== '#ffffff') parts.push(`tint ${l.tint}`)
    if (l.fill) parts.push(`fill ${l.fill.kind}`)
    if (l.drift[0] || l.drift[1]) parts.push(`drift ${vec(l.drift)}`)
    if (l.offset[0] || l.offset[1]) parts.push(`offset ${vec(l.offset)}`)
    if (l.repeat !== 'none') parts.push(`repeat ${l.repeat}`)
    if (l.light) parts.push('lit')
    if (l.haze && l.haze.amount > 0) parts.push(`haze ${l.haze.color} ${vec([l.haze.amount])}`)
    if (l.blur) parts.push(`blur ${vec([l.blur])}${l.blurPixelArt ? ' (pixel art too)' : ''}`)
    const n = counts.get(l.id) ?? 0
    parts.push(`${n} object${n === 1 ? '' : 's'}`)
    const by = layerLockedBy(l)
    if (by === 'user') parts.push('locked by the user')
    else if (by === 'engine') parts.push('locked by the engine (not pickable; yours to change)')
    return `${l.id} "${l.name}": ${parts.join('; ')}`
  })
}
