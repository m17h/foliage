/**
 * The effect stage: one effect on a small set, drawn by the runtime's own
 * EffectView, so what it shows is what the game draws. Three things use it,
 * so the person and Claude see the same picture:
 *
 *   - the effect workbench (workbench/): played live, scrubbed, slowed down,
 *     moved along a path, parts hidden or soloed;
 *   - contact sheets: several moments on one image (the AI's view_effect
 *     tool and the scripted checks), with a cell at the effect's size in the
 *     game;
 *   - the picker's moving thumbnails (a strip of frames played back by CSS,
 *     so a grid of 26 live previews costs no GPU time after it is made).
 *
 * Time runs in fixed steps from the start with a fixed seed (stage-time.ts
 * `Timeline`), so a moment looks the same however it is reached. In 3D the
 * picture goes through the game's post-processing (bloom, tone mapping and
 * the scene's grade) when `look` is given; 2D pixel art is drawn with whole
 * screen pixels per art pixel, as a pixel-perfect game camera draws it.
 */
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { EffectDoc } from '@shared/effects/format'
import { LookSchema, type Look } from '@shared/look/schema'
import { configureRenderer } from '@runtime/render/look'
import { PostStack } from '@runtime/render/world/post'
import { QUALITY } from '@runtime/render/world/settings'
import { EffectView, type EffectEnvironment } from '@runtime/effects/view'
import { updateEffectLighting } from '@runtime/effects/host'
import { flatFloor, ground2dMode } from '@runtime/effects/plane'
import type { EffectPictures } from '@runtime/effects/pictures'
import { editorPictures } from './pictures'
import { defaultTimes, longestLife, motionAt, motionReach, motionTurn, stageMotionKind, activeStripPlan, stripSeconds, stripTimes, SWING_SPEED, type StripPlan, Timeline, type StageMotion } from './stage-time'
import { stageLift } from './stage-lift'
import { BendBackdrop, breaksPicture, hasBends, TestCreature } from './stage-bends'
import { DistortionPass } from '@runtime/effects/distortion'
import { pictureSourceFor } from '@runtime/effects/sprite-source'

export { defaultTimes, type StripPlan } from './stage-time'

export type StageBackground = 'neutral' | 'dark' | 'dusk' | 'light' | 'thumb'

/** The colors and light of the set behind the effect. */
export interface StageSet {
  sky: string
  ground: string
  ambient: number
  sun: number
}

const BACKGROUNDS: Record<StageBackground, StageSet> = {
  neutral: { sky: '#9fb4cc', ground: '#6f7768', ambient: 0.9, sun: 1.8 },
  dark: { sky: '#0b0d12', ground: '#1a1d23', ambient: 0.12, sun: 0.18 },
  /** Thumbnails: dark enough for glows, light enough for smoke and water. */
  dusk: { sky: '#2b3240', ground: '#22262e', ambient: 0.75, sun: 1.1 },
  light: { sky: '#e6eaf0', ground: '#c3c8cf', ambient: 1.1, sun: 2 },
  /**
   * Moving thumbnails (the picker, the inspector, behavior settings, My effects): one background for
   * every effect, so they read as one set. A mid slate: white puffs and snow stand out against it, so
   * do dark smoke and debris, and glows still glow.
   */
  thumb: { sky: '#4a5262', ground: '#363b46', ambient: 0.85, sun: 1.3 },
}

export const STAGE_BACKGROUNDS = BACKGROUNDS

export interface StageOptions {
  /** Pixel art (2D, front view, snapped to `pixelsPerUnit`). */
  pixel?: boolean
  pixelsPerUnit?: number
  size?: number
  color?: string
  amount?: number
  seed?: number
  /** Draw particles bigger (thumbnails of wide effects with tiny particles). */
  particleScale?: number
  /** Where the effect's own pictures come from (default the editor's; load them first: `loadEffectFresh`). */
  pictures?: EffectPictures
  /** 3D: draw through the game's post-processing with this look (bloom as in the game); omitted: plain. */
  look?: Look | null
  /** The effect travels a path ("Move it"). */
  motion?: StageMotion | null
  /** The camera follows it along its path (as a game camera follows what it plays on), framing just the effect. */
  follow?: boolean
  /** Parts not drawn (they still simulate). */
  hidden?: ReadonlySet<string> | null
  /** 2D: seen from the side (particles land on the floor line) or from above (a fake height: they land where they started). */
  plane2d?: 'side' | 'top'
  /** Drawn by the renderer kept for the workbench's takes (all one small size, so it never resizes between the big stage and them). */
  renderer?: 'takes'
}

/**
 * Where the stage aims an effect's beams: a beam pointing sideways (a laser, lightning, a tether) aims at a
 * fixed point (marked), so "Move it" shows it turning to stay on it; a beam pointing up (a loot beam) rises
 * from its object and moves with it. Null: no beam, or one that moves with the object.
 */
export function stageBeamTarget(doc: EffectDoc, size = 1): [number, number, number] | null {
  const beam = doc.emitters.find((e) => e.beam)?.beam
  if (!beam) return null
  const [x, y, z] = beam.to
  if (Math.abs(y) >= Math.hypot(x, z)) return null
  return [x * size, y * size, z * size]
}

/** How the camera frames the effect: around it (default), or at a fixed number of screen pixels per meter (the game's size). */
export interface StageFraming {
  pxPerMeter?: number
}

/** The look the stage draws 3D effects with: the scene's (its bloom and grade) or the default, without vignette and contact shadows. */
export function stageLook(look: Look | null | undefined, full = false): Look {
  const base = LookSchema.parse(look ?? {})
  return full ? { ...base, ao: 0 } : { ...base, ao: 0, vignette: 0 }
}

const shared = new Map<'main' | 'takes', WebGLRenderer>()

/** The stage's off-screen renderer (one for everything, and one for the workbench's takes). */
function stageRenderer(kind: 'main' | 'takes' = 'main'): WebGLRenderer {
  const made = shared.get(kind)
  if (made) return made
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 2
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true })
  configureRenderer(renderer)
  renderer.setPixelRatio(1)
  shared.set(kind, renderer)
  return renderer
}

const TALL = /firework|column|chimney|waterfall/

/** The 2D stage's floor line (side view). */
const STAGE_FLOOR = flatFloor(0)

/** One effect on a small set: ground, light, a camera framing it. */
export class EffectStage {
  readonly scene = new Scene()
  private readonly ground: Mesh<PlaneGeometry, MeshStandardMaterial>
  /** The fixed point sideways beams aim at (`stageBeamTarget`), marked by a small dot. */
  private readonly beamTarget: Vector3 | null
  private readonly marker: Mesh<SphereGeometry, MeshStandardMaterial> | null = null
  private readonly ambient = new AmbientLight(0xffffff, 1)
  private readonly sun = new DirectionalLight(0xffffff, 1)
  private readonly holder = new Group()
  private readonly perspective = new PerspectiveCamera(40, 1, 0.05, 2000)
  private readonly ortho = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
  private readonly baseY: number
  /** Meters a mid-air effect (a hit, a pickup) is held off the floor (stage-lift.ts), else 0. */
  readonly lift: number
  private readonly pixel: number
  private readonly tall: boolean
  private post: PostStack | null = null
  private hidden: ReadonlySet<string> | null
  readonly timeline: Timeline<EffectView>
  /** Screen pixels per art pixel of the last pixel-art picture (0 in 3D). */
  zoom = 0
  /** Effects that bend the picture: a little scene behind them and the pass that bends it. */
  private readonly backdrop: BendBackdrop | null = null
  private readonly bends: DistortionPass | null = null
  /** Effects that break an object's picture: a test creature that breaks apart. */
  private readonly creature: TestCreature | null = null

  constructor(readonly doc: EffectDoc, readonly options: StageOptions = {}) {
    this.pixel = options.pixel ? (options.pixelsPerUnit ?? 16) : 0
    this.hidden = options.hidden ?? null
    this.tall = TALL.test(doc.name.toLowerCase())
    const extent = doc.extent * (options.size ?? 1)
    this.ground = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial({ color: '#7c7f85', roughness: 1 }))
    this.sun.position.set(3, 6, 4)
    this.scene.add(this.ground, this.ambient, this.sun, this.holder)
    // Effects held up by their scenery in 3D (a torch on its stick) stand above the floor; 2D draws no scenery.
    // Effects that play in mid-air (hits, sparks, pickups) are held up off the floor, or half of them would be buried.
    this.lift = stageLift(doc) * (options.size ?? 1)
    this.baseY = (!this.pixel && (doc.props.includes('torch') || doc.props.includes('brazier')) ? 0.8 * (options.size ?? 1) : 0) + this.lift
    this.holder.position.y = this.baseY
    if (this.pixel) {
      // 2D: the effect stands on a floor line seen from the front.
      this.ground.position.set(0, -50, -1)
      this.ground.scale.set(400, 100, 1)
    } else {
      this.ground.rotation.x = -Math.PI / 2
      this.ground.scale.setScalar(Math.max(60, extent * 40))
    }
    this.holder.updateMatrixWorld(true)
    // Bends and breaking objects are seen against a little scene (a bend of an empty background is invisible).
    if (hasBends(doc) || breaksPicture(doc)) {
      this.backdrop = new BendBackdrop(this.pixel, extent)
      this.scene.add(this.backdrop.wall)
      this.ground.material.map = this.backdrop.floorMap()
    }
    if (hasBends(doc)) this.bends = new DistortionPass()
    if (breaksPicture(doc)) {
      this.creature = new TestCreature(this.pixel)
      this.holder.add(this.creature.mesh)
    }
    const aim = stageBeamTarget(doc, options.size ?? 1)
    this.beamTarget = aim ? new Vector3(aim[0], aim[1] + this.baseY, aim[2]) : null
    if (this.beamTarget) {
      const r = Math.max(0.04, extent * 0.025)
      this.marker = new Mesh(new SphereGeometry(r, 12, 8), new MeshStandardMaterial({ color: '#8a8f99', roughness: 0.8 }))
      this.marker.position.copy(this.beamTarget)
      this.scene.add(this.marker)
    }
    this.timeline = new Timeline(
      () => this.makeView(),
      (view, dt, time) => this.stepView(view, dt, time),
      (view) => view.dispose(),
    )
  }

  get view(): EffectView {
    return this.timeline.sim
  }

  /** Seconds since the effect started. */
  get time(): number {
    return this.timeline.time
  }

  private environment(): EffectEnvironment {
    if (!this.pixel) return { windX: 0, windZ: 0, ground: () => 0 }
    // 2D as in the game: particles that hit the ground land on the floor line (side view) or where they started (top-down).
    const mode = ground2dMode(this.doc, this.options.plane2d === 'top')
    return { windX: 0, windZ: 0, ground: null, plane: mode === 'solid' ? STAGE_FLOOR : null, height: mode === 'height' }
  }

  private place(time: number): void {
    const [x, y, z] = motionAt(this.options.motion ?? null, time, !this.pixel)
    this.holder.position.set(x, this.baseY + y, z)
    // A swing turns it in the picture's plane, round where it is held (a blade in a hand).
    this.holder.rotation.z = motionTurn(this.options.motion ?? null, time)
    this.holder.updateMatrixWorld(true)
  }

  private makeView(): EffectView {
    const o = this.options
    // A picture part breaks the test creature, which dissolves as its pieces go.
    const creature = this.creature
    const source = creature ? pictureSourceFor(creature.grab(), this.doc, !this.doc.loop) : null
    if (creature && source) {
      creature.setBroken(0)
      source.onProgress = (share) => creature.setBroken(share)
    }
    const view = new EffectView(this.doc, { seed: o.seed ?? 7, size: o.size, color: o.color, amount: o.amount, pixelsPerUnit: this.pixel, particleScale: o.particleScale, pictures: o.pictures ?? editorPictures, source })
    view.setHiddenParts(this.hidden)
    view.target = this.beamTarget
    this.holder.add(view.object)
    this.place(0)
    if (this.doc.prewarm && this.doc.loop) view.warm(Math.min(6, this.doc.duration * 2), this.environment())
    return view
  }

  private stepView(view: EffectView, dt: number, time: number): void {
    this.place(time)
    const env = this.environment()
    view.lastGround = env.ground
    view.step(dt, env)
  }

  /** Shows or hides the test creature an effect breaks (finding when a one-shot shows). */
  showCreature(shown: boolean): void {
    if (this.creature) this.creature.mesh.visible = shown
  }

  /** Shows the moment `seconds` after the start (going back starts over: the same seed, the same picture). */
  advanceTo(seconds: number): void {
    this.timeline.seek(seconds)
  }

  /** Parts not drawn (hide and solo); they keep simulating. */
  setHidden(names: ReadonlySet<string> | null): void {
    this.hidden = names
    this.view.setHiddenParts(names)
  }

  setBackground(kind: StageBackground | StageSet): void {
    const b = typeof kind === 'string' ? BACKGROUNDS[kind] : kind
    this.scene.background = new Color(b.sky)
    this.ground.material.color.set(this.backdrop?.floorMap() ? '#ffffff' : b.ground)
    this.backdrop?.setColors(b.sky, b.ground)
    this.ambient.intensity = b.ambient
    this.sun.intensity = b.sun
  }

  /** The middle of what the camera looks at, and how far it reaches from there (meters). */
  private target(): { center: Vector3; reach: number } {
    const size = this.options.size ?? 1
    const extent = this.doc.extent * size
    const reach = this.options.follow ? 0 : motionReach(this.options.motion ?? null)
    const circleUp = this.pixel && this.options.motion?.path === 'circle' ? reach : 0
    // A beam is framed from its start to its end.
    const beam = this.doc.emitters.find((e) => e.beam)?.beam
    if (beam) {
      const [x, y, z] = beam.to.map((v) => v * size) as [number, number, number]
      const half = Math.hypot(x, y, z) / 2
      // Its start and its end in the picture, with a little room around.
      return { center: new Vector3(x / 2, this.baseY + Math.max(y / 2, extent * 0.2) + circleUp, this.pixel ? 0 : z / 2), reach: Math.max(extent, half * 2.1) + reach * 2 }
    }
    // An effect that breaks an object's picture is framed round the test creature it breaks, close enough to
    // see it come apart (its pieces may fly out of the picture).
    if (this.creature) {
      const near = this.pixel ? Math.min(extent, Math.max(1.2, extent * 0.6)) : Math.min(extent, Math.max(0.9, extent * 0.4))
      return { center: new Vector3(0, this.baseY + 0.5 * (this.creature.mesh.scale.y) + near * 0.12 + circleUp, 0), reach: near + reach * 2 }
    }
    // A mid-air effect is framed round its middle, with the floor in sight below it.
    const centerY = (this.lift > 0 ? this.baseY * 0.85 + extent * 0.05 : extent * (this.tall ? 0.85 : 0.28) + this.baseY * 0.6) + circleUp
    return { center: new Vector3(0, centerY, 0), reach: extent + reach * 2 }
  }

  /** Points the camera for a picture of width x height screen pixels. */
  private frame(width: number, height: number, framing: StageFraming): PerspectiveCamera | OrthographicCamera {
    const { center, reach } = this.target()
    // At the game's size the camera follows the effect, as a game camera follows what it plays on.
    if ((framing.pxPerMeter || this.options.follow) && this.options.motion) {
      center.x = this.holder.position.x
      if (!this.pixel) center.z = this.holder.position.z
    }
    const aspect = width / height
    if (this.pixel) {
      const ppu = this.pixel
      // Whole screen pixels per art pixel, as a pixel-perfect game camera draws: never blurry or uneven.
      const wanted = framing.pxPerMeter ?? height / (2 * reach * (this.tall ? 0.7 : 0.55) * Math.max(1, 1 / aspect))
      // Fitted, small effects stop at 8 screen pixels per art pixel: big enough to see every pixel, with room around.
      const zoom = Math.max(1, framing.pxPerMeter ? Math.round(wanted / ppu) : Math.min(8, Math.floor(wanted / ppu + 0.25)))
      this.zoom = zoom
      const unit = 1 / (ppu * zoom)
      const left = Math.round((center.x - (width / 2) * unit) * ppu * zoom) * unit
      const bottom = Math.round(((center.y - (height / 2) * unit) * ppu * zoom)) * unit
      const cam = this.ortho
      cam.left = left
      cam.right = left + width * unit
      cam.bottom = bottom
      cam.top = bottom + height * unit
      cam.position.set(0, 0, 20)
      cam.lookAt(0, 0, 0)
      cam.updateProjectionMatrix()
      cam.updateMatrixWorld()
      return cam
    }
    this.zoom = 0
    const cam = this.perspective
    cam.aspect = aspect
    const half = (cam.fov * Math.PI) / 360
    // Framed by its size (wide pictures fit the width too), or at the game's size on screen.
    const fit = (reach * (this.tall ? 1.9 : 1.5) + 0.35) / Math.min(1, aspect)
    const distance = framing.pxPerMeter ? height / (2 * framing.pxPerMeter * Math.tan(half)) : fit
    cam.position.set(center.x + distance * 0.62, center.y + distance * 0.34, center.z + distance * 0.78)
    cam.lookAt(center)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    return cam
  }

  /** Draws the stage now into the shared renderer's canvas (width x height) and returns that canvas. */
  render(width: number, height: number, framing: StageFraming = {}): HTMLCanvasElement {
    const renderer = stageRenderer(this.options.renderer ?? 'main')
    const w = Math.max(2, Math.round(width))
    const h = Math.max(2, Math.round(height))
    const camera = this.frame(w, h, framing)
    // The test creature faces the camera in 3D, as a billboard sprite does.
    if (this.creature && !this.pixel) {
      this.creature.mesh.quaternion.copy(camera.quaternion)
      this.creature.mesh.updateMatrixWorld()
    }
    this.view.prepare(camera)
    updateEffectLighting(this.scene)
    renderer.setSize(w, h, false)
    renderer.setRenderTarget(null)
    const clear = this.scene.background as Color
    if (this.options.look && !this.pixel) {
      this.post ??= new PostStack()
      this.post.configure(this.options.look, QUALITY.medium)
      this.post.render(renderer, this.scene, camera, clear)
      renderer.setRenderTarget(null)
    } else {
      // Drawn to the stage's own canvas so tone mapping applies, as in the editor's plain look.
      renderer.setClearColor(clear, 1)
      renderer.clear(true, true, true)
      renderer.render(this.scene, camera)
    }
    // Bends of the picture, as the game draws them (whole art pixels in pixel art).
    if (this.bends?.gather(this.scene)) {
      this.bends.apply(renderer, camera, null, { depth: this.post && this.options.look && !this.pixel ? this.post.sceneDepth : null })
      renderer.setRenderTarget(null)
    }
    return renderer.domElement
  }

  /** Draws a width x height picture into ctx at (x, y). */
  renderTo(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, framing: StageFraming = {}): void {
    const canvas = this.render(width, height, framing)
    ctx.drawImage(canvas, 0, 0, width, height, x, y, width, height)
  }

  dispose(): void {
    this.timeline.close()
    this.ground.geometry.dispose()
    this.ground.material.dispose()
    this.marker?.geometry.dispose()
    this.marker?.material.dispose()
    this.backdrop?.dispose()
    this.bends?.dispose()
    this.creature?.dispose()
    this.post?.dispose()
    this.post = null
  }
}

export interface ContactSheetOptions extends StageOptions {
  /** Moments to show, seconds after the start (default spread over the effect). */
  times?: number[]
  cell?: number
  backgrounds?: (StageBackground | (StageSet & { label: string }))[]
  /** An extra cell per row at the effect's size in the game: screen pixels per meter there, and what that is ("16 px a meter at 4× zoom"). */
  gameSize?: { pxPerMeter: number; label: string } | null
}

const backgroundLabel = (bg: StageBackground | (StageSet & { label: string })) => (typeof bg === 'string' ? bg : bg.label)

/** Several moments of an effect on one canvas: a row per background, labeled with the time; the game-size cell last. */
export function renderContactSheet(doc: EffectDoc, options: ContactSheetOptions = {}): HTMLCanvasElement {
  const times = [...(options.times ?? defaultTimes(doc))].sort((a, b) => a - b).slice(0, 10)
  const cell = options.cell ?? 220
  const backgrounds = options.backgrounds ?? ['neutral', 'dark']
  const label = 18
  const game = options.gameSize ?? null
  // The game-size cell shows the moment with the most going on: the middle one.
  const gameAt = game ? Math.min(times.length - 1, Math.floor(times.length / 2)) : -1
  const columns = times.length + (game ? 1 : 0)
  const canvas = document.createElement('canvas')
  canvas.width = cell * columns + (game ? 6 : 0)
  canvas.height = (cell + label) * backgrounds.length
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#16181d'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.font = '12px system-ui, sans-serif'
  backgrounds.forEach((bg, row) => {
    const stage = new EffectStage(doc, options)
    stage.setBackground(bg)
    const top = row * (cell + label)
    times.forEach((t, col) => {
      stage.advanceTo(t)
      stage.renderTo(ctx, col * cell, top + label, cell, cell)
      ctx.fillStyle = '#c9ced8'
      ctx.fillText(`${t.toFixed(2)} s${col === 0 ? ` · ${backgroundLabel(bg)}${options.pixel ? ' · pixel art' : ''}` : ''}`, col * cell + 6, top + 13)
      if (col === gameAt && game) {
        const x = times.length * cell + 6
        stage.renderTo(ctx, x, top + label, cell, cell, { pxPerMeter: game.pxPerMeter })
        ctx.fillStyle = '#e8c66a'
        ctx.fillText(`${t.toFixed(2)} s · ${game.label}`, x + 6, top + 13)
      }
    })
    stage.dispose()
  })
  return canvas
}

/**
 * Takes side by side (view_effect `variants`): a row per version ("Now", then each take), the
 * same moments in each, on one background, so the differences read at a glance.
 */
export function renderTakesSheet(rows: readonly { label: string; doc: EffectDoc }[], options: StageOptions & { times: number[]; cell?: number; background?: StageBackground }): HTMLCanvasElement {
  const times = [...options.times].sort((a, b) => a - b).slice(0, 6)
  const cell = options.cell ?? 180
  const label = 18
  const canvas = document.createElement('canvas')
  canvas.width = cell * times.length
  canvas.height = (cell + label) * rows.length
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#16181d'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.font = '12px system-ui, sans-serif'
  rows.forEach((row, r) => {
    const stage = new EffectStage(row.doc, options)
    stage.setBackground(options.background ?? thumbnailBackground(row.doc))
    const top = r * (cell + label)
    times.forEach((t, col) => {
      stage.advanceTo(t)
      stage.renderTo(ctx, col * cell, top + label, cell, cell)
      ctx.fillStyle = r === 0 ? '#c9ced8' : '#e8c66a'
      ctx.fillText(`${col === 0 ? `${row.label} · ` : ''}${t.toFixed(2)} s`, col * cell + 6, top + 13)
    })
    stage.dispose()
  })
  return canvas
}

/** A background the effect reads against: glowing effects at dusk, fireflies at night, smoke, water and dust by day. */
export function thumbnailBackground(doc: EffectDoc): StageBackground {
  if (doc.category === 'fire' || doc.category === 'magic') return 'dusk'
  if (/firefl/i.test(doc.name)) return 'dark'
  const glowing = doc.emitters.filter((e) => e.render.blend === 'add' && e.brightness >= 2).length
  return glowing > doc.emitters.length / 2 ? 'dusk' : 'neutral'
}

/** Side of the tiny pictures a one-shot is sampled with to find when it shows something. */
const SAMPLE_W = 48
const SAMPLE_H = 34

/**
 * How much of a one-shot shows over its life: tiny pictures at up to 48 moments, each compared with
 * the empty set (the moment before it starts), as the thumbnail will draw it (pixel art or smooth,
 * its pictures, its fades and size changes). Counting particles alive is not enough: a puff that
 * breaks up or a spark that fades is alive long after it stops showing.
 */
function coverageOverTime(doc: EffectDoc, options: StageOptions): { times: number[]; cover: number[] } {
  const stage = new EffectStage(doc, { ...options, look: null, motion: null })
  stage.setBackground('thumb')
  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE_W
  canvas.height = SAMPLE_H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const end = Math.min(8, doc.duration + longestLife(doc) * 3 + 0.2)
  const step = Math.max(1 / 30, end / 48)
  const times: number[] = []
  const cover: number[] = []
  try {
    if (!ctx) return { times, cover }
    // Empty: the set alone (without the test creature an effect breaks, so it counts while it shows and not once it is gone).
    stage.showCreature(false)
    stage.renderTo(ctx, 0, 0, SAMPLE_W, SAMPLE_H)
    stage.showCreature(true)
    const empty = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data.slice()
    for (let t = step; t <= end + 1e-6; t += step) {
      stage.advanceTo(t)
      stage.renderTo(ctx, 0, 0, SAMPLE_W, SAMPLE_H)
      const d = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - empty[i]!) + Math.abs(d[i + 1]! - empty[i + 1]!) + Math.abs(d[i + 2]! - empty[i + 2]!) > 48) n++
      times.push(t)
      cover.push(n)
    }
  } finally {
    stage.dispose()
  }
  return { times, cover }
}

/**
 * The moments a moving thumbnail shows. A loop: one cycle, warmed up. A one-shot: only the part
 * where something shows, from when it appears until most of it has gone (found by drawing it small,
 * as the thumbnail draws it), more frames early where the action is, so no frame of the strip is
 * empty and a quick hit is slowed down enough to read.
 */
export function stripPlan(doc: EffectDoc, frames: number, options: StageOptions = {}): StripPlan {
  if (doc.loop || typeof document === 'undefined') return { times: stripTimes(doc, frames), seconds: stripSeconds(doc) }
  const { times, cover } = coverageOverTime(doc, options)
  const peak = Math.max(0, ...cover)
  if (peak === 0) return { times: stripTimes(doc, frames), seconds: stripSeconds(doc) }
  const first = Math.max(0, cover.findIndex((n) => n > 0) - 1)
  // Until most of it has gone: the last few fading specks are not worth half the strip.
  const floor = peak * 0.25
  let last = first
  for (let i = cover.length - 1; i > first; i--) {
    if (cover[i]! >= floor) {
      last = i
      break
    }
  }
  const start = first === 0 ? 0.02 : times[first]!
  const end = Math.max(start + 0.12, times[Math.min(cover.length - 1, last + 1)]!)
  return activeStripPlan(start, end, frames)
}

/**
 * A strip of `frames` frames (one loop of the effect, or a one-shot's active part) for a moving
 * thumbnail: played by CSS `steps()` over `seconds`.
 */
export function renderThumbnailStrip(doc: EffectDoc, width: number, height: number, frames = 16, options: StageOptions & { background?: StageBackground; plan?: StripPlan } = {}): { url: string; seconds: number } {
  // Wide effects made of tiny particles (embers, fireflies, motes) would be specks in a thumbnail.
  let biggest = 0
  for (const e of doc.emitters) biggest = Math.max(biggest, typeof e.size === 'number' ? e.size : Math.max(...e.size))
  const particleScale = options.particleScale ?? Math.min(4, Math.max(1, (doc.extent * 0.05) / Math.max(0.005, biggest)))
  const plan = options.plan ?? stripPlan(doc, frames, { ...options, particleScale })
  const seconds = plan.seconds
  // What shows only while it moves (a trail of its path, parts that emit per meter) goes round a circle once per
  // strip, fast enough for its trail; a blade swings.
  const kind = stageMotionKind(doc)
  const speed = Math.max(8, ...doc.emitters.filter((e) => e.ribbon).map((e) => e.ribbon!.minSpeed * 1.5))
  const motion = options.motion ?? (kind === 'swing' ? { path: 'swing' as const, speed: SWING_SPEED, span: 0 } : kind ? { path: 'circle' as const, speed, span: (speed * seconds) / Math.PI } : null)
  const stage = new EffectStage(doc, { ...options, particleScale, motion })
  stage.setBackground(options.background ?? 'thumb')
  const canvas = document.createElement('canvas')
  canvas.width = width * frames
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  for (let i = 0; i < frames; i++) {
    stage.advanceTo(plan.times[Math.min(i, plan.times.length - 1)] ?? 0)
    stage.renderTo(ctx, i * width, 0, width, height)
  }
  stage.dispose()
  return { url: canvas.toDataURL('image/png'), seconds }
}
