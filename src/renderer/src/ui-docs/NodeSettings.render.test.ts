import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { ownScreen } from '@shared/ui-doc/own'

vi.stubGlobal('window', { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => null } })
afterAll(() => { vi.unstubAllGlobals() })

// Server rendering normally reads the store's initial state, before a HUD is loaded.
let doc: ReturnType<typeof ownScreen>
const state = () => ({ docs: { hud: { doc } } })
vi.mock('./store', () => ({
  useUiDocs: (select: (s: ReturnType<typeof state>) => unknown) => select(state()),
}))

const { TooltipProvider } = await import('@/components/ui')
const { NodeSettings } = await import('./NodeSettings')

describe('counter inspector', () => {
  it.each([{}, { totals: false, showNames: true }])('shows the current options for counters only (%j)', (hud) => {
    doc = ownScreen('hud', { hud, rules: null, style: null, projectName: '' })
    const render = (id: string) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(NodeSettings, { path: 'hud', id })))
    const counters = render('counters')
    const checkbox = (label: string) => {
      const id = counters.match(new RegExp('<label[^>]*for="([^"]+)"[^>]*>' + label + '</label>'))?.[1]
      return counters.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'))?.[0]
    }
    expect(checkbox('Show totals')).toContain('aria-checked="' + (hud.totals ?? true) + '"')
    expect(checkbox('Show names')).toContain('aria-checked="' + (hud.showNames ?? false) + '"')
    expect(render('health')).not.toMatch(/Show totals|Show names/)
  })
})
