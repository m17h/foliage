/**
 * The real computer behind `BuiltInSystem` (managed.ts): HTTPS downloads,
 * unpacking with the operating system's own tools, the test run, free space.
 *
 * - Windows: the zip is unpacked by Windows' own `tar.exe` (Windows 10 1803+;
 *   bsdtar reads zip files), always by its full path so another `tar` on PATH
 *   (Git's GNU tar, which can't) is never picked.
 * - macOS: the dmg is attached read-only and hidden (`hdiutil attach -nobrowse
 *   -readonly -noautoopen` at a private mount point), `Blender.app` is copied
 *   out with `ditto` (keeps its signature, extended attributes and links), and
 *   the image is detached (forced if needed). Nothing is deleted from the app:
 *   that would break its signature. Files written by Node carry no quarantine
 *   flag, so Gatekeeper doesn't ask; the app keeps the Blender Foundation's
 *   own signature and notarization.
 *   Not run on a Mac yet: written from the research's steps (docs/research/
 *   2026-12-10-blender-for-everyone.md) and tested with fakes.
 */
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, readdir, rm, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuiltInSystem, DownloadResponse } from './managed'

function run(command: string, args: string[], options: { signal?: AbortSignal; input?: string; timeoutMs?: number } = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => { if (stdout.length < 65_536) stdout += d.toString('utf8') })
    child.stderr.on('data', (d: Buffer) => { if (stderr.length < 65_536) stderr += d.toString('utf8') })
    const stop = () => { try { child.kill() } catch { /* gone */ } }
    options.signal?.addEventListener('abort', stop, { once: true })
    const timer = options.timeoutMs ? setTimeout(stop, options.timeoutMs) : null
    child.on('error', (error) => { if (timer) clearTimeout(timer); options.signal?.removeEventListener('abort', stop); reject(error) })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      options.signal?.removeEventListener('abort', stop)
      resolve({ code, stdout, stderr })
    })
    child.stdin.end(options.input ?? '')
  })
}

const lastLine = (text: string) => text.trim().split(/\r?\n/).pop()?.slice(0, 200) ?? ''

async function unpackZipWindows(archive: string, into: string, signal: AbortSignal): Promise<void> {
  const tar = join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'tar.exe')
  const result = await run(tar, ['-xf', archive, '-C', into], { signal })
  if (signal.aborted) throw new Error('cancelled')
  if (result.code !== 0) throw new Error(lastLine(result.stderr) || `tar stopped with code ${result.code}`)
}

async function unpackDmg(archive: string, into: string, signal: AbortSignal): Promise<void> {
  const mount = await mkdtemp(join(tmpdir(), 'foliage-blender-dmg-'))
  // "Y" answers a license prompt, should an image ever carry one.
  const attached = await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-noverify', '-mountpoint', mount, archive], { signal, input: 'Y\n', timeoutMs: 300_000 })
  try {
    if (attached.code !== 0) throw new Error(lastLine(attached.stderr) || `hdiutil stopped with code ${attached.code}`)
    const app = (await readdir(mount)).find((name) => /^Blender.*\.app$/i.test(name))
    if (!app) throw new Error('no Blender.app in the disk image')
    const copied = await run('/usr/bin/ditto', [join(mount, app), join(into, 'Blender.app')], { signal })
    if (signal.aborted) throw new Error('cancelled')
    if (copied.code !== 0) throw new Error(lastLine(copied.stderr) || `ditto stopped with code ${copied.code}`)
  } finally {
    const detached = await run('/usr/bin/hdiutil', ['detach', mount, '-quiet'], { timeoutMs: 60_000 }).catch(() => null)
    if (!detached || detached.code !== 0) await run('/usr/bin/hdiutil', ['detach', mount, '-force', '-quiet'], { timeoutMs: 60_000 }).catch(() => undefined)
    await rm(mount, { recursive: true, force: true }).catch(() => undefined)
  }
}

export function nodeBuiltInSystem(): BuiltInSystem {
  return {
    async fetch(url, from, signal): Promise<DownloadResponse> {
      const response = await fetch(url, {
        signal,
        redirect: 'follow',
        headers: { 'User-Agent': 'Foliage', ...(from > 0 ? { Range: `bytes=${from}-` } : {}) },
      })
      if (!response.body) return { status: response.status, body: (async function* () { /* nothing */ })() }
      return { status: response.status, body: response.body as unknown as AsyncIterable<Uint8Array> }
    },
    async unpack(archive, kind, into, signal) {
      if (kind === 'zip' && process.platform === 'win32') return unpackZipWindows(archive, into, signal)
      if (kind === 'dmg' && process.platform === 'darwin') return unpackDmg(archive, into, signal)
      throw new Error(`a ${kind} file can't be unpacked on this computer`)
    },
    version(exe) {
      return new Promise((resolve) => {
        // The first start after unpacking is slower (antivirus scans the new files once).
        execFile(exe, ['--version'], { timeout: 120_000, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024,
          env: { ...process.env, PYTHONPATH: undefined, PYTHONHOME: undefined, ELECTRON_RUN_AS_NODE: undefined } },
        (error, stdout) => {
          const line = /^\s*(Blender\s+\d+\.\d+[^\r\n]*)/m.exec(String(stdout ?? ''))?.[1]?.trim()
          if (line) resolve({ ok: true, label: line })
          else resolve({ ok: false, problem: error ? (error.killed ? 'it did not answer in time' : (error.message.split('\n')[0] ?? 'it stopped with an error')) : 'it did not report a version' })
        })
      })
    },
    async freeBytes(dir) {
      try {
        const s = await statfs(dir)
        return Number(s.bavail) * Number(s.bsize)
      } catch { return null }
    },
  }
}
