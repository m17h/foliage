/**
 * The bake engine: turns a recipe and its model into finished frames, using
 * the off-screen model renderer (`ModelBaker`, GPU) for buffers and the pure
 * pipeline in `@shared/bake` for every pixel decision.
 *
 *   1. Prepare (once per model version and look): canvas and pivot from the
 *      animated bounds, an analysis pass (a few poses and facings) that
 *      finds the color classes, light band thresholds and thin parts, the
 *      symmetry check that decides mirroring, the frame plan per clip
 *      (key poses and holds).
 *   2. Sequences (per animation and direction, incremental): rendered cells
 *      are cached per frame, so changing the look (outline, shading,
 *      palette) re-shades without rendering again, and changing one clip
 *      re-bakes only that clip.
 *   3. Pack: one sheet image, one normal map, one `*.sprite.json`.
 *
 * Long bakes yield to the UI between frames (never block it).
 */
import { AnimationMixer, Box3, Vector3, type AnimationClip, type Object3D } from 'three'
import { Poser, project, rigFacts, viewDirection, type Projection, type RigFacts } from './rig'
import { gearTemplate, type BuiltGearTemplate, type GearPiece } from './gear-template'
import {
  ModelBaker,
  PART_FLAG_THIN,
  findClip,
  fitBounds,
  fitCanvas,
  modelFit,
  rootTravel,
  type BakeRequest,
  type ModelTemplate,
} from '@runtime/render/models'
import {
  addToHistogram,
  packRgb,
  bakeDirections,
  bakeSequence,
  buildPalette,
  calibrateBands,
  chunkyScale,
  clusterColors,
  countPartCells,
  countPartSamples,
  defaultFrameCount,
  detectThinParts,
  detailClasses,
  frameRgba,
  makeClassifier,
  mirrorFrame,
  mirrorMismatch,
  packSheet,
  planFrames,
  resolveBake,
  resolveCells,
  screenLight,
  shouldLoop,
  stylePalette,
  type BakeDirection,
  type BakePalette,
  type BakeRecipe,
  type Cells,
  type ColorClass,
  type ColorSample,
  type DocPalette,
  type FramePlan,
  type MotionSamples,
  type PackOutput,
  type ProjectFacts,
  type ResolvedBake,
  type SequenceResult,
  type ShadeSettings,
  type ShadedFrame,
  THIN_PART_NAMES,
  actionKind,
  formLight,
  paletteValue,
  smearBetween,
  type FrameOverlay,
  GEAR_PIPELINE_VERSION,
  encodeDepth,
  mirrorDepth,
  occludeByBody,
} from '@shared/bake'
import type { PixelStyle } from '@shared/pixel/styles'

export interface PreparedBake {
  /** Changes whenever anything that affects pixels (other than clips and fixes) changes. */
  key: string
  renderKey: string
  modelPath: string
  modelVersion: number
  template: ModelTemplate
  /** The model as loaded (gear is put on this one; `template` may have bigger heads and hands). */
  base: ModelTemplate
  recipe: BakeRecipe
  resolved: ResolvedBake
  style: PixelStyle | null
  canvas: { width: number; height: number; pivot: [number, number] }
  /** The canvas without the recipe's `room` (what the character alone needs), and the facings it was fitted over. */
  bareCanvas: { width: number; height: number; pivot: [number, number] }
  facings: number[]
  directions: BakeDirection[]
  symmetry: { mismatch: number; symmetric: boolean; differing: string[] }
  classes: ColorClass[]
  palette: BakePalette
  /** The style's ramps (null: the model's own colors). */
  styleRamps: ReturnType<typeof stylePalette> | null
  /** The single line color items share with the character (small sprites, dark outlines), else null. */
  lineColor: [number, number, number, number] | null
  shade: ShadeSettings
  /** Thin parts by part id, and their names. */
  thin: Uint8Array
  /** Small high-contrast classes kept at any size (eyes...). */
  keep: Uint8Array
  thinNames: string[]
  plans: Map<string, { clip: string; plan: FramePlan; speed?: number; kind?: string }>
  rig: RigFacts | null
  /** Parts drawn as lines (by part id) and how. */
  strokes: { part: number; bone: string; a: Vector3; b: Vector3; cls: number }[]
  vector: Uint8Array
  headParts: Uint8Array
  /** What the overlays need to project like the renderer. */
  projection: { fit: { scale: number; position: [number, number, number] }; distance: number }
  eyeValue: number
  /** Sheet animation names in order. */
  animations: string[]
  warnings: string[]
  /** Milliseconds spent preparing. */
  ms: number
}

export interface SequenceOut {
  animation: string
  direction: string
  /** Direction this one mirrors (frames are the mirror image), or null. */
  mirrorOf: string | null
  result: SequenceResult
  plan: FramePlan
  /** RGBA per drawing. */
  rgba: Uint8Array[]
  ms: number
}

export interface BakeProgress {
  done: number
  total: number
  label: string
}

/**
 * Lets the UI breathe during long bakes: after ~12 ms of work, a macrotask
 * through a MessageChannel (setTimeout(0) is clamped to 4 ms when nested,
 * which alone made an 800-frame bake seconds slower).
 */
let lastYield = 0
const channel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null
const waiting: (() => void)[] = []
if (channel) channel.port1.onmessage = () => waiting.shift()?.()
const yieldToUi = (): Promise<void> => {
  const now = performance.now()
  if (now - lastYield < 12) return Promise.resolve()
  lastYield = now
  return new Promise<void>((resolve) => {
    if (!channel) return void setTimeout(resolve, 0)
    waiting.push(() => {
      lastYield = performance.now()
      resolve()
    })
    channel.port2.postMessage(0)
  })
}

/** Clip time strictly inside the clip (the end of a loop is its start). */
const clamp = (t: number, duration: number) => Math.max(0, Math.min(t, Math.max(0, duration - 1e-4)))

export class BakeEngine {
  private baker: ModelBaker | null = null
  /** Rendered cells per frame (LRU). */
  private readonly cells = new Map<string, Cells>()
  /** Finished sequences by key. */
  private readonly sequences = new Map<string, SequenceOut>()
  private readonly chunky = new WeakMap<ModelTemplate, ModelTemplate>()
  private readonly maxCells = 2400

  private renderer(): ModelBaker {
    this.baker ??= new ModelBaker()
    return this.baker
  }

  /** Forget everything cached (a model reloaded). */
  clear(): void {
    this.cells.clear()
    this.sequences.clear()
  }

  dispose(): void {
    this.clear()
    this.baker?.dispose()
    this.baker = null
  }

  /**
   * Everything a bake needs before frames: defaults, canvas, analysis,
   * symmetry, frame plans. `style` and `styleDoc` are the look, already read.
   */
  async prepare(input: {
    modelPath: string
    modelVersion: number
    template: ModelTemplate
    recipe: BakeRecipe
    project: ProjectFacts
    style: PixelStyle | null
    styleDoc?: DocPalette | null
  }): Promise<PreparedBake> {
    const started = performance.now()
    const { recipe, project, style } = input
    const base = input.template
    const restHeight = base.bounds.isEmpty() ? 1 : base.bounds.max.y - base.bounds.min.y
    const resolved = resolveBake(recipe, { height: restHeight, skinned: base.skinned, clips: base.clipInfo }, project, style)
    const template = resolved.chunky && base.skinned ? this.chunkyTemplate(base) : base
    const warnings: string[] = []
    if (recipe.clips?.length) {
      const missing = recipe.clips.filter((c) => !base.clip(c.clip, true)).map((c) => c.clip)
      if (missing.length) warnings.push(`The model has no animation ${missing.map((m) => `"${m}"`).join(', ')} (it has: ${base.clipInfo.map((c) => c.name).join(', ') || 'none'}).`)
    }
    // Canvas: every frame of every direction in one frame size, pivot (feet) on a pixel corner.
    const clipNames = resolved.clips.map((c) => c.clip)
    const animated = clipNames.length ? template.animatedBounds(clipNames, { samples: 16, inPlace: true }, new Box3()) : template.bounds.clone()
    const placementFit = modelFit(base.bounds, 0, 'bottom', 0)
    const entityBounds = fitBounds(placementFit, animated)
    const allDirections = bakeDirections(resolved.view, resolved.directionCount, false)
    const facings = allDirections.map((d) => d.facing + resolved.facingOffset)
    const bareCanvas = fitCanvas(entityBounds, facings, resolved.pitch, resolved.renderPixelsPerUnit, 2, resolved.yScale)
    // Room for gear that reaches outside the character (a spear): the same on both sides, so mirrors still line up.
    const room = recipe.room ?? { side: 0, top: 0, bottom: 0 }
    const canvas = { width: bareCanvas.width + room.side * 2, height: bareCanvas.height + room.top + room.bottom, pivot: [bareCanvas.pivot[0] + room.side, bareCanvas.pivot[1] + room.top] as [number, number] }
    if (canvas.width > 512 || canvas.height > 512) throw new Error(`The frames would be ${canvas.width} x ${canvas.height} pixels. Choose a smaller size (height) for this model.`)
    const renderKey = JSON.stringify([input.modelPath, input.modelVersion, resolved.view, resolved.pitch, resolved.facingOffset, resolved.renderPixelsPerUnit, canvas, resolved.light, resolved.chunky, recipe.thin ?? null])

    // Analysis: a few poses from the drawn facings.
    const thinFlags: Record<string, number> = {}
    for (const name of recipe.thin ?? []) thinFlags[name] = PART_FLAG_THIN
    const request = (clip: string | null, time: number, facing: number, passes: BakeRequest['passes']): BakeRequest => ({
      clip,
      time,
      inPlace: true,
      view: { facing, pitch: resolved.pitch, pixelsPerUnit: resolved.renderPixelsPerUnit, pivot: canvas.pivot, yScale: resolved.yScale },
      width: canvas.width,
      height: canvas.height,
      samples: resolved.samples,
      passes,
      placement: { anchor: 'bottom' },
      lighting: { direction: resolved.light, ambient: 0.12 },
      parts: { flags: thinFlags },
    })
    const baker = this.renderer()
    const analysisFacings = [...new Set(allDirections.filter((_, i) => i % 2 === 0 || allDirections.length <= 2).map((d) => d.facing + resolved.facingOffset))].slice(0, 3)
    const poses: { clip: string | null; time: number }[] = [{ clip: null, time: 0 }]
    for (const c of resolved.clips.slice(0, 4)) {
      const info = base.clipInfo.find((i) => i.name === base.clip(c.clip, true)?.name)
      if (info) poses.push({ clip: c.clip, time: info.duration * 0.37 })
    }
    const hist = new Map<number, ColorSample>()
    const partColors = new Map<number, number>()
    const analysis: { ids: Uint8Array; albedo: Uint8Array; lightRest: Float32Array; buffers: Parameters<typeof resolveCells>[0] }[] = []
    const partSamples = new Float64Array(256)
    for (const facing of analysisFacings) {
      for (const pose of poses) {
        const b = baker.render(template, request(pose.clip, pose.time, facing, ['ids', 'albedo', 'lightRest', 'normalDepth']))
        addToHistogram(hist, b.albedo!, b.ids, b.materials, 1)
        for (let i = 0; i < b.ids!.length; i += 4) {
          if (b.ids![i + 3]! < 128) continue
          const part = b.ids![i + 1]!
          const key = part * 16777216 + packRgb(b.albedo![i]!, b.albedo![i + 1]!, b.albedo![i + 2]!)
          partColors.set(key, (partColors.get(key) ?? 0) + 1)
        }
        countPartSamples(b.ids!, partSamples)
        analysis.push({ ids: b.ids!, albedo: b.albedo!, lightRest: b.lightRest!, buffers: b })
        await yieldToUi()
      }
    }
    // Classes: as many as the color budget for this size allows (shared ramps count once).
    const styleRamps = style ? stylePalette(style, input.styleDoc) : null
    // Within budget by, in turn: simpler small accents, highlights on the main colors only, then fewer
    // classes, never below what keeps skin, hair, clothes and gear apart.
    // Parts drawn as lines keep their own color (the blade stays metal however small).
    const rig = base.skinned ? rigFacts(base) : null
    const ppu = resolved.renderPixelsPerUnit
    const partNames = analysis[0]?.buffers.parts ?? []
    const strokeBones = rig ? [...rig.thin.values()].filter((t) => (THIN_PART_NAMES.test(t.bone) && t.length * ppu >= 4) || (t.thickness * ppu < 1.7 && t.length >= t.thickness * 2.5 && t.length * ppu >= 3)) : []
    const protect: number[] = []
    for (const t of strokeBones) {
      const part = partNames.indexOf(t.bone) + 1
      if (part <= 0) continue
      let best = -1
      let bestN = 0
      for (const [key, n] of partColors) if (Math.floor(key / 16777216) === part && n > bestN) [best, bestN] = [key % 16777216, n]
      if (best >= 0) protect.push(best)
    }
    let maxClasses = resolved.maxClasses
    let classes = clusterColors(hist.values(), { maxClasses, protect })
    // Never below the colors the character is made of: every class covering 5% or more stays.
    const minClasses = Math.max(resolved.heightPx <= 24 ? 6 : 8, classes.filter((c) => c.weight >= 0.05).length + protect.length)
    const sharedLine = resolved.heightPx <= 32 && resolved.outline !== 'selective'
    const attempt = (minorWeight: number, highlightClasses: number | undefined) => buildPalette(classes, { bands: resolved.bands, style: styleRamps, overrides: recipe.colors, minorWeight, highlightClasses, sharedLine })
    let palette = attempt(0, undefined)
    for (const [minor, hi] of [[0.04, undefined], [0.08, 3], [0.15, 2]] as const) {
      if (palette.colors.length <= resolved.budget) break
      palette = attempt(minor, hi)
    }
    while (palette.colors.length > resolved.budget && maxClasses > minClasses) {
      maxClasses--
      classes = clusterColors(hist.values(), { maxClasses, protect })
      palette = attempt(0.15, 2)
    }
    if (!classes.length) throw new Error('Nothing of the model is visible from this view. Check the model (and its size) in the world first.')
    const classify = makeClassifier(classes)
    const light2d = screenLight(resolved.light)
    const partCells = new Float64Array(256)
    const lights: number[] = []
    const parts = analysis[0]?.buffers.parts ?? []
    const thin = new Uint8Array(256)
    const keep = detailClasses(classes)
    const thinVotes = new Uint8Array(256)
    const partClassVotes = new Uint32Array(256 * 256)
    for (const a of analysis) {
      const cells = resolveCells(a.buffers, { classify, keep })
      // Thin in any pose (a blade seen edge-on) is thin.
      const samples = new Float64Array(256)
      const won = new Float64Array(256)
      countPartSamples(a.ids, samples)
      countPartCells(cells, won)
      detectThinParts(samples, won, resolved.samples).forEach((v, id) => v && thinVotes[id]!++)
      countPartCells(cells, partCells)
      for (let i = 0; i < cells.cls.length; i++) {
        const c = cells.cls[i]!
        if (!c) continue
        partClassVotes[cells.part[i]! * 256 + c]!++
      }
      // Thresholds are calibrated on the light the frames will band: after form shading.
      formLight(cells, light2d, resolved.form)
      for (let i = 0; i < cells.cls.length; i++) if (cells.cls[i]) lights.push(cells.light[i]!)
    }
    // Thin overall, or in at least a third of the analysis poses (a blade seen edge-on), not in one odd pose (a leg behind a leg).
    detectThinParts(partSamples, partCells, resolved.samples).forEach((v, id) => v && (thin[id] = 1))
    thinVotes.forEach((n, id) => n >= Math.max(2, Math.ceil(analysis.length / 3)) && (thin[id] = 1))
    parts.forEach((name, i) => {
      if (THIN_PART_NAMES.test(name)) thin[i + 1] = 1
    })
    for (const name of recipe.thin ?? []) {
      const id = parts.indexOf(name) + 1
      if (id > 0) thin[id] = 1
    }
    const thinNames = parts.filter((_, i) => thin[i + 1])
    const thresholds = calibrateBands(lights, resolved.bands)
    const sortedLights = Float32Array.from(lights).sort()
    const highlightLight = sortedLights.length ? sortedLights[Math.floor(sortedLights.length * 0.9)]! : 0.95

    // The color of each part (its most common class).
    const partClass = new Uint8Array(256)
    for (let part = 1; part < 256; part++) {
      let best = 0
      let bestN = 0
      for (let c = 1; c < 256; c++) {
        const n = partClassVotes[part * 256 + c]!
        if (n > bestN) [best, bestN] = [c, n]
      }
      partClass[part] = best
    }
    // The skeleton: face, feet, long thin parts drawn as lines.
    const strokes: PreparedBake['strokes'] = []
    const vector = new Uint8Array(256)
    for (const t of strokeBones) {
      const part = parts.indexOf(t.bone) + 1
      if (part <= 0 || !partClass[part]) continue
      vector[part] = 1
      // The line's color: the class of the part's own dominant color.
      let best = -1
      let bestN = 0
      for (const [key, n] of partColors) if (Math.floor(key / 16777216) === part && n > bestN) [best, bestN] = [key % 16777216, n]
      const cls = best >= 0 ? classify((best >> 16) & 255, (best >> 8) & 255, best & 255) : partClass[part]!
      strokes.push({ part, bone: t.bone, a: t.a, b: t.b, cls })
    }
    const headParts = new Uint8Array(256)
    if (rig?.head) {
      const id = parts.indexOf(rig.head) + 1
      if (id > 0) headParts[id] = 1
    }
    const fit = modelFit(base.bounds, 0, 'bottom', 0)
    const radius = (base.bounds.isEmpty() ? 1 : Math.max(Math.abs(base.bounds.min.x), Math.abs(base.bounds.max.x), Math.abs(base.bounds.min.y), Math.abs(base.bounds.max.y), Math.abs(base.bounds.min.z), Math.abs(base.bounds.max.z)) * Math.SQRT2 + 0.01) * fit.scale * Math.max(1, resolved.yScale)

    // Symmetry: right vs left (mirrored) and front vs itself (mirrored), rest pose.
    let symmetry = { mismatch: 0, symmetric: true, differing: [] as string[] }
    if (resolved.directionCount > 1) {
      const cellsAt = (facing: number) => resolveCells(baker.render(template, request(null, 0, facing + resolved.facingOffset, ['ids', 'albedo'])), { classify })
      const right = cellsAt(90)
      const left = cellsAt(270)
      const front = cellsAt(0)
      const a = mirrorMismatch(right, left)
      const b = mirrorMismatch(front, front)
      const mismatch = Math.max(a.mismatch, b.mismatch)
      const counts = new Map<number, number>()
      for (const m of [a.classes, b.classes]) for (const [c, n] of m) counts.set(c, (counts.get(c) ?? 0) + n)
      const differing = [...counts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([c]) => classes[c - 1]?.key ?? '')
      symmetry = { mismatch: Math.round(mismatch * 1000) / 1000, symmetric: mismatch < 0.035, differing: differing.filter(Boolean) }
    }
    const mirror = recipe.mirror === 'always' || (recipe.mirror === 'auto' && symmetry.symmetric)
    const directions = bakeDirections(resolved.view, resolved.directionCount, mirror)
    if (resolved.directionCount > 1 && recipe.mirror === 'auto' && !symmetry.symmetric) warnings.push(`The model is not symmetric (${Math.round(symmetry.mismatch * 100)}% differs, mostly ${symmetry.differing.join(', ')}), so left-facing directions are drawn on their own instead of mirrored.`)

    // Frame plans.
    const plans = new Map<string, { clip: string; plan: FramePlan; speed?: number; kind?: string }>()
    const animations: string[] = []
    for (const c of resolved.clips) {
      const clip = template.clip(c.clip, true)
      if (!clip) continue
      const motion = this.motion(template, clip)
      const name = c.name ?? clip.name
      const loop = c.loop ?? shouldLoop(clip.name, motion)
      const count = c.frames ?? defaultFrameCount(clip.name, motion, recipe.motion, restHeight)
      // Ground speed (art pixels per second) for walks and runs: the root's travel per cycle.
      const kind = actionKind(clip.name)
      const source = findClip(base.clips, c.clip)
      const travel = source && (kind === 'walk' || kind === 'run') ? rootTravel(source, base.roots) : 0
      // In-place cycles (most libraries, foliage.walk): the planted foot sweeps back at ground speed.
      const groundSpeed = travel > 0 && clip.duration > 0 ? travel / clip.duration : kind === 'walk' || kind === 'run' ? plantedFootSpeed(template, clip, restHeight) : 0
      const speed = groundSpeed > 0 ? Math.round(groundSpeed * ppu * 10) / 10 : undefined
      plans.set(name, { clip: c.clip, plan: planFrames(motion, count, loop), speed, kind })
      animations.push(name)
      await yieldToUi()
    }
    if (!animations.length) {
      // No animation: the rest pose as one picture (props, buildings).
      plans.set('Still', { clip: '', plan: { times: [0], durations: [0.2], keys: [0], fps: 5, repeats: [1], loop: true } })
      animations.push('Still')
    }

    const shade: ShadeSettings = {
      thresholds,
      hysteresis: resolved.hysteresis,
      outline: resolved.outline,
      innerLines: resolved.innerLines,
      creases: resolved.creases,
      highlights: resolved.highlights,
      highlightLight,
      lineDepth: resolved.lineDepth,
      light2d: screenLight(resolved.light),
    }
    const key = JSON.stringify([renderKey, style?.name ?? 'model', recipe.colors, recipe.detail, recipe.shading, recipe.outline ?? null, recipe.innerLines, recipe.highlights, recipe.mirror, recipe.motion, mirror, recipe.eyes, recipe.eyeColor ?? null, recipe.smears, resolved.form, resolved.budget])
    return {
      key,
      renderKey,
      modelPath: input.modelPath,
      modelVersion: input.modelVersion,
      template,
      base,
      recipe,
      resolved,
      style,
      canvas,
      bareCanvas,
      facings,
      directions,
      symmetry,
      classes,
      palette,
      styleRamps,
      lineColor: sharedLine || resolved.outline === 'dark' ? (sharedLine ? (palette.colors[(palette.ramps[0]?.[0] ?? palette.outline) - 1] ?? null) : (palette.colors[palette.outline - 1] ?? null)) : null,
      shade,
      thin,
      keep,
      thinNames,
      rig,
      strokes,
      vector,
      headParts,
      projection: { fit: { scale: fit.scale, position: fit.position }, distance: radius * 4 + 2 },
      eyeValue: recipe.eyeColor ? paletteValue(palette, recipe.eyeColor) : palette.outline,
      plans,
      animations,
      warnings,
      ms: Math.round(performance.now() - started),
    }
  }

  /** Bone (or node) positions at 60 Hz: what the frame planner reads the motion from. */
  motion(template: ModelTemplate, clip: AnimationClip): MotionSamples {
    const instance = template.instantiate()
    const mixer = new AnimationMixer(instance)
    const action = mixer.clipAction(clip)
    action.play()
    const tracked: Object3D[] = []
    instance.traverse((o) => {
      if (o.name && ((o as { isBone?: boolean }).isBone || clip.tracks.some((t) => t.name.startsWith(`${o.name}.`)))) tracked.push(o)
    })
    const objects = tracked.slice(0, 48)
    const step = 1 / 60
    const n = Math.max(2, Math.round(clip.duration / step) + 1)
    const features: Float32Array[] = []
    const p = new Vector3()
    const q = new Vector3()
    for (let k = 0; k < n; k++) {
      const t = Math.min(clip.duration, k * step)
      mixer.setTime(k === n - 1 ? Math.max(0, clip.duration - 1e-4) : t)
      instance.updateMatrixWorld(true)
      const f = new Float32Array(objects.length * 6)
      objects.forEach((o, i) => {
        p.set(0, 0, 0).applyMatrix4(o.matrixWorld)
        q.set(0.15, 0.15, 0.15).applyMatrix4(o.matrixWorld)
        f.set([p.x, p.y, p.z, q.x, q.y, q.z], i * 6)
      })
      features.push(f)
    }
    mixer.stopAllAction()
    mixer.uncacheRoot(instance)
    return { step, duration: clip.duration, features }
  }

  /** The model with bigger head and hands (bake only). */
  private chunkyTemplate(template: ModelTemplate): ModelTemplate {
    let wrapped = this.chunky.get(template)
    if (wrapped) return wrapped
    wrapped = Object.create(template) as ModelTemplate
    wrapped.instantiate = () => {
      const instance = template.instantiate()
      instance.traverse((o) => {
        if (!(o as { isBone?: boolean }).isBone) return
        const s = chunkyScale(o.name)
        if (s !== 1) o.scale.multiplyScalar(s)
      })
      return instance
    }
    this.chunky.set(template, wrapped)
    return wrapped
  }

  /** Rendered cells of one frame (cached); `layer` renders a gear layer's template instead of the character. */
  private renderCells(p: PreparedBake, clip: string, time: number, facing: number, classify: (r: number, g: number, b: number) => number, target: [number, number, number] = [0, 0, 0], layer?: PreparedGear): Cells {
    const key = `${layer ? layer.key : p.renderKey}|${(layer ?? p).classes.map((c) => c.key).join(',')}|${clip}|${time.toFixed(5)}|${facing}|${target.map((v) => v.toFixed(5))}|${[...(layer ?? p).vector].join('')}`
    const hit = this.cells.get(key)
    if (hit) {
      this.cells.delete(key)
      this.cells.set(key, hit)
      return hit
    }
    const thinFlags: Record<string, number> = {}
    for (const name of p.recipe.thin ?? []) thinFlags[name] = PART_FLAG_THIN
    const b = this.renderer().render(layer ? layer.template : p.template, {
      clip: clip || null,
      time,
      inPlace: true,
      view: { facing, pitch: p.resolved.pitch, pixelsPerUnit: p.resolved.renderPixelsPerUnit, pivot: p.canvas.pivot, yScale: p.resolved.yScale, target },
      width: p.canvas.width,
      height: p.canvas.height,
      samples: p.resolved.samples,
      passes: ['ids', 'albedo', 'lightRest', 'normalDepth'],
      placement: { anchor: 'bottom' },
      lighting: { direction: p.resolved.light, ambient: 0.12 },
      parts: layer ? { by: 'mesh', flags: thinFlags } : { flags: thinFlags },
    })
    const cells = resolveCells(b, { classify, thin: (layer ?? p).thin, keep: (layer ?? p).keep, exclude: (layer ?? p).vector })
    this.cells.set(key, cells)
    while (this.cells.size > this.maxCells) this.cells.delete(this.cells.keys().next().value!)
    return cells
  }

  /** Sequence key: what makes a sequence's pixels (the look, its plan, its fixes). */
  sequenceKey(p: PreparedBake, animation: string, direction: BakeDirection): string {
    const plan = p.plans.get(animation)
    const fixes = p.recipe.fixes.filter((f) => f.animation === animation && f.direction === (direction.mirrorOf ?? direction.name))
    return JSON.stringify([p.key, animation, direction.name, direction.mirrorOf, plan?.clip, plan?.plan.times, plan?.plan.loop, fixes])
  }

  /** Bakes (or returns the cached) frames of one animation in one direction. */
  async sequence(p: PreparedBake, animation: string, direction: BakeDirection, options: { repair?: boolean } = {}): Promise<SequenceOut> {
    const key = this.sequenceKey(p, animation, direction) + (options.repair === false ? '|raw' : '')
    const hit = this.sequences.get(key)
    if (hit) return hit
    const started = performance.now()
    const entry = p.plans.get(animation)
    if (!entry) throw new Error(`No animation "${animation}" in this bake.`)
    if (direction.mirrorOf) {
      const source = p.directions.find((d) => d.name === direction.mirrorOf)!
      const base = await this.sequence(p, animation, source, options)
      const frames = base.result.frames.map(mirrorFrame)
      const depth = base.result.depth?.map((d) => mirrorDepth(d, p.canvas.width))
      const out: SequenceOut = { ...base, direction: direction.name, mirrorOf: source.name, result: { ...base.result, frames, ...(depth ? { depth } : {}) }, rgba: frames.map((f) => frameRgba(f.pixels, p.palette)), ms: performance.now() - started }
      this.remember(key, out)
      return out
    }
    const classify = makeClassifier(p.classes)
    const facing = direction.facing + p.resolved.facingOffset
    const cells: Cells[] = []
    const overlays: (FrameOverlay | null)[] = []
    const clipObj = entry.clip ? p.template.clip(entry.clip, true) : null
    const poser = p.rig ? this.poser(p.template) : null
    const locomotion = entry.kind === 'walk' || entry.kind === 'run'
    const ppu = p.resolved.renderPixelsPerUnit
    const view = (target: [number, number, number]): Projection => ({ fit: p.projection.fit, facing, pitch: p.resolved.pitch, yScale: p.resolved.yScale, pixelsPerUnit: ppu, pivot: p.canvas.pivot, target, distance: p.projection.distance })
    for (const time of entry.plan.times) {
      const t = clamp(time, clipObj?.duration ?? 0)
      let target: [number, number, number] = [0, 0, 0]
      let overlay: FrameOverlay | null = null
      if (poser && p.rig) {
        poser.pose(clipObj, t)
        target = this.pinTarget(p, poser, locomotion, view)
        overlay = this.overlay(p, poser, view(target))
      }
      cells.push(this.renderCells(p, entry.clip, t, facing, classify, target))
      overlays.push(overlay)
      await yieldToUi()
    }
    // Smears behind fast swings of drawn blades (attacks and one-shots).
    if (p.resolved.smears && (entry.kind === 'attack' || !entry.plan.loop)) {
      const blades = new Set(p.strokes.filter((x) => THIN_PART_NAMES.test(x.bone)).map((x) => x.part))
      for (let t = 1; t < overlays.length; t++) {
        const prev = overlays[t - 1]?.strokes ?? []
        const cur = overlays[t]
        if (!cur?.strokes) continue
        for (const s of cur.strokes) {
          const before = prev.find((x) => x.part === s.part)
          if (!before || !blades.has(s.part)) continue
          const poly = smearBetween(before, s, { seconds: entry.plan.times[t]! - entry.plan.times[t - 1]! })
          if (poly) (cur.smears ??= []).push({ points: poly, cls: s.cls })
        }
      }
    }
    const fixes = p.recipe.fixes.filter((f) => f.animation === animation && f.direction === direction.name)
    const r = p.resolved
    const result = bakeSequence(cells, p.palette, p.shade, {
      loop: entry.plan.loop,
      thin: p.thin,
      fixes,
      repair: options.repair,
      boilEpsilon: 0.6 / ppu,
      forms: { islands: r.islands, smooth: r.smooth, form: r.form, keep: p.keep, bandClusters: r.bandClusters },
      overlays,
      overlay: { headParts: p.headParts, eye: p.eyeValue, eyeSize: r.heightPx >= 44 ? 2 : 1 },
      depth: true,
    })
    const out: SequenceOut = { animation, direction: direction.name, mirrorOf: null, result, plan: entry.plan, rgba: result.frames.map((f) => frameRgba(f.pixels, p.palette)), ms: performance.now() - started }
    this.remember(key, out)
    return out
  }

  /** Foot pinning (posed `poser`): the planted (lowest) foot lands on a pixel center, so it holds its pixel while the body steps. */
  private pinTarget(p: PreparedBake, poser: Poser, locomotion: boolean, view: (target: [number, number, number]) => Projection): [number, number, number] {
    if (!locomotion || !p.rig?.feet.length) return [0, 0, 0]
    let low: Vector3 | null = null
    for (const f of p.rig.feet) {
      const w = poser.boneWorld(f)
      if (w && (!low || w.y < low.y)) low = w
    }
    if (!low) return [0, 0, 0]
    const x = project(low, view([0, 0, 0])).x
    const offset = Math.round(x - 0.5) + 0.5 - x
    return [-offset / p.resolved.renderPixelsPerUnit, 0, 0]
  }

  /** Eye marks and stroke lines of the current pose. */
  private overlay(p: PreparedBake, poser: Poser, view: Projection): FrameOverlay {
    const out: FrameOverlay = {}
    const rig = p.rig!
    if (p.resolved.eyes && rig.head && rig.eyes && rig.headForwardLocal) {
      const q = poser.boneQuaternion(rig.head)
      const a = poser.posed(rig.head, rig.eyes[0])
      const b = poser.posed(rig.head, rig.eyes[1])
      if (q && a && b) {
        const forward = rig.headForwardLocal.clone().applyQuaternion(q)
        const mid = a.clone().add(b).multiplyScalar(0.5)
        out.eyes = []
        for (const e of [a, b]) {
          // Each eye looks a little outward: in profile only the near one faces the viewer.
          const side = e.clone().sub(mid).normalize()
          const n = viewDirection(forward.clone().addScaledVector(side, 0.75).normalize(), view)
          if (n.z <= 0.12) continue
          const px = project(e, view)
          out.eyes.push({ x: px.x, y: px.y })
        }
      }
    }
    if (p.strokes.length) {
      out.strokes = []
      for (const s of p.strokes) {
        const a = poser.posed(s.bone, s.a)
        const b = poser.posed(s.bone, s.b)
        if (!a || !b) continue
        const pa = project(a, view)
        const pb = project(b, view)
        out.strokes.push({ x0: pa.x, y0: pa.y, x1: pb.x, y1: pb.y, d0: pa.depth, d1: pb.depth, cls: s.cls, part: s.part })
      }
    }
    return out
  }

  private readonly posers = new WeakMap<ModelTemplate, Poser>()
  private poser(template: ModelTemplate): Poser {
    let poser = this.posers.get(template)
    if (!poser) {
      poser = new Poser(template)
      this.posers.set(template, poser)
    }
    return poser
  }

  private remember(key: string, out: SequenceOut): void {
    this.sequences.set(key, out)
    while (this.sequences.size > 400) this.sequences.delete(this.sequences.keys().next().value!)
  }

  /** Every sequence of the bake, `first` (animation, direction) first; reports progress. */
  async all(p: PreparedBake, options: { first?: { animation: string; direction: string }; onProgress?: (progress: BakeProgress) => void; signal?: { cancelled: boolean } } = {}): Promise<SequenceOut[]> {
    const jobs: { animation: string; direction: BakeDirection }[] = []
    for (const animation of p.animations) for (const direction of p.directions) jobs.push({ animation, direction })
    const order = [...jobs].sort((a, b) => {
      const fa = options.first && a.animation === options.first.animation && a.direction.name === options.first.direction ? 0 : 1
      const fb = options.first && b.animation === options.first.animation && b.direction.name === options.first.direction ? 0 : 1
      return fa - fb || (a.direction.mirrorOf ? 1 : 0) - (b.direction.mirrorOf ? 1 : 0)
    })
    const done = new Map<string, SequenceOut>()
    let n = 0
    for (const job of order) {
      if (options.signal?.cancelled) throw new BakeCancelled()
      options.onProgress?.({ done: n, total: order.length, label: `${job.animation}${job.direction.name ? ` · ${job.direction.name}` : ''}` })
      done.set(`${job.animation}|${job.direction.name}`, await this.sequence(p, job.animation, job.direction))
      n++
    }
    options.onProgress?.({ done: n, total: order.length, label: 'Done' })
    return jobs.map((j) => done.get(`${j.animation}|${j.direction.name}`)!)
  }

  // --- gear layers (docs/design/2026-12-10-baked-gear.md) ------------------------------------

  private readonly gearTemplates = new Map<string, BuiltGearTemplate>()
  private readonly gearSequences = new Map<string, GearSequenceOut>()

  /** The template of a piece (cached by what makes its pixels). */
  gearTemplateOf(p: PreparedBake, piece: GearPiece): BuiltGearTemplate {
    const key = JSON.stringify([p.modelPath, p.modelVersion, piece.slot, piece.item, piece.modelPath, piece.modelVersion, piece.mount, p.resolved.chunky && p.base.skinned])
    let built = this.gearTemplates.get(key)
    if (!built) {
      built = gearTemplate(p.base, piece, !!(p.resolved.chunky && p.base.skinned))
      this.gearTemplates.set(key, built)
      while (this.gearTemplates.size > 64) this.gearTemplates.delete(this.gearTemplates.keys().next().value!)
    }
    return built
  }

  /**
   * Room the character's frame needs so these pieces fit in every pose and
   * facing (pixels beyond the character's own canvas; 0 when they fit).
   */
  roomFor(p: PreparedBake, pieces: readonly GearPiece[]): { side: number; top: number; bottom: number } {
    const clipNames = p.resolved.clips.map((c) => c.clip)
    const box = new Box3()
    for (const piece of pieces) {
      const t = this.gearTemplateOf(p, piece).template
      box.union(clipNames.length ? t.animatedBounds(clipNames, { samples: 16, inPlace: true }, new Box3()) : t.bounds.clone())
    }
    if (box.isEmpty()) return { side: 0, top: 0, bottom: 0 }
    const fit = modelFit(p.base.bounds, 0, 'bottom', 0)
    const c = fitCanvas(fitBounds(fit, box), p.facings, p.resolved.pitch, p.resolved.renderPixelsPerUnit, 2, p.resolved.yScale)
    const b = p.bareCanvas
    return {
      side: Math.max(0, c.pivot[0] - b.pivot[0]),
      top: Math.max(0, c.pivot[1] - b.pivot[1]),
      bottom: Math.max(0, c.height - c.pivot[1] - (b.height - b.pivot[1])),
    }
  }

  /** What a gear layer needs before frames: its template, colors and ramps (the character's light and style), thin parts and lines. */
  async prepareGear(p: PreparedBake, piece: GearPiece): Promise<PreparedGear> {
    const built = this.gearTemplateOf(p, piece)
    const template = built.template
    const resolved = p.resolved
    const baker = this.renderer()
    const request = (clip: string | null, time: number, facing: number): BakeRequest => ({
      clip,
      time,
      inPlace: true,
      view: { facing, pitch: resolved.pitch, pixelsPerUnit: resolved.renderPixelsPerUnit, pivot: p.canvas.pivot, yScale: resolved.yScale },
      width: p.canvas.width,
      height: p.canvas.height,
      samples: resolved.samples,
      passes: ['ids', 'albedo', 'lightRest', 'normalDepth'],
      placement: { anchor: 'bottom' },
      lighting: { direction: resolved.light, ambient: 0.12 },
      parts: { by: 'mesh' },
    })
    const facings = [...new Set(p.directions.filter((d) => !d.mirrorOf).map((d) => d.facing + resolved.facingOffset))].slice(0, 4)
    const poses: { clip: string | null; time: number }[] = [{ clip: null, time: 0 }]
    for (const [, entry] of [...p.plans].slice(0, 6)) {
      const clip = entry.clip ? template.clip(entry.clip, true) : null
      if (clip) poses.push({ clip: entry.clip, time: clip.duration * 0.37 })
    }
    const hist = new Map<number, ColorSample>()
    const partSamples = new Float64Array(256)
    const analysis: Parameters<typeof resolveCells>[0][] = []
    for (const facing of facings) {
      for (const pose of poses) {
        const b = baker.render(template, request(pose.clip, pose.time, facing))
        addToHistogram(hist, b.albedo!, b.ids, b.materials, 1)
        countPartSamples(b.ids!, partSamples)
        analysis.push(b)
        await yieldToUi()
      }
    }
    if (!hist.size) throw new Error(built.problems.length ? `${piece.item}: ${built.problems.join('; ')}` : `${piece.item} doesn't show on the character in any pose (its model is empty, or far from the bone "${piece.mount.bone.join(', ')}").`)
    // Its own colors, fewer than the character's (an item is one or two materials and their accents).
    const maxClasses = Math.max(3, Math.min(resolved.maxClasses, 8))
    const budget = Math.max(6, Math.round(resolved.budget * 0.6))
    let classes = clusterColors(hist.values(), { maxClasses })
    const sharedLine = resolved.heightPx <= 32 && resolved.outline !== 'selective'
    const attempt = (minorWeight: number, highlightClasses: number | undefined) => buildPalette(classes, { bands: resolved.bands, style: p.styleRamps, overrides: p.recipe.colors, minorWeight, highlightClasses, sharedLine, lineColor: p.lineColor })
    let palette = attempt(0, undefined)
    for (const [minor, hi] of [[0.04, undefined], [0.08, 3], [0.15, 2]] as const) {
      if (palette.colors.length <= budget) break
      palette = attempt(minor, hi)
    }
    let n = maxClasses
    while (palette.colors.length > budget && n > 3) {
      n--
      classes = clusterColors(hist.values(), { maxClasses: n })
      palette = attempt(0.15, 2)
    }
    const classify = makeClassifier(classes)
    const keep = detailClasses(classes)
    const parts = analysis[0]?.parts ?? []
    const partCells = new Float64Array(256)
    for (const a of analysis) countPartCells(resolveCells(a, { classify, keep }), partCells)
    const thin = new Uint8Array(256)
    detectThinParts(partSamples, partCells, resolved.samples).forEach((v, id) => v && (thin[id] = 1))
    parts.forEach((name, i) => {
      if (THIN_PART_NAMES.test(name)) thin[i + 1] = 1
    })
    // Long thin pieces (a blade, a spear shaft) are drawn as pixel-perfect lines like the character's.
    const ppu = resolved.renderPixelsPerUnit
    const strokes: PreparedGear['strokes'] = []
    const vector = new Uint8Array(256)
    for (const m of built.meshes) {
      const dims = [m.size.x, m.size.y, m.size.z]
      const axis = dims.indexOf(Math.max(...dims))
      const length = dims[axis]!
      const thickness = Math.max(...dims.filter((_, i) => i !== axis))
      const named = THIN_PART_NAMES.test(m.name) && length * ppu >= 4 && thickness * ppu < 2.5
      if (!(named || (thickness * ppu < 1.7 && length >= thickness * 2.5 && length * ppu >= 3))) continue
      const part = parts.indexOf(m.name) + 1
      if (part <= 0) continue
      const center = m.box.getCenter(new Vector3())
      const half = new Vector3()
      half.setComponent(axis, (m.box.max.getComponent(axis) - m.box.min.getComponent(axis)) / 2)
      // The line's color: the part's most common class.
      const votes = new Map<number, number>()
      for (const a of analysis) {
        const cells = resolveCells(a, { classify })
        for (let i = 0; i < cells.cls.length; i++) if (cells.part[i] === part && cells.cls[i]) votes.set(cells.cls[i]!, (votes.get(cells.cls[i]!) ?? 0) + 1)
      }
      const cls = [...votes.entries()].sort((x, y) => y[1] - x[1])[0]?.[0]
      if (!cls) continue
      vector[part] = 1
      strokes.push({ part, mesh: m.name, a: center.clone().sub(half), b: center.clone().add(half), cls })
    }
    const key = JSON.stringify([p.key, piece.slot, piece.item, piece.modelPath, piece.modelVersion, piece.mount, classes.map((c) => c.key), budget, GEAR_PIPELINE_VERSION])
    return { key, piece, template, skinned: built.skinned, classes, palette, thin, keep, vector, strokes, problems: [...built.problems] }
  }

  /**
   * One animation in one direction of a gear layer: drawn at the character's
   * exact times, offsets and light, then hidden where the character's own
   * drawing is in front (per pixel, by depth).
   */
  async gearSequence(p: PreparedBake, g: PreparedGear, animation: string, direction: BakeDirection): Promise<GearSequenceOut> {
    const key = `${g.key}|${this.sequenceKey(p, animation, direction)}`
    const hit = this.gearSequences.get(key)
    if (hit) return hit
    if (direction.mirrorOf) {
      const source = p.directions.find((d) => d.name === direction.mirrorOf)!
      const base = await this.gearSequence(p, g, animation, source)
      const frames = base.frames.map(mirrorFrame)
      const out: GearSequenceOut = { ...base, direction: direction.name, mirrorOf: source.name, frames, depth: base.depth.map((d) => mirrorDepth(d, p.canvas.width)), rgba: frames.map((f) => frameRgba(f.pixels, g.palette)) }
      this.rememberGear(key, out)
      return out
    }
    const body = await this.sequence(p, animation, direction)
    const entry = p.plans.get(animation)
    if (!entry) throw new Error(`No animation "${animation}" in this bake.`)
    const classify = makeClassifier(g.classes)
    const facing = direction.facing + p.resolved.facingOffset
    const clipObj = entry.clip ? p.template.clip(entry.clip, true) : null
    const gearClip = entry.clip ? g.template.clip(entry.clip, true) : null
    const poser = p.rig ? this.poser(p.template) : null
    const gearPoser = g.strokes.length ? this.poser(g.template) : null
    const locomotion = entry.kind === 'walk' || entry.kind === 'run'
    const ppu = p.resolved.renderPixelsPerUnit
    const view = (target: [number, number, number]): Projection => ({ fit: p.projection.fit, facing, pitch: p.resolved.pitch, yScale: p.resolved.yScale, pixelsPerUnit: ppu, pivot: p.canvas.pivot, target, distance: p.projection.distance })
    const cells: Cells[] = []
    const overlays: (FrameOverlay | null)[] = []
    for (const time of entry.plan.times) {
      const t = clamp(time, clipObj?.duration ?? 0)
      let target: [number, number, number] = [0, 0, 0]
      if (poser && p.rig) {
        poser.pose(clipObj, t)
        target = this.pinTarget(p, poser, locomotion, view)
      }
      let overlay: FrameOverlay | null = null
      if (gearPoser) {
        gearPoser.pose(gearClip, t)
        const v = view(target)
        overlay = { strokes: [] }
        for (const s of g.strokes) {
          const mesh = gearPoser.instance.getObjectByName(s.mesh)
          if (!mesh) continue
          const a = project(s.a.clone().applyMatrix4(mesh.matrixWorld), v)
          const b = project(s.b.clone().applyMatrix4(mesh.matrixWorld), v)
          overlay.strokes!.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, d0: a.depth, d1: b.depth, cls: s.cls, part: s.part })
        }
      }
      cells.push(this.renderCells(p, entry.clip, t, facing, classify, target, g))
      overlays.push(overlay)
      await yieldToUi()
    }
    if (p.resolved.smears && (entry.kind === 'attack' || !entry.plan.loop)) {
      for (let t = 1; t < overlays.length; t++) {
        const prev = overlays[t - 1]?.strokes ?? []
        const cur = overlays[t]
        if (!cur?.strokes) continue
        for (const s of cur.strokes) {
          const before = prev.find((x) => x.part === s.part)
          if (!before || !THIN_PART_NAMES.test(g.strokes.find((x) => x.part === s.part)?.mesh ?? '')) continue
          const poly = smearBetween(before, s, { seconds: entry.plan.times[t]! - entry.plan.times[t - 1]! })
          if (poly) (cur.smears ??= []).push({ points: poly, cls: s.cls })
        }
      }
    }
    const r = p.resolved
    const result = bakeSequence(cells, g.palette, p.shade, {
      loop: entry.plan.loop,
      thin: g.thin,
      boilEpsilon: 0.6 / ppu,
      forms: { islands: r.islands, smooth: r.smooth, form: r.form, keep: g.keep, bandClusters: r.bandClusters },
      overlays,
      overlay: { headParts: new Uint8Array(256), eye: 0, eyeSize: 1 },
      depth: true,
    })
    const depth = result.depth!
    let shown = 0
    result.frames.forEach((frame, t) => {
      const b = body.result.frames[t]
      const bd = body.result.depth?.[t]
      const kept = b && bd ? occludeByBody(frame, depth[t]!, b, bd) : frame.kind.reduce((n, k) => n + (k ? 1 : 0), 0)
      if (kept) shown++
    })
    const out: GearSequenceOut = { animation, direction: direction.name, mirrorOf: null, frames: result.frames, depth, rgba: result.frames.map((f) => frameRgba(f.pixels, g.palette)), shown, flicker: result.flicker.repaired }
    this.rememberGear(key, out)
    return out
  }

  private rememberGear(key: string, out: GearSequenceOut): void {
    this.gearSequences.set(key, out)
    while (this.gearSequences.size > 400) this.gearSequences.delete(this.gearSequences.keys().next().value!)
  }

  /** Every sequence of a gear layer (the character's are baked first when not cached). */
  async gearAll(p: PreparedBake, g: PreparedGear, options: { onProgress?: (progress: BakeProgress) => void; signal?: { cancelled: boolean } } = {}): Promise<GearSequenceOut[]> {
    const out: GearSequenceOut[] = []
    const jobs: { animation: string; direction: BakeDirection }[] = []
    for (const animation of p.animations) for (const direction of p.directions) jobs.push({ animation, direction })
    let n = 0
    for (const job of jobs) {
      if (options.signal?.cancelled) throw new BakeCancelled()
      options.onProgress?.({ done: n, total: jobs.length, label: `${job.animation}${job.direction.name ? ` · ${job.direction.name}` : ''}` })
      out.push(await this.gearSequence(p, g, job.animation, job.direction))
      n++
    }
    return out
  }

  /** A gear layer's three images, laid out exactly like the character's sheet. */
  packGear(p: PreparedBake, sequences: readonly GearSequenceOut[]): { width: number; height: number; image: Uint8Array; normal: Uint8Array; depth: Uint8Array } {
    const drawn = sequences.filter((s) => !s.mirrorOf)
    const named = p.directions.length > 1 || p.directions[0]!.name !== ''
    const input = (frames: (s: GearSequenceOut) => { rgba: Uint8Array; normal: Uint8Array }[]) => ({
      frameWidth: p.canvas.width,
      frameHeight: p.canvas.height,
      pivot: p.canvas.pivot,
      pixelsPerUnit: p.resolved.sheetPixelsPerUnit,
      sequences: drawn.map((s) => {
        const plan = p.plans.get(s.animation)!.plan
        return { animation: s.animation, direction: s.direction, frames: frames(s), repeats: plan.repeats, fps: plan.fps, loop: plan.loop }
      }),
      directions: named ? p.directions.map((d) => d.name) : [],
      mirror: {},
      image: 'x.png',
      normalMap: 'x.normal.png',
    })
    const colors = packSheet(input((s) => s.frames.map((f, i) => ({ rgba: s.rgba[i]!, normal: f.normal }))))
    const ref = p.projection.distance
    const depth = packSheet(input((s) => s.depth.map((d) => ({ rgba: encodeDepth(d, ref), normal: new Uint8Array(d.length * 4) }))))
    return { width: colors.width, height: colors.height, image: colors.image, normal: colors.normal, depth: depth.image }
  }

  /** The sheet, its normal map and `*.sprite.json` for finished sequences. */
  pack(p: PreparedBake, sequences: readonly SequenceOut[], files: { image: string; normalMap: string }): PackOutput {
    const named = p.directions.length > 1 || p.directions[0]!.name !== ''
    const drawn = sequences.filter((s) => !s.mirrorOf)
    return packSheet({
      frameWidth: p.canvas.width,
      frameHeight: p.canvas.height,
      pivot: p.canvas.pivot,
      pixelsPerUnit: p.resolved.sheetPixelsPerUnit,
      sequences: drawn.map((s) => ({
        animation: s.animation,
        direction: s.direction,
        frames: s.result.frames.map((f, i) => ({ rgba: s.rgba[i]!, normal: f.normal })),
        repeats: s.plan.repeats,
        fps: s.plan.fps,
        loop: s.plan.loop,
        speed: p.plans.get(s.animation)?.speed,
      })),
      directions: named ? p.directions.map((d) => d.name) : [],
      mirror: Object.fromEntries(p.directions.filter((d) => d.mirrorOf).map((d) => [d.name, d.mirrorOf!])),
      defaultDirection: named ? (p.directions.find((d) => d.name === 'down') ?? p.directions[0])!.name : undefined,
      image: files.image,
      normalMap: files.normalMap,
    })
  }
}

export interface PreparedGear {
  /** Changes whenever anything that makes the layer's pixels changes. */
  key: string
  piece: GearPiece
  template: ModelTemplate
  skinned: boolean
  classes: ColorClass[]
  palette: BakePalette
  thin: Uint8Array
  keep: Uint8Array
  /** Parts drawn as lines instead of rendered pixels, and the lines (ends in the mesh's own space). */
  vector: Uint8Array
  strokes: { part: number; mesh: string; a: Vector3; b: Vector3; cls: number }[]
  problems: string[]
}

export interface GearSequenceOut {
  animation: string
  direction: string
  mirrorOf: string | null
  /** Finished drawings, already hidden where the character is in front. */
  frames: ShadedFrame[]
  depth: Float32Array[]
  rgba: Uint8Array[]
  /** Drawings where some of the item shows. */
  shown: number
  flicker: number
}

export class BakeCancelled extends Error {
  constructor() {
    super('Bake cancelled')
  }
}

/** Facts a report shows about a finished bake. */
export function bakeFacts(sequences: readonly SequenceOut[]) {
  const used = new Set<number>()
  let flickerFound = 0
  let flickerRepaired = 0
  let boil = 0
  let stale = 0
  for (const s of sequences) {
    for (const f of s.result.frames) for (const v of f.pixels) if (v) used.add(v)
    if (!s.mirrorOf) {
      flickerFound += s.result.flicker.found
      flickerRepaired += s.result.flicker.repaired
      boil = Math.max(boil, s.result.boil)
      stale += s.result.fixesStale
    }
  }
  return { colors: used.size, flickerFound, flickerRepaired, worstBoil: Math.round(boil * 1000) / 10, staleFixes: stale }
}

export type { ShadedFrame }

/**
 * Ground speed (model units per second) of an in-place walk or run: how fast
 * the planted foot sweeps backward relative to the body, the speed at which
 * the character must move for its feet not to slide. 0 when unclear.
 */
export function plantedFootSpeed(template: ModelTemplate, clip: AnimationClip, height: number): number {
  if (!(clip.duration > 0)) return 0
  const instance = template.instantiate()
  const feet: Object3D[] = []
  instance.traverse((o) => {
    if ((o as { isBone?: boolean }).isBone && /foot|ankle/i.test(o.name) && !/ball|toe|end/i.test(o.name)) feet.push(o)
  })
  if (feet.length < 2) return 0
  const mixer = new AnimationMixer(instance)
  mixer.clipAction(clip).play()
  const step = 1 / 60
  const n = Math.max(3, Math.round(clip.duration / step))
  const samples: { y: number; x: number; z: number }[][] = []
  const p = new Vector3()
  for (let k = 0; k <= n; k++) {
    mixer.setTime(Math.min(clip.duration - 1e-4, k * step))
    instance.updateMatrixWorld(true)
    samples.push(feet.map((f) => (f.getWorldPosition(p), { x: p.x, y: p.y, z: p.z })))
  }
  mixer.stopAllAction()
  mixer.uncacheRoot(instance)
  const ground = Math.min(...samples.flatMap((s) => s.map((f) => f.y)))
  const speeds: number[] = []
  for (let k = 0; k < n; k++) {
    // The lower foot carries the body; only while it is on the ground.
    const a = samples[k]!
    const i = a.reduce((low, f, j) => (f.y < a[low]!.y ? j : low), 0)
    if (a[i]!.y > ground + 0.03 * height) continue
    const b = samples[k + 1]![i]!
    speeds.push(Math.hypot(b.x - a[i]!.x, b.z - a[i]!.z) / step)
  }
  if (speeds.length < n * 0.3) return 0
  speeds.sort((x, y) => x - y)
  return speeds[Math.floor(speeds.length / 2)]!
}
