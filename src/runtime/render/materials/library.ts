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
  plainMaterial,
  resolveMaterialRef,
  TEXTURE_SLOTS,
  type BuiltinMaterial,
  type MaterialDesc,
  type TextureSlot,
} from '@shared/material'
import { injectWorldFog } from '../world/fog'
import { builtinPixels, type BuiltinPixels } from './builtin-textures'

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
}

interface CachedTexture {
  texture: Texture
  ready: boolean
}

/** Images used as textures, loaded once per path and color space. */
/** Adds a version to a file URL so a changed file is fetched again, not taken from the browser cache. */
export function versionedUrl(url: string, version: number): string {
  return version ? `${url}${url.includes('?') ? '&' : '?'}v=${version}` : url
}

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
        () => this.options.onError?.(`Texture "${path}" could not be loaded.`),
      )
      texture.colorSpace = colorSpace
      texture.wrapS = texture.wrapT = RepeatWrapping
      texture.minFilter = LinearMipmapLinearFilter
      texture.generateMipmaps = true
      texture.anisotropy = this.options.anisotropy ?? 8
      texture.name = path
      entry = { texture, ready: false }
      this.cache.set(key, entry)
    }
    return entry.ready ? entry.texture : null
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
vTriPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vTriNormal = normalize( mat3( modelMatrix ) * objectNormal );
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

interface Entry {
  ref: string
  plane: boolean
  material: MeshStandardMaterial
  desc: MaterialDesc
  scale: { value: Vector2 }
  /** Paths this material depends on (its file and its textures). */
  files: Set<string>
  loading: number
}

const FALLBACK = plainMaterial('#b9bec9', 0, 0.65)

export class MaterialLibrary {
  readonly textures: TextureCache
  private readonly entries = new Map<string, Entry>()
  private readonly reported = new Set<string>()

  constructor(private readonly options: MaterialLibraryOptions) {
    this.textures = new TextureCache({
      url: options.url,
      anisotropy: options.anisotropy,
      onLoad: (path) => {
        for (const entry of this.entries.values()) if (entry.files.has(path)) this.apply(entry)
        options.onChange?.()
      },
      onError: (message) => this.report(message),
    })
  }

  private report(message: string): void {
    if (this.reported.has(message)) return
    this.reported.add(message)
    this.options.onError?.(message)
  }

  /** The shared material for a reference. `plane`: single-sided quads also cast shadows from their back. */
  get(ref: string, plane = false): MeshStandardMaterial {
    const key = `${plane ? 'p' : 'm'}|${ref}`
    let entry = this.entries.get(key)
    if (!entry) {
      const material = new MeshStandardMaterial()
      material.name = ref
      material.userData.sharedMaterial = true
      entry = { ref, plane, material, desc: FALLBACK, scale: { value: new Vector2(1, 1) }, files: new Set([ref]), loading: 0 }
      this.entries.set(key, entry)
      const builtin = builtinName(ref)
      if (builtin) entry.desc = builtinMaterial(builtin)
      this.apply(entry)
      if (!builtin) void this.load(entry)
    }
    return entry.material
  }

  private async load(entry: Entry): Promise<void> {
    const token = ++entry.loading
    const read = this.options.read ?? (async (path: string) => {
      const response = await fetch(this.options.url(path), { cache: 'no-store' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.text()
    })
    const { desc, error } = await resolveMaterialRef(entry.ref, read, FALLBACK)
    if (token !== entry.loading) return
    if (error) this.report(error)
    entry.desc = desc
    this.apply(entry)
    this.options.onChange?.()
  }

  /** Writes a description into the entry's material. */
  private apply(entry: Entry): void {
    const { material, desc } = entry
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
    const programKey = `${world ? 'world' : 'uv'}|${desc.kind}`
    const after = [map, normalMap, roughnessMap, metalnessMap, aoMap, emissiveMap].map((t) => t?.uuid ?? '')
    if (material.userData.programKey !== programKey || before.some((b, i) => (b === '') !== (after[i] === ''))) material.needsUpdate = true
    material.userData.programKey = programKey
    material.customProgramCacheKey = () => programKey
    const scale = entry.scale
    material.onBeforeCompile = (shader) => {
      injectWorldFog(shader as unknown as Shader)
      if (world) patchWorldMapping(shader as unknown as Shader, scale, water)
    }
  }

  /** A project file changed: materials and textures that use it load again. */
  invalidate(path: string): void {
    const texture = this.textures.invalidate(path)
    for (const entry of this.entries.values()) {
      if (entry.ref === path) void this.load(entry)
      else if (texture && entry.files.has(path)) this.apply(entry)
    }
  }

  dispose(): void {
    for (const entry of this.entries.values()) entry.material.dispose()
    this.entries.clear()
    this.textures.dispose()
  }
}

/** True for materials owned by a MaterialLibrary (never dispose them with a mesh). */
export function isSharedMaterial(material: { userData: Record<string, unknown> }): boolean {
  return material.userData.sharedMaterial === true
}
