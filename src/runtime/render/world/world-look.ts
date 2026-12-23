/**
 * WorldLook: how a 3D scene's `environment` becomes pixels, one
 * implementation for the game (GameRenderer) and the editor viewport.
 *
 * Per frame the host calls `beginFrame` (before rendering), renders with
 * `draw`, then `endFrame`. In between, the sun light shows what the sky
 * says (tinted by the air at the sun's height; the moon shines instead at
 * night), big worlds get cascaded sun shadows that follow the camera, the
 * fog and the environment light come from the same sky, and the picture
 * goes through the post stack when the scene has a `look`.
 *
 * Scenes without `sky`, `fog` and `look` (and every 2D scene) take the plain
 * path untouched: the background color, the studio environment, no fog and
 * a direct render, exactly as before this existed.
 */
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  FogExp2,
  Object3D,
  Vector2,
  Vector3,
  Vector4,
  type Camera,
  type Light,
  type Scene,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
  type DepthTexture,
  type Mesh,
} from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import {
  computeSkyTable,
  fogColorsFor,
  horizonColor,
  lightAdaptation,
  hexToLinear,
  MOON_COLOR,
  MOON_LIGHT,
  moonDirectionFor,
  skyRadiance,
  type SkyTable,
} from '@shared/look/atmosphere'
import { DEFAULT_QUALITY, defaultLook, defaultSky, type Fog, type Look, type PixelLook, type Quality, type Sky } from '@shared/look/schema'
import { sunDirectionForTime, type Vec3 } from '@shared/look/sun'
import type { Environment, SceneMode } from '@shared/scene'
import { ENVIRONMENT_INTENSITY } from '../look'
import { fogDensityFor, groundFogFor, worldFogUniforms } from './fog'
import { IndoorLight } from './indoor'
import { setPixelLight } from './pixel-light'
import { mipmapMeshesForPixels, restoreCrispTextures } from './pixel-textures'
import { roundFoliageForPixels } from './pixel-foliage'
import { ModelLods } from '../models/lod'
import { artPixelSize, pixelGrid, PostStack, type PostRenderOptions } from './post'

/** A scene with the pixel look but no look of its own: the plain picture, no glow, contact shadows or vignette. */
const PIXEL_ONLY_LOOK: Look = { ...defaultLook(), bloom: 0, ao: 0, vignette: 0 }
import { ScreenFilters } from './filters'
import { DistortionPass } from '../../effects/distortion'
import { WaterPass, unreflected } from '../../water/pass'
import { waterWind } from '../../water/wind'
import { CASCADE_SCENE_RADIUS, QUALITY, type QualitySettings } from './settings'
import { SkyDome, type SkyMode } from './sky'
import { SkyImages } from './sky-images'
import { setScatterQuality } from '../../terrain/quality'
import { sharedSurfaceUniforms } from '../surfaces/features'
import { Flat2DRenderer, type Flat2DScene } from '../layers2d'
import { frameProfile, GPU } from '../../perf/profile'
import { compileObjects, ProgramGate } from '../warmup'

export interface WorldLookOptions {
  /** URL of a project file (sky images). */
  url(path: string): string
  /** Something loaded (a sky image): render again. */
  onChange(): void
  onError?(message: string): void
  /** Render layer of the sky (the editor keeps it apart from outline passes). Default 0. */
  skyLayer?: number
  /** The frame's visible meshes (render/scan.ts): what indoor light's cover map is drawn from. */
  meshes?: () => readonly Mesh[]
  /** Whether the shaders in use have a place for a light the look adds by itself (render/light-room.ts); if not it is asked again next frame. */
  allows?: (light: Light) => boolean
}

interface SavedLight {
  light: DirectionalLight
  color: Color
  intensity: number
  target: Vector3
  visible: boolean
}

const _v = new Vector3()
const _fillSky = new Color()
const _fillGround = new Color()
const _white = new Color(1, 1, 1)
/** Moonlight's fill: cool blue. */
const _moonFill = new Color(0.62, 0.74, 1.15)
const smoothstep01 = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const _w = new Vector3()
const _color = new Color()
const _sun = new Vector3()
const _moon = new Vector3()
const _sunColor = new Vector3()
const _ground = new Vector3()
const _params = new Vector4()
const _base = new Vector3()
const _ray = new Vector3()
const _mie = new Vector3()
const _size2 = new Vector2()
const _cameraAt = new Vector3()
// Reused every frame (no garbage per frame).
const _top = new Color()
const _horizon = new Color()

export class WorldLook {
  /** This scene made color textures crisp for the pixel look (pixel-textures.ts). */
  private crispTextures = false
  readonly sky: SkyDome
  readonly post = new PostStack()
  /** The project's screen filters, drawn over the finished picture (see ./filters.ts). */
  readonly filters: ScreenFilters
  /** 2D scenes with layers are drawn by the layer compositor (see ../layers2d). */
  readonly flat2d: Flat2DRenderer
  /** Effects that bend the picture (heat haze, shockwaves): over the finished picture, before the filters (runtime/effects/distortion.ts). */
  readonly distortion = new DistortionPass()
  /** 2D water: reflections, waves, wobble (runtime/water). With 2D layers the compositor draws it after its layer. */
  readonly water = new WaterPass()
  private readonly images: SkyImages
  private readonly fog = new FogExp2(0xffffff, 0)
  private sunLight: SunLight | null = null
  private environment: Environment | null = null
  private mode: SceneMode = '3d'
  private skySettings: Sky = defaultSky()
  private fogSettings: Fog | null = null
  private lookSettings: Look | null = null
  /** 3D as pixel art (environment.pixels), 3D scenes only. */
  private pixelSettings: PixelLook | null = null

  /** The post stack's settings: the scene's look, or a neutral one when only the pixel look asks for the stack. */
  private configurePost(post: PostStack = this.post): void {
    const look = this.lookSettings ?? (this.pixelSettings ? PIXEL_ONLY_LOOK : null)
    if (look) post.configure(look, this.qualitySettings, this.pixelSettings, !this.lookSettings)
  }
  private qualityName: Quality = DEFAULT_QUALITY
  private qualityOverride: Quality | null = null
  private table: SkyTable | null = null
  private tableKey = ''
  private captureKey = ''
  private lastCapture = -Infinity
  private envTexture: Texture | null = null
  private legacyEnvironment: Texture | null = null
  private saved: SavedLight | null = null
  private savedStore: SavedLight | null = null
  private savedCameraLayers = -1
  /** The sun direction (toward the sun) used this frame. */
  readonly sunDirection = new Vector3(0, 1, 0)
  /** True when the sun's shadows follow the camera this frame (the editor then re-renders shadow maps on camera moves). */
  shadowsFollowCamera = false
  /**
   * Particle effects of the scene (runtime/effects): `lights` runs once the frame's lights are final
   * (the sun tinted, the moon at night); `pass` draws them after the scene in the post stack.
   */
  /** Lightning in storms (runtime/sound): extra exposure for a moment, 0 none. */
  flash = 0
  effects: { lights(look: WorldLook): void; pass: { compile?(renderer: WebGLRenderer, objects: readonly Object3D[], camera: Camera, scene: Scene): void; before(): void; after(renderer: WebGLRenderer, scene: Scene, camera: Camera, target: WebGLRenderTarget, depth: DepthTexture, quality: Quality, artPixels?: boolean): void } | null } | null = null
  /** Light from the sky this frame (linear; null without a sky): lit smoke takes it. */
  readonly skyLight = new Color()
  hasSkyLight = false
  /** How much the land's light is raised for a low sun this frame (see lightAdaptation); 1 by day and at night. */
  adaptation = 1
  private sunVeil = 1
  /** Shade fill (see updateShadeFill). */
  private readonly fill = (() => {
    const light = new HemisphereLight(0xffffff, 0xffffff, 0)
    light.name = 'Shade fill'
    light.layers.enableAll()
    return light
  })()
  private skyFill = 1
  /** Minimum seconds between environment captures while the sun keeps moving (the game; the editor captures every change). */
  captureInterval = 0
  /** Rooms and caves keep out the sky's light, lamps bounce (environment.indoor; see indoor.ts). */
  readonly indoor = new IndoorLight()
  /** Heavy models draw simpler versions far away (see models/lod.ts). */
  readonly lods = new ModelLods()

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly options: WorldLookOptions,
  ) {
    // The gate also gives lit materials the extras in use (extras.ts), whoever draws with this look.
    ProgramGate.of(renderer)
    this.sky = new SkyDome()
    this.flat2d = new Flat2DRenderer(renderer, scene)
    this.flat2d.water = this.water
    this.filters = new ScreenFilters(renderer)
    this.sky.mesh.layers.set(options.skyLayer ?? 0)
    this.sky.mesh.visible = false
    scene.add(this.sky.mesh)
    this.images = new SkyImages(options.url, () => {
      this.captureKey = ''
      options.onChange()
    }, options.onError)
  }

  /** The sky's picture is still on its way (the sky's shader depends on it). */
  get imagesLoading(): boolean {
    return this.active3d && !!this.environment?.sky && this.skySettings.kind === 'image' && this.images.get(this.skySettings.image)?.state === 'loading'
  }

  /** What is drawn once and kept (the sky's light, the indoor cover) is drawn again on the next frame. */
  forgetCaptures(): void {
    this.captureKey = ''
    this.lastCapture = -Infinity
    this.indoor.invalidate()
  }

  /** The studio environment used by scenes without a sky. */
  setLegacyEnvironment(texture: Texture | null): void {
    this.legacyEnvironment = texture
    if (!this.active3d) this.scene.environment = texture
  }

  /** The scene shows a sky, fog or look (3D only). */
  get active3d(): boolean {
    const env = this.environment
    return !!env && this.mode === '3d' && !!(env.sky || env.fog || env.look)
  }

  /** The scene has its own look: a 3D sky, fog or look, or 2D layers (the editor then draws its helpers on top). */
  get active(): boolean {
    return this.active3d || !!this.pixelSettings || this.flat2d.active
  }

  /** The picture goes through the post stack (or the 2D compositor). */
  get usesPost(): boolean {
    return (this.active3d && !!this.environment?.look) || !!this.pixelSettings || this.flat2d.active
  }

  /** A 2D scene's layers (with where parallax is measured from and its pixel art scale). */
  setLayers(info: Flat2DScene): void {
    this.flat2d.setScene(info)
    // Water areas move in the scene's whole art pixels (its pixel-perfect camera).
    this.water.pixelsPerUnit = info.pixelsPerUnit
  }

  get quality(): Quality {
    return this.qualityOverride ?? this.qualityName
  }

  /** Preserve game code's override, including an explicit choice equal to the scene default. */
  get explicitQuality(): Quality | null {
    return this.qualityOverride
  }

  get qualitySettings(): QualitySettings {
    return QUALITY[this.quality]
  }

  /** Overrides the scene's quality (game code, or the editor's own choice); null uses the scene's. */
  setQuality(quality: Quality | null): void {
    this.qualityOverride = quality
    this.flat2d.quality = quality
    setScatterQuality(this.quality)
    this.captureKey = ''
    this.configurePost()
    this.indoor.configure(this.mode === '3d' ? this.environment?.indoor : null, this.quality)
  }

  setEnvironment(environment: Environment, mode: SceneMode): void {
    this.environment = environment
    this.mode = mode
    this.qualityName = environment.quality ?? DEFAULT_QUALITY
    setScatterQuality(this.quality)
    this.skySettings = environment.sky ?? defaultSky()
    this.fogSettings = environment.fog ?? null
    this.lookSettings = environment.look ?? null
    this.pixelSettings = mode === '3d' ? environment.pixels ?? null : null
    this.configurePost()
    this.captureKey = ''
    this.tableKey = ''
    this.flat2d.setEnvironment(environment, mode)
    const wind = waterWind(environment.weather)
    this.water.wind = wind.wind
    this.water.windToward = wind.toward
    this.indoor.configure(mode === '3d' ? environment.indoor : null, this.quality)
    if (!this.active3d) {
      this.sky.mesh.visible = false
      this.scene.fog = null
      this.scene.environment = this.legacyEnvironment
      this.scene.environmentIntensity = ENVIRONMENT_INTENSITY
    }
  }

  /** Game time passes: clouds drift, stars twinkle. */
  advance(seconds: number): void {
    if (this.active3d && this.environment?.sky) this.sky.advance(seconds, this.skySettings.cloudSpeed)
    this.flat2d.advance(seconds)
  }

  /** Hour of day override from game code (`game.sky.timeOfDay`) is applied by turning the sun light; see GameRenderer. */
  sunDirectionAt(hours: number): Vec3 {
    return sunDirectionForTime(hours, this.skySettings.heading)
  }

  /**
   * Before rendering: lights, sky, fog and environment for this frame.
   * `sun` is the scene's sun light (null when it has none); `casterRadius`
   * the radius of everything that casts shadows (big worlds get cascades).
   */
  beginFrame(camera: Camera, sun: DirectionalLight | null, casterRadius: number, now = performance.now()): void {
    this.shadowsFollowCamera = false
    // Heavy models: the version each one's size on screen calls for (shadows use it too).
    if (this.mode === '3d' && this.options.meshes) this.lods.update(this.options.meshes(), camera, this.renderer.getDrawingBufferSize(_size2).y, this.quality)
    // Indoor light: the cover map when cover changed, then this scene's values for its draw (until endFrame).
    if (this.indoor.on && this.options.meshes) this.indoor.update(this.renderer, this.scene, this.options.meshes(), camera.getWorldPosition(_cameraAt), now)
    this.indoor.begin()
    // The pixel look's stepped light, on only while this scene draws (pixel-light.ts), and textures that
    // average into clean clusters at its low resolution instead of noise (pixel-textures.ts).
    const pixels = this.mode === '3d' ? this.pixelSettings : null
    if (pixels) {
      const size = this.renderer.getDrawingBufferSize(_size2)
      const grid = pixelGrid(size.x, size.y, pixels.height)
      const ortho = (camera as Camera & { isOrthographicCamera?: boolean }).isOrthographicCamera === true
      setPixelLight({ tones: pixels.shades, texture: pixels.texture ?? 0, pixelSize: artPixelSize(camera, size.y / grid.scale), ortho, round: pixels.round ?? 0, crisp: pixels.crisp ?? 0 })
      if (this.options.meshes) {
        const meshes = this.options.meshes()
        // Crisp color textures only with the look's crispness (new looks; saved looks keep their textures as they were).
        const crisp = (pixels.crisp ?? 0) > 0
        mipmapMeshesForPixels(meshes, crisp)
        if (crisp) this.crispTextures = true
        else if (this.crispTextures) {
          this.crispTextures = false
          restoreCrispTextures()
        }
        // Leaves lit as soft round shapes (pixel-foliage.ts).
        if ((pixels.round ?? 0) > 0) roundFoliageForPixels(meshes)
      }
    } else {
      setPixelLight(null)
      // Color textures read crisply only while the look is on (pixel-textures.ts); only the scene that
      // turned them crisp puts them back (previews drawn in the same page leave them be).
      if (this.crispTextures) {
        this.crispTextures = false
        restoreCrispTextures()
      }
    }
    if (!this.active3d) {
      this.sky.mesh.visible = false
      this.scene.fog = null
      if (this.mode === '3d' && this.wantsCascades(sun, casterRadius)) this.useCascades(sun, null)
      else this.removeCascades()
      this.hasSkyLight = false
      this.effects?.lights(this)
      return
    }
    const env = this.environment!
    const skyOn = !!env.sky
    const sky = this.skySettings
    const kind = skyOn ? sky.kind : 'color'

    // Sun direction: from the sun light, else the time of day.
    if (sun) {
      sun.updateWorldMatrix(true, false)
      sun.target.updateWorldMatrix(true, false)
      _v.setFromMatrixPosition(sun.matrixWorld)
      _w.setFromMatrixPosition(sun.target.matrixWorld)
      this.sunDirection.subVectors(_v, _w).normalize()
      if (this.sunDirection.lengthSq() === 0) this.sunDirection.set(0, 1, 0)
    } else {
      this.sunDirection.fromArray(sunDirectionForTime(sky.timeOfDay, sky.heading))
    }

    // Atmosphere (procedural skies; cached while the sun and haze stay put).
    const procedural = kind === 'procedural'
    const key = `${this.sunDirection.x.toFixed(4)},${this.sunDirection.y.toFixed(4)},${this.sunDirection.z.toFixed(4)},${sky.haze},${sky.brightness}`
    if (procedural && key !== this.tableKey) {
      this.tableKey = key
      this.table = computeSkyTable([this.sunDirection.x, this.sunDirection.y, this.sunDirection.z], { haze: sky.haze, brightness: sky.brightness })
    }
    const table = procedural ? this.table : null
    // The land's light follows the eye's adaptation (low suns): sun and sky fill, not the sky itself.
    this.adaptation = table ? lightAdaptation(table) : 1
    // Under a closed cloud cover the sun is spread across the sky: less direct light (no sharp glare on wet ground), more from all around.
    const overcast = skyOn && table ? smoothstep01(0.75, 1, sky.clouds) : 0
    this.sunVeil = 1 - 0.55 * overcast
    // At night the moonlit sky fills shadows a little more, so a moonlit landscape stays readable.
    this.skyFill = (1 + 0.3 * overcast) * (1 + 0.4 * (table?.night ?? 0))
    ;(sharedSurfaceUniforms.uSurfWeather!.value as Vector4).w = overcast

    // The sun light shows the sky: tinted by the air; the moon at night.
    this.saved = null
    if (sun && procedural && table) {
      const saved = (this.savedStore ??= { light: sun, color: new Color(), intensity: 0, target: new Vector3(), visible: true })
      saved.light = sun
      saved.color.copy(sun.color)
      saved.intensity = sun.intensity
      saved.target.copy(sun.target.position)
      saved.visible = sun.visible
      this.saved = saved
      if (table.sunStrength > 0.001 || table.moonStrength <= 0.001) {
        sun.color.multiply(_color.setRGB(table.sunColor[0], table.sunColor[1], table.sunColor[2]))
        sun.intensity *= table.sunStrength * this.adaptation * this.sunVeil
      } else {
        // Shine from the moon: aim the light's target so the light comes from the moon's direction.
        _moon.fromArray(table.moonDir)
        _v.setFromMatrixPosition(sun.matrixWorld).sub(_moon)
        sun.target.position.copy(sun.target.parent ? sun.target.parent.worldToLocal(_v) : _v)
        sun.target.updateMatrixWorld()
        sun.color.setRGB(MOON_COLOR[0], MOON_COLOR[1], MOON_COLOR[2])
        sun.intensity *= MOON_LIGHT * table.moonStrength
      }
    }

    // Shadow quality, and cascades for big worlds.
    const q = this.qualitySettings
    if (sun && sun.castShadow) {
      if (sun.shadow.mapSize.x !== q.shadowMapSize) {
        sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize)
        sun.shadow.map?.dispose()
        sun.shadow.map = null
      }
      sun.shadow.radius = q.shadowRadius
    }
    if (this.wantsCascades(sun, casterRadius)) this.useCascades(sun, q)
    else this.removeCascades()

    // Sky.
    const moonDir = table ? table.moonDir : moonDirectionFor([this.sunDirection.x, this.sunDirection.y, this.sunDirection.z])
    _moon.fromArray(moonDir)
    const background = _color.set(env.background)
    let mode: SkyMode = 'color'
    let imageTexture: Texture | null = null
    let imageHorizon: [number, number, number] | null = null
    if (kind === 'procedural') mode = 'procedural'
    else if (kind === 'image') {
      const image = this.images.get(sky.image)
      if (image?.state === 'ready' && image.texture) {
        mode = image.cube ? 'cube' : 'equirect'
        imageTexture = image.texture
        imageHorizon = image.horizon
      }
    }
    if (table) _sunColor.set(table.sunColor[0], table.sunColor[1], table.sunColor[2]).multiplyScalar(table.sunStrength).addScaledVector(_v.fromArray(MOON_COLOR), table.moonStrength * 0.04)
    else _sunColor.set(1, 1, 1)
    if (table) {
      // Straight down where nothing covers it: a soft, neutral ground tone a little darker than the horizon haze.
      const h = horizonColor(table)
      const y = 0.2126 * h[0] + 0.7152 * h[1] + 0.0722 * h[2]
      _ground.set(0.94, 0.92, 0.88).multiplyScalar(y * 0.42).addScaledVector(_v.set(h[0], h[1], h[2]), 0.06)
      // Sunlit land bounces warm light up (seen in the environment's lower half: fill on the shaded sides of things).
      const bounce = 0.05 * table.sunStrength * Math.max(0, table.sunDir[1]) * (1 + this.adaptation)
      _ground.x += table.sunColor[0] * bounce
      _ground.y += table.sunColor[1] * bounce * 0.9
      _ground.z += table.sunColor[2] * bounce * 0.75
    } else _ground.set(background.r, background.g, background.b).multiplyScalar(0.5)
    const top = _top.setRGB(1, 1, 1)
    const horizon = _horizon.setRGB(1, 1, 1)
    if (sky.style === 'stylized') {
      if (sky.top) top.set(sky.top)
      else if (table) top.setRGB(...skyRadiance(table, [0, 1, 0]))
      if (sky.horizon) horizon.set(sky.horizon)
      else if (table) horizon.setRGB(...horizonColor(table))
    }
    this.sky.update({
      mode,
      stylized: sky.style === 'stylized' && mode === 'procedural',
      table,
      sunColor: _sunColor,
      sunDirection: this.sunDirection,
      moonDirection: _moon,
      coverage: sky.clouds,
      cloudShade: sky.cloudShade,
      stars: sky.stars,
      brightness: sky.brightness,
      top,
      horizon,
      flat: background,
      image: imageTexture,
      imageRotation: (sky.rotation * Math.PI) / 180,
      ground: _ground,
    })
    this.sky.mesh.visible = true
    // Low suns: the blue sky fills shadows less saturated (warm-brown ground under it otherwise turns purple).
    this.sky.uniforms.uEnvSaturation!.value = 1 - 0.45 * Math.min(1, (this.adaptation - 1) / 1.6)

    // Fog: the horizon's colors, glowing toward the sun.
    const fog = this.fogSettings
    const density = fog ? fogDensityFor(fog.amount) : 0
    const [groundDensity, falloff] = fog ? groundFogFor(fog.ground, fog.height) : [0, 1]
    if (fog && (density > 0 || groundDensity > 0)) {
      if (fog.color !== 'auto') {
        _base.fromArray(hexToLinear(fog.color))
        _ray.set(0, 0, 0)
        _mie.set(0, 0, 0)
      } else if (table) {
        const colors = fogColorsFor(table)
        const representative = horizonColor(table)
        _base.fromArray(representative)
        _ray.fromArray(colors.rayleigh)
        _mie.fromArray(colors.mie)
        // Under heavy cloud the air glows less toward the sun and turns grayer.
        const cover = Math.pow(sky.clouds, 1.5)
        _ray.multiplyScalar(1 - cover * 0.85)
        _mie.multiplyScalar(1 - cover * 0.9)
        const lum = 0.2126 * _base.x + 0.7152 * _base.y + 0.0722 * _base.z
        _base.lerp(_v.set(lum, lum, lum).multiplyScalar(0.85), cover * 0.7)
      } else {
        if (imageHorizon) _base.fromArray(imageHorizon).multiplyScalar(sky.brightness)
        else _base.set(background.r, background.g, background.b)
        _ray.set(0, 0, 0)
        _mie.set(0, 0, 0)
      }
      this.fog.color.setRGB(_base.x, _base.y, _base.z)
      this.fog.density = density
      this.scene.fog = this.fog
      _params.set(groundDensity, falloff, 0, fog.start)
      worldFogUniforms.worldFogParams.value.copy(_params)
      worldFogUniforms.worldFogRayleigh.value.copy(_ray)
      worldFogUniforms.worldFogMie.value.copy(_mie)
      worldFogUniforms.worldFogSun.value.copy(this.sunDirection)
      // The clouds' shadows drift over the land (broken cloud with the sun up; not at low quality).
      const cover = skyOn && procedural && table ? sky.clouds : 0
      const strength = this.quality === 'low' || !table ? 0 : 0.55 * smoothstep01(0.06, 0.28, cover) * (1 - smoothstep01(0.82, 1, cover)) * Math.min(1, table.sunStrength * 3) * (1 - table.night)
      const offset = this.sky.uniforms.uCloudOffset!.value as { x: number; y: number }
      worldFogUniforms.worldCloudShadow.value.set(strength, offset.x, offset.y, 0.62 + (0.18 - 0.62) * cover)
      this.sky.setFog(groundDensity > 0, _params, _base, _ray, _mie)
    } else {
      this.scene.fog = null
      this.sky.setFog(false, _params.set(0, 1, 0, 0), _base.set(0, 0, 0), _ray.set(0, 0, 0), _mie.set(0, 0, 0))
    }

    // Environment light from the sky (captured again only when it changed).
    const capture = `${mode},${key},${sky.clouds},${sky.cloudShade},${sky.style},${sky.top},${sky.horizon},${env.background},${imageTexture?.id ?? ''},${sky.rotation},${q.envSize},${this.fog.density},${groundDensity}`
    if (capture !== this.captureKey && (now - this.lastCapture >= this.captureInterval * 1000 || !this.envTexture)) {
      this.captureKey = capture
      this.lastCapture = now
      this.envTexture = this.sky.captureEnvironment(this.renderer, q.envSize)
    }
    this.scene.environment = this.envTexture
    this.scene.environmentIntensity = (skyOn ? sky.lighting : 1) * this.adaptation * this.skyFill
    this.updateShadeFill(sun, table, skyOn ? sky.lighting : 0)

    // The editor keeps the sky on its own layer; the camera sees it while drawing.
    const skyLayer = this.options.skyLayer ?? 0
    if (skyLayer !== 0 && !camera.layers.isEnabled(skyLayer)) {
      this.savedCameraLayers = camera.layers.mask
      camera.layers.enable(skyLayer)
    } else this.savedCameraLayers = -1
    this.cameraForLayers = camera
    // Light from the sky for lit particles: overhead and horizon together, as strong as the sky lights objects.
    if (table) {
      const up = skyRadiance(table, [0, 1, 0])
      const h = horizonColor(table)
      this.skyLight.setRGB(up[0] * 0.5 + h[0] * 0.5, up[1] * 0.5 + h[1] * 0.5, up[2] * 0.5 + h[2] * 0.5).multiplyScalar((skyOn ? sky.lighting : 1) * this.adaptation)
      this.hasSkyLight = true
    } else if (this.scene.fog) {
      this.skyLight.copy(this.fog.color).multiplyScalar(0.8)
      this.hasSkyLight = true
    } else this.hasSkyLight = false
    this.effects?.lights(this)
  }

  private cameraForLayers: Camera | null = null

  /**
   * Draws the scene: through the post stack when there is a look, else directly into the current target;
   * then the screen filters over the finished picture (the same in the editor and the game).
   */
  draw(camera: Camera, clearColor: Color, options: PostRenderOptions = {}): void {
    this.drawPicture(camera, clearColor, options)
    // 2D water over the finished picture (2D scenes without layers; the compositor draws it per layer).
    if (this.mode === '2d' && !this.flat2d.active && this.water.gather(this.scene)) {
      frameProfile.beginGpu(GPU.post)
      this.water.apply(this.renderer, camera, options.output ?? null, { mirror: this.waterMirror(camera, clearColor, options.output ?? null) })
      frameProfile.endGpu()
      this.renderer.setRenderTarget(null)
    }
    // Bending effects (nothing while none is alive; timed with the effects), then the filters over what they bent.
    if (this.distortion.gather(this.scene)) {
      frameProfile.beginGpu(GPU.effects)
      this.distortion.apply(this.renderer, camera, options.output ?? null, { depth: this.usesPost && !this.flat2d.active ? this.post.sceneDepth : null })
      frameProfile.endGpu()
      this.renderer.setRenderTarget(null)
    }
    if (!this.filters.active) return
    frameProfile.beginGpu(GPU.post)
    this.filters.apply(options.output ?? null)
    frameProfile.endGpu()
    this.renderer.setRenderTarget(null)
  }

  /**
   * The picture without sprites that do not reflect (`reflect: false`), for side-view water to mirror
   * (2D scenes without layers); null when the water mirrors none.
   */
  private waterMirror(camera: Camera, clearColor: Color, output: WebGLRenderTarget | null): Texture | null {
    const without: Object3D[] = []
    this.scene.traverseVisible((object) => {
      if (unreflected(object)) without.push(object)
    })
    if (!without.length || !this.water.mirrorWithout(this.water.bodies, camera, without)) return null
    const renderer = this.renderer
    const size = output ? _size2.set(output.width, output.height) : renderer.getDrawingBufferSize(_size2)
    const target = this.water.mirrorTarget(Math.max(1, Math.floor(size.x)), Math.max(1, Math.floor(size.y)))
    // A mesh hidden on its own layer mask: what hangs under it still shows.
    const masks = without.map((o) => o.layers.mask)
    for (const o of without) o.layers.mask = 0
    try {
      renderer.setRenderTarget(target)
      renderer.setClearColor(clearColor, 1)
      renderer.clear(true, true, true)
      renderer.render(this.scene, camera)
    } finally {
      without.forEach((o, i) => (o.layers.mask = masks[i]!))
      renderer.setRenderTarget(output)
    }
    return target.texture
  }

  private drawPicture(camera: Camera, clearColor: Color, options: PostRenderOptions): void {
    const renderer = this.renderer
    if (this.flat2d.active) {
      frameProfile.beginGpu(GPU.scene)
      this.flat2d.draw(camera, clearColor, { output: options.output ?? null })
      frameProfile.endGpu()
      renderer.setRenderTarget(null)
      return
    }
    if (this.usesPost) {
      const pass = this.effects?.pass
      const quality = this.quality
      const withEffects: PostRenderOptions = pass && !options.output ? { ...options, beforeScene: () => pass.before(), afterScene: (target, depth) => pass.after(renderer, this.scene, camera, target, depth, quality, this.pixelSettings !== null) } : options
      this.post.flash = this.flash
      this.post.render(renderer, this.scene, camera, clearColor, withEffects)
      renderer.setRenderTarget(null)
      return
    }
    renderer.setRenderTarget(null)
    renderer.setClearColor(clearColor, 1)
    renderer.clear(true, true, true)
    frameProfile.beginGpu(GPU.scene)
    renderer.render(this.scene, camera)
    frameProfile.endGpu()
  }

  /**
   * Asks for the shaders `objects` need to be drawn this frame, shown or not (between `beginFrame` and
   * `endFrame`; warmup.ts): each into the target it is drawn into, with the lights it is drawn with.
   * `other`: 2D layers the other way than they are drawn now (LayerCompositor.compileTargets).
   */
  compile(objects: readonly Object3D[], camera: Camera, scene: Scene = this.scene, which: 'now' | 'other' = 'now'): void {
    const { renderer } = this
    const target = this.frameTarget()
    const pass = target && this.effects?.pass?.compile ? this.effects.pass : null
    const isEffect = (o: Object3D) => 'effectHeavy' in o.userData
    const size = renderer.getDrawingBufferSize(_size2)
    if (target === undefined) {
      for (const t of this.flat2d.compileTargets(objects, size.x, size.y, which)) {
        renderer.setRenderTarget(t.target)
        compileObjects(renderer, t.objects, camera, scene)
      }
      return
    }
    if (which === 'other') return
    renderer.setRenderTarget(target)
    compileObjects(renderer, pass ? objects.filter((o) => !isEffect(o)) : objects, camera, scene)
    // Effects are drawn after the scene, with none of its lights.
    pass?.compile?.(renderer, objects.filter(isEffect), camera, scene)
  }

  /**
   * Where `draw` puts the scene this frame (for compiling its shaders ahead of time, which depend on
   * the target): the post stack's HDR target, null for the screen; undefined when the frame draws
   * another way (2D layers).
   */
  frameTarget(): WebGLRenderTarget | null | undefined {
    if (this.flat2d.active) return undefined
    if (!this.usesPost) return null
    const size = this.renderer.getDrawingBufferSize(_size2)
    return this.post.sceneTargetFor(size.x, size.y)
  }

  private previewPost: PostStack | null = null

  /**
   * Draws into a small target (mood previews). Post looks write sRGB values
   * into `linear`; plain looks render into `srgb` (an sRGB target). Returns the target used.
   */
  drawPreview(camera: Camera, clearColor: Color, linear: WebGLRenderTarget, srgb: WebGLRenderTarget): WebGLRenderTarget {
    const renderer = this.renderer
    if ((this.active3d && this.environment?.look) || this.pixelSettings) {
      const post = (this.previewPost ??= new PostStack())
      this.configurePost(post)
      post.render(renderer, this.scene, camera, clearColor, { output: linear })
      return linear
    }
    renderer.setRenderTarget(srgb)
    renderer.setClearColor(clearColor, 1)
    renderer.clear(true, true, true)
    renderer.render(this.scene, camera)
    return srgb
  }

  /** After rendering: the sun light and the camera get their own values back. */
  endFrame(): void {
    this.indoor.end()
    setPixelLight(null)
    const saved = this.saved
    if (saved) {
      saved.light.color.copy(saved.color)
      saved.light.intensity = saved.intensity
      saved.light.target.position.copy(saved.target)
      saved.light.target.updateMatrixWorld()
      saved.light.visible = saved.visible
      this.saved = null
    }
    if (this.hiddenSun) {
      this.hiddenSun.visible = true
      this.hiddenSun = null
    }
    if (this.savedCameraLayers !== -1 && this.cameraForLayers) this.cameraForLayers.layers.mask = this.savedCameraLayers
    this.savedCameraLayers = -1
    this.cameraForLayers = null
  }

  private hiddenSun: DirectionalLight | null = null

  /** The lights the look itself adds to the scene now (the sun's cascades, the shade's fill). */
  get ownLights(): Light[] {
    return [this.sunLight, this.fill].filter((l): l is SunLight | HemisphereLight => l?.parent === this.scene)
  }

  /** Big worlds. Once on, also until the shaders have a place for the sun itself again. */
  private wantsCascades(sun: DirectionalLight | null, casterRadius: number): sun is DirectionalLight {
    if (!sun?.castShadow) return false
    return casterRadius > CASCADE_SCENE_RADIUS || (this.sunLight?.parent === this.scene && this.options.allows?.(sun) === false)
  }

  /** The sun that cascades stand in for this frame. */
  get replacedSun(): DirectionalLight | null {
    return this.hiddenSun
  }

  /** Big worlds: a cascaded sun light stands in for the sun this frame. */
  private useCascades(sun: DirectionalLight, quality: QualitySettings | null): void {
    const q = quality ?? QUALITY.medium
    let light = this.sunLight
    if (!light) {
      light = new SunLight()
      light.name = 'Sun cascades'
      light.castShadow = true
      this.sunLight = light
    }
    // Until the shaders for it are ready, the sun itself shines on (its shadows around the camera).
    if (light.parent !== this.scene && this.options.allows?.(light) === false) return
    if (light.parent !== this.scene) this.scene.add(light)
    // Direction: a SunLight shines from its position toward the origin.
    _v.setFromMatrixPosition(sun.matrixWorld)
    _w.setFromMatrixPosition(sun.target.matrixWorld)
    _sun.subVectors(_v, _w).normalize()
    light.position.copy(_sun)
    light.updateMatrixWorld()
    light.color.copy(sun.color)
    light.intensity = sun.intensity
    light.layers.mask = sun.layers.mask
    const shadow = light.shadow
    if (shadow.mapSize.x !== q.cascadeMapSize) {
      shadow.mapSize.set(q.cascadeMapSize, q.cascadeMapSize)
      shadow.map?.dispose()
      shadow.map = null
    }
    shadow.camera.far = q.cascadeDistance
    shadow.camera.near = 0.5
    shadow.radius = q.shadowRadius
    shadow.bias = -0.0003
    shadow.normalBias = 0.04 * (q.cascadeDistance / 140)
    light.visible = true
    // The cascades replace the sun this frame.
    if (sun.visible) {
      sun.visible = false
      this.hiddenSun = sun
    }
    this.shadowsFollowCamera = true
  }

/**
   * Shade a player can read: a soft light from all around (sky above, the sunlit land's bounce below)
   * that lifts what the sun does not reach (forest interiors, the far side of hills, night under
   * trees) to a floor: a share of the light on open ground, and never below a minimum seen through
   * the mood's exposure. It adds only what the sky's own light lacks, so sunlit ground keeps its
   * contrast. Cool moonlight at night. Only with a procedural sky (other scenes as before).
   */
  private updateShadeFill(sun: DirectionalLight | null, table: SkyTable | null, lighting: number): void {
    if (!table || lighting <= 0) {
      if (this.fill.parent) this.fill.removeFromParent()
      return
    }
    const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
    // Light on open flat ground from the sun (or the moon), as a multiple of albedo (three: irradiance / pi).
    let direct = 0
    if (sun) {
      const y = table.sunStrength > 0.001 || table.moonStrength <= 0.001 ? this.sunDirection.y : table.moonDir[1]
      direct = (sun.intensity * Math.max(0, y) * lum(sun.color.r, sun.color.g, sun.color.b)) / Math.PI
    }
    const envK = this.scene.environmentIntensity
    const up = skyRadiance(table, [0, 1, 0])
    const h = horizonColor(table)
    const skyUp = envK * (0.6 * lum(up[0], up[1], up[2]) + 0.4 * lum(h[0], h[1], h[2]))
    const skyDown = envK * lum(_ground.x, _ground.y, _ground.z)
    const ambient = this.environment ? (lum(...hexToLinear(this.environment.ambientColor)) * this.environment.ambientIntensity) / Math.PI : 0
    const exposure = this.lookSettings?.exposure ?? 1
    const lit = direct + skyUp + ambient
    // Shares of the open ground's light, and a minimum through the exposure (an albedo 0.18 surface at about 25% gray).
    const floorUp = Math.max(0.5 * lit, 0.34 / exposure)
    const floorDown = Math.max(0.3 * lit, 0.24 / exposure)
    const addUp = Math.max(0, floorUp - skyUp - ambient)
    const addDown = Math.max(0, floorDown - skyDown - ambient)
    if (addUp + addDown < 1e-4) {
      if (this.fill.parent) this.fill.removeFromParent()
      return
    }
    // Colors: the sky's (half way to white) above, warm sunlit land below; cool blue moonlight at night.
    const night = table.night
    const upL = Math.max(1e-4, lum(up[0], up[1], up[2]))
    _fillSky.setRGB(up[0] / upL, up[1] / upL, up[2] / upL).lerp(_white, 0.55).lerp(_moonFill, night)
    _fillSky.multiplyScalar(1 / Math.max(1e-4, lum(_fillSky.r, _fillSky.g, _fillSky.b)))
    const s = table.sunColor
    _fillGround.setRGB(0.5 + s[0] * 0.5, 0.48 + s[1] * 0.45, 0.42 + s[2] * 0.38).lerp(_moonFill, night)
    _fillGround.multiplyScalar(1 / Math.max(1e-4, lum(_fillGround.r, _fillGround.g, _fillGround.b)))
    this.fill.color.copy(_fillSky).multiplyScalar(addUp * Math.PI)
    this.fill.groundColor.copy(_fillGround).multiplyScalar(addDown * Math.PI)
    this.fill.intensity = 1
    if (this.fill.parent !== this.scene && this.options.allows?.(this.fill) !== false) this.scene.add(this.fill)
  }

  private removeCascades(): void {
    if (this.sunLight?.parent) this.sunLight.removeFromParent()
  }

  /** The GPU context came back: rebuild what lives on it. */
  contextRestored(): void {
    this.flat2d.contextRestored()
    this.filters.contextRestored()
    this.distortion.contextRestored()
    this.water.contextRestored()
    this.sky.resetGpu()
    this.indoor.contextRestored()
    this.envTexture = null
    this.captureKey = ''
  }

  invalidateFile(path: string): void {
    this.images.invalidate(path)
  }

  dispose(): void {
    this.indoor.dispose()
    this.removeCascades()
    this.fill.removeFromParent()
    this.flat2d.dispose()
    this.sunLight?.dispose()
    this.sky.dispose()
    this.post.dispose()
    this.filters.dispose()
    this.distortion.dispose()
    this.water.dispose()
    this.previewPost?.dispose()
    this.images.dispose()
    if (this.scene.fog === this.fog) this.scene.fog = null
  }
}

/** For hosts: the scene's sun among its directional lights (entity id preferred), visible ones in scene order. */
export function findSunLight(root: Object3D, preferredEntityId?: string): DirectionalLight | null {
  let first: DirectionalLight | null = null
  let preferred: DirectionalLight | null = null
  root.traverseVisible((object) => {
    const light = object as DirectionalLight
    if (!light.isDirectionalLight) return
    if (preferredEntityId && light.userData.entityId === preferredEntityId) preferred ??= light
    first ??= light
  })
  return preferred ?? first
}


/** findSunLight over the visible directional lights a scene walk already found (render/scan.ts), in scene order. */
export function sunAmong(lights: readonly DirectionalLight[], preferredEntityId?: string): DirectionalLight | null {
  if (preferredEntityId) for (const light of lights) if (light.userData.entityId === preferredEntityId) return light
  return lights[0] ?? null
}
