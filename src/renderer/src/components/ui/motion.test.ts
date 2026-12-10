/**
 * Leaving pictures (motion.ts) on a small stand-in for the page: what is put back when React removes
 * something, when nothing is, and what happens when it opens again meanwhile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class El {
  parentNode: El | null = null
  children: El[] = []
  attributes = new Map<string, string>()
  dataset: Record<string, string | undefined> = {}
  vars = new Map<string, string>()
  style = { setProperty: (k: string, v: string) => void this.vars.set(k, v) }
  listeners: Array<(event: { target: El }) => void> = []
  inert = false
  scrollTop = 0
  scrollLeft = 0
  rect = { left: 0, top: 0 }
  now = { opacity: '1', transform: 'none' }
  constructor(public className = '', motion?: string) {
    if (motion) this.dataset.motion = motion
  }
  get parentElement() { return this.parentNode }
  get childElementCount() { return this.children.length }
  get nextSibling(): El | null { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null }
  get isConnected(): boolean { return this === page || (this.parentNode?.isConnected ?? false) }
  insertBefore(el: El, next: El | null) {
    el.remove()
    this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, el)
    el.parentNode = this
  }
  append(...els: El[]) { for (const el of els) this.insertBefore(el, null); return this }
  remove() {
    if (!this.parentNode) return
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1)
    this.parentNode = null
    for (const el of this.all()) el.scrollTop = 0
  }
  all(): El[] { return [this, ...this.children.flatMap((c) => c.all())] }
  querySelectorAll(selector: string) {
    const name = /^\[([\w-]+)\]$/.exec(selector)?.[1]
    return this.all().slice(1).filter((el) => !name || el.attributes.has(name))
  }
  setAttribute(k: string, v: string) { this.attributes.set(k, v) }
  removeAttribute(k: string) { this.attributes.delete(k) }
  hasAttribute(k: string) { return this.attributes.has(k) }
  getBoundingClientRect() { return this.rect }
  addEventListener(_: string, f: (event: { target: El }) => void) { this.listeners.push(f) }
  ended() { for (const f of this.listeners) f({ target: this }) }
}

let page: El
let reduced = false
const { motionRef } = await import('./motion')

/** As React does it: the ref on mount; on removal the ref's cleanup, then the element is taken out, in one go. */
const mount = (el: El, at: El) => {
  at.append(el)
  return motionRef(el as never) as () => void
}
const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve))
const leaving = () => page.querySelectorAll('[data-leaving]')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  page = new El()
  reduced = false
  vi.stubGlobal('HTMLElement', El)
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
  vi.stubGlobal('document', { hidden: false, querySelectorAll: (s: string) => page.querySelectorAll(s) })
  vi.stubGlobal('getComputedStyle', (el: El) => el.now)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a thing that closes', () => {
  it('leaves an inert picture where it was, without its identity, and the picture goes when it has played', async () => {
    const before = new El()
    const bar = new El('bar', 'rise')
    const list = new El()
    list.scrollTop = 40
    list.setAttribute('data-testid', 'list')
    bar.append(list)
    bar.setAttribute('role', 'toolbar')
    const after = new El()
    page.append(before)
    const removed = mount(bar, page)
    page.append(after)
    removed()
    bar.remove()
    expect(page.children).toEqual([before, after])
    await tick()
    expect(page.children).toEqual([before, bar, after])
    expect(bar.inert).toBe(true)
    expect(bar.hasAttribute('role')).toBe(false)
    expect(list.hasAttribute('data-testid')).toBe(false)
    expect(list.scrollTop).toBe(40)
    bar.ended()
    expect(page.children).toEqual([before, after])
  })

  it('takes the box that only positions it along', async () => {
    const wrapper = new El()
    const bar = new El('bar', 'rise')
    page.append(wrapper)
    const removed = mount(bar, wrapper)
    removed()
    wrapper.remove()
    await tick()
    expect(page.children).toEqual([wrapper])
    expect(leaving()).toEqual([bar])
  })

  it('leaves nothing when the screen it was on went with it', async () => {
    const screen = new El().append(new El())
    page.append(screen)
    const removed = mount(new El('bar', 'rise'), screen)
    removed()
    screen.remove()
    await tick()
    expect(page.children).toEqual([])
  })

  it('leaves nothing when it was not removed (refs attached twice), or with reduced motion', async () => {
    const bar = new El('bar', 'rise')
    const removed = mount(bar, page)
    removed()
    await tick()
    expect(leaving()).toEqual([])
    expect(bar.inert).toBe(false)
    reduced = true
    removed()
    bar.remove()
    await tick()
    expect(page.children).toEqual([])
  })

  it('never stays, even if its animation does not end', async () => {
    const bar = new El('bar', 'rise')
    const removed = mount(bar, page)
    removed()
    bar.remove()
    await tick()
    expect(page.children).toEqual([bar])
    vi.advanceTimersByTime(1000)
    expect(page.children).toEqual([])
  })
})

describe('opened again while it leaves', () => {
  const close = async (bar: El, removed: () => void) => {
    removed()
    bar.remove()
    await tick()
  }
  it('starts from how the picture looks, which goes at once', async () => {
    const first = new El('bar', 'rise')
    await close(first, mount(first, page))
    first.now = { opacity: '0.4', transform: 'matrix(1, 0, 0, 1, 0, 6)' }
    const second = new El('bar', 'rise')
    mount(second, page)
    expect(page.children).toEqual([second])
    expect(second.vars.get('--motion-from-opacity')).toBe('0.4')
    expect(second.vars.get('--motion-from-transform')).toBe('matrix(1, 0, 0, 1, 0, 6)')
  })
  it('survives open, close, open, close and ends with nothing there', async () => {
    for (let i = 0; i < 4; i++) {
      const bar = new El('bar', 'rise')
      await close(bar, mount(bar, page))
      expect(page.children).toEqual([bar])
    }
    vi.advanceTimersByTime(1000)
    expect(page.children).toEqual([])
  })
  it('does not take over from something else: another place, another key', async () => {
    const plan = new El('screen', 'screen')
    plan.dataset.motionKey = 'plan'
    await close(plan, mount(plan, page))
    const controls = new El('screen', 'screen')
    controls.dataset.motionKey = 'controls'
    mount(controls, page)
    expect(page.children).toEqual([plan, controls])
    const far = new El('screen', 'screen')
    far.dataset.motionKey = 'plan'
    far.rect = { left: 400, top: 0 }
    mount(far, page)
    expect(leaving()).toEqual([plan])
  })
})
