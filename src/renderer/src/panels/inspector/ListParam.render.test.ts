/** Renders list and table parameters to markup: rows, columns, folded summaries and notes (no DOM needed). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BehaviorInfoSchema } from '@shared/behavior'
import type { ListParamSpec } from './list-model'
import type { Overrides } from './behavior-model'

// The editor's modules reach for the app bridge when loaded; markup needs none of it.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window = { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => null } }
})
const { TooltipProvider } = await import('@/components/ui')
const { ListParam } = await import('./ListParam')

const info = BehaviorInfoSchema.parse({
  name: 'Spawner',
  params: {
    waves: {
      type: 'list',
      itemLabel: 'Wave',
      label: 'Waves',
      fields: { enemy: { type: 'object', label: 'Enemy' }, count: { type: 'number', default: 3, min: 1, max: 50 }, fast: { type: 'boolean' } },
      default: [{ enemy: 'assets/objects/slime.object.json', count: 5 }],
    },
    shop: {
      type: 'list',
      itemLabel: 'Item',
      fields: { name: { type: 'string' }, price: { type: 'number', unit: 'coins' }, at: { type: 'vec3' }, color: { type: 'color' } },
      default: [{ name: 'Sword', price: 30 }],
    },
    lines: { type: 'list', item: { type: 'string', multiline: true }, default: ['Hello!', 'Bye'] },
  },
})

function render(key: string, overridesList: (Overrides | undefined)[], ids = overridesList.map((_, i) => `e${i}`)) {
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(ListParam, { ids, behavior: 'Spawner', behaviorTitle: 'Spawner', paramKey: key, spec: info.params[key] as ListParamSpec, overridesList })),
  )
}

const count = (html: string, text: string) => html.split(text).length - 1

describe('list parameter on the card', () => {
  it('shows a short table as columns with headings, one row per item', () => {
    const html = render('waves', [{ waves: [{ count: 2 }, { count: 4 }] }])
    expect(html).toContain('2 waves')
    expect(html).toContain('>Enemy<')
    expect(html).toContain('>Count<')
    expect(count(html, 'role="listitem"')).toBe(2)
    expect(html).toContain('aria-label="Add wave"')
  })

  it('folds a long table to summaries', () => {
    const html = render('shop', [undefined])
    expect(html).toContain('1 item')
    expect(html).toContain('Sword · 30 coins · 0, 0, 0')
    expect(html).toContain('aria-expanded="false"')
  })

  it('shows simple lists one control per row, and says when a saved value is not a list', () => {
    expect(count(render('lines', [undefined]), 'role="listitem"')).toBe(2)
    const html = render('lines', [{ lines: 'Hi there' }])
    expect(html).toContain('isn’t a list')
    expect(html).toContain('Hi there')
  })

  it('says when the selected objects have different lists', () => {
    const html = render('lines', [{ lines: ['a'] }, { lines: ['a', 'b'] }])
    expect(html).toContain('different lists')
    expect(html).toContain('(differs)')
  })

  it('offers Add when the list is empty', () => {
    const html = render('lines', [{ lines: [] }])
    expect(html).toContain('No items')
    expect(html).toContain('Add item')
  })
})
