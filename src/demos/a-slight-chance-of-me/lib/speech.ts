// What people say, on scraps of paper over their heads. A scrap finds the nearest free spot: never on your face,
// on another scrap, on a yellow tag or on the papers along the screen's edge.
import * as THREE from 'three'
import type { Game } from 'engine'
import { storm } from './town'

const STYLE = `
@font-face{font-family:Scribble;src:url(__B__);font-weight:700}
.scrap{position:absolute;left:0;top:0;max-width:15em;padding:.22em .62em .3em;font:700 clamp(15px,2.5vh,30px)/1.02 Scribble,'Comic Sans MS',cursive;color:#2b2342;background:#fbf3e1;
 border-radius:.55em .8em .5em .85em/.8em .5em .85em .55em;box-shadow:0 .12em 0 #2b234244,0 .25em .7em #0c082055;text-align:center;will-change:transform;pointer-events:none;white-space:pre-line;transform-origin:50% 100%}
.scrap::after{content:'';position:absolute;left:calc(50% + var(--tip,0px));bottom:-.42em;margin-left:-.35em;border:.36em solid transparent;border-top-color:#fbf3e1;border-bottom:0}
.scrap.loud{background:#2b2342;color:#ffe9a8}.scrap.loud::after{border-top-color:#2b2342}
.scrap.jitter{background:#ecd9bd}.scrap.jitter::after{border-top-color:#ecd9bd}`

/** A part of the screen, in pixels. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
interface Line {
  el: HTMLElement
  at: (v: THREE.Vector3) => THREE.Vector3
  owner: object
  shownFor: number
  life: number
  /** How far it stepped aside from its owner's head. */
  dx: number
  dy: number
  w: number
  h: number
  shown: boolean
}
export interface Speech {
  say(owner: object, at: (v: THREE.Vector3) => THREE.Vector3, text: string, seconds?: number, tone?: '' | 'loud' | 'jitter'): void
  update(dt: number): void
  clear(): void
  speaking(owner: object): boolean
  /** Keeps scraps off a part of the screen until it is called again with null. */
  keepClear(owner: object, box: Box | null): void
  /** The parts of the screen that papers along the edge take up. */
  readonly papers: ReadonlyMap<object, Box>
  /** The same for a paper on the screen, which tags step round too. */
  paper(owner: object, box: Box | null): void
}
const layers = new WeakMap<object, { talk: Speech; root: HTMLElement }>()
const GAP = 6
const meets = (a: Box, b: Box) => a.left < b.right + GAP && a.right > b.left - GAP && a.top < b.bottom + GAP && a.bottom > b.top - GAP

export function speech(game: Game): Speech {
  const known = layers.get(game.scene)
  // Starting again takes everything off the screen, this layer too: then a new one is made.
  if (known?.root.isConnected) return known.talk
  const root = game.addUI('<div style="position:absolute;inset:0;overflow:hidden;pointer-events:none"></div>')
  const css = document.createElement('style')
  css.textContent = STYLE.replace('__B__', game.url('assets/fonts/gaegu-700-normal.ttf'))
  root.appendChild(css)
  let lines: Line[] = []
  const tags = new Map<object, Box>()
  const papers = new Map<object, Box>()
  const v = new THREE.Vector3()
  const drop = (l: Line) => {
    l.el.remove()
    lines = lines.filter((x) => x !== l)
  }
  const put = (map: Map<object, Box>, owner: object, box: Box | null) => {
    if (box) map.set(owner, box)
    else map.delete(owner)
  }

  /** The step (from x, y: the middle of its lower edge) to the nearest spot where nothing is in the way. */
  const step = (l: Line, x: number, y: number, taken: readonly Box[], W: number, H: number): [number, number] => {
    const xs = [x]
    const ys = [y]
    for (const b of taken) {
      xs.push(b.left - l.w / 2 - GAP - 1, b.right + l.w / 2 + GAP + 1)
      ys.push(b.top - GAP - 1, b.bottom + l.h + GAP + 1)
    }
    let best = Infinity
    let to: [number, number] = [0, 0]
    for (const px of xs)
      for (const py of ys) {
        if (px < l.w / 2 + GAP || px > W - l.w / 2 - GAP || py < l.h + GAP || py > H - GAP) continue
        const box = { left: px - l.w / 2, right: px + l.w / 2, top: py - l.h, bottom: py }
        if (taken.some((b) => meets(box, b))) continue
        // The nearest, upward rather than down, and near where it is now.
        const cost = Math.abs(px - x) + Math.abs(py - y) * (py > y ? 1.7 : 1) + 0.4 * Math.hypot(px - x - l.dx, py - y - l.dy)
        if (cost < best) {
          best = cost
          to = [px - x, py - y]
        }
      }
    return to
  }

  const api: Speech = {
    papers,
    keepClear: (owner, box) => put(tags, owner, box),
    paper: (owner, box) => put(papers, owner, box),
    speaking: (owner) => lines.some((l) => l.owner === owner),
    say(owner, at, text, seconds = 0, tone = '') {
      for (const l of [...lines]) if (l.owner === owner) drop(l)
      while (lines.length >= 4) drop(lines[0]!)
      const el = document.createElement('div')
      el.className = `scrap ${tone}`
      el.textContent = text
      root.appendChild(el)
      lines.push({
        el,
        at,
        owner,
        shownFor: 0,
        life: seconds || 1.5 + text.length * 0.055,
        dx: 0,
        dy: 0,
        w: el.offsetWidth,
        h: el.offsetHeight,
        shown: false,
      })
    },
    clear() {
      for (const l of [...lines]) drop(l)
    },
    update(dt) {
      const W = root.clientWidth
      const H = root.clientHeight
      const taken: Box[] = [...tags.values(), ...papers.values()]
      const s = storm(game)
      if (s) {
        // nobody talks over your face
        v.set(s.x, s.y - s.radius * 0.75, s.z).project(game.camera)
        const x = (v.x * 0.5 + 0.5) * W
        const bottom = (0.5 - v.y * 0.5) * H
        v.set(s.x, s.y + s.radius * 0.7, s.z).project(game.camera)
        const h = Math.abs(bottom - (0.5 - v.y * 0.5) * H)
        taken.push({ left: x - h * 0.62, right: x + h * 0.62, top: bottom - h, bottom })
      }
      // The oldest keeps its place; the newer ones find theirs round it.
      for (const l of [...lines]) {
        l.shownFor += dt
        if (l.shownFor > l.life) {
          drop(l)
          continue
        }
        l.at(v).project(game.camera)
        const seen = v.z < 1 && Math.abs(v.x) < 1.05 && v.y > -0.8 && v.y < 1.05
        l.el.style.opacity = seen ? '1' : '0'
        const fresh = !l.shown
        l.shown = seen
        if (!seen) continue
        const head = (v.x * 0.5 + 0.5) * W
        const x = THREE.MathUtils.clamp(head, l.w / 2 + GAP, W - l.w / 2 - GAP)
        const y = THREE.MathUtils.clamp((0.5 - v.y * 0.5) * H - 10, l.h + GAP, H - GAP)
        const [dx, dy] = step(l, x, y, taken, W, H)
        const k = fresh ? 1 : 1 - Math.exp(-14 * dt)
        l.dx += (dx - l.dx) * k
        l.dy += (dy - l.dy) * k
        const pop = l.shownFor < 0.16 ? 0.6 + 2.5 * l.shownFor * (1 + (0.16 - l.shownFor) * 4) : 1
        const out = Math.min(1, (l.life - l.shownFor) * 6)
        const shake = l.el.classList.contains('jitter') ? Math.sin(l.shownFor * 60) * 2 : 0
        l.el.style.setProperty('--tip', `${THREE.MathUtils.clamp(head - x - l.dx, -l.w * 0.36, l.w * 0.36)}px`)
        l.el.style.transform = `translate(${x + l.dx - l.w / 2 + shake}px,${y + l.dy - l.h}px) scale(${pop * out}) rotate(${((l.w * 7) % 5) - 2}deg)`
        taken.push({ left: x + dx - l.w / 2, right: x + dx + l.w / 2, top: y + dy - l.h, bottom: y + dy })
      }
    },
  }
  layers.set(game.scene, { talk: api, root })
  return api
}
