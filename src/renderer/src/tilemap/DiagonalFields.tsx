import { useEffect, useState } from 'react'
import { loadSheet } from '@runtime/tilemap/sheets'
import type { TilemapDoc } from '@shared/tilemap/format'
import { Checkbox } from '@/components/ui'
import { readProjectBytes } from './views'
import { setTerrainDiagonals } from './light-actions'

/** The map's own tile sets (not the built-in ground): draw one-cell steps as straight diagonals, per set. */
export function DiagonalFields({ file, doc }: { file: string; doc: TilemapDoc }) {
  /** Terrains that can, and what their tile set says when the map does not. */
  const [sets, setSets] = useState<Record<string, boolean>>({})
  const own = doc.terrains.filter((t) => t.source?.includes('#'))
  const key = `${doc.look}|${doc.view}|${own.map((t) => `${t.id}=${t.source}`).join(',')}`
  useEffect(() => {
    let live = true
    void Promise.all(own.map(async (t) => {
      const atlas = await loadSheet(t.source!.slice(0, t.source!.lastIndexOf('#')), doc, readProjectBytes)
      const pics = atlas && (atlas.terrains.get(t.source!) ?? [...atlas.terrains.values()][0])
      return pics?.diagonals ? [[t.id, pics.diagonals.on] as const] : []
    })).then((found) => { if (live) setSets(Object.fromEntries(found.flat())) })
    return () => { live = false }
    // `key` holds what of the map this depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const shown = own.filter((t) => t.id in sets)
  if (!shown.length) return null
  return (
    <div className="flex flex-col gap-1" data-testid="tilemap-diagonals">
      <p className="text-xs text-fg-subtle">Straight diagonals instead of steps</p>
      {shown.map((t) => (
        <Checkbox key={t.id} checked={t.diagonals ?? sets[t.id]!} label={t.id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())} onCheckedChange={(v) => setTerrainDiagonals(file, t.id, v === true)} />
      ))}
    </div>
  )
}
