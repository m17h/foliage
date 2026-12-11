/**
 * Real Blender runs through the same run path the agent tool uses. Skipped
 * unless `FOLIAGE_BLENDER_LIVE=1` (it needs Blender installed):
 *
 *   FOLIAGE_BLENDER_LIVE=1 FOLIAGE_BLENDER_SCRIPTS=crate,tree npx vitest run src/main/blender/live.test.ts
 *
 * Scripts come from `examples/<name>.blender.py` (crate, forest, hero) or
 * `.shots/blender-live/scripts/<name>.py`; each runs as
 * `assets/models/<name>.blender.py` in the scratch project
 * `.shots/blender-live/project`. Results go to `.shots/blender-live/<name>.json`
 * and previews to `.shots/blender-live/<name>-*.png`.
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detect } from './detect'
import { nodeSystem } from './system'
import { disposeRun, runBlender } from './run'

const live = process.env.FOLIAGE_BLENDER_LIVE === '1'
const base = resolve(__dirname, '../../../.shots/blender-live')

describe.skipIf(!live)('Blender live', () => {
  it('detects and runs scripts', async () => {
    const found = await detect(nodeSystem())
    console.log('detected', JSON.stringify(found.checked.map((c) => ({ path: c.path, source: c.source, version: c.version?.label, usable: c.usable }))))
    expect(found.best).not.toBeNull()
    const project = join(base, 'project')
    await mkdir(project, { recursive: true })
    if (!existsSync(join(project, 'foliage.project.json'))) await writeFile(join(project, 'foliage.project.json'), JSON.stringify({ name: 'blender-live', version: 1 }))
    const names = (process.env.FOLIAGE_BLENDER_SCRIPTS ?? '').split(',').filter(Boolean)
    for (const name of names) {
      const example = join(__dirname, 'examples', `${name}.blender.py`)
      const script = await readFile(existsSync(example) ? example : join(base, 'scripts', `${name}.py`), 'utf8')
      const timeout = Number(process.env.FOLIAGE_BLENDER_TIMEOUT ?? 120)
      const controller = new AbortController()
      if (process.env.FOLIAGE_BLENDER_CANCEL_MS) setTimeout(() => controller.abort(), Number(process.env.FOLIAGE_BLENDER_CANCEL_MS))
      const result = await runBlender({ purpose: `Make ${name}`, scriptPath: process.env.FOLIAGE_BLENDER_PATH ?? `assets/models/${name}.blender.py`, script, timeoutSeconds: timeout },
        { install: found.best!, projectDir: project, workRoot: join(tmpdir(), 'foliage-blender-live'), signal: controller.signal })
      for (const [i, model] of result.models.entries()) {
        for (const [j, p] of model.previews.entries()) await copyFile(p.file, join(base, `${name}-${i}-${j}-${p.kind}.png`))
      }
      await writeFile(join(base, `${name}.json`), JSON.stringify(result, null, 2))
      console.log(name, JSON.stringify({ ok: result.ok, summary: result.summary, error: result.error, warnings: result.warnings, files: result.files, timing: result.timing, facts: result.models.map((m) => m.facts), log: result.log }, null, 1))
      await disposeRun(result)
    }
  }, 900_000)
})

/**
 * FBX / OBJ / Collada conversion through the real path (converter, run, place):
 *
 *   FOLIAGE_BLENDER_LIVE=1 FOLIAGE_BLENDER_CONVERT=<folder with .fbx/.obj/.dae (+ .mtl, textures)> npx vitest run src/main/blender/live.test.ts -t convert
 *
 * The files are copied into a scratch project under the temp folder; results print as JSON.
 */
describe.skipIf(!live || !process.env.FOLIAGE_BLENDER_CONVERT)('Blender live: convert', () => {
  it('converts every model file of a folder to .glb', async () => {
    const { mkdtemp, readdir, rm, stat } = await import('node:fs/promises')
    const { ModelConverter } = await import('./converter')
    const { placeConverted, projectPlanFs, runConversions } = await import('./convert')
    const { isConvertibleModelPath } = await import('../../shared/model-convert')
    const found = await detect(nodeSystem())
    expect(found.best).not.toBeNull()
    const from = process.env.FOLIAGE_BLENDER_CONVERT!
    const project = await mkdtemp(join(tmpdir(), 'foliage-convert-live-'))
    await mkdir(join(project, 'assets'), { recursive: true })
    for (const name of await readdir(from)) if ((await stat(join(from, name))).isFile()) await copyFile(join(from, name), join(project, 'assets', name))
    const work = join(tmpdir(), 'foliage-blender-live')
    const converter = new ModelConverter({
      blender: async () => ({ id: 'blender', state: 'found', install: found.best!, problem: null, choice: null, candidates: [], enabled: true, askBeforeRunning: false, checkedAt: Date.now() }),
      run: (jobs, dir, install, signal) => runConversions(jobs, { install, projectDir: dir, workRoot: work, signal }),
      place: placeConverted,
      planFs: projectPlanFs,
      readManifest: async () => null,
      writeManifest: async () => undefined,
      listSources: async () => (await readdir(join(project, 'assets'))).map((n) => `assets/${n}`).filter(isConvertibleModelPath),
      disposeRun: (dir) => rm(dir, { recursive: true, force: true }),
      onChange: () => undefined,
    })
    const started = Date.now()
    await converter.open(project)
    await converter.idle()
    const items = converter.state().items
    console.log('converted in', Date.now() - started, 'ms', JSON.stringify(items, null, 1))
    console.log('project', project)
    if (!process.env.FOLIAGE_BLENDER_KEEP) await rm(project, { recursive: true, force: true })
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) expect(item.state, `${item.source}: ${item.message}`).toBe('done')
  }, 600_000)
})

describe.skipIf(!live || process.env.FOLIAGE_BLENDER_INSTALLS !== '1')('Blender live: installation problems', () => {
  it('reports a chosen Blender that is missing or broken, and goes back to automatic', async () => {
    const { mkdtemp } = await import('node:fs/promises')
    const { BlenderService, BLENDER_SETTINGS_FILE } = await import('./service')
    const dir = await mkdtemp(join(tmpdir(), 'foliage-blender-installs-'))
    // An override pointing nowhere (as if the chosen Blender was deleted).
    await writeFile(join(dir, BLENDER_SETTINGS_FILE), JSON.stringify({ version: 2, choice: 'D:/Gone/blender.exe', enabled: true, askBeforeRunning: false, cache: null }))
    const service = new BlenderService({ system: nodeSystem(), dir })
    const gone = await service.status()
    console.log('override nowhere', JSON.stringify({ state: gone.state, problem: gone.problem }))
    expect(gone.state).toBe('broken')
    // A "Blender" that is some other program: where.exe renamed.
    const fakeDir = await mkdtemp(join(tmpdir(), 'foliage-fake-blender-'))
    await copyFile('C:/Windows/System32/where.exe', join(fakeDir, 'blender.exe'))
    const picked = await service.choose(join(fakeDir, 'blender.exe'))
    console.log('choose broken', JSON.stringify(picked))
    expect(picked.ok).toBe(false)
    const auto = await service.choose(null)
    console.log('automatic', JSON.stringify(auto.ok && { state: auto.value.state, version: auto.value.install?.version, candidates: auto.value.candidates }))
    expect(auto.ok && auto.value.state).toBe('found')
    const { blenderGuide } = await import('./guide')
    console.log('guide when broken:', blenderGuide(gone))
  }, 120_000)
})

/**
 * Foliage's own copy, for real: downloads the pinned build from the real mirrors (stopping it
 * once part-way and resuming), checks, unpacks, trims, test-runs, then makes the crate through
 * the agent's run path on a computer that "has no Blender" (detection sees nothing), and removes
 * the copy again (unless FOLIAGE_BLENDER_KEEP=1). About 390 MB.
 *
 *   FOLIAGE_BLENDER_LIVE=1 FOLIAGE_BLENDER_DOWNLOAD=<empty folder> npx vitest run src/main/blender/live.test.ts -t "own copy"
 */
describe.skipIf(!live || !process.env.FOLIAGE_BLENDER_DOWNLOAD)('Blender live: Foliage’s own copy', () => {
  it('downloads, resumes, installs and makes a model with it', async () => {
    const { rm } = await import('node:fs/promises')
    const { builtInBuild, formatBytes } = await import('../../shared/blender')
    const { BuiltInBlender, folderBytes } = await import('./managed')
    const { nodeBuiltInSystem } = await import('./managed-system')
    const { BlenderService } = await import('./service')
    const dir = process.env.FOLIAGE_BLENDER_DOWNLOAD!
    const build = builtInBuild(process.platform, process.arch)
    expect(build).not.toBeNull()
    const builtIn = new BuiltInBlender({ root: join(dir, 'blender'), system: nodeBuiltInSystem(), build })
    const noBlender = { ...nodeSystem(), env: {}, isFile: async () => false, listDir: async () => [], run: async () => ({ ok: false, stdout: '', stderr: '' }) }
    const service = new BlenderService({ system: noBlender, dir, builtIn })
    expect(await service.status()).toMatchObject({ state: 'not-found', builtIn: { state: 'absent' } })

    // Stop it a third of the way, then go on: it must resume, not start over.
    const started = Date.now()
    const first = service.download()
    while ((builtIn.status().receivedBytes) < build!.bytes / 3) await new Promise((r) => setTimeout(r, 200))
    service.cancelDownload()
    expect(await first).toMatchObject({ ok: false, cancelled: true })
    const stoppedAt = builtIn.status().receivedBytes
    console.log('stopped at', formatBytes(stoppedAt), 'after', ((Date.now() - started) / 1000).toFixed(1), 's')
    const resumed = Date.now()
    const outcome = await service.download()
    const installedAt = Date.now()
    console.log('outcome', JSON.stringify(outcome), 'resumed and installed in', ((installedAt - resumed) / 1000).toFixed(1), 's; total', ((installedAt - started) / 1000).toFixed(1), 's')
    expect(outcome.ok).toBe(true)
    const status = await service.status()
    expect(status).toMatchObject({ state: 'found', install: { source: 'built-in', version: build!.label } })
    console.log('on disk', formatBytes(await folderBytes(join(dir, 'blender', build!.version))), JSON.stringify(builtIn.status()))

    const project = join(dir, 'project')
    await mkdir(project, { recursive: true })
    await writeFile(join(project, 'foliage.project.json'), JSON.stringify({ name: 'own-copy-live', version: 1 }))
    const script = await readFile(join(__dirname, 'examples', 'crate.blender.py'), 'utf8')
    const result = await runBlender({ purpose: 'Make crate', scriptPath: 'assets/models/crate.blender.py', script, timeoutSeconds: 300 },
      { install: status.install as never, projectDir: project, workRoot: join(dir, 'runs'), signal: undefined })
    console.log('crate', JSON.stringify({ ok: result.ok, error: result.error, blender: result.blender, timing: result.timing, facts: result.models.map((m) => m.facts), warnings: result.warnings }))
    for (const [i, model] of result.models.entries()) for (const [j, p] of model.previews.entries()) await copyFile(p.file, join(dir, `crate-${i}-${j}.png`))
    await disposeRun(result)
    expect(result.ok).toBe(true)
    expect(existsSync(join(project, 'assets', 'models', 'crate.glb'))).toBe(true)
    if (process.env.FOLIAGE_BLENDER_KEEP !== '1') {
      await service.removeBuiltIn()
      expect(existsSync(join(dir, 'blender', build!.version))).toBe(false)
      await rm(join(dir, 'blender'), { recursive: true, force: true })
    }
  }, 1_800_000)
})
