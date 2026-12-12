/**
 * Writes a .zip of a folder, streaming (big program files are never held in
 * memory). Deflate for everything, UTF-8 names, Unix permissions kept so
 * executables stay executable when unzipped on macOS or Linux. No ZIP64:
 * archives and files must stay under 4 GB.
 */
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { crc32, createDeflateRaw } from 'node:zlib'

const LIMIT = 0xffffffff

export interface ZipSource {
  /** Name inside the archive (forward slashes, no leading slash). */
  name: string
  /** Absolute path of the file; null for a folder entry. */
  path: string | null
  mode: number
  /** Unpacked bytes from the same directory walk, zero for folders. */
  size: number
}

/** DOS date and time of a JavaScript date. */
export function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear())
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/** Every file and folder under `dir`, named `prefix/...` (empty prefix for a flat root) in the archive, folders first. */
export async function listForZip(dir: string, prefix: string): Promise<ZipSource[]> {
  const out: ZipSource[] = []
  const walk = async (abs: string, name: string): Promise<void> => {
    const info = await lstat(abs)
    if (info.isSymbolicLink()) throw new Error(`"${name}" is a link, which this archive writer does not store.`)
    if (info.isDirectory()) {
      if (name) out.push({ name: `${name}/`, path: null, mode: info.mode, size: 0 })
      const entries = (await readdir(abs)).sort()
      for (const entry of entries) await walk(join(abs, entry), name ? `${name}/${entry}` : entry)
    } else if (info.isFile()) out.push({ name, path: abs, mode: info.mode, size: info.size })
  }
  await walk(dir, prefix)
  return out
}

/**
 * Writes `entries` to `target`. `onProgress` gets the bytes read so far.
 * Rejects (and leaves a partial file the caller removes) on any error.
 */
export async function writeZip(target: string, entries: readonly ZipSource[], onProgress?: (bytes: number) => void): Promise<number> {
  const out = createWriteStream(target)
  let offset = 0
  let read = 0
  const central: Buffer[] = []
  const write = async (chunk: Buffer) => {
    offset += chunk.length
    if (offset > LIMIT) throw new Error('The archive would be larger than 4 GB.')
    if (!out.write(chunk)) await once(out, 'drain')
  }
  const { time, date } = dosDateTime(new Date())
  try {
    for (const entry of entries) {
      const name = Buffer.from(entry.name, 'utf8')
      const isDir = entry.path === null
      const headerOffset = offset
      // Bit 3: sizes and CRC follow the data; bit 11: UTF-8 names.
      const flags = isDir ? 0x0800 : 0x0808
      const method = isDir ? 0 : 8
      const local = Buffer.alloc(30)
      local.writeUInt32LE(0x04034b50, 0)
      local.writeUInt16LE(20, 4)
      local.writeUInt16LE(flags, 6)
      local.writeUInt16LE(method, 8)
      local.writeUInt16LE(time, 10)
      local.writeUInt16LE(date, 12)
      local.writeUInt16LE(name.length, 26)
      await write(Buffer.concat([local, name]))
      let crc = 0
      let size = 0
      let compressed = 0
      if (!isDir) {
        const deflate = createDeflateRaw({ level: 6 })
        const input = createReadStream(entry.path!)
        input.on('data', (chunk) => {
          const buffer = chunk as Buffer
          crc = crc32(buffer, crc)
          size += buffer.length
          read += buffer.length
          onProgress?.(read)
        })
        input.on('error', (error) => deflate.destroy(error))
        input.pipe(deflate)
        for await (const chunk of deflate) {
          compressed += (chunk as Buffer).length
          await write(chunk as Buffer)
        }
        if (size > LIMIT) throw new Error(`"${entry.name}" is larger than 4 GB.`)
        const descriptor = Buffer.alloc(16)
        descriptor.writeUInt32LE(0x08074b50, 0)
        descriptor.writeUInt32LE(crc >>> 0, 4)
        descriptor.writeUInt32LE(compressed, 8)
        descriptor.writeUInt32LE(size, 12)
        await write(descriptor)
      }
      const record = Buffer.alloc(46)
      record.writeUInt32LE(0x02014b50, 0)
      // Made by Unix (3), version 2.0: the high half of the external attributes holds the Unix mode.
      record.writeUInt16LE((3 << 8) | 20, 4)
      record.writeUInt16LE(20, 6)
      record.writeUInt16LE(flags, 8)
      record.writeUInt16LE(method, 10)
      record.writeUInt16LE(time, 12)
      record.writeUInt16LE(date, 14)
      record.writeUInt32LE(crc >>> 0, 16)
      record.writeUInt32LE(compressed, 20)
      record.writeUInt32LE(size, 24)
      record.writeUInt16LE(name.length, 28)
      const unixMode = isDir ? 0o40755 : (entry.mode & 0o111 ? 0o100755 : 0o100644)
      record.writeUInt32LE(((unixMode << 16) | (isDir ? 0x10 : 0)) >>> 0, 38)
      record.writeUInt32LE(headerOffset, 42)
      central.push(Buffer.concat([record, name]))
    }
    if (entries.length > 0xffff) throw new Error('The archive would have too many files.')
    const centralStart = offset
    for (const record of central) await write(record)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(entries.length, 8)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(offset - centralStart, 12)
    end.writeUInt32LE(centralStart, 16)
    await write(end)
    out.end()
    await once(out, 'close')
    return offset
  } catch (error) {
    out.destroy()
    throw error
  }
}
