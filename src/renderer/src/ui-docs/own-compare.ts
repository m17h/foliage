/**
 * The check that "Make this screen my own" changes nothing you can see: each
 * built-in card (title, pause, win, game over), drawn as GameRules draws it,
 * beside the UI document `ownScreen` makes of it, drawn by the documents'
 * renderer, in every look and at a few view sizes; the boxes of the card,
 * its title's words, each button and the hint's words are compared. Needs a
 * real page (layout), so it runs in the app (dev builds:
 * `window.__foliage.pauseEdit.compareOwn()`, the UI tests), not in vitest.
 */
import { ScreenPreview, previewScreenSpec, type PreviewInputs } from '@runtime/gameplay/ui-preview'
import { styleFromParams } from '@runtime/gameplay/ui-style'
import { UiDocView, type RenderHost } from '@runtime/ui-doc/render'
import { sampleKeys, sampleReader } from '@runtime/ui-doc/read'
import { ownScreen } from '@shared/ui-doc/own'

type Box = { x: number; y: number; w: number; h: number }
const CONTROLS = [
  { keys: '← →', label: 'Move' },
  { keys: 'Space', label: 'Jump' },
  { keys: 'E', label: 'Use' },
]

const round = (n: number) => Math.round(n * 10) / 10
const boxOf = (base: DOMRect, r: DOMRect): Box => ({ x: round(r.x - base.x), y: round(r.y - base.y), w: round(r.width), h: round(r.height) })
/** An element's own box (buttons, the card). */
const elementBox = (base: DOMRect, e: Element | null | undefined): Box | null => (e ? boxOf(base, e.getBoundingClientRect()) : null)
/** Where its words are (a title or a hint is a block as wide as the card in one, as wide as its words in the other). */
function wordsBox(base: DOMRect, e: Element | null | undefined): Box | null {
  if (!e) return null
  const range = document.createRange()
  range.selectNodeContents(e)
  return boxOf(base, range.getBoundingClientRect())
}

export interface OwnDifference {
  look: string
  kind: string
  size: string
  part: string
  builtIn: Box | null
  own: Box | null
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

/** Every difference larger than `tolerance` px (none: the document draws exactly like the card). */
export async function compareOwnScreens(options: { looks?: string[]; kinds?: ('title' | 'pause' | 'win' | 'lose')[]; sizes?: [number, number][]; style?: Record<string, unknown> | null; tolerance?: number } = {}): Promise<OwnDifference[]> {
  const looks = options.looks ?? ['pixel', 'clean', 'storybook']
  const kinds = options.kinds ?? ['title', 'pause', 'win', 'lose']
  const sizes = options.sizes ?? [[960, 540], [420, 760], [1600, 900]]
  const tolerance = options.tolerance ?? 1
  const style = options.style ?? null
  const out: OwnDifference[] = []
  const holder = document.createElement('div')
  Object.assign(holder.style, { position: 'fixed', left: '-10000px', top: '0', pointerEvents: 'none' })
  document.body.appendChild(holder)
  try {
    for (const [width, height] of sizes) {
      for (const look of looks) {
        for (const kind of kinds) {
          const make = () => {
            const e = document.createElement('div')
            Object.assign(e.style, { position: 'relative', width: `${width}px`, height: `${height}px`, overflow: 'hidden' })
            holder.appendChild(e)
            return e
          }
          const a = make()
          const b = make()
          const rules: Record<string, unknown> = { look, goal: 'collect', ...(kind === 'win' ? { next: 'scenes/next.scene.json' } : {}) }
          const inputs: PreviewInputs = { rules, hud: null, style, sceneMode: '2d', projectName: 'Lantern platformer' }
          const preview = new ScreenPreview(a, (p) => p, '2d')
          preview.show(kind, inputs)
          const spec = previewScreenSpec(kind, inputs, (p) => p)
          const doc = ownScreen(kind, { rules, hud: null, style, projectName: 'Lantern platformer' })
          const host: RenderHost = {
            look: look as RenderHost['look'],
            style: styleFromParams(style ?? {}),
            read: sampleReader({ 'rules.text': spec.text, 'rules.goal': kind === 'title' ? spec.text : '', 'rules.next': kind === 'win' }, 'Lantern platformer'),
            url: (p) => p,
            run: () => {},
            keys: sampleKeys,
            howToPlay: () => ({ controls: CONTROLS }),
            widget: () => null,
          }
          const view = new UiDocView(b, 'ui/compare.ui.json', doc, host, { animate: false, preview: true })
          await frame()
          const card = a.querySelector<HTMLElement>('[data-ui-part=card]')
          if (card) {
            // At rest (the entrance is not what is compared).
            card.style.transition = 'none'
            card.style.transform = 'none'
          }
          const baseA = a.getBoundingClientRect()
          const baseB = b.getBoundingClientRect()
          const title = card ? Array.from(card.children).find((c) => parseFloat((c as HTMLElement).style.fontSize) >= 2) : null
          const pairs: [string, Box | null, Box | null][] = [
            ['card', elementBox(baseA, card), elementBox(baseB, b.querySelector('[data-ui-node=card]'))],
            ['title', wordsBox(baseA, title), wordsBox(baseB, b.querySelector('[data-ui-node=title]'))],
            ['hint', wordsBox(baseA, card?.lastElementChild), wordsBox(baseB, b.querySelector('[data-ui-node=hint]'))],
          ]
          const buttonsA = Array.from(a.querySelectorAll('[data-screen-choice]'))
          const buttonsB = Array.from(b.querySelectorAll<HTMLElement>('[data-ui-node=buttons] > [data-ui-node]')).filter((e) => e.style.display !== 'none')
          for (let i = 0; i < Math.max(buttonsA.length, buttonsB.length); i++) pairs.push([`button ${i + 1}`, elementBox(baseA, buttonsA[i]), elementBox(baseB, buttonsB[i])])
          for (const [part, x, y] of pairs) {
            const same = !!x && !!y && Math.abs(x.x - y.x) <= tolerance && Math.abs(x.y - y.y) <= tolerance && Math.abs(x.w - y.w) <= tolerance && Math.abs(x.h - y.h) <= tolerance
            if (!same) out.push({ look, kind, size: `${width}×${height}`, part, builtIn: x, own: y })
          }
          view.dispose()
          preview.dispose()
          a.remove()
          b.remove()
        }
      }
    }
  } finally {
    holder.remove()
  }
  return out
}
