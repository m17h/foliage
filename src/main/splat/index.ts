/**
 * Electron wiring for making splats (src/main/splat): Brush and COLMAP as
 * programs in Settings › Connections (managed copies first, then the user's
 * own), World Labs as an optional online connection, the job manager, IPC
 * for the editor and the engine RPC methods for the AI.
 *
 * Development seams (never in a packaged app): `FOLIAGE_SPLAT_FAKE=1` runs
 * the in-process Brush/COLMAP stand-ins; `FOLIAGE_SPLAT_BRUSH=<exe>` and
 * `FOLIAGE_SPLAT_COLMAP=<exe>` use those executables (so automation does not
 * download into its throwaway user data); `FOLIAGE_WORLDLABS_FAKE=1` answers
 * World Labs from memory.
 */
import { app, dialog, net } from 'electron'
import { DEV_SEAMS } from '../dev-seams'
import { emit, getMainWindow, handle } from '../context'
import { getCurrentProject } from '../project/state'
import { invokeEngine, registerLocalEngineMethod } from '../engine-rpc'
import { nodeSystem } from '../blender/system'
import type { ProgramAdapter, ConnectionAdapter } from '../connections/adapter'
import type { ConnectionCheck, ProgramId } from '../../shared/connections'
import type { ManagedToolInfo } from '../../shared/splat/jobs'
import { BRUSH } from './trainers/brush'
import { COLMAP_NAMES, parseColmapProbe } from './trainers/colmap'
import { LocalProgramService, type LocalProgramSpec } from './programs'
import { MANAGED_TOOLS, installManaged, managedSize, managedState, releaseFor, removeManaged, type Fetcher, type ManagedToolId } from './managed'
import { SplatJobs, inspectSource, type ToolHandle } from './jobs'
import { fakeSpawn } from './fake/fake-tools'
import { createFakeMarble } from './fake/marble-fake'
import { marbleGenerator, type Fetch } from './worlds/marble'
import { splatVerdict, WORLDLABS_GUIDE } from './consent'
import { appSettings } from '../app-settings'
import { SPLAT_PLAYBOOK } from '../../shared/agent-core'
import type { AgentConnectionsTurn } from '../connections/agent-types'
import type { TrainerFlags } from './trainers/types'

const dev = () => DEV_SEAMS && !app.isPackaged
const root = () => app.getPath('userData')

const BRUSH_SPEC: LocalProgramSpec = {
  id: 'brush', name: 'Brush', names: BRUSH.executableNames, folders: /^brush/i, probeArgs: BRUSH.probeArgs, versionArgs: BRUSH.versionArgs,
  parse: (stdout, stderr) => {
    const p = BRUSH.parseProbe(stdout, stderr)
    return p ? { version: p.version, extra: p.flags } : null
  },
}
const COLMAP_SPEC: LocalProgramSpec = { id: 'colmap', name: 'COLMAP', names: COLMAP_NAMES, folders: /^colmap/i, probeArgs: ['help'], parse: parseColmapProbe }

let changed: () => void = () => undefined
const services = new Map<ManagedToolId, LocalProgramService>()
function service(id: ManagedToolId): LocalProgramService {
  let s = services.get(id)
  if (!s) {
    const override = dev() ? process.env[id === 'brush' ? 'FOLIAGE_SPLAT_BRUSH' : 'FOLIAGE_SPLAT_COLMAP'] : undefined
    s = new LocalProgramService(id === 'brush' ? BRUSH_SPEC : COLMAP_SPEC, {
      system: nodeSystem(),
      dir: root(),
      onChange: () => changed(),
      managed: async () => override || (await managedState(root(), id)).path,
    })
    services.set(id, s)
  }
  return s
}

async function handleFor(id: ManagedToolId): Promise<ToolHandle | null> {
  if (dev() && process.env.FOLIAGE_SPLAT_FAKE === '1') return { path: `fake-${id}`, version: id === 'brush' ? '0.3.0 (fake)' : '4.2.1 (fake)' }
  const status = await service(id).ready()
  if (status.state !== 'found' || !status.install || !status.enabled) return null
  return { path: status.install.path, version: status.install.version, flags: id === 'brush' ? (service(id).extra() as TrainerFlags | undefined) : undefined }
}

/** Programs for Connections (Settings shows them; they give the AI no tools of their own: make_splat is an engine tool). */
export function splatPrograms(onChange: () => void): ProgramAdapter[] {
  changed = onChange
  return (['brush', 'colmap'] as const).map((id) => ({
    id: id as ProgramId,
    status: () => service(id).status(),
    check: () => service(id).check(),
    choose: (path) => service(id).choose(path),
    setOptions: (o) => service(id).setOptions(o),
    async turn() { return { servers: {}, guide: '', tools: [], verdict: () => null } },
  }))
}

// ------------------------------------------------------------------ World Labs

let fake: ReturnType<typeof createFakeMarble> | null = null
function worldFetch(): Fetch {
  if (dev() && process.env.FOLIAGE_WORLDLABS_FAKE === '1') return (fake ??= createFakeMarble()).fetch
  return (url, init) => net.fetch(url, { method: init?.method, headers: init?.headers, body: init?.body as never, signal: init?.signal }) as never
}

let worldKey: () => Promise<string | null> = async () => null
/** World Labs for Connections: key check, its guide and the consent rule for make_splat from a prompt. */
export function worldLabsAdapter(readKey: () => Promise<string | null>): ConnectionAdapter {
  worldKey = readKey
  return {
    id: 'worldlabs',
    async check(token): Promise<ConnectionCheck> {
      const r = await marbleGenerator(worldFetch()).check(token)
      return r.ok
        ? { state: 'ok', at: Date.now(), message: null, balance: null }
        : { state: r.rejected ? 'rejected' : 'offline', at: Date.now(), message: r.message, balance: null }
    },
    async turn(_token, mode, options) {
      // Splats switched off in Settings: the AI has no splat tools, so nothing to say about World Labs.
      if (!appSettings().experimentalSplats) return { servers: {}, guide: '', tools: [], verdict: () => null }
      return { servers: {}, guide: WORLDLABS_GUIDE, tools: [], verdict: (name, input) => splatVerdict(name, input, mode, options) }
    },
  }
}

/**
 * Splats are experimental (Settings › Experimental): while they are on, each
 * turn's instructions get the splat playbook (the tools come with the engine
 * server, engine-tools.ts). Added to what connections give the turn.
 */
export function withSplatGuide(turn: AgentConnectionsTurn | null): AgentConnectionsTurn | null {
  if (!appSettings().experimentalSplats) return turn
  if (!turn) return { servers: {}, guide: SPLAT_PLAYBOOK, tools: [], verdict: () => null }
  return { ...turn, guide: [SPLAT_PLAYBOOK, turn.guide].filter(Boolean).join('\n\n') }
}

// ------------------------------------------------------------------ jobs

let jobs: SplatJobs | null = null
export function splatJobs(): SplatJobs {
  jobs ??= new SplatJobs({
    root: root(),
    projectDir: () => getCurrentProject()?.path ?? null,
    brush: () => handleFor('brush'),
    colmap: () => handleFor('colmap'),
    worlds: async () => {
      const key = await worldKey()
      return key ? { generator: marbleGenerator(worldFetch()), key } : null
    },
    quality: async () => {
      const d = await invokeEngine('scene.describe', {}) as { environment?: { quality?: string } }
      const q = d.environment?.quality
      return q === 'low' || q === 'high' ? q : 'medium'
    },
    place: async (p) => (await invokeEngine('splat.place', { file: p.file, name: p.name, up: p.up, ...(p.scale ? { scale: p.scale } : {}), ...(p.followMood === false ? { followMood: false } : {}) })).entity,
    frames: async (video, count) => {
      const r: { frames: string[]; width: number; height: number; seconds: number } = await invokeEngine('splat.frames', { file: video, count }, { timeoutMs: 300_000 })
      return { frames: r.frames.map((b) => Buffer.from(b, 'base64')), width: r.width, height: r.height, seconds: r.seconds }
    },
    emit: (status) => { emit('splat:jobChanged', status) },
    ...(dev() && process.env.FOLIAGE_SPLAT_FAKE === '1' ? { spawnFn: fakeSpawn({ tick: 120 }) } : {}),
  })
  if (dev() && process.env.FOLIAGE_WORLDLABS_FAKE === '1') jobs.pollMs = 600
  return jobs
}

const fetcher: Fetcher = (url, init) => net.fetch(url, { signal: init?.signal }) as never

async function toolInfo(id: ManagedToolId): Promise<ManagedToolInfo> {
  const tool = MANAGED_TOOLS[id]
  const state = await managedState(root(), id)
  const status = await service(id).status().catch(() => null)
  const own = status?.state === 'found' && status.install && status.install.source !== 'managed' ? status.install.path : null
  return {
    id, name: tool.name, version: tool.version, licence: tool.licence, licenceUrl: tool.licenceUrl, source: tool.source,
    downloadBytes: releaseFor(tool)?.bytes ?? null, installed: state.installed, bytes: state.installed ? await managedSize(root(), id) : null,
    ownInstall: own, note: tool.note ?? null, ready: (await handleFor(id).catch(() => null)) !== null,
  }
}
const allTools = () => Promise.all((['brush', 'colmap'] as const).map(toolInfo))

let registered = false
export function registerSplatIpc(): void {
  if (registered) return
  registered = true
  handle('splat:jobs', () => splatJobs().list())
  handle('splat:startJob', async (params) => {
    try { return { ok: true, value: await splatJobs().start(params) } } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  handle('splat:cancelJob', (id) => splatJobs().cancel(id))
  handle('splat:inspectSource', async (path) => {
    try { return { ok: true, value: await inspectSource(path) } } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  handle('splat:pickSource', async (what) => {
    const window = getMainWindow()
    const options: Electron.OpenDialogOptions = what === 'folder'
      ? { title: 'Choose a folder of photos', buttonLabel: 'Use these photos', properties: ['openDirectory'] }
      : what === 'video'
        ? { title: 'Choose a video', buttonLabel: 'Use this video', properties: ['openFile'], filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'webm', 'm4v', 'mkv'] }] }
        : { title: 'Choose pictures', buttonLabel: 'Use these', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return picked.canceled || !picked.filePaths.length ? null : picked.filePaths
  })
  handle('splat:refine', async (params) => {
    try { return { ok: true, value: await splatJobs().refine(params) } } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  handle('splat:tools', () => allTools())
  handle('splat:installTool', async (id) => {
    if (id !== 'brush' && id !== 'colmap') return { ok: false, error: 'Unknown tool.' }
    try {
      await installManaged(root(), id, fetcher, (step, fraction) => { emit('splat:toolProgress', { id, step, fraction }) })
      await service(id).check()
      return { ok: true, value: await allTools() }
    } catch (error) {
      emit('splat:toolProgress', { id, step: 'Failed', fraction: 0 })
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  handle('splat:removeTool', async (id) => {
    if (id === 'brush' || id === 'colmap') { await removeManaged(root(), id); await service(id).check() }
    return allTools()
  })
  registerLocalEngineMethod('splat.job.start', (p) => splatJobs().start(p))
  registerLocalEngineMethod('splat.job.status', async (p) => {
    if (p.job) {
      const s = splatJobs().get(p.job)
      if (!s) throw new Error(`No splat job "${p.job}" (jobs are forgotten when the app restarts).`)
      return { jobs: [s] }
    }
    return { jobs: splatJobs().list() }
  })
  registerLocalEngineMethod('splat.job.cancel', async (p) => {
    const s = splatJobs().cancel(p.job)
    if (!s) throw new Error(`No splat job "${p.job}".`)
    return s
  })
}

