/**
 * Test bench of the off-screen renderer: renders a model's clips from N
 * directions into contact sheets (rows = directions, columns = frames), and
 * one sheet of every buffer for a single pose, so the output can be looked
 * at; also measures how long a full bake takes.
 *
 *   const result = benchModel(new ModelBaker(), template, { directions: 8, frames: 12, height: 48 })
 *   result.sheets   // [{ name: 'Walk', image }, ..., { name: 'buffers', image }]
 *   result.stats    // { frames, renderMs, resolveMs, msPerFrame }
 *
 * Every frame of every direction shares one canvas and one pivot (the
 * model's feet on a pixel corner), so frames line up exactly.
 */
import { BAKE_PRESETS, directionFacings, fitCanvas, type BakePreset } from './bake-camera'
import type { BakePass, ModelBaker } from './bake'
import { fitBounds, modelFit } from './fit'
import { contactSheet, resolveModelBuffers, visualize, type ResolvedFrame, type RgbaImage } from './resolve'
import type { ModelTemplate } from './template'

export interface BenchOptions {
  /** Clips to render (default all). */
  clips?: readonly string[]
  /** Directions around the model (default 8). */
  directions?: number
  /** Frames per clip, evenly spaced over its length (default 12). */
  frames?: number
  /** Model height in output pixels (default 48). */
  height?: number
  /** Supersampling (default 4). */
  samples?: number
  preset?: BakePreset
  /** Overrides the preset's pitch. */
  pitch?: number
  yScale?: number
  /** Zoom of the cells on the sheets (default 2). */
  zoom?: number
  /** What the clip sheets show (default the unlit albedo, mode-resolved). */
  show?: 'albedo' | 'lit'
}

export interface BenchResult {
  sheets: { name: string; image: RgbaImage }[]
  canvas: { width: number; height: number; pivot: [number, number]; pixelsPerUnit: number }
  stats: { frames: number; renderMs: number; resolveMs: number; msPerFrame: number; totalMs: number }
}

export function benchModel(baker: ModelBaker, template: ModelTemplate, options: BenchOptions = {}): BenchResult {
  const started = performance.now()
  const preset = BAKE_PRESETS[options.preset ?? 'topDown']
  const pitch = options.pitch ?? preset.pitch
  const yScale = options.yScale ?? 1
  const clips = (options.clips ?? template.clipInfo.map((c) => c.name)).filter((name) => template.clip(name, true))
  const facings = directionFacings(options.directions ?? 8, preset.facingOffset)
  const frames = Math.max(1, options.frames ?? 12)
  const samples = options.samples ?? 4
  const placement = { anchor: 'bottom' as const }
  // One framing for everything: the bounds over every clip, placed like an entity with its feet on the origin.
  const animated = template.animatedBounds(clips.length ? clips : 'all', { samples: 10 })
  const fit = modelFit(template.bounds, 0, 'bottom', 0)
  const bounds = fitBounds(fit, animated)
  const tall = Math.max(0.01, template.bounds.max.y - template.bounds.min.y)
  const pixelsPerUnit = (options.height ?? 48) / tall
  const canvas = fitCanvas(bounds, facings, pitch, pixelsPerUnit, 2, yScale)
  const view = (facing: number) => ({ facing, pitch, pixelsPerUnit, pivot: canvas.pivot, yScale })

  let renderMs = 0
  let resolveMs = 0
  let count = 0
  const show = options.show ?? 'albedo'
  const passes: BakePass[] = ['ids', 'normalDepth', 'lightRest', 'albedo', 'lit']
  const render = (clip: string | null, time: number, facing: number): ResolvedFrame => {
    const buffers = baker.render(template, { clip, time, view: view(facing), width: canvas.width, height: canvas.height, samples, placement, passes })
    renderMs += buffers.ms
    const t = performance.now()
    const frame = resolveModelBuffers(buffers)
    resolveMs += performance.now() - t
    count++
    return frame
  }
  const image = (frame: ResolvedFrame, what: 'albedo' | 'lit' | 'normal'): RgbaImage => ({ width: frame.width, height: frame.height, data: (frame[what] ?? new Uint8Array(frame.width * frame.height * 4)) as Uint8Array })

  const sheets: BenchResult['sheets'] = []
  for (const name of clips) {
    const info = template.clipInfo.find((c) => c.name === name)!
    const rows = facings.map((facing) =>
      Array.from({ length: frames }, (_, i) => image(render(name, (info.duration * i) / frames, facing), show)),
    )
    sheets.push({ name, image: contactSheet(rows, { zoom: options.zoom ?? 2, gap: 4, background: null }) })
  }

  // Every buffer for one pose (first clip, first frame), every direction.
  const first = clips[0] ?? null
  const rows: RgbaImage[][] = [[], [], [], [], [], [], []]
  for (const facing of facings) {
    const frame = render(first, 0, facing)
    rows[0]!.push(image(frame, 'albedo'))
    rows[1]!.push(image(frame, 'lit'))
    rows[2]!.push(image(frame, 'normal'))
    rows[3]!.push(visualize(frame, 'depth'))
    rows[4]!.push(visualize(frame, 'materials'))
    rows[5]!.push(visualize(frame, 'parts'))
    rows[6]!.push(visualize(frame, 'light'))
  }
  sheets.push({ name: 'buffers', image: contactSheet(rows, { zoom: options.zoom ?? 2, gap: 4, background: null }) })

  const totalMs = performance.now() - started
  return {
    sheets,
    canvas: { width: canvas.width, height: canvas.height, pivot: canvas.pivot, pixelsPerUnit },
    stats: { frames: count, renderMs: round(renderMs), resolveMs: round(resolveMs), msPerFrame: round((renderMs + resolveMs) / Math.max(1, count)), totalMs: round(totalMs) },
  }
}

const round = (v: number) => Math.round(v * 10) / 10
