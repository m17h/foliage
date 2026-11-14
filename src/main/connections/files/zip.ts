/**
 * A small, strict ZIP reader for archives downloaded from a connection
 * (PixelLab sends characters and objects as ZIPs of PNG frames).
 *
 * Safety: bounded entry count, per-entry and total sizes (checked against the
 * declared sizes AND while inflating, so a "zip bomb" stops at the limit),
 * no encrypted or ZIP64 archives, only "stored" and "deflate" entries, and
 * entry paths that are plain relative paths (no absolute paths, drive letters,
 * "..", backslash tricks or control characters). Nothing is written to disk here.
 */
import { inflateRawSync } from 'node:zlib'
import { crc32 } from '../../../shared/pixel/png'

export interface ZipLimits {
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
}

export interface ZipEntry {
  /** Normalized relative path with forward slashes. */
  path: string
  data: Buffer
}

export class ZipError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipError'
  }
}

/** One CRC-32 for the engine (the PNG codec's). */
export { crc32 }

export function isZip(data: Uint8Array): boolean {
  return data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && (data[2] === 0x03 || data[2] === 0x05) && (data[3] === 0x04 || data[3] === 0x06)
}

/** A safe relative path, or null when the entry name must not be used. */
export function safeEntryPath(name: string): string | null {
  if (!name || name.length > 240 || /[\u0000-\u001f\u007f]/.test(name)) return null
  if (name.includes('\\')) return null
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return null
  const parts = name.split('/')
  if (parts.some((part, index) => part === '..' || part === '.' || (part === '' && index !== parts.length - 1))) return null
  if (parts.some((part) => /[<>:"|?*]/.test(part))) return null
  return parts.join('/')
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

export function readZip(buffer: Buffer, limits: ZipLimits): ZipEntry[] {
  const fail = (message: string): never => { throw new ZipError(message) }
  if (buffer.length < 22) fail('The archive is empty or damaged.')
  // End of central directory: last 22 bytes plus at most a 64 KB comment.
  let eocd = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 0xffff); i--) {
    if (buffer.readUInt32LE(i) === EOCD) { eocd = i; break }
  }
  if (eocd < 0) fail('The archive is damaged (no table of contents).')
  const count = buffer.readUInt16LE(eocd + 10)
  const cdSize = buffer.readUInt32LE(eocd + 12)
  const cdOffset = buffer.readUInt32LE(eocd + 16)
  if (buffer.readUInt16LE(eocd + 4) !== 0 || buffer.readUInt16LE(eocd + 6) !== 0) fail('Archives split over several files are not supported.')
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) fail('This archive is too large to unpack here.')
  if (count > limits.maxEntries) fail(`The archive has ${count} files; at most ${limits.maxEntries} can be unpacked.`)
  if (cdOffset + cdSize > eocd) fail('The archive is damaged (bad table of contents).')

  const entries: ZipEntry[] = []
  let total = 0
  let at = cdOffset
  for (let n = 0; n < count; n++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL) fail('The archive is damaged (bad entry).')
    const flags = buffer.readUInt16LE(at + 8)
    const method = buffer.readUInt16LE(at + 10)
    const crc = buffer.readUInt32LE(at + 16)
    const compressed = buffer.readUInt32LE(at + 20)
    const size = buffer.readUInt32LE(at + 24)
    const nameLength = buffer.readUInt16LE(at + 28)
    const extraLength = buffer.readUInt16LE(at + 30)
    const commentLength = buffer.readUInt16LE(at + 32)
    const localOffset = buffer.readUInt32LE(at + 42)
    const rawName = buffer.subarray(at + 46, at + 46 + nameLength).toString(flags & 0x800 ? 'utf8' : 'latin1')
    at += 46 + nameLength + extraLength + commentLength
    if (rawName.endsWith('/')) continue // folder entry
    if (flags & 0x1) fail('The archive is password protected.')
    if (compressed === 0xffffffff || size === 0xffffffff) fail('This archive is too large to unpack here.')
    const path = safeEntryPath(rawName)
    if (!path) fail(`The archive contains an unsafe file name (${JSON.stringify(rawName.slice(0, 80))}).`)
    if (size > limits.maxEntryBytes) fail(`A file in the archive is too large (${Math.ceil(size / 1048576)} MB).`)
    total += size
    if (total > limits.maxTotalBytes) fail('The archive unpacks to more than the allowed size.')
    if (method !== 0 && method !== 8) fail('The archive uses a compression method the app can’t read.')
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL) fail('The archive is damaged (bad file header).')
    const start = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28)
    if (start + compressed > buffer.length) fail('The archive is damaged (a file is cut short).')
    const packed = buffer.subarray(start, start + compressed)
    let data: Buffer
    if (method === 0) {
      data = Buffer.from(packed)
    } else {
      try {
        // maxOutputLength stops inflating at the declared size + 1 byte: a lying header can't expand further.
        data = inflateRawSync(packed, { maxOutputLength: Math.max(1, size + 1) })
      } catch {
        fail('The archive is damaged or a file in it is larger than it claims.')
      }
      data = data!
    }
    if (data.length !== size) fail('The archive is damaged (a file has the wrong size).')
    if (crc32(data) !== crc) fail('The archive is damaged (checksum mismatch).')
    entries.push({ path: path!, data })
  }
  return entries
}
