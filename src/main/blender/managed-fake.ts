/**
 * Development seam (never in a packaged app): a pretend download of Foliage's
 * 3D tools for UI tests and screenshots, so no test ever downloads 390 MB.
 * `FOLIAGE_BLENDER_FAKE_DOWNLOAD`:
 *   1        a small file served slowly from memory (about `FOLIAGE_BLENDER_FAKE_DOWNLOAD_MS`, default 6 s),
 *            unpacked into a stand-in program that reports Blender 5.2.5 LTS
 *   offline  every mirror is unreachable
 *   hold     the download stops at 40 % and waits (for pictures of it in progress)
 */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BlenderBuild } from '../../shared/blender'
import type { BuiltInSystem } from './managed'

const SIZE = 8 * 1024 * 1024

function bytes(): Buffer {
  const data = Buffer.alloc(SIZE)
  for (let i = 0; i < SIZE; i++) data[i] = (i * 31 + (i >> 9)) & 0xff
  return data
}

export function fakeBuiltIn(real: BlenderBuild | null, mode: string, totalMs: number): { build: BlenderBuild; system: BuiltInSystem; display: { scale: number; diskBytes: number } } {
  const data = bytes()
  const base: BlenderBuild = real ?? {
    platform: 'win32', arch: 'x64', version: '5.2.5', label: '5.2.5 LTS', series: 'Blender5.2', file: 'blender-5.2.5-windows-x64.zip',
    bytes: 0, sha256: '', archive: 'zip', exe: 'blender.exe', installBytes: 0, diskBytes: 0, trim: [],
  }
  // Sizes as the real one shows them (the bytes themselves are a small stand-in).
  const build: BlenderBuild = { ...base, file: `fake-${base.file}`, bytes: SIZE, sha256: createHash('sha256').update(data).digest('hex'), installBytes: SIZE * 4, trim: [] }
  const chunk = 64 * 1024
  const delay = Math.max(1, totalMs / (SIZE / chunk))
  const system: BuiltInSystem = {
    async fetch(_url, from, signal) {
      if (mode === 'offline') throw new TypeError('fetch failed')
      return {
        status: from > 0 ? 206 : 200,
        body: (async function* () {
          for (let at = from; at < SIZE; at += chunk) {
            if (signal.aborted) throw new Error('aborted')
            if (mode === 'hold' && at >= SIZE * 0.4) {
              await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
              throw new Error('aborted')
            }
            await new Promise((r) => setTimeout(r, delay))
            yield data.subarray(at, Math.min(SIZE, at + chunk))
          }
        })(),
      }
    },
    async unpack(_archive, _kind, into) {
      const exe = join(into, 'blender-fake', ...build.exe.split('/'))
      await mkdir(dirname(exe), { recursive: true })
      await writeFile(exe, 'A stand-in for Blender (development seam).')
      await new Promise((r) => setTimeout(r, 600))
    },
    async version() {
      return { ok: true, label: `Blender ${build.label}` }
    },
    async freeBytes() { return null },
  }
  // Sizes are shown as the real download's.
  return { build, system, display: { scale: (base.bytes || 405_726_688) / SIZE, diskBytes: base.diskBytes || 688_000_000 } }
}
