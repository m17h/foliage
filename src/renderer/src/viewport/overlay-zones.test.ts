import { describe, expect, it } from 'vitest'
import { BAR_HEIGHT, EDGE, GIZMO, RAIL_WIDTH, SLIDERS_MARGIN, ZOOM_READOUT, layoutZones, type Corner, type ZoneInput } from './overlay-zones'

type Rect = [number, number, number, number]
const hit = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

/** Rectangles of everything shown, from a layout (the bar assumed as wide as its zone allows, up to 440). */
function rects(input: ZoneInput, sizes: { bar?: number } = {}): Record<string, Rect> {
  const z = layoutZones(input)
  const { width: W, height: H } = input
  const out: Record<string, Rect> = {}
  if (!input.flat) out.gizmo = [W - EDGE - GIZMO, EDGE, W - EDGE, EDGE + GIZMO]
  if (input.flat) out.zoom = [EDGE, H - EDGE - ZOOM_READOUT.height, EDGE + ZOOM_READOUT.width, H - EDGE]
  if (input.topLeft) out.rail = [EDGE, EDGE, EDGE + input.topLeft.width, EDGE + input.topLeft.height]
  if (input.bar) {
    const span = W - z.bar.left - z.bar.right
    const w = Math.min(span, sizes.bar ?? 440)
    const x = z.bar.left + (span - w) / 2
    const y = z.bar.side === 'top' ? EDGE : H - (z.stack.bar ?? EDGE) - BAR_HEIGHT
    out.bar = [x, y, x + w, y + BAR_HEIGHT]
  }
  for (const [name, w0] of Object.entries(input.bottom)) {
    const span = W - z.bottom.left - z.bottom.right
    const w = Math.min(span, w0)
    const x = z.bottom.left + (span - w) / 2
    const b = z.stack[name]!
    out[name] = [x, H - b - BAR_HEIGHT, x + w, H - b]
  }
  if (input.sliders) {
    const s = z.sliders
    const w = Math.min(input.sliders.width, s.maxWidth)
    const h = Math.min(input.sliders.height, s.maxHeight)
    const x = s.left !== undefined ? s.left : W - (s.right ?? 0) - w
    const y = s.top !== undefined ? s.top : H - (s.bottom ?? 0) - h
    out.sliders = [x, y, x + w, y + h]
  }
  return out
}

function overlaps(input: ZoneInput, sizes?: { bar?: number }): string[] {
  const r = rects(input, sizes)
  const keys = Object.keys(r)
  const found: string[] = []
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (hit(r[keys[i]!]!, r[keys[j]!]!)) found.push(`${keys[i]} x ${keys[j]}`)
  return found
}

const base = (width: number, height: number, flat: boolean): ZoneInput => ({ width, height, flat, topLeft: null, bar: false, bottom: {}, sliders: null })
const rail = { width: RAIL_WIDTH, height: 228 }
const sliders = (corner: Corner, pill = false) => ({ corner, width: pill ? 96 : 252, height: pill ? 28 : 172 })

describe('floating things over the viewport', () => {
  // The two window sizes the brief names give viewports of about 650 x 690 and 320 x 450.
  const viewports: Array<[string, number, number]> = [['1600x1000', 650, 690], ['1180x760', 320, 450], ['tiny', 260, 300], ['wide', 1400, 900]]

  it('never overlap in any combination, 2D and 3D, every corner', () => {
    for (const [, W, H] of viewports) {
      for (const flat of [false, true]) {
        for (const corner of ['tl', 'tr', 'bl', 'br'] as Corner[]) {
          for (const pill of [false, true]) {
            for (const withRail of [false, true]) {
              for (const withBar of [false, true]) {
                for (const bottom of [{}, { 'edit-original': 320 }, { 'edit-original': 320, hint: 360 }, { 'empty-world': 330 }] as Record<string, number>[]) {
                  // The full panel only where it fits (narrow viewports show it as a pill until opened).
                  if (!pill && W < 600) continue
                  // Rails (terrain, place brush, painting) are 3D tools: the flat view has none.
                  if (withRail && flat) continue
                  const input: ZoneInput = { ...base(W, H, flat), topLeft: withRail ? rail : null, bar: withBar, bottom, sliders: sliders(corner, pill) }
                  expect(overlaps(input), `${W}x${H} ${flat ? '2D' : '3D'} sliders ${corner}${pill ? ' pill' : ''} rail ${withRail} bar ${withBar} ${Object.keys(bottom).join('+')}`).toEqual([])
                }
              }
            }
          }
        }
      }
    }
  })

  it('keeps the options bar on top, between the rail and the gizmo, compact when that is tight', () => {
    const wide = layoutZones({ ...base(1400, 900, false), topLeft: rail, bar: true })
    expect(wide.bar).toEqual({ side: 'top', left: EDGE + RAIL_WIDTH + 8, right: EDGE + GIZMO + 8, compact: false })
    const mid = layoutZones({ ...base(560, 600, false), topLeft: rail, bar: true })
    expect(mid.bar.side).toBe('top')
    expect(mid.bar.compact).toBe(true)
  })

  it('moves the bar to the bottom when the top has no room, under what else is there', () => {
    const narrow = layoutZones({ ...base(320, 450, false), topLeft: rail, bar: true, bottom: { 'edit-original': 300 } })
    expect(narrow.bar.side).toBe('bottom')
    expect(narrow.stack.bar).toBe(EDGE)
    expect(narrow.stack['edit-original']).toBe(EDGE + BAR_HEIGHT + 8)
  })

  it('puts the Sliders panel under the gizmo, beside the rail and over the zoom readout', () => {
    expect(layoutZones({ ...base(650, 690, false), sliders: sliders('tr') }).sliders.top).toBe(EDGE + GIZMO + 8)
    expect(layoutZones({ ...base(650, 690, false), topLeft: rail, sliders: sliders('tl') }).sliders.left).toBe(EDGE + RAIL_WIDTH + 8)
    expect(layoutZones({ ...base(650, 690, true), sliders: sliders('bl') }).sliders.bottom).toBe(EDGE + ZOOM_READOUT.height + 8)
    expect(layoutZones({ ...base(650, 690, true), sliders: sliders('br') }).sliders.bottom).toBe(SLIDERS_MARGIN)
  })
})
