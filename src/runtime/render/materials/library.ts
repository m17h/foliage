/**
 * Materials of `mesh` components that name one (`builtin:<name>`, a
 * `*.material.json` or an image), shared by the editor and the game.
 *
 * `MaterialLibrary.get(ref)` returns one shared MeshStandardMaterial per
 * reference right away; files and textures load in the background and are
 * applied to that same material in place (so meshes never need to swap),
 * and again when a file changes. `TextureCache` loads each image once per
 * color space with mipmaps, anisotropic filtering and repeat wrapping.
 *
 * `world` mapping projects textures from three sides in world meters
 * (triplanar, seamless across blocks of any size); `uv` uses the mesh's UVs.
 * Water gets two scrolling wave normal maps; glass is a thin reflective
 * surface.
 */
import {
  DataTexture,
  DoubleSide,
  FrontSide,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  TextureLoader,
  UnsignedByteType,
  Vector2,
  type ColorSpace,
  type Texture,
} from 'three'
import {
  builtinMaterial,
  builtinName,
  isRichMaterial,
  plainMaterial,
  resolveMaterialFields,
  resolveMaterialRef,
  TEXTURE_SLOTS,
  type BuiltinMaterial,
  type MaterialDesc,
  type TextureSlot,
} from '@shared/material'
import { presetName, PRESET_INFO } from '@shared/surface/presets'
import { injectWorldFog } from '../world/fog'
import { builtinPixels, type BuiltinPixels } from './builtin-textures'
import { buildRichTextures, createRichUniforms, imagePixelsAt, richSignature, richSlices, writeRichValues, type RichUniforms } from '../surfaces/rich'
import { richFragment, richVertex, type RichSignature } from '../surfaces/shader'
import { ensureSurfaceVaryings, featuresKey, injectSurfaceFeatures, type SurfaceFeatures } from '../surfaces/features'
import { onSurfaceQuality, richTextureSize } from '../surfaces/settings'

/** Seconds of game time for animated materials (water). Shared by every material. */
export const materialTime = { value: 0 }

/** Advances animated materials (the game calls this every frame; the editor shows them still). */
export function advanceMaterialTime(seconds: number): void {
  materialTime.value = (materialTime.value + seconds) % 10000
}

// --- textures -------------------------------------------------------------------------------

export interface TextureCacheOptions {
  url(path: string): string
  /** Anisotropic filtering (renderer.capabilities.getMaxAnisotropy(), capped). */
  anisotropy?: number
  onLoad?(path: string): void
  onError?(message: string): void
  /** The image of `path` will not come. */
  onFail?(path: string): void
}

interface CachedTexture {
  texture: Texture
  ready: boolean
  failed: boolean
}

/** Adds a version to a file URL so a changed file is fetched again, not taken from the browser cache. */
export function versionedUrl(url: string, version: number): string {
  return version ? `${url}${url.includes('?') ? '&' : '?'}v=${version}` : url
}

/** Images used as textures, loaded once per path and color space. */
export class TextureCache {
  private readonly cache = new Map<string, CachedTexture>()
  /** Times each path changed (the URL version). */
  private readonly versions = new Map<string, number>()

  constructor(private readonly options: TextureCacheOptions) {}

  /** The texture for `path` (null until loaded). Starts loading on first use. */
  get(path: string, colorSpace: ColorSpace): Texture | null {
    const key = `${colorSpace}|${path}`
    let entry = this.cache.get(key)
    if (!entry) {
      const texture = new TextureLoader().load(
        versionedUrl(this.options.url(path), this.versions.get(path) ?? 0),
        () => {
          if (this.cache.get(key) !== entry) return
          entry!.ready = true
          this.options.onLoad?.(path)
        },
        undefined,
        () => {
          entry!.failed = true
          this.options.onError?.(`Texture "${path}" could not be loaded.`)
          this.options.onFail?.(path)
        },
      )
      texture.colorSpace = colorSpace
      texture.wrapS = texture.wrapT = RepeatWrapping
      texture.minFilter = LinearMipmapLinearFilter
      texture.generateMipmaps = true
      texture.anisotropy = this.options.anisotropy ?? 8
      texture.name = path
      entry = { texture, ready: false, failed: false }
      this.cache.set(key, entry)
    }
    return entry.ready ? entry.texture : null
  }

  /** Asked for and neither here nor given up on. */
  pending(path: string, colorSpace: ColorSpace): boolean {
    const entry = this.cache.get(`${colorSpace}|${path}`)
    return !!entry && !entry.ready && !entry.failed
  }

  /** A file changed: its textures load again. Returns whether any did. */
  invalidate(path: string): boolean {
    let any = false
    this.versions.set(path, (this.versions.get(path) ?? 0) + 1)
    for (const [key, entry] of this.cache) {
      if (key.slice(key.indexOf('|') + 1) !== path) continue
      entry.texture.dispose()
      this.cache.delete(key)
      any = true
    }
    return any
  }

  dispose(): void {
    for (const entry of this.cache.values()) entry.texture.dispose()
    this.cache.clear()
  }
}

// --- built-in textures -----------------------------------------------------------------------

interface BuiltinTextures {
  color: Texture
  normal: Texture
  roughness: Texture
}

const builtinCache = new Map<BuiltinMaterial, BuiltinTextures>()

function dataTexture(data: Uint8Array, size: number, colorSpace: ColorSpace): DataTexture {
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  texture.colorSpace = colorSpace
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 8
  texture.needsUpdate = true
  return texture
}

/** The engine-made textures of a built-in material (made once per page). */
export function builtinTextures(name: BuiltinMaterial): BuiltinTextures {
  let textures = builtinCache.get(name)
  if (!textures) {
    const pixels: BuiltinPixels = builtinPixels(name)
    textures = {
      color: dataTexture(pixels.color, pixels.size, SRGBColorSpace),
      normal: dataTexture(pixels.normal, pixels.size, NoColorSpace),
      roughness: dataTexture(pixels.roughness, pixels.size, NoColorSpace),
    }
    builtinCache.set(name, textures)
  }
  return textures
}

// --- shaders ---------------------------------------------------------------------------------

const triVertexPars = /* glsl */ `
varying vec3 vTriPos;
varying vec3 vTriNormal;
`

const triVertex = /* glsl */ `
#ifdef USE_INSTANCING
vTriPos = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
vTriNormal = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * objectNormal );
#else
vTriPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vTriNormal = normalize( mat3( modelMatrix ) * objectNormal );
#endif
`

const triFragmentPars = /* glsl */ `
varying vec3 vTriPos;
varying vec3 vTriNormal;
uniform vec2 uTriScale;
uniform float uTriTime;
vec3 triWeights() {
  vec3 w = pow( abs( normalize( vTriNormal ) ), vec3( 4.0 ) );
  return w / ( w.x + w.y + w.z );
}
vec4 triSample( sampler2D tex, vec3 w ) {
  vec3 p = vTriPos;
  return texture2D( tex, p.zy * uTriScale ) * w.x + texture2D( tex, p.xz * uTriScale ) * w.y + texture2D( tex, p.xy * uTriScale ) * w.z;
}
#ifdef USE_NORMALMAP
vec3 triTangentNormal( vec2 uv ) {
  #ifdef WATER
    vec3 a = texture2D( normalMap, uv + vec2( uTriTime * 0.021, uTriTime * 0.013 ) ).xyz * 2.0 - 1.0;
    vec3 b = texture2D( normalMap, uv * 1.73 + vec2( - uTriTime * 0.017, uTriTime * 0.019 ) ).xyz * 2.0 - 1.0;
    return normalize( vec3( a.xy + b.xy, a.z * b.z ) );
  #else
    return texture2D( normalMap, uv ).xyz * 2.0 - 1.0;
  #endif
}
#endif
`

const triMap = /* glsl */ `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = triSample( map, triWeights() );
  diffuseColor *= sampledDiffuseColor;
#endif
`

const triRoughness = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  roughnessFactor *= triSample( roughnessMap, triWeights() ).g;
#endif
`

const triMetalness = /* glsl */ `
float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  metalnessFactor *= triSample( metalnessMap, triWeights() ).b;
#endif
`

// Whiteout-blended triplanar normal mapping in world space (Ben Golus).
const triNormal = /* glsl */ `
#ifdef USE_NORMALMAP
{
  vec3 w = triWeights();
  vec3 n = normalize( vTriNormal );
  vec3 p = vTriPos;
  vec3 tx = triTangentNormal( p.zy * uTriScale );
  vec3 ty = triTangentNormal( p.xz * uTriScale );
  vec3 tz = triTangentNormal( p.xy * uTriScale );
  tx.xy *= normalScale;
  ty.xy *= normalScale;
  tz.xy *= normalScale;
  tx = vec3( tx.xy + n.zy, abs( tx.z ) * n.x );
  ty = vec3( ty.xy + n.xz, abs( ty.z ) * n.y );
  tz = vec3( tz.xy + n.xy, abs( tz.z ) * n.z );
  vec3 worldNormal = normalize( tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z );
  normal = normalize( ( viewMatrix * vec4( worldNormal, 0.0 ) ).xyz );
  #ifdef DOUBLE_SIDED
    normal *= faceDirection;
  #endif
}
#endif
`

const triAo = /* glsl */ `
#ifdef USE_AOMAP
  float ambientOcclusion = ( triSample( aoMap, triWeights() ).r - 1.0 ) * aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
#endif
`

const triEmissive = /* glsl */ `
#ifdef USE_EMISSIVEMAP
  totalEmissiveRadiance *= triSample( emissiveMap, triWeights() ).rgb;
#endif
`

interface Shader {
  uniforms: Record<string, { value: unknown }>
  vertexShader: string
  fragmentShader: string
  defines?: Record<string, unknown>
}

function patchWorldMapping(shader: Shader, scale: { value: Vector2 }, water: boolean): void {
  shader.uniforms.uTriScale = scale
  shader.uniforms.uTriTime = materialTime
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${triVertexPars}`)
    .replace('#include <fog_vertex>', `#include <fog_vertex>\n${triVertex}`)
  shader.fragmentShader = shader.fragmentShader
    // After every declaration (normalMap, map...), right before main.
    .replace('void main() {', `${water ? '#define WATER\n' : ''}${triFragmentPars}\nvoid main() {`)
    .replace('#include <map_fragment>', triMap)
    .replace('#include <roughnessmap_fragment>', triRoughness)
    .replace('#include <metalnessmap_fragment>', triMetalness)
    .replace('#include <normal_fragment_maps>', triNormal)
    .replace('#include <aomap_fragment>', triAo)
    .replace('#include <emissivemap_fragment>', triEmissive)
}

// --- the library -----------------------------------------------------------------------------

export interface MaterialLibraryOptions {
  url(path: string): string
  /** Reads a project text file (material files). Default: fetch(url(path)). */
  read?(path: string): Promise<string>
  /** A material or one of its textures finished loading or changed: render again. */
  onChange?(): void
  onError?(message: string): void
  anisotropy?: number
}

/** Per-object copies of a shared material (painted objects, objects sitting in the ground). */
export interface MaterialVariant {
  /** Unique per object, e.g. its entity id. */
  key: string
  /** The object's paint mask and how it maps onto the object. */
  paint?: { texture: Texture; mode: 'uv' | 'box' } | null
  features?: SurfaceFeatures
}

interface Entry {
  ref: string
  plane: boolean
  variant: MaterialVariant | null
  rich: RichUniforms | null
  richKey: string
  richToken: number
  material: MeshStandardMaterial
  desc: MaterialDesc
  scale: { value: Vector2 }
  /** Paths this material depends on (its file and its textures). */
  files: Set<string>
  loading: number
  /** Its file is being read; its layers' pictures are being made. */
  reading: boolean
  building: boolean
}

const FALLBACK = plainMaterial('#b9bec9', 0, 0.65)

export class MaterialLibrary {
  readonly textures: TextureCache
  private readonly entries = new Map<string, Entry>()
  private readonly reported = new Set<string>()
  private readonly richTextures = new Map<string, Promise<{ albedo: Texture; data: Texture }>>()
  private readonly offQuality: () => void

  constructor(private readonly options: MaterialLibraryOptions) {
    this.offQuality = onSurfaceQuality(() => {
      this.richTextures.clear()
      for (const entry of this.entries.values()) if (entry.rich) this.apply(entry)
    })
    this.textures = new TextureCache({
      url: options.url,
      anisotropy: options.anisotropy,
      onLoad: (path) => {
        for (const entry of this.entries.values()) if (entry.files.has(path)) this.apply(entry)
        options.onChange?.()
      },
      onError: (message) => this.report(message),
      onFail: (path) => {
        for (const entry of this.entries.values()) if (entry.files.has(path)) this.noteLoading(entry)
      },
    })
  }

  private readonly waiting = new Set<() => void>()

  /**
   * Whether a material still waits for its file or pictures. Its shader depends on them (a picture more
   * is another program), so whatever shows it first waits (`userData.loading`): otherwise a program is
   * made for the half-loaded material, thrown away, and the real one is made while the game runs.
   */
  private stillLoading(entry: Entry): boolean {
    if (entry.reading || entry.building) return true
    if (entry.rich) return false
    for (const name of Object.keys(TEXTURE_SLOTS) as TextureSlot[]) {
      const path = entry.desc[name]
      if (path && this.textures.pending(path, TEXTURE_SLOTS[name] === 'srgb' ? SRGBColorSpace : NoColorSpace)) return true
    }
    return false
  }

  private noteLoading(entry: Entry): void {
    const loading = this.stillLoading(entry)
    if (entry.material.userData.loading === loading) return
    entry.material.userData.loading = loading
    if (loading || !this.waiting.size) return
    for (const other of this.entries.values()) if (other.material.userData.loading) return
    for (const done of [...this.waiting]) done()
  }

  /** Resolves when every material asked for so far has its file and pictures (or they failed), or after `timeoutMs`. */
  whenSettled(timeoutMs = 20_000): Promise<void> {
    let busy = false
    for (const entry of this.entries.values()) busy ||= entry.material.userData.loading === true
    if (!busy) return Promise.resolve()
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.waiting.delete(done)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      this.waiting.add(done)
    })
  }

  private report(message: string): void {
    if (this.reported.has(message)) return
    this.reported.add(message)
    this.options.onError?.(message)
  }

  /**
   * The shared material for a reference. `plane`: single-sided quads also cast shadows from their back.
   * `variant`: an object's own copy (its paint mask, ground blending); updated in place when called again.
   */
  get(ref: string, plane = false, variant: MaterialVariant | null = null): MeshStandardMaterial {
    const key = `${plane ? 'p' : 'm'}|${ref}${variant ? `|${variant.key}` : ''}`
    let entry = this.entries.get(key)
    if (!entry) {
      const material = new MeshStandardMaterial()
      material.name = ref
      material.userData.sharedMaterial = true
      entry = { ref, plane, variant, rich: null, richKey: '', richToken: 0, material, desc: FALLBACK, scale: { value: new Vector2(1, 1) }, files: new Set([ref]), loading: 0, reading: false, building: false }
      this.entries.set(key, entry)
      const builtin = builtinName(ref)
      const preset = presetName(ref)
      if (builtin) entry.desc = builtinMaterial(builtin)
      else if (preset) entry.desc = resolveMaterialFields(PRESET_INFO[preset].fields)
      entry.reading = !builtin && !preset
      this.apply(entry)
      if (entry.reading) void this.load(entry)
    } else if (variant) {
      const before = `${entry.variant?.paint?.mode ?? ''}|${featuresKey(entry.variant?.features)}`
      entry.variant = variant
      if (entry.rich && variant.paint) entry.rich.tSurfPaint.value = variant.paint.texture
      if (before !== `${variant.paint?.mode ?? ''}|${featuresKey(variant.features)}`) this.apply(entry)
    }
    return entry.material
  }

  private decals = false
  /** Bumped whenever a material file finished loading (descriptions may have changed). */
  revision = 0

  /** Decals are in the scene: every material draws them (or no longer). */
  setDecals(on: boolean): void {
    if (this.decals === on) return
    this.decals = on
    for (const entry of this.entries.values()) this.apply(entry)
  }

  private features(entry: Entry): SurfaceFeatures | undefined {
    const ground = entry.variant?.features?.ground ?? null
    // An object's own copy says itself whether it takes decals (moving things do not).
    const decals = entry.variant?.features ? entry.variant.features.decals && this.decals : this.decals
    // Every lit surface takes the weather's wetness; water and glass are wet already.
    const wet = entry.desc.kind === 'standard'
    if (!decals && !ground && !wet) return undefined
    return { decals, ground, wet }
  }

  /** Drops an object's copy of a material (the object went away or no longer needs one). */
  release(ref: string, plane: boolean, variantKey: string): void {
    const key = `${plane ? 'p' : 'm'}|${ref}|${variantKey}`
    const entry = this.entries.get(key)
    if (!entry) return
    entry.richToken++
    entry.material.dispose()
    entry.reading = entry.building = false
    entry.desc = FALLBACK
    this.noteLoading(entry)
    this.entries.delete(key)
  }

  /** True once a reference's material is fully built (its file read, its layer textures made). */
  isReady(ref: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.ref !== ref || entry.variant) continue
      if (entry.desc === FALLBACK && !builtinName(ref) && !presetName(ref)) return false
      return !entry.rich || entry.richKey !== ''
    }
    return false
  }

  /** The description a reference resolved to (null until it is known). */
  describe(ref: string): MaterialDesc | null {
    for (const entry of this.entries.values()) if (entry.ref === ref && entry.desc !== FALLBACK) return entry.desc
    return null
  }

  private async load(entry: Entry): Promise<void> {
    const token = ++entry.loading
    entry.reading = true
    const read = this.options.read ?? (async (path: string) => {
      const response = await fetch(this.options.url(path), { cache: 'no-store' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.text()
    })
    const { desc, error } = await resolveMaterialRef(entry.ref, read, FALLBACK)
    if (token !== entry.loading) return
    if (error) this.report(error)
    entry.desc = desc
    entry.reading = false
    this.apply(entry)
    this.revision++
    this.options.onChange?.()
  }

  /** Writes a description into the entry's material. */
  private apply(entry: Entry): void {
    if (isRichMaterial(entry.desc)) this.applyRich(entry)
    else this.applyPlain(entry)
    this.noteLoading(entry)
  }

  private applyPlain(entry: Entry): void {
    entry.rich = null
    entry.richToken++
    entry.building = false
    const { material, desc } = entry
    material.userData.heavy = false
    material.userData.surfaceFeatures = this.features(entry)
    const water = desc.kind === 'water'
    const glass = desc.kind === 'glass'
    material.color.set(desc.color)
    material.roughness = desc.roughness
    material.metalness = desc.metalness
    material.emissive.set(desc.emissive)
    material.emissiveIntensity = desc.emissiveIntensity
    material.opacity = desc.opacity
    material.transparent = desc.opacity < 1 || water || glass
    material.depthWrite = !glass
    material.alphaTest = desc.alphaCutoff
    material.side = desc.doubleSided ? DoubleSide : FrontSide
    material.shadowSide = entry.plane || desc.doubleSided ? DoubleSide : null
    material.normalScale.set(desc.normalScale, desc.normalScale)
    material.envMapIntensity = glass ? 1.6 : water ? 1.2 : 1

    const builtin = desc.builtin ? builtinTextures(desc.builtin) : null
    const files = new Set<string>([entry.ref])
    const slot = (name: TextureSlot): Texture | null => {
      const path = desc[name]
      if (path) {
        files.add(path)
        const colorSpace = TEXTURE_SLOTS[name] === 'srgb' ? SRGBColorSpace : NoColorSpace
        return this.textures.get(path, colorSpace)
      }
      if (!builtin) return null
      if (name === 'map') return desc.kind === 'standard' ? builtin.color : null
      if (name === 'normalMap') return builtin.normal
      if (name === 'roughnessMap') return desc.kind === 'standard' ? builtin.roughness : null
      return null
    }
    const before = [material.map, material.normalMap, material.roughnessMap, material.metalnessMap, material.aoMap, material.emissiveMap].map((t) => t?.uuid ?? '')
    let map = slot('map')
    let normalMap = slot('normalMap')
    let roughnessMap = slot('roughnessMap')
    let metalnessMap = slot('metalnessMap')
    let aoMap = slot('aoMap')
    let emissiveMap = slot('emissiveMap')
    const world = desc.mapping === 'world'
    if (world) {
      entry.scale.value.set(1 / desc.tileSize[0], 1 / desc.tileSize[1])
    } else {
      // UV mapping: the image repeats `tileSize` times per UV unit (a per-material copy shares the image).
      const repeat = (t: Texture | null) => {
        if (!t) return null
        const copy = t.clone()
        copy.repeat.set(desc.tileSize[0], desc.tileSize[1])
        return copy
      }
      map = repeat(map)
      normalMap = repeat(normalMap)
      roughnessMap = repeat(roughnessMap)
      metalnessMap = repeat(metalnessMap)
      aoMap = repeat(aoMap)
      emissiveMap = repeat(emissiveMap)
    }
    material.map = map
    material.normalMap = normalMap
    material.roughnessMap = roughnessMap
    material.metalnessMap = metalnessMap
    material.aoMap = aoMap
    material.emissiveMap = emissiveMap
    entry.files = files
    const programKey = `${world ? 'world' : 'uv'}|${desc.kind}${featuresKey(this.features(entry))}`
    const after = [map, normalMap, roughnessMap, metalnessMap, aoMap, emissiveMap].map((t) => t?.uuid ?? '')
    if (material.userData.programKey !== programKey || before.some((b, i) => (b === '') !== (after[i] === ''))) material.needsUpdate = true
    material.userData.programKey = programKey
    material.customProgramCacheKey = () => programKey
    const scale = entry.scale
    material.onBeforeCompile = (shader) => {
      injectWorldFog(shader as unknown as Shader)
      if (world) patchWorldMapping(shader as unknown as Shader, scale, water)
      injectSurfaceFeatures(shader, this.features(entry))
    }
  }

  /** Layered (rich) materials: texture arrays and the surface shader. */
  private applyRich(entry: Entry): void {
    const { material, desc } = entry
    const paintMode: RichSignature['paint'] = entry.variant?.paint ? entry.variant.paint.mode : 'none'
    const { layers, signature, key } = richSignature(desc, paintMode)
    const rich = (entry.rich ??= createRichUniforms())
    if (entry.variant?.paint) rich.tSurfPaint.value = entry.variant.paint.texture
    material.userData.surfaceFeatures = this.features(entry)
    // Its shader is large: worth having once (crowd.ts).
    material.userData.heavy = true
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'] as const) {
      if (material[slot]) material.needsUpdate = true
      material[slot] = null
    }
    material.color.set('#ffffff')
    material.roughness = 1
    material.metalness = 1
    material.emissive.set(desc.emissive)
    material.emissiveIntensity = desc.emissiveIntensity
    material.opacity = desc.opacity
    material.transparent = desc.opacity < 1
    material.depthWrite = true
    material.alphaTest = desc.alphaCutoff
    material.side = desc.doubleSided ? DoubleSide : FrontSide
    material.shadowSide = entry.plane || desc.doubleSided ? DoubleSide : null
    material.envMapIntensity = 1
    const programKey = `${key}${featuresKey(this.features(entry))}`
    if (material.userData.programKey !== programKey) material.needsUpdate = true
    material.userData.programKey = programKey
    material.customProgramCacheKey = () => programKey
    const vertex = richVertex(signature)
    const fragment = richFragment(signature)
    material.onBeforeCompile = (shader) => {
      injectWorldFog(shader as unknown as Shader)
      Object.assign(shader.uniforms, rich)
      ensureSurfaceVaryings(shader)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${vertex.pars}`)
        .replace('/* surf-vertex */', `/* surf-vertex */\n${vertex.main}`)
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `${fragment.pars}\nvoid main() {`)
        .replace('#include <map_fragment>', fragment.main)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = surfRoughOut;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = surfMetalOut;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( surfNormalOut, 0.0 ) ).xyz );')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= surfAoOut;\n#include <aomap_fragment>')
      injectSurfaceFeatures(shader, this.features(entry))
    }
    // Values now; textures when their pixels are ready (files read, images drawn).
    const token = ++entry.richToken
    entry.building = true
    const read = this.options.read ?? (async (path: string) => {
      const response = await fetch(this.options.url(path), { cache: 'no-store' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.text()
    })
    void (async () => {
      const slices = await richSlices(desc, layers, read, (m) => this.report(m))
      if (token !== entry.richToken) return
      const files = new Set<string>([entry.ref])
      for (const s of slices) for (const p of [s.desc.map, s.desc.normalMap, s.desc.roughnessMap, s.desc.heightMap]) if (p) files.add(p)
      for (const l of layers) if (l.material) files.add(l.material)
      entry.files = files
      writeRichValues(rich, desc, layers, slices)
      const size = richTextureSize()
      const texKey = `${size}|${JSON.stringify(slices.map((s) => [s.desc.builtin, s.desc.map, s.desc.normalMap, s.desc.roughnessMap, s.desc.heightMap]))}`
      let textures = this.richTextures.get(texKey)
      if (!textures) {
        textures = buildRichTextures(slices, size, async (path, px) => {
          try {
            return await imagePixelsAt(versionedUrl(this.options.url(path), this.textureVersion(path)), px)
          } catch (error) {
            this.report(`Texture "${path}" could not be loaded: ${(error as Error).message}`)
            return null
          }
        }, this.options.anisotropy ?? 8)
        this.richTextures.set(texKey, textures)
      }
      const built = await textures
      if (token !== entry.richToken) return
      rich.tSurfAlbedo.value = built.albedo as never
      rich.tSurfData.value = built.data as never
      entry.richKey = texKey
      entry.building = false
      this.noteLoading(entry)
      this.options.onChange?.()
    })().catch((error) => {
      this.report(`Material "${entry.ref}" could not be built: ${(error as Error).message}`)
      if (token !== entry.richToken) return
      entry.building = false
      this.noteLoading(entry)
    })
  }

  private readonly fileVersions = new Map<string, number>()
  private textureVersion(path: string): number {
    return this.fileVersions.get(path) ?? 0
  }

  /** A project file changed: materials and textures that use it load again. */
  invalidate(path: string): void {
    const texture = this.textures.invalidate(path)
    const quoted = JSON.stringify(path)
    let rich = false
    for (const key of [...this.richTextures.keys()]) {
      if (!key.includes(quoted)) continue
      this.richTextures.delete(key)
      rich = true
    }
    if (rich) this.fileVersions.set(path, (this.fileVersions.get(path) ?? 0) + 1)
    for (const entry of this.entries.values()) {
      if (entry.ref === path) void this.load(entry)
      else if ((texture || entry.rich) && entry.files.has(path)) this.apply(entry)
    }
  }

  dispose(): void {
    this.offQuality()
    for (const entry of this.entries.values()) entry.material.dispose()
    this.entries.clear()
    this.textures.dispose()
  }
}

/** True for materials owned by a MaterialLibrary (never dispose them with a mesh). */
export function isSharedMaterial(material: { userData: Record<string, unknown> }): boolean {
  return material.userData.sharedMaterial === true
}
