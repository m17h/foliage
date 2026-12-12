import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CheckStep } from '@shared/play-checks'
import { TooltipProvider } from '@/components/ui'
import { Steps } from './Steps'

vi.mock('@/store/project', () => ({ useProjectStore: () => [] }))
vi.mock('@/panels/sprites/AssetThumb', () => ({ AssetThumb: () => null }))
vi.mock('@/terrain/store', () => ({ addWorldHistory: vi.fn() }))
vi.mock('@/store/scene', () => ({
  useSceneStore: (select: (state: unknown) => unknown) => select({ path: 'main.scene.json', doc: null, selection: [] }),
}))

function markup(steps: CheckStep[]) {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Steps, {
    steps, change: () => undefined, active: -1, failed: 1, busy: false,
  })))
}

describe('Play check fields', () => {
  it('keeps every step editable even with no matching object or scene in the project', () => {
    const html = markup([
      { kind: 'wait', ms: 50 },
      { kind: 'keys', keys: ['KeyE', 'ArrowRight'], ms: 200 },
      { kind: 'score', value: 10 },
      { kind: 'health', id: 'player', value: 5 },
      { kind: 'counter', name: 'apples', value: 3 },
      { kind: 'event', name: 'sold' },
      { kind: 'scene', path: 'market.scene.json' },
      { kind: 'object', id: 'basket', enabled: true },
    ])
    expect(html.match(/data-testid="check-step"/g)).toHaveLength(8)
    for (const label of ['Duration in milliseconds', 'Remove key 2', 'Expected score', 'Expected health', 'Expected count', 'Event name',
      'Expected scene', 'Object', 'Expected state', 'Move step 3 up', 'Move step 3 down', 'Remove step 3']) {
      expect(html).toContain('aria-label="' + label + '"')
    }
    expect(html).toContain('bg-danger-soft')
  })

  it('keeps missing inventory references visible and defaults the owner to player', () => {
    const html = markup([{ kind: 'item', inventory: 'bag', item: 'items/old-key', value: 0 }])
    for (const label of ['Inventory', 'Inventory owner', 'Data item', 'Expected item count']) {
      expect(html).toContain('aria-label="' + label + '"')
    }
    expect(html).toContain('value="player"')
    expect(html).toContain('Missing · items/old-key')
    expect(html).toContain('Add an inventory in Data first.')
  })

  it('gives a next action after the last step is removed', () => {
    expect(markup([])).toContain('Add a step')
  })
})
