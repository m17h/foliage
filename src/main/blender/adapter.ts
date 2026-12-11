/** Blender as a Connections program: status from detection, runs in the open project. No Electron. */
import type { ProgramAdapter } from '../connections/adapter'
import { pruneRuns, runBlender, type BlenderRunRequest, type BlenderRunResult } from './run'
import type { BlenderService } from './service'
import { oneBlenderAtATime } from './lock'
import { blenderTurn, type BlenderRunner } from './tool'
import type { BlenderInstall } from '../../shared/blender'

export interface BlenderAdapterDeps {
  service: BlenderService
  /** The open project's folder; null when none is open. */
  projectDir: () => string | null
  /** Folder for run folders and the engine's empty Blender profile. */
  workRoot: string
  /** An .fbx / .obj / .dae of the open project still needs Blender to become a .glb. */
  needsConversion?: (path: string) => boolean
}

export function createBlenderRunner(deps: BlenderAdapterDeps): BlenderRunner {
  return {
    async run(request: BlenderRunRequest, signal: AbortSignal | undefined): Promise<BlenderRunResult> {
      // Waits for Foliage's own copy while it downloads (the user said yes to it); the run's time limit starts after.
      const status = await deps.service.whenReady(signal)
      if (signal?.aborted) throw new Error('Stopped.')
      if (status.state !== 'found' || !status.install) throw new Error(status.problem ?? 'Blender is not available.')
      if (!status.enabled) throw new Error('The user turned off 3D models for you (Settings → 3D tools).')
      const projectDir = deps.projectDir()
      if (!projectDir) throw new Error('Open a project first.')
      // One Blender at a time (background model conversions wait, and vice versa).
      const result = await oneBlenderAtATime(async () => {
        await pruneRuns(deps.workRoot).catch(() => undefined)
        return runBlender(request, { install: status.install as BlenderInstall, projectDir, workRoot: deps.workRoot, signal })
      })
      if (result.launchFailed) await deps.service.launchFailed().catch(() => undefined)
      return result
    },
  }
}

export function createBlenderAdapter(deps: BlenderAdapterDeps): ProgramAdapter {
  const runner = createBlenderRunner(deps)
  return {
    id: 'blender',
    status: () => deps.service.status(),
    check: () => deps.service.check(),
    choose: (path) => deps.service.choose(path),
    setOptions: (options) => deps.service.setOptions(options),
    builtIn: {
      download: () => { void deps.service.download() },
      cancel: () => deps.service.cancelDownload(),
      remove: () => deps.service.removeBuiltIn(),
    },
    async turn(mode, signal) {
      return blenderTurn(await deps.service.ready(), mode, runner, signal, {
        live: () => deps.service.snapshot(),
        download: () => { void deps.service.download() },
        needsConversion: deps.needsConversion,
      })
    },
  }
}
