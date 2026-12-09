/**
 * How a frame of 2D layers is drawn (pure; the compositor follows it).
 *
 * A layer gets a pass of its own (a buffer, then mixed onto the picture)
 * only when it needs one: a mixing mode other than normal, opacity below 1,
 * 2D light, a generated fill, or a tint its objects cannot take themselves.
 * Every other layer is "plain" and is drawn straight onto the picture with
 * its objects' own materials, exactly as a scene without layers is drawn.
 * Runs of plain layers next to each other are drawn in one render when they
 * can share it (see-through objects only, not repeated, untinted).
 */
import type { Layer2D } from '@shared/layers2d/format'

/** What the compositor found in a layer this frame. */
export interface LayerFacts {
  /** Visible with something to draw (objects or a fill). */
  drawn: boolean
  /** Every object is see-through and writes no depth, so its draw order alone layers it (sprites). */
  seeThrough: boolean
  /** Every object can take the layer's tint itself (plain sprites). */
  tintable: boolean
  /** Drawn more than once, or once but moved by its repeat (a repeating layer whose copy in view is not the original). */
  tiled: boolean
  /** Painted depth is drawn: haze, or blur outside pixel art (shared/layers2d/depth.ts). */
  depth?: boolean
  /** Holds 2D water, drawn over the picture right after this layer: the layers after it start a new render. */
  water?: boolean
}

export type DrawStep =
  /** Layers drawn straight onto the picture in one render (tint applied by their objects; null when white). */
  | { kind: 'direct'; layers: number[]; tint: string | null }
  /** A layer drawn into a buffer of its own and mixed onto the picture. */
  | { kind: 'pass'; layer: number }

export function isWhite(hex: string): boolean {
  const h = hex.toLowerCase()
  return h === '#ffffff' || h === '#fff'
}

/** Whether a layer must be drawn in a pass of its own. */
export function needsOwnPass(layer: Layer2D, facts: Pick<LayerFacts, 'tintable' | 'depth'>): boolean {
  return layer.mix !== 'normal' || layer.opacity < 0.999 || layer.light || !!layer.fill || (!isWhite(layer.tint) && !facts.tintable) || !!facts.depth
}

/**
 * Whether a layer drawn at these repeat offsets is "tiled": drawn more than
 * once, or once but moved (a repeating layer whose copy in view is a period
 * away from the original). Such a layer cannot share a render with the
 * layers after it: they would be drawn at its offsets too, a period away
 * from where they are (the whole world missing from the view).
 */
export function isTiled(offsets: readonly (readonly [number, number])[]): boolean {
  return offsets.length > 1 || (offsets.length === 1 && (offsets[0]![0] !== 0 || offsets[0]![1] !== 0))
}

/** The steps of a frame, back to front. */
export function planLayers(layers: readonly Layer2D[], facts: readonly LayerFacts[]): DrawStep[] {
  const steps: DrawStep[] = []
  let run: { kind: 'direct'; layers: number[]; tint: string | null } | null = null
  layers.forEach((layer, i) => {
    const f = facts[i]!
    if (!f.drawn) return
    if (needsOwnPass(layer, f)) {
      run = null
      steps.push({ kind: 'pass', layer: i })
      return
    }
    const tint = isWhite(layer.tint) ? null : layer.tint
    const shareable = f.seeThrough && !f.tiled && tint === null
    if (run && shareable) {
      run.layers.push(i)
      if (f.water) run = null
      return
    }
    const step = { kind: 'direct' as const, layers: [i], tint }
    steps.push(step)
    run = shareable && !f.water ? step : null
  })
  return steps
}
