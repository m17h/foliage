/**
 * SPZ (Niantic's compressed splat format, MIT): gzip around a 16-byte header
 * and quantised streams. About 10x smaller than PLY at nearly the same look.
 *
 * Header: magic "NGSP" (0x5053474e LE), version (1..3 read; 3 written),
 * count, SH degree, fractional bits, flags (1 = antialiased), reserved.
 * Streams: positions (24-bit fixed point; float16 in v1), alpha (u8),
 * colour (u8: dc * 0.15 + 0.5), scale (u8: (log s + 10) * 16), rotation
 * (v1/v2: xyz u8 with w >= 0; v3: smallest-three in a u32), SH (u8:
 * coefficient-major, channel innermost, (v - 128) / 128).
 * Version 4 (May 2026: Postshot, Niantic's converter, Scaniverse) keeps the
 * same quantisation (v3 rotations) but stores each stream zstd-compressed
 * after a 32-byte header and a table of contents; it is read with fzstd
 * (MIT, pure JavaScript, so reading stays synchronous everywhere).
 * Which way is up depends on the tool (Niantic writes RUB, y up; World
 * Labs' Marble writes OpenCV, y down): readers report 'unknown' and the
 * frame is guessed from the data (./orient.ts).
 */
import { gunzipSync, gzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { decompress as zstdDecompress } from 'fzstd'
import { SH_C0, createCloud, shCoeffCount, type SplatCloud } from '../data'
import { SplatFileError, checkCount, normalizeQuat, progressTicker, type ReadSplatOptions, type SplatFileInfo, type WriteSplatOptions } from './common'

const MAGIC = 0x5053474e
const HEADER = 16
const COLOR_SCALE = 0.15
const SH_VECTORS = [0, 3, 8, 15, 24]

export function looksLikeSpz(bytes: Uint8Array): boolean {
  // gzip magic, or a raw (v4) header.
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return true
  return bytes.length >= 4 && bytes[0] === 0x4e && bytes[1] === 0x47 && bytes[2] === 0x53 && bytes[3] === 0x50
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15, e = (h & 0x7c00) >> 10, f = h & 0x03ff
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024)
  if (e === 0x1f) return f ? NaN : (s ? -1 : 1) * Infinity
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024)
}

interface SpzParts {
  version: number
  count: number
  storedDegree: number
  fractionalBits: number
  flags: number
  pos: Uint8Array
  alpha: Uint8Array
  col: Uint8Array
  scl: Uint8Array
  rot: Uint8Array
  sh: Uint8Array
}

/** Version 4: a raw 32-byte header, a table of contents (16 bytes per stream) and zstd streams. */
function partsV4(bytes: Uint8Array, name: string): SpzParts {
  if (bytes.byteLength < 32) throw new SplatFileError(`"${name}" is too short to be an SPZ file.`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const version = view.getUint32(4, true)
  if (version !== 4) throw new SplatFileError(`"${name}" is SPZ version ${version}, which Foliage does not read. Save it as SPZ (version 2 to 4) or PLY.`)
  const count = view.getUint32(8, true)
  const storedDegree = view.getUint8(12)
  const fractionalBits = view.getUint8(13)
  const flags = view.getUint8(14)
  const numStreams = view.getUint8(15)
  const toc = view.getUint32(16, true)
  checkCount(count, name)
  if (storedDegree > 4) throw new SplatFileError(`"${name}" says its colour detail is degree ${storedDegree}, which is not valid.`)
  const shPer = SH_VECTORS[storedDegree]!
  const sizes = [count * 9, count, count * 3, count * 3, count * 4, count * shPer * 3]
  if (toc + numStreams * 16 > bytes.byteLength) throw new SplatFileError(`"${name}" is cut short in its table of contents.`)
  let offset = toc + numStreams * 16
  let entry = 0
  const streams: Uint8Array[] = []
  for (const size of sizes) {
    if (size === 0) {
      streams.push(new Uint8Array(0))
      continue
    }
    if (entry >= numStreams) throw new SplatFileError(`"${name}" has fewer data streams than its header needs: the file is damaged.`)
    const compressed = Number(view.getBigUint64(toc + entry * 16, true))
    entry++
    if (offset + compressed > bytes.byteLength) throw new SplatFileError(`"${name}" is cut short in stream ${entry}. Download or export it again.`)
    let out: Uint8Array
    try {
      out = zstdDecompress(bytes.subarray(offset, offset + compressed), new Uint8Array(size))
    } catch (e) {
      throw new SplatFileError(`"${name}" has a damaged data stream (${(e as Error).message}).`)
    }
    if (out.byteLength < size) throw new SplatFileError(`"${name}" has a data stream shorter than ${count.toLocaleString('en-US')} splats need: the file is damaged.`)
    streams.push(out)
    offset += compressed
  }
  return { version, count, storedDegree, fractionalBits, flags, pos: streams[0]!, alpha: streams[1]!, col: streams[2]!, scl: streams[3]!, rot: streams[4]!, sh: streams[5]! }
}

/** Versions 1 to 3: one gzip stream with the header inside. */
function partsGzip(bytes: Uint8Array, name: string): SpzParts {
  let raw: Uint8Array
  try {
    raw = gunzipSync(bytes)
  } catch {
    throw new SplatFileError(`"${name}" looks like an SPZ file but could not be decompressed: it is damaged or cut short.`)
  }
  if (raw.byteLength < HEADER) throw new SplatFileError(`"${name}" is too short to be an SPZ file.`)
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  if (view.getUint32(0, true) !== MAGIC) throw new SplatFileError(`"${name}" is a gzip file but not an SPZ splat.`)
  const version = view.getUint32(4, true)
  const count = view.getUint32(8, true)
  const storedDegree = view.getUint8(12)
  const fractionalBits = view.getUint8(13)
  const flags = view.getUint8(14)
  if (version < 1 || version > 3) throw new SplatFileError(`"${name}" is SPZ version ${version} inside gzip, which Foliage does not read. Use SPZ version 2 to 4, or PLY.`)
  if (storedDegree > 4) throw new SplatFileError(`"${name}" says its colour detail is degree ${storedDegree}, which is not valid.`)
  checkCount(count, name)
  const posSize = count * 3 * (version === 1 ? 2 : 3)
  const rotSize = count * (version === 3 ? 4 : 3)
  const shPer = SH_VECTORS[storedDegree]!
  const shSize = count * shPer * 3
  const lodSize = flags & 0x80 ? count * 6 : 0
  const expected = HEADER + posSize + count + count * 3 + count * 3 + rotSize + shSize + lodSize
  if (raw.byteLength < expected) {
    throw new SplatFileError(`"${name}" is cut short: ${count.toLocaleString('en-US')} splats need ${expected} bytes, the file has ${raw.byteLength}.`)
  }
  let o = HEADER
  const pos = raw.subarray(o, (o += posSize))
  const alpha = raw.subarray(o, (o += count))
  const col = raw.subarray(o, (o += count * 3))
  const scl = raw.subarray(o, (o += count * 3))
  const rot = raw.subarray(o, (o += rotSize))
  const sh = raw.subarray(o, (o += shSize))
  return { version, count, storedDegree, fractionalBits, flags, pos, alpha, col, scl, rot, sh }
}

export function readSpz(bytes: Uint8Array, name: string, options: ReadSplatOptions = {}): { cloud: SplatCloud; info: SplatFileInfo } {
  const v4 = bytes[0] === 0x4e && bytes[1] === 0x47 && bytes[2] === 0x53 && bytes[3] === 0x50
  const parts = v4 ? partsV4(bytes, name) : partsGzip(bytes, name)
  const { count, storedDegree, fractionalBits, flags, pos, alpha, col, scl, rot, sh } = parts
  const version = parts.version
  const shPer = SH_VECTORS[storedDegree]!
  const degree = options.skipSH ? 0 : Math.min(3, storedDegree)
  const cloud = createCloud(count, degree)
  const fixed = 1 / (1 << fractionalBits)
  const tick = progressTicker(count, options.onProgress)
  const q = cloud.rotations
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) {
      if (version === 1) {
        const b = i * 6 + a * 2
        cloud.positions[i * 3 + a] = halfToFloat(pos[b]! | (pos[b + 1]! << 8))
      } else {
        const b = i * 9 + a * 3
        cloud.positions[i * 3 + a] = (((pos[b]! << 8) | (pos[b + 1]! << 16) | (pos[b + 2]! << 24)) >> 8) * fixed
      }
      cloud.scales[i * 3 + a] = Math.exp(scl[i * 3 + a]! / 16 - 10)
      const dc = (col[i * 3 + a]! / 255 - 0.5) / COLOR_SCALE
      cloud.colors[i * 3 + a] = 0.5 + SH_C0 * dc
    }
    cloud.opacities[i] = alpha[i]! / 255
    if (version >= 3) {
      const packed = (rot[i * 4]! | (rot[i * 4 + 1]! << 8) | (rot[i * 4 + 2]! << 16) | (rot[i * 4 + 3]! << 24)) >>> 0
      const largest = packed >>> 30
      const dec = (v: number) => {
        const m = Math.SQRT1_2 * ((v & 511) / 511)
        return v & 512 ? -m : m
      }
      const vals = [dec((packed >>> 20) & 1023), dec((packed >>> 10) & 1023), dec(packed & 1023)]
      let k = 0, sum = 0
      for (let j = 0; j < 4; j++) {
        if (j === largest) continue
        q[i * 4 + j] = vals[k]!
        sum += vals[k]! * vals[k]!
        k++
      }
      q[i * 4 + largest] = Math.sqrt(Math.max(0, 1 - sum))
    } else {
      const x = rot[i * 3]! / 127.5 - 1, y = rot[i * 3 + 1]! / 127.5 - 1, z = rot[i * 3 + 2]! / 127.5 - 1
      q[i * 4] = x
      q[i * 4 + 1] = y
      q[i * 4 + 2] = z
      q[i * 4 + 3] = Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))
    }
    normalizeQuat(q, i)
    tick(i)
  }
  if (cloud.sh) {
    const n = shCoeffCount(cloud.sh.degree)
    const out = cloud.sh.coeffs
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < n * 3; k++) out[i * n * 3 + k] = (sh[i * shPer * 3 + k]! - 128) / 128
    }
  }
  options.onProgress?.(1)
  return { cloud, info: { format: 'spz', upHint: 'unknown', notes: [`SPZ version ${version}`, ...(flags & 1 ? ['antialiased'] : [])] } }
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)))
}

/** Writes SPZ version 3 (smallest-three rotations, 12 fractional bits = 0.24 mm steps, +-2 km range). */
export function writeSpz(cloud: SplatCloud, options: WriteSplatOptions = {}): Uint8Array {
  const count = cloud.count
  const degree = options.sh !== false && cloud.sh ? cloud.sh.degree : 0
  const n = shCoeffCount(degree)
  // Fractional bits: as many as fit the largest coordinate in 24 bits.
  let maxAbs = 0
  for (let i = 0; i < count * 3; i++) maxAbs = Math.max(maxAbs, Math.abs(cloud.positions[i]!))
  let fractionalBits = 12
  while (fractionalBits > 0 && maxAbs * (1 << fractionalBits) >= 0x7fffff) fractionalBits--
  if (maxAbs * (1 << fractionalBits) >= 0x7fffff) {
    throw new SplatFileError(`A splat is ${Math.round(maxAbs)} m from the origin, too far for SPZ. Move the splat closer to the origin or save as PLY.`)
  }
  const size = HEADER + count * 9 + count + count * 3 + count * 3 + count * 4 + count * n * 3
  const raw = new Uint8Array(size)
  const view = new DataView(raw.buffer)
  view.setUint32(0, MAGIC, true)
  view.setUint32(4, 3, true)
  view.setUint32(8, count, true)
  view.setUint8(12, degree)
  view.setUint8(13, fractionalBits)
  view.setUint8(14, 0)
  let o = HEADER
  const scale = 1 << fractionalBits
  for (let i = 0; i < count * 3; i++) {
    const v = Math.round(cloud.positions[i]! * scale)
    raw[o++] = v & 0xff
    raw[o++] = (v >> 8) & 0xff
    raw[o++] = (v >> 16) & 0xff
  }
  for (let i = 0; i < count; i++) raw[o++] = clampByte(cloud.opacities[i]! * 255)
  for (let i = 0; i < count * 3; i++) {
    const dc = (cloud.colors[i]! - 0.5) / SH_C0
    raw[o++] = clampByte((dc * COLOR_SCALE + 0.5) * 255)
  }
  for (let i = 0; i < count * 3; i++) raw[o++] = clampByte((Math.log(Math.max(1e-30, cloud.scales[i]!)) + 10) * 16)
  const q = cloud.rotations
  for (let i = 0; i < count; i++) {
    let x = q[i * 4]!, y = q[i * 4 + 1]!, z = q[i * 4 + 2]!, w = q[i * 4 + 3]!
    const len = Math.hypot(x, y, z, w) || 1
    x /= len; y /= len; z /= len; w /= len
    const comps = [x, y, z, w]
    let largest = 0
    for (let j = 1; j < 4; j++) if (Math.abs(comps[j]!) > Math.abs(comps[largest]!)) largest = j
    const sign = comps[largest]! < 0 ? -1 : 1
    let packed = largest
    for (let j = 0; j < 4; j++) {
      if (j === largest) continue
      const v = comps[j]! * sign
      const mag = Math.min(511, Math.round((Math.abs(v) / Math.SQRT1_2) * 511))
      packed = (packed << 10) | (v < 0 ? 512 : 0) | mag
    }
    packed >>>= 0
    raw[o++] = packed & 0xff
    raw[o++] = (packed >>> 8) & 0xff
    raw[o++] = (packed >>> 16) & 0xff
    raw[o++] = (packed >>> 24) & 0xff
  }
  if (n > 0 && cloud.sh) {
    const src = cloud.sh.coeffs
    for (let i = 0; i < count * n * 3; i++) raw[o++] = clampByte(src[i]! * 128 + 128)
  }
  return gzipSync(raw, { level: 6 })
}
