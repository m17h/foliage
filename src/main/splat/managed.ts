/**
 * Tools Foliage looks after itself, so nobody has to install anything for
 * "Splat from photos…": a pinned release of each, fetched from the project's
 * own official releases into the app's user data (`<userData>/tools/<id>/<version>/`;
 * never a project, never Program Files), checked against the SHA-256
 * recorded here before anything is unpacked, with its licence kept next to
 * it. Settings › Connections shows it (version, licence, size, Remove).
 *
 * A program the user installed themselves (found by `programs.ts`) is used
 * when there is no managed copy; a managed copy wins otherwise.
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readZip } from '../connections/files/zip'

export type ManagedToolId = 'brush' | 'colmap'

export interface ManagedRelease {
  url: string
  sha256: string
  bytes: number
  archive: 'zip' | 'tar.xz'
  /** The program inside the unpacked archive. */
  executable: string
}

export interface ManagedTool {
  id: ManagedToolId
  name: string
  version: string
  licence: string
  /** Licence file inside the archive, or a URL of the licence when the archive has none. */
  licenceFile: string | null
  licenceUrl: string
  source: string
  releases: Partial<Record<`${NodeJS.Platform}-${string}`, ManagedRelease>>
  /** Plain note shown next to it (e.g. what it bundles). */
  note?: string
}

/** Pinned releases. Checksums are GitHub's own release digests, re-checked on download. */
export const MANAGED_TOOLS: Record<ManagedToolId, ManagedTool> = {
  brush: {
    id: 'brush',
    name: 'Brush',
    version: '0.3.0',
    licence: 'Apache-2.0',
    licenceFile: 'LICENSE',
    licenceUrl: 'https://github.com/ArthurBrussee/brush/blob/main/LICENSE',
    source: 'https://github.com/ArthurBrussee/brush/releases/tag/v0.3.0',
    releases: {
      'win32-x64': { url: 'https://github.com/ArthurBrussee/brush/releases/download/v0.3.0/brush-app-x86_64-pc-windows-msvc.zip', sha256: 'b68e3e9cf052d51bf3ee30776fa5a364de7f2ba13b58443128ff797bb7bcfcd6', bytes: 158_791_348, archive: 'zip', executable: 'brush_app.exe' },
      'darwin-arm64': { url: 'https://github.com/ArthurBrussee/brush/releases/download/v0.3.0/brush-app-aarch64-apple-darwin.tar.xz', sha256: '65b2631398c839be3c1d4d7160fe2326389dec87830aac0710985e6690a1048c', bytes: 41_447_012, archive: 'tar.xz', executable: 'brush_app' },
      'linux-x64': { url: 'https://github.com/ArthurBrussee/brush/releases/download/v0.3.0/brush-app-x86_64-unknown-linux-gnu.tar.xz', sha256: '4f0f9a8785d1951c62df26aae247c02c5bba32b00f40b06df4e1c9b867399e20', bytes: 44_242_224, archive: 'tar.xz', executable: 'brush_app' },
    },
  },
  colmap: {
    id: 'colmap',
    name: 'COLMAP',
    version: '4.2.1',
    licence: 'BSD-3-Clause (COLMAP); bundled libraries under their own licences (Qt LGPL, SuiteSparse parts GPL, GMP/MPFR LGPL…)',
    licenceFile: null,
    licenceUrl: 'https://colmap.github.io/license.html',
    source: 'https://github.com/colmap/colmap/releases/tag/4.2.1',
    note: 'A separate program, run in its own process; its Windows release bundles third-party libraries with their own licences.',
    releases: {
      'win32-x64': { url: 'https://github.com/colmap/colmap/releases/download/4.2.1/colmap-x64-windows-nocuda.zip', sha256: 'c493d88cb4a43f21afba42cb55bf786e5434a0420e73db0ba1454c5d8b3686ae', bytes: 127_731_595, archive: 'zip', executable: 'bin/colmap.exe' },
      'darwin-arm64': { url: 'https://github.com/colmap/colmap/releases/download/4.2.1/colmap-arm64-macos.zip', sha256: '1fe9d65bddd61e0598f3087641cb14c4d4d4c74529e9f58911e8a5238a140a04', bytes: 83_073_913, archive: 'zip', executable: 'bin/colmap' },
    },
  },
}

export interface ManagedState {
  id: ManagedToolId
  installed: boolean
  version: string | null
  path: string | null
  bytes: number | null
  /** Downloadable for this computer. */
  available: boolean
  licence: string
}

export type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; headers: { get(n: string): string | null }; body: ReadableStream<Uint8Array> | null; arrayBuffer(): Promise<ArrayBuffer> }>

export function releaseFor(tool: ManagedTool, platform: NodeJS.Platform = process.platform, arch: string = process.arch): ManagedRelease | null {
  return tool.releases[`${platform}-${arch}`] ?? null
}

function toolDir(root: string, tool: ManagedTool): string {
  return join(root, 'tools', tool.id, tool.version)
}

/** Where a managed copy is and whether it is there. */
export async function managedState(root: string, id: ManagedToolId): Promise<ManagedState> {
  const tool = MANAGED_TOOLS[id]
  const release = releaseFor(tool)
  const base = { id, available: !!release, licence: tool.licence }
  if (!release) return { ...base, installed: false, version: null, path: null, bytes: null }
  const dir = toolDir(root, tool)
  const exe = join(dir, release.executable)
  try {
    const marker = JSON.parse(await readFile(join(dir, 'foliage-tool.json'), 'utf8')) as { sha256?: string; bytes?: number }
    if (marker.sha256 !== release.sha256) throw new Error('other release')
    await stat(exe)
    return { ...base, installed: true, version: tool.version, path: exe, bytes: marker.bytes ?? null }
  } catch {
    return { ...base, installed: false, version: null, path: null, bytes: null }
  }
}

/** Reads a response body with progress (0..1) and returns the bytes. */
async function readAll(response: Awaited<ReturnType<Fetcher>>, expected: number, onProgress: (f: number) => void): Promise<Buffer> {
  if (!response.body) return Buffer.from(await response.arrayBuffer())
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  let last = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    if (got > expected * 1.5 + 1e6) throw new Error('The download is larger than expected; stopped.')
    const now = Date.now()
    if (now - last > 200) { last = now; onProgress(Math.min(1, got / expected)) }
  }
  onProgress(1)
  return Buffer.concat(parts)
}

/** Downloads, checks and unpacks the pinned release. Throws with a plain message. */
export async function installManaged(root: string, id: ManagedToolId, fetchImpl: Fetcher, onProgress: (step: string, fraction: number) => void, signal?: AbortSignal): Promise<ManagedState> {
  const tool = MANAGED_TOOLS[id]
  const release = releaseFor(tool)
  if (!release) throw new Error(`${tool.name} has no release for this kind of computer (${process.platform} ${process.arch}).`)
  const dir = toolDir(root, tool)
  const temp = `${dir}.part`
  await rm(temp, { recursive: true, force: true })
  await mkdir(temp, { recursive: true })
  try {
    onProgress(`Getting ${tool.name} ${tool.version}`, 0)
    let response
    try { response = await fetchImpl(release.url, { signal }) } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') throw new Error('Stopped.')
      throw new Error(`${tool.name} could not be downloaded: no connection to github.com.`)
    }
    if (!response.ok) throw new Error(`${tool.name} could not be downloaded (GitHub answered ${response.status}).`)
    const data = await readAll(response, release.bytes, (f) => onProgress(`Getting ${tool.name} ${tool.version}`, f * 0.85))
    const hash = createHash('sha256').update(data).digest('hex')
    if (hash !== release.sha256) throw new Error(`The ${tool.name} download did not match its recorded checksum, so it was not used. Try again later.`)
    onProgress(`Unpacking ${tool.name}`, 0.9)
    if (release.archive === 'zip') {
      const entries = readZip(data, { maxEntries: 20_000, maxEntryBytes: 600 * 1048576, maxTotalBytes: 2000 * 1048576 })
      // Archives often hold one top folder: strip it so the executable path is stable.
      const tops = new Set(entries.map((e) => e.path.split('/')[0]))
      const strip = tops.size === 1 && entries.every((e) => e.path.includes('/')) ? `${[...tops][0]}/` : ''
      for (const e of entries) {
        const rel = strip && e.path.startsWith(strip) ? e.path.slice(strip.length) : e.path
        if (!rel || rel.endsWith('/')) continue
        const out = join(temp, rel)
        await mkdir(dirname(out), { recursive: true })
        await writeFile(out, e.data, { mode: 0o755 })
      }
    } else {
      const archive = join(temp, 'download.tar.xz')
      await writeFile(archive, data)
      // macOS and Linux tar read xz; nothing else is run.
      await new Promise<void>((resolve, reject) => execFile('tar', ['-xJf', archive, '-C', temp, '--strip-components=1'], (e) => (e ? reject(new Error(`${tool.name} could not be unpacked.`)) : resolve())))
      await rm(archive, { force: true })
    }
    await stat(join(temp, release.executable)).catch(() => { throw new Error(`The ${tool.name} download did not hold ${release.executable}.`) })
    if (!tool.licenceFile) await writeFile(join(temp, 'LICENCE-NOTE.txt'), `${tool.name} ${tool.version}: ${tool.licence}\nLicence: ${tool.licenceUrl}\nSource: ${tool.source}\n`, 'utf8')
    await writeFile(join(temp, 'foliage-tool.json'), JSON.stringify({ id, version: tool.version, sha256: release.sha256, bytes: data.length, url: release.url, at: new Date().toISOString() }, null, 1), 'utf8')
    await rm(dir, { recursive: true, force: true })
    await mkdir(dirname(dir), { recursive: true })
    await rename(temp, dir)
    onProgress('Ready', 1)
    return managedState(root, id)
  } catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

/** Removes every managed version of the tool. */
export async function removeManaged(root: string, id: ManagedToolId): Promise<void> {
  await rm(join(root, 'tools', id), { recursive: true, force: true })
}

/** Disk use of the managed copy, bytes. */
export async function managedSize(root: string, id: ManagedToolId): Promise<number> {
  const walk = async (dir: string): Promise<number> => {
    let n = 0
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, e.name)
      n += e.isDirectory() ? await walk(p) : (await stat(p).catch(() => ({ size: 0 }))).size
    }
    return n
  }
  return walk(join(root, 'tools', id))
}
