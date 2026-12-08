/**
 * A tiny stand-in page for tests of the gameplay UI (gameplay/ui.ts) in Node:
 * elements keep their style, data and markup as plain values, so a test can
 * draw the HUD and the screens and compare what they would show. Not shipped
 * in games (only tests import it).
 */
import { Vector3 } from 'three'
import type { Game } from '../api'
import { GameplayUI } from './ui'

export class FakeElement {
  style: Record<string, string> = {}
  dataset: Record<string, string> = {}
  children: FakeElement[] = []
  parentNode: FakeElement | null = null
  textContent = ''
  offsetWidth = 0
  onclick: unknown = null
  private html = ''
  constructor(
    readonly tagName: string,
    public rect = { left: 0, top: 0, width: 0, height: 0 },
  ) {}
  get innerHTML(): string {
    return this.html
  }
  set innerHTML(v: string) {
    this.html = v
  }
  appendChild(child: FakeElement): FakeElement {
    this.children.push(child)
    child.parentNode = this
    return child
  }
  remove(): void {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this)
  }
  get firstElementChild(): null {
    return null
  }
  get parentElement(): FakeElement | null {
    return this.parentNode
  }
  /** Elements appended under this one matching `[data-name]` or `[data-name="value"]` selectors (comma separated); markup set as text is not parsed. */
  querySelectorAll(selector = ''): FakeElement[] {
    const tests = selector.split(',').map((part) => /^\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(part.trim())).filter((m): m is RegExpExecArray => !!m)
    const key = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    const out: FakeElement[] = []
    const visit = (e: FakeElement) => {
      for (const child of e.children) {
        if (tests.some((m) => child.dataset[key(m[1]!)] !== undefined && (m[2] === undefined || child.dataset[key(m[1]!)] === m[2]))) out.push(child)
        visit(child)
      }
    }
    visit(this)
    return out
  }
  querySelector(): null {
    return null
  }
  /** Attributes (an image's src) are kept with the data. */
  setAttribute(name: string, value: string): void {
    this.dataset[`@${name}`] = value
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  getBoundingClientRect() {
    const r = this.rect
    return { ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top }
  }
}

/** Installs the stand-in `document` and frame timer (call in a test file's setup; returns a function that removes them). */
export function installFakeDom(): () => void {
  const g = globalThis as Record<string, unknown>
  const before = { document: g.document, requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: g.cancelAnimationFrame }
  g.document = { createElement: (tag: string) => new FakeElement(tag) }
  g.requestAnimationFrame = () => 0
  g.cancelAnimationFrame = () => {}
  return () => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete g[k]
      else g[k] = v
    }
  }
}

/** A game the UI can draw for: a player with Health (3 of 5), coins in the bag and still in the scene, the keyboard. */
export function fakeGame(width = 960, height = 540, options: { sceneMode?: '2d' | '3d'; health?: { amount: number; max: number } } = {}): Game & { ui: FakeElement } {
  const health = options.health ?? { amount: 3, max: 5 }
  const player = {
    destroyed: false,
    active: true,
    parent: null,
    get: (name: string) => (name === 'Health' ? { amount: health.amount, max: health.max, fraction: health.amount / health.max } : null),
    getWorldPosition: (v: Vector3) => v.set(0, 0, 0),
  }
  const pickup = { destroyed: false, active: true, get: () => ({ holds: { name: 'coins', amount: 7, again: false } }) }
  const ui = new FakeElement('div', { left: 0, top: 0, width, height })
  const game = {
    ui,
    sceneMode: options.sceneMode ?? '2d',
    time: { frame: 1, scale: 1 },
    input: { device: 'keyboard', hint: (action: string) => ({ interact: 'E', jump: 'Space', pause: 'Esc' })[action] ?? action },
    url: (path: string) => `game://${path}`,
    camera: { updateMatrixWorld() {} },
    findByBehavior: (name: string) => (name === 'PlatformerCharacter' ? [player] : name === 'Pickup' ? [pickup] : []),
    findByTag: () => [],
  }
  return game as unknown as Game & { ui: FakeElement }
}

/** Everything under an element as plain data (tag, style, data, markup, children), for comparing. */
export function dump(el: FakeElement): unknown {
  return {
    tag: el.tagName,
    style: Object.fromEntries(Object.entries(el.style).filter(([, v]) => v !== '' && v !== undefined).sort(([a], [b]) => a.localeCompare(b))),
    data: { ...el.dataset },
    html: el.innerHTML || el.textContent || undefined,
    children: el.children.map(dump),
  }
}

/** A gameplay UI drawn on the stand-in page (the HUD on). */
export function fakeUI(game: Game): GameplayUI {
  return new GameplayUI(game)
}
