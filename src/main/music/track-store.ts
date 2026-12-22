/**
 * Finished tracks of songs, kept on disk so a song that is opened again tomorrow only makes what
 * changes. In the app's own data folder, never in a project: nothing for git or an export to pick
 * up. A cache: deleting the folder only means that tracks are made again.
 *
 * One file per track, named by its key (the same key is the same sound), compressed without loss.
 * What was used longest ago goes first when there is too much, and nothing stays that was not used
 * for a month. A new version of the app may make a track differently, so it starts afresh.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { constants, zstdCompress, zstdDecompress, type ZstdOptions } from 'node:zlib'
import type { KeptTrack } from '@shared/music/kept'

const pack = promisify<Uint8Array, ZstdOptions, Buffer>(zstdCompress)
const unpack = promisify<Uint8Array, ZstdOptions, Buffer>(zstdDecompress)

const KEY = /^[0-9a-f]{32}$/
const FILE = /^[0-9a-f]{32}\.track$/
/** Longest description before the sound, in bytes. */
const MOST_ABOUT = 64 * 1024

export const TRACK_LIMITS = {
  /** All tracks together, as files. */
  bytes: 2 ** 30,
  /** One track, as samples. */
  one: 2 ** 29,
  days: 30,
}

export interface TrackStore {
  read(key: string): Promise<KeptTrack | null>
  keep(key: string, track: KeptTrack): Promise<void>
  /** Deletes what is too old or too much, and what other versions left. */
  tidy(): Promise<void>
}

/** `folder` holds one folder per `version`; those of others are deleted. */
export function openTrackStore(folder: string, version: string, limits = TRACK_LIMITS): TrackStore {
  const own = version.replace(/[^\w.-]/g, '_')
  const place = join(folder, own)
  const drop = (path: string): Promise<void> => rm(path, { recursive: true, force: true }).catch(() => undefined)
  /** Bytes written since the whole folder was last looked at. */
  let added = 0
  let tidying: Promise<void> | null = null

  async function sweep(): Promise<void> {
    added = 0
    for (const name of await readdir(folder).catch(() => [])) if (name !== own) await drop(join(folder, name))
    const files: { path: string; bytes: number; unused: number; whole: boolean }[] = []
    for (const name of await readdir(place).catch(() => [])) {
      const path = join(place, name)
      const info = await stat(path).catch(() => null)
      if (info) files.push({ path, bytes: info.size, unused: Date.now() - info.mtimeMs, whole: FILE.test(name) })
    }
    let total = 0
    for (const { path, bytes, unused, whole } of files.sort((a, b) => a.unused - b.unused)) {
      // A file that is being written has another name for a moment.
      if (whole ? total + bytes > limits.bytes || unused > limits.days * 86_400_000 : unused > 60_000) await drop(path)
      else total += bytes
    }
  }
  const tidy = (): Promise<void> =>
    (tidying ??= sweep().finally(() => {
      tidying = null
    }))

  return {
    tidy,
    async read(key) {
      if (!KEY.test(key)) return null
      const path = join(place, `${key}.track`)
      const file = await readFile(path).catch(() => null)
      if (!file) return null
      try {
        const start = 4 + file.readUInt32LE(0)
        if (start > MOST_ABOUT) throw new Error('Not a track.')
        const { sampleRate, scale, warnings } = JSON.parse(file.toString('utf8', 4, start)) as KeptTrack
        const data = await unpack(file.subarray(start), { maxOutputLength: limits.one })
        // Used just now.
        await utimes(path, new Date(), new Date()).catch(() => undefined)
        return { sampleRate, scale, warnings, data: data as Uint8Array<ArrayBuffer> }
      } catch {
        // Cut off or damaged: it is made again.
        await drop(path)
        return null
      }
    },
    async keep(key, { sampleRate, scale, warnings, data }) {
      if (!KEY.test(key) || !(data instanceof Uint8Array) || !data.length || data.length > limits.one) return
      const about = Buffer.from(JSON.stringify({ sampleRate, scale, warnings }))
      if (about.length > MOST_ABOUT - 4) return
      const size = Buffer.alloc(4)
      size.writeUInt32LE(about.length)
      const packed = await pack(data, { params: { [constants.ZSTD_c_compressionLevel]: 1, [constants.ZSTD_c_checksumFlag]: 1 } })
      const temp = join(place, `${randomBytes(6).toString('hex')}.tmp`)
      await mkdir(place, { recursive: true })
      try {
        await writeFile(temp, Buffer.concat([size, about, packed]), { flag: 'wx' })
        await rename(temp, join(place, `${key}.track`))
      } finally {
        await drop(temp)
      }
      added += packed.length
      if (added > limits.bytes / 8) await tidy()
    },
  }
}
