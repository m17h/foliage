/**
 * Minimal reader for .zip files (stored and deflate entries, no encryption,
 * no ZIP64), enough to install a motion pack straight from the archive a
 * user downloaded. Entries are returned with their names as stored; callers
 * decide what to keep and never use those names as paths.
 */
import { inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  size: number
  read(): Uint8Array
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

export function readZip(data: Uint8Array, limits = { maxEntries: 5000, maxEntryBytes: 512 * 1024 * 1024 }): ZipEntry[] {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let eocd = -1
  for (let i = data.byteLength - 22; i >= Math.max(0, data.byteLength - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('it is not a .zip file (or it is damaged)')
  const count = dv.getUint16(eocd + 10, true)
  const cdOffset = dv.getUint32(eocd + 16, true)
  if (count > limits.maxEntries) throw new Error(`it has too many files (${count})`)
  const entries: ZipEntry[] = []
  let at = cdOffset
  for (let n = 0; n < count; n++) {
    if (at + 46 > data.byteLength || dv.getUint32(at, true) !== CENTRAL) throw new Error('its file list is damaged')
    const flags = dv.getUint16(at + 8, true)
    const method = dv.getUint16(at + 10, true)
    const compressed = dv.getUint32(at + 20, true)
    const size = dv.getUint32(at + 24, true)
    const nameLength = dv.getUint16(at + 28, true)
    const extraLength = dv.getUint16(at + 30, true)
    const commentLength = dv.getUint16(at + 32, true)
    const localOffset = dv.getUint32(at + 42, true)
    const nameBytes = data.subarray(at + 46, at + 46 + nameLength)
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'utf-8').decode(nameBytes)
    at += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    if (flags & 1) throw new Error(`"${name}" is encrypted`)
    if (size > limits.maxEntryBytes) throw new Error(`"${name}" is too large`)
    entries.push({
      name,
      size,
      read() {
        if (dv.getUint32(localOffset, true) !== LOCAL) throw new Error(`"${name}" is damaged`)
        const start = localOffset + 30 + dv.getUint16(localOffset + 26, true) + dv.getUint16(localOffset + 28, true)
        const raw = data.subarray(start, start + compressed)
        if (method === 0) return raw.slice()
        if (method === 8) {
          const out = inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
          return new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
        }
        throw new Error(`"${name}" uses an unsupported compression method (${method})`)
      },
    })
  }
  return entries
}
