/**
 * ".ksplat" (GaussianSplats3D by mkkellogg, MIT): a 4096-byte header,
 * 1024-byte section headers, then per section bucket centres and splat rows
 * at one of three compression levels (0: float32, 1: float16 + 16-bit bucket
 * offsets, 2: like 1 with 8-bit higher-order colour). Read only.
 * Colours are display RGBA bytes; higher-order colour is stored per band,
 * channel-major. Frame as converted (usually y-down).
 */
import { createCloud, shCoeffCount, type SplatCloud } from '../data'
import { SplatFileError, asView, checkCount, normalizeQuat, type ReadSplatOptions, type SplatFileInfo } from './common'

const HEADER = 4096
const SECTION_HEADER = 1024
const SH_COMPONENTS = [0, 9, 24, 45]

const LEVELS = [
  { center: 12, scale: 12, rotation: 16, color: 4, sh: 4, scaleOff: 12, rotOff: 24, colorOff: 40, range: 1 },
  { center: 6, scale: 6, rotation: 8, color: 4, sh: 2, scaleOff: 6, rotOff: 12, colorOff: 20, range: 32767 },
  { center: 6, scale: 6, rotation: 8, color: 4, sh: 1, scaleOff: 6, rotOff: 12, colorOff: 20, range: 32767 },
] as const

export function looksLikeKsplat(bytes: Uint8Array): boolean {
  if (bytes.byteLength < HEADER + SECTION_HEADER) return false
  const v = asView(bytes)
  return v.getUint8(0) === 0 && v.getUint8(1) >= 1 && v.getUint16(20, true) <= 2 && v.getUint32(4, true) > 0 && v.getUint32(4, true) < 100000
}

function half(h: number): number {
  const s = (h & 0x8000) >> 15, e = (h & 0x7c00) >> 10, f = h & 0x03ff
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024)
  if (e === 0x1f) return f ? NaN : (s ? -1 : 1) * Infinity
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024)
}

export function readKsplat(bytes: Uint8Array, name: string, options: ReadSplatOptions = {}): { cloud: SplatCloud; info: SplatFileInfo } {
  if (bytes.byteLength < HEADER) throw new SplatFileError(`"${name}" is too short to be a .ksplat file.`)
  const view = asView(bytes)
  const major = view.getUint8(0), minor = view.getUint8(1)
  if (major !== 0 || minor < 1) throw new SplatFileError(`"${name}" is .ksplat version ${major}.${minor}, which Foliage does not read. Convert it to PLY or SPZ.`)
  const maxSections = view.getUint32(4, true)
  const splatCount = view.getUint32(16, true)
  const level = view.getUint16(20, true)
  const shMin = view.getFloat32(36, true) || -1.5
  const shMax = view.getFloat32(40, true) || 1.5
  const L = LEVELS[level]
  if (!L) throw new SplatFileError(`"${name}" uses .ksplat compression level ${level}, which is unknown.`)
  checkCount(splatCount, name)
  const dataStart = HEADER + maxSections * SECTION_HEADER
  if (bytes.byteLength < dataStart) throw new SplatFileError(`"${name}" is cut short in its section headers.`)
  // Highest SH degree over sections decides the cloud's storage.
  let maxDegree = 0
  for (let s = 0; s < maxSections; s++) maxDegree = Math.max(maxDegree, view.getUint16(HEADER + s * SECTION_HEADER + 40, true))
  const degree = options.skipSH ? 0 : Math.min(3, maxDegree)
  const cloud = createCloud(splatCount, degree)
  const nOut = shCoeffCount(degree)
  const f = (o: number, bytesPerVec: number) => (bytesPerVec === 12 || bytesPerVec === 16 ? view.getFloat32(o, true) : half(view.getUint16(o, true)))
  const shRead = (o: number) => (L.sh === 4 ? view.getFloat32(o, true) : L.sh === 2 ? half(view.getUint16(o, true)) : shMin + (view.getUint8(o) / 255) * (shMax - shMin))
  let out = 0
  let base = dataStart
  for (let s = 0; s < maxSections; s++) {
    const h = HEADER + s * SECTION_HEADER
    const count = view.getUint32(h, true)
    const maxCount = view.getUint32(h + 4, true)
    const bucketSize = view.getUint32(h + 8, true)
    const bucketCount = view.getUint32(h + 12, true)
    const blockSize = view.getFloat32(h + 16, true)
    const bucketBytes = view.getUint16(h + 20, true)
    const range = view.getUint32(h + 24, true) || L.range
    const fullBuckets = view.getUint32(h + 32, true)
    const partialBuckets = view.getUint32(h + 36, true)
    const secDegree = view.getUint16(h + 40, true)
    const shComp = SH_COMPONENTS[secDegree]
    if (shComp === undefined) throw new SplatFileError(`"${name}" has a section with colour detail degree ${secDegree}, which is not valid.`)
    const perSplat = L.center + L.scale + L.rotation + L.color + shComp * L.sh
    const metaBytes = partialBuckets * 4
    const bucketStorage = bucketBytes * bucketCount + metaBytes
    const storage = bucketStorage + perSplat * maxCount
    if (base + storage > bytes.byteLength) throw new SplatFileError(`"${name}" is cut short in section ${s + 1}. Export it again.`)
    if (out + count > splatCount) throw new SplatFileError(`"${name}" holds more splats in its sections than its header says: the file is damaged.`)
    const bucketsBase = base + metaBytes
    const rows = base + bucketStorage
    const scaleFactor = blockSize / 2 / range
    let partialIdx = fullBuckets
    let partialBase = fullBuckets * bucketSize
    for (let i = 0; i < count; i++) {
      let bucket = 0
      if (bucketCount > 0) {
        if (i < fullBuckets * bucketSize) bucket = Math.floor(i / bucketSize)
        else {
          while (partialIdx < bucketCount) {
            const len = view.getUint32(base + (partialIdx - fullBuckets) * 4, true)
            if (i < partialBase + len) break
            partialIdx++
            partialBase += len
          }
          bucket = partialIdx
        }
      }
      const r = rows + i * perSplat
      const j = out + i
      for (let a = 0; a < 3; a++) {
        if (L.center === 12) cloud.positions[j * 3 + a] = view.getFloat32(r + a * 4, true)
        else {
          const bb = bucketsBase + bucket * bucketBytes
          cloud.positions[j * 3 + a] = (view.getUint16(r + a * 2, true) - range) * scaleFactor + view.getFloat32(bb + a * 4, true)
        }
        cloud.scales[j * 3 + a] = f(r + L.scaleOff + (a * L.scale) / 3, L.scale)
        cloud.colors[j * 3 + a] = bytes[r + L.colorOff + a]! / 255
      }
      cloud.opacities[j] = bytes[r + L.colorOff + 3]! / 255
      const qw = f(r + L.rotOff, L.rotation)
      cloud.rotations[j * 4] = f(r + L.rotOff + L.rotation / 4, L.rotation)
      cloud.rotations[j * 4 + 1] = f(r + L.rotOff + (L.rotation / 4) * 2, L.rotation)
      cloud.rotations[j * 4 + 2] = f(r + L.rotOff + (L.rotation / 4) * 3, L.rotation)
      cloud.rotations[j * 4 + 3] = qw
      normalizeQuat(cloud.rotations, j)
      if (cloud.sh && secDegree > 0) {
        const shBase = r + L.colorOff + L.color
        // Bands are channel-major: band b of size m at offset o: [r0..r(m-1), g.., b..].
        let bandOff = 0, kOut = 0
        for (let b = 1; b <= Math.min(secDegree, degree); b++) {
          const m = 2 * b + 1
          for (let k = 0; k < m; k++, kOut++) {
            for (let c = 0; c < 3; c++) cloud.sh.coeffs[(j * nOut + kOut) * 3 + c] = shRead(shBase + (bandOff + c * m + k) * L.sh)
          }
          bandOff += m * 3
        }
      }
    }
    out += count
    base += storage
    options.onProgress?.(out / Math.max(1, splatCount))
  }
  if (out !== splatCount) throw new SplatFileError(`"${name}" says it holds ${splatCount} splats but its sections hold ${out}: the file is damaged.`)
  return { cloud, info: { format: 'ksplat', upHint: '-y' } }
}
