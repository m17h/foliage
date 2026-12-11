/**
 * How a tilemap is drawn, the same in the editor and in Play: per chunk of
 * 32 x 32 cells and per layer, one mesh of quads per atlas and slot (so a
 * full screen of several layers is a few dozen draw calls), built when a
 * chunk first comes into view and rebuilt only when its cells change.
 *
 * Crisp at every zoom: nearest sampling from an atlas whose pictures carry
 * an extruded border (no bleeding), quads on whole cells (no seams), and the
 * whole map snapped to screen pixels with pixel-perfect cameras like
 * sprites (no shimmer while the camera moves). Animated tiles (water,
 * torches, swaying grass) swap their frames on the CPU only for chunks in
 * view, so every material (2D light masks included) sees them.
 *
 * For the 2D compositor and "sort by where things stand": every mesh says
 * `userData.sort2d` ('below' | 'above'), `userData.sortOrder` and
 * `userData.tileChunk` ({ map, normalMap }: lit layers light tiles with the
 * atlas's normal map). Without a sorter, renderOrder keeps below layers
 * under objects and above layers over them.
 */
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  OrthographicCamera,
  RGBAFormat,
  SRGBColorSpace,
  LinearSRGBColorSpace,
  UnsignedByteType,
  Vector3,
  type Camera,
  type Material,
} from 'three'
import { CHUNK, liquidFrontOf, type TilemapDoc } from '@shared/tilemap/format'
import { chunkKey, chunkOf, type ChunkKey, type TilemapData } from '@shared/tilemap/data'
import { builtinAtlasReady, type TileAtlas } from '@shared/tilemap/art/atlas'
import { chunkQuads, frameOf, MapResolver, variationColor, type Quad } from '@shared/tilemap/autotile'
import { spritePixelSnap } from '../render/sprites'
import { sheetsOf } from '@shared/tilemap/imported'
import { atlasSource, loadSheet, type ReadBytes } from './sheets'
import { requestBuiltinAtlas } from './atlas-cache'
import { onPaletteChange, paletteKey } from '@shared/kit2d/palette'
import { chunkKeysOf, chunkLights, terrainGlows, tileLightOf, type TileGlow, type TileLight } from '@shared/tilemap/lights'
import { ColorCycler, withColorCycles } from '../render/color-cycle'
import { cycleLimitProblem } from '@shared/color-cycle'
import { touchPush, type SwayMover } from '@shared/sway'
import { addSway } from '../render/sprites/sway'
import type { SwayField } from '../sway'
import { moversInMap, picSwayOf, planMeshSway, rippleFrame, stepMeshSway, type MeshSway, type PicSway } from './sway'
import { TileWater } from '../water/tile-water'

/**
 * What the 2D renderer reads from `object.userData.tileLights`: the lights of glowing tiles (torches,
 * lava) in the map's own coordinates, and the map's strength for them (shared/tilemap/lights.ts).
 */
export interface TileLights {
  points: TileLight[]
  strength: number
}

/** Below-slot meshes draw under objects (order 0), above-slot meshes over them. */
export const TILE_BELOW_ORDER = -1000
export const TILE_ABOVE_ORDER = 1000

interface AtlasTextures {
  map: DataTexture
  normalMap: DataTexture
}

const textures = new Map<TileAtlas, AtlasTextures>()

export function atlasTextures(atlas: TileAtlas): AtlasTextures {
  let t = textures.get(atlas)
  if (!t) {
    const make = (data: Uint8ClampedArray, color: boolean) => {
      const tex = new DataTexture(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), atlas.width, atlas.height, RGBAFormat, UnsignedByteType)
      tex.magFilter = NearestFilter
      tex.minFilter = NearestFilter
      tex.generateMipmaps = false
      tex.flipY = false
      tex.colorSpace = color ? SRGBColorSpace : LinearSRGBColorSpace
      tex.needsUpdate = true
      tex.name = `tiles-${atlas.look}-${atlas.view}${color ? '' : '-normal'}`
      return tex
    }
    t = { map: make(atlas.pixels, true), normalMap: make(atlas.normals, false) }
    textures.set(atlas, t)
  }
  return t
}

const SNAP = /* glsl */ `#include <project_vertex>
if ( spriteSnap.x > 0.5 && projectionMatrix[ 3 ][ 3 ] == 1.0 ) {
	// The map's origin lands on a screen pixel: every tile edge then does too.
	vec4 tileOrigin = projectionMatrix * modelViewMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
	vec2 tilePx = ( tileOrigin.xy * 0.5 + 0.5 ) * spriteSnap.yz;
	gl_Position.xy += ( floor( tilePx + 0.5 ) - tilePx ) / spriteSnap.yz * 2.0 * gl_Position.w;
}`

const materials = new Map<string, MeshBasicMaterial>()

// A new game palette: the built-in atlases of the old one go with their textures and materials
// (views draw their maps again with the new one, see TilemapView).
onPaletteChange(() => {
  const now = paletteKey()
  for (const [atlas, t] of [...textures]) {
    if (atlas.palette === undefined || atlas.palette === now) continue
    for (const [key, m] of [...materials]) if (key.startsWith(`${t.map.uuid}|`)) {
      m.dispose()
      materials.delete(key)
    }
    t.map.dispose()
    t.normalMap.dispose()
    textures.delete(atlas)
  }
})

/** Unlit, pixel-snapped tile material per atlas texture and opacity (shared); `sway` for chunks with plants that move. */
export function tileMaterial(map: DataTexture, opacity: number, sway = false): MeshBasicMaterial {
  const o = Math.round(opacity * 100) / 100
  const key = `${map.uuid}|${o}${sway ? '|sway' : ''}`
  let m = materials.get(key)
  if (!m) {
    m = makeTileMaterial(map, o, sway)
    materials.set(key, m)
  }
  return m
}

/** A new tile material (unlit, pixel-snapped); `tileMaterial` shares them. */
function makeTileMaterial(map: DataTexture, opacity: number, sway = false): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ map, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, alphaTest: 0.004, toneMapped: false, opacity })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.spriteSnap = spritePixelSnap
    shader.vertexShader = 'uniform vec3 spriteSnap;\n' + shader.vertexShader.replace('#include <project_vertex>', SNAP)
  }
  m.customProgramCacheKey = () => 'foliage-tiles'
  // Plants moving with the wind (maps with `sway`, tilemap/sway.ts).
  if (sway) addSway(m)
  m.name = 'Tiles'
  return m
}

interface ChunkMesh {
  mesh: Mesh<BufferGeometry, Material>
  /** Animated quads: [quad index, atlas pic]. */
  animated: [number, number][]
  atlas: TileAtlas
  frameKey: number
  /** Its plants that move with the wind (maps with `sway`), or null. */
  sway: MeshSway | null
}

interface ChunkEntry {
  meshes: ChunkMesh[]
}

export interface TilemapViewOptions {
  onChange?(): void
  /** Reads project files (outside tilesets the map uses); without it only built-in tiles show. */
  read?: ReadBytes
  /** Something in the map cannot show as written (too many color cycles). */
  warn?(message: string): void
}

const _v = new Vector3()

export class TilemapView {
  readonly object = new Group()
  private doc: TilemapDoc | null = null
  private data: TilemapData | null = null
  resolver: MapResolver | null = null
  /**
   * Counts outside tilesets arriving: each can change what cells mean (an own ground set is solid), so
   * whoever built colliders from the resolver before builds them again (TilemapImpl.flushPhysics).
   */
  sheetsLoaded = 0
  /** The built-in atlas is on its way: nothing draws yet. */
  waiting = false
  private atlases: TileAtlas[] = []
  private readonly sheets = new Map<string, TileAtlas>()
  private readonly loading = new Set<string>()
  /** Built chunks: key -> per layer. */
  private readonly built = new Map<ChunkKey, ChunkEntry[]>()
  private readonly stale = new Set<ChunkKey>()
  /** Lights of glowing tiles per chunk, and chunks whose lights must be gathered again (all: null). */
  private readonly lights = new Map<ChunkKey, TileLight[]>()
  private lightsStale: Set<ChunkKey> | null = null
  private glows: (TileGlow | null)[] = []
  /** Living water over the map's water tiles (the map's `water`; runtime/water). */
  readonly water = new TileWater(this.object)
  private readonly listener = (keys: ReadonlySet<ChunkKey>) => {
    this.water.invalidate()
    if (this.lightsStale) for (const k of keys) this.lightsStale.add(k)
    for (const k of keys) if (this.built.has(k)) this.stale.add(k)
    this.options.onChange?.()
  }
  private time = 0
  /** Color cycles per atlas (the map's and the tileset's), with the map's own tile materials while they cycle. */
  private readonly cycles = new Map<TileAtlas, { cycler: ColorCycler; materials: Map<string, MeshBasicMaterial> }>()
  /** Color cycle limits already reported (once each). */
  private readonly reportedLimits = new Set<string>()
  /** Wind, movers and time for plants (maps with `sway`): Play's or the editor's (runtime/sway.ts). */
  swayField: SwayField | null = null
  /** Which pictures sway (maps with `sway`). */
  private picSway: PicSway = new Map()
  /** Chunks built in the last prepare (stats). */
  lastBuilt = 0
  private disposed = false

  constructor(private readonly options: TilemapViewOptions = {}) {
    this.object.name = 'Tilemap'
    // Effects find the solid tiles under their particles in 2D (effects/tile-ground.ts).
    this.object.userData.tilemapView = this
    // The game palette changed: the built-in tiles are drawn again in its colors.
    this.stopPalette = onPaletteChange(() => {
      if (!this.disposed && this.doc && this.data) this.setMap(this.doc, this.data)
    })
  }

  private readonly stopPalette: () => void

  /** Its tile pictures are still on their way. */
  /** Outside tilesets still on their way (until they arrive their cells mean nothing solid). */
  get loadingTilesets(): boolean {
    return this.loading.size > 0
  }

  get loadingPictures(): boolean {
    return this.waiting || this.loading.size > 0
  }

  get mapDoc(): TilemapDoc | null {
    return this.doc
  }

  get mapData(): TilemapData | null {
    return this.data
  }

  /** Shows a map (or the same map with a changed description). */
  setMap(doc: TilemapDoc, data: TilemapData): void {
    if (this.data !== data) {
      this.data?.listeners.delete(this.listener)
      data.listeners.add(this.listener)
    }
    this.doc = doc
    this.data = data
    // Outside tilesets: those loaded draw now, the others when they arrive.
    const wanted = this.options.read ? sheetsOf(doc.terrains, doc.tiles) : []
    for (const path of wanted) {
      if (this.sheets.has(path) || this.loading.has(path)) continue
      this.loading.add(path)
      void loadSheet(path, doc, this.options.read!).then((atlas) => {
        this.loading.delete(path)
        if (!atlas || this.disposed) return
        this.sheets.set(path, atlas)
        this.sheetsLoaded++
        if (this.doc && this.data) this.setMap(this.doc, this.data)
      })
    }
    // The built-in atlas: here already, or on its way (meanings resolve now; chunks draw when it arrives).
    this.waiting = !builtinAtlasReady(doc.look, doc.view)
    if (this.waiting) {
      void requestBuiltinAtlas(doc.look, doc.view).then(() => {
        if (!this.disposed && this.waiting && this.doc && this.data) this.setMap(this.doc, this.data)
      })
    }
    const source = atlasSource(doc, this.sheets, this.waiting)
    this.atlases = source.atlases
    this.resolver = new MapResolver(doc, source)
    this.picSway = doc.sway ? picSwayOf(doc, this.resolver) : new Map()
    this.glows = terrainGlows(doc)
    this.lightsStale = null
    this.water.invalidate()
    this.clear()
    this.updateCycles(doc)
    this.options.onChange?.()
  }

  /** Only the map's water settings changed (shared/water): the water follows, the tiles stay as they are. */
  setWaterDoc(doc: TilemapDoc): void {
    if (!this.doc) return
    this.doc = doc
    this.options.onChange?.()
  }

  /** Gathers the lights of changed chunks (all after setMap) into `object.userData.tileLights`. */
  private updateLights(doc: TilemapDoc, data: TilemapData): void {
    const strength = tileLightOf(doc)
    const current = this.object.userData.tileLights as TileLights | undefined
    if (this.lightsStale && !this.lightsStale.size && current?.strength === strength) return
    if (!this.lightsStale) {
      this.lights.clear()
      this.lightsStale = chunkKeysOf(data)
    }
    for (const key of this.lightsStale) {
      const found = this.glows.some(Boolean) ? chunkLights(doc, data, key, this.glows) : []
      if (found.length) this.lights.set(key, found)
      else this.lights.delete(key)
    }
    this.lightsStale.clear()
    const points = [...this.lights.values()].flat()
    if (points.length && strength > 0) this.object.userData.tileLights = { points, strength } satisfies TileLights
    else delete this.object.userData.tileLights
  }

  private clear(): void {
    for (const entries of this.built.values()) for (const e of entries) for (const m of e.meshes) this.removeMesh(m)
    this.built.clear()
    this.stale.clear()
  }

  private removeMesh(m: ChunkMesh): void {
    m.mesh.removeFromParent()
    m.mesh.geometry.dispose()
  }

  /** Builds chunks in view, rebuilds changed ones and steps animations. Call before drawing. */
  prepare(camera: Camera | null, time: number, budget = 64): void {
    const doc = this.doc
    const data = this.data
    if (!doc || !data || this.disposed) return
    this.updateLights(doc, data)
    if (this.resolver) this.water.update(doc, data, this.resolver, this.options.onChange)
    if (this.waiting) return
    this.time = time
    this.stepCycles(time)
    this.lastBuilt = 0
    const want = this.visibleChunks(camera, data)
    // Changed chunks in view first.
    for (const key of [...this.stale]) {
      this.stale.delete(key)
      if (!want || want.has(key)) this.build(key)
      else this.drop(key)
    }
    if (want) {
      for (const key of want) {
        if (this.built.has(key)) continue
        if (this.lastBuilt >= budget) {
          this.options.onChange?.()
          break
        }
        this.build(key)
      }
      // Far chunks are let go (memory), with a margin so panning back is free.
      if (this.built.size > want.size * 3 + 64) for (const key of [...this.built.keys()]) if (!want.has(key)) this.drop(key)
    }
    this.animate(want)
  }

  /** Chunks the camera sees (null: all of them, for cameras we cannot bound). */
  private visibleChunks(camera: Camera | null, data: TilemapData): Set<ChunkKey> | null {
    const all = () => {
      const s = new Set<ChunkKey>()
      for (let cy = 0; cy < data.chunksY; cy++) for (let cx = 0; cx < data.chunksX; cx++) s.add(chunkKey(cx, cy))
      return s
    }
    if (!camera || !(camera as OrthographicCamera).isOrthographicCamera) return data.chunksX * data.chunksY <= 256 ? all() : all()
    const cam = camera as OrthographicCamera
    cam.updateMatrixWorld()
    this.object.updateWorldMatrix(true, false)
    // View rectangle in world units, then in map cells (map local: x right, -y down).
    const zoom = cam.zoom || 1
    const halfW = (cam.right - cam.left) / 2 / zoom
    const halfH = (cam.top - cam.bottom) / 2 / zoom
    const cx = (cam.right + cam.left) / 2 / zoom
    const cy = (cam.top + cam.bottom) / 2 / zoom
    _v.set(cx, cy, 0).applyMatrix4(cam.matrixWorld)
    const inv = this.object.matrixWorld.clone().invert()
    const a = new Vector3(_v.x - halfW, _v.y - halfH, 0).applyMatrix4(inv)
    const b = new Vector3(_v.x + halfW, _v.y + halfH, 0).applyMatrix4(inv)
    const margin = 4
    const x0 = Math.floor((Math.min(a.x, b.x) - margin) / CHUNK)
    const x1 = Math.floor((Math.max(a.x, b.x) + margin) / CHUNK)
    // Objects reach up into the chunk above them: look one chunk further down.
    const y0 = Math.floor((-Math.max(a.y, b.y) - margin) / CHUNK)
    const y1 = Math.floor((-Math.min(a.y, b.y) + margin + 4) / CHUNK)
    const out = new Set<ChunkKey>()
    for (let y = Math.max(0, y0); y <= Math.min(data.chunksY - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(data.chunksX - 1, x1); x++) out.add(chunkKey(x, y))
    return out
  }

  private drop(key: ChunkKey): void {
    const entries = this.built.get(key)
    if (!entries) return
    for (const e of entries) for (const m of e.meshes) this.removeMesh(m)
    this.built.delete(key)
  }

  private build(key: ChunkKey): void {
    const doc = this.doc!
    const data = this.data!
    const resolver = this.resolver!
    this.drop(key)
    this.lastBuilt++
    const [cx, cy] = chunkOf(key)
    const entries: ChunkEntry[] = []
    doc.layers.forEach((layer, li) => {
      const entry: ChunkEntry = { meshes: [] }
      entries.push(entry)
      if (!layer.visible) return
      const quads = chunkQuads(doc, data, resolver, li, cx, cy, [])
      if (!quads.length) return
      // Group by atlas and slot.
      const groups = new Map<string, Quad[]>()
      for (const q of quads) {
        const slot = q.slot === 1 || layer.slot === 'above' ? 1 : 0
        const k = `${q.atlas}|${slot}`
        let g = groups.get(k)
        if (!g) groups.set(k, (g = []))
        g.push(q)
      }
      for (const [k, list] of groups) {
        const [ai, slot] = k.split('|').map(Number) as [number, number]
        const atlas = this.atlases[ai]
        if (!atlas) continue
        entry.meshes.push(this.makeMesh(atlas, list, slot, li, layer.opacity, layer.slot === 'above' ? 'above' : 'below', ai))
      }
      // Side view: water and lava again over what is in them, see-through (a hero wading in a pond
      // is under its surface, not pasted on it). Behind, they stay whole, so the pond looks the same.
      const front = liquidFrontOf(doc) * layer.opacity
      if (front > 0.004 && layer.slot !== 'above') {
        const liquids = new Map<number, Quad[]>()
        for (const q of quads) {
          if (!q.liquid) continue
          let g = liquids.get(q.atlas)
          if (!g) liquids.set(q.atlas, (g = []))
          g.push(q)
        }
        for (const [ai, list] of liquids) {
          const atlas = this.atlases[ai]
          if (!atlas) continue
          const m = this.makeMesh(atlas, list, 1, li, front, 'above')
          m.mesh.name = `tiles ${li} liquid front`
          m.mesh.userData.liquidFront = true
          entry.meshes.push(m)
        }
      }
    })
    this.built.set(key, entries)
  }

  private makeMesh(atlas: TileAtlas, quads: readonly Quad[], slot: number, layer: number, opacity: number, layerSlot: string, atlasIndex = -1): ChunkMesh {
    // Bending plants show their first frame (the wind moves them instead).
    const bends = this.doc?.sway ? this.picSway.get(atlasIndex) : undefined
    const n = quads.length
    const pos = new Float32Array(n * 12)
    const uv = new Float32Array(n * 8)
    const col = new Uint8Array(n * 16)
    const index = n * 4 > 65535 ? new Uint32Array(n * 6) : new Uint16Array(n * 6)
    const animated: [number, number][] = []
    quads.forEach((q, i) => {
      const x0 = q.x
      const x1 = q.x + q.w
      const yTop = -q.y
      const yBottom = -(q.y + q.h)
      pos.set([x0, yBottom, 0, x1, yBottom, 0, x1, yTop, 0, x0, yTop, 0], i * 12)
      const pic = atlas.pics[q.pic]!
      if (pic.frames.length > 1 && pic.fps > 0) animated.push([i, q.pic])
      this.writeUv(uv, i, atlas, q, bends?.get(q.pic)?.kind === 'bend' ? pic.frames[0]! : frameOf(pic, this.time))
      if (q.shade) {
        // Corners: bottom-left, bottom-right, top-right, top-left (shade: top-left, top-right, bottom-left, bottom-right).
        const [tl, tr, bl, br] = q.shade.map((v) => Math.max(0, Math.min(255, Math.round(255 * v))))
        col.set([bl!, bl!, bl!, 255, br!, br!, br!, 255, tr!, tr!, tr!, 255, tl!, tl!, tl!, 255], i * 16)
      } else if (q.vary > 0) {
        // Corners: bottom-left, bottom-right, top-right, top-left (cells grow down).
        const corners: [number, number][] = [[q.x, q.y + q.h], [q.x + q.w, q.y + q.h], [q.x + q.w, q.y], [q.x, q.y]]
        corners.forEach(([cx, cy], k) => {
          const [r, g, b] = variationColor(q.vary, this.doc!.seed, cx, cy).map((v) => Math.max(0, Math.min(255, Math.round(255 * v))))
          col.set([r!, g!, b!, 255], i * 16 + k * 4)
        })
      } else {
        const l = Math.max(0, Math.min(255, Math.round(255 * Math.min(1, q.light))))
        for (let k = 0; k < 4; k++) col.set([l, l, l, 255], i * 16 + k * 4)
      }
      const b = i * 4
      index.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6)
    })
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(pos, 3))
    geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    geometry.setAttribute('color', new BufferAttribute(col, 4, true))
    geometry.setIndex(new BufferAttribute(index, 1))
    geometry.userData.quads = quads
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const sway = bends && this.doc?.sway ? planMeshSway(geometry, quads, atlas, atlasIndex, this.picSway, this.doc.sway, animated) : null
    const tex = atlasTextures(atlas)
    const mesh = new Mesh(geometry, this.materialFor(atlas, tex.map, opacity, !!sway?.quads.length))
    const above = slot === 1 || layerSlot === 'above'
    mesh.renderOrder = (above ? TILE_ABOVE_ORDER : TILE_BELOW_ORDER) + layer
    mesh.userData.sort2d = above ? 'above' : 'below'
    // The Gameplay kit's sorter (scene sort2d 'feet') reads sortSlot.
    mesh.userData.sortSlot = above ? 'above' : 'below'
    mesh.userData.sortOrder = layer
    mesh.userData.tileChunk = { map: tex.map, normalMap: tex.normalMap }
    mesh.userData.entityId = this.object.userData.entityId
    mesh.name = `tiles ${layer}${above ? ' above' : ''}`
    this.object.add(mesh)
    return { mesh, animated, atlas, frameKey: -1, sway }
  }

  private writeUv(uv: Float32Array, i: number, atlas: TileAtlas, q: Quad, slotIndex: number): void {
    const s = atlas.slots[slotIndex]!
    const W = atlas.width
    const H = atlas.height
    const u0 = (s.x + q.u0 * s.w) / W
    const u1 = (s.x + q.u1 * s.w) / W
    const vTop = (s.y + q.v0 * s.h) / H
    const vBottom = (s.y + q.v1 * s.h) / H
    // Corners: bottom-left, bottom-right, top-right, top-left (texture rows grow downwards).
    uv.set([u0, vBottom, u1, vBottom, u1, vTop, u0, vTop], i * 8)
  }

  private animate(want: Set<ChunkKey> | null): void {
    // Plants of maps with `sway` move with the wind and what walks through them.
    const field = this.doc?.sway && this.swayField?.active ? this.swayField : null
    if (this.doc?.sway && this.swayField) this.object.updateWorldMatrix(true, false)
    const e = this.object.matrixWorld.elements
    const local = field && field.movers.length ? moversInMap(field.movers, e) : []
    for (const [key, entries] of this.built) {
      if (want && !want.has(key)) continue
      for (const en of entries) for (const m of en.meshes) {
        if (m.sway && this.swayField && this.doc?.sway && stepMeshSway(m.mesh.geometry, m.sway, this.swayField, e, local, this.doc.sway)) this.options.onChange?.()
      }
    }
    for (const [key, entries] of this.built) {
      if (want && !want.has(key)) continue
      for (const e of entries) for (const m of e.meshes) {
        if (!m.animated.length) continue
        const ripple = field ? m.sway?.ripple : undefined
        const frameKey = Math.floor((ripple?.size ? field!.time : this.time) * 24)
        if (frameKey === m.frameKey) continue
        m.frameKey = frameKey
        const attr = m.mesh.geometry.getAttribute('uv') as BufferAttribute
        const arr = attr.array as Float32Array
        const quads = m.mesh.geometry.userData.quads as Quad[]
        let changed = false
        for (const [i, picId] of m.animated) {
          const pic = m.atlas.pics[picId]!
          const before = arr[i * 8]!
          const beforeV = arr[i * 8 + 1]!
          const r = ripple?.get(i)
          this.writeUv(arr, i, m.atlas, quads[i]!, r === undefined ? frameOf(pic, this.time) : pic.frames[this.rippleFrameOf(m.sway!, r, pic.frames.length, field!, local)]!)
          if (arr[i * 8] !== before || arr[i * 8 + 1] !== beforeV) changed = true
        }
        if (changed) {
          attr.needsUpdate = true
          this.options.onChange?.()
        }
      }
    }
  }

  // --- color cycles ------------------------------------------------------------------------

  /** The map's cycles changed (or its atlases): one cycler per atlas whose tiles cycle. */
  private updateCycles(doc: TilemapDoc): void {
    const keep = new Set<TileAtlas>()
    for (const atlas of this.atlases) {
      if (!doc.cycles?.length && !atlas.cycles?.length) continue
      let entry = this.cycles.get(atlas)
      if (!entry) this.cycles.set(atlas, (entry = { cycler: new ColorCycler(), materials: new Map() }))
      if (entry.cycler.set(doc.cycles, atlas.cycles)) {
        const limit = cycleLimitProblem('tile map', doc.cycles, atlas.cycles)
        if (limit && !this.reportedLimits.has(limit)) {
          this.reportedLimits.add(limit)
          this.options.warn?.(limit)
        }
      }
      entry.cycler.setTime(this.time)
      if (entry.cycler.active) keep.add(atlas)
    }
    for (const [atlas, entry] of this.cycles) {
      if (keep.has(atlas)) continue
      for (const m of entry.materials.values()) m.dispose()
      this.cycles.delete(atlas)
    }
  }

  /** The shared tile material, or this map's own one while the atlas's tiles cycle colors. */
  private materialFor(atlas: TileAtlas, map: DataTexture, opacity: number, sway = false): MeshBasicMaterial {
    const entry = this.cycles.get(atlas)
    if (!entry) return tileMaterial(map, opacity, sway)
    const o = Math.round(opacity * 100) / 100
    const key = `${o}${sway ? '|sway' : ''}`
    let m = entry.materials.get(key)
    if (!m) entry.materials.set(key, (m = withColorCycles(makeTileMaterial(map, o, sway), entry.cycler.uniforms)))
    return m
  }

  /** Shows the colors at `time` seconds; whether what shows changed. */
  stepCycles(time: number): boolean {
    let changed = false
    for (const { cycler } of this.cycles.values()) if (cycler.setTime(time)) changed = true
    return changed
  }

  /** Some tiles of the map cycle colors (the editor keeps redrawing while they show). */
  get cyclingColors(): boolean {
    return this.cycles.size > 0
  }

  /** Frame of a rippling tile (tall grass) at its cell, bent where a gust passes or something walks through. */
  private rippleFrameOf(sway: MeshSway, k: number, frames: number, field: SwayField, local: readonly SwayMover[]): number {
    const lx = sway.rippleAt[k * 2]!
    const ly = sway.rippleAt[k * 2 + 1]!
    const e = this.object.matrixWorld.elements
    const touch = this.doc?.sway?.touch ?? 0
    const push = local.length && touch > 0 ? touch * touchPush({ x: lx, bottom: ly - 0.5, halfW: 0.5, height: 1 }, local, field.topDown) : 0
    return rippleFrame(frames, field, e[12]! + lx * e[0]!, e[13]! + ly * e[5]!, push)
  }

  /** Is anything animated in view (the editor redraws for it only then)? */
  get animating(): boolean {
    for (const entries of this.built.values()) for (const e of entries) for (const m of e.meshes) if (m.animated.length) return true
    return false
  }

  /** Counts for stats: chunks built, meshes, quads. */
  stats(): { chunks: number; meshes: number; quads: number } {
    let meshes = 0
    let quads = 0
    for (const entries of this.built.values()) for (const e of entries) for (const m of e.meshes) {
      meshes++
      quads += (m.mesh.geometry.userData.quads as Quad[]).length
    }
    return { chunks: this.built.size, meshes, quads }
  }

  dispose(): void {
    this.disposed = true
    this.stopPalette()
    this.data?.listeners.delete(this.listener)
    this.water.dispose()
    this.clear()
    for (const entry of this.cycles.values()) for (const m of entry.materials.values()) m.dispose()
    this.cycles.clear()
    this.object.removeFromParent()
  }
}
