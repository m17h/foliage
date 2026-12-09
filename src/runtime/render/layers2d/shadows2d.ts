/**
 * Shadows from 2D light: walls and solid tiles of tile maps and sprites
 * marked `occluder` block light, with soft edges (layers2d/shadows.ts is the
 * format). The compositor asks for them once a frame (`prepare`) and draws
 * the lights of layers that receive shadows with `material` (`setLight` per
 * light).
 *
 * How (WebGL2, cheap enough for a busy scene):
 *   1. An occluder mask: a small screen-space picture of what blocks light,
 *      covering the view and half a view around it (so walls just off screen
 *      still cast into it), at about one texel per art pixel in pixel art.
 *   2. Per casting light (the budget: 3 at Low, 6 above), one row of a 1D
 *      polar shadow map: for each direction, how far light travels before a
 *      blocker, how deep it lights the blocker's face, and where it leaves
 *      the blocker it starts in (a torch on a wall). One draw for all lights.
 *   3. The light shader reads that row: a point farther than the blocker is
 *      in shadow; a blocker search and percentage-closer filtering across
 *      directions give penumbrae that widen away from the blocker, as wide as
 *      the light's softness and the scene's shadow softness say. Points in a
 *      blocker are lit as deep as its face, so walls stay lit where light
 *      falls on them. The sun (an even, directional light) marches through
 *      the mask toward the light instead.
 * Chosen over a distance field (jump flood + soft-shadow ray marching): that
 * needs ~10 full-screen passes to build and a ray march per pixel per light;
 * the polar map is one small pass and a dozen texture reads per pixel per
 * light, and it quantises to art pixels exactly like the light itself.
 *
 * Shadows fall in lit layers that move with the world (parallax 1), from
 * blockers in such layers. Nothing here runs or is allocated while a scene's
 * shadows are off.
 */
import {
  AddEquation,
  CustomBlending,
  DataTexture,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  ClampToEdgeWrapping,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ZeroFactor,
  Color,
  type Material,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three'
import type { Layer2D } from '@shared/layers2d/format'
import { shadowBudget, type Shadows2D as ShadowSettings, type ShadowBudget } from '@shared/layers2d/shadows'
import type { Quality } from '@shared/look/schema'
import { LightBlockGrid } from '@shared/tilemap/light-block'
import type { SpriteView } from '../sprites'
import type { TilemapView } from '../../tilemap/view'
import type { LayeredSprite } from './sprite-fx'
import type { Rect } from './math'
import { pickShadowLights } from './shadow-math'
import {
  DEPTH_RANGE,
  LIGHT_SHADOW_PARS,
  MAX_POLAR_STEPS,
  MAX_SHADOW_ROWS,
  OCCLUDER_FRAGMENT,
  OCCLUDER_VERTEX,
  POLAR_FRAGMENT,
  TILE_OCCLUDER_FRAGMENT,
  TILE_OCCLUDER_VERTEX,
} from './shadow-shaders'

type AnyCamera = OrthographicCamera | PerspectiveCamera

/** The mask covers the view and this much more (1.5: a quarter view on each side). */
const MASK_SCALE = 1.5
/** Most cells of a tile map's window drawn into the mask per side. */
const MAX_WINDOW = 512
/** Sun shadows reach this far per unit of the sun's lean (world units: one tile). */
const SUN_REACH = 1

/** A frame light as the compositor has it (compositor.ts FrameLight). */
export interface ShadowFrameLight {
  kind: 0 | 1 | 2
  screen: Vector2
  radius: Vector2
  color: Vector3
  softness: number
  /** It casts shadows (its own `shadows`, glowing sprites and tiles always). */
  casts?: boolean
  /** Row of the polar map (-1: no shadows; -2: the sun's march), set by `prepare`. */
  shadowRow?: number
  shadowStrength?: number
}

export interface ShadowFrame {
  renderer: WebGLRenderer
  scene: Scene
  layers: readonly Layer2D[]
  drawn: readonly boolean[]
  cams: readonly AnyCamera[]
  rects: readonly Rect[]
  lights: ShadowFrameLight[]
  /** Device pixels of the picture. */
  width: number
  height: number
  /** One art pixel (world units), 0 when the scene is not pixel art. */
  pixel: number
  quality: Quality
  settings: ShadowSettings
}

/** A layer receives (and its blockers cast) shadows: it moves with the world. */
export function shadowDepthLayer(layer: Layer2D): boolean {
  return Math.abs(layer.parallax[0] - 1) < 0.02 && Math.abs(layer.parallax[1] - 1) < 0.02
}

const luminance = (c: Vector3) => 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z

interface MapEntry {
  view: TilemapView
  grid: LightBlockGrid
  texture: DataTexture | null
  mesh: Mesh
  key: string
  seen: boolean
}

export class Shadows2D {
  /** The light material of layers that receive shadows (shares the plain light material's uniforms). */
  readonly material: ShaderMaterial
  /**
   * Drawn for each casting light before the lights (`darkness`): takes the fill light out of that light's
   * shadow, most near the light (the light buffer then holds only the fill). Shares the uniforms too.
   */
  readonly darkenMaterial: ShaderMaterial
  /** Shadows are drawn this frame (`prepare` found receivers and casting lights). */
  ready = false
  private readonly occluderSprites: { view: SpriteView; layer: number }[] = []
  private readonly mapsSeen: { view: TilemapView; layer: number }[] = []
  private readonly maps = new Map<TilemapView, MapEntry>()
  private readonly occluderMaterials = new Map<string, ShaderMaterial>()
  private readonly polarMaterial: ShaderMaterial
  private readonly tileScene = new Scene()
  private readonly polarScene = new Scene()
  private readonly polarCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly polarQuad: Mesh
  private readonly tileGeometry = new PlaneGeometry(1, 1)
  private mask: WebGLRenderTarget | null = null
  private polar: WebGLRenderTarget | null = null
  private ortho = new OrthographicCamera()
  private persp = new PerspectiveCamera()
  private budget: ShadowBudget = shadowBudget('auto', 'medium')
  private rows = MAX_SHADOW_ROWS
  private settings: ShadowSettings | null = null
  private maskWorld = new Vector2(1, 1)
  private readonly swapped: [Mesh, Material | Material[]][] = []
  /** Tile grids by map (for `blocked`), rebuilt when a map changes. */
  private grids: { grid: LightBlockGrid; object: Object3D }[] = []

  constructor(lightMaterial: ShaderMaterial) {
    this.material = new ShaderMaterial({
      vertexShader: lightMaterial.vertexShader,
      fragmentShader: LIGHT_SHADOW_PARS + lightMaterial.fragmentShader,
      // The plain light material's uniforms themselves: what the compositor sets on it holds here too.
      uniforms: {
        ...lightMaterial.uniforms,
        tPolar: { value: null },
        tOcc: { value: null },
        uPolarV: { value: 0.5 },
        uMaskK: { value: MASK_SCALE },
        uLightSize: { value: 0 },
        uMinAngle: { value: 0.01 },
        uEdge: { value: 0.05 },
        uShadowStrength: { value: 1 },
        uDarken: { value: 0 },
        uSunReach: { value: SUN_REACH },
        uStandLift: { value: 0.1 },
      },
      defines: { LIGHT_SHADOWS: '' },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    })
    const m = this.material
    m.blending = CustomBlending
    m.blendEquation = AddEquation
    m.blendEquationAlpha = AddEquation
    m.blendSrc = lightMaterial.blendSrc
    m.blendDst = lightMaterial.blendDst
    m.blendSrcAlpha = lightMaterial.blendSrcAlpha
    m.blendDstAlpha = lightMaterial.blendDstAlpha
    m.transparent = true
    m.name = 'Light2DShadowed'
    // The same shader, ending early with how much of the fill goes: the buffer keeps (1 - that) of itself.
    const d = (this.darkenMaterial = this.material.clone())
    d.uniforms = this.material.uniforms
    d.defines = { LIGHT_SHADOWS: '', SHADOW_DARKEN: '' }
    d.blending = CustomBlending
    d.blendEquation = AddEquation
    d.blendEquationAlpha = AddEquation
    d.blendSrc = ZeroFactor
    d.blendDst = OneMinusSrcAlphaFactor
    d.blendSrcAlpha = ZeroFactor
    d.blendDstAlpha = OneFactor
    d.transparent = true
    d.name = 'Light2DShadowDarken'

    this.polarMaterial = new ShaderMaterial({
      vertexShader: /* glsl */ `void main() { gl_Position = vec4( position.xy * 2.0, 0.0, 1.0 ); }`,
      fragmentShader: POLAR_FRAGMENT,
      uniforms: {
        tOcc: { value: null },
        uLights: { value: Array.from({ length: MAX_SHADOW_ROWS }, () => new Vector4()) },
        uSteps: { value: new Array<number>(MAX_SHADOW_ROWS).fill(1) },
        uMaskWorld: { value: new Vector2(1, 1) },
        uSize: { value: new Vector2(1, 1) },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      blending: NoBlending,
    })
    this.polarQuad = new Mesh(new PlaneGeometry(1, 1), this.polarMaterial)
    this.polarQuad.frustumCulled = false
    this.polarScene.add(this.polarQuad)
  }

  // --- what blocks light ---------------------------------------------------------------

  /** A frame starts: forget what the last one collected (a draw may end before `prepare`). */
  begin(): void {
    this.occluderSprites.length = 0
    this.mapsSeen.length = 0
  }

  /** Called for every visible renderable or tile map of the frame (with its layer). */
  collect(object: Object3D, layer: number): void {
    const map = object.userData.tilemapView as TilemapView | undefined
    if (map) {
      this.mapsSeen.push({ view: map, layer })
      return
    }
    const view = object.userData.spriteView as SpriteView | undefined
    if (view?.sheet && !object.userData.layers2dFx && (view.component as LayeredSprite).occluder) this.occluderSprites.push({ view, layer })
  }

  /** Whether walls of tile maps hide (x1, y1) from a light at (x0, y0), world units (light-following sprite shadows). */
  blocked(x0: number, y0: number, x1: number, y1: number): boolean {
    for (const { grid, object } of this.grids) {
      const e = object.matrixWorld.elements
      const sx = Math.hypot(e[0]!, e[1]!) || 1
      const sy = Math.hypot(e[4]!, e[5]!) || 1
      // Map cells: x right, rows down from the map's origin (tilemap/format.ts).
      const ax = (x0 - e[12]!) / sx
      const ay = -(y0 - e[13]!) / sy
      const bx = (x1 - e[12]!) / sx
      const by = -(y1 - e[13]!) / sy
      const length = Math.hypot(bx - ax, by - ay)
      if (length < 0.5) continue
      const steps = Math.min(400, Math.ceil(length / 0.35))
      let start = grid.at(Math.floor(ax), Math.floor(ay)) > 0
      // Stop half a cell short of the feet: the ground they stand on, a wall they lean on, never hide them.
      const until = Math.max(0, 1 - 0.5 / length)
      for (let i = 1; i <= steps; i++) {
        const t = (i / steps) * until
        const cell = grid.at(Math.floor(ax + (bx - ax) * t), Math.floor(ay + (by - ay) * t)) > 0
        if (start) {
          if (!cell) start = false
          continue
        }
        if (cell) return true
      }
    }
    return false
  }

  /** Tile grids of the maps that block light this frame (after `prepare`, or `trackMaps`). */
  trackMaps(): void {
    this.grids = []
    for (const { view } of this.mapsSeen) {
      const entry = this.entryOf(view)
      if (entry) this.grids.push({ grid: entry.grid, object: view.object })
    }
  }

  private entryOf(view: TilemapView): MapEntry | null {
    const doc = view.mapDoc
    const data = view.mapData
    const resolver = view.resolver
    if (!doc || !data || !resolver) return null
    let entry = this.maps.get(view)
    if (entry && (entry.grid.doc !== doc || entry.grid.data !== data || entry.grid.resolver !== resolver)) {
      entry.grid.dispose()
      entry.grid = new LightBlockGrid(doc, data, resolver)
      entry.key = ''
    }
    if (!entry) {
      const material = new ShaderMaterial({
        vertexShader: TILE_OCCLUDER_VERTEX,
        fragmentShader: TILE_OCCLUDER_FRAGMENT,
        uniforms: { tCells: { value: null }, uCellDepth: { value: 1 / DEPTH_RANGE } },
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        blending: NoBlending,
      })
      const mesh = new Mesh(this.tileGeometry, material)
      mesh.matrixAutoUpdate = false
      mesh.matrixWorldAutoUpdate = false
      mesh.frustumCulled = false
      entry = { view, grid: new LightBlockGrid(doc, data, resolver), texture: null, mesh, key: '', seen: true }
      this.maps.set(view, entry)
    }
    entry.seen = true
    return entry
  }

  // --- each frame ------------------------------------------------------------------------

  /**
   * Builds this frame's shadows: picks the casting lights (setting their
   * `shadowRow`), draws the occluder mask and the polar map. `ready` says
   * whether there is anything to draw.
   */
  prepare(frame: ShadowFrame): void {
    this.ready = false
    this.settings = frame.settings
    try {
      const receivers = frame.layers.map((l, i) => frame.drawn[i]! && l.light && shadowDepthLayer(l))
      const reference = receivers.indexOf(true)
      for (const light of frame.lights) light.shadowRow = -1
      if (reference < 0) return
      this.budget = shadowBudget(frame.settings.quality, frame.quality)

      // Casting lights: the sun always, point and cone lights by how much they matter in view.
      const candidates: { light: ShadowFrameLight; score: number }[] = []
      for (const light of frame.lights) {
        if (light.casts === false) continue
        if (light.kind === 2) {
          light.shadowRow = -2
          light.shadowStrength = 1
          continue
        }
        const cx = Math.min(1, Math.max(0, light.screen.x))
        const cy = Math.min(1, Math.max(0, light.screen.y))
        const rect = frame.rects[reference]!
        const w = rect.maxX - rect.minX
        const h = rect.maxY - rect.minY
        // How far outside the view (world units) against its reach.
        const out = Math.hypot((light.screen.x - cx) * w, (light.screen.y - cy) * h)
        const reach = Math.max(light.radius.x, light.radius.y)
        if (out >= reach) continue
        candidates.push({ light, score: luminance(light.color) * (1 - out / reach) * Math.min(1, reach / Math.max(1e-3, Math.min(w, h))) ** 0.25 })
      }
      const picked = pickShadowLights(candidates, Math.min(this.budget.lights, MAX_SHADOW_ROWS))
      picked.forEach(({ item, strength }, row) => {
        item.light.shadowRow = row
        item.light.shadowStrength = strength
      })
      const anySun = frame.lights.some((l) => l.shadowRow === -2)
      if (!picked.length && !anySun) return

      const rect = frame.rects[reference]!
      const viewW = rect.maxX - rect.minX
      const viewH = rect.maxY - rect.minY
      this.maskWorld.set(viewW * MASK_SCALE, viewH * MASK_SCALE)
      this.drawMask(frame, viewW, viewH)
      if (picked.length) this.drawPolar(frame, picked.map((p) => p.item.light))

      const u = this.material.uniforms
      u.tOcc!.value = this.mask!.texture
      u.tPolar!.value = this.polar?.texture ?? null
      const texel = Math.max(this.maskWorld.x / this.mask!.width, this.maskWorld.y / this.mask!.height)
      u.uEdge!.value = texel * 0.75
      u.uMinAngle!.value = ((Math.PI * 2) / this.budget.angles) * 0.75
      u.uMaskK!.value = MASK_SCALE
      u.uSunReach!.value = SUN_REACH
      // One art pixel (or mask texel) up from the feet.
      u.uStandLift!.value = Math.max(frame.pixel, texel) * 1.25
      this.ready = true
    } finally {
      this.trackMaps()
      this.occluderSprites.length = 0
      this.mapsSeen.length = 0
      for (const [view, entry] of this.maps) {
        if (entry.seen) {
          entry.seen = false
          continue
        }
        this.dropMap(view, entry)
      }
    }
  }

  /** Before drawing a light with `material`: its row, penumbra size and strength. */
  setLight(light: ShadowFrameLight): void {
    const u = this.material.uniforms
    const soft = this.settings?.softness ?? 0.5
    const reach = Math.max(light.radius.x, light.radius.y)
    u.uPolarV!.value = ((light.shadowRow ?? 0) + 0.5) / this.rows
    u.uShadowStrength!.value = light.shadowStrength ?? 1
    // The light's apparent size: softer lights and softer scene shadows give wider penumbrae.
    u.uLightSize!.value = soft * 2 * (0.12 + 0.88 * light.softness) * reach * 0.2
  }

  /**
   * How much of the fill light a casting light's shadow takes near the light (0: none, then nothing is
   * drawn for it): the scene's darkness, less for a light that is dim beside the fill (its shadow would be
   * no darker than the fill around it). The sun's shadows already carry the fill's share.
   */
  darkenFor(light: ShadowFrameLight, ambient: Vector3): number {
    const darkness = this.settings?.darkness ?? 0
    if (!(darkness > 0) || light.kind === 2 || !this.casts(light)) return 0
    const l = luminance(light.color)
    const a = luminance(ambient)
    const share = l + a > 1e-6 ? Math.min(1, (2 * l) / (l + a)) : 0
    return darkness * share * (light.shadowStrength ?? 1)
  }

  /** A light is drawn with shadows in a receiving layer. */
  casts(light: ShadowFrameLight): boolean {
    return this.ready && light.shadowRow !== undefined && (light.shadowRow >= 0 || light.shadowRow === -2)
  }

  private expandedCamera(cam: AnyCamera): AnyCamera {
    if ((cam as OrthographicCamera).isOrthographicCamera) {
      const c = this.ortho
      c.copy(cam as OrthographicCamera, false)
      c.left *= MASK_SCALE
      c.right *= MASK_SCALE
      c.top *= MASK_SCALE
      c.bottom *= MASK_SCALE
      c.updateProjectionMatrix()
      c.updateMatrixWorld(true)
      return c
    }
    const c = this.persp
    c.copy(cam as PerspectiveCamera, false)
    c.fov = (2 * Math.atan(MASK_SCALE * Math.tan((c.fov * Math.PI) / 360)) * 180) / Math.PI
    c.updateProjectionMatrix()
    c.updateMatrixWorld(true)
    return c
  }

  private target(name: 'mask' | 'polar', w: number, h: number): WebGLRenderTarget {
    let t = this[name]
    if (t && t.width === w && t.height === h) return t
    t?.dispose()
    t =
      name === 'mask'
        ? new WebGLRenderTarget(w, h, { type: UnsignedByteType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false })
        : new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false, wrapS: RepeatWrapping, wrapT: ClampToEdgeWrapping })
    this[name] = t
    return t
  }

  private drawMask(frame: ShadowFrame, viewW: number, viewH: number): void {
    const renderer = frame.renderer
    // About one texel per art pixel (pixel art), never more than the budget or the screen allows.
    const long = Math.max(viewW, viewH) * MASK_SCALE
    const screenLong = Math.max(frame.width, frame.height) * MASK_SCALE
    let texels = Math.min(this.budget.mask, Math.ceil(screenLong))
    if (frame.pixel > 0) texels = Math.min(texels, Math.ceil(long / frame.pixel))
    texels = Math.max(16, texels)
    const w = Math.max(8, Math.round((texels * viewW) / Math.max(viewW, viewH)))
    const h = Math.max(8, Math.round((texels * viewH) / Math.max(viewW, viewH)))
    const mask = this.target('mask', w, h)
    renderer.setRenderTarget(mask)
    renderer.setClearColor(_black, 0)
    renderer.clear(true, false, false)

    // Sprites that block light, per layer (each layer's own camera, widened).
    const byLayer = new Map<number, SpriteView[]>()
    for (const { view, layer } of this.occluderSprites) {
      if (!frame.drawn[layer] || !shadowDepthLayer(frame.layers[layer]!)) continue
      let list = byLayer.get(layer)
      if (!list) byLayer.set(layer, (list = []))
      list.push(view)
    }
    for (const [layer, views] of byLayer) {
      const cam = this.expandedCamera(frame.cams[layer]!)
      for (const view of views) {
        const mesh = view.object
        const occluder = (view.component as LayeredSprite).occluder!
        this.swapped.push([mesh, mesh.material])
        mesh.material = this.occluderMaterial(view.sheet!.texture, occluder.shape === 'box', occluder.size ?? [0.6, 0.3])
        mesh.visible = true
      }
      try {
        renderer.render(frame.scene, cam)
      } finally {
        // Back to front, so a sprite listed twice ends with its own material.
        for (let i = this.swapped.length - 1; i >= 0; i--) {
          const [mesh, material] = this.swapped[i]!
          mesh.material = material
          mesh.visible = false
        }
        this.swapped.length = 0
      }
    }

    // Tile maps: their blocking cells around the view.
    for (const { view, layer } of this.mapsSeen) {
      if (!frame.drawn[layer] || !shadowDepthLayer(frame.layers[layer]!)) continue
      const entry = this.entryOf(view)
      if (!entry || !view.object.visible) continue
      const rect = frame.rects[layer]!
      this.drawMap(entry, rect)
      const cam = this.expandedCamera(frame.cams[layer]!)
      this.tileScene.add(entry.mesh)
      try {
        renderer.render(this.tileScene, cam)
      } finally {
        this.tileScene.remove(entry.mesh)
      }
    }
  }

  /** Fills a map's window of cells around the view and places its quad. */
  private drawMap(entry: MapEntry, rect: Rect): void {
    const object = entry.view.object
    const e = object.matrixWorld.elements
    const sx = Math.hypot(e[0]!, e[1]!) || 1
    const sy = Math.hypot(e[4]!, e[5]!) || 1
    const cx = (rect.minX + rect.maxX) / 2
    const cy = (rect.minY + rect.maxY) / 2
    const hw = ((rect.maxX - rect.minX) / 2) * MASK_SCALE
    const hh = ((rect.maxY - rect.minY) / 2) * MASK_SCALE
    const data = entry.grid.data
    let x0 = Math.max(0, Math.floor((cx - hw - e[12]!) / sx) - 1)
    let x1 = Math.min(data.width, Math.ceil((cx + hw - e[12]!) / sx) + 1)
    let y0 = Math.max(0, Math.floor(-(cy + hh - e[13]!) / sy) - 1)
    let y1 = Math.min(data.height, Math.ceil(-(cy - hh - e[13]!) / sy) + 1)
    if (x1 - x0 > MAX_WINDOW) {
      const mid = Math.round((x0 + x1) / 2)
      x0 = mid - MAX_WINDOW / 2
      x1 = mid + MAX_WINDOW / 2
    }
    if (y1 - y0 > MAX_WINDOW) {
      const mid = Math.round((y0 + y1) / 2)
      y0 = mid - MAX_WINDOW / 2
      y1 = mid + MAX_WINDOW / 2
    }
    const W = Math.max(1, x1 - x0)
    const H = Math.max(1, y1 - y0)
    const key = `${x0},${y0},${W},${H},${entry.grid.version}`
    if (key !== entry.key) {
      entry.key = key
      if (!entry.texture || entry.texture.image.width !== W || entry.texture.image.height !== H) {
        entry.texture?.dispose()
        const t = new DataTexture(new Uint8Array(W * H), W, H, RedFormat, UnsignedByteType)
        t.magFilter = NearestFilter
        t.minFilter = NearestFilter
        t.generateMipmaps = false
        t.flipY = false
        t.unpackAlignment = 1
        entry.texture = t
      }
      const bytes = entry.texture.image.data as Uint8Array
      // Texture rows run bottom to top; map rows top to bottom.
      for (let j = 0; j < H; j++) {
        const row = y0 + H - 1 - j
        for (let i = 0; i < W; i++) bytes[j * W + i] = x0 + i < 0 || row < 0 ? 0 : entry.grid.at(x0 + i, row)
      }
      entry.texture.needsUpdate = true
    }
    const material = entry.mesh.material as ShaderMaterial
    material.uniforms.tCells!.value = entry.texture
    // Bytes hold cells * DEPTH_SCALE (32), read back as cells by the shader; one cell is `sy` world units.
    material.uniforms.uCellDepth!.value = sy / DEPTH_RANGE
    // The quad: cells x0..x0+W, rows y0..y0+H, in the map's space (x right, y up, rows down).
    _quad.makeTranslation(x0 + W / 2, -(y0 + H / 2), 0).multiply(_scaleM.makeScale(W, H, 1))
    entry.mesh.matrixWorld.multiplyMatrices(object.matrixWorld, _quad)
  }

  private occluderMaterial(texture: Texture, box: boolean, size: readonly [number, number]): ShaderMaterial {
    const key = `${texture.uuid}|${box ? `${size[0].toFixed(3)},${size[1].toFixed(3)}` : 'art'}`
    let material = this.occluderMaterials.get(key)
    if (!material) {
      material = new ShaderMaterial({
        vertexShader: OCCLUDER_VERTEX,
        fragmentShader: OCCLUDER_FRAGMENT,
        // Sprites are lit through as deep as the whole range: the side facing a light is lit, what is behind it is not.
        uniforms: { map: { value: texture }, uBox: { value: box ? 1 : 0 }, uBoxSize: { value: new Vector2(size[0], size[1]) }, uDepth: { value: 1 } },
        vertexColors: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        blending: NoBlending,
      })
      material.name = 'SpriteOccluder'
      this.occluderMaterials.set(key, material)
      texture.addEventListener('dispose', () => {
        this.occluderMaterials.get(key)?.dispose()
        this.occluderMaterials.delete(key)
      })
    }
    return material
  }

  private drawPolar(frame: ShadowFrame, lights: ShadowFrameLight[]): void {
    const angles = this.budget.angles
    this.rows = MAX_SHADOW_ROWS
    const polar = this.target('polar', angles, MAX_SHADOW_ROWS)
    const u = this.polarMaterial.uniforms
    u.tOcc!.value = this.mask!.texture
    ;(u.uMaskWorld!.value as Vector2).copy(this.maskWorld)
    ;(u.uSize!.value as Vector2).set(angles, MAX_SHADOW_ROWS)
    const texel = Math.max(this.maskWorld.x / this.mask!.width, this.maskWorld.y / this.mask!.height)
    const list = u.uLights!.value as Vector4[]
    const steps = u.uSteps!.value as number[]
    for (let i = 0; i < MAX_SHADOW_ROWS; i++) {
      const light = lights[i]
      if (!light) {
        list[i]!.set(-10, -10, 1e-3, 0)
        steps[i] = 1
        continue
      }
      const reach = Math.max(light.radius.x, light.radius.y)
      // Light position in mask coordinates: the mask is the view widened about its middle.
      list[i]!.set((light.screen.x - 0.5) / MASK_SCALE + 0.5, (light.screen.y - 0.5) / MASK_SCALE + 0.5, reach, 0)
      steps[i] = Math.min(this.budget.steps, MAX_POLAR_STEPS, Math.max(8, Math.ceil(reach / (texel * 0.7))))
    }
    frame.renderer.setRenderTarget(polar)
    frame.renderer.render(this.polarScene, this.polarCamera)
  }

  private dropMap(view: TilemapView, entry: MapEntry): void {
    entry.grid.dispose()
    entry.texture?.dispose()
    ;(entry.mesh.material as Material).dispose()
    this.maps.delete(view)
  }

  dispose(): void {
    for (const [view, entry] of [...this.maps]) this.dropMap(view, entry)
    for (const m of this.occluderMaterials.values()) m.dispose()
    this.occluderMaterials.clear()
    this.mask?.dispose()
    this.polar?.dispose()
    this.mask = null
    this.polar = null
    this.material.dispose()
    this.darkenMaterial.dispose()
    this.polarMaterial.dispose()
    this.polarQuad.geometry.dispose()
    this.tileGeometry.dispose()
  }
}

const _black = new Color(0, 0, 0)
const _quad = new Matrix4()
const _scaleM = new Matrix4()
