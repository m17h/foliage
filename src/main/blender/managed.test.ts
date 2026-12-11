import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BlenderBuild } from '../../shared/blender'
import { BuiltInBlender, INSTALL_MARKER, type BuiltInSystem } from './managed'

const DATA = Buffer.from(Array.from({ length: 10_000 }, (_, i) => (i * 7) & 0xff))
const BUILD: BlenderBuild = {
  platform: 'win32', arch: 'x64', version: '5.2.5', label: '5.2.5 LTS', series: 'Blender5.2', file: 'blender-5.2.5-windows-x64.zip',
  bytes: DATA.length, sha256: createHash('sha256').update(DATA).digest('hex'), archive: 'zip', exe: 'blender.exe',
  installBytes: 50_000, diskBytes: 30_000, trim: ['blender.pdb', '5.2/datafiles/locale'],
}
const MIRRORS = ['https://a.example/release/', 'https://b.example/release/']

interface Mirror {
  /** What it serves (default the right bytes). */
  data?: Buffer
  /** Throws on connect (offline / refused). */
  down?: boolean
  /** Ignores byte ranges (answers 200 with the whole file). */
  noRanges?: boolean
  /** Stops after this many bytes of the response (connection dropped). */
  dropAfter?: number
}

function fakeSystem(mirrors: Record<string, Mirror>, options: { free?: number | null; version?: string | null; unpackFails?: boolean } = {}) {
  const calls: { url: string; from: number }[] = []
  const unpacked: string[] = []
  let gate: (() => void) | null = null
  const system: BuiltInSystem & { calls: typeof calls; unpacked: string[]; pause(): Promise<void>; resume(): void } = {
    calls,
    unpacked,
    async fetch(url, from, signal) {
      calls.push({ url, from })
      const host = new URL(url).host
      const m = mirrors[host] ?? {}
      if (m.down) throw new TypeError('fetch failed')
      const data = m.data ?? DATA
      const start = m.noRanges ? 0 : from
      return {
        status: from > 0 && !m.noRanges ? 206 : 200,
        body: (async function* () {
          let sent = 0
          for (let at = start; at < data.length; at += 1000) {
            if (signal.aborted) throw new Error('aborted')
            if (gate) await new Promise<void>((r) => { const g = gate!; gate = () => { g(); r() } })
            const piece = data.subarray(at, Math.min(data.length, at + 1000))
            if (m.dropAfter !== undefined && sent + piece.length > m.dropAfter) throw new Error('connection reset')
            sent += piece.length
            yield piece
          }
        })(),
      }
    },
    async unpack(archive, _kind, into) {
      if (options.unpackFails) throw new Error('bad zip')
      unpacked.push(archive)
      expect((await readFile(archive)).equals(DATA)).toBe(true)
      const top = join(into, 'blender-5.2.5-windows-x64')
      for (const file of ['blender.exe', 'blender.pdb', 'cycles_kernel_oneapi_aot.dll', '5.2/datafiles/locale/de/blender.mo', '5.2/scripts/startup/x.py']) {
        await mkdir(dirname(join(top, file)), { recursive: true })
        await writeFile(join(top, file), 'x'.repeat(100))
      }
    },
    async version() {
      return options.version === null ? { ok: false, problem: 'it stopped with error code 3221225781' } : { ok: true, label: options.version ?? 'Blender 5.2.5 LTS' }
    },
    async freeBytes() { return options.free === undefined ? 10_000_000 : options.free },
    pause() { gate = () => undefined; return Promise.resolve() },
    resume() { const g = gate; gate = null; g?.() },
  }
  return system
}

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'foliage-builtin-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

const make = (system: BuiltInSystem, extra: Partial<ConstructorParameters<typeof BuiltInBlender>[0]> = {}) =>
  new BuiltInBlender({ root, system, build: BUILD, mirrors: MIRRORS, progressMs: 0, ...extra })
const part = () => join(root, 'downloads', `${BUILD.file}.part`)

describe('Foliage’s own Blender', () => {
  it('downloads, checks the checksum, unpacks, trims, test-runs and installs into its version folder', async () => {
    const system = fakeSystem({})
    const states: string[] = []
    const builtIn = make(system, { onChange: (s) => states.push(s.state) })
    await builtIn.load()
    expect(builtIn.status()).toMatchObject({ state: 'absent', version: '5.2.5 LTS', downloadBytes: DATA.length, receivedBytes: 0 })
    const outcome = await builtIn.install()
    expect(outcome).toEqual({ ok: true, exe: join(root, '5.2.5', 'blender.exe') })
    expect(builtIn.status()).toMatchObject({ state: 'ready', receivedBytes: DATA.length, error: null })
    expect(states).toContain('downloading')
    expect(states).toContain('installing')
    expect(states.at(-1)).toBe('ready')
    // Trimmed, but blender.exe needs this one to start.
    expect(existsSync(join(root, '5.2.5', 'blender.pdb'))).toBe(false)
    expect(existsSync(join(root, '5.2.5', '5.2', 'datafiles', 'locale'))).toBe(false)
    expect(existsSync(join(root, '5.2.5', 'cycles_kernel_oneapi_aot.dll'))).toBe(true)
    expect(existsSync(join(root, '5.2.5', '5.2', 'scripts', 'startup', 'x.py'))).toBe(true)
    expect(JSON.parse(await readFile(join(root, '5.2.5', INSTALL_MARKER), 'utf8'))).toMatchObject({ version: '5.2.5', sha256: BUILD.sha256 })
    // Nothing left over: no archive, no part file, no unpacking folder.
    expect((await readdir(join(root, 'downloads')))).toEqual([])
    expect((await readdir(root)).sort()).toEqual(['5.2.5', 'downloads'])
    // A new app start finds it ready without downloading.
    const again = make(fakeSystem({}))
    await again.load()
    expect(again.exe()).toBe(join(root, '5.2.5', 'blender.exe'))
  })

  it('resumes a stopped download from its part file (also after the app closed)', async () => {
    await mkdir(join(root, 'downloads'), { recursive: true })
    await writeFile(part(), DATA.subarray(0, 4000))
    const system = fakeSystem({})
    const builtIn = make(system)
    await builtIn.load()
    expect(builtIn.status()).toMatchObject({ state: 'absent', receivedBytes: 4000 })
    expect((await builtIn.install()).ok).toBe(true)
    expect(system.calls).toEqual([{ url: 'https://a.example/release/Blender5.2/blender-5.2.5-windows-x64.zip', from: 4000 }])
  })

  it('starts the file again when a mirror ignores the byte range', async () => {
    await mkdir(join(root, 'downloads'), { recursive: true })
    await writeFile(part(), DATA.subarray(0, 4000))
    const builtIn = make(fakeSystem({ 'a.example': { noRanges: true } }))
    expect((await builtIn.install()).ok).toBe(true)
  })

  it('falls back to the next mirror, keeping what already arrived', async () => {
    const system = fakeSystem({ 'a.example': { dropAfter: 6000 } })
    const builtIn = make(system)
    expect((await builtIn.install()).ok).toBe(true)
    expect(system.calls.map((c) => [new URL(c.url).host, c.from])).toEqual([['a.example', 0], ['b.example', 6000]])
  })

  it('throws away a file whose checksum doesn’t match and tries another mirror', async () => {
    const wrong = Buffer.from(DATA)
    wrong[5000] = wrong[5000]! ^ 0xff
    const system = fakeSystem({ 'a.example': { data: wrong } })
    const builtIn = make(system)
    expect((await builtIn.install()).ok).toBe(true)
    expect(system.calls.map((c) => [new URL(c.url).host, c.from])).toEqual([['a.example', 0], ['b.example', 0]])
  })

  it('gives up in plain words when every copy is wrong, and keeps nothing of it', async () => {
    const wrong = Buffer.from(DATA)
    wrong[0] = wrong[0]! ^ 0xff
    const builtIn = make(fakeSystem({ 'a.example': { data: wrong }, 'b.example': { data: wrong } }))
    const outcome = await builtIn.install()
    expect(outcome).toMatchObject({ ok: false, cancelled: false, error: expect.stringMatching(/didn’t match Blender’s official file/) })
    expect(builtIn.status()).toMatchObject({ state: 'failed', receivedBytes: 0 })
    expect(existsSync(part())).toBe(false)
    expect(builtIn.exe()).toBeNull()
  })

  it('offline: says to check the connection and keeps nothing broken', async () => {
    const builtIn = make(fakeSystem({ 'a.example': { down: true }, 'b.example': { down: true } }))
    const outcome = await builtIn.install()
    expect(outcome).toMatchObject({ ok: false, cancelled: false, error: expect.stringMatching(/internet connection/) })
    expect(builtIn.status().state).toBe('failed')
    // Trying again works once the network is back.
    const back = make(fakeSystem({}))
    expect((await back.install()).ok).toBe(true)
  })

  it('cancel stops the download, keeps what arrived to resume, and is not an error', async () => {
    const system = fakeSystem({})
    const builtIn = make(system)
    const job = builtIn.install()
    // Let a few pieces arrive, then hold the stream and cancel.
    while (builtIn.status().receivedBytes < 3000) await new Promise((r) => setTimeout(r, 1))
    await system.pause()
    builtIn.cancel()
    system.resume()
    expect(await job).toMatchObject({ ok: false, cancelled: true })
    expect(builtIn.status()).toMatchObject({ state: 'absent', error: null })
    expect(builtIn.status().receivedBytes).toBeGreaterThan(0)
    expect(existsSync(part())).toBe(true)
    expect(existsSync(join(root, '5.2.5'))).toBe(false)
  })

  it('everyone who needs it waits for the same download', async () => {
    const system = fakeSystem({})
    const builtIn = make(system)
    const [a, b] = await Promise.all([builtIn.install(), builtIn.install()])
    expect(a).toEqual(b)
    expect(system.calls).toHaveLength(1)
  })

  it('checks free space first', async () => {
    const builtIn = make(fakeSystem({}, { free: 1000 }))
    expect(await builtIn.install()).toMatchObject({ ok: false, error: expect.stringMatching(/^Not enough free space: .* free while they install/) })
  })

  it('never uses a half-finished install: leftovers of an interrupted unpack are removed on the next start', async () => {
    await mkdir(join(root, '.install-abc123', 'blender-5.2.5-windows-x64'), { recursive: true })
    await mkdir(join(root, '5.2.5'), { recursive: true })
    await writeFile(join(root, '5.2.5', 'blender.exe'), 'x') // no marker: not finished
    const builtIn = make(fakeSystem({}))
    await builtIn.load()
    expect(builtIn.status().state).toBe('absent')
    expect(builtIn.exe()).toBeNull()
    expect(existsSync(join(root, '.install-abc123'))).toBe(false)
    expect(existsSync(join(root, '5.2.5'))).toBe(false)
  })

  it('a Blender that doesn’t start after unpacking fails plainly, and trying again doesn’t download again', async () => {
    const broken = fakeSystem({}, { version: null })
    const builtIn = make(broken)
    expect(await builtIn.install()).toMatchObject({ ok: false, error: expect.stringMatching(/didn’t start after unpacking .*antivirus/) })
    expect(existsSync(join(root, '5.2.5'))).toBe(false)
    expect((await readdir(root)).filter((n) => n.startsWith('.install-'))).toEqual([])
    const fixed = fakeSystem({})
    const retry = make(fixed)
    expect((await retry.install()).ok).toBe(true)
    expect(fixed.calls).toEqual([])
  })

  it('an unpack that fails says so and keeps the verified download', async () => {
    const builtIn = make(fakeSystem({}, { unpackFails: true }))
    expect(await builtIn.install()).toMatchObject({ ok: false, error: expect.stringMatching(/couldn’t be unpacked \(bad zip\)/) })
    expect((await readFile(part())).length).toBe(DATA.length)
  })

  it('remove frees the space; pruneOld removes versions of an older Foliage', async () => {
    const builtIn = make(fakeSystem({}))
    await builtIn.install()
    await mkdir(join(root, '4.5.17'), { recursive: true })
    await builtIn.pruneOld()
    expect(existsSync(join(root, '4.5.17'))).toBe(false)
    expect(existsSync(join(root, '5.2.5'))).toBe(true)
    await builtIn.remove()
    expect(existsSync(join(root, '5.2.5'))).toBe(false)
    expect(builtIn.status()).toMatchObject({ state: 'absent', receivedBytes: 0 })
  })

  it('is unavailable where Foliage has no build', async () => {
    const builtIn = new BuiltInBlender({ root, system: fakeSystem({}), build: null })
    await builtIn.load()
    expect(builtIn.status()).toMatchObject({ state: 'unavailable', version: null })
    expect(await builtIn.install()).toMatchObject({ ok: false, error: expect.stringMatching(/blender\.org/) })
  })
})
