/** The code view's store (opening, line requests, the dock tab) and its lines as markup (no DOM needed). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The editor's modules reach for the app bridge when loaded; none of it is needed here.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window = { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => null } }
})
const { editorStore } = await import('@/store/editor')
const { layoutStore } = await import('@/shell/layout-store')
const { CODE_DOCK_HEIGHT, useCodeView, openCodeView, openEngineCode } = await import('./code-store')
const { CodeLines } = await import('./CodeLines')
const { findMatches, splitLines, tokenizeLines } = await import('./code-model')

beforeEach(() => {
  useCodeView.setState({ target: null })
  editorStore.setState({ bottomTab: 'assets', panels: { ...editorStore.getState().panels, bottom: false } })
})

describe('opening the code view', () => {
  it('shows the Code tab (opening the bottom dock) at the line asked for', () => {
    openCodeView('behaviors\\Player.ts', { line: 12 })
    const target = useCodeView.getState().target
    expect(target).toMatchObject({ source: 'project', path: 'behaviors/Player.ts', line: 12 })
    expect(editorStore.getState().bottomTab).toBe('code')
    expect(editorStore.getState().panels.bottom).toBe(true)
  })
  it('grows a short dock to show a dozen lines, never shrinks a tall one', () => {
    layoutStore.getState().setSizes({ bottom: 150 })
    openCodeView('game.ts')
    expect(layoutStore.getState().sizes.bottom).toBe(CODE_DOCK_HEIGHT)
    layoutStore.getState().setSizes({ bottom: 500 })
    openCodeView('game.ts')
    expect(layoutStore.getState().sizes.bottom).toBe(500)
  })
  it('counts every request, so opening the same file again jumps again', () => {
    openCodeView('game.ts', { line: 3 })
    const first = useCodeView.getState().target!.request
    openCodeView('game.ts', { line: 3 })
    expect(useCodeView.getState().target!.request).toBeGreaterThan(first)
  })
  it('opens built-in engine code by behavior name', () => {
    openEngineCode('Patroller')
    expect(useCodeView.getState().target).toMatchObject({ source: 'engine', name: 'Patroller', path: 'engine:Patroller.ts' })
  })
  it('closing goes back to Assets', () => {
    openCodeView('game.ts')
    useCodeView.getState().close()
    expect(useCodeView.getState().target).toBeNull()
    expect(editorStore.getState().bottomTab).toBe('assets')
  })
})

describe('code lines', () => {
  const text = "const speed = 4\n\n// jump\nfunction jump() { return speed }"
  const render = (props: Partial<Parameters<typeof CodeLines>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(CodeLines, {
        tokens: tokenizeLines(text, 'typescript'),
        wrap: false,
        matches: [],
        current: -1,
        selected: null,
        target: null,
        changed: null,
        ...props,
      }),
    )

  it('numbers every line and colors the code', () => {
    const html = render()
    for (const n of [1, 2, 3, 4]) expect(html).toContain(`data-line="${n}"`)
    expect(html).toContain('class="tk-keyword">const</span>')
    expect(html).toContain('tk-comment')
    expect(html).toContain('whitespace-pre')
  })
  it('wraps long lines when asked', () => {
    expect(render({ wrap: true })).toContain('whitespace-pre-wrap')
  })
  it('marks search hits, the current one, the line pointed at, selected and changed lines', () => {
    const matches = findMatches(splitLines(text), 'speed')
    const html = render({ matches, current: 1, target: 3, selected: { from: 1, to: 2 }, changed: { from: 4, to: 4, generation: 1 } })
    expect(html.match(/class="tk-identifier hit"/g)?.length).toBe(1)
    expect(html.match(/hit-current/g)?.length).toBe(1)
    expect(html).toMatch(/data-line="3" class="[^"]*line-target/)
    expect(html).toMatch(/data-line="1" class="[^"]*line-selected/)
    expect(html).toMatch(/data-line="2" class="[^"]*line-selected/)
    expect(html).toMatch(/data-line="4" class="[^"]*line-changed/)
    expect(html).not.toMatch(/data-line="3" class="[^"]*line-selected/)
  })
})
