/**
 * The game palette in an inspector (tile maps, 2D kit things): its colors at a
 * glance and the way to change them (palette/PaletteDialog.tsx).
 */
import { Palette } from 'lucide-react'
import { Button } from '@/components/ui'
import { groupColor, PALETTE_GROUPS, paletteFingerprint, palettePreset, presetDoc } from '@shared/kit2d/palette'
import { openPaletteDialog, paletteStore } from './store'

const SHOWN = ['grass', 'leaves', 'earth', 'stone', 'water', 'roofs']

export function PaletteRow() {
  const saved = paletteStore((s) => s.saved)
  const preset = saved?.preset ? palettePreset(saved.preset) : undefined
  const same = !!saved && !!preset && paletteFingerprint({ ...presetDoc(preset.id), tiles: saved.tiles }) === paletteFingerprint(saved)
  const name = !saved ? 'Kit colors (every game alike)' : preset ? `${preset.name}${same ? '' : ', changed'}` : 'Own colors'
  return (
    <div className="flex items-center gap-2" data-testid="palette-row">
      <span className="flex h-4 w-20 shrink-0 overflow-hidden rounded-sm border border-line" aria-hidden>
        {SHOWN.map((id) => (
          <span key={id} className="flex-1" style={{ background: groupColor(saved, PALETTE_GROUPS.find((g) => g.id === id)!) }} />
        ))}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-fg-muted" title="Built-in tiles and 2D kit things in every scene use these colors">
        {name}
      </span>
      <Button size="sm" variant="ghost" icon={Palette} onClick={openPaletteDialog} data-testid="palette-open">
        Colors
      </Button>
    </div>
  )
}
