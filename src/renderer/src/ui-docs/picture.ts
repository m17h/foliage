/**
 * A picture of a UI document for Claude (`ui_screen` view): drawn by the
 * game's own renderer with sample values over a stand-in game view, with
 * each node's box and id, plus lint lines for what looks wrong (text that
 * doesn't fit, nodes outside the view, text that is hard to read), checked
 * at the picture's size and at a small and a tall window.
 *
 * The document is drawn off screen in the editor's page, then copied into a
 * picture through an SVG (the browser draws the same elements); project
 * images are inlined so they show in it.
 */
import type { UiDoc } from '@shared/ui-doc/format'
import { UiDocView, type RenderHost } from '@runtime/ui-doc/render'
import { sampleReader } from '@runtime/ui-doc/read'
import type { HudLook } from '@runtime/gameplay/ui'
import type { UiStyle } from '@runtime/gameplay/ui-style'
import { projectFileUrl } from '@/lib/project-files'

export interface PictureInputs {
  look: HudLook
  style: UiStyle
  projectName: string
}

const SAMPLE_CONTROLS = [
  { keys: '← →', label: 'Move' },
  { keys: 'Space', label: 'Jump' },
  { keys: 'E', label: 'Use' },
]

function host(doc: UiDoc, inputs: PictureInputs): RenderHost {
  return {
    look: inputs.look,
    style: inputs.style,
    read: sampleReader(doc.sample ?? {}, inputs.projectName),
    url: (p) => projectFileUrl(p),
    run: () => {},
    keys: (name) => (name === 'pick' ? ['Space', 'Enter'] : name === 'back' ? ['Esc'] : name === 'move' ? ['↑ ↓'] : [name.charAt(0).toUpperCase() + name.slice(1)]),
    howToPlay: () => ({ controls: SAMPLE_CONTROLS }),
    widget: () => null,
  }
}

/** Draws a document off screen at a size; `use` runs while it is laid out. */
async function drawn<T>(doc: UiDoc, inputs: PictureInputs, width: number, height: number, measure: (view: UiDocView, box: HTMLElement) => Promise<T> | T): Promise<T> {
  const box = document.createElement('div')
  Object.assign(box.style, { position: 'fixed', left: '-20000px', top: '0', width: `${width}px`, height: `${height}px`, overflow: 'hidden', pointerEvents: 'none', contain: 'strict' })
  document.body.appendChild(box)
  const view = new UiDocView(box, 'ui/picture.ui.json', doc, host(doc, inputs), { animate: false, preview: true })
  try {
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    view.update()
    return await measure(view, box)
  } finally {
    view.dispose()
    box.remove()
  }
}

/** "rgb(1, 2, 3)" / "rgba(...)" / "#abc" → [r, g, b, a] (null: not a plain color). */
function rgbaOf(css: string): [number, number, number, number] | null {
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/.exec(css)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
  const h = /#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(css)
  if (!h) return null
  const hex = h[1]!.length === 3 ? [...h[1]!].map((c) => c + c).join('') : h[1]!
  const n = parseInt(hex, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
}

function luminance([r, g, b]: readonly number[]): number {
  const [R, G, B] = [r!, g!, b!].map((c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!
}

/** The color behind an element: the nearest solid (or gradient's first) background, else the game behind. */
function backgroundOf(el: Element | null, fallback: [number, number, number, number]): [number, number, number, number] {
  for (let at = el; at && at instanceof HTMLElement; at = at.parentElement) {
    const cs = getComputedStyle(at)
    const solid = rgbaOf(cs.backgroundColor)
    if (solid && solid[3] > 0.6) return solid
    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      const first = rgbaOf(cs.backgroundImage)
      if (first && first[3] > 0.6) return first
    }
  }
  return fallback
}

/** What looks wrong at this size: overflowing text, nodes outside the view, low contrast. */
function lint(view: UiDocView, box: HTMLElement, width: number, height: number, contrast: boolean): string[] {
  const out: string[] = []
  const base = box.getBoundingClientRect()
  const game: [number, number, number, number] = [29, 42, 61, 1]
  for (const el of box.querySelectorAll<HTMLElement>('[data-ui-node]')) {
    const id = el.dataset.uiNode!
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const left = r.left - base.left
    const top = r.top - base.top
    // Placed nodes stay inside the view; text (the innermost nodes) fits its box.
    if (el.parentElement === view.root && (left < -1 || top < -1 || left + r.width > width + 1 || top + r.height > height + 1))
      out.push(`"${id}" is partly outside the view at ${width}×${height} (its box ${Math.round(left)},${Math.round(top)} ${Math.round(r.width)}×${Math.round(r.height)})`)
    const leaf = !el.querySelector('[data-ui-node]')
    const holder = el.parentElement?.closest<HTMLElement>('[data-ui-node]')
    const outer = holder?.getBoundingClientRect()
    if (leaf && el.scrollWidth > el.clientWidth + 2) out.push(`"${id}": its text doesn't fit at ${width}×${height} (needs ${el.scrollWidth} px across, has ${el.clientWidth})`)
    else if (leaf && holder && outer && (r.left < outer.left - 2 || r.right > outer.right + 2)) out.push(`"${id}" doesn't fit in "${holder.dataset.uiNode}" at ${width}×${height} (${Math.round(r.width)} px across, it has ${Math.round(outer.width)}): shorter text, a smaller textSize, or a wider "${holder.dataset.uiNode}"`)
    // The text's own element (a button's label is inside it).
    const texted = leaf ? [el, ...el.querySelectorAll<HTMLElement>('*')].find((e) => [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) : undefined
    if (contrast && texted) {
      const fg = rgbaOf(getComputedStyle(texted).color)
      const bg = backgroundOf(texted, game)
      if (fg) {
        const a = luminance(fg)
        const b = luminance(bg)
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        if (ratio < 3) out.push(`"${id}": low contrast (${ratio.toFixed(1)}:1) between its text and what is behind it; change textColor or the panel`)
      }
    }
  }
  void view
  return out
}

/** Inlines images (project files) as data so the picture can show them. */
async function inlineImages(root: HTMLElement): Promise<void> {
  const toData = async (url: string): Promise<string | null> => {
    try {
      const blob = await (await fetch(url)).blob()
      return await new Promise((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => resolve(null)
        reader.readAsDataURL(blob)
      })
    } catch {
      return null
    }
  }
  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src')
    if (src && !src.startsWith('data:')) img.setAttribute('src', (await toData(img.src)) ?? '')
  }
  for (const el of root.querySelectorAll<HTMLElement>('[style*="url("]')) {
    const m = /url\(["']?([^"')]+)["']?\)/.exec(el.style.background || el.style.backgroundImage)
    if (!m || m[1]!.startsWith('data:')) continue
    const data = await toData(m[1]!)
    if (data) el.style.background = el.style.background.replace(m[1]!, data)
  }
}

/** The document as a PNG (base64) at `width`×`height`, with node boxes and ids. */
async function rasterize(view: UiDocView, box: HTMLElement, width: number, height: number): Promise<string> {
  const boxes = view.boxes()
  const clone = box.cloneNode(true) as HTMLElement
  Object.assign(clone.style, { position: 'relative', left: '0', top: '0', background: 'linear-gradient(160deg, #3b6b4a 0%, #2a4d6b 55%, #1d2a3d 100%)' })
  await inlineImages(clone)
  const xml = new XMLSerializer().serializeToString(clone)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('the picture could not be drawn'))
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  })
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d')!
  g.drawImage(image, 0, 0)
  // Node boxes, with ids where there is room (larger ones first, labels never on top of each other).
  g.font = '11px ui-monospace, Consolas, monospace'
  g.lineWidth = 1
  const labels: { x: number; y: number; w: number }[] = []
  for (const b of [...boxes].sort((a, c) => c.width * c.height - a.width * a.height)) {
    g.strokeStyle = 'rgba(255, 64, 200, 0.75)'
    g.setLineDash([3, 2])
    g.strokeRect(Math.round(b.left) + 0.5, Math.round(b.top) + 0.5, Math.round(b.width) - 1, Math.round(b.height) - 1)
    const w = g.measureText(b.id).width + 6
    const x = Math.max(0, Math.min(width - w, Math.round(b.left)))
    const y = Math.max(0, Math.round(b.top) - 13)
    if (labels.some((l) => Math.abs(l.y - y) < 13 && x < l.x + l.w && l.x < x + w)) continue
    labels.push({ x, y, w })
    g.setLineDash([])
    g.fillStyle = 'rgba(255, 64, 200, 0.85)'
    g.fillRect(x, y, w, 13)
    g.fillStyle = '#ffffff'
    g.fillText(b.id, x + 3, y + 10)
  }
  return canvas.toDataURL('image/png').split(',')[1]!
}

/** The picture and the lint lines. */
export async function uiDocPicture(doc: UiDoc, inputs: PictureInputs, size = { width: 960, height: 540 }): Promise<{ base64: string; lint: string[] }> {
  const base64 = await drawn(doc, inputs, size.width, size.height, (view, box) => rasterize(view, box, size.width, size.height))
  const lines = new Set<string>()
  for (const [w, h, contrast] of [
    [size.width, size.height, true],
    [640, 360, false],
    [420, 760, false],
  ] as const) {
    const found = await drawn(doc, inputs, w, h, (view, box) => lint(view, box, w, h, contrast))
    for (const l of found) lines.add(l)
  }
  return { base64, lint: [...lines].slice(0, 12) }
}
