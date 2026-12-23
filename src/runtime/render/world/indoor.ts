/**
 * Indoor light (environment.indoor): rooms, caves and covered places stop
 * being lit by the open sky, and lamps fill them with a soft bounce.
 *
 * The sky's light (the environment's reflections and soft light, the shade
 * fill, light probes) reaches every surface in three.js; only the sun is
 * shadowed. So a closed room under a day sky was lit as brightly and evenly
 * as open ground, and its torches barely showed. Here:
 *
 * 1. The cover map: one top-down picture of the scene's solid things, the
 *    height of the highest cover at each point (drawn again only when cover
 *    moves; in Play at most 4 times a second).
 * 2. The openness volume: from it, on the GPU, how open the sky is around
 *    each cell of a box over the cover, per quadrant (+x, -x, +z, -z):
 *    straight up, then rays rising to the sides, so an open side lets light
 *    in (`quadrantOpenness` in indoor-math.ts is the CPU copy).
 * 3. Every lit material reads it once per pixel (off the surface along its
 *    normal, the quadrant it faces counting most): covered places keep `sky`
 *    of the sky's light (the scene's fill light, `ambientIntensity`, stays:
 *    it is the hand-set floor), and every point and spot light adds a soft,
 *    wide, unshadowed bounce there, scaled by `bounce`.
 *
 * The shader code sits inside `#ifdef WORLD_INDOOR` (added by the default
 * onBeforeCompile that hands every material the fog uniforms, fog.ts) and a
 * uniform switch that is on only while this scene draws (begin/end), so with
 * indoor light off, in thumbnails and bakes, and for materials that do not
 * take the uniforms, the picture is exactly as before.
 */
import {
  Box3,
  Color,
  Data3DTexture,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  ShaderChunk,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  Vector4,
  WebGL3DRenderTarget,
  WebGLRenderTarget,
  type InstancedMesh,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three'
import type { Indoor, Quality } from '@shared/look/schema'
import { needExtra, shaderHas } from '../extras'
import { matrixVersion } from '../scan'
import {
  BOUNCE_SOFT,
  coverRegion,
  indoorValues,
  isCoverMesh,
  lookupPush,
  QUADRANT_SPREAD,
  regionStale,
  SIDE_REACH,
  SIDE_RISE,
  UP_SHARE,
  type Bounds,
  type CoverRegion,
  type MeshLike,
} from './indoor-math'

// A 1x1x1 volume that is open everywhere, bound while there is none (a sampler is never left unbound).
const openVolume = (() => {
  const t = new Data3DTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, 1)
  t.format = RGBAFormat
  t.type = UnsignedByteType
  t.needsUpdate = true
  return t
})()

/** Uniforms every lit material reads (handed out with the fog uniforms, fog.ts). */
export const worldIndoorUniforms = {
  /** x on (0/1), y sky share under cover, z bounce gain. */
  worldIndoor: { value: new Vector4(0, 1, 0, 0) },
  /** Volume: corner x, corner z, 1 / size, how far a point moves off its surface (m). */
  worldIndoorRegion: { value: new Vector4(0, 0, 1, 0) },
  /** Volume: bottom y, 1 / height. */
  worldIndoorHeight: { value: new Vector4(0, 1, 0, 0) },
  worldIndoorVolume: { value: openVolume as Texture },
}

const f = (v: number) => v.toFixed(4)

const PARS = /* glsl */ `
#ifdef WORLD_INDOOR
	uniform vec4 worldIndoor;
	uniform vec4 worldIndoorRegion;
	uniform vec4 worldIndoorHeight;
	uniform highp sampler3D worldIndoorVolume;
	// How open the sky is at a surface point (0 under a closed roof .. 1 in the open): indoor-math.ts skyOpenness.
	float worldIndoorOpen( vec3 p, vec3 n ) {
		vec3 q = p + n * worldIndoorRegion.w;
		vec3 uvw = vec3( ( q.x - worldIndoorRegion.x ) * worldIndoorRegion.z, ( q.z - worldIndoorRegion.y ) * worldIndoorRegion.z, ( q.y - worldIndoorHeight.x ) * worldIndoorHeight.y );
		if ( uvw.x < 0.0 || uvw.y < 0.0 || uvw.x > 1.0 || uvw.y > 1.0 || uvw.z > 1.0 ) return 1.0;
		vec4 c = texture( worldIndoorVolume, vec3( uvw.xy, max( uvw.z, 0.0 ) ) );
		vec4 w = 0.35 + 0.65 * max( vec4( n.x, - n.x, n.z, - n.z ), 0.0 );
		return dot( c, w ) / dot( w, vec4( 1.0 ) );
	}
	// Lamps' light bouncing around a room: wide, soft, unshadowed (indoor-math.ts bounceFalloff).
	float worldIndoorFalloff( float d2, float range ) {
		float r = range > 0.0 ? range : 10.0;
		float s = ${f(BOUNCE_SOFT)} * r;
		return ( 1.0 - smoothstep( r * 0.75, r * 1.5, sqrt( d2 ) ) ) / ( d2 + s * s );
	}
	vec3 worldIndoorBounce( vec3 viewPos ) {
		vec3 b = vec3( 0.0 );
		#if NUM_POINT_LIGHTS > 0
			for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
				vec3 d = pointLights[ i ].position - viewPos;
				b += pointLights[ i ].color * worldIndoorFalloff( dot( d, d ), pointLights[ i ].distance );
			}
		#endif
		#if NUM_SPOT_LIGHTS > 0
			for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
				vec3 d = spotLights[ i ].position - viewPos;
				b += spotLights[ i ].color * 0.5 * worldIndoorFalloff( dot( d, d ), spotLights[ i ].distance );
			}
		#endif
		return b;
	}
#endif
`

const DECLARE = /* glsl */ `
#ifdef WORLD_INDOOR
	float worldIndoorSkyK = 1.0;
#endif
`

const APPLY = /* glsl */ `
#ifdef WORLD_INDOOR
	if ( worldIndoor.x > 0.0 ) {
		vec3 indoorWorldPos = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
		vec3 indoorWorldNormal = inverseTransformDirection( geometryNormal, viewMatrix );
		float indoorCover = 1.0 - worldIndoorOpen( indoorWorldPos, indoorWorldNormal );
		worldIndoorSkyK = mix( 1.0, worldIndoor.y, indoorCover );
		// The sky's share of the light so far (fill, probes); the scene's own fill light stays.
		vec3 indoorAmbient = getAmbientLightIrradiance( ambientLightColor );
		irradiance = indoorAmbient + ( irradiance - indoorAmbient ) * worldIndoorSkyK;
		irradiance += worldIndoorBounce( geometryPosition ) * ( worldIndoor.z * indoorCover );
	}
#endif
`

const APPLY_MAPS = /* glsl */ `
#ifdef WORLD_INDOOR
	#if defined( RE_IndirectDiffuse )
		iblIrradiance *= worldIndoorSkyK;
	#endif
	#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
		radiance *= worldIndoorSkyK;
		clearcoatRadiance *= worldIndoorSkyK;
	#endif
#endif
`

let installed = false

/** Adds indoor light to three's lighting chunks. Idempotent; runs on import. */
export function installIndoorLight(): void {
  if (installed) return
  installed = true
  ShaderChunk.lights_pars_begin = ShaderChunk.lights_pars_begin + PARS
  const begin = ShaderChunk.lights_fragment_begin
  const at = begin.indexOf('#if NUM_LIGHT_PROBE_GRIDS > 0')
  // Before the probe grid (a place's own light, not the sky's); else at the end of the indirect block.
  ShaderChunk.lights_fragment_begin = DECLARE + (at >= 0 ? begin.slice(0, at) + APPLY + begin.slice(at) : begin.replace('#if defined( RE_IndirectSpecular )', APPLY + '\n#if defined( RE_IndirectSpecular )'))
  ShaderChunk.lights_fragment_maps = ShaderChunk.lights_fragment_maps + APPLY_MAPS
}

installIndoorLight()

/** Hands a shader the indoor uniforms and, where it is used (extras.ts), turns the code on (fog.ts's default onBeforeCompile and injectWorldFog call it). */
export function injectIndoorLight(shader: { uniforms: Record<string, { value: unknown }>; fragmentShader: string }): void {
  Object.assign(shader.uniforms, worldIndoorUniforms)
  if (shaderHas(shader, 'indoor') && !shader.fragmentShader.includes('#define WORLD_INDOOR\n')) shader.fragmentShader = '#define WORLD_INDOOR\n' + shader.fragmentShader
}

// --- the cover map ----------------------------------------------------------------------

const COVER_VERTEX = /* glsl */ `
#include <common>
#include <batching_pars_vertex>
varying float vCoverY;
void main() {
	#include <batching_vertex>
	#include <begin_vertex>
	vec4 coverWorld = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		coverWorld = batchingMatrix * coverWorld;
	#endif
	#ifdef USE_INSTANCING
		coverWorld = instanceMatrix * coverWorld;
	#endif
	coverWorld = modelMatrix * coverWorld;
	vCoverY = coverWorld.y;
	gl_Position = projectionMatrix * viewMatrix * coverWorld;
}`
const COVER_FRAGMENT = /* glsl */ `
varying float vCoverY;
void main() {
	gl_FragColor = vec4( vCoverY, 0.0, 0.0, 1.0 );
}`

// --- the openness volume ----------------------------------------------------------------

const quadrantDirs = (): string => {
  const lines: string[] = []
  ;[[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([ax, az], q) => {
    const base = Math.atan2(az!, ax!)
    for (const s of QUADRANT_SPREAD) lines.push(`side[ ${q} ] += ray( p, vec2( ${f(Math.cos(base + s))}, ${f(Math.sin(base + s))} ) );`)
  })
  return lines.join('\n\t')
}

const VOLUME_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4( position.xy, 0.0, 1.0 );
}`
const VOLUME_FRAGMENT = /* glsl */ `
uniform sampler2D coverMap;
uniform vec4 region; // corner x, corner z, size, layer y
varying vec2 vUv;
float coverAt( vec2 xz ) {
	vec2 uv = vec2( ( xz.x - region.x ) / region.z, 1.0 - ( xz.y - region.y ) / region.z );
	if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) return - 1e4;
	return texture2D( coverMap, uv ).r;
}
float ray( vec3 p, vec2 dir ) {
	float o = 1.0;
	${SIDE_REACH.map((r, i) => `o = min( o, smoothstep( - 0.2, 0.2, p.y + ${f((i ? SIDE_REACH[i - 1]! : 0) * SIDE_RISE)} - coverAt( p.xz + dir * ${f(r)} ) ) );`).join('\n\t')}
	return o;
}
void main() {
	vec3 p = vec3( region.x + vUv.x * region.z, region.w, region.y + vUv.y * region.z );
	float up = smoothstep( - 0.15, 0.15, p.y + 0.08 - coverAt( p.xz ) );
	vec4 side = vec4( 0.0 );
	${quadrantDirs()}
	gl_FragColor = ${f(UP_SHARE)} * up + ${f((1 - UP_SHARE) / QUADRANT_SPREAD.length)} * side;
}`

/** The layer cover is drawn on (only while the cover map is drawn). */
const COVER_LAYER = 30
const _box = new Box3()
const _v = new Vector3()
const _clear = new Color()

export class IndoorLight {
  private cover: WebGLRenderTarget | null = null
  private volume: WebGL3DRenderTarget | null = null
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly coverMaterial = new ShaderMaterial({ vertexShader: COVER_VERTEX, fragmentShader: COVER_FRAGMENT, side: DoubleSide })
  private readonly volumeMaterial = new ShaderMaterial({
    vertexShader: VOLUME_VERTEX,
    fragmentShader: VOLUME_FRAGMENT,
    uniforms: { coverMap: { value: null }, region: { value: new Vector4() } },
    depthTest: false,
    depthWrite: false,
  })
  private readonly quad = new Mesh(new PlaneGeometry(2, 2), this.volumeMaterial)
  private settings: Indoor | null = null
  private quality: Quality = 'medium'
  private region: CoverRegion | null = null
  private signature = -1
  private lastDraw = -Infinity
  private dirty = true
  private readonly meshes: Mesh[] = []
  /** The shader's values for this scene, set on the shared uniforms only while the scene draws. */
  private readonly values = new Vector4(0, 1, 0, 0)
  private readonly regionValues = new Vector4(0, 0, 1, 0)
  private readonly heightValues = new Vector4(0, 1, 0, 0)
  /** Minimum seconds between redraws while cover keeps moving (0: whenever it changes). */
  redrawInterval = 0
  /** Times the cover was drawn (tests, the profiler). */
  draws = 0

  constructor() {
    this.coverMaterial.name = 'Indoor cover'
    this.volumeMaterial.name = 'Indoor openness'
    this.camera.up.set(0, 0, -1)
    this.quad.frustumCulled = false
    this.quad.layers.set(COVER_LAYER)
  }

  get on(): boolean {
    return !!this.settings
  }

  /** The scene's setting (null: off) and quality. */
  configure(settings: Indoor | null | undefined, quality: Quality): void {
    const next = settings ?? null
    if (quality !== this.quality || !!next !== !!this.settings) this.dirty = true
    this.settings = next
    this.quality = quality
    this.values.fromArray(indoorValues(next))
    if (next) needExtra('indoor')
    else this.release()
  }

  /** Cover moved or the scene changed: draw again before the next frame. */
  invalidate(): void {
    this.dirty = true
  }

  /**
   * Before a frame: draws the cover map and openness volume again when cover
   * changed (or the camera left a big world's window). `meshes` are the
   * frame's visible meshes (render/scan.ts).
   */
  update(renderer: WebGLRenderer, scene: Scene, meshes: readonly Mesh[], camera: Vector3, now: number): void {
    if (!this.settings) return
    this.meshes.length = 0
    let sig = 0
    for (const mesh of meshes) {
      if (!isCoverMesh(mesh as unknown as MeshLike)) continue
      this.meshes.push(mesh)
      sig = (Math.imul(sig, 31) + mesh.id * 7 + matrixVersion(mesh) + ((mesh as InstancedMesh).isInstancedMesh ? (mesh as InstancedMesh).count * 13 : 0)) | 0
    }
    const cam: [number, number, number] = [camera.x, camera.y, camera.z]
    const changed = sig !== this.signature || this.dirty || (this.region !== null && regionStale(this.region, cam))
    if (!changed) return
    if (!this.dirty && now - this.lastDraw < this.redrawInterval * 1000) return
    this.signature = sig
    this.dirty = false
    this.lastDraw = now
    this.draw(renderer, scene, cam)
  }

  private bounds(): Bounds | null {
    const b: Bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
    for (const mesh of this.meshes) {
      const inst = mesh as unknown as InstancedMesh
      if (inst.isInstancedMesh) {
        if (!inst.boundingBox) inst.computeBoundingBox()
        _box.copy(inst.boundingBox!).applyMatrix4(mesh.matrixWorld)
      } else {
        const g = mesh.geometry
        if (!g.boundingBox) g.computeBoundingBox()
        _box.copy(g.boundingBox!).applyMatrix4(mesh.matrixWorld)
      }
      if (_box.isEmpty()) continue
      for (let i = 0; i < 3; i++) {
        b.min[i] = Math.min(b.min[i]!, _box.min.getComponent(i))
        b.max[i] = Math.max(b.max[i]!, _box.max.getComponent(i))
      }
    }
    return this.meshes.length ? b : null
  }

  private draw(renderer: WebGLRenderer, scene: Scene, cam: [number, number, number]): void {
    const region = coverRegion(this.bounds(), cam, this.quality)
    this.region = region
    if (!region) return
    const res = region.resolution
    if (!this.cover || this.cover.width !== res) {
      this.cover?.dispose()
      this.cover = new WebGLRenderTarget(res, res, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true, generateMipmaps: false })
      this.cover.texture.name = 'Indoor cover map'
    }
    const n = region.cells
    if (!this.volume || this.volume.width !== n || this.volume.depth !== region.layers) {
      this.volume?.dispose()
      this.volume = new WebGL3DRenderTarget(n, n, region.layers, { type: UnsignedByteType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false })
      this.volume.texture.name = 'Indoor openness'
    }
    const half = region.size / 2
    const camera = this.camera
    camera.left = -half
    camera.right = half
    camera.top = half
    camera.bottom = -half
    camera.near = 0
    camera.far = region.maxY - region.minY + 1
    camera.position.set(region.minX + half, region.maxY + 0.5, region.minZ + half)
    camera.lookAt(_v.set(region.minX + half, region.minY, region.minZ + half))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    camera.layers.set(COVER_LAYER)

    // Draw only the cover, with heights for colors, without touching shadows or the background.
    const marked: Mesh[] = []
    for (const mesh of this.meshes) {
      if (mesh.layers.isEnabled(COVER_LAYER)) continue
      mesh.layers.enable(COVER_LAYER)
      marked.push(mesh)
    }
    const savedTarget = renderer.getRenderTarget()
    const savedFace = renderer.getActiveCubeFace()
    const savedLevel = renderer.getActiveMipmapLevel()
    const savedOverride = scene.overrideMaterial
    const savedBackground = scene.background
    const savedAuto = renderer.shadowMap.autoUpdate
    const savedNeeds = renderer.shadowMap.needsUpdate
    const savedAutoClear = renderer.autoClear
    const savedAlpha = renderer.getClearAlpha()
    const savedClear = renderer.getClearColor(new Color())
    const sceneAuto = scene.matrixWorldAutoUpdate
    try {
      scene.overrideMaterial = this.coverMaterial
      scene.background = null
      scene.matrixWorldAutoUpdate = false
      renderer.shadowMap.autoUpdate = false
      renderer.shadowMap.needsUpdate = false
      renderer.autoClear = false
      renderer.setRenderTarget(this.cover)
      renderer.setClearColor(_clear.setRGB(region.minY - 50, 0, 0), 1)
      renderer.clear(true, true, false)
      renderer.render(scene, camera)
      for (const mesh of marked) mesh.layers.disable(COVER_LAYER)
      marked.length = 0
      scene.overrideMaterial = savedOverride
      // The openness volume, one layer at a time.
      const u = this.volumeMaterial.uniforms
      u.coverMap!.value = this.cover.texture
      const r = u.region!.value as Vector4
      const height = region.maxY - region.minY
      for (let k = 0; k < region.layers; k++) {
        r.set(region.minX, region.minZ, region.size, region.minY + ((k + 0.5) / region.layers) * height)
        renderer.setRenderTarget(this.volume, k)
        renderer.render(this.quad, camera)
      }
      this.draws++
    } finally {
      for (const mesh of marked) mesh.layers.disable(COVER_LAYER)
      scene.overrideMaterial = savedOverride
      scene.background = savedBackground
      scene.matrixWorldAutoUpdate = sceneAuto
      renderer.shadowMap.autoUpdate = savedAuto
      renderer.shadowMap.needsUpdate = savedNeeds
      renderer.autoClear = savedAutoClear
      renderer.setRenderTarget(savedTarget, savedFace, savedLevel)
      renderer.setClearColor(savedClear, savedAlpha)
    }
    const cell = region.size / n
    this.regionValues.set(region.minX, region.minZ, 1 / region.size, lookupPush(cell))
    this.heightValues.set(region.minY, 1 / (region.maxY - region.minY), 0, 0)
  }

  /**
   * The scene is about to draw: its indoor light goes into the shared uniforms
   * (other drawing in the same page, thumbnails and bakes, sees it off).
   */
  begin(): void {
    const u = worldIndoorUniforms
    if (!this.settings || !this.region || !this.volume) {
      this.end()
      return
    }
    u.worldIndoor.value.copy(this.values)
    u.worldIndoorRegion.value.copy(this.regionValues)
    u.worldIndoorHeight.value.copy(this.heightValues)
    u.worldIndoorVolume.value = this.volume.texture
  }

  /** The scene has drawn: indoor light off for everything else. */
  end(): void {
    worldIndoorUniforms.worldIndoor.value.set(0, 1, 0, 0)
    worldIndoorUniforms.worldIndoorVolume.value = openVolume
  }

  /** Off: the GPU memory goes. */
  private release(): void {
    this.cover?.dispose()
    this.cover = null
    this.volume?.dispose()
    this.volume = null
    this.region = null
    this.signature = -1
    this.end()
  }

  /** The GPU context came back. */
  contextRestored(): void {
    this.release()
    this.dirty = true
  }

  dispose(): void {
    this.release()
    this.coverMaterial.dispose()
    this.volumeMaterial.dispose()
    this.quad.geometry.dispose()
  }
}
