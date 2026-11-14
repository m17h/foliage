/**
 * The pixel library's quality checks (`@shared/pixel/analysis`), worded for
 * someone who has never used an art program: a short title ("3 stray
 * pixels on the cape"), one sentence on why it matters, the pixels to
 * highlight, and the fix (the same operation the AI would use) when there
 * is a safe one-click fix. The rest go to the AI.
 */
import type { QualityIssue } from '@shared/pixel/analysis'
import type { PixelDoc } from '@shared/pixel/format'
import type { PixelOp } from '@shared/pixel/ops'

export interface FriendlyIssue {
  /** Stable key (dismissing, list keys). */
  key: string
  kind: string
  title: string
  detail: string
  /** Pixels to highlight on the canvas. */
  at: [number, number][]
  /** One-click fix through the document operations, when there is a safe one. */
  fix: { label: string; ops: PixelOp[]; allLayers?: boolean } | null
  /** Plain line for the AI hand-off. */
  line: string
}

const GENERIC = /^(layer\s*\d*|art|l\d+|base|background|bg)$/i

/** "on the cape": the topmost visible layer drawn at the point, when its name means something. */
export function wherePhrase(doc: PixelDoc, frame: number, point: [number, number] | undefined): string {
  if (!point) return ''
  const [x, y] = point
  const i = y * doc.width + x
  for (let k = doc.layers.length - 1; k >= 0; k--) {
    const layer = doc.layers[k]!
    if (!layer.visible) continue
    const cel = doc.cels[layer.id]?.[frame]
    if (!cel?.[i]) continue
    const name = layer.name.trim()
    return name && !GENERIC.test(name) ? ` on the ${name.toLowerCase()}` : ''
  }
  return ''
}

const count = (message: string) => Number(/^(\d+)/.exec(message)?.[1] ?? 0)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function friendlyIssue(issue: QualityIssue, doc: PixelDoc, frame: number): FriendlyIssue {
  const m = issue.message
  const at = issue.at ?? []
  const where = wherePhrase(doc, frame, at[0])
  const n = count(m)
  const base = { kind: issue.kind, at, key: `${issue.kind}:${m}` }
  const make = (title: string, detail: string, fix: FriendlyIssue['fix'] = null): FriendlyIssue => ({ ...base, title, detail, fix, line: `${title}: ${detail}` })
  switch (issue.kind) {
    case 'stray':
      if (/floating/.test(m))
        return make(`${plural(n, 'floating pixel')}${where}`, 'They don’t touch the rest of the art. Sparkles or dust? Keep them. Otherwise remove them.', { label: 'Remove', ops: [{ op: 'removeStrays', mode: 'all' }], allLayers: true })
      return make(`${plural(n, 'stray pixel')}${where}`, 'Lone pixels close to the colors around them read as noise at game size.', { label: 'Clean up', ops: [{ op: 'removeStrays', mode: 'noise' }], allLayers: true })
    case 'jaggy':
      return make(`${plural(n, 'doubled corner')} on lines${where}`, 'L-shaped steps make lines look thick and uneven. Clean lines step one pixel at a time.', { label: 'Smooth lines', ops: [{ op: 'fixJaggies' }], allLayers: true })
    case 'translucent':
      return make(`${plural(n, 'see-through pixel')}${where}`, 'Edges look crisper when every pixel is either solid or empty (glows are the exception).')
    case 'edge':
      return make('The art touches the edge', 'It may be cut off in the game and has no room for an outline. That’s fine for tiles.', {
        label: 'Add room',
        ops: [{ op: 'resize', width: Math.min(1024, doc.width + 2), height: Math.min(1024, doc.height + 2), anchor: 'bottom' }],
      })
    case 'outline-gap':
      return make(`Gaps in the outline${where}`, 'Light pixels break the dark edge. On the lit side that can be on purpose; otherwise close them.')
    case 'banding':
      return make(`Banding${where}`, 'Shade bands of the same width line up like stripes. Make them uneven, or merge a thin band into its neighbour.')
    case 'pillow':
      return make(`Pillow shading${where}`, 'It gets lighter toward the middle on every side. Shade from the light instead: darker away from it, highlights facing it.')
    case 'colors':
      return make(/^(\d+)/.test(m) ? `${plural(n, 'color')} in one frame` : 'Many colors in one frame', 'Small sprites read best with about 8 to 24 colors.')
    case 'palette':
      if (/Nearly identical/.test(m)) return make('Colors that look the same', `${m.replace(/^Nearly identical colors: /, '').replace(/\. Merge.*$/, '')}. Merging them keeps shading readable.`)
      if (/too close in lightness/.test(m)) {
        const ramp = /Ramp "([^"]+)"/.exec(m)?.[1]
        return make(`Shades too alike${ramp ? ` in “${ramp}”` : ''}`, 'Two neighbouring shades are so close in brightness they read as one.')
      }
      return make('Palette note', m)
    case 'animation': {
      const same = /Frames (\d+) and (\d+) are identical/.exec(m)
      if (same) {
        const a = Number(same[1])
        const b = Number(same[2])
        const duration = (doc.frames[a]?.duration ?? 100) + (doc.frames[b]?.duration ?? 100)
        return make(`Frames ${a} and ${b} are the same`, `Show frame ${a} longer instead of repeating it.`, {
          label: 'Merge them',
          ops: [{ op: 'setDuration', frames: a, duration: Math.min(60_000, duration) }, { op: 'removeFrames', frames: b }],
        })
      }
      const boil = /Frame (\d+) changes (\d+)% of the pixels of frame (\d+)/.exec(m)
      if (boil) return make(`Frame ${boil[1]} redraws most pixels`, `${boil[2]}% of the pixels change from frame ${boil[3]}, which can look like boiling. Keep the parts that don’t move identical.`)
      return make('Animation note', m)
    }
    default:
      return make(issue.kind, m)
  }
}

/**
 * Findings worth showing: "unused colors" is informational, and look-alike
 * colors only matter when the art uses both (a shared or built-in palette
 * may hold near twins on purpose).
 */
export function shownIssues(issues: readonly QualityIssue[], used?: ReadonlySet<number>): QualityIssue[] {
  return issues.filter((i) => {
    if (i.kind !== 'palette') return true
    if (/unused/.test(i.message)) return false
    if (used && /Nearly identical/.test(i.message)) {
      const pairs = [...i.message.matchAll(/\((\d+)\)\/[^(]*\((\d+)\)/g)]
      return pairs.some((m) => used.has(Number(m[1])) && used.has(Number(m[2])))
    }
    return true
  })
}
