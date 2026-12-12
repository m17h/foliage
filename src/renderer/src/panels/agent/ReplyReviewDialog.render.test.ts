import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ReplyFile, ReplyPart } from '@shared/reply-review'
import type { ReplyEnd } from '@/store/agent'
import { TooltipProvider } from '@/components/ui'
import { ReplyUndo } from './ReplyUndo'
import { ReviewFiles } from './ReplyReviewDialog'

const state = vi.hoisted(() => ({ busy: false }))
vi.mock('@/store/agent', () => ({ useAgentStore: () => state.busy }))
vi.mock('@/store/experiments', () => ({}))
vi.mock('@/store/scene', () => ({}))
vi.mock('@/store/project', () => ({}))
vi.mock('./lib/locate-reply-object', () => ({}))

const scene = 'scenes/main.scene.json'
const part: ReplyPart = {
  key: 'stall', title: 'Market stall', kind: 'object', words: 'renamed', change: 'changed', later: true, omitted: 0,
  fields: [{ label: 'Name', before: 'Old stall', after: 'Market stall', current: 'Pear stand' }],
}
const file: ReplyFile = { path: scene, group: 'objects', change: 'changed', later: true, parts: [part], omitted: 0 }
function markup(files: ReplyFile[], currentScene: string | null = scene) {
  return renderToStaticMarkup(createElement(ReviewFiles, {
    review: { files, omitted: 0 }, scene: currentScene, objects: new Set(['stall']), locate: vi.fn(),
  }))
}

describe('reviewing a reply', () => {
  it('only offers review with two saved versions and disables it during active replies', () => {
    const render = (patch: Partial<ReplyEnd>) => {
      const item: ReplyEnd = {
        kind: 'reply-end', id: 'r', turnId: 't', before: 'first', after: 'second', changed: 1, redo: null, ...patch,
      }
      return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ReplyUndo, { threadId: 'c', item })))
    }
    expect(render({ provider: 'codex' })).toContain('Review changes')
    expect(render({ provider: 'claude' })).toContain('Review changes')
    expect(render({ redo: 'restored' })).not.toContain('Review changes')
    expect(render({ after: null, changed: -1 })).not.toContain('Review changes')
    expect(render({ changed: 0 })).not.toContain('Review changes')
    state.busy = true
    try {
      expect(render({}).match(/<button[^>]*reply-review-open[^>]*>/)?.[0]).toContain('disabled')
    } finally {
      state.busy = false
    }
  })

  it('shows the reply and subsequent edits separately and only locates objects in the open scene', () => {
    const removed: ReplyPart = {
      ...part, key: 'sign', title: 'Old sign', change: 'removed', words: 'removed', later: false, fields: [],
      former: [{ position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1] }],
    }
    const mixed: ReplyFile = { ...file, conflict: 'both', parts: [removed, part] }
    const html = markup([mixed])
    for (const text of ['Old stall', 'Market stall', 'Pear stand', 'Changed again', 'You also edited', 'Show in World', 'Show former location']) {
      expect(html).toContain(text)
    }
    expect(html.indexOf('Market stall')).toBeLessThan(html.indexOf('Old sign'))
    expect(markup([mixed], null)).not.toContain('Show in World')
    expect(markup([mixed], 'scenes/other.scene.json')).not.toContain('Show former location')
  })

  it('makes preview limits and missing current versions clear and escapes file contents', () => {
    const html = markup([{ ...file, later: null, note: 'Preview unavailable', omitted: 3,
      parts: [{ ...part, title: '<b>untrusted</b>', later: false, fields: [], omitted: 1 }],
    }])
    expect(html).toContain('Could not check the current file')
    expect(html).toContain('Preview unavailable')
    expect(html).toContain('3 more changes')
    expect(html).toContain('1 more field')
    expect(html).not.toContain('<b>untrusted</b>')
    expect(html).toContain('&lt;b&gt;untrusted')
  })

  it('renders only available raster versions and handles empty comparisons', () => {
    const art = { ...file, path: 'art/bird.png', group: 'art' as const, images: { after: 'data:image/png;base64,AAAA' }, parts: [] }
    const html = markup([art])
    expect(html).toContain('After · art/bird.png')
    expect(html).not.toContain('Before · art/bird.png')
    expect(markup([])).toContain('No changes to review')
  })
})
