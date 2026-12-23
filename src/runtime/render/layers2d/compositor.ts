/**
 * The 2D layer compositor: how a 2D scene with `layers` becomes pixels, one
 * implementation for the game and the editor viewport (WorldLook hands 2D
 * scenes with layers to it; every other scene keeps its own path).
 *
 * The picture is drawn straight into the canvas (or, for previews, a picture
 * target that behaves like it: display colors, 8 bits), the way scenes
 * without layers are drawn. Per frame, back to front (see ./plan.ts):
 *   - plain layers (normal, opaque, untinted or tinted per sprite, unlit,
 *     no fill) are drawn onto it with their objects' own materials; runs of
 *     them share one render (each layer's parallax moves its objects for
 *     that render), so a scene of plain layers costs and looks the same as
 *     the same scene without layers;
 *   - a layer that needs more gets a buffer of its own (linear,
 *     premultiplied): its fill, its objects, its 2D light (light mask of
 *     its sprites, the fill light and lights as pools and cones, light from
 *     glowing sprites; other objects such as effects keep their own light
 *     and are drawn over its sprites after), its painted depth (haze, and
 *     blur at reduced resolution: ./depth.ts), then it is mixed onto the
 *     picture on display colors with its tint, opacity and mixing mode.
 *     Light the buffer holds beyond what covers it (additive effects, light
 *     brighter than the art) is added on top.
 * Every layer gets a camera of its own: parallax from where the scene camera
 * starts, its offset and drift, snapped to whole device pixels so its art
 * and fills never shimmer. Then the halos of glowing sprites and bright
 * light's bloom are added around the art (never over it), and the screen
 * pass (exposure, grade, vignette, retro screen effects) when there is one.
 *
 * Objects are drawn from the scene graph: an object belongs to the layer
 * named by `userData.layer2d` on it or its nearest parent that has one (else
 * the scene's default layer). Everything else is hidden while a layer draws
 * (visibility, materials, matrices and light intensities are restored
 * before returning), so sorting inside a layer works as before.
 *
 * Light units: with `environment.light2d` present, light values are 2D
 * units (1 = the art as drawn) and three's own lighting of lit sprites and
 * meshes is scaled to match while drawing; older files without it keep
 * three's units (pi = as drawn), so they look as they did.
 */
import {
  AddEquation,
  AdditiveBlending,
  AmbientLight,
  Box3,
  Color,
  CustomBlending,
  DirectionalLight,
  DstColorFactor,
  FramebufferTexture,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  NearestFilter,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Quaternion,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UniformsUtils,
  SpotLight,
  SRGBColorSpace,
  SrcAlphaFactor,
  SrcColorFactor,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  ZeroFactor,
  type Blending,
  type BlendingDstFactor,
  type BlendingSrcFactor,
  type Camera,
  type Light,
  type Material,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { copyPictureTo } from '../copy-picture'
import { mixIndex, type Fill, type Layer2D, FILL_KINDS } from '@shared/layers2d/format'
import { defaultLayerId } from '@shared/layers2d/ops'
import type { Environment, SceneMode } from '@shared/scene'
import { DEFAULT_QUALITY, type Quality } from '@shared/look/schema'
import { gradeParams } from '../world/settings'
import { standAwareSort } from '../sprites/stand-sort'
import type { SpriteView } from '../sprites'
import {
  APPLY_LIGHT_FRAGMENT,
  BLOOM_ADD_FRAGMENT,
  BLOOM_DOWN,
  BLOOM_PREFILTER_DISPLAY,
  BLOOM_UP,
  BOUNDED_VERTEX,
  COMPOSITE_ADVANCED_FRAGMENT,
  COMPOSITE_SIMPLE_FRAGMENT,
  COPY_FRAGMENT,
  FILL_DIRECT_FRAGMENT,
  FILL_FRAGMENT,
  LIGHT_FRAGMENT,
  QUAD_VERTEX,
  SCREEN_FRAGMENT,
  SOLO_FRAGMENT,
} from './shaders'
import { FxMaterial, GlowMaterials, MaskMaterials, needsFxMaterial, SpriteExtras, type LayeredSprite } from './sprite-fx'
import { flickerAt, hashString, hexToLinear, layerCameraPosition, repeatOffsets, snapPosition, wrapShift, type Rect } from './math'
import { generatedNormalTexture, textureGlowColor } from './normals'
import { isTiled, planLayers, type LayerFacts, type DrawStep } from './plan'
import type { TileLights } from '../../tilemap/view'
import { bindColorCycles } from '../color-cycle'
import { depthShown } from '@shared/layers2d/depth'
import { LayerDepth } from './depth'
import { unreflected, type WaterPass } from '../../water/pass'
import type { WaterBody } from '../../water/body'
import { sceneShadows } from '@shared/layers2d/shadows'
import { Shadows2D, shadowDepthLayer } from './shadows2d'
import type { ShadowLight } from './shadow-math'
import { CastShadows } from './cast-shadows'

/** What the compositor needs to know about the scene beyond its environment. */
export interface Flat2DScene {
  layers: Layer2D[] | undefined
  /** Where parallax is measured from (the scene camera's start). */
  origin: [number, number]
  /** Art pixels per world unit of the scene's pixel art (its pixel-perfect camera), 0 when it is not pixel art. */
  pixelsPerUnit: number
  /** Which way shadows fall on the ground (light-following sprite shadows); omitted: from the scene (shadows.ts groundOf). */
  ground?: 'side' | 'top'
}

export interface Flat2DDrawOptions {
  /** Draw into this target (display colors) instead of the canvas. */
  output?: WebGLRenderTarget | null
}

/** Counts of the last frame (scripted checks and benchmarks). */
export interface Flat2DStats {
  layers: number
  objects: number
  lights: number
  litLayers: number
  /** Layers drawn in a pass of their own. */
  offscreenLayers: number
  /** Renders of the scene graph this frame (plain runs, passes, masks, glows). */
  renders: number
}

type AnyCamera = OrthographicCamera | PerspectiveCamera

interface FrameLight {
  kind: 0 | 1 | 2
  /** Screen position (0..1) for point, cone and glow lights. */
  screen: Vector2
  radius: Vector2
  color: Vector3
  softness: number
  dir: Vector2
  cone: Vector2
  dir3: Vector3
  /** Shadows (shadows2d.ts): it casts them, and its row this frame. */
  casts?: boolean
  shadowRow?: number
  shadowStrength?: number
}

const QUALITY_BLOOM: Record<Quality, number> = { low: 3, medium: 4, high: 5 }
/** Point and spot lights that shine at once by quality (a village of torches); past it the ones nearest the view's middle shine, sprites keep their glow. */
const QUALITY_LIGHTS: Record<Quality, number> = { low: 16, medium: 32, high: 64 }
/**
 * Keeps at most `max` point and spot lights (directional ones always stay):
 * the nearest to the middle of the view. The farthest quarter of those kept
 * fades toward the cut so lights do not pop as the camera moves.
 */
export function capLights<T extends { kind: number; screen: { x: number; y: number }; color: { multiplyScalar(k: number): unknown } }>(lights: T[], max: number): T[] {
  const local = lights.filter((l) => l.kind !== 2)
  if (local.length <= max) return lights
  const far = (l: T) => (l.screen.x - 0.5) ** 2 + (l.screen.y - 0.5) ** 2
  local.sort((a, b) => far(a) - far(b))
  const kept = local.slice(0, max)
  const fadeFrom = Math.floor(max * 0.75)
  for (let i = fadeFrom; i < kept.length; i++) kept[i]!.color.multiplyScalar((max - i) / (max - fadeFrom + 1))
  return [...lights.filter((l) => l.kind === 2), ...kept]
}

/** three's light units: pi shows a matte surface as drawn. Files without `environment.light2d` use them. */
const THREE_UNITS = Math.PI
const LIGHT_HEIGHT = 0.35
/** Mixing modes done with fixed-function blending (normal, multiply, screen, add). */
const SIMPLE_MODES = [0, 1, 4, 6] as const

const _v = new Vector3()
const _w = new Vector3()
const _box = new Box3()
const _meshBox = new Box3()
const _color = new Color()
const _size = new Vector2()
const _scale = new Vector3()
const _q = new Quaternion()

function quadMaterial(fragmentShader: string, uniforms: Record<string, { value: unknown }>, vertexShader = QUAD_VERTEX): ShaderMaterial {
  return new ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false, blending: NoBlending })
}

function blend(material: ShaderMaterial, src: BlendingSrcFactor, dst: BlendingDstFactor, srcAlpha: BlendingSrcFactor = ZeroFactor, dstAlpha: BlendingDstFactor = OneFactor): ShaderMaterial {
  material.blending = CustomBlending
  material.blendEquation = AddEquation
  material.blendEquationAlpha = AddEquation
  material.blendSrc = src
  material.blendDst = dst
  material.blendSrcAlpha = srcAlpha
  material.blendDstAlpha = dstAlpha
  material.transparent = true
  return material
}

const NO_RECT: Rect = { minX: 0, minY: 0, maxX: 0, maxY: 0 }
const ONE_TILE: [number, number][] = [[0, 0]]

const isRenderable = (o: Object3D) => (o as Mesh).isMesh || (o as { isLine?: boolean }).isLine || (o as { isPoints?: boolean }).isPoints || (o as { isSprite?: boolean }).isSprite

function materialsOf(object: Object3D): Material[] {
  const m = (object as Mesh).material
  return !m ? [] : Array.isArray(m) ? m : [m]
}

/** Render targets of one size, made when first needed. */
class Targets {
  private readonly made = new Map<string, WebGLRenderTarget>()
  private chain: WebGLRenderTarget[] = []
  private copy: FramebufferTexture | null = null

  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  private make(name: string, w: number, h: number, options: { depth?: boolean; bytes?: boolean; linear?: boolean }): WebGLRenderTarget {
    let t = this.made.get(name)
    if (t) return t
    t = new WebGLRenderTarget(w, h, {
      depthBuffer: options.depth ?? false,
      type: options.bytes ? UnsignedByteType : HalfFloatType,
      format: RGBAFormat,
      minFilter: options.linear ? LinearFilter : NearestFilter,
      magFilter: options.linear ? LinearFilter : NearestFilter,
      generateMipmaps: false,
    })
    this.made.set(name, t)
    return t
  }

  /**
   * A layer's own picture (linear, premultiplied). three tone-maps into it
   * as it does into the canvas (it passes for an output with linear
   * colors), so lit meshes and sprites look the same in a plain layer and
   * in a layer with its own pass.
   */
  get layer(): WebGLRenderTarget {
    const fresh = !this.made.has('layer')
    const t = this.make('layer', this.width, this.height, { depth: true })
    if (fresh) {
      t.texture.colorSpace = LinearSRGBColorSpace
      ;(t as { isXRRenderTarget?: boolean }).isXRRenderTarget = true
    }
    return t
  }
  get mask(): WebGLRenderTarget {
    return this.make('mask', this.width, this.height, { depth: true, bytes: true })
  }
  get light(): WebGLRenderTarget {
    return this.make('light', this.width, this.height, {})
  }
  /** Halos of glowing sprites (color) and the art's coverage (alpha). */
  get glow(): WebGLRenderTarget {
    return this.make('glow', this.width, this.height, { linear: true })
  }
  /** The same for the picture side-view water mirrors, when it leaves sprites out. */
  get mirrorGlow(): WebGLRenderTarget {
    return this.make('mirrorGlow', this.width, this.height, { linear: true })
  }

  /**
   * A picture target that behaves like the canvas (previews, thumbnails):
   * three writes display colors into it (it passes for an sRGB output) and
   * it keeps 8 bits per channel like the canvas.
   */
  get picture(): WebGLRenderTarget {
    return this.display('picture')
  }
  /** The picture without sprites that do not reflect (`reflect: false`), for side-view water to mirror. */
  get mirror(): WebGLRenderTarget {
    return this.display('mirror')
  }

  private display(name: string): WebGLRenderTarget {
    let t = this.made.get(name)
    if (t) return t
    t = this.make(name, this.width, this.height, { depth: true, bytes: true })
    t.texture.colorSpace = SRGBColorSpace
    t.texture.internalFormat = 'RGBA8'
    ;(t as { isXRRenderTarget?: boolean }).isXRRenderTarget = true
    return t
  }

  bloom(levels: number): WebGLRenderTarget[] {
    if (this.chain.length < levels) {
      for (let i = this.chain.length, w = Math.max(1, this.width >> (i + 1)), h = Math.max(1, this.height >> (i + 1)); i < levels; i++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
        this.chain.push(this.make(`bloom${i}`, w, h, { linear: true }))
      }
    }
    return this.chain.slice(0, levels)
  }

  /** A copy of the picture so far (the bound picture: canvas or picture target). */
  backdrop(): FramebufferTexture {
    if (!this.copy) {
      this.copy = new FramebufferTexture(this.width, this.height)
      this.copy.minFilter = NearestFilter
      this.copy.magFilter = NearestFilter
    }
    return this.copy
  }

  dispose(): void {
    for (const t of this.made.values()) t.dispose()
    this.made.clear()
    this.chain = []
    this.copy?.dispose()
    this.copy = null
  }
}

export class Flat2DRenderer {
  private sceneInfo: Flat2DScene | null = null
  /** Live copies of the scene's layers (game code changes these). */
  private live: Layer2D[] = []
  private drift = new Map<string, [number, number]>()
  private environment: Environment | null = null
  private mode: SceneMode = '3d'
  private qualityName: Quality = DEFAULT_QUALITY
  private qualityOverride: Quality | null = null
  /** Show parallax (the editor turns it off while arranging). */
  previewParallax = true
  /** Seconds of game time (drift, mist, flicker). */
  time = 0
  /** Time passes (Play, and the editor while effects play). */
  animate = true
  /** Draw only this layer, as it is before mixing (layer thumbnails); null draws the scene. */
  solo: string | null = null
  /** Called first thing every frame (game code's layer fades). */
  beforeDraw: (() => void) | null = null
  /** 2D water (runtime/water): drawn over the picture right after its own layer. */
  water: WaterPass | null = null
  /** Statistics of the last frame. */
  stats: Flat2DStats = { layers: 0, objects: 0, lights: 0, litLayers: 0, offscreenLayers: 0, renders: 0 }

  private readonly quadScene = new Scene()
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly quad: Mesh
  private readonly fillMaterial: ShaderMaterial
  private readonly lightMaterial: ShaderMaterial
  private readonly applyLightMaterial: ShaderMaterial
  private readonly simpleMaterials = new Map<number, ShaderMaterial>()
  /** Fill-only layers with a simple mix, drawn straight onto the picture (made when first needed). */
  private readonly fillDirect = new Map<number, ShaderMaterial>()
  private readonly advancedMaterial: ShaderMaterial
  private readonly screenMaterial: ShaderMaterial
  private readonly prefilterMaterial: ShaderMaterial
  private readonly downMaterial: ShaderMaterial
  private readonly upMaterial: ShaderMaterial
  private readonly bloomAddMaterial: ShaderMaterial
  private readonly soloMaterial: ShaderMaterial
  private readonly copyMaterial: ShaderMaterial
  private readonly masks = new MaskMaterials()
  private readonly glows = new GlowMaterials()
  private readonly fx = new Map<SpriteView, FxMaterial>()
  /** Whether a light reaches a point past the walls (light-following shadows with the scene's shadows on). */
  private readonly reachesPastWalls = (light: ShadowLight, x: number, y: number): boolean => light.kind === 2 || !this.shadows2d!.blocked(light.x, light.y, x, y)
  /** This frame's water bodies per layer index, and their lists kept from frame to frame. */
  private readonly waterOf = new Map<number, WaterBody[]>()
  private readonly waterLists = new Map<number, WaterBody[]>()
  private readonly extras = new SpriteExtras()
  /** Painted depth: haze and blur of layers drawn apart (./depth.ts). */
  private readonly depth = new LayerDepth((material, target) => this.drawQuad(material, target))
  private readonly cameras: AnyCamera[] = []
  /** Targets per size (the view and, now and then, a preview of another size). */
  private targetSets: Targets[] = []
  private targets: Targets | null = null
  private width = 0
  private height = 0
  private readonly swapped: [Mesh, Material | Material[]][] = []
  private readonly blendSaved: [Material, Blending, number, number, number, number, number, number][] = []
  private readonly colorSaved: [Material & { color: Color }, number, number, number][] = []
  /** Extra time of single layers (animated alone in the editor). */
  private readonly ownTime = new Map<string, number>()
  private readonly views: SpriteView[] = []
  private glowStarted = false
  /** Drawing what side-view water mirrors (the picture without sprites that do not reflect). */
  private mirroring = false
  private renders = 0
  private shadowsDone = false
  private lastTime = -1
  /** Shadows from 2D light (made when a scene first turns them on) and light-following sprite shadows. */
  private shadows2d: Shadows2D | null = null
  private readonly cast = new CastShadows()

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {
    this.quad = new Mesh(new PlaneGeometry(1, 1))
    this.quad.frustumCulled = false
    this.quadScene.add(this.quad)
    this.fillMaterial = blend(
      quadMaterial(FILL_FRAGMENT, {
        uKind: { value: 0 },
        uRect: { value: new Vector4() },
        uPixel: { value: 0 },
        uTime: { value: 0 },
        uColor: { value: new Vector3(1, 1, 1) },
        uStops: { value: [0, 1, 2, 3, 4].map(() => new Vector3()) },
        uStopCount: { value: 2 },
        uAngle: { value: 0 },
        uAmount: { value: 0.5 },
        uScale: { value: 6 },
        uHeight: { value: 0 },
        uThickness: { value: 6 },
        uSpeed: { value: 1 },
        uSoft: { value: 0.5 },
        uSeed: { value: 1 },
        uAspect: { value: 1 },
        uResolution: { value: new Vector2(1, 1) },
      }),
      OneFactor,
      OneMinusSrcAlphaFactor,
      OneFactor,
      OneMinusSrcAlphaFactor,
    )
    this.lightMaterial = blend(
      quadMaterial(
        LIGHT_FRAGMENT,
        {
          uBounds: { value: new Vector4(-1, -1, 1, 1) },
          tMask: { value: null },
          uResolution: { value: new Vector2(1, 1) },
          uRect: { value: new Vector4() },
          uPixel: { value: 0 },
          uPos: { value: new Vector2() },
          uRadius: { value: new Vector2(1, 1) },
          uColor: { value: new Vector3() },
          uSoft: { value: 0.5 },
          uBands: { value: 0 },
          uShape: { value: 1 },
          uHeight: { value: 1 },
          uKind: { value: 0 },
          uDir: { value: new Vector2(0, -1) },
          uCone: { value: new Vector2(0.7, 0.9) },
          uDir3: { value: new Vector3(0, 0, 1) },
        },
        BOUNDED_VERTEX,
      ),
      OneFactor,
      OneFactor,
    )
    // The layer times its light: dst * src.
    this.applyLightMaterial = blend(quadMaterial(APPLY_LIGHT_FRAGMENT, { tMask: { value: null }, tLight: { value: null } }), ZeroFactor, SrcColorFactor)
    const simpleUniforms = () => ({ tLayer: { value: null }, uOpacity: { value: 1 }, uTint: { value: new Vector3(1, 1, 1) }, uMode: { value: 0 } })
    for (const mode of SIMPLE_MODES) {
      const m = quadMaterial(COMPOSITE_SIMPLE_FRAGMENT, simpleUniforms())
      m.uniforms.uMode!.value = mode
      if (mode === 1) blend(m, DstColorFactor, ZeroFactor)
      else if (mode === 4) blend(m, OneFactor, OneMinusSrcColorFactor)
      else if (mode === 6) blend(m, OneFactor, OneFactor)
      else blend(m, OneFactor, OneMinusSrcAlphaFactor)
      this.simpleMaterials.set(mode, m)
    }
    this.advancedMaterial = quadMaterial(COMPOSITE_ADVANCED_FRAGMENT, { tBackdrop: { value: null }, ...simpleUniforms() })
    this.screenMaterial = quadMaterial(SCREEN_FRAGMENT, {
      tAcc: { value: null },
      tBloom: { value: null },
      uResolution: { value: new Vector2(1, 1) },
      uBloom: { value: 0 },
      uExposure: { value: 1 },
      uWhiteBalance: { value: new Vector3(1, 1, 1) },
      uLift: { value: new Vector3() },
      uGamma: { value: new Vector3(1, 1, 1) },
      uGain: { value: new Vector3(1, 1, 1) },
      uContrast: { value: 0 },
      uSaturation: { value: 0 },
      uVignette: { value: 0 },
      uScanlines: { value: 0 },
      uAberration: { value: 0 },
      uGrain: { value: 0 },
      uCurvature: { value: 0 },
      uColors: { value: 0 },
      uArtPixel: { value: 1 },
      uTime: { value: 0 },
    })
    this.prefilterMaterial = quadMaterial(BLOOM_PREFILTER_DISPLAY, { tPicture: { value: null }, tGlow: { value: null }, uBright: { value: 0 }, uGlow: { value: 1 } })
    this.downMaterial = quadMaterial(BLOOM_DOWN, { tSource: { value: null }, uTexel: { value: new Vector2() } })
    this.upMaterial = blend(quadMaterial(BLOOM_UP, { tSource: { value: null }, uTexel: { value: new Vector2() } }), OneFactor, OneFactor)
    this.bloomAddMaterial = blend(quadMaterial(BLOOM_ADD_FRAGMENT, { tBloom: { value: null }, tGlow: { value: null }, tPicture: { value: null }, uBright: { value: 0 }, uStrength: { value: 1 } }), OneFactor, OneFactor)
    this.soloMaterial = quadMaterial(SOLO_FRAGMENT, { tLayer: { value: null } })
    this.copyMaterial = quadMaterial(COPY_FRAGMENT, { tSource: { value: null } })
  }

  /** The scene is drawn by the compositor: a 2D scene with layers. */
  get active(): boolean {
    return this.mode === '2d' && !!this.sceneInfo?.layers
  }

  setEnvironment(environment: Environment, mode: SceneMode): void {
    this.environment = environment
    this.mode = mode
    this.qualityName = environment.quality ?? DEFAULT_QUALITY
  }

  /** The scene's layers (a new scene or a changed file). Layers keep their drift; game-code changes are replaced. */
  setScene(info: Flat2DScene): void {
    this.sceneInfo = info
    this.live = (info.layers ?? []).map((l) => structuredClone(l))
    this.drawnApart.clear()
    for (const id of [...this.drift.keys()]) if (!this.live.some((l) => l.id === id)) this.drift.delete(id)
  }

  /** Live layers, back to front (game code reads and changes them). */
  get layers(): Layer2D[] {
    return this.live
  }

  /** Overrides the scene's quality (game code, the editor); null uses the scene's. */
  set quality(q: Quality | null) {
    this.qualityOverride = q
  }

  advance(seconds: number): void {
    if (!this.animate) return
    this.tick(seconds)
  }

  /**
   * Time passes (the editor's animation; Play goes through `advance`). With
   * `only`, just that layer moves (its fill and drift: the layer whose
   * settings are open); everything else stays still.
   */
  tick(seconds: number, only?: string): void {
    if (!(seconds > 0)) return
    if (only !== undefined) {
      this.ownTime.set(only, (this.ownTime.get(only) ?? 0) + seconds)
    } else this.time += seconds
    for (const layer of this.live) {
      if (only !== undefined && layer.id !== only) continue
      if (!layer.drift[0] && !layer.drift[1]) continue
      const d = this.drift.get(layer.id) ?? [0, 0]
      d[0] += layer.drift[0] * seconds
      d[1] += layer.drift[1] * seconds
      this.drift.set(layer.id, d)
    }
  }

  /** World shift (x, y) a layer's objects are drawn with this frame, relative to the scene camera (picking and outlines when Depth preview is on). */
  layerShift(layerId: string, camera: Camera): [number, number] {
    const i = this.live.findIndex((l) => l.id === layerId)
    if (i < 0 || !this.sceneInfo) return [0, 0]
    const layer = this.live[i]!
    const base = camera as AnyCamera
    base.updateMatrixWorld()
    _v.setFromMatrixPosition(base.matrixWorld)
    const period: [number, number] | null = layer.repeat !== 'none' && layer.repeatSize ? [layer.repeatSize[0], layer.repeatSize[1]] : null
    const [x, y] = layerCameraPosition({
      camera: [_v.x, _v.y],
      origin: this.sceneInfo.origin,
      parallax: layer.parallax,
      shift: this.shiftOf(layer, period),
      preview: this.previewParallax,
    })
    return [_v.x - x, _v.y - y]
  }

  // --- targets --------------------------------------------------------------------

  /**
   * Where objects are drawn at this size, for asking for their shaders ahead (`GameRenderer.precompile`): the
   * canvas (plain layers) or a layer's own picture (layers drawn apart), whose output colors make different
   * programs. `now`: as the last frame drew each object's layer (both for a layer it did not draw); `other`:
   * the other way, for a layer that is faded, tinted or lit later.
   */
  compileTargets(objects: readonly Object3D[], width: number, height: number, which: 'now' | 'other' = 'now'): { target: WebGLRenderTarget | null; objects: Object3D[] }[] {
    const known = new Set(this.live.map((l) => l.id))
    const fallback = this.live.length ? defaultLayerId(this.live) : ''
    const canvas: Object3D[] = []
    const apart: Object3D[] = []
    for (const object of objects) {
      let id = fallback
      for (let o: Object3D | null = object; o; o = o.parent) {
        const own = o.userData.layer2d
        if (typeof own !== 'string') continue
        if (known.has(own)) id = own
        break
      }
      const drawnApart = this.drawnApart.get(id)
      if (drawnApart === undefined) {
        if (which === 'other') continue
        canvas.push(object)
        apart.push(object)
      } else (drawnApart === (which === 'now') ? apart : canvas).push(object)
    }
    const list: { target: WebGLRenderTarget | null; objects: Object3D[] }[] = []
    if (canvas.length) list.push({ target: null, objects: canvas })
    if (apart.length) list.push({ target: this.useTargets(width, height).layer, objects: apart })
    return list
  }

  /** How each layer was last drawn: into a picture of its own, or straight onto the canvas. */
  private readonly drawnApart = new Map<string, boolean>()

  private useTargets(width: number, height: number): Targets {
    let t = this.targetSets.find((s) => s.width === width && s.height === height)
    if (!t) {
      t = new Targets(width, height)
      this.targetSets.push(t)
      // Keep the view's and one other size (a preview).
      while (this.targetSets.length > 2) this.targetSets.shift()!.dispose()
    } else {
      this.targetSets = [...this.targetSets.filter((s) => s !== t), t]
    }
    this.targets = t
    this.width = width
    this.height = height
    return t
  }

  private disposeTargets(): void {
    for (const t of this.targetSets) t.dispose()
    this.targetSets = []
    this.targets = null
  }

  // --- helpers -----------------------------------------------------------------------

  private drawQuad(material: ShaderMaterial, output: WebGLRenderTarget | null): void {
    this.quad.material = material
    this.renderer.setRenderTarget(output)
    this.renderer.render(this.quadScene, this.quadCamera)
  }

  private clear(output: WebGLRenderTarget | null, r: number, g: number, b: number, a: number, depth = true): void {
    this.renderer.setRenderTarget(output)
    this.renderer.setClearColor(_color.setRGB(r, g, b), a)
    this.renderer.clear(true, depth, false)
  }

  private setMaterial(mesh: Mesh, material: Material): void {
    if (mesh.material === material) return
    this.swapped.push([mesh, mesh.material])
    mesh.material = material
  }

  private restoreMaterials(): void {
    for (let i = this.swapped.length - 1; i >= 0; i--) {
      const [mesh, material] = this.swapped[i]!
      mesh.material = material
    }
    this.swapped.length = 0
  }

  /** Inside a layer's own buffer additive materials add light without covering anything (their alpha is left out). */
  private keepAlpha(objects: readonly Object3D[]): void {
    for (const object of objects) {
      for (const m of materialsOf(object)) {
        if (m.blending !== AdditiveBlending) continue
        this.blendSaved.push([m, m.blending, m.blendSrc, m.blendDst, m.blendSrcAlpha ?? 0, m.blendDstAlpha ?? 0, m.blendEquation, m.blendEquationAlpha ?? 0])
        m.blending = CustomBlending
        m.blendEquation = AddEquation
        m.blendEquationAlpha = AddEquation
        m.blendSrc = m.premultipliedAlpha ? OneFactor : SrcAlphaFactor
        m.blendDst = OneFactor
        m.blendSrcAlpha = ZeroFactor
        m.blendDstAlpha = OneFactor
      }
    }
  }

  private restoreBlending(): void {
    for (let i = this.blendSaved.length - 1; i >= 0; i--) {
      const [m, blending, src, dst, srcA, dstA, eq, eqA] = this.blendSaved[i]!
      m.blending = blending
      m.blendSrc = src as BlendingSrcFactor
      m.blendDst = dst as BlendingDstFactor
      m.blendSrcAlpha = srcA as BlendingSrcFactor
      m.blendDstAlpha = dstA as BlendingDstFactor
      m.blendEquation = eq as typeof m.blendEquation
      m.blendEquationAlpha = eqA as typeof m.blendEquation
    }
    this.blendSaved.length = 0
  }

  /** A layer's tint taken by its sprites' own materials (plain layers). */
  private tintMaterials(objects: readonly Object3D[], hex: string): void {
    const [r, g, b] = hexToLinear(hex)
    const seen = new Set<Material>()
    for (const object of objects) {
      for (const m of materialsOf(object)) {
        const c = (m as { color?: Color }).color
        if (!c || seen.has(m)) continue
        seen.add(m)
        this.colorSaved.push([m as Material & { color: Color }, c.r, c.g, c.b])
        c.setRGB(c.r * r, c.g * g, c.b * b)
      }
    }
  }

  private restoreTint(): void {
    for (const [m, r, g, b] of this.colorSaved) m.color.setRGB(r, g, b)
    this.colorSaved.length = 0
  }

  /** World rectangle a camera sees on the z = 0 plane. */
  private viewRect(camera: AnyCamera, out: Rect): Rect {
    out.minX = Infinity
    out.minY = Infinity
    out.maxX = -Infinity
    out.maxY = -Infinity
    for (const x of [-1, 1]) {
      for (const y of [-1, 1]) {
        _v.set(x, y, -1).unproject(camera)
        _w.set(x, y, 1).unproject(camera)
        const dz = _v.z - _w.z
        const t = Math.abs(dz) > 1e-9 ? _v.z / dz : 0
        const px = _v.x + (_w.x - _v.x) * t
        const py = _v.y + (_w.y - _v.y) * t
        out.minX = Math.min(out.minX, px)
        out.minY = Math.min(out.minY, py)
        out.maxX = Math.max(out.maxX, px)
        out.maxY = Math.max(out.maxY, py)
      }
    }
    return out
  }

  /** World units per device pixel of the camera on the z = 0 plane. */
  private unitsPerPixel(camera: AnyCamera): number {
    if ((camera as OrthographicCamera).isOrthographicCamera) {
      const c = camera as OrthographicCamera
      return (c.top - c.bottom) / Math.max(1e-6, c.zoom) / Math.max(1, this.height)
    }
    const rect = this.viewRect(camera, { minX: 0, minY: 0, maxX: 0, maxY: 0 })
    return (rect.maxY - rect.minY) / Math.max(1, this.height)
  }

  /** Shift (offset + drift) of a layer, wrapped into its repeat period when it repeats. */
  private shiftOf(layer: Layer2D, period: [number, number] | null): [number, number] {
    const d = this.drift.get(layer.id) ?? [0, 0]
    let x = layer.offset[0] + d[0]
    let y = layer.offset[1] + d[1]
    if (period && (layer.repeat === 'x' || layer.repeat === 'both')) x = wrapShift(x, period[0])
    if (period && (layer.repeat === 'y' || layer.repeat === 'both')) y = wrapShift(y, period[1])
    return [x, y]
  }

  private layerCamera(index: number, base: AnyCamera, layer: Layer2D, period: [number, number] | null, step: number): AnyCamera {
    let camera = this.cameras[index]
    if (!camera || camera.type !== base.type) {
      camera = (base as OrthographicCamera).isOrthographicCamera ? new OrthographicCamera() : new PerspectiveCamera()
      this.cameras[index] = camera
    }
    camera.copy(base as never, false)
    base.matrixWorld.decompose(camera.position, camera.quaternion, camera.scale)
    const origin = this.sceneInfo?.origin ?? [0, 0]
    const [x, y] = layerCameraPosition({
      camera: [camera.position.x, camera.position.y],
      origin,
      parallax: layer.parallax,
      shift: this.shiftOf(layer, period),
      preview: this.previewParallax,
    })
    camera.position.x = snapPosition(x, step)
    camera.position.y = snapPosition(y, step)
    camera.updateMatrixWorld(true)
    return camera
  }

  /** Renders the visible part of the scene with a camera, once per tile. */
  private render(cam: AnyCamera, tiles: readonly [number, number][], target: WebGLRenderTarget | null): void {
    const renderer = this.renderer
    renderer.setRenderTarget(target)
    const baseX = cam.position.x
    const baseY = cam.position.y
    for (const [ox, oy] of tiles) {
      cam.position.set(baseX - ox, baseY - oy, cam.position.z)
      cam.updateMatrixWorld(true)
      renderer.render(this.scene, cam)
      this.renders++
      if (!this.shadowsDone) {
        // Shadow maps (if any) are drawn once a frame, not once a layer.
        this.shadowsDone = true
        renderer.shadowMap.autoUpdate = false
        renderer.shadowMap.needsUpdate = false
      }
    }
    cam.position.set(baseX, baseY, cam.position.z)
    cam.updateMatrixWorld(true)
  }

  /** Sprites with per-sprite effects draw through the compositor's materials; in lit layers lit sprites draw unlit (2D light shades them). */
  private swapColorMaterials(group: readonly Object3D[], lit: boolean): void {
    for (const object of group) {
      const view = object.userData.spriteView as SpriteView | undefined
      if (!view?.sheet) continue
      const component = view.component as LayeredSprite
      if (needsFxMaterial(component)) {
        let fx = this.fx.get(view)
        if (!fx) {
          fx = new FxMaterial(view.sheet.texture, view.sheet.sheet.filter === 'pixel')
          this.fx.set(view, fx)
        }
        fx.update(view.sheet.texture, component)
        // Color cycles of the sprite (render/color-cycle.ts).
        bindColorCycles(fx.material, view.cycling ? view.colorCycles : null)
        this.setMaterial(object as Mesh, fx.material)
      } else if (lit && component.lit) {
        const unlit = view.unlitMaterial()
        if (unlit) this.setMaterial(object as Mesh, unlit)
      }
    }
  }

  /** The plain sprites of a group whose picture meets a glowing one's (those behind it change nothing: they draw first). */
  private coveringGlows(group: readonly Object3D[], glowing: readonly Object3D[]): Object3D[] {
    const box = (object: Object3D, into: Box3) => into.copy((object as Mesh).geometry.boundingBox!).applyMatrix4(object.matrixWorld)
    const lit = glowing.map((object) => box(object, new Box3()))
    return group.filter((object) => {
      const view = object.userData.spriteView as SpriteView | undefined
      const component = view?.sheet ? (view.component as LayeredSprite) : null
      if (!component || !(object as Mesh).geometry?.boundingBox || (component.glow && component.glow.halo > 0) || (component.mix ?? 'normal') !== 'normal') return false
      const at = box(object, _meshBox)
      return lit.some((b) => at.min.x < b.max.x && at.max.x > b.min.x && at.min.y < b.max.y && at.max.y > b.min.y)
    })
  }

  /** Glowing sprites of a group into the glow buffer (their halo and coverage); whether any glowed. */
  private drawGlows(group: readonly Object3D[], cam: AnyCamera, tiles: readonly [number, number][]): boolean {
    const glowing: Object3D[] = []
    for (const object of group) {
      const view = object.userData.spriteView as SpriteView | undefined
      const glow = view?.sheet ? (view.component as LayeredSprite).glow : undefined
      if (view?.sheet && glow && glow.halo > 0) glowing.push(object)
    }
    if (!glowing.length) return false
    const glowTarget = this.mirroring ? this.targets!.mirrorGlow : this.targets!.glow
    if (!this.glowStarted) {
      this.clear(glowTarget, 0, 0, 0, 0, false)
      this.glowStarted = true
    }
    for (const object of glowing) {
      const view = object.userData.spriteView as SpriteView
      this.setMaterial(object as Mesh, this.glows.get(view.sheet!.texture, (view.component as LayeredSprite).glow!.halo, view))
      object.visible = true
    }
    // Sprites over a glowing one draw too (in their usual order), taking its glow away where they cover it.
    const covering = this.coveringGlows(group, glowing)
    for (const object of covering) {
      this.setMaterial(object as Mesh, this.glows.cover((object.userData.spriteView as SpriteView).sheet!.texture))
      object.visible = true
    }
    this.render(cam, tiles, glowTarget)
    this.restoreMaterials()
    for (const object of glowing) object.visible = false
    for (const object of covering) object.visible = false
    return true
  }

  // --- drawing -----------------------------------------------------------------------

  draw(camera: Camera, clearColor: Color, options: Flat2DDrawOptions = {}): void {
    const renderer = this.renderer
    const base = camera as AnyCamera
    this.beforeDraw?.()
    const info = this.sceneInfo
    const layers = this.live
    if (!info || !layers.length) return
    const output = options.output ?? null
    if (output) _size.set(output.width, output.height)
    else renderer.getDrawingBufferSize(_size)
    const T = this.useTargets(Math.max(1, Math.round(_size.x)), Math.max(1, Math.round(_size.y)))
    const savedClear = renderer.getClearColor(new Color())
    const savedAlpha = renderer.getClearAlpha()
    const savedAutoClear = renderer.autoClear
    const savedShadowAuto = renderer.shadowMap.autoUpdate
    const savedShadowNeeds = renderer.shadowMap.needsUpdate
    const savedMatrixAuto = this.scene.matrixWorldAutoUpdate
    renderer.autoClear = false
    this.renders = 0
    this.shadowsDone = false
    this.glowStarted = false
    this.mirroring = false
    const dt = this.lastTime < 0 ? 0 : Math.max(0, Math.min(0.1, this.time - this.lastTime))
    this.lastTime = this.time
    const solo = this.solo
    const env = this.environment
    /** Light values are 2D units (1 = as drawn). */
    const units2d = !!env?.light2d

    // Extras (shadows, outlines, stacked images) follow their sprites; world matrices once a frame.
    // Views first: syncing adds and removes children, which must not happen during the walk.
    const views = this.views
    views.length = 0
    this.scene.traverse((object) => {
      const view = object.userData.spriteView as SpriteView | undefined
      if (view && !object.userData.layers2dFx) views.push(view)
      this.cast.see(object)
    })
    for (const view of views) this.extras.sync(view, dt)
    views.length = 0
    this.extras.sweep()
    this.scene.updateMatrixWorld()
    base.updateMatrixWorld()
    this.scene.matrixWorldAutoUpdate = false
    // Light-following sprite shadows (cast-shadows.ts); walls hide lights when the scene's shadows are on.
    const shadowSettings = sceneShadows(env)
    // Nothing is made for it in frames without such shadows (only what is left over is cleared).
    this.cast.update(
      this.cast.casting
        ? {
            units2d,
            ambient: hexToLinear(env?.ambientColor ?? '#ffffff'),
            ambientIntensity: env?.ambientIntensity ?? 0,
            ground: this.sceneInfo?.ground ?? 'side',
            time: this.time,
            reaches: shadowSettings && this.shadows2d ? this.reachesPastWalls : undefined,
          }
        : null,
    )

    // What is drawn, per layer.
    const index = new Map(layers.map((l, i) => [l.id, i]))
    const fallback = index.get(defaultLayerId(layers)) ?? 0
    const groups: Object3D[][] = layers.map(() => [])
    const lights: { light: Light; layer: number }[] = []
    const glowSprites: { view: SpriteView; layer: number }[] = []
    /** Tile maps with glowing tiles (torches, lava): their lights (tilemap/view.ts). */
    const tileLightSets: { object: Object3D; lights: TileLights; layer: number }[] = []
    const layerOf = (object: Object3D): number => {
      for (let o: Object3D | null = object; o; o = o.parent) {
        const id = o.userData.layer2d
        if (typeof id === 'string') return index.get(id) ?? fallback
      }
      return fallback
    }
    /** A sprite says it does not reflect in water: side-view water may need a picture without it. */
    let anyUnreflected = false
    if (shadowSettings) this.shadowsFor().begin()
    this.scene.traverseVisible((object) => {
      if ((object as Light).isLight) {
        // Places kept in the shaders (render/light-room.ts), not lights.
        if (object.userData.standIn) return
        lights.push({ light: object as Light, layer: layerOf(object) })
        return
      }
      const tileLights = object.userData.tileLights as TileLights | undefined
      if (tileLights) tileLightSets.push({ object, lights: tileLights, layer: layerOf(object) })
      if (shadowSettings && (object.userData.tilemapView || object.userData.spriteView)) this.shadowsFor().collect(object, layerOf(object))
      if (!isRenderable(object) || !object.layers.test(base.layers)) return
      const layer = layerOf(object)
      groups[layer]!.push(object)
      if (!anyUnreflected && unreflected(object)) anyUnreflected = true
      const view = object.userData.spriteView as SpriteView | undefined
      if (view?.sheet && (view.component as LayeredSprite).glow) glowSprites.push({ view, layer })
    })
    for (const group of groups) for (const object of group) object.visible = false
    // Water per layer (drawn over the picture once its layer is drawn).
    const waterOf = this.waterOf
    waterOf.clear()
    for (const list of this.waterLists.values()) list.length = 0
    if (this.water && solo === null && this.water.gather(this.scene)) {
      for (const body of this.water.bodies) {
        const i = layerOf(body.owner)
        let list = waterOf.get(i)
        if (!list) {
          list = this.waterLists.get(i)
          if (!list) this.waterLists.set(i, (list = []))
          waterOf.set(i, list)
        }
        list.push(body)
      }
    }
    let lightsScaled = false
    let stats: Flat2DStats = { layers: 0, objects: 0, lights: 0, litLayers: 0, offscreenLayers: 0, renders: 0 }
    try {

      // The camera of each layer this frame (tile 0), and what each layer holds.
      const step = this.unitsPerPixel(base)
      const ppu = info.pixelsPerUnit
      const pixel = ppu > 0 ? 1 / ppu : 0
      const cams: AnyCamera[] = []
      const tiles: [number, number][][] = []
      const rects: Rect[] = []
      const facts: LayerFacts[] = []
      layers.forEach((layer, i) => {
        const group = groups[i]!
        let content: Rect | null = null
        if (layer.repeat !== 'none' && group.length) {
          _box.makeEmpty()
          for (const object of group) {
            const geometry = (object as Mesh).geometry
            if (!geometry) continue
            if (!geometry.boundingBox) geometry.computeBoundingBox()
            _meshBox.copy(geometry.boundingBox!).applyMatrix4(object.matrixWorld)
            _box.union(_meshBox)
          }
          if (!_box.isEmpty()) content = { minX: _box.min.x, minY: _box.min.y, maxX: _box.max.x, maxY: _box.max.y }
        }
        const period: [number, number] | null =
          layer.repeat === 'none' ? null : layer.repeatSize ? [layer.repeatSize[0], layer.repeatSize[1]] : content ? [content.maxX - content.minX, content.maxY - content.minY] : null
        const cam = this.layerCamera(i, base, layer, period, step)
        cams[i] = cam
        // The world rectangle a layer sees: for repeats, fills and light only (plain layers skip it).
        const rect = layer.repeat !== 'none' || layer.fill || layer.light ? this.viewRect(cam, { minX: 0, minY: 0, maxX: 0, maxY: 0 }) : NO_RECT
        rects[i] = rect
        tiles[i] = layer.repeat !== 'none' && content && period ? repeatOffsets(content, rect, period, layer.repeat) : ONE_TILE
        let seeThrough = true
        let tintable = true
        for (const object of group) {
          const view = object.userData.spriteView as SpriteView | undefined
          if (!view || object.userData.layers2dFx || (view.sheet && needsFxMaterial(view.component as LayeredSprite))) tintable = false
          const m = (object as Mesh).material
          if (Array.isArray(m)) {
            for (const x of m) {
              if (!x.transparent || x.depthWrite) seeThrough = false
              if (!(x as { color?: Color }).color) tintable = false
            }
          } else if (m) {
            if (!m.transparent || m.depthWrite) seeThrough = false
            if (!(m as { color?: Color }).color) tintable = false
          }
        }
        const drawn = solo !== null ? layer.id === solo : layer.visible && layer.opacity > 0 && (group.length > 0 || !!layer.fill)
        // Water in view only: water elsewhere costs nothing (no split render, no pass).
        const water = drawn && !!waterOf.get(i)?.some((b) => this.water!.inView(b, cam))
        if (!water) waterOf.delete(i)
        facts[i] = { drawn, seeThrough, tintable, tiled: isTiled(tiles[i]!), depth: depthShown(layer, ppu > 0), water }
      })

      // three's own lighting (lit sprites and meshes) in the file's units while drawing.
      if (units2d) for (const { light } of lights) light.intensity *= THREE_UNITS
      lightsScaled = units2d

      // Lights of the frame (2D light) when a layer is lit.
      const anyLit = layers.some((l, i) => facts[i]!.drawn && l.light)
      const frameLights = anyLit ? this.frameLights(lights, glowSprites, layers, cams, tileLightSets) : []
      const ambient = anyLit ? this.ambient(lights, units2d) : new Vector3()
      // Shadows from things that block light (shadows2d.ts): the mask and each casting light's shadow map.
      if (shadowSettings && anyLit) {
        this.shadowsFor().prepare({
          renderer,
          scene: this.scene,
          layers,
          drawn: facts.map((f) => f.drawn),
          cams,
          rects,
          lights: frameLights,
          width: this.width,
          height: this.height,
          pixel: env?.light2d?.pixel === false ? 0 : pixel,
          quality: this.qualityOverride ?? this.qualityName,
          settings: shadowSettings,
        })
      } else if (this.shadows2d) this.shadows2d.ready = false

      // The picture: the canvas, or a target that behaves like it.
      const picture = solo === null && output ? T.picture : null
      if (solo === null) {
        renderer.setRenderTarget(picture)
        renderer.setClearColor(clearColor, 1)
        renderer.clear(true, true, true)
      }
      stats = { layers: 0, objects: 0, lights: frameLights.length, litLayers: 0, offscreenLayers: 0, renders: 0 }
      let glowUsed = false

      const steps: DrawStep[] = solo !== null ? layers.flatMap((l, i) => (l.id === solo ? [{ kind: 'pass' as const, layer: i }] : [])) : planLayers(layers, facts)
      if (solo === null) {
        for (const s of steps) {
          if (s.kind === 'direct') for (const li of s.layers) this.drawnApart.set(layers[li]!.id, false)
          else this.drawnApart.set(layers[s.layer]!.id, true)
        }
      }
      /** What a step draws of a layer: all of it, or what reflects (the picture side-view water mirrors). */
      const groupOf = (li: number): Object3D[] => (this.mirroring ? groups[li]!.filter((o) => !unreflected(o)) : groups[li]!)
      /** Draws a step onto `picture`; `water`: with the water of its layers. */
      const drawStep = (at: number, picture: WebGLRenderTarget | null, water = true): void => {
        const s = steps[at]!
        if (s.kind === 'direct') {
          // Plain layers: straight onto the picture, as without layers.
          const first = s.layers[0]!
          const cam = cams[first]!
          _v.copy(cam.position)
          const rank = new Map<Object3D, number>()
          const shifted: [Object3D, number, number][] = []
          s.layers.forEach((li, r) => {
            const group = groupOf(li)
            if (!this.mirroring) {
              stats.layers++
              stats.objects += group.length
            }
            const dx = _v.x - cams[li]!.position.x
            const dy = _v.y - cams[li]!.position.y
            for (const object of group) {
              object.visible = true
              if (s.layers.length > 1) rank.set(object, r)
              if (dx || dy) {
                object.matrixWorld.elements[12]! += dx
                object.matrixWorld.elements[13]! += dy
                shifted.push([object, dx, dy])
              }
            }
            this.swapColorMaterials(group, false)
            if (s.tint) this.tintMaterials(group, s.tint)
          })
          if (rank.size) renderer.setTransparentSort(((a: { object: Object3D }, b: { object: Object3D }) => (rank.get(a.object) ?? 0) - (rank.get(b.object) ?? 0) || standAwareSort(a as never, b as never)) as never)
          renderer.setRenderTarget(picture)
          renderer.clear(false, true, false)
          this.render(cam, tiles[first]!, picture)
          if (rank.size) renderer.setTransparentSort(standAwareSort as never)
          this.restoreTint()
          this.restoreMaterials()
          const all = s.layers.flatMap((li) => groupOf(li))
          for (const object of all) object.visible = false
          if (glowSprites.length) glowUsed = this.drawGlows(all, cam, tiles[first]!) || glowUsed
          for (const [object, dx, dy] of shifted) {
            object.matrixWorld.elements[12]! -= dx
            object.matrixWorld.elements[13]! -= dy
          }
          if (water) for (const li of s.layers) if (waterOf.has(li)) drawWater(at, li, picture)
          return
        }

        // A layer of its own: linear, premultiplied.
        const i = s.layer
        const layer = layers[i]!
        const group = groupOf(i)
        const cam = cams[i]!
        const rect = rects[i]!
        if (!this.mirroring) {
          stats.layers++
          stats.objects += group.length
        }
        // Only a fill (a wash, mist, clouds...) with a simple mix: straight onto the picture, no buffer of its own.
        if (layer.fill && group.length === 0 && !layer.light && !facts[i]!.depth && solo === null && this.simpleMaterials.has(mixIndex(layer.mix))) {
          this.drawFillDirect(layer, rect, pixel, picture, this.time + (this.ownTime.get(layer.id) ?? 0))
          return
        }
        if (!this.mirroring) stats.offscreenLayers++
        const layerTarget = T.layer
        this.clear(layerTarget, 0, 0, 0, 0)
        if (layer.fill) this.drawFill(layer.fill, rect, pixel, layerTarget, this.time + (this.ownTime.get(layer.id) ?? 0))
        // In a lit layer sprites are lit by 2D light; other objects (meshes, particles, effects) keep their own light and draw over them after.
        const lit = layer.light
        const sprites = lit ? group.filter((o) => o.userData.spriteView || o.userData.layers2dFx || o.userData.tileChunk) : group
        const others = lit ? group.filter((o) => !o.userData.spriteView && !o.userData.layers2dFx && !o.userData.tileChunk) : []
        if (sprites.length) {
          for (const object of sprites) object.visible = true
          this.swapColorMaterials(sprites, lit)
          this.keepAlpha(sprites)
          this.render(cam, tiles[i]!, layerTarget)
          this.restoreBlending()
          this.restoreMaterials()
          for (const object of sprites) object.visible = false
        }
        if (lit) {
          if (!this.mirroring) stats.litLayers++
          const maskTarget = T.mask
          this.clear(maskTarget, 0.5, 0.5, 1, 0)
          const masked: Object3D[] = []
          // Seen from above, standing art is tested for shadows at its feet (shadows2d.ts).
          const standing = !!this.shadows2d?.ready && this.sceneInfo?.ground === 'top' && shadowDepthLayer(layer)
          for (const object of sprites) {
            // Tilemap chunks: lit like pixel-art sprites, with their atlas's normal map (runtime/tilemap/view.ts).
            const tiles = object.userData.tileChunk as { map: import('three').Texture; normalMap: import('three').Texture | null } | undefined
            if (tiles) {
              this.setMaterial(object as Mesh, this.masks.get(tiles.map, tiles.normalMap, false, true))
              object.visible = true
              masked.push(object)
              continue
            }
            const fxKind = object.userData.layers2dFx
            if (fxKind === 'shadow' || fxKind === 'outline') continue
            const view = object.userData.spriteView as SpriteView | undefined
            if (!view?.sheet) continue
            const component = view.component as LayeredSprite
            const sheet = view.sheet
            const emissive = component.light === 'none' || !!component.glow
            const mode = component.normals ?? 'auto'
            const normal =
              mode === 'flat' ? null : mode === 'art' ? generatedNormalTexture(sheet.texture) : (sheet.normalTexture ?? (sheet.sheet.filter === 'pixel' ? generatedNormalTexture(sheet.texture) : null))
            this.setMaterial(object as Mesh, this.masks.get(sheet.texture, normal, emissive, sheet.sheet.filter === 'pixel', standing && standsUp(object, component)))
            object.visible = true
            masked.push(object)
          }
          if (masked.length) this.render(cam, tiles[i]!, maskTarget)
          this.restoreMaterials()
          for (const object of masked) object.visible = false
          this.drawLights(frameLights, ambient, rect, pixel, !!this.shadows2d?.ready && shadowDepthLayer(layer))
          const u = this.applyLightMaterial.uniforms
          u.tMask!.value = maskTarget.texture
          u.tLight!.value = T.light.texture
          this.drawQuad(this.applyLightMaterial, layerTarget)
          if (others.length) {
            for (const object of others) object.visible = true
            this.keepAlpha(others)
            this.render(cam, tiles[i]!, layerTarget)
            this.restoreBlending()
            for (const object of others) object.visible = false
          }
        }
        // Painted depth: haze onto the layer, then its blur (a smaller copy) is what is mixed.
        const shown = facts[i]!.depth ? this.depth.apply(layer, layerTarget, { unitsPerPixel: step, pixelArt: ppu > 0, width: T.width, height: T.height }) : layerTarget.texture
        if (solo !== null) {
          this.clear(output, 0, 0, 0, 0)
          this.soloMaterial.uniforms.tLayer!.value = shown
          this.drawQuad(this.soloMaterial, output)
          return
        }
        if (glowSprites.length) glowUsed = this.drawGlows(group, cam, tiles[i]!) || glowUsed
        this.composite(layer, shown, picture)
        if (water && waterOf.has(i)) drawWater(at, i, picture)
      }
      /**
       * A layer's water over the picture drawn so far. Side-view water mirrors that picture; when a
       * sprite in it does not reflect, the steps so far are drawn once more without such sprites.
       */
      const drawWater = (at: number, li: number, picture: WebGLRenderTarget | null): void => {
        const bodies = waterOf.get(li)!
        const cam = cams[li]!
        const apply = (glow: Texture | null, mirror: Texture | null) => {
          this.water!.apply(renderer, cam, picture, { bodies, glow, objects: groups[li]!, mirror })
          renderer.setRenderTarget(picture)
        }
        const layersOf = (s: DrawStep) => (s.kind === 'direct' ? s.layers : [s.layer])
        const again =
          anyUnreflected &&
          !this.mirroring &&
          steps.slice(0, at + 1).some((s) => layersOf(s).some((l) => (facts[l]!.tiled ? groups[l]!.some(unreflected) : this.water!.mirrorWithout(bodies, cam, groups[l]!, cams[l]!))))
        if (!again) return apply(this.glowStarted ? (this.mirroring ? T.mirrorGlow : T.glow).texture : null, null)
        const glowStarted = this.glowStarted
        const glowBefore = glowUsed
        this.mirroring = true
        this.glowStarted = false
        let glow: Texture | null
        try {
          renderer.setRenderTarget(T.mirror)
          renderer.setClearColor(clearColor, 1)
          renderer.clear(true, true, true)
          for (let i = 0; i <= at; i++) drawStep(i, T.mirror, i < at)
          glow = this.glowStarted ? T.mirrorGlow.texture : null
        } finally {
          this.mirroring = false
          this.glowStarted = glowStarted
          glowUsed = glowBefore
        }
        apply(glow, T.mirror.texture)
      }
      for (let at = 0; at < steps.length; at++) drawStep(at, picture)

      if (solo === null) {
        const look = env?.look
        // Halos of glowing sprites and the glow of bright light, around the art (never over it).
        const bright = look ? look.bloom * 1.2 : 0
        if (bright > 0 || glowUsed) this.drawBloom(picture, bright, glowUsed)
        // The look: exposure, grade, vignette, screen effects.
        const screen = env?.screen
        const screenOn = !!screen && (screen.scanlines > 0 || screen.aberration > 0 || screen.grain > 0 || screen.curvature > 0 || screen.colors >= 2)
        if (look || screenOn) this.drawScreen(picture, ppu, step)
        if (picture && output) {
          this.copyMaterial.uniforms.tSource!.value = picture.texture
          this.drawQuad(this.copyMaterial, output)
        }
      }

      // Effect and own halo materials of sprites that are gone.
      for (const [view, fx] of this.fx) {
        if (view.object.parent) continue
        fx.dispose()
        this.fx.delete(view)
      }
      this.glows.sweep()

    } finally {
      // Everything back as it was (also when something failed: objects never stay hidden).
      this.restoreTint()
      this.restoreBlending()
      this.restoreMaterials()
      renderer.setTransparentSort(standAwareSort as never)
      if (lightsScaled) for (const { light } of lights) light.intensity /= THREE_UNITS
      for (const group of groups) for (const object of group) object.visible = true
      this.scene.matrixWorldAutoUpdate = savedMatrixAuto
      renderer.autoClear = savedAutoClear
      renderer.shadowMap.autoUpdate = savedShadowAuto
      renderer.shadowMap.needsUpdate = savedShadowNeeds && !this.shadowsDone
      renderer.setClearColor(savedClear, savedAlpha)
      renderer.setRenderTarget(output)
    }
    stats.renders = this.renders
    if (solo === null) this.stats = stats
  }

  /** Shadows from 2D light, made the first time a scene turns them on. */
  private shadowsFor(): Shadows2D {
    return (this.shadows2d ??= new Shadows2D(this.lightMaterial))
  }

  /** Mixes a layer's own picture onto the picture below. */
  private composite(layer: Layer2D, layerTexture: Texture, picture: WebGLRenderTarget | null): void {
    const mode = mixIndex(layer.mix)
    const tint = hexToLinear(layer.tint)
    const simple = this.simpleMaterials.get(mode)
    if (simple) {
      const u = simple.uniforms
      u.tLayer!.value = layerTexture
      u.uOpacity!.value = layer.opacity
      ;(u.uTint!.value as Vector3).fromArray(tint)
      this.drawQuad(simple, picture)
      return
    }
    const backdrop = this.copyPicture(picture)
    const u = this.advancedMaterial.uniforms
    u.tBackdrop!.value = backdrop
    u.tLayer!.value = layerTexture
    u.uOpacity!.value = layer.opacity
    ;(u.uTint!.value as Vector3).fromArray(tint)
    u.uMode!.value = mode
    this.drawQuad(this.advancedMaterial, picture)
  }

  /** A copy of the picture drawn so far (display colors). */
  private copyPicture(picture: WebGLRenderTarget | null): FramebufferTexture {
    const texture = this.targets!.backdrop()
    this.renderer.setRenderTarget(picture)
    copyPictureTo(this.renderer, texture)
    return texture
  }

  /** The fill light: the scene's ambient light and ambient light objects, in 2D units. */
  private ambient(lights: readonly { light: Light; layer: number }[], units2d: boolean): Vector3 {
    const env = this.environment
    // Light objects were scaled to three's units for this frame when the file is in 2D units.
    const k = 1 / THREE_UNITS
    const out = new Vector3()
    if (env) out.fromArray(hexToLinear(env.ambientColor)).multiplyScalar(env.ambientIntensity * (units2d ? 1 : k))
    for (const { light, layer } of lights) {
      if (!(light as AmbientLight).isAmbientLight || !this.live[layer]?.visible || !(light.intensity > 0)) continue
      _color.copy(light.color).multiplyScalar(light.intensity * k)
      out.x += _color.r
      out.y += _color.g
      out.z += _color.b
    }
    return out
  }

  /** Lights of the frame (screen positions through their own layer's camera), in 2D units. */
  private frameLights(
    lights: readonly { light: Light; layer: number }[],
    glowSprites: readonly { view: SpriteView; layer: number }[],
    layers: readonly Layer2D[],
    cams: readonly AnyCamera[],
    tileLightSets: readonly { object: Object3D; lights: TileLights; layer: number }[] = [],
  ): FrameLight[] {
    // Light objects carry three's units this frame (scaled up when the file is in 2D units).
    const k = 1 / THREE_UNITS
    const out: FrameLight[] = []
    for (const { light, layer } of lights) {
      if ((light as AmbientLight).isAmbientLight || !layers[layer]?.visible || !(light.intensity > 0)) continue
      const extra = (light.userData.light2d ?? {}) as { softness?: number; flicker?: number; shadows?: boolean }
      const flicker = flickerAt(this.time, extra.flicker ?? 0, hashString(String(light.userData.entityId ?? light.uuid)))
      _color.copy(light.color).multiplyScalar(light.intensity * flicker * k)
      const entry: FrameLight = {
        kind: 0,
        screen: new Vector2(),
        radius: new Vector2(1, 1),
        color: new Vector3(_color.r, _color.g, _color.b),
        softness: extra.softness ?? 0.5,
        dir: new Vector2(0, -1),
        cone: new Vector2(0.7, 0.9),
        dir3: new Vector3(0, 0, 1),
        casts: extra.shadows !== false,
      }
      if ((light as DirectionalLight).isDirectionalLight) {
        const d = light as DirectionalLight
        _v.setFromMatrixPosition(d.matrixWorld)
        _w.setFromMatrixPosition(d.target.matrixWorld)
        entry.kind = 2
        entry.dir3.subVectors(_v, _w).normalize()
        if (entry.dir3.z < 0.05) entry.dir3.z = 0.05
        entry.dir3.normalize()
        out.push(entry)
        continue
      }
      const range = (light as PointLight).distance > 0 ? (light as PointLight).distance : 10
      entry.radius.set(range, range)
      _v.setFromMatrixPosition(light.matrixWorld).project(cams[layer]!)
      entry.screen.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5)
      if ((light as SpotLight).isSpotLight) {
        const s = light as SpotLight
        entry.kind = 1
        _w.set(0, -1, 0).transformDirection(light.matrixWorld)
        entry.dir.set(_w.x, _w.y)
        if (entry.dir.lengthSq() < 1e-8) entry.dir.set(0, -1)
        entry.dir.normalize()
        const inner = s.angle * (1 - (0.15 + 0.6 * entry.softness))
        entry.cone.set(Math.cos(s.angle), Math.cos(Math.max(0, inner)))
      }
      out.push(entry)
    }
    for (const { view, layer } of glowSprites) {
      const glow = (view.component as LayeredSprite).glow!
      if (!(glow.light > 0) || !layers[layer]?.visible) continue
      const mesh = view.object
      mesh.matrixWorld.decompose(_v, _q, _scale)
      const lin = glow.color === 'auto' ? displayToLinear(textureGlowColor(view.sheet!.texture)) : hexToLinear(glow.color)
      _color.set(view.component.color)
      const g = glow.light * view.component.opacity
      const entry: FrameLight = {
        kind: 0,
        screen: new Vector2(),
        radius: new Vector2(Math.abs(_scale.x) / 2 + glow.radius, Math.abs(_scale.y) / 2 + glow.radius),
        color: new Vector3(lin[0] * _color.r * g, lin[1] * _color.g * g, lin[2] * _color.b * g),
        softness: 0.85,
        dir: new Vector2(0, -1),
        cone: new Vector2(0, 0),
        dir3: new Vector3(0, 0, 1),
        casts: true,
      }
      _v.project(cams[layer]!)
      entry.screen.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5)
      out.push(entry)
    }
    // Glowing tiles: those near the view (the cap below keeps the nearest).
    for (const { object, lights: set, layer } of tileLightSets) {
      if (!layers[layer]?.visible || !(set.strength > 0)) continue
      const cam = cams[layer]!
      for (const point of set.points) {
        _v.set(point.x, point.y, 0).applyMatrix4(object.matrixWorld).project(cam)
        if (_v.x < -2 || _v.x > 2 || _v.y < -2 || _v.y > 2) continue
        const lin = hexToLinear(point.color)
        const g = point.intensity * set.strength * flickerAt(this.time, point.flicker, (point.x * 7.1 + point.y * 3.7) % 100)
        out.push({
          kind: 0,
          screen: new Vector2(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5),
          radius: new Vector2(point.range, point.range),
          color: new Vector3(lin[0] * g, lin[1] * g, lin[2] * g),
          softness: 0.6,
          dir: new Vector2(0, -1),
          cone: new Vector2(0.7, 0.9),
          dir3: new Vector3(0, 0, 1),
          casts: true,
        })
      }
    }
    return capLights(out, QUALITY_LIGHTS[this.qualityOverride ?? this.qualityName] ?? 32)
  }

  private drawFillDirect(layer: Layer2D, rect: Rect, pixel: number, picture: WebGLRenderTarget | null, time: number): void {
    const mode = mixIndex(layer.mix)
    let material = this.fillDirect.get(mode)
    if (!material) {
      const fill = this.fillMaterial
      const simple = this.simpleMaterials.get(mode)!
      material = quadMaterial(FILL_DIRECT_FRAGMENT, { ...UniformsUtils.clone(fill.uniforms), uOpacity: { value: 1 }, uTint: { value: new Vector3(1, 1, 1) }, uMode: { value: mode } }, fill.vertexShader)
      // The simple mix's own blending.
      material.blending = simple.blending
      material.blendEquation = simple.blendEquation
      material.blendEquationAlpha = simple.blendEquationAlpha
      material.blendSrc = simple.blendSrc
      material.blendDst = simple.blendDst
      material.blendSrcAlpha = simple.blendSrcAlpha
      material.blendDstAlpha = simple.blendDstAlpha
      material.transparent = simple.transparent
      this.fillDirect.set(mode, material)
    }
    const u = material.uniforms
    u.uOpacity!.value = layer.opacity
    ;(u.uTint!.value as Vector3).fromArray(hexToLinear(layer.tint))
    this.drawFill(layer.fill!, rect, pixel, picture, time, material)
  }

  private drawFill(fill: Fill, rect: Rect, pixel: number, output: WebGLRenderTarget | null, time: number, material: ShaderMaterial = this.fillMaterial): void {
    const u = material.uniforms
    u.uKind!.value = Math.max(0, FILL_KINDS.indexOf(fill.kind))
    ;(u.uRect!.value as Vector4).set(rect.minX, rect.minY, rect.maxX - rect.minX, rect.maxY - rect.minY)
    u.uPixel!.value = fill.pixelate ? pixel : 0
    u.uTime!.value = time
    ;(u.uColor!.value as Vector3).fromArray(displayRgb(fill.color))
    const colors = fill.colors ?? [fill.color, fill.color]
    const stops = u.uStops!.value as Vector3[]
    colors.slice(0, 5).forEach((hex, i) => stops[i]!.fromArray(displayRgb(hex)))
    u.uStopCount!.value = Math.min(5, colors.length)
    u.uAngle!.value = fill.angle
    u.uAmount!.value = fill.amount
    u.uScale!.value = fill.scale
    u.uHeight!.value = fill.height
    u.uThickness!.value = fill.thickness
    u.uSpeed!.value = fill.speed
    u.uSoft!.value = fill.softness
    u.uSeed!.value = fill.seed
    u.uAspect!.value = this.width / Math.max(1, this.height)
    ;(u.uResolution!.value as Vector2).set(this.width, this.height)
    this.drawQuad(material, output)
  }

  private drawLights(lights: FrameLight[], ambient: Vector3, rect: Rect, pixel: number, shadows = false): void {
    const settings = this.environment?.light2d
    const T = this.targets!
    const lightTarget = T.light
    this.clear(lightTarget, ambient.x, ambient.y, ambient.z, 1, false)
    const u = this.lightMaterial.uniforms
    u.tMask!.value = T.mask.texture
    ;(u.uResolution!.value as Vector2).set(this.width, this.height)
    const w = rect.maxX - rect.minX
    const h = rect.maxY - rect.minY
    ;(u.uRect!.value as Vector4).set(rect.minX, rect.minY, w, h)
    u.uPixel!.value = settings?.pixel === false ? 0 : pixel
    u.uBands!.value = settings?.bands ?? 0
    u.uShape!.value = settings?.shape ?? 1
    // Where it is on screen and what it covers; false when it is off screen.
    const place = (light: FrameLight): boolean => {
      ;(u.uColor!.value as Vector3).copy(light.color)
      u.uKind!.value = light.kind
      u.uSoft!.value = light.softness
      const bounds = u.uBounds!.value as Vector4
      if (light.kind === 2) {
        ;(u.uDir3!.value as Vector3).copy(light.dir3)
        bounds.set(-1, -1, 1, 1)
        return true
      }
      const px = rect.minX + light.screen.x * w
      const py = rect.minY + light.screen.y * h
      ;(u.uPos!.value as Vector2).set(px, py)
      ;(u.uRadius!.value as Vector2).copy(light.radius)
      ;(u.uDir!.value as Vector2).copy(light.dir)
      ;(u.uCone!.value as Vector2).copy(light.cone)
      u.uHeight!.value = Math.max(light.radius.x, light.radius.y) * LIGHT_HEIGHT + 0.25
      const x0 = ((px - light.radius.x - rect.minX) / w) * 2 - 1
      const x1 = ((px + light.radius.x - rect.minX) / w) * 2 - 1
      const y0 = ((py - light.radius.y - rect.minY) / h) * 2 - 1
      const y1 = ((py + light.radius.y - rect.minY) / h) * 2 - 1
      if (x1 < -1 || x0 > 1 || y1 < -1 || y0 > 1) return false
      bounds.set(Math.max(-1, x0), Math.max(-1, y0), Math.min(1, x1), Math.min(1, y1))
      return true
    }
    // Shadow darkness: while the buffer holds only the fill light, each casting light takes it out of its shadow.
    if (shadows) {
      const s2d = this.shadows2d!
      for (const light of lights) {
        const darken = s2d.darkenFor(light, ambient)
        if (darken <= 0 || !place(light)) continue
        s2d.setLight(light)
        s2d.darkenMaterial.uniforms.uDarken!.value = darken
        this.drawQuad(s2d.darkenMaterial, lightTarget)
      }
    }
    for (const light of lights) {
      if (!place(light)) continue
      const shadowed = shadows && this.shadows2d!.casts(light)
      if (shadowed) this.shadows2d!.setLight(light)
      this.drawQuad(shadowed ? this.shadows2d!.material : this.lightMaterial, lightTarget)
    }
  }

  /** Bloom of bright light and glowing sprites' halos, added onto the picture around the art. */
  private drawBloom(picture: WebGLRenderTarget | null, bright: number, glow: boolean): void {
    const T = this.targets!
    const levels = QUALITY_BLOOM[this.qualityOverride ?? this.qualityName] ?? 4
    const chain = T.bloom(levels)
    if (!glow) this.clear(T.glow, 0, 0, 0, 0, false)
    const p = this.prefilterMaterial.uniforms
    p.tPicture!.value = bright > 0 ? this.copyPicture(picture) : null
    p.tGlow!.value = T.glow.texture
    p.uBright!.value = bright
    p.uGlow!.value = glow ? 1 : 0
    this.drawQuad(this.prefilterMaterial, chain[0]!)
    const d = this.downMaterial.uniforms
    for (let i = 1; i < chain.length; i++) {
      const source = chain[i - 1]!
      d.tSource!.value = source.texture
      ;(d.uTexel!.value as Vector2).set(1 / source.width, 1 / source.height)
      this.drawQuad(this.downMaterial, chain[i]!)
    }
    const up = this.upMaterial.uniforms
    for (let i = chain.length - 1; i > 0; i--) {
      const source = chain[i]!
      up.tSource!.value = source.texture
      ;(up.uTexel!.value as Vector2).set(0.5 / source.width, 0.5 / source.height)
      this.drawQuad(this.upMaterial, chain[i - 1]!)
    }
    const a = this.bloomAddMaterial.uniforms
    a.tBloom!.value = chain[0]!.texture
    a.tGlow!.value = T.glow.texture
    a.tPicture!.value = p.tPicture!.value
    a.uBright!.value = bright
    a.uStrength!.value = 1
    this.drawQuad(this.bloomAddMaterial, picture)
  }

  /** The look onto the finished picture. */
  private drawScreen(picture: WebGLRenderTarget | null, ppu: number, step: number): void {
    const env = this.environment
    const look = env?.look
    const u = this.screenMaterial.uniforms
    u.tAcc!.value = this.copyPicture(picture)
    u.tBloom!.value = null
    u.uBloom!.value = 0
    ;(u.uResolution!.value as Vector2).set(this.width, this.height)
    const grade = look ? gradeParams(look) : null
    u.uExposure!.value = look?.exposure ?? 1
    ;(u.uWhiteBalance!.value as Vector3).fromArray(grade?.whiteBalance ?? [1, 1, 1])
    ;(u.uLift!.value as Vector3).fromArray(grade?.lift ?? [0, 0, 0])
    ;(u.uGamma!.value as Vector3).fromArray(grade?.gamma ?? [1, 1, 1])
    ;(u.uGain!.value as Vector3).fromArray(grade?.gain ?? [1, 1, 1])
    u.uContrast!.value = grade?.contrast ?? 0
    u.uSaturation!.value = grade?.saturation ?? 0
    u.uVignette!.value = look?.vignette ?? 0
    const screen = env?.screen
    u.uScanlines!.value = screen?.scanlines ?? 0
    u.uAberration!.value = screen?.aberration ?? 0
    u.uGrain!.value = screen?.grain ?? 0
    u.uCurvature!.value = screen?.curvature ?? 0
    u.uColors!.value = screen?.colors ?? 0
    u.uArtPixel!.value = ppu > 0 && step > 0 ? 1 / (step * ppu) : 1
    u.uTime!.value = this.time
    this.drawQuad(this.screenMaterial, picture)
  }

  /** The GPU context came back: targets are rebuilt on the next frame. */
  contextRestored(): void {
    this.disposeTargets()
    this.depth.reset()
  }

  dispose(): void {
    this.disposeTargets()
    this.depth.dispose()
    for (const fx of this.fx.values()) fx.dispose()
    this.fx.clear()
    this.extras.dispose()
    this.cast.dispose()
    this.shadows2d?.dispose()
    this.shadows2d = null
    this.masks.dispose()
    this.glows.dispose()
    const materials = [
      this.fillMaterial,
      this.lightMaterial,
      this.applyLightMaterial,
      this.advancedMaterial,
      this.screenMaterial,
      this.prefilterMaterial,
      this.downMaterial,
      this.upMaterial,
      this.bloomAddMaterial,
      this.soloMaterial,
      this.copyMaterial,
      ...this.simpleMaterials.values(),
      ...this.fillDirect.values(),
    ]
    for (const m of materials) m.dispose()
    this.quad.geometry.dispose()
  }
}

/** A sprite stands up out of the ground (not a rug or path lying flat: `sort: "flat"`, or below z = -0.25 without a sort). */
function standsUp(object: Object3D, component: { sort?: string }): boolean {
  if (component.sort === 'flat') return false
  if (component.sort) return true
  return object.matrixWorld.elements[14]! >= -0.25
}

/** "#rrggbb" to display RGB 0..1. */
function displayRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = Number.parseInt(h, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function displayToLinear(c: readonly [number, number, number]): [number, number, number] {
  return c.map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))) as [number, number, number]
}
