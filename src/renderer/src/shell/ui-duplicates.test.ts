import { describe, expect, it } from 'vitest'
import { VIEWPORT_KEYS } from './shortcut-table'
import appMenus from './AppMenus.tsx?raw'
import welcome from './Welcome.tsx?raw'
import quickStart from '../learn/QuickStart.tsx?raw'
import terrainOverlay from '../terrain/TerrainOverlay.tsx?raw'
import tileOverlay from '../tilemap/TileOverlay.tsx?raw'
import paintBar from '../surfaces/PaintBar.tsx?raw'
import worldOverlays from '../world/ui/WorldOverlays.tsx?raw'
import shapingOverlay from '../splats/edit/ShapingOverlay.tsx?raw'

// Source text of the components (they need a window to run); the checks are about what they wire up.
const SOURCES: Record<string, string> = {
  'shell/AppMenus.tsx': appMenus, 'shell/Welcome.tsx': welcome, 'learn/QuickStart.tsx': quickStart,
  'terrain/TerrainOverlay.tsx': terrainOverlay, 'tilemap/TileOverlay.tsx': tileOverlay, 'surfaces/PaintBar.tsx': paintBar,
  'world/ui/WorldOverlays.tsx': worldOverlays, 'splats/edit/ShapingOverlay.tsx': shapingOverlay,
}
const src = (path: string) => SOURCES[path]!

describe('one way to each thing (B24)', () => {
  it('lists the AI panel once in the View menu', () => {
    const menus = src('shell/AppMenus.tsx')
    const view = menus.slice(menus.indexOf('function ViewMenu'))
    const panelItems = menus.slice(menus.indexOf('const PANEL_ITEMS'), menus.indexOf('function ViewMenu'))
    expect(panelItems).toContain("command: 'panel.agent'")
    // "Ask the AI" (Ctrl+L) still works from the keyboard and Find; it is not a second menu item.
    expect(view).not.toContain('id="agent.focus"')
  })

  it('does not offer the Lantern Hollow demo twice on Welcome', () => {
    const quick = src('learn/QuickStart.tsx')
    expect(quick).not.toMatch(/Play a demo|openDemo|lantern-hollow/)
    // The demo cards stay under Start here.
    expect(src('shell/Welcome.tsx')).toContain('<DemoCards />')
  })
})

describe('E: eraser while a brush is out, Rotate otherwise (B25)', () => {
  it('documents the takeover of Rotate while a brush is out', () => {
    expect(VIEWPORT_KEYS.find((k) => k.keys === 'E')).toMatchObject({ when: 'A brush is out', replaces: 'tool.rotate' })
  })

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
