/**
 * Chunk files of a tilemap (see format.ts): plain text, one per 32 x 32
 * chunk, holding every layer that has something there:
 *
 *   foliage.tilemap-chunk 1
 *   @ground
 *   0707070707...   32 rows of 32 cells, two characters a cell
 *   @walls
 *   ....0e0e....
 *
 * A cell is two characters of `0-9 a-z A-Z - _` (64 symbols, 4096 values,
 * high digit first): "01" is the map's first terrain, "4a" (= 256 + 10)
 * its eleventh explicit tile; ".." is empty. Rows are lines, so a diff of a
 * painted path shows the rows it crossed. Layers are named, so adding or
 * reordering layers in the description keeps chunks valid.
 */
import { CHUNK, chunkFileName, tilemapDataDir, type TilemapDoc } from './format'
import { chunkKey, chunkOf, TilemapData, type ChunkKey } from './data'

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_'
const VALUE = new Int16Array(128).fill(-1)
for (let i = 0; i < DIGITS.length; i++) VALUE[DIGITS.charCodeAt(i)] = i
const HEADER = 'foliage.tilemap-chunk 1'

export class ChunkError extends Error {}

export function encodeCell(v: number): string {
  if (v === 0) return '..'
  return DIGITS[(v >> 6) & 63]! + DIGITS[v & 63]!
}

/** A chunk's text: null when every layer is empty there (no file needed). */
export function encodeChunk(doc: Pick<TilemapDoc, 'layers'>, data: TilemapData, key: ChunkKey): string | null {
  const parts: string[] = [HEADER]
  let any = false
  doc.layers.forEach((layer, li) => {
    const cells = data.chunk(li, key)
    if (!cells || cells.every((v) => v === 0)) return
    any = true
    parts.push('@' + layer.id)
    for (let y = 0; y < CHUNK; y++) {
      let row = ''
      for (let x = 0; x < CHUNK; x++) row += encodeCell(cells[y * CHUNK + x]!)
      parts.push(row)
    }
  })
  return any ? parts.join('\n') + '\n' : null
}

/** Reads a chunk's text into `data` (layers the description no longer has are skipped). Throws ChunkError when damaged. */
export function decodeChunk(doc: Pick<TilemapDoc, 'layers'>, data: TilemapData, key: ChunkKey, text: string): void {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== HEADER) throw new ChunkError('not a tilemap chunk')
  const index = new Map(doc.layers.map((l, i) => [l.id, i]))
  const found = new Map<number, Uint16Array>()
  let i = 1
  while (i < lines.length) {
    const line = lines[i]!.trim()
    if (!line) {
      i++
      continue
    }
    if (!line.startsWith('@')) throw new ChunkError(`line ${i + 1}: expected "@<layer>"`)
    const layer = index.get(line.slice(1))
    const cells = new Uint16Array(CHUNK * CHUNK)
    for (let y = 0; y < CHUNK; y++) {
      const row = lines[i + 1 + y]
      if (row === undefined || row.length < CHUNK * 2) throw new ChunkError(`layer ${line.slice(1)}: row ${y + 1} is cut short`)
      for (let x = 0; x < CHUNK; x++) {
        const a = row.charCodeAt(x * 2)
        const b = row.charCodeAt(x * 2 + 1)
        if (a === 46 && b === 46) continue
        const hi = a < 128 ? VALUE[a]! : -1
        const lo = b < 128 ? VALUE[b]! : -1
        if (hi < 0 || lo < 0) throw new ChunkError(`layer ${line.slice(1)}: row ${y + 1} has "${row.slice(x * 2, x * 2 + 2)}"`)
        cells[y * CHUNK + x] = hi * 64 + lo
      }
    }
    if (layer !== undefined) found.set(layer, cells)
    i += 1 + CHUNK
  }
  data.batch(() => {
    for (let l = 0; l < doc.layers.length; l++) data.setChunk(l, key, found.get(l) ?? null)
  })
}

export interface TilemapIO {
  /** Text of a project file, or null when it does not exist. */
  read(path: string): Promise<string | null>
  /** Names of the files in a folder (null: cannot list, every chunk is tried). */
  list?(dir: string): Promise<string[] | null>
}

export interface ChunkProblem {
  path: string
  error: string
}

/** Loads every chunk of a map. Missing chunks are empty; damaged ones are reported and left empty. */
export async function loadTilemapData(path: string, doc: TilemapDoc, io: TilemapIO, concurrency = 24): Promise<{ data: TilemapData; problems: ChunkProblem[]; files: Set<string> }> {
  const data = TilemapData.forDoc(doc)
  const problems: ChunkProblem[] = []
  const files = new Set<string>()
  const dir = tilemapDataDir(path)
  let names: string[] | null = null
  if (io.list) names = await io.list(dir).catch(() => null)
  const keys: ChunkKey[] = []
  if (names) {
    for (const n of names) {
      const m = /^(\d+)-(\d+)\.chunk$/.exec(n)
      if (m && Number(m[1]) < data.chunksX && Number(m[2]) < data.chunksY) keys.push(chunkKey(Number(m[1]), Number(m[2])))
    }
  } else {
    for (let cy = 0; cy < data.chunksY; cy++) for (let cx = 0; cx < data.chunksX; cx++) keys.push(chunkKey(cx, cy))
  }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, keys.length) }, async () => {
    while (next < keys.length) {
      const key = keys[next++]!
      const [cx, cy] = chunkOf(key)
      const file = `${dir}/${chunkFileName(cx, cy)}`
      const text = await io.read(file)
      if (text === null) continue
      files.add(file)
      try {
        decodeChunk(doc, data, key, text)
      } catch (error) {
        problems.push({ path: file, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }))
  data.dirty.clear()
  return { data, problems, files }
}

export interface ChunkWrite {
  path: string
  key: ChunkKey
  /** Null: the chunk is empty now (delete its file). */
  text: string | null
}

/** The files to write for changed chunks (clears the dirty set). */
export function takeDirtyChunks(path: string, doc: TilemapDoc, data: TilemapData): ChunkWrite[] {
  const dir = tilemapDataDir(path)
  const out: ChunkWrite[] = []
  for (const key of data.dirty) {
    const [cx, cy] = chunkOf(key)
    out.push({ path: `${dir}/${chunkFileName(cx, cy)}`, key, text: encodeChunk(doc, data, key) })
  }
  data.dirty.clear()
  return out
}

/** Every non-empty chunk (a new map, Save As). */
export function allChunks(path: string, doc: TilemapDoc, data: TilemapData): ChunkWrite[] {
  for (const key of data.usedChunks()) data.dirty.add(key)
  return takeDirtyChunks(path, doc, data)
}
