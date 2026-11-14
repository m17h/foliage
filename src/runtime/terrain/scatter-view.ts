/**
 * Drawing scattered things: one instanced mesh per type and level of detail
 * (thousands of trees are a handful of draw calls). Objects near the camera
 * use the detailed shape, farther ones the simple one, and they dissolve
 * out at the type's fade distance (screen-door, no sorting). Ground cover
 * (grass, flowers) is grown from its density map in 16 m cells around the
 * camera only, shrinking away at its edge. Foliage sways in the wind.
 *
 * Positions follow the ground: an object's height comes from the terrain
 * whenever its tile or the ground under it changes.
 */
import {
  Box3,
  Color,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  TextureLoader,
  Vector3,
  type Material,
  type Texture,
} from 'three'
import { MAX_COVER_TYPES, TILE, isTerrainPath, type ScatterType, type TerrainDoc } from '@shared/terrain/format'
import { tileKey, type SampleRect, type TerrainData, type TileKey } from '@shared/terrain/data'
import { hash2 } from '@shared/terrain/noise'
import { coverChannels } from '@shared/terrain/rules'
import type { ModelAssets } from '../render/models'
import { builtinShape, type BuiltinShape } from './builtins'
import { variantAt } from './plants'
import { layerSwatch } from './layer-materials'
import { keptAtDensity } from '@shared/terrain/density'
import { coverDensityCap, scatterLodScale, scatterQualityVersion } from './quality'
import { sceneWindUniform } from '../effects/wind'
import { injectWorldFog } from '../render/world/fog'

const COVER_CELL = 16
const UP = new Vector3(0, 1, 0)

export interface ScatterShared {
  time: { value: number }
  /** Linear color of the ground ground cover grows from (the terrain's first layer). */
  groundTint: { value: Color }
}

/** How a scattered type is drawn (part of its shader). */
interface FoliageOptions {
  /** Ground cover: shrinks away at its fade distance (instead of dissolving), its base takes the ground's color. */
  shrink: boolean
  /** Leaves and blades: light shines through them, they vary in color, darker toward the ground. */
  leafy: boolean
  /** Two models (near and far) cross-fade by dithering between these distances; null draws one model. */
  lod: { side: 'near' | 'far'; range: { value: [number, number] } } | null
}

const FOLIAGE_VERTEX_PARS = /* glsl */ `
attribute float sway;
uniform float uTime;
uniform float uWind;
uniform vec2 uFade;
uniform vec3 uSceneWind;
uniform vec2 uLodRange;
varying vec3 vFolTint;
varying float vFolSway;
varying float vFolLod;
varying vec3 vFolGround;
uniform vec3 uGroundTint;
`

const FOLIAGE_FRAGMENT_PARS = /* glsl */ `
uniform vec2 uFade;
varying vec3 vFolTint;
varying float vFolSway;
varying float vFolLod;
varying vec3 vFolGround;
`

/** Ground cover's colors: the blade's own, and the ground's at its base (per instance, else the terrain's first layer). */
const FOLIAGE_GROUND_COLOR = /* glsl */ `
vColor = vec4(1.0);
#ifdef USE_COLOR
  vColor.rgb *= color.rgb;
#endif
#ifdef USE_INSTANCING_COLOR
  vFolGround = instanceColor;
#else
  vFolGround = uGroundTint;
#endif
`

function foliageVertex(shrink: boolean, leafy: boolean): string {
  return /* glsl */ `
  vec3 transformed = vec3(position);
  #ifdef USE_INSTANCING
    vec3 instancePos = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
  #else
    vec3 instancePos = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  #endif
  float phase = uTime * 1.6 + instancePos.x * 0.21 + instancePos.z * 0.17;
  // Gusts roll across the land as waves, so neighbors move together and fields ripple.
  float gust = 0.6 + 0.4 * sin(uTime * 0.35 + instancePos.x * 0.013 + instancePos.z * 0.011);
  float wave = 0.5 + 0.5 * sin(dot(instancePos.xz, vec2(0.09, 0.05)) - uTime * 1.3);
  gust *= 0.65 + 0.7 * wave * wave;
  float bend = sway * sway * uWind * gust;
  transformed.x += sin(phase) * bend * 0.35;
  transformed.z += cos(phase * 0.83) * bend * 0.25;
  ${leafy && !shrink ? '// Leaves flutter: small, fast, different per vertex.\n  transformed += vec3(sin(uTime * 6.3 + position.y * 9.0 + position.x * 5.0), 0.0, cos(uTime * 5.1 + position.z * 8.0)) * 0.02 * sway * uWind * (0.5 + gust);' : ''}
  // The wind of the weather (effects/wind.ts): stronger, faster sway and a lean downwind. Zero without weather.
  if (uSceneWind.z > 0.0) {
    #ifdef USE_INSTANCING
      vec3 windLocal = transpose(mat3(instanceMatrix)) * vec3(uSceneWind.x, 0.0, uSceneWind.y);
    #else
      vec3 windLocal = vec3(uSceneWind.x, 0.0, uSceneWind.y);
    #endif
    windLocal /= max(1e-4, dot(windLocal, windLocal));
    float flutter = sin(phase * (1.0 + uSceneWind.z * 1.5)) * 0.5 + 0.5;
    float lean = sway * sway * uWind * uSceneWind.z * (0.55 + 0.45 * gust) * (0.8 + 0.4 * flutter);
    transformed.x += sin(phase) * bend * 0.35 * uSceneWind.z * 1.5 + windLocal.x * lean * 0.9;
    transformed.z += windLocal.z * lean * 0.9;
    transformed.y -= lean * lean * 0.25;
  }
  ${shrink ? 'float shrinkK = 1.0 - smoothstep(uFade.x, uFade.y, distance(cameraPosition, instancePos)); transformed *= shrinkK;' : ''}
  // Each instance its own shade and hue: some yellower, some bluer, lighter or darker.
  float folH = fract(sin(dot(instancePos.xz, vec2(12.9898, 78.233))) * 43758.5453);
  float folH2 = fract(folH * 17.31 + 0.27);
  vFolTint = ${leafy ? 'mix(vec3(0.9, 0.98, 1.08), vec3(1.12, 1.04, 0.84), folH) * (0.86 + folH2 * 0.28)' : 'vec3(0.92 + folH2 * 0.16)'};
  vFolSway = sway;
  vFolLod = smoothstep(uLodRange.x, uLodRange.y, distance(cameraPosition, instancePos));
  `
}

function foliageColor(shrink: boolean, leafy: boolean): string {
  const ground = shrink
    ? '// Blades take the color of the ground at their base and catch the light at their tips.\n  diffuseColor.rgb = mix(vFolGround, diffuseColor.rgb, smoothstep(0.0, 0.55, vFolSway)) * (0.82 + vFolSway * 0.3);'
    : leafy
      ? '// Darker low down: the sky reaches the lower branches less.\n  diffuseColor.rgb *= mix(0.8, 1.04, smoothstep(0.0, 0.7, vFolSway));'
      : ''
  return `#include <color_fragment>\n  diffuseColor.rgb *= vFolTint;\n  ${ground}\n`
}

function foliageLight(shrink: boolean): string {
  return /* glsl */ `#include <lights_fragment_end>
  #if NUM_DIR_LIGHTS > 0
  {
    // Light through leaves and blades seen against the sun, and on their unlit side.
    vec3 toSun = directionalLights[ 0 ].direction;
    float back = pow(max(dot(-geometryViewDir, toSun), 0.0), 3.0);
    float side = max(-dot(geometryNormal, toSun), 0.0);
    float through = (back * 0.55 + side * 0.18) * (0.35 + 0.65 * vFolSway);
    reflectedLight.directDiffuse += directionalLights[ 0 ].color * diffuseColor.rgb * through * ${shrink ? '0.9' : '0.6'};
  }
  #endif`
}

function foliageFade(lod: FoliageOptions['lod']): string {
  const swap = !lod ? '' : lod.side === 'near'
    ? '// The near model dissolves out across the change-over band...\n      if (vFolLod > dither) discard;'
    : '// ...where the far model dissolves in (the same dither: they never overlap or leave holes).\n      if (vFolLod <= dither) discard;'
  return /* glsl */ `#include <clipping_planes_fragment>
    {
      float fadeK = smoothstep(uFade.x, uFade.y, length(vViewPosition));
      vec2 cell = floor(gl_FragCoord.xy);
      float dither = fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715))));
      if (fadeK > dither) discard;
      ${swap}
    }`
}

/**
 * Wind sway, distance fade and the look of scattered things: each instance a
 * little different in color, darker low down (ambient occlusion toward the
 * ground), grass blending into the ground at its base and catching the light
 * at its tips, light through leaves seen against the sun, and rolling gusts.
 */
function patchFoliage(material: MeshStandardMaterial, shared: ScatterShared, wind: number, fade: [number, number], options: FoliageOptions): void {
  const { shrink, leafy, lod } = options
  const uniforms = { uTime: shared.time, uWind: { value: wind }, uFade: { value: fade }, uSceneWind: sceneWindUniform, uGroundTint: shared.groundTint, uLodRange: lod?.range ?? { value: [1e9, 1e9] } }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    injectWorldFog(shader)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FOLIAGE_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', foliageVertex(shrink, leafy))
      // Ground cover: the color of the ground under each blade comes per instance (instanceColor), not as a tint.
      .replace('#include <color_vertex>', shrink ? FOLIAGE_GROUND_COLOR : `#include <color_vertex>\nvFolGround = uGroundTint;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FOLIAGE_FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', foliageColor(shrink, leafy))
    if (leafy) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', foliageLight(shrink))
    if (!shrink) shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', foliageFade(lod))
  }
  material.customProgramCacheKey = () => `terrain-foliage-v3-${shrink ? 's' : 'd'}${leafy ? 'l' : ''}${lod ? lod.side : ''}`
}

interface Source {
  near: BufferGeometry
  far: BufferGeometry
  materials: Material[]
  /** One geometry per material for models (near and far the same). */
  parts: { geometry: BufferGeometry; material: Material }[] | null
  sink: number
  builtin: BuiltinShape | null
  /** Built-ins: their variants (instances pick one by position); others one. */
  variants?: { near: BufferGeometry; far: BufferGeometry }[]
}

interface TypeView {
  type: ScatterType
  source: Source | null
  meshes: InstancedMesh[]
  /** For each mesh: is it the near (true) or far version. */
  near: boolean[]
  /** For each mesh: which variant it draws. */
  variant: number[]
  capacity: number
  ownedMaterials: Material[]
  ownedGeometries: BufferGeometry[]
  error: string | null
  /** Distances over which near and far models cross-fade (built-ins with two models). */
  lodRange?: { value: [number, number] }
}

interface TileCache {
  /** Per object type id: instance matrices (16 floats each) and positions. */
  byType: Map<string, { matrices: Float32Array; positions: Float32Array; count: number }>
}

interface CoverCell {
  matrices: Float32Array
  /** Linear color of the ground under each blade (rgb per instance). */
  colors: Float32Array
  count: number
}

export interface ScatterViewOptions {
  url(path: string): string
  models?: ModelAssets
  /** Something loaded or changed: render again. */
  onChange(): void
  warn?(message: string): void
}

const _m = new Matrix4()
const _q = new Quaternion()
const _q2 = new Quaternion()
const _s = new Vector3()
const _p = new Vector3()
const _n = new Vector3()
const _normal: [number, number, number] = [0, 1, 0]

/** A scatter type's definition without its density (a density change keeps the meshes). */
function typeKey(type: ScatterType): string {
  return JSON.stringify({ ...type, density: undefined })
}

export class ScatterView {
  readonly group = new Group()
  private doc: TerrainDoc | null = null
  private data: TerrainData | null = null
  private readonly types = new Map<string, TypeView>()
  private readonly covers = new Map<string, TypeView>()
  private readonly tiles = new Map<TileKey, TileCache>()
  private readonly coverCells = new Map<number, CoverCell>()
  private readonly lastCamera = new Vector3(Infinity, 0, 0)
  private lastVersion = -1
  private qualityVersion = -1
  private needsRebuild = true
  private readonly textures = new Map<string, Texture>()
  /** Linear colors of the terrain's layers (ground cover takes them at its base). */
  private layerColors: Color[] = []
  readonly shared: ScatterShared = { time: { value: 0 }, groundTint: { value: new Color(0.12, 0.2, 0.06) } }
  private unsubscribers: (() => void)[] = []
  /** Instances drawn in the last update (for stats). */
  drawn = { objects: 0, cover: 0 }

  constructor(private readonly options: ScatterViewOptions) {
    this.group.name = 'Scatter'
  }

  setTerrain(doc: TerrainDoc, data: TerrainData): void {
    const layerColors = doc.layers.map((l) => new Color(layerSwatch(l.material)).multiply(new Color(l.tint)))
    if (layerColors.some((c, i) => !this.layerColors[i]?.equals(c)) || layerColors.length !== this.layerColors.length) {
      this.layerColors = layerColors
      this.coverCells.clear()
    }
    const dataChanged = data !== this.data
    this.data = data
    this.doc = doc
    // (Re)build type views whose definition changed.
    const wanted = new Map(doc.scatter.map((t) => [t.id, t]))
    for (const [id, view] of [...this.types, ...this.covers]) {
      const next = wanted.get(id)
      if (!next || typeKey(next) !== typeKey(view.type)) {
        this.disposeType(view)
        this.types.delete(id)
        this.covers.delete(id)
      } else view.type = next // Only how many are drawn changed: the meshes stay.
    }
    for (const type of doc.scatter) {
      const map = type.kind === 'cover' ? this.covers : this.types
      if (!map.has(type.id)) map.set(type.id, this.createType(type))
    }
    if (dataChanged) {
      this.tiles.clear()
      this.coverCells.clear()
    } else {
      // Scale or alignment may have changed: rebuild every tile's matrices.
      this.tiles.clear()
      this.coverCells.clear()
    }
    this.needsRebuild = true
  }

  /** The objects of a tile changed. */
  markObjects(key: TileKey): void {
    this.tiles.delete(key)
    this.needsRebuild = true
  }

  /** Ground heights changed: objects and cover on it follow. */
  markHeights(rect: SampleRect): void {
    const data = this.data
    if (!data) return
    // Objects within a tile margin (spacing) of the rect.
    const tx0 = Math.max(0, Math.floor((rect.x0 - 4) / TILE))
    const tz0 = Math.max(0, Math.floor((rect.z0 - 4) / TILE))
    const tx1 = Math.min(data.tilesPerSide - 1, Math.floor((rect.x1 + 4) / TILE))
    const tz1 = Math.min(data.tilesPerSide - 1, Math.floor((rect.z1 + 4) / TILE))
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) this.tiles.delete(tileKey(tx, tz))
    this.markCover(rect)
  }

  markCover(rect: SampleRect): void {
    const data = this.data
    if (!data) return
    const x0 = Math.floor((data.sampleX(rect.x0) - 1) / COVER_CELL)
    const z0 = Math.floor((data.sampleZ(rect.z0) - 1) / COVER_CELL)
    const x1 = Math.floor((data.sampleX(rect.x1) + 1) / COVER_CELL)
    const z1 = Math.floor((data.sampleZ(rect.z1) + 1) / COVER_CELL)
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) this.coverCells.delete(cellKey(cx, cz))
    this.needsRebuild = true
  }

  /** Re-reads a type's model or image (the file changed). */
  reloadSource(path: string): void {
    for (const view of [...this.types.values(), ...this.covers.values()]) {
      if (view.type.source === path) {
        this.disposeType(view)
        const map = view.type.kind === 'cover' ? this.covers : this.types
        map.set(view.type.id, this.createType(view.type))
      }
    }
    this.textures.get(path)?.dispose()
    this.textures.delete(path)
    this.needsRebuild = true
  }

  // --- sources ----------------------------------------------------------------------

  private createType(type: ScatterType): TypeView {
    const view: TypeView = { type, source: null, meshes: [], near: [], variant: [], capacity: 0, ownedMaterials: [], ownedGeometries: [], error: null }
    const builtin = builtinShape(type.source)
    const cover = type.kind === 'cover'
    const fade: [number, number] = cover ? [type.fadeDistance * 0.7, type.fadeDistance] : [type.fadeDistance * 0.85, type.fadeDistance]
    if (builtin) {
      const leafy = cover || !['rock', 'boulder', 'stump'].includes(type.source)
      const twoModels = !cover && builtin.far !== builtin.near
      // Near and far models cross-fade over a band past the change-over distance (see update).
      const range = { value: [1e9, 1e9] as [number, number] }
      view.lodRange = range
      const make = (side: 'near' | 'far' | null) => {
        const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 })
        if (cover) material.side = DoubleSide
        material.color.set(type.tint)
        patchFoliage(material, this.shared, type.wind, fade, { shrink: cover, leafy, lod: side ? { side, range } : null })
        view.ownedMaterials.push(material)
        return material
      }
      const materials = twoModels ? [make('near'), make('far')] : [make(null)]
      view.source = { near: builtin.near, far: builtin.far, materials, parts: null, sink: builtin.sink, builtin, variants: builtin.variants }
    } else if (/\.(glb|gltf)$/i.test(type.source)) {
      this.loadModel(view, fade)
    } else if (/\.(png|jpe?g|webp)$/i.test(type.source)) {
      this.loadBillboard(view, fade)
    } else if (!isTerrainPath(type.source)) {
      view.error = `Scatter type "${type.id}": "${type.source}" is not a built-in, a .glb/.gltf model or an image.`
      this.options.warn?.(view.error)
    }
    return view
  }

  private loadModel(view: TypeView, fade: [number, number]): void {
    const models = this.options.models
    if (!models) return
    const asset = models.get(view.type.source)
    const build = () => {
      const template = asset.data
      if (asset.state === 'error') {
        view.error = `Scatter type "${view.type.id}": ${asset.error ?? 'the model could not be loaded'}.`
        this.options.warn?.(view.error)
        return
      }
      if (!template) return
      for (const m of view.ownedMaterials) m.dispose()
      for (const g of view.ownedGeometries) g.dispose()
      view.ownedMaterials = []
      view.ownedGeometries = []
      template.scene.updateMatrixWorld(true)
      const parts: { geometry: BufferGeometry; material: Material }[] = []
      // The model's front faces -Z like model components; its base sits on the ground.
      const minY = template.bounds.isEmpty() ? 0 : template.bounds.min.y
      template.scene.traverse((object) => {
        const mesh = object as Mesh
        if (!mesh.isMesh) return
        // Characters stand as statues: skinned meshes in their rest pose.
        const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
        geometry.deleteAttribute('skinIndex')
        geometry.deleteAttribute('skinWeight')
        geometry.translate(0, -minY, 0)
        if (!geometry.getAttribute('sway')) {
          const pos = geometry.getAttribute('position')
          const height = Math.max(0.1, template.bounds.max.y - minY)
          const sway = new Float32Array(pos.count)
          for (let i = 0; i < pos.count; i++) sway[i] = Math.max(0, pos.getY(i) / height)
          geometry.setAttribute('sway', new BufferAttribute(sway, 1))
        }
        const source = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material
        const material = (source as MeshStandardMaterial).clone()
        if ((material as MeshStandardMaterial).isMeshStandardMaterial) patchFoliage(material as MeshStandardMaterial, this.shared, view.type.wind, fade, { shrink: false, leafy: false, lod: null })
        view.ownedMaterials.push(material)
        view.ownedGeometries.push(geometry)
        parts.push({ geometry, material })
      })
      if (!parts.length) {
        view.error = `Scatter type "${view.type.id}": the model has no meshes to scatter.`
        this.options.warn?.(view.error)
        return
      }
      this.clearMeshes(view)
      view.source = { near: parts[0]!.geometry, far: parts[0]!.geometry, materials: parts.map((p) => p.material), parts, sink: 0.05, builtin: null }
      this.needsRebuild = true
      this.options.onChange()
    }
    this.unsubscribers.push(asset.subscribe(build))
    build()
  }

  private loadBillboard(view: TypeView, fade: [number, number]): void {
    let texture = this.textures.get(view.type.source)
    if (!texture) {
      texture = new TextureLoader().load(this.options.url(view.type.source), (loaded) => {
        const image = loaded.image as { width: number; height: number } | undefined
        const aspect = image && image.height > 0 ? image.width / image.height : 1
        this.buildBillboard(view, loaded, aspect, fade)
      }, undefined, () => {
        view.error = `Scatter type "${view.type.id}": the image "${view.type.source}" could not be loaded.`
        this.options.warn?.(view.error)
      })
      texture.colorSpace = 'srgb'
      this.textures.set(view.type.source, texture)
    } else if (texture.image) {
      const image = texture.image as { width: number; height: number }
      this.buildBillboard(view, texture, image.height > 0 ? image.width / image.height : 1, fade)
    }
  }

  private buildBillboard(view: TypeView, texture: Texture, aspect: number, fade: [number, number]): void {
    // Two crossed upright quads, 2 m tall at scale 1, standing on the ground.
    const h = 2
    const w = h * aspect
    const positions: number[] = []
    const uvs: number[] = []
    const sways: number[] = []
    for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
      const ax = (-w / 2) * dx
      const az = (-w / 2) * dz
      const bx = (w / 2) * dx
      const bz = (w / 2) * dz
      positions.push(ax, 0, az, bx, 0, bz, bx, h, bz, ax, 0, az, bx, h, bz, ax, h, az)
      uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1)
      sways.push(0, 0, 1, 0, 1, 1)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    geometry.setAttribute('sway', new BufferAttribute(new Float32Array(sways), 1))
    geometry.computeVertexNormals()
    const material = new MeshStandardMaterial({ map: texture, alphaTest: 0.5, side: DoubleSide, roughness: 0.9 })
    material.color.set(view.type.tint)
    patchFoliage(material, this.shared, view.type.wind, fade, { shrink: false, leafy: true, lod: null })
    view.ownedMaterials.push(material)
    view.ownedGeometries.push(geometry)
    this.clearMeshes(view)
    view.source = { near: geometry, far: geometry, materials: [material], parts: null, sink: 0, builtin: null }
    this.needsRebuild = true
    this.options.onChange()
  }

  private clearMeshes(view: TypeView): void {
    for (const mesh of view.meshes) {
      mesh.removeFromParent()
      mesh.dispose()
    }
    view.meshes = []
    view.near = []
    view.variant = []
    view.capacity = 0
  }

  private disposeType(view: TypeView): void {
    this.clearMeshes(view)
    for (const m of view.ownedMaterials) m.dispose()
    for (const g of view.ownedGeometries) g.dispose()
  }

  /** Makes sure the type has instanced meshes for at least `count` instances per level. */
  private ensureCapacity(view: TypeView, count: number): void {
    const source = view.source
    if (!source || count <= view.capacity) return
    this.clearMeshes(view)
    const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(count * 1.25)))
    const cover = view.type.kind === 'cover'
    const add = (geometry: BufferGeometry, material: Material, near: boolean, variant = 0) => {
      const mesh = new InstancedMesh(geometry, material, capacity)
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.castShadow = !cover
      mesh.receiveShadow = true
      if (cover && view.source?.builtin) {
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
        mesh.instanceColor.setUsage(DynamicDrawUsage)
      }
      mesh.name = `${view.type.name}${near ? '' : ' (far)'}`
      // Clicks on scattered things select the terrain (the terrain mesh answers the ray).
      mesh.raycast = () => {}
      this.group.add(mesh)
      view.meshes.push(mesh)
      view.near.push(near)
      view.variant.push(variant)
    }
    if (source.parts) for (const part of source.parts) add(part.geometry, part.material, true)
    else {
      for (const [v, model] of (source.variants ?? [{ near: source.near, far: source.far }]).entries()) {
        add(model.near, source.materials[0]!, true, v)
        if (model.far !== model.near) add(model.far, source.materials[1] ?? source.materials[0]!, false, v)
      }
    }
    view.capacity = capacity
  }

  // --- per frame ----------------------------------------------------------------------

  private tileCache(key: TileKey): TileCache {
    let cache = this.tiles.get(key)
    if (cache) return cache
    const data = this.data!
    const doc = this.doc!
    cache = { byType: new Map() }
    const list = data.objects.get(key) ?? []
    // Entries per type and variant ("<id>#<variant>").
    const variantKey = (o: { type: string; x: number; z: number }) => `${o.type}#${variantAt(o.x, o.z, this.types.get(o.type)?.source?.variants?.length ?? 1)}`
    const counts = new Map<string, number>()
    for (const o of list) counts.set(variantKey(o), (counts.get(variantKey(o)) ?? 0) + 1)
    for (const [id, count] of counts) cache.byType.set(id, { matrices: new Float32Array(count * 16), positions: new Float32Array(count * 3), count: 0 })
    const types = new Map(doc.scatter.map((t) => [t.id, t]))
    for (const o of list) {
      const type = types.get(o.type)
      const entry = cache.byType.get(variantKey(o))!
      if (!type || type.kind !== 'object') continue
      // Density below 1 draws a stable share of them (the same ones stay as it changes).
      if (!keptAtDensity(type, o.x, o.z)) continue
      const view = this.types.get(o.type)
      const sink = (view?.source?.sink ?? 0.1) * o.scale
      const y = data.heightAt(o.x, o.z) - sink
      _q.setFromAxisAngle(UP, o.rot)
      if (type.align > 0) {
        data.normalAt(o.x, o.z, _normal)
        _n.set(_normal[0], _normal[1], _normal[2])
        _q2.setFromUnitVectors(UP, _n)
        _q2.slerp(_q.set(0, 0, 0, 1), 1 - type.align)
        _q.setFromAxisAngle(UP, o.rot).premultiply(_q2)
      }
      _m.compose(_p.set(o.x, y, o.z), _q, _s.setScalar(o.scale))
      _m.toArray(entry.matrices, entry.count * 16)
      entry.positions[entry.count * 3] = o.x
      entry.positions[entry.count * 3 + 1] = y
      entry.positions[entry.count * 3 + 2] = o.z
      entry.count++
    }
    this.tiles.set(key, cache)
    return cache
  }

  private coverCell(cx: number, cz: number, channel: number, type: ScatterType, spacing: number): CoverCell {
    const key = cellKey(cx, cz) * MAX_COVER_TYPES + channel
    let cell = this.coverCells.get(key)
    if (cell) return cell
    const data = this.data!
    const steps = Math.ceil(COVER_CELL / spacing)
    const out: number[] = []
    const colors: number[] = []
    const ground = this.layerColors
    const [s0, s1] = type.scale
    const water = this.doc?.water.enabled ? this.doc.water.level : null
    // Density (a multiple of what is painted): below 1 drops blades, above 1 adds
    // layers of blades on their own jittered grids. The same blades stay as it
    // changes, so a slider drag grows or thins the meadow without shimmering.
    const multiple = Math.min(coverDensityCap(), Math.max(0, type.density ?? 1))
    const layers = Math.max(1, Math.ceil(multiple))
    for (let layer = 0; layer < layers; layer++) {
    const share = Math.min(1, multiple - layer)
    if (share <= 0) break
    const seed = 911 + channel * 31 + layer * 1013
    for (let iz = 0; iz < steps; iz++) {
      for (let ix = 0; ix < steps; ix++) {
        const gx = cx * steps + ix
        const gz = cz * steps + iz
        const x = cx * COVER_CELL + (ix + hash2(gx, gz, seed)) * spacing
        const z = cz * COVER_CELL + (iz + hash2(gx, gz, seed + 1)) * spacing
        if (!data.inside(x, z)) continue
        const density = data.coverAt(x, z, channel)
        if (density * share <= hash2(gx, gz, seed + 2)) continue
        const y = data.heightAt(x, z) - 0.02
        if (water !== null && y < water) continue
        const s = (s0 + (s1 - s0) * hash2(gx, gz, seed + 3)) * (0.75 + 0.25 * density)
        _q.setFromAxisAngle(UP, hash2(gx, gz, seed + 4) * Math.PI * 2)
        _m.compose(_p.set(x, y, z), _q, _s.setScalar(s))
        out.push(..._m.elements)
        // The ground's color here (the paint weights of its layers), a little darker where the blade meets it.
        const w = data.paintAt(x, z, ground.length)
        let r = 0, g = 0, b = 0, t = 0
        for (let l = 0; l < w.length; l++) {
          const k = w[l]!
          if (k <= 0) continue
          r += ground[l]!.r * k
          g += ground[l]!.g * k
          b += ground[l]!.b * k
          t += k
        }
        if (t > 0) colors.push((r / t) * 0.85, (g / t) * 0.85, (b / t) * 0.85)
        else colors.push(this.shared.groundTint.value.r, this.shared.groundTint.value.g, this.shared.groundTint.value.b)
      }
    }
    }
    cell = { matrices: new Float32Array(out), colors: new Float32Array(colors), count: out.length / 16 }
    this.coverCells.set(key, cell)
    // Keep memory bounded: forget far cells (they are cheap to grow again).
    if (this.coverCells.size > 3000) {
      const first = this.coverCells.keys().next().value
      if (first !== undefined) this.coverCells.delete(first)
    }
    return cell
  }

  /**
   * Updates what is drawn for a camera at `camera` (terrain-local). Cheap
   * when nothing moved; rebuilds the instance lists after the camera moved
   * a little or anything changed.
   */
  update(camera: Vector3, frustum: Frustum | null, origin: Vector3, force = false): void {
    const data = this.data
    const doc = this.doc
    if (!data || !doc) return
    // Quality changed: ground cover regrows at the new cap.
    if (this.qualityVersion !== scatterQualityVersion()) {
      this.qualityVersion = scatterQualityVersion()
      this.coverCells.clear()
      this.needsRebuild = true
    }
    if (!force && !this.needsRebuild && camera.distanceToSquared(this.lastCamera) < 1 && this.lastVersion === data.version) return
    this.needsRebuild = false
    this.lastCamera.copy(camera)
    this.lastVersion = data.version
    let objects = 0
    const span = TILE * data.cell
    // Objects.
    for (const view of this.types.values()) {
      if (!view.source) continue
      const fade = view.type.fadeDistance
      const lodDistance = Math.min(140, fade * 0.3) * scatterLodScale()
      // Past the change-over both models are drawn over a band, dissolving into each other (no pop).
      const crossFade = !!view.lodRange && view.source.far !== view.source.near && !view.source.parts
      const band = crossFade ? lodDistance * 1.25 : lodDistance
      if (view.lodRange) view.lodRange.value = crossFade ? [lodDistance, band] : [1e9, 1e9]
      const variantCount = view.source.variants?.length ?? 1
      const perVariant: { near: Float32Array[]; far: Float32Array[]; nearCount: number; farCount: number }[] = []
      for (let variant = 0; variant < variantCount; variant++) {
      const nearList: Float32Array[] = []
      const farList: Float32Array[] = []
      let nearCount = 0
      let farCount = 0
      const scratchNear: number[] = []
      const scratchFar: number[] = []
      for (let tz = 0; tz < data.tilesPerSide; tz++) {
        for (let tx = 0; tx < data.tilesPerSide; tx++) {
          const x0 = tx * span - data.half
          const z0 = tz * span - data.half
          const dx = Math.max(x0 - camera.x, 0, camera.x - (x0 + span))
          const dz = Math.max(z0 - camera.z, 0, camera.z - (z0 + span))
          if (dx * dx + dz * dz > fade * fade) continue
          const key = tileKey(tx, tz)
          if (!data.objects.get(key)?.length) continue
          if (frustum && dx + dz > span) {
            _box.min.set(x0 + origin.x, -1e4, z0 + origin.z)
            _box.max.set(x0 + span + origin.x, 1e4, z0 + span + origin.z)
            if (!frustum.intersectsBox(_box)) continue
          }
          const entry = this.tileCache(key).byType.get(`${view.type.id}#${variant}`)
          if (!entry) continue
          const all = dx * dx + dz * dz < lodDistance * lodDistance * 0.25 && Math.hypot(Math.max(x0 + span - camera.x, camera.x - x0), Math.max(z0 + span - camera.z, camera.z - z0)) < lodDistance
          if (all) {
            nearList.push(entry.matrices.subarray(0, entry.count * 16))
            nearCount += entry.count
            continue
          }
          for (let i = 0; i < entry.count; i++) {
            const ex = entry.positions[i * 3]! - camera.x
            const ey = entry.positions[i * 3 + 1]! - camera.y
            const ez = entry.positions[i * 3 + 2]! - camera.z
            const d2 = ex * ex + ey * ey + ez * ez
            if (d2 > fade * fade) continue
            if (d2 < band * band) for (let k = 0; k < 16; k++) scratchNear.push(entry.matrices[i * 16 + k]!)
            if (d2 >= lodDistance * lodDistance) for (let k = 0; k < 16; k++) scratchFar.push(entry.matrices[i * 16 + k]!)
          }
        }
      }
      nearCount += scratchNear.length / 16
      farCount = scratchFar.length / 16
      if (scratchNear.length) nearList.push(new Float32Array(scratchNear))
      if (scratchFar.length) farList.push(new Float32Array(scratchFar))
      perVariant.push({ near: nearList, far: farList, nearCount, farCount })
      }
      const singleLevel = view.source.far === view.source.near || !!view.source.parts
      let total = 0
      let nearCount = 0
      let farCount = 0
      for (const p of perVariant) {
        total = Math.max(total, singleLevel ? p.nearCount + p.farCount : Math.max(p.nearCount, p.farCount))
        nearCount += p.nearCount
        farCount += p.farCount
      }
      this.ensureCapacity(view, total)
      for (const [i, mesh] of view.meshes.entries()) {
        const p = perVariant[view.variant[i] ?? 0]!
        const lists = singleLevel ? [...p.near, ...p.far] : view.near[i] ? p.near : p.far
        let offset = 0
        const array = mesh.instanceMatrix.array as Float32Array
        for (const list of lists) {
          array.set(list, offset)
          offset += list.length
        }
        mesh.count = offset / 16
        mesh.instanceMatrix.clearUpdateRanges()
        mesh.instanceMatrix.addUpdateRange(0, offset)
        mesh.instanceMatrix.needsUpdate = true
        mesh.visible = mesh.count > 0
      }
      objects += nearCount + farCount
    }
    // Cover.
    let cover = 0
    const channels = coverChannels(doc)
    for (const view of this.covers.values()) {
      if (!view.source) continue
      const channel = channels.get(view.type.id)
      if (channel === undefined) continue
      const radius = view.type.fadeDistance
      const spacing = Math.max(0.3, view.type.spacing > 0 ? view.type.spacing : 0.55)
      const cx0 = Math.floor((camera.x - radius) / COVER_CELL)
      const cx1 = Math.floor((camera.x + radius) / COVER_CELL)
      const cz0 = Math.floor((camera.z - radius) / COVER_CELL)
      const cz1 = Math.floor((camera.z + radius) / COVER_CELL)
      const cells: CoverCell[] = []
      let count = 0
      for (let cz = cz0; cz <= cz1; cz++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const dx = Math.max(cx * COVER_CELL - camera.x, 0, camera.x - (cx + 1) * COVER_CELL)
          const dz = Math.max(cz * COVER_CELL - camera.z, 0, camera.z - (cz + 1) * COVER_CELL)
          if (dx * dx + dz * dz > radius * radius) continue
          if (cx * COVER_CELL > data.half || (cx + 1) * COVER_CELL < -data.half || cz * COVER_CELL > data.half || (cz + 1) * COVER_CELL < -data.half) continue
          if (frustum && dx + dz > COVER_CELL) {
            _box.min.set(cx * COVER_CELL + origin.x, -1e4, cz * COVER_CELL + origin.z)
            _box.max.set((cx + 1) * COVER_CELL + origin.x, 1e4, (cz + 1) * COVER_CELL + origin.z)
            if (!frustum.intersectsBox(_box)) continue
          }
          const cell = this.coverCell(cx, cz, channel, view.type, spacing)
          if (cell.count) {
            cells.push(cell)
            count += cell.count
          }
        }
      }
      this.ensureCapacity(view, count)
      const mesh = view.meshes[0]
      if (!mesh) continue
      const array = mesh.instanceMatrix.array as Float32Array
      let offset = 0
      const tints = mesh.instanceColor?.array as Float32Array | undefined
      for (const cell of cells) {
        array.set(cell.matrices, offset)
        tints?.set(cell.colors, (offset / 16) * 3)
        offset += cell.matrices.length
      }
      mesh.count = offset / 16
      if (mesh.instanceColor) {
        mesh.instanceColor.clearUpdateRanges()
        mesh.instanceColor.addUpdateRange(0, mesh.count * 3)
        mesh.instanceColor.needsUpdate = true
      }
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, offset)
      mesh.instanceMatrix.needsUpdate = true
      mesh.visible = mesh.count > 0
      cover += mesh.count
    }
    this.drawn = { objects, cover }
  }

  /** Errors of scatter types (missing models...). */
  problems(): string[] {
    return [...this.types.values(), ...this.covers.values()].map((v) => v.error).filter((e): e is string => !!e)
  }

  /** Collider shapes of a type (built-ins; models get a cylinder from their size). */
  colliderOf(typeId: string): BuiltinShape['collider'] | null {
    const view = this.types.get(typeId)
    if (!view || !view.type.collider) return null
    if (view.source?.builtin) return view.source.builtin.collider
    const geometry = view.source?.near
    if (!geometry) return null
    geometry.computeBoundingBox()
    const box = geometry.boundingBox!
    const radius = Math.max(0.1, Math.min(box.max.x - box.min.x, box.max.z - box.min.z) * 0.25)
    return { kind: 'cylinder', radius, height: Math.max(0.2, box.max.y - box.min.y) }
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.unsubscribers = []
    for (const view of [...this.types.values(), ...this.covers.values()]) this.disposeType(view)
    this.types.clear()
    this.covers.clear()
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
    this.group.removeFromParent()
  }
}

const _box = new Box3()

function cellKey(cx: number, cz: number): number {
  return (cz + 4096) * 8192 + (cx + 4096)
}

