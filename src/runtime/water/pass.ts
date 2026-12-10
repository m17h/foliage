/**
 * Drawing 2D water (see ./body.ts, ./shader.ts): over the picture once the
 * water's own layer is drawn (the 2D layer compositor), or over the finished
 * picture (2D scenes without layers, WorldLook), before bends and filters.
 *
 *   1. the picture so far is copied (one copy per call);
 *   2. top-down water that reflects: sprites standing near it are drawn
 *      upside down about their feet into a reflection picture (only sprites
 *      whose reflection reaches water in view, none that say `reflect: false`,
 *      nothing lying flat on the ground);
 *   3. side-view water mirrors the picture itself. When a sprite in it says
 *      `reflect: false`, whoever draws the picture draws it once more without
 *      such sprites (`mirrorWithout`) and that is mirrored;
 *   4. each body's mesh is drawn with the water shader over the picture,
 *      reading the copy (and the reflection picture, and the halos of glowing
 *      sprites when the compositor has them).
 *
 * The cost is one picture copy and the water's own pixels; nothing happens
 * when no water is in the scene (`gather`) or none is in view.
 */
import {
  Box3,
  Color,
  FramebufferTexture,
  Matrix4,
  NearestFilter,
  OrthographicCamera,
  RGBAFormat,
  SRGBColorSpace,
  Scene,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Mesh,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { copyPictureTo } from '../render/copy-picture'
import { COLUMNS_PER_METER, idleAmplitude } from '@shared/water/waves'
import { spritePixelSnap } from '../render/sprites'
import { WATER_LAYER, waterBodies, type WaterBody } from './body'

export interface WaterApplyOptions {
  /** Only these bodies (the compositor: those of one layer). Default: every one gathered. */
  bodies?: readonly WaterBody[]
  /** Halos of glowing sprites (the compositor's glow buffer), reflected too. */
  glow?: Texture | null
  /**
   * What may stand at the water's edge (top-down reflections): the compositor passes the objects of
   * the water's layer, which it keeps hidden while it draws (they are shown just for the reflection).
   * Default: everything shown under the scene.
   */
  objects?: readonly Object3D[]
  /** The picture without sprites that do not reflect: side-view water mirrors it instead of the picture. */
  mirror?: Texture | null
}

/** An object of a sprite that says `reflect: false` (its picture, or its shadow, outline or a stacked image). */
export function unreflected(object: Object3D): boolean {
  const view = (object.userData.fxOwner ?? object.userData.spriteView) as { component?: { reflect?: boolean } } | undefined
  return view?.component?.reflect === false
}

/** Under `root` with everything above it shown. */
function shownUnder(object: Object3D, root: Object3D): boolean {
  if (!object.visible) return false
  for (let up = object.parent; up; up = up.parent) {
    if (!up.visible) return false
    if (up === root) return true
  }
  return false
}

const _size = new Vector2()
const _a = new Vector3()
const _b = new Vector3()
const _box = new Box3()
const _part = new Box3()
const _mirror = new Matrix4()
const _color = new Color()
const _savedClear = new Color()
const FLAT_BELOW = -0.25
/** How far ripples reach sideways, in screen halves (which sprites a surface can mirror). */
const MIRROR_MARGIN = 0.05

export class WaterPass {
  /** Seconds of water time (waves, ripples); the game and the editor's animation advance it. */
  time = 0
  /** Art pixels per meter of the scene's pixel art (0 smooth): Water areas move in its whole pixels. */
  pixelsPerUnit = 0
  /** The scene's wind for idle waves: 0..1, and which way it blows sideways (-1 west .. 1 east). */
  wind = 0
  windToward = 1
  private root: Object3D | null = null
  private readonly gathered: WaterBody[] = []
  /** Per-frame lists, kept: the water drawn, its top-down part, their meshes, and the stage's empty list. */
  private readonly shown: WaterBody[] = []
  private readonly tops: WaterBody[] = []
  private readonly meshes: Object3D[] = []
  private readonly noChildren: Object3D[] = []
  private readonly boxes: Box3[] = []
  private readonly boxPool: Box3[] = []
  private readonly chosen: Object3D[] = []
  private readonly stage = new Scene()
  private source: FramebufferTexture | null = null
  private reflect: WebGLRenderTarget | null = null
  private mirror: WebGLRenderTarget | null = null
  private width = 0
  private height = 0
  private readonly saved: [Object3D, Matrix4][] = []
  private readonly hidden: Object3D[] = []
  /** Bodies drawn last frame (tests, stats). */
  lastCount = 0

  constructor() {
    this.stage.matrixWorldAutoUpdate = false
  }

  advance(seconds: number): void {
    if (seconds > 0 && Number.isFinite(seconds)) this.time += seconds
  }

  /** Finds the water under `root`; false when there is none (then `apply` does nothing). */
  gather(root: Object3D): boolean {
    this.root = root
    const list = this.gathered
    list.length = 0
    for (const body of waterBodies()) if (body.active && shownUnder(body.mesh, root)) list.push(body)
    return list.length > 0
  }

  /** The bodies `gather` found. */
  get bodies(): readonly WaterBody[] {
    return this.gathered
  }

  /**
   * Whether side-view water among `bodies` would mirror a sprite of `objects` that says
   * `reflect: false` (it is in view, over the water's width): then the picture has to be drawn once
   * more without such sprites. `objectCamera`: the camera their own 2D layer is drawn with.
   */
  mirrorWithout(bodies: readonly WaterBody[], camera: Camera, objects: readonly Object3D[], objectCamera: Camera = camera): boolean {
    for (const object of objects) {
      if (!unreflected(object)) continue
      bounds(object, _part)
      if (_part.isEmpty()) continue
      _a.set(_part.min.x, _part.min.y, _part.min.z).project(objectCamera)
      _b.set(_part.max.x, _part.max.y, _part.max.z).project(objectCamera)
      if (Math.max(_a.x, _b.x) < -1 || Math.min(_a.x, _b.x) > 1 || Math.max(_a.y, _b.y) < -1 || Math.min(_a.y, _b.y) > 1) continue
      const left = Math.min(_a.x, _b.x) - MIRROR_MARGIN
      const right = Math.max(_a.x, _b.x) + MIRROR_MARGIN
      for (const body of bodies) {
        if (body.view !== 'side' || !body.active || !body.settings.reflect || !(body.settings.strength > 0) || !this.inView(body, camera)) continue
        // `inView` leaves the body's world box in _box.
        _a.set(_box.min.x, _box.min.y, _box.min.z).project(camera)
        _b.set(_box.max.x, _box.max.y, _box.max.z).project(camera)
        if (right >= Math.min(_a.x, _b.x) && left <= Math.max(_a.x, _b.x)) return true
      }
    }
    return false
  }

  /** Where the picture without unreflected sprites is drawn (2D scenes without layers); made when first needed. */
  mirrorTarget(width: number, height: number): WebGLRenderTarget {
    if (this.mirror && (this.mirror.width !== width || this.mirror.height !== height)) {
      this.mirror.dispose()
      this.mirror = null
    }
    return (this.mirror ??= displayTarget(width, height))
  }

  /**
   * Draws water over the picture in `output` (null: the canvas), which holds it now. Call `gather`
   * first. The render target is left as `output`.
   */
  apply(renderer: WebGLRenderer, camera: Camera, output: WebGLRenderTarget | null, options: WaterApplyOptions = {}): void {
    this.lastCount = 0
    camera.updateMatrixWorld()
    // Only active water in view (lists kept from frame to frame: nothing is made per frame).
    const inView = this.shown
    inView.length = 0
    for (const b of options.bodies ?? this.gathered) if (b.active && this.inView(b, camera)) inView.push(b)
    if (!inView.length) return
    const size = output ? _size.set(output.width, output.height) : renderer.getDrawingBufferSize(_size)
    const width = Math.max(1, Math.floor(size.x))
    const height = Math.max(1, Math.floor(size.y))
    this.ensure(width, height)
    const savedTarget = renderer.getRenderTarget()
    const savedAutoClear = renderer.autoClear
    const savedLayers = camera.layers.mask
    const savedClear = renderer.getClearColor(_savedClear)
    const savedAlpha = renderer.getClearAlpha()
    renderer.autoClear = false
    try {
      renderer.setRenderTarget(output)
      copyPictureTo(renderer, this.source!)
      // Top-down reflections: sprites at the water's edge, upside down about their feet.
      const tops = this.tops
      tops.length = 0
      for (const b of inView) if (b.view === 'top' && b.settings.reflect && b.settings.strength > 0) tops.push(b)
      const reflected = tops.length ? this.drawReflections(renderer, camera, tops, options.objects) : false
      tops.length = 0
      camera.layers.set(WATER_LAYER)
      const meshes = this.meshes
      meshes.length = 0
      for (const body of inView) {
        this.uniforms(body, camera, width, height, reflected, options.glow ?? null, options.mirror ?? null)
        body.mesh.visible = true
        meshes.push(body.mesh)
      }
      ;(this.stage as unknown as { children: Object3D[] }).children = meshes
      renderer.setRenderTarget(output)
      renderer.render(this.stage, camera)
      this.lastCount = inView.length
    } finally {
      ;(this.stage as unknown as { children: Object3D[] }).children = this.noChildren
      this.meshes.length = 0
      inView.length = 0
      camera.layers.mask = savedLayers
      renderer.autoClear = savedAutoClear
      renderer.setClearColor(savedClear, savedAlpha)
      renderer.setRenderTarget(savedTarget)
    }
  }

  /** Whether any of a body's water is in the camera's view. */
  inView(body: WaterBody, camera: Camera): boolean {
    const geometry = body.mesh.geometry
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    if (!geometry.boundingBox || geometry.boundingBox.isEmpty()) return false
    body.mesh.updateWorldMatrix(true, false)
    _box.copy(geometry.boundingBox).applyMatrix4(body.mesh.matrixWorld)
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const x of [_box.min.x, _box.max.x]) {
      for (const y of [_box.min.y, _box.max.y]) {
        _a.set(x, y, _box.min.z).project(camera)
        minX = Math.min(minX, _a.x)
        maxX = Math.max(maxX, _a.x)
        minY = Math.min(minY, _a.y)
        maxY = Math.max(maxY, _a.y)
      }
    }
    return maxX >= -1 && minX <= 1 && maxY >= -1 && minY <= 1
  }

  private uniforms(body: WaterBody, camera: Camera, width: number, height: number, reflected: boolean, glow: Texture | null, mirror: Texture | null): void {
    const u = body.mesh.material.uniforms
    const s = body.settings
    // Screen pixels from local units: where local (0, 0) and (1, 1) land.
    body.mesh.updateWorldMatrix(true, false)
    _a.set(0, 0, 0).applyMatrix4(body.mesh.matrixWorld).project(camera)
    _b.set(1, 1, 0).applyMatrix4(body.mesh.matrixWorld).project(camera)
    let bx = (_a.x * 0.5 + 0.5) * width
    let by = (_a.y * 0.5 + 0.5) * height
    const ax = (_b.x * 0.5 + 0.5) * width - bx
    const ay = (_b.y * 0.5 + 0.5) * height - by
    const ortho = (camera as OrthographicCamera).isOrthographicCamera
    const snap = body.snap && spritePixelSnap.value.x > 0.5 && ortho
    if (snap) {
      // Tile maps land on whole screen pixels (tilemap/view.ts): so does their water.
      bx = Math.floor(bx + 0.5)
      by = Math.floor(by + 0.5)
    }
    ;(u.uLocal!.value as Vector4).set(ax || 1, bx, ay || 1, by)
    ;(u.uSnap!.value as Vector3).set(snap ? 1 : 0, width, height)
    // Whole art pixels: the body's own art (tile maps), else the scene's pixel art.
    const art = body.artPixels > 0 ? body.artPixels : this.pixelsPerUnit
    const scale = Math.hypot(body.mesh.matrixWorld.elements[0]!, body.mesh.matrixWorld.elements[1]!) || 1
    const pxPerArt = art > 0 && ortho ? Math.abs(ax) / (art * (body.artPixels > 0 ? 1 : scale)) : 0
    const grid = u.uGrid!.value as Vector3
    if (pxPerArt >= 1) {
      // The grid starts at the body's origin for its own art; at the world's origin for the scene's.
      let gx = bx
      let gy = by
      if (body.artPixels <= 0) {
        _a.set(0, 0, 0).project(camera)
        gx = (_a.x * 0.5 + 0.5) * width
        gy = (_a.y * 0.5 + 0.5) * height
      }
      grid.set(pxPerArt, ((gx % pxPerArt) + pxPerArt) % pxPerArt, ((gy % pxPerArt) + pxPerArt) % pxPerArt)
      u.uArt!.value = body.artPixels > 0 ? body.artPixels : art * scale
    } else {
      grid.set(0, 0, 0)
      u.uArt!.value = 0
    }
    ;(u.uSize!.value as Vector2).set(width, height)
    u.tPicture!.value = this.source
    // Side view: what is mirrored at the surface.
    u.tMirror!.value = mirror ?? this.source
    u.tReflect!.value = reflected ? this.reflect!.texture : null
    u.tGlow!.value = glow
    u.uGlowOn!.value = glow ? 1 : 0
    u.uTime!.value = this.time
    u.uTop!.value = body.view === 'top' ? 1 : 0
    u.uHasArt!.value = body.hasArt ? 1 : 0
    u.uReflect!.value = s.reflect ? s.strength * (body.view === 'top' && !reflected && !s.sky ? 0 : 1) : 0
    u.uRipple!.value = s.ripple
    u.uFade!.value = 0.3 + 4.7 * s.fade * s.fade
    u.uWobble!.value = s.wobble
    u.uShimmer!.value = s.shimmer
    u.uClear!.value = s.clearness
    u.uSky!.value = body.view === 'top' && s.sky && s.reflect ? 1 : 0
    _color.set(s.color)
    ;(u.uColor!.value as Vector3).set(toDisplay(_color.r), toDisplay(_color.g), toDisplay(_color.b))
    body.wind = this.wind
    body.windToward = this.windToward
    ;(u.uIdle!.value as Vector3).set(idleAmplitude(this.wind, s.waves), this.windToward >= 0 ? 1 : -1, s.waves)
    const waves = body.waveTexture()
    u.tWaves!.value = waves.texture
    ;(u.uWavesSize!.value as Vector2).set(waves.width, waves.height)
    u.uColumns!.value = COLUMNS_PER_METER
    // A Water area (one rectangle, no picture of its own) gets a rim at its edges.
    const rim = !body.hasArt && body.rects.length === 1 ? body.rects[0]! : null
    ;(u.uRect!.value as Vector4).set(rim?.x ?? 0, rim?.y ?? 0, rim ? rim.x + rim.w : 0, rim ? rim.y + rim.h : 0)
  }

  /** Sprites whose reflection reaches top-down water in view, upside down about their feet; false when none. */
  private drawReflections(renderer: WebGLRenderer, camera: Camera, bodies: readonly WaterBody[], objects: readonly Object3D[] | undefined): boolean {
    const root = this.root
    if (!root && !objects) return false
    // Boxes and the chosen list are kept from frame to frame.
    const boxes = this.boxes
    let count = 0
    for (const body of bodies) {
      const geometry = body.mesh.geometry
      if (!geometry.boundingBox) continue
      const box = (this.boxPool[count] ??= new Box3())
      boxes[count++] = box.copy(geometry.boundingBox).applyMatrix4(body.mesh.matrixWorld)
    }
    boxes.length = count
    const chosen = this.chosen
    chosen.length = 0
    const consider = (object: Object3D) => {
      const view = object.userData.spriteView as { component?: { reflect?: boolean; sort?: string } } | undefined
      if (!view || object.userData.layers2dFx || !(object as Mesh).isMesh) return
      const component = view.component ?? {}
      if (component.reflect === false || component.sort === 'flat') return
      if (component.sort === undefined && object.matrixWorld.elements[14]! < FLAT_BELOW) return
      // Its picture and what hangs under it (stacked images are its siblings, drawn with it).
      bounds(object, _part)
      if (_part.isEmpty()) return
      const feet = _part.min.y
      const tall = _part.max.y - _part.min.y
      for (const b of boxes) {
        if (_part.max.x < b.min.x || _part.min.x > b.max.x) continue
        if (feet < b.min.y - 0.05 || feet - tall > b.max.y) continue
        chosen.push(object)
        return
      }
    }
    if (objects) for (const object of objects) consider(object)
    else root!.traverseVisible(consider)
    if (!chosen.length) return false
    // Objects the compositor hides while it draws are shown for this one render.
    const shown = objects ? chosen.filter((o) => !o.visible) : []
    for (const o of shown) o.visible = true
    const target = this.reflect!
    const saved = this.saved
    const hidden = this.hidden
    try {
      for (const object of chosen) {
        bounds(object, _part)
        const feet = _part.min.y
        // y -> 2 * feet - y: upside down about where it stands.
        _mirror.set(1, 0, 0, 0, 0, -1, 0, 2 * feet, 0, 0, 1, 0, 0, 0, 0, 1)
        object.traverse((o) => {
          if (o !== object && o.userData.layers2dFx) {
            if (o.visible) hidden.push(o)
            o.visible = false
            return
          }
          saved.push([o, o.matrixWorld.clone()])
          o.matrixWorld.premultiply(_mirror)
        })
      }
      ;(this.stage as unknown as { children: Object3D[] }).children = chosen
      renderer.setRenderTarget(target)
      renderer.setClearColor(0x000000, 0)
      renderer.clear(true, true, false)
      renderer.render(this.stage, camera)
      return true
    } finally {
      for (const [o, m] of saved) o.matrixWorld.copy(m)
      for (const o of hidden) o.visible = true
      for (const o of shown) o.visible = false
      saved.length = 0
      hidden.length = 0
      chosen.length = 0
      ;(this.stage as unknown as { children: Object3D[] }).children = this.noChildren
    }
  }

  private ensure(width: number, height: number): void {
    if (this.source && this.width === width && this.height === height) return
    this.disposeTargets()
    this.width = width
    this.height = height
    this.source = new FramebufferTexture(width, height)
    this.source.minFilter = NearestFilter
    this.source.magFilter = NearestFilter
    this.reflect = displayTarget(width, height)
  }

  private disposeTargets(): void {
    this.source?.dispose()
    this.reflect?.dispose()
    this.mirror?.dispose()
    this.source = null
    this.reflect = null
    this.mirror = null
  }

  contextRestored(): void {
    this.disposeTargets()
    this.width = 0
    this.height = 0
  }

  dispose(): void {
    this.disposeTargets()
    this.gathered.length = 0
    this.root = null
  }
}

/** A picture target that behaves like the canvas: three writes display colors into it, 8 bits per channel. */
function displayTarget(width: number, height: number): WebGLRenderTarget {
  const t = new WebGLRenderTarget(width, height, { type: UnsignedByteType, format: RGBAFormat, depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false })
  t.texture.colorSpace = SRGBColorSpace
  t.texture.internalFormat = 'RGBA8'
  ;(t as { isXRRenderTarget?: boolean }).isXRRenderTarget = true
  return t
}

/** World bounds of a mesh's geometry (and the meshes under it). */
function bounds(object: Object3D, out: Box3): Box3 {
  out.makeEmpty()
  object.traverse((o) => {
    const geometry = (o as Mesh).geometry
    if (!geometry || o.userData.layers2dFx) return
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    if (!geometry.boundingBox) return
    out.union(_box.copy(geometry.boundingBox).applyMatrix4(o.matrixWorld))
  })
  return out
}

/** Linear 0..1 to display. */
function toDisplay(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}
