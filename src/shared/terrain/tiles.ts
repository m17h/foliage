/**
 * Tile files of a terrain (see format.ts): encoding, decoding with
 * corruption checks, and loading / saving a whole terrain through plain
 * read and write functions (the editor's project bridge, the game's
 * fetch, Node's fs in tests).
 *
 * Every tile file:
 *   "TRN1"  magic
 *   u8      kind ('h' 'p' 'c' 'o')
 *   u8      codec version (1)
 *   u16     width, u16 height (samples in this tile; objects: 0, 0)
 *   u32     payload length (before compression)
 *   u32     CRC-32 of the payload
 *   ...     zlib-compressed payload
 *
 * Payloads:
 *   h  f32 min, f32 max, then width*height u16 heights quantized between
 *      min and max, stored as differences from the sample to the left
 *      (smooth ground compresses several times smaller)
 *   p  8 planes of width*height u8 weights
 *   c  4 planes of width*height u8 densities
 *   o  u16 type count, types as (u8 length, utf-8 id), u32 count, then per
 *      object: u8 type, u8 turn (1/256 of a full turn), u16 scale (1/1000),
 *      u16 x, u16 z (1/65535 of the tile's span)
 *
 * The tile pack (tiles.pack) holds every tile file of a terrain in one, so
 * a game loads a terrain with one request instead of thousands. The editor
 * rewrites it in the background after saves and before Play; tile files stay
 * the source of truth (the editor reads those, and fixes a pack that is out
 * of date when it opens the terrain).
 *   "TRNP"  magic, u8 version (1), u32 entry count
 *   per entry: u8 kind, u16 tx, u16 tz, u32 byte length
 *   ...     the tile files, one after another, in entry order
 */
import { crc32 } from '../pixel/png'
import { deflate, inflate } from '../pixel/zlib'
import { MAX_COVER_TYPES, MAX_LAYERS, TILE, tileFileName, tilePackPath, terrainDataDir, type TerrainDoc, type TileKind } from './format'
import { tileKey, tileOf, TerrainData, type ScatterInstance, type TileKey } from './data'

const MAGIC = [0x54, 0x52, 0x4e, 0x31] // TRN1
const HEADER = 4 + 1 + 1 + 2 + 2 + 4 + 4
const KIND_CODE: Record<TileKind, number> = { h: 0x68, p: 0x70, c: 0x63, o: 0x6f }

export class TileError extends Error {}

/** A tile's raw contents before compression (cheap to make; compressing is the slow part, done by `wrapTile`). */
export interface TilePayload {
  kind: TileKind
  width: number
  height: number
  payload: Uint8Array
}

/** Compresses a payload into a tile file. */
export function wrapTile(p: TilePayload): Uint8Array {
  return wrap(p.kind, p.width, p.height, p.payload)
}

function wrap(kind: TileKind, width: number, height: number, payload: Uint8Array): Uint8Array {
  const body = deflate(payload, { level: 4 })
  const out = new Uint8Array(HEADER + body.length)
  const view = new DataView(out.buffer)
  out.set(MAGIC, 0)
  out[4] = KIND_CODE[kind]
  out[5] = 1
  view.setUint16(6, width, true)
  view.setUint16(8, height, true)
  view.setUint32(10, payload.length, true)
  view.setUint32(14, crc32(payload), true)
  out.set(body, HEADER)
  return out
}

function unwrap(kind: TileKind, bytes: Uint8Array): { width: number; height: number; payload: Uint8Array } {
  if (bytes.length < HEADER || MAGIC.some((m, i) => bytes[i] !== m)) throw new TileError('not a terrain tile')
  if (bytes[4] !== KIND_CODE[kind]) throw new TileError('wrong tile kind')
  if (bytes[5] !== 1) throw new TileError(`unknown tile version ${bytes[5]}`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint16(6, true)
  const height = view.getUint16(8, true)
  const length = view.getUint32(10, true)
  const crc = view.getUint32(14, true)
  if (length > 64 * 1024 * 1024) throw new TileError('tile too large')
  let payload: Uint8Array
  try {
    payload = inflate(bytes.subarray(HEADER), length + 16, length)
  } catch {
    throw new TileError('damaged (cannot decompress)')
  }
  if (payload.length !== length || crc32(payload) !== crc) throw new TileError('damaged (checksum mismatch)')
  return { width, height, payload }
}

// --- heights ---------------------------------------------------------------------------

export function encodeHeightTile(data: TerrainData, tx: number, tz: number, range: readonly [number, number]): Uint8Array {
  return wrapTile(heightPayload(data, tx, tz, range))
}

function heightPayload(data: TerrainData, tx: number, tz: number, range: readonly [number, number]): TilePayload {
  const r = data.tileRect(tx, tz)
  const w = r.x1 - r.x0
  const h = r.z1 - r.z0
  const payload = new Uint8Array(8 + w * h * 2)
  const view = new DataView(payload.buffer)
  // Widen the stored range when the tile goes beyond the document's (never clips data).
  let min = range[0]
  let max = range[1]
  for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) {
    const v = data.heights[z * data.n + x]!
    if (v < min) min = v
    if (v > max) max = v
  }
  view.setFloat32(0, min, true)
  view.setFloat32(4, max, true)
  const scale = 65535 / Math.max(1e-6, max - min)
  let o = 8
  for (let z = r.z0; z < r.z1; z++) {
    let prev = 0
    for (let x = r.x0; x < r.x1; x++) {
      const q = Math.max(0, Math.min(65535, Math.round((data.heights[z * data.n + x]! - min) * scale)))
      const d = (q - prev) & 0xffff
      prev = q
      payload[o++] = d & 0xff
      payload[o++] = d >> 8
    }
  }
  return { kind: 'h', width: w, height: h, payload }
}

export function decodeHeightTile(data: TerrainData, tx: number, tz: number, bytes: Uint8Array): void {
  const r = data.tileRect(tx, tz)
  const { width, height, payload } = unwrap('h', bytes)
  if (width !== r.x1 - r.x0 || height !== r.z1 - r.z0 || payload.length !== 8 + width * height * 2) throw new TileError('size does not match the terrain')
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  const min = view.getFloat32(0, true)
  const max = view.getFloat32(4, true)
  const step = (max - min) / 65535
  let o = 8
  for (let z = r.z0; z < r.z1; z++) {
    let prev = 0
    for (let x = r.x0; x < r.x1; x++) {
      const d = payload[o]! | (payload[o + 1]! << 8)
      o += 2
      prev = (prev + d) & 0xffff
      data.heights[z * data.n + x] = min + prev * step
    }
  }
}

// --- planes (paint, cover) ----------------------------------------------------------------

function planesPayload(kind: 'p' | 'c', planes: Uint8Array, channels: number, data: TerrainData, tx: number, tz: number): TilePayload {
  const r = data.tileRect(tx, tz)
  const w = r.x1 - r.x0
  const h = r.z1 - r.z0
  const payload = new Uint8Array(w * h * channels)
  let o = 0
  for (let c = 0; c < channels; c++) {
    const base = c * data.count
    for (let z = r.z0; z < r.z1; z++) {
      payload.set(planes.subarray(base + z * data.n + r.x0, base + z * data.n + r.x1), o)
      o += w
    }
  }
  return { kind, width: w, height: h, payload }
}

function decodePlanes(kind: 'p' | 'c', planes: Uint8Array, channels: number, data: TerrainData, tx: number, tz: number, bytes: Uint8Array): void {
  const r = data.tileRect(tx, tz)
  const { width, height, payload } = unwrap(kind, bytes)
  if (width !== r.x1 - r.x0 || height !== r.z1 - r.z0 || payload.length !== width * height * channels) throw new TileError('size does not match the terrain')
  let o = 0
  for (let c = 0; c < channels; c++) {
    const base = c * data.count
    for (let z = r.z0; z < r.z1; z++) {
      planes.set(payload.subarray(o, o + width), base + z * data.n + r.x0)
      o += width
    }
  }
}

export const encodePaintTile = (data: TerrainData, tx: number, tz: number) => wrapTile(planesPayload('p', data.paint, MAX_LAYERS, data, tx, tz))
export const decodePaintTile = (data: TerrainData, tx: number, tz: number, bytes: Uint8Array) => decodePlanes('p', data.paint, MAX_LAYERS, data, tx, tz, bytes)
export const encodeCoverTile = (data: TerrainData, tx: number, tz: number) => wrapTile(planesPayload('c', data.cover, MAX_COVER_TYPES, data, tx, tz))
export const decodeCoverTile = (data: TerrainData, tx: number, tz: number, bytes: Uint8Array) => decodePlanes('c', data.cover, MAX_COVER_TYPES, data, tx, tz, bytes)

// --- objects ------------------------------------------------------------------------------

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function encodeObjectTile(data: TerrainData, tx: number, tz: number): Uint8Array {
  return wrapTile(objectPayload(data, tx, tz))
}

function objectPayload(data: TerrainData, tx: number, tz: number): TilePayload {
  const list = data.objects.get(tileKey(tx, tz)) ?? []
  const types = [...new Set(list.map((o) => o.type))].slice(0, 255)
  const index = new Map(types.map((t, i) => [t, i]))
  const names = types.map((t) => encoder.encode(t).subarray(0, 255))
  const kept = list.filter((o) => index.has(o.type))
  const size = 2 + names.reduce((s, b) => s + 1 + b.length, 0) + 4 + kept.length * 8
  const payload = new Uint8Array(size)
  const view = new DataView(payload.buffer)
  let o = 0
  view.setUint16(o, types.length, true)
  o += 2
  for (const name of names) {
    payload[o++] = name.length
    payload.set(name, o)
    o += name.length
  }
  view.setUint32(o, kept.length, true)
  o += 4
  const span = TILE * data.cell
  const ox = tx * span - data.half
  const oz = tz * span - data.half
  const TAU = Math.PI * 2
  for (const item of kept) {
    payload[o++] = index.get(item.type)!
    payload[o++] = Math.round((((item.rot % TAU) + TAU) % TAU) / TAU * 256) & 0xff
    view.setUint16(o, Math.max(1, Math.min(65535, Math.round(item.scale * 1000))), true)
    o += 2
    view.setUint16(o, Math.max(0, Math.min(65535, Math.round(((item.x - ox) / span) * 65535))), true)
    o += 2
    view.setUint16(o, Math.max(0, Math.min(65535, Math.round(((item.z - oz) / span) * 65535))), true)
    o += 2
  }
  return { kind: 'o', width: 0, height: 0, payload }
}

export function decodeObjectTile(data: TerrainData, tx: number, tz: number, bytes: Uint8Array): ScatterInstance[] {
  const { payload } = unwrap('o', bytes)
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  try {
    let o = 0
    const typeCount = view.getUint16(o, true)
    o += 2
    const types: string[] = []
    for (let i = 0; i < typeCount; i++) {
      const len = payload[o++]!
      types.push(decoder.decode(payload.subarray(o, o + len)))
      o += len
    }
    const count = view.getUint32(o, true)
    o += 4
    if (o + count * 8 > payload.length) throw new TileError('object list is cut short')
    const span = TILE * data.cell
    const ox = tx * span - data.half
    const oz = tz * span - data.half
    const out: ScatterInstance[] = []
    for (let i = 0; i < count; i++) {
      const type = types[payload[o]!]
      const rot = (payload[o + 1]! / 256) * Math.PI * 2
      const scale = view.getUint16(o + 2, true) / 1000
      const x = ox + (view.getUint16(o + 4, true) / 65535) * span
      const z = oz + (view.getUint16(o + 6, true) / 65535) * span
      o += 8
      if (type !== undefined) out.push({ type, x, z, rot, scale })
    }
    data.objects.set(tileKey(tx, tz), out)
    return out
  } catch (error) {
    if (error instanceof TileError) throw error
    throw new TileError('object list is damaged')
  }
}

// --- whole terrains -------------------------------------------------------------------------

export interface TerrainIO {
  /** Bytes of a project file, or null when it does not exist. */
  read(path: string): Promise<Uint8Array | null>
  /** Read the tile pack when there is one (default true; the editor reads tile files). */
  pack?: boolean
}

// --- the tile pack --------------------------------------------------------------------------

const PACK_MAGIC = [0x54, 0x52, 0x4e, 0x50] // TRNP
const CODE_KIND: Record<number, TileKind> = { 0x68: 'h', 0x70: 'p', 0x63: 'c', 0x6f: 'o' }

export interface PackEntry {
  kind: TileKind
  tx: number
  tz: number
  bytes: Uint8Array
}

export function encodePack(entries: readonly PackEntry[]): Uint8Array {
  const head = 9 + entries.length * 9
  const total = entries.reduce((n, e) => n + e.bytes.length, head)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  out.set(PACK_MAGIC, 0)
  out[4] = 1
  view.setUint32(5, entries.length, true)
  let o = 9
  let d = head
  for (const e of entries) {
    out[o] = KIND_CODE[e.kind]
    view.setUint16(o + 1, e.tx, true)
    view.setUint16(o + 3, e.tz, true)
    view.setUint32(o + 5, e.bytes.length, true)
    o += 9
    out.set(e.bytes, d)
    d += e.bytes.length
  }
  return out
}

/** The tiles in a pack (views into `bytes`). Throws TileError when it is not a valid pack. */
export function decodePack(bytes: Uint8Array): PackEntry[] {
  if (bytes.length < 9 || PACK_MAGIC.some((m, i) => bytes[i] !== m)) throw new TileError('not a tile pack')
  if (bytes[4] !== 1) throw new TileError(`unknown tile pack version ${bytes[4]}`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(5, true)
  let o = 9
  let d = 9 + count * 9
  if (d > bytes.length) throw new TileError('tile pack is cut short')
  const out: PackEntry[] = []
  for (let i = 0; i < count; i++) {
    const kind = CODE_KIND[bytes[o]!]
    const length = view.getUint32(o + 5, true)
    if (!kind || d + length > bytes.length) throw new TileError('tile pack is damaged')
    out.push({ kind, tx: view.getUint16(o + 1, true), tz: view.getUint16(o + 3, true), bytes: bytes.subarray(d, d + length) })
    o += 9
    d += length
  }
  return out
}

/** Does a pack hold exactly these tile files? (`files`: tile file name -> bytes.) */
export function packMatches(pack: readonly PackEntry[], files: ReadonlyMap<string, Uint8Array>): boolean {
  if (pack.length !== files.size) return false
  for (const e of pack) {
    const f = files.get(tileFileName(e.kind, e.tx, e.tz))
    if (!f || f.length !== e.bytes.length) return false
    // The CRC in each tile's header stands for its contents.
    for (let i = 10; i < 18; i++) if (f[i] !== e.bytes[i]) return false
  }
  return true
}

export interface TileProblem {
  path: string
  error: string
}

/** Is a tile all defaults (flat at 0, layer 0, no cover, no objects)? Such tiles need no file. */
function isDefaultTile(data: TerrainData, kind: TileKind, tx: number, tz: number): boolean {
  if (kind === 'o') return (data.objects.get(tileKey(tx, tz))?.length ?? 0) === 0
  const r = data.tileRect(tx, tz)
  const n = data.n
  for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) {
    const i = z * n + x
    if (kind === 'h' && data.heights[i] !== 0) return false
    if (kind === 'p') {
      if (data.paint[i] !== 255) return false
    }
    if (kind === 'c') for (let c = 0; c < MAX_COVER_TYPES; c++) if (data.cover[c * data.count + i]) return false
  }
  return true
}

export function encodeTile(data: TerrainData, doc: Pick<TerrainDoc, 'heightRange'>, kind: TileKind, tx: number, tz: number, skipDefault = false): Uint8Array | null {
  const p = tilePayload(data, doc, kind, tx, tz, skipDefault)
  return p ? wrapTile(p) : null
}

/** A tile's uncompressed contents (null: defaults only and `skipDefault`). */
export function tilePayload(data: TerrainData, doc: Pick<TerrainDoc, 'heightRange'>, kind: TileKind, tx: number, tz: number, skipDefault = false): TilePayload | null {
  if (skipDefault && isDefaultTile(data, kind, tx, tz)) return null
  switch (kind) {
    case 'h':
      return heightPayload(data, tx, tz, doc.heightRange)
    case 'p':
      return planesPayload('p', data.paint, MAX_LAYERS, data, tx, tz)
    case 'c':
      return planesPayload('c', data.cover, MAX_COVER_TYPES, data, tx, tz)
    case 'o':
      return objectPayload(data, tx, tz)
  }
}

/** Decodes one tile into `data` (heights, paint, cover or objects). Throws TileError when damaged. */
export function decodeTile(data: TerrainData, kind: TileKind, tx: number, tz: number, bytes: Uint8Array): void {
  switch (kind) {
    case 'h':
      return decodeHeightTile(data, tx, tz, bytes)
    case 'p':
      return decodePaintTile(data, tx, tz, bytes)
    case 'c':
      return decodeCoverTile(data, tx, tz, bytes)
    case 'o':
      decodeObjectTile(data, tx, tz, bytes)
  }
}

/** Resets one tile to its defaults (its file is missing). */
export function clearTile(data: TerrainData, kind: TileKind, tx: number, tz: number): void {
  if (kind === 'o') {
    data.objects.delete(tileKey(tx, tz))
    return
  }
  const r = data.tileRect(tx, tz)
  for (let z = r.z0; z < r.z1; z++) {
    const i0 = z * data.n + r.x0
    const i1 = z * data.n + r.x1
    if (kind === 'h') data.heights.fill(0, i0, i1)
    else if (kind === 'p') {
      data.paint.fill(255, i0, i1)
      for (let l = 1; l < MAX_LAYERS; l++) data.paint.fill(0, l * data.count + i0, l * data.count + i1)
    } else for (let c = 0; c < MAX_COVER_TYPES; c++) data.cover.fill(0, c * data.count + i0, c * data.count + i1)
  }
}

export const TILE_KINDS: readonly TileKind[] = ['h', 'p', 'c', 'o']

/**
 * Loads every tile of a terrain. Missing tiles are defaults; damaged ones
 * are reported and left at defaults (the rest still loads).
 */
export async function loadTerrainData(path: string, doc: TerrainDoc, io: TerrainIO, concurrency = 16): Promise<{ data: TerrainData; problems: TileProblem[]; packed: boolean }> {
  const data = TerrainData.forDoc(doc)
  const problems: TileProblem[] = []
  const dir = terrainDataDir(path)
  if (io.pack !== false) {
    const bytes = await io.read(tilePackPath(path))
    let entries: PackEntry[] | null = null
    try {
      entries = bytes ? decodePack(bytes) : null
    } catch (error) {
      problems.push({ path: tilePackPath(path), error: `${error instanceof Error ? error.message : String(error)}; reading the tile files instead` })
    }
    if (entries) {
      for (const e of entries) {
        if (e.tx >= data.tilesPerSide || e.tz >= data.tilesPerSide) continue
        try {
          decodeTile(data, e.kind, e.tx, e.tz, e.bytes)
        } catch (error) {
          clearTile(data, e.kind, e.tx, e.tz)
          problems.push({ path: `${dir}/${tileFileName(e.kind, e.tx, e.tz)}`, error: error instanceof Error ? error.message : String(error) })
        }
      }
      data.version++
      return { data, problems, packed: true }
    }
  }
  const jobs: (() => Promise<void>)[] = []
  for (let tz = 0; tz < data.tilesPerSide; tz++) {
    for (let tx = 0; tx < data.tilesPerSide; tx++) {
      for (const kind of TILE_KINDS) {
        const file = `${dir}/${tileFileName(kind, tx, tz)}`
        jobs.push(async () => {
          const bytes = await io.read(file)
          if (!bytes) return
          try {
            decodeTile(data, kind, tx, tz, bytes)
          } catch (error) {
            clearTile(data, kind, tx, tz)
            problems.push({ path: file, error: error instanceof Error ? error.message : String(error) })
          }
        })
      }
    }
  }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) await jobs[next++]!()
  }))
  data.version++
  return { data, problems, packed: false }
}

export interface TileWrite {
  path: string
  kind: TileKind
  key: TileKey
  /** Null: the tile holds only defaults and has no file yet (nothing to write). */
  bytes: Uint8Array | null
}

/**
 * The files to write for the changed tiles (and clears the dirty sets).
 * `existing` says whether a tile already has a file: tiles holding only
 * defaults are skipped unless they do (their file must be overwritten).
 */
export function takeDirtyTiles(path: string, doc: TerrainDoc, data: TerrainData, existing: (path: string) => boolean = () => true): TileWrite[] {
  return takeDirtyPayloads(path, doc, data, existing).map(({ payload, ...w }) => ({ ...w, bytes: payload ? wrapTile(payload) : null }))
}

export interface TilePayloadWrite {
  path: string
  kind: TileKind
  key: TileKey
  payload: TilePayload | null
}

/** Like `takeDirtyTiles`, without compressing (the editor compresses in a worker). */
export function takeDirtyPayloads(path: string, doc: TerrainDoc, data: TerrainData, existing: (path: string) => boolean = () => true): TilePayloadWrite[] {
  const dir = terrainDataDir(path)
  const out: TilePayloadWrite[] = []
  for (const kind of TILE_KINDS) {
    const set = data.dirty[kind]
    for (const key of set) {
      const [tx, tz] = tileOf(key)
      const file = `${dir}/${tileFileName(kind, tx, tz)}`
      out.push({ path: file, kind, key, payload: tilePayload(data, doc, kind, tx, tz, !existing(file)) })
    }
    set.clear()
  }
  return out
}

/** Every tile file of a terrain (for a full save, e.g. a new terrain or Save As). */
export function allTiles(path: string, doc: TerrainDoc, data: TerrainData): TileWrite[] {
  for (const kind of TILE_KINDS) data.touchAll(kind)
  for (let tz = 0; tz < data.tilesPerSide; tz++) for (let tx = 0; tx < data.tilesPerSide; tx++) data.dirty.o.add(tileKey(tx, tz))
  return takeDirtyTiles(path, doc, data, () => false)
}
