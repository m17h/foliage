import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DockMotion, lerpPx, planDockMove, type DockMotionHost, type DockPx } from './dock-motion'

const sum = (px: DockPx) => Object.values(px).reduce((a, b) => a + b, 0)

describe('planning a dock move', () => {
  it('opens a panel from nothing, its content at full size from the start', () => {
    const move = planDockMove({ center: 1000 }, { center: 700, inspector: 300 }, 'center')!
    expect(move.from).toEqual({ center: 1000, inspector: 0 })
    expect(move.pins).toEqual({ inspector: 300 })
    expect(move.opening).toBe(true)
  })
  it('closes a panel with its content at the size it had', () => {
    const move = planDockMove({ center: 700, inspector: 300 }, { center: 1000, inspector: 0 }, 'center')!
    expect(move.pins).toEqual({ inspector: 300 })
    expect(move.opening).toBe(false)
  })
  it('keeps the full content size when an opening panel is closed halfway', () => {
    const move = planDockMove({ center: 880, inspector: 120 }, { center: 1000, inspector: 0 }, 'center', { inspector: 300 })!
    expect(move.from.inspector).toBe(120)
    expect(move.pins.inspector).toBe(300)
  })
  it('leaves panels that keep their size alone, and plans nothing when nothing moves', () => {
    const move = planDockMove({ hierarchy: 232, center: 900, agent: 272 }, { hierarchy: 232, center: 772, agent: 400 }, 'center')!
    expect(move.pins).toEqual({ agent: 400 })
    expect(planDockMove({ center: 700, agent: 300 }, { center: 700, agent: 300.2 }, 'center')).toBeNull()
  })
  it('fills the whole width at every moment', () => {
    const move = planDockMove({ hierarchy: 232, center: 968 }, { hierarchy: 0, center: 900, agent: 300 }, 'center')!
    for (const t of [0, 0.2, 0.5, 0.9, 1]) expect(sum(lerpPx(move.from, move.to, t))).toBeCloseTo(1200)
  })
})

/** Animations whose progress the test sets. */
function setup() {
  let progress = 0
  const live = new Set<object>()
  const ended: Array<() => void> = []
  const element = () => {
    const attributes = new Map<string, string>()
    return {
      style: {} as Record<string, string>,
      attributes,
      setAttribute: (k: string, v: string) => void attributes.set(k, v),
      removeAttribute: (k: string) => void attributes.delete(k),
      animate(keyframes: Array<{ flexGrow: string }>) {
        const animation = {
          keyframes,
          effect: { getComputedTiming: () => ({ progress }) },
          finished: new Promise<void>((resolve) => ended.push(resolve)),
          cancel: () => void live.delete(animation),
        }
        live.add(animation)
        return animation
      },
    }
  }
  const panels: Record<string, ReturnType<typeof element>> = { hierarchy: element(), center: element(), inspector: element() }
  const contents: Record<string, ReturnType<typeof element>> = { hierarchy: element(), inspector: element() }
  const onSettled = vi.fn()
  const motion = new DockMotion({
    axis: 'horizontal',
    center: 'center',
    anchorEnd: new Set(['hierarchy']),
    panel: (id: string) => panels[id] ?? null,
    content: (id: string) => contents[id] ?? null,
    onSettled,
  } as unknown as DockMotionHost)
  return { motion, panels, contents, live, onSettled, at: (p: number) => (progress = p), end: async () => (ended.splice(0).forEach((f) => f()), await new Promise((r) => setTimeout(r, 0))) }
}

const tokens = (reduced: boolean) => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (name: string) => (name === '--ease-panel' ? 'linear' : '200ms') }))
}

describe('the docks’ motion', () => {
  beforeEach(() => tokens(false))
  afterEach(() => vi.unstubAllGlobals())
  const shown = { hierarchy: 200, center: 800 }
  const opened = { hierarchy: 200, center: 500, inspector: 300 }
  const closed = { hierarchy: 200, center: 800, inspector: 0 }

  it('draws the move over the layout, then lets go of everything', async () => {
    const t = setup()
    expect(t.motion.start(shown, opened)).toBe(true)
    expect(t.live.size).toBe(3)
    expect(t.contents.inspector!.style).toMatchObject({ position: 'absolute', width: '300px', left: '0' })
    expect(t.contents.hierarchy!.style.position).toBe('')
    t.at(1)
    await t.end()
    expect(t.onSettled).toHaveBeenCalledTimes(1)
    expect(t.live.size).toBe(0)
    expect(t.motion.active).toBe(false)
    expect(t.contents.inspector!.style).toMatchObject({ position: '', width: '', left: '' })
    expect(t.panels.inspector!.attributes.size).toBe(0)
  })

  it('goes on from the sizes on screen when open, close, open come in a row, and settles once', async () => {
    const t = setup()
    t.motion.start(shown, opened)
    t.at(0.5)
    expect(t.motion.shown()).toEqual({ hierarchy: 200, center: 650, inspector: 150 })
    t.motion.start(shown, closed)
    t.at(0)
    expect(t.motion.shown()).toEqual({ hierarchy: 200, center: 650, inspector: 150 })
    expect(t.contents.inspector!.style.width).toBe('300px')
    t.at(0.5)
    t.motion.start(shown, opened)
    t.at(0)
    expect(t.motion.shown()).toEqual({ hierarchy: 200, center: 725, inspector: 75 })
    expect(t.live.size).toBe(3)
    t.at(1)
    await t.end()
    expect(t.motion.shown()).toBeNull()
    expect(t.onSettled).toHaveBeenCalledTimes(1)
  })

  it('ends at once when a divider is grabbed', () => {
    const t = setup()
    t.motion.start(shown, opened)
    t.at(0.3)
    t.motion.finish()
    expect(t.onSettled).toHaveBeenCalledWith(true)
    expect(t.live.size).toBe(0)
  })

  it('does not move with reduced motion', () => {
    tokens(true)
    const t = setup()
    expect(t.motion.start(shown, opened)).toBe(false)
    expect(t.live.size).toBe(0)
  })
})
