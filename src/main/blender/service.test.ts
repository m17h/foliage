import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { BlenderBuild } from '../../shared/blender'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DetectSystem } from './detect'
import { BuiltInBlender, type BuiltInSystem } from './managed'
import { BLENDER_SETTINGS_FILE, BlenderService, migrateSettings } from './service'

const EXE = 'C:\\Program Files\\Blender Foundation\\Blender 4.5\\blender.exe'

function system(files: Record<string, string | null>, counter: { runs: number }): DetectSystem {
  return {
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows' },
    home: 'C:\\Users\\me',
    isFile: async (p) => p in files,
    listDir: async (p) => (p === 'C:\\Program Files\\Blender Foundation' ? Object.keys(files).filter((f) => f.startsWith(p)).map((f) => f.slice(p.length + 1).split('\\')[0]!) : []),
    readText: async () => null,
    realpath: async (p) => p,
    run: async (p) => {
      if (/reg\.exe$/i.test(p)) return { ok: false, stdout: '', stderr: '' }
      counter.runs++
      const out = files[p]
      return out ? { ok: true, stdout: out, stderr: '' } : { ok: false, stdout: '', stderr: 'crash', error: 'exit 1' }
    },
  }
}

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'foliage-blender-service-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('BlenderService', () => {
  it('detects once, caches per user, and trusts the cache while the executable is unchanged', async () => {
    const counter = { runs: 0 }
    const stamp = async () => ({ size: 100, mtimeMs: 5 })
    const files = { [EXE]: 'Blender 4.5.3 LTS\n' }
    const first = new BlenderService({ system: system(files, counter), dir, stamp })
    const status = await first.status()
    expect(status).toMatchObject({ state: 'found', install: { version: '4.5.3 LTS', path: EXE }, enabled: true, askBeforeRunning: false })
    expect(counter.runs).toBe(1)
    const saved = JSON.parse(await readFile(join(dir, BLENDER_SETTINGS_FILE), 'utf8'))
    expect(saved.cache).toMatchObject({ path: EXE, size: 100, mtimeMs: 5 })
    // A new app start: no Blender process at all.
    const second = new BlenderService({ system: system(files, counter), dir, stamp })
    expect((await second.status()).state).toBe('found')
    expect((await second.ready()).state).toBe('found')
    expect(counter.runs).toBe(1)
  })

  it('checks fully again when the executable changed or a run could not start it', async () => {
    const counter = { runs: 0 }
    let size = 100
    const files: Record<string, string | null> = { [EXE]: 'Blender 4.5.3 LTS\n' }
    const service = new BlenderService({ system: system(files, counter), dir, stamp: async () => ({ size, mtimeMs: 5 }) })
    await service.status()
    size = 200 // updated in place to 4.5.4
    files[EXE] = 'Blender 4.5.4 LTS\n'
    expect((await service.ready()).install?.version).toBe('4.5.4 LTS')
    delete files[EXE] // uninstalled
    expect(await service.launchFailed()).toMatchObject({ state: 'not-found', problem: expect.stringMatching(/blender\.org/) })
  })

  it('rescans while missing (at most every 30 s), so a new install is found by itself', async () => {
    const counter = { runs: 0 }
    let now = 1_000_000
    const files: Record<string, string | null> = {}
    const service = new BlenderService({ system: system(files, counter), dir, now: () => now, stamp: async () => ({ size: 1, mtimeMs: 1 }) })
    expect((await service.status()).state).toBe('not-found')
    files[EXE] = 'Blender 4.5.3 LTS\n'
    now += 5_000
    expect((await service.ready()).state).toBe('not-found')
    now += 30_000
    expect((await service.ready()).state).toBe('found')
  })

  it('reports too-old and broken installations plainly', async () => {
    const counter = { runs: 0 }
    const old = new BlenderService({ system: system({ 'C:\\Program Files\\Blender Foundation\\Blender 3.6\\blender.exe': 'Blender 3.6.5\n' }, counter), dir })
    expect(await old.status()).toMatchObject({ state: 'too-old', install: null, problem: expect.stringMatching(/3\.6\.5 is installed, but Foliage needs 4\.2/) })
    await rm(join(dir, BLENDER_SETTINGS_FILE), { force: true })
    const broken = new BlenderService({ system: system({ [EXE]: null }, counter), dir })
    expect(await broken.status()).toMatchObject({ state: 'broken', problem: expect.stringMatching(/doesn’t start/) })
  })

  it('uses the installation the user picked, refuses non-Blender files, and can go back to automatic', async () => {
    const counter = { runs: 0 }
    const portable = 'D:\\Tools\\blender-4.4.0-windows-x64\\blender.exe'
    const files: Record<string, string | null> = { [EXE]: 'Blender 4.5.3 LTS\n', [portable]: 'Blender 4.4.0\n', 'C:\\Windows\\notepad.exe': 'hello' }
    const service = new BlenderService({ system: system(files, counter), dir, stamp: async () => ({ size: 1, mtimeMs: 1 }) })
    expect((await service.choose('C:\\Windows\\notepad.exe')).ok).toBe(false)
    const picked = await service.choose('D:\\Tools\\blender-4.4.0-windows-x64')
    expect(picked.ok && picked.value).toMatchObject({ state: 'found', choice: portable, install: { version: '4.4.0', source: 'choice' } })
    delete files[portable]
    expect(await service.check()).toMatchObject({ state: 'broken', problem: expect.stringMatching(/you chose/) })
    const auto = await service.choose(null)
    expect(auto.ok && auto.value).toMatchObject({ state: 'found', choice: null, install: { path: EXE } })
  })

  it('saves the options per user', async () => {
    const counter = { runs: 0 }
    const service = new BlenderService({ system: system({ [EXE]: 'Blender 4.5.3 LTS\n' }, counter), dir })
    await service.status()
    expect(await service.setOptions({ askBeforeRunning: true, enabled: false })).toMatchObject({ askBeforeRunning: true, enabled: false, state: 'found' })
    const again = new BlenderService({ system: system({ [EXE]: 'Blender 4.5.3 LTS\n' }, counter), dir })
    expect(await again.status()).toMatchObject({ askBeforeRunning: true, enabled: false })
  })

  it('existing users stop being asked: the version 1 setting (off by default) is not carried over', async () => {
    const counter = { runs: 0 }
    await writeFile(join(dir, BLENDER_SETTINGS_FILE), JSON.stringify({ version: 1, choice: null, enabled: false, allowWithoutAsking: false, cache: null }))
    const service = new BlenderService({ system: system({ [EXE]: 'Blender 4.5.3 LTS\n' }, counter), dir })
    expect(await service.status()).toMatchObject({ askBeforeRunning: false, enabled: false })
    expect(JSON.parse(await readFile(join(dir, BLENDER_SETTINGS_FILE), 'utf8'))).toMatchObject({ version: 3, askBeforeRunning: false, enabled: false })
    expect(JSON.parse(await readFile(join(dir, BLENDER_SETTINGS_FILE), 'utf8'))).not.toHaveProperty('allowWithoutAsking')
  })
})

// --- Foliage's own copy --------------------------------------------------------------

const DATA = Buffer.from('pretend blender zip')
const BUILD: BlenderBuild = {
  platform: 'win32', arch: 'x64', version: '5.2.5', label: '5.2.5 LTS', series: 'Blender5.2', file: 'b.zip', bytes: DATA.length,
  sha256: createHash('sha256').update(DATA).digest('hex'), archive: 'zip', exe: 'blender.exe', installBytes: 100, diskBytes: 50, trim: [],
}

function downloads(): BuiltInSystem & { fetches: number; release(): void } {
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => { release = r })
  const sys = {
    fetches: 0,
    release: () => release(),
    async fetch() {
      sys.fetches++
      return { status: 200, body: (async function* () { await gate; yield DATA })() }
    },
    async unpack(_a: string, _k: string, into: string) {
      await mkdir(dirname(join(into, 'blender-5.2.5', 'blender.exe')), { recursive: true })
      await writeFile(join(into, 'blender-5.2.5', 'blender.exe'), 'x')
    },
    async version() { return { ok: true as const, label: 'Blender 5.2.5 LTS' } },
    async freeBytes() { return null },
  }
  return sys
}

const builtIn = (sys: BuiltInSystem) => new BuiltInBlender({ root: join(dir, 'blender'), system: sys, build: BUILD, mirrors: ['https://m.example/'] })
const own = () => join(dir, 'blender', '5.2.5', 'blender.exe')

describe('Foliage’s own copy', () => {
  it('an installed Blender is used and nothing is downloaded', async () => {
    const counter = { runs: 0 }
    const sys = downloads()
    const service = new BlenderService({ system: system({ [EXE]: 'Blender 4.5.3 LTS\n' }, counter), dir, builtIn: builtIn(sys) })
    const status = await service.status()
    expect(status).toMatchObject({ state: 'found', install: { path: EXE, source: 'program-files' }, builtIn: { state: 'absent', version: '5.2.5 LTS' } })
    expect(sys.fetches).toBe(0)
  })

  it('without one: not downloaded yet; once downloaded it is used like any Blender, and everything waiting goes on', async () => {
    const counter = { runs: 0 }
    const sys = downloads()
    const changes: string[] = []
    const service = new BlenderService({ system: system({}, counter), dir, builtIn: builtIn(sys), onChange: (s) => changes.push(`${s.state}:${s.builtIn?.state}`) })
    expect(await service.status()).toMatchObject({ state: 'not-found', install: null, problem: expect.stringMatching(/aren’t downloaded yet \(about/), builtIn: { state: 'absent' } })
    // A run waits only for a download the user said yes to; none yet.
    expect((await service.whenReady()).state).toBe('not-found')
    const job = service.download()
    expect(service.downloading()).toBe(true)
    const waiting = service.whenReady()
    // A second conversation joins the same download.
    expect(service.download()).toBe(job)
    sys.release()
    expect(await job).toEqual({ ok: true, exe: own() })
    expect(await waiting).toMatchObject({ state: 'found', install: { path: own(), source: 'built-in', version: '5.2.5 LTS' }, builtIn: { state: 'ready' } })
    expect(sys.fetches).toBe(1)
    expect(changes).toContain('not-found:downloading')
    // A new app start uses it without looking again (cached like any other).
    const later = new BlenderService({ system: system({}, counter), dir, builtIn: builtIn(downloads()), stamp: async () => ({ size: 1, mtimeMs: 1 }) })
    await later.check()
    const runs = counter.runs
    const restarted = new BlenderService({ system: system({}, counter), dir, builtIn: builtIn(downloads()), stamp: async () => ({ size: 1, mtimeMs: 1 }) })
    expect(await restarted.status()).toMatchObject({ state: 'found', install: { source: 'built-in' } })
    expect(counter.runs).toBe(runs)
  })

  it('Foliage’s own copy can be chosen over an installed Blender, and removed', async () => {
    const counter = { runs: 0 }
    const sys = downloads()
    sys.release()
    const service = new BlenderService({ system: system({ [EXE]: 'Blender 4.5.3 LTS\n' }, counter), dir, builtIn: builtIn(sys) })
    const chosen = await service.choose('built-in')
    // Not downloaded yet: the installed one is still listed, to switch back to it.
    expect(chosen.ok && chosen.value).toMatchObject({ state: 'not-found', choice: 'built-in', candidates: [{ path: EXE, usable: true }] })
    await service.download()
    expect(await service.status()).toMatchObject({ state: 'found', choice: 'built-in', install: { source: 'built-in' } })
    expect(await service.removeBuiltIn()).toMatchObject({ state: 'not-found', builtIn: { state: 'absent' } })
    const back = await service.choose(null)
    expect(back.ok && back.value).toMatchObject({ state: 'found', choice: null, install: { path: EXE } })
  })

  it('a failed download says why and leaves the status usable for trying again', async () => {
    const counter = { runs: 0 }
    const offline: BuiltInSystem = { ...downloads(), fetch: async () => { throw new TypeError('fetch failed') } }
    const service = new BlenderService({ system: system({}, counter), dir, builtIn: builtIn(offline) })
    await service.status()
    const waiting = (async () => { await new Promise((r) => setTimeout(r, 0)); return service.whenReady() })()
    const outcome = await service.download()
    expect(outcome).toMatchObject({ ok: false, error: expect.stringMatching(/internet connection/) })
    expect((await waiting).state).toBe('not-found')
    expect(service.snapshot()?.builtIn).toMatchObject({ state: 'failed', error: expect.stringMatching(/internet connection/) })
  })
})

describe('settings migration', () => {
  it('version 2 settings keep meaning what they meant', async () => {
    const counter = { runs: 0 }
    const portable = 'D:\\Tools\\blender-4.4.0-windows-x64\\blender.exe'
    await writeFile(join(dir, BLENDER_SETTINGS_FILE), JSON.stringify({ version: 2, choice: portable, enabled: false, askBeforeRunning: true, cache: null }))
    const sys = downloads()
    const service = new BlenderService({ system: system({ [portable]: 'Blender 4.4.0\n', [EXE]: 'Blender 4.5.3 LTS\n' }, counter), dir, builtIn: builtIn(sys) })
    expect(await service.status()).toMatchObject({ state: 'found', choice: portable, install: { path: portable }, enabled: false, askBeforeRunning: true })
    expect(JSON.parse(await readFile(join(dir, BLENDER_SETTINGS_FILE), 'utf8'))).toMatchObject({ version: 3, choice: portable, enabled: false, askBeforeRunning: true })
    expect(sys.fetches).toBe(0)
  })

  it('automatic stays automatic and keeps the installed Blender (no download)', async () => {
    const counter = { runs: 0 }
    await writeFile(join(dir, BLENDER_SETTINGS_FILE), JSON.stringify({ version: 2, choice: null, enabled: true, askBeforeRunning: false, cache: null }))
    const sys = downloads()
    const service = new BlenderService({ system: system({ [EXE]: 'Blender 4.5.3 LTS\n' }, counter), dir, builtIn: builtIn(sys) })
    expect(await service.status()).toMatchObject({ state: 'found', choice: null, install: { path: EXE } })
    expect(sys.fetches).toBe(0)
  })

  it('reads anything broken as the defaults', () => {
    expect(migrateSettings(null)).toEqual({ version: 3, choice: null, enabled: true, askBeforeRunning: false, cache: null })
    expect(migrateSettings({ version: 9, choice: 5, enabled: 'yes', askBeforeRunning: true })).toEqual({ version: 3, choice: null, enabled: true, askBeforeRunning: false, cache: null })
  })
})
