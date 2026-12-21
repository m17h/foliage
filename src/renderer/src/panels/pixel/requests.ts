/**
 * What the Pixel Studio hands to the AI: request texts for the chat composer
 * (never sent on their own; the user reads, adjusts and sends them) and the
 * compact context attached to every message while the studio is open.
 * Frame numbers count from 0, as the timeline and the AI's tools do.
 */
import type { AgentPixelContext } from '@shared/agent'
import type { PixelScope } from '@shared/pixel/protect'
import { framesPhrase } from './timeline-model'

export interface PixelTarget {
  /** Project-relative document path. */
  path: string
  width: number
  height: number
  frameCount: number
  /** Frames the request is about (the selected frames, or the current one). */
  frames: readonly number[]
  /** The layer, when the request is about one layer (null: the whole picture). */
  layer: { id: string; name: string } | null
  /** Bounds of the selected area, when part of the picture is selected. */
  area: { x: number; y: number; w: number; h: number } | null
}

const quote = (name: string) => `“${name}”`

/** "x 10–22, y 3–14" (inclusive pixel coordinates). */
export function areaPhrase(area: { x: number; y: number; w: number; h: number }): string {
  const xs = area.w > 1 ? `${area.x}–${area.x + area.w - 1}` : `${area.x}`
  const ys = area.h > 1 ? `${area.y}–${area.y + area.h - 1}` : `${area.y}`
  return `x ${xs}, y ${ys}`
}

/**
 * Exactly what is selected, in words: "art/hero.pixel.json, frames 4–11,
 * the area x 10–22, y 3–14, on layer “Body”". The whole picture of a
 * one-frame document is just the path.
 */
export function describeTarget(t: PixelTarget): string {
  const parts = [t.path]
  const all = t.frames.length === t.frameCount
  if (t.frameCount > 1 && t.frames.length && !all) parts.push(framesPhrase(t.frames))
  if (t.frameCount > 1 && all) parts.push(`all ${t.frameCount} frames`)
  if (t.area && !(t.area.x === 0 && t.area.y === 0 && t.area.w === t.width && t.area.h === t.height)) parts.push(`the area ${areaPhrase(t.area)}`)
  let text = parts.join(', ')
  if (t.layer) text += `, on layer ${quote(t.layer.name)}`
  return text
}

/**
 * The limit of a request about `t`: the reply may change only that document,
 * those frames (all: no frame limit), that layer and that area (the whole
 * canvas: no area limit). New frames may always be added.
 */
export function requestScope(t: PixelTarget): PixelScope {
  const frames = t.frames.length && t.frames.length < t.frameCount ? [...new Set(t.frames)].sort((a, b) => a - b) : null
  const whole = !t.area || (t.area.x <= 0 && t.area.y <= 0 && t.area.x + t.area.w >= t.width && t.area.y + t.area.h >= t.height)
  return { path: t.path, frames, layer: t.layer ? { id: t.layer.id, name: t.layer.name } : null, area: whole ? null : { ...t.area! } }
}

/** "Ask AI" about the selection: the tag the message gets, named like "hero, frames 4–11, area". */
export function targetTag(t: PixelTarget): { kind: 'pixel'; ref: Record<string, unknown>; name: string; facts: Record<string, unknown> } {
  const { frames, layer, area } = requestScope(t)
  const name = [t.path.split('/').pop()!.replace(/\.pixel\.json$/i, ''), frames ? framesPhrase(frames) : '', layer?.name ?? '', area ? 'area' : ''].filter(Boolean).join(', ')
  return {
    kind: 'pixel',
    ref: { path: t.path, frames, layer: layer?.id ?? null, area },
    name,
    facts: { is: 'pixel art, the selected part', name, file: t.path, size: [t.width, t.height], selected: describeTarget(t), ...(layer ? { layer } : {}), ...(area ? { area } : {}) },
  }
}

export type QuickRequest = 'animate' | 'variations' | 'fix-checks' | 'redraw-reference' | 'clean-up'

/** Ready-made requests where they are natural. `issues` (for fix-checks) are the check lines the user sees. */
export function quickRequestText(kind: QuickRequest, t: PixelTarget, extra: { issues?: readonly string[]; reference?: string | null } = {}): string {
  const target = describeTarget(t)
  switch (kind) {
    case 'animate': {
      const from = t.frames.length ? Math.max(...t.frames) : 0
      return `Animate ${target}: add a looping animation as new frames after frame ${from}, named for what it shows (idle, walk, attack...). Hold the key poses longer than the in-betweens and keep the silhouette and palette consistent across frames. Animation I want: `
    }
    case 'variations':
      return `Make 3 variations of ${target} as new frames at the end, keeping the size and palette, so I can compare them side by side. What should differ: `
    case 'fix-checks': {
      const list = (extra.issues ?? []).map((line) => `- ${line}`).join('\n')
      return `Fix what the quality checks found in ${target}, keeping the design as it is:\n${list || '- (no open findings right now)'}`
    }
    case 'redraw-reference':
      return `Redraw ${target} from its reference image${extra.reference ? ` ${extra.reference}` : ''}: match its shapes, proportions and colors at this size with the document's palette, clean up after the first pass and check the score against the reference. Keep: `
    case 'clean-up':
      return `Polish ${target}: clean up stray pixels and jagged lines, make the outline consistent and shade it from the document's light direction, without changing the design.`
  }
}

/** Compact context about the open document for every message sent while the studio is open. */
export function pixelAgentContext(t: PixelTarget & { frame: number; animation: string | null }): AgentPixelContext {
  return {
    path: t.path,
    size: [t.width, t.height],
    frame: t.frame,
    frames: t.frameCount,
    layer: t.layer,
    ...(t.frames.length > 1 ? { selectedFrames: [...t.frames].sort((a, b) => a - b).slice(0, 256) } : {}),
    ...(t.area ? { selection: t.area } : {}),
    ...(t.animation ? { animation: t.animation } : {}),
  }
}
