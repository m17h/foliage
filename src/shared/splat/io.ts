/**
 * Reading and writing splat files: every format goes through `readSplat` and
 * `writeSplat`, into and out of the in-memory `SplatCloud` (./data.ts).
 *
 * Readers live in ./formats/<format>.ts; this file detects the format and
 * dispatches. All of it is plain synchronous code with no DOM or Node APIs,
 * so it runs in the editor, in a worker, in the main process and in tests.
 * Problems throw `SplatFileError` with a message meant for a person (and the
 * AI): what is wrong and what to do.
 */
import type { SplatCloud } from './data'
import {
  SplatFileError,
  type ReadSplatOptions,
  type SplatFileInfo,
  type SplatReadFormat,
  type SplatWriteFormat,
  type WriteSplatOptions,
} from './formats/common'
import { readPly, writePly, looksLikePly } from './formats/ply'
import { readSpz, writeSpz, looksLikeSpz } from './formats/spz'
import { readDotSplat, writeDotSplat } from './formats/dot-splat'
import { readKsplat, looksLikeKsplat } from './formats/ksplat'
import { readSog, looksLikeSog, type ImageDecoder } from './formats/sog'
import { readGltfSplat, looksLikeGlb } from './formats/gltf'

export type { ImageDecoder, DecodedImage } from './formats/sog'

export {
  SplatFileError,
  type ReadSplatOptions,
  type SplatFileInfo,
  type SplatReadFormat,
  type SplatWriteFormat,
  type WriteSplatOptions,
}

/** File extensions treated as splats (lower case, with the dot). */
export const SPLAT_EXTENSIONS = ['.ply', '.spz', '.splat', '.ksplat', '.sog'] as const

/**
 * glTF files are splats only when they use KHR_gaussian_splatting (else they are models):
 * `isSplatGltf` looks inside.
 */
export function isSplatGltf(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.byteLength, 1 << 20)))
  return head.includes('KHR_gaussian_splatting')
}

/** Formats `writeSplat` accepts. */
export const SPLAT_WRITE_FORMATS: readonly SplatWriteFormat[] = ['ply', 'spz', 'splat']

function ext(name: string): string {
  const m = /\.[^./\\]+$/.exec(name.toLowerCase())
  return m ? m[0] : ''
}

/** True when a file name has a splat extension. (.ply may also be a mesh: `readSplat` says so clearly.) */
export function isSplatFileName(name: string): boolean {
  return (SPLAT_EXTENSIONS as readonly string[]).includes(ext(name))
}

/** Guesses the format from the first bytes and, failing that, the name's extension. */
export function detectSplatFormat(bytes: Uint8Array, name: string): SplatReadFormat | null {
  if (looksLikePly(bytes)) return 'ply'
  if (looksLikeSpz(bytes)) return 'spz'
  if (looksLikeKsplat(bytes)) return 'ksplat'
  if (looksLikeSog(bytes, name)) return 'sog'
  if (looksLikeGlb(bytes)) return 'gltf'
  switch (ext(name)) {
    case '.ply':
      return 'ply'
    case '.spz':
      return 'spz'
    case '.splat':
      return 'splat'
    case '.ksplat':
      return 'ksplat'
    case '.sog':
      return 'sog'
    case '.gltf':
    case '.glb':
      return 'gltf'
  }
  return null
}

/** Reads any supported splat file into a cloud. Throws `SplatFileError` with a clear message. */
export function readSplat(bytes: Uint8Array, name: string, options: ReadSplatOptions = {}): SplatCloud {
  return readSplatWithInfo(bytes, name, options).cloud
}

/** `readSplat` plus what the file says about its frame and origin. */
export function readSplatWithInfo(
  bytes: Uint8Array,
  name: string,
  options: ReadSplatOptions = {},
): { cloud: SplatCloud; info: SplatFileInfo } {
  if (bytes.byteLength === 0) throw new SplatFileError(`"${name}" is empty (0 bytes). Export the splat again.`)
  const format = detectSplatFormat(bytes, name)
  switch (format) {
    case 'ply':
      return readPly(bytes, name, options)
    case 'spz':
      return readSpz(bytes, name, options)
    case 'splat':
      return readDotSplat(bytes, name, options)
    case 'ksplat':
      return readKsplat(bytes, name, options)
    case 'sog':
      throw new SplatFileError(`"${name}" is a SOG splat: its pictures are decoded asynchronously (readSplatAsync).`)
    case 'gltf':
      return readGltfSplat(bytes, name, options)
    case null:
      throw new SplatFileError(
        `"${name}" is not a splat file Foliage can read. Use .ply (3D Gaussian splatting), .spz, .splat, .ksplat or .sog.`,
      )
  }
}

/** Writes a cloud in a format. Throws `SplatFileError` when the format cannot hold the data. */
export function writeSplat(cloud: SplatCloud, format: SplatWriteFormat, options: WriteSplatOptions = {}): Uint8Array {
  switch (format) {
    case 'ply':
      return writePly(cloud, options)
    case 'spz':
      return writeSpz(cloud, options)
    case 'splat':
      return writeDotSplat(cloud)
  }
  throw new SplatFileError(`Cannot write splats as "${String(format)}". Use "ply", "spz" or "splat".`)
}

/**
 * Reads any supported splat file, SOG included (its WebP pictures need an
 * image decoder, which only exists in a page or worker: pass `decodeImage`).
 */
export async function readSplatAsync(
  bytes: Uint8Array,
  name: string,
  options: ReadSplatOptions & { decodeImage?: ImageDecoder } = {},
): Promise<{ cloud: SplatCloud; info: SplatFileInfo }> {
  if (bytes.byteLength && detectSplatFormat(bytes, name) === 'sog') return readSog(bytes, name, options)
  return readSplatWithInfo(bytes, name, options)
}
