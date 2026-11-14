import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DetectSystem } from './detect'
import { BLENDER_SETTINGS_FILE, BlenderService } from './service'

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
    expect(await old.status()).toMatchObject({ state: 'too-old', install: null, problem: expect.stringMatching(/3\.6\.5 is installed, but the engine needs 4\.2/) })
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
    expect(JSON.parse(await readFile(join(dir, BLENDER_SETTINGS_FILE), 'utf8'))).toMatchObject({ version: 2, askBeforeRunning: false, enabled: false })
    expect(JSON.parse(await readFile(join(dir, BLENDER_SETTINGS_FILE), 'utf8'))).not.toHaveProperty('allowWithoutAsking')
  })
})
