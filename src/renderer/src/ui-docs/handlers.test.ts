import { describe, expect, it, vi } from 'vitest'

// The editor's bridge to the main process is not here in tests (nothing below writes files).
vi.mock('@/lib/bridge', () => ({ bridge: { on: () => () => undefined, invoke: async () => ({ ok: true }) } }))
import { ownScreen } from '@shared/ui-doc/own'
import { uiTemplate } from '@shared/ui-doc/templates'
import { outline, uiDocFile } from './handlers'

describe('ui_screen in the editor', () => {
  it('names files as UI documents in ui/, and refuses paths outside the project', () => {
    expect(uiDocFile('shop')).toBe('ui/shop.ui.json')
    expect(uiDocFile('ui/shop')).toBe('ui/shop.ui.json')
    expect(uiDocFile('menus\\pause.ui.json')).toBe('menus/pause.ui.json')
    expect(() => uiDocFile('../secret')).toThrow(/not a path in the project/)
  })

  it('answers with an outline: ids, types, texts, what buttons do, what shows when, what was set by hand', () => {
    const doc = { ...uiTemplate('shop'), hand: { 'buy-potion': ['text'] } }
    const text = outline('ui/shop.ui.json', doc)
    expect(text).toContain('ui/shop.ui.json "Shop" (screen, pauses)')
    expect(text).toContain('- buy-potion (button) "Potion · 5" → event buy, sound [set by hand: text]')
    const title = outline('ui/title.ui.json', ownScreen('title', { rules: { title: true }, hud: null, style: null, projectName: 'Lantern platformer' }))
    expect(title).toContain('- start (button) "Start" → start · shows when !rules.saved')
  })
})
