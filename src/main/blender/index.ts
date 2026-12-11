/**
 * Electron adapter for Blender: user-data folder, temp folder, the open
 * project, and the main-process Engine RPC methods (the tool path without an
 * agent). Status, options and the "Choose installation…" dialog go through
 * Connections IPC (`src/main/connections/index.ts`).
 *
 * Development seams (never in a packaged app): `FOLIAGE_BLENDER_FAKE=missing`
 * makes detection see a computer without Blender; `FOLIAGE_BLENDER_FAKE_DOWNLOAD`
 * replaces the download of Foliage's own copy with a small pretend one
 * (`managed-fake.ts`).
 */
import { app } from 'electron'
import { DEV_SEAMS } from '../dev-seams'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { builtInBuild } from '../../shared/blender'
import { isConvertibleModelPath } from '../../shared/model-convert'
import type { ProgramAdapter } from '../connections/adapter'
import { emit, handle } from '../context'
import { registerLocalEngineMethod } from '../engine-rpc'
import { setModelConverterForAgent } from '../agent/model-tools'
import { onProjectFileChanged } from '../project/service'
import { getCurrentProject, onCurrentProjectChanged } from '../project/state'
import { createBlenderAdapter, createBlenderRunner } from './adapter'
import { placeConverted, projectPlanFs, runConversions } from './convert'
import { CONVERSIONS_PATH } from './convert-plan'
import { ModelConverter, needsBlenderMessage } from './converter'
import { oneBlenderAtATime } from './lock'
import { BuiltInBlender } from './managed'
import { fakeBuiltIn } from './managed-fake'
import { nodeBuiltInSystem } from './managed-system'
import { snapshot } from './outputs'
import { pruneRuns } from './run'
import { BlenderService } from './service'
import { nodeSystem } from './system'
import { describeRun, toRequest } from './tool'

let service: BlenderService | null = null
let builtIn: BuiltInBlender | null = null

/** Foliage's own copy, in `<userData>/blender`. */
function builtInBlender(): BuiltInBlender {
  if (builtIn) return builtIn
  const fakeMode = DEV_SEAMS && !app.isPackaged ? process.env.FOLIAGE_BLENDER_FAKE_DOWNLOAD : undefined
  const real = builtInBuild(process.platform, process.arch)
  const fake = fakeMode ? fakeBuiltIn(real, fakeMode, Number(process.env.FOLIAGE_BLENDER_FAKE_DOWNLOAD_MS) || 6000) : null
  builtIn = new BuiltInBlender({
    root: join(app.getPath('userData'), 'blender'),
    system: fake?.system ?? nodeBuiltInSystem(),
    build: fake?.build ?? real,
    ...(fake ? { display: fake.display } : {}),
    onChange: () => service?.builtInChanged(),
  })
  // Closing mid-way: the download so far is kept (it resumes next time); an unpacking program is stopped.
  app.on('will-quit', () => builtIn?.cancel())
  return builtIn
}
let changed: () => void = () => undefined
let converter: ModelConverter | null = null

/** Created on first use, after `userData` has its final location. */
export function blenderService(): BlenderService {
  const missing = DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_BLENDER_FAKE === 'missing'
  const system = nodeSystem()
  service ??= new BlenderService({
    system: missing ? { ...system, env: {}, isFile: async () => false, listDir: async () => [], run: async () => ({ ok: false, stdout: '', stderr: '' }) } : system,
    dir: app.getPath('userData'),
    builtIn: builtInBlender(),
    exclusive: oneBlenderAtATime,
    onChange: () => {
      changed()
      // Blender found (or gone): files waiting for it convert now.
      void converter?.blenderChanged()
    },
  })
  return service
}

/** The file still needs Blender to become a .glb (the verdict asks before downloading only then). */
function needsConversion(path: string): boolean {
  const item = converter?.get(path)
  return !item || (item.state !== 'done' && item.state !== 'kept')
}

const deps = () => ({ service: blenderService(), projectDir: () => getCurrentProject()?.path ?? null, workRoot: join(tmpdir(), 'foliage', 'blender'), needsConversion })

/** Blender for Connections; `onChange` pushes the new state to the renderer. */
export function blenderProgram(onChange: () => void): ProgramAdapter {
  changed = onChange
  return createBlenderAdapter(deps())
}

/** FBX / OBJ / Collada files in the open project become .glb files beside them (converter.ts). */
export function modelConverter(): ModelConverter {
  if (converter) return converter
  const { workRoot } = deps()
  const manifestFile = (dir: string) => join(dir, ...CONVERSIONS_PATH.split('/'))
  converter = new ModelConverter({
    blender: () => blenderService().ready(),
    run: async (jobs, projectDir, install, signal) => {
      await pruneRuns(workRoot).catch(() => undefined)
      return runConversions(jobs, { install, projectDir, workRoot, signal })
    },
    exclusive: oneBlenderAtATime,
    place: placeConverted,
    planFs: projectPlanFs,
    readManifest: (dir) => readFile(manifestFile(dir), 'utf8').catch(() => null),
    writeManifest: async (dir, text) => {
      const file = manifestFile(dir)
      await mkdir(dirname(file), { recursive: true })
      const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`
      await writeFile(temp, text, 'utf8')
      await rename(temp, file).catch(async (error) => { await rm(temp, { force: true }); throw error })
    },
    listSources: async (dir) => [...(await snapshot(dir)).keys()].filter(isConvertibleModelPath),
    disposeRun: (runDir) => rm(runDir, { recursive: true, force: true }),
    onChange: (state) => { emit('models:conversionsChanged', state) },
    launchFailed: async () => { await blenderService().launchFailed() },
    needsBlenderMessage: (source) => needsBlenderMessage(source, blenderService().snapshot()?.builtIn),
  })
  onCurrentProjectChanged((project) => void converter!.open(project?.path ?? null))
  onProjectFileChanged((event) => converter!.fileChanged(event))
  setModelConverterForAgent(async (path) => {
    // The user just said yes to Foliage's 3D tools for this file: wait for them first.
    if (blenderService().downloading()) await blenderService().whenReady()
    return converter!.convert(path)
  })
  void converter.open(getCurrentProject()?.path ?? null)
  return converter
}

let registered = false
export function registerBlenderRpc(): void {
  if (registered) return
  registered = true
  modelConverter()
  handle('models:conversions', () => modelConverter().state())
  handle('models:convert', (path, options) => modelConverter().convert(path, { force: !!options?.force }))
  registerLocalEngineMethod('blender.status', (params) => (params?.check ? blenderService().check() : blenderService().ready()))
  registerLocalEngineMethod('blender.run', async (params) => {
    const result = await createBlenderRunner(deps()).run(toRequest(params), undefined)
    return {
      ok: result.ok, text: describeRun(result), files: result.files, timing: result.timing,
      // Left in the temporary run folder (removed after a day) so automation can look at them.
      previews: result.models.flatMap((m) => m.previews.map((p) => p.file)),
    }
  })
}
