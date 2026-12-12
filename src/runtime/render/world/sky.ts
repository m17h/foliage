/**
 * The sky dome and the environment light it gives.
 *
 * `SkyDome` draws the sky behind everything (a full-screen triangle at the
 * far plane, drawn after opaque objects so covered pixels cost nothing) and
 * renders the same sky into a small cube map that PMREM filters into the
 * scene's environment (reflections and soft fill light). The capture runs
 * only when the sky changed (sun moved, settings, image loaded), into
 * reused targets, so a moving sun does not allocate or hitch.
 */
import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  CubeCamera,
  CubeTexture,
  DataTexture,
  HalfFloatType,
  LessEqualDepth,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  PMREMGenerator,
  RedFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLCubeRenderTarget,
  type Texture,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from 'three'
import { SKY_SAMPLES, type SkyTable } from '@shared/look/atmosphere'
import { fbmTile } from './noise'
import { skyFragment, skyVertex } from './sky-shader'

/** Render order of the sky among opaque objects: after all of them. */
export const SKY_RENDER_ORDER = 1e7

export type SkyMode = 'procedural' | 'equirect' | 'cube' | 'color'
const MODE_INDEX: Record<SkyMode, number> = { procedural: 0, equirect: 1, cube: 2, color: 3 }

let noiseTexture: DataTexture | null = null
function cloudNoise(): DataTexture {
  if (noiseTexture) return noiseTexture
  const size = 256
  const values = fbmTile(size, { cells: 4, octaves: 6, seed: 7, gain: 0.52 })
  const data = new Uint8Array(size * size)
  for (let i = 0; i < data.length; i++) data[i] = Math.round(values[i]! * 255)
  const texture = new DataTexture(data, size, size, RedFormat, UnsignedByteType)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  noiseTexture = texture
  return texture
}

const blackCube = new CubeTexture()

function fullScreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  return geometry
}

export interface SkyUniformInput {
  mode: SkyMode
  stylized: boolean
  table: SkyTable | null
  /** Sunlight color times strength (linear), for the disc and the clouds. */
  sunColor: Vector3
  sunDirection: Vector3
  moonDirection: Vector3
  coverage: number
  cloudShade: number
  stars: number
  brightness: number
  top: Color
  horizon: Color
  flat: Color
  image: Texture | null
  imageRotation: number
  ground: Vector3
}

export class SkyDome {
  readonly material: ShaderMaterial
  /** The sky the camera sees; add it to the scene. */
  readonly mesh: Mesh
  private readonly captureScene = new Scene()
  private readonly captureMesh: Mesh
  private cubeTarget: WebGLCubeRenderTarget | null = null
  private cubeCamera: CubeCamera | null = null
  private envTarget: WebGLRenderTarget | null = null
  private pmrem: PMREMGenerator | null = null
  private readonly cloudOffset = new Vector2()

  constructor() {
    const rayleigh = Array.from({ length: SKY_SAMPLES }, () => new Vector3())
    const mie = Array.from({ length: SKY_SAMPLES }, () => new Vector3())
    this.material = new ShaderMaterial({
      name: 'Sky',
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms: {
        uMode: { value: 0 },
        uStylized: { value: 0 },
        uEnvPass: { value: 0 },
        uEnvSaturation: { value: 1 },
        uRayleigh: { value: rayleigh },
        uMie: { value: mie },
        uBaseZenith: { value: new Vector3() },
        uBaseHorizon: { value: new Vector3() },
        uSunDir: { value: new Vector3(0, 1, 0) },
        uSunColor: { value: new Vector3(1, 1, 1) },
        uSunDisc: { value: 40 },
        uMoonDir: { value: new Vector3(0, 1, 0) },
        uMoonStrength: { value: 0 },
        uNight: { value: 0 },
        uGround: { value: new Vector3(0.05, 0.05, 0.05) },
        uTop: { value: new Vector3(0.1, 0.3, 1) },
        uHorizon: { value: new Vector3(0.6, 0.8, 1) },
        uCoverage: { value: 0.3 },
        uCloudShade: { value: 0.25 },
        uCloudOffset: { value: this.cloudOffset },
        uNoise: { value: null },
        uStars: { value: 1 },
        uTime: { value: 0 },
        uBrightness: { value: 1 },
        uFlat: { value: new Vector3() },
        uImage: { value: null },
        uCube: { value: blackCube },
        uImageRotation: { value: 0 },
        uFogDensity: { value: 0 },
        uFogParams: { value: new Vector4() },
        uFogBase: { value: new Vector3() },
        uFogRayleigh: { value: new Vector3() },
        uFogMie: { value: new Vector3() },
        uFogOn: { value: 0 },
      },
      depthWrite: false,
      depthTest: true,
      depthFunc: LessEqualDepth,
      fog: false,
      toneMapped: false,
    })
    const geometry = fullScreenTriangle()
    this.mesh = new Mesh(geometry, this.material)
    this.mesh.name = 'Sky'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = SKY_RENDER_ORDER
    this.mesh.matrixAutoUpdate = false
    this.captureMesh = new Mesh(geometry, this.material)
    this.captureMesh.frustumCulled = false
    this.captureScene.add(this.captureMesh)
  }

  get uniforms(): ShaderMaterial['uniforms'] {
    return this.material.uniforms
  }

  /** Sets everything the sky shows except the fog (see `setFog`). */
  update(input: SkyUniformInput): void {
    const u = this.material.uniforms
    u.uMode!.value = MODE_INDEX[input.mode]
    u.uStylized!.value = input.stylized ? 1 : 0
    const table = input.table
    if (table) {
      const rayleigh = u.uRayleigh!.value as Vector3[]
      const mie = u.uMie!.value as Vector3[]
      for (let i = 0; i < SKY_SAMPLES; i++) {
        rayleigh[i]!.fromArray(table.rayleigh, i * 3)
        mie[i]!.fromArray(table.mie, i * 3)
      }
      ;(u.uBaseZenith!.value as Vector3).fromArray(table.baseZenith)
      ;(u.uBaseHorizon!.value as Vector3).fromArray(table.baseHorizon)
      u.uNight!.value = table.night
      u.uMoonStrength!.value = table.moonStrength
    } else {
      u.uNight!.value = 0
      u.uMoonStrength!.value = 0
    }
    ;(u.uSunDir!.value as Vector3).copy(input.sunDirection)
    ;(u.uMoonDir!.value as Vector3).copy(input.moonDirection)
    ;(u.uSunColor!.value as Vector3).copy(input.sunColor)
    u.uCoverage!.value = input.coverage
    // Even games without a sky construct a dome. Only procedural clouds sample the noise tile.
    if (input.mode === 'procedural' && input.coverage > 0) u.uNoise!.value ??= cloudNoise()
    u.uCloudShade!.value = input.cloudShade
    u.uStars!.value = input.stars
    u.uBrightness!.value = input.brightness
    const top = u.uTop!.value as Vector3
    top.set(input.top.r, input.top.g, input.top.b)
    const horizon = u.uHorizon!.value as Vector3
    horizon.set(input.horizon.r, input.horizon.g, input.horizon.b)
    ;(u.uFlat!.value as Vector3).set(input.flat.r, input.flat.g, input.flat.b)
    ;(u.uGround!.value as Vector3).copy(input.ground)
    const image = input.image
    u.uImage!.value = input.mode === 'equirect' ? image : null
    u.uCube!.value = input.mode === 'cube' && image ? image : blackCube
    u.uImageRotation!.value = input.imageRotation
    this.material.uniformsNeedUpdate = true
  }

  /** Ground fog on the horizon, with the world fog's numbers. */
  setFog(on: boolean, params: Vector4, base: Vector3, rayleigh: Vector3, mie: Vector3): void {
    const u = this.material.uniforms
    u.uFogOn!.value = on ? 1 : 0
    ;(u.uFogParams!.value as Vector4).copy(params)
    ;(u.uFogBase!.value as Vector3).copy(base)
    ;(u.uFogRayleigh!.value as Vector3).copy(rayleigh)
    ;(u.uFogMie!.value as Vector3).copy(mie)
  }

  /** Drifts the clouds (seconds of play) and twinkles stars. */
  advance(seconds: number, speed: number): void {
    // Wind from the west, a few meters per second at speed 1 (in cloud-layer units).
    this.cloudOffset.x += seconds * speed * 0.0016
    this.cloudOffset.y += seconds * speed * 0.0005
    this.material.uniforms.uTime!.value += seconds
  }

  /**
   * Renders the sky into the environment map (reflections and fill light).
   * Returns the PMREM texture for `scene.environment`.
   */
  captureEnvironment(renderer: WebGLRenderer, size: number): Texture {
    if (!this.cubeTarget || this.cubeTarget.width !== size) {
      this.cubeTarget?.dispose()
      this.cubeTarget = new WebGLCubeRenderTarget(size, { type: HalfFloatType, generateMipmaps: false, minFilter: LinearFilter })
      this.cubeTarget.texture.wrapS = this.cubeTarget.texture.wrapT = ClampToEdgeWrapping
      this.cubeCamera = new CubeCamera(0.1, 10, this.cubeTarget)
      this.captureScene.add(this.cubeCamera)
    }
    if (!this.pmrem) {
      this.pmrem = new PMREMGenerator(renderer)
      this.pmrem.compileCubemapShader()
    }
    const u = this.material.uniforms
    u.uEnvPass!.value = 1
    this.material.uniformsNeedUpdate = true
    const previousTarget = renderer.getRenderTarget()
    this.cubeCamera!.update(renderer, this.captureScene)
    u.uEnvPass!.value = 0
    this.material.uniformsNeedUpdate = true
    // PMREM writes into a reused 2D target (typed as a cube target in three's declarations).
    const next = this.pmrem.fromCubemap(this.cubeTarget.texture, this.envTarget as never) as WebGLRenderTarget
    this.envTarget = next
    renderer.setRenderTarget(previousTarget)
    return next.texture
  }

  /** Drops GPU resources that are rebuilt on demand (context restored). */
  resetGpu(): void {
    this.envTarget?.dispose()
    this.envTarget = null
    this.pmrem?.dispose()
    this.pmrem = null
    this.cubeTarget?.dispose()
    this.cubeTarget = null
    if (this.cubeCamera) this.captureScene.remove(this.cubeCamera)
    this.cubeCamera = null
  }

  dispose(): void {
    this.resetGpu()
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}
