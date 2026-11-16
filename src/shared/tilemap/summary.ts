/** Plain facts about a tilemap for the AI (cells and world coordinates). */
import type { TilemapDoc } from './format'
import type { TilemapData } from './data'

export function tilemapSummary(name: string, id: string, file: string, doc: TilemapDoc, data: TilemapData, origin: readonly [number, number, number], maxPlaces = 60): string {
  const [ox, oy] = origin
  const lines: string[] = []
  lines.push(`Tilemap "${name}" (entity ${id}, file ${file}): ${doc.size[0]} x ${doc.size[1]} cells, ${doc.look} look, ${doc.view === 'top' ? 'top-down' : 'side view'}. Cell (x, y) counts right and DOWN from the top-left; world x = ${ox} + x + 0.5, world y = ${oy} - y - 0.5 (cell centers).`)
  const layerLines = doc.layers.map((layer, li) => {
    const counts = [...data.counts(li).entries()].sort((a, b) => b[1] - a[1])
    const named = counts.slice(0, 10).map(([v, n]) => `${v < 256 ? (doc.terrains[v - 1]?.id ?? '?') : (doc.tiles[v - 256] ?? '?')} ${n}`)
    return `${layer.id} (${layer.slot}${layer.collide ? '' : ', no collision'}${layer.visible ? '' : ', hidden'}): ${named.join(', ') || 'empty'}${counts.length > 10 ? ', …' : ''}`
  })
  lines.push(`Layers: ${layerLines.join('; ')}.`)
  if (doc.places.length) {
    const shown = doc.places.slice(0, maxPlaces).map((p) => `${p.id} ${p.x},${p.y}${p.w ? ` ${p.w}x${p.h ?? 1}` : ''}${p.facing ? ` ${p.facing}` : ''}${p.tags?.length ? ` [${p.tags.join(' ')}]` : ''}`)
    lines.push(`Places (${doc.places.length}): ${shown.join('; ')}${doc.places.length > maxPlaces ? '; …' : ''}.`)
  } else lines.push('Places: none.')
  return lines.join('\n')
}
