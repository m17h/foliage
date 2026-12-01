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
}

export function createBlenderRunner(deps: BlenderAdapterDeps): BlenderRunner {
  return {
    async run(request: BlenderRunRequest, signal: AbortSignal | undefined): Promise<BlenderRunResult> {
      const status = await deps.service.ready()
      if (status.state !== 'found' || !status.install) throw new Error(status.problem ?? 'Blender is not available.')
      if (!status.enabled) throw new Error('The user turned Blender off for the agent (Settings → Connections).')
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
    async turn(mode, signal) {
      return blenderTurn(await deps.service.ready(), mode, runner, signal)
    },
  }
}
