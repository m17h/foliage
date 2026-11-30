import { describe, expect, it } from 'vitest'
import { VIEWPORT_KEYS } from './shortcut-table'
import terrainOverlay from '../terrain/TerrainOverlay.tsx?raw'
import tileOverlay from '../tilemap/TileOverlay.tsx?raw'
import paintBar from '../surfaces/PaintBar.tsx?raw'
import worldOverlays from '../world/ui/WorldOverlays.tsx?raw'
import shapingOverlay from '../splats/edit/ShapingOverlay.tsx?raw'

// "One way to each thing" (B24: the AI panel once in the View menu, Lantern Hollow once on
// Welcome) is checked in the running app by the UI tests (scripts/ui-tests, scenarios 1 and 5).

// Source text of the brush overlays (they need a window to run); the check is about what they wire up.
const SOURCES: Record<string, string> = {
  'terrain/TerrainOverlay.tsx': terrainOverlay, 'tilemap/TileOverlay.tsx': tileOverlay, 'surfaces/PaintBar.tsx': paintBar,
  'world/ui/WorldOverlays.tsx': worldOverlays, 'splats/edit/ShapingOverlay.tsx': shapingOverlay,
}
const src = (path: string) => SOURCES[path]!

describe('E: eraser while a brush is out, Rotate otherwise (B25)', () => {
  it('documents the takeover of Rotate while a brush is out', () => {
    expect(VIEWPORT_KEYS.find((k) => k.keys === 'E')).toMatchObject({ when: 'A brush is out', replaces: 'tool.rotate' })
  })

  // The tile brush is also checked in the running app (UI tests, "Paints tiles on a tile map").
  it('every brush swallows E in the capture phase, so Rotate never switches mid-brush', () => {
    for (const file of ['terrain/TerrainOverlay.tsx', 'tilemap/TileOverlay.tsx', 'surfaces/PaintBar.tsx', 'world/ui/WorldOverlays.tsx', 'splats/edit/ShapingOverlay.tsx']) {
      const text = src(file)
      expect(text, file).toContain("window.addEventListener('keydown', onKey, true)")
      const branch = text.slice(text.indexOf("e.code === 'KeyE'"))
      const condition = branch.slice(0, branch.indexOf('{'))
      // Not limited to one brush mode: terrain sculpt and paint used to let E through to Rotate.
      expect(condition, file).not.toMatch(/mode ===/)
      expect(branch.slice(0, branch.indexOf('} else')), file).toContain('e.preventDefault()')
    }
  })
})
