/**
 * Electron adapter for Blender: user-data folder, temp folder, the open
 * project, and the main-process Engine RPC methods (the tool path without an
 * agent). Status, options and the "Choose installation…" dialog go through
 * Connections IPC (`src/main/connections/index.ts`).
 *
 * Development seam (never in a packaged app): `AGE_BLENDER_FAKE=missing`
 * makes detection see a computer without Blender.
 */
import { app } from 'electron'
import { DEV_SEAMS } from '../dev-seams'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProgramAdapter } from '../connections/adapter'
import { registerLocalEngineMethod } from '../engine-rpc'
import { getCurrentProject } from '../project/state'
import { createBlenderAdapter, createBlenderRunner } from './adapter'
import { BlenderService } from './service'
import { nodeSystem } from './system'
import { describeRun, toRequest } from './tool'

let service: BlenderService | null = null
let changed: () => void = () => undefined

/** Created on first use, after `userData` has its final location. */
export function blenderService(): BlenderService {
  const missing = DEV_SEAMS && !app.isPackaged && process.env.AGE_BLENDER_FAKE === 'missing'
  const system = nodeSystem()
  service ??= new BlenderService({
    system: missing ? { ...system, env: {}, isFile: async () => false, listDir: async () => [], run: async () => ({ ok: false, stdout: '', stderr: '' }) } : system,
    dir: app.getPath('userData'),
    onChange: () => changed(),
  })
  return service
}

const deps = () => ({ service: blenderService(), projectDir: () => getCurrentProject()?.path ?? null, workRoot: join(tmpdir(), 'agentic-game-engine', 'blender') })

/** Blender for Connections; `onChange` pushes the new state to the renderer. */
export function blenderProgram(onChange: () => void): ProgramAdapter {
  changed = onChange
  return createBlenderAdapter(deps())
}

let registered = false
export function registerBlenderRpc(): void {
  if (registered) return
  registered = true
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
