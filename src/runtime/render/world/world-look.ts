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
  FogExp2,
  Object3D,
  Vector3,
  Vector4,
  type Camera,
  type Scene,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import {
  computeSkyTable,
  fogColorsFor,
  horizonColor,
  hexToLinear,
  MOON_COLOR,
  MOON_LIGHT,
  moonDirectionFor,
  skyRadiance,
  type SkyTable,
} from '@shared/look/atmosphere'
import { DEFAULT_QUALITY, defaultSky, type Fog, type Look, type Quality, type Sky } from '@shared/look/schema'
import { sunDirectionForTime, type Vec3 } from '@shared/look/sun'
import type { Environment, SceneMode } from '@shared/scene'
import { ENVIRONMENT_INTENSITY } from '../look'
import { fogDensityFor, groundFogFor, worldFogUniforms } from './fog'
import { PostStack, type PostRenderOptions } from './post'
import { CASCADE_SCENE_RADIUS, QUALITY, type QualitySettings } from './settings'
import { SkyDome, type SkyMode } from './sky'
import { SkyImages } from './sky-images'

export interface WorldLookOptions {
  /** URL of a project file (sky images). */
  url(path: string): string
  /** Something loaded (a sky image): render again. */
  onChange(): void
  onError?(message: string): void
  /** Render layer of the sky (the editor keeps it apart from outline passes). Default 0. */
  skyLayer?: number
}

interface SavedLight {
  light: DirectionalLight
  color: Color
  intensity: number
  target: Vector3
  visible: boolean
}

const _v = new Vector3()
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

export class WorldLook {
  readonly sky: SkyDome
  readonly post = new PostStack()
  private readonly images: SkyImages
  private readonly fog = new FogExp2(0xffffff, 0)
  private sunLight: SunLight | null = null
  private environment: Environment | null = null
  private mode: SceneMode = '3d'
  private skySettings: Sky = defaultSky()
  private fogSettings: Fog | null = null
  private lookSettings: Look | null = null
  private qualityName: Quality = DEFAULT_QUALITY
  private qualityOverride: Quality | null = null
  private table: SkyTable | null = null
  private tableKey = ''
  private captureKey = ''
  private lastCapture = -Infinity
  private envTexture: Texture | null = null
  private legacyEnvironment: Texture | null = null
  private saved: SavedLight | null = null
  private savedCameraLayers = -1
  /** The sun direction (toward the sun) used this frame. */
  readonly sunDirection = new Vector3(0, 1, 0)
  /** True when the sun's shadows follow the camera this frame (the editor then re-renders shadow maps on camera moves). */
  shadowsFollowCamera = false
  /** Minimum seconds between environment captures while the sun keeps moving (the game; the editor captures every change). */
  captureInterval = 0

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly options: WorldLookOptions,
  ) {
    this.sky = new SkyDome()
    this.sky.mesh.layers.set(options.skyLayer ?? 0)
    this.sky.mesh.visible = false
    scene.add(this.sky.mesh)
    this.images = new SkyImages(options.url, () => {
      this.captureKey = ''
      options.onChange()
    }, options.onError)
  }

  /** The studio environment used by scenes without a sky. */
  setLegacyEnvironment(texture: Texture | null): void {
    this.legacyEnvironment = texture
    if (!this.active) this.scene.environment = texture
  }

  /** The scene shows a sky, fog or look (3D only). */
  get active(): boolean {
    const env = this.environment
    return !!env && this.mode === '3d' && !!(env.sky || env.fog || env.look)
  }

  /** The picture goes through the post stack. */
  get usesPost(): boolean {
    return this.active && !!this.environment?.look
  }

  get quality(): Quality {
    return this.qualityOverride ?? this.qualityName
  }

  get qualitySettings(): QualitySettings {
    return QUALITY[this.quality]
  }

  /** Overrides the scene's quality (game code, or the editor's own choice); null uses the scene's. */
  setQuality(quality: Quality | null): void {
    this.qualityOverride = quality
    this.captureKey = ''
    if (this.lookSettings) this.post.configure(this.lookSettings, this.qualitySettings)
  }

  setEnvironment(environment: Environment, mode: SceneMode): void {
    this.environment = environment
    this.mode = mode
    this.qualityName = environment.quality ?? DEFAULT_QUALITY
    this.skySettings = environment.sky ?? defaultSky()
    this.fogSettings = environment.fog ?? null
    this.lookSettings = environment.look ?? null
    if (this.lookSettings) this.post.configure(this.lookSettings, this.qualitySettings)
    this.captureKey = ''
    this.tableKey = ''
    if (!this.active) {
      this.sky.mesh.visible = false
      this.scene.fog = null
      this.scene.environment = this.legacyEnvironment
      this.scene.environmentIntensity = ENVIRONMENT_INTENSITY
    }
  }

  /** Game time passes: clouds drift, stars twinkle. */
  advance(seconds: number): void {
    if (this.active && this.environment?.sky) this.sky.advance(seconds, this.skySettings.cloudSpeed)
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
    if (!this.active) {
      this.sky.mesh.visible = false
      this.scene.fog = null
      if (this.mode === '3d' && sun && sun.castShadow && casterRadius > CASCADE_SCENE_RADIUS) this.useCascades(sun, null)
      else this.removeCascades()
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

    // The sun light shows the sky: tinted by the air; the moon at night.
    this.saved = null
    if (sun && procedural && table) {
      this.saved = { light: sun, color: sun.color.clone(), intensity: sun.intensity, target: sun.target.position.clone(), visible: sun.visible }
      if (table.sunStrength > 0.001 || table.moonStrength <= 0.001) {
        sun.color.multiply(_color.setRGB(table.sunColor[0], table.sunColor[1], table.sunColor[2]))
        sun.intensity *= table.sunStrength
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
    if (sun && sun.castShadow && casterRadius > CASCADE_SCENE_RADIUS) this.useCascades(sun, q)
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
    } else _ground.set(background.r, background.g, background.b).multiplyScalar(0.5)
    const top = new Color()
    const horizon = new Color()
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
    this.scene.environmentIntensity = skyOn ? sky.lighting : 1

    // The editor keeps the sky on its own layer; the camera sees it while drawing.
    const skyLayer = this.options.skyLayer ?? 0
    if (skyLayer !== 0 && !camera.layers.isEnabled(skyLayer)) {
      this.savedCameraLayers = camera.layers.mask
      camera.layers.enable(skyLayer)
    } else this.savedCameraLayers = -1
    this.cameraForLayers = camera
  }

  private cameraForLayers: Camera | null = null

  /** Draws the scene: through the post stack when there is a look, else directly into the current target. */
  draw(camera: Camera, clearColor: Color, options: PostRenderOptions = {}): void {
    const renderer = this.renderer
    if (this.usesPost) {
      this.post.render(renderer, this.scene, camera, clearColor, options)
      renderer.setRenderTarget(null)
      return
    }
    renderer.setRenderTarget(null)
    renderer.setClearColor(clearColor, 1)
    renderer.clear(true, true, true)
    renderer.render(this.scene, camera)
  }

  private previewPost: PostStack | null = null

  /**
   * Draws into a small target (mood previews). Post looks write sRGB values
   * into `linear`; plain looks render into `srgb` (an sRGB target). Returns the target used.
   */
  drawPreview(camera: Camera, clearColor: Color, linear: WebGLRenderTarget, srgb: WebGLRenderTarget): WebGLRenderTarget {
    const renderer = this.renderer
    if (this.usesPost) {
      const post = (this.previewPost ??= new PostStack())
      post.configure(this.lookSettings!, this.qualitySettings)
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

  private removeCascades(): void {
    if (this.sunLight?.parent) this.sunLight.removeFromParent()
  }

  /** The GPU context came back: rebuild what lives on it. */
  contextRestored(): void {
    this.sky.resetGpu()
    this.envTexture = null
    this.captureKey = ''
  }

  invalidateFile(path: string): void {
    this.images.invalidate(path)
  }

  dispose(): void {
    this.removeCascades()
    this.sunLight?.dispose()
    this.sky.dispose()
    this.post.dispose()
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

