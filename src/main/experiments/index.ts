/**
 * Experiments in the main process: the registry of copies, the hidden editors, and the IPC the
 * panel uses (store/experiments.ts). docs/design/2026-12-10-experiments.md.
 */
import { app, shell } from 'electron'
import { extname, join, resolve, sep } from 'node:path'
import type { PartChoice } from '../../shared/experiments/merge'
import type { ExperimentInfo, ExperimentSide } from '../../shared/experiments/types'
import type { Result } from '../../shared/project'
import { emit, handle } from '../context'
import { setEngineRouter } from '../engine-rpc'
import { playUsage } from '../game/play-usage'
import { editorWritesSince } from '../project/editor-writes'
import { getCurrentProject } from '../project/state'
import type { CheckpointStore, ReplyCopy } from '../agent/checkpoints'
import { EditorHosts, hostEngineMessage } from './hosts'
import { bringIn, experimentChanges, reader } from './merge-files'
import { ExperimentRegistry, samePath, type StoredExperiment } from './registry'

export interface ExperimentDeps {
  checkpoints(projectDir: string): CheckpointStore
  replyCopy(home: string, request: unknown): Promise<ReplyCopy>
  /** A reply works in this folder. */
  working(dir: string): boolean
  /** Any reply works or finishes in this folder (bringing in waits then). */
  busy(dir: string): boolean
}

let deps: ExperimentDeps | null = null
let registry: ExperimentRegistry | null = null
let hosts: EditorHosts | null = null

const root = () => join(app.getPath('userData'), 'experiments')
const info = ({ version: _v, base: _b, ...rest }: StoredExperiment): ExperimentInfo => rest
const failure = (error: unknown): { ok: false; error: string } => ({ ok: false, error: error instanceof Error ? error.message : String(error) })

function experiments(): ExperimentRegistry {
  if (!deps) throw new Error('Experiments are not set up.')
  return (registry ??= new ExperimentRegistry(root(), (dir) => deps!.checkpoints(dir), (path) => shell.trashItem(path)))
}

/** The hidden editors (created on first use). */
export function editorHosts(): EditorHosts {
  return (hosts ??= new EditorHosts({
    shownDir: () => getCurrentProject()?.path ?? null,
    working: (dir) => deps?.working(dir) ?? false,
    dataDir: root,
    command: () => {
      const env = { ...process.env }
      for (const name of ['FOLIAGE_AUTOMATION', 'FOLIAGE_SHOT', 'FOLIAGE_SHOT_SIZE', 'ELECTRON_RUN_AS_NODE', 'FOLIAGE_LIVE_AGENT']) delete env[name]
      // A development run starts the same script it was started with; a packaged app is just itself.
      const args = app.isPackaged ? [] : process.argv.slice(1).filter((a) => !/^--(inspect|remote-debugging)/.test(a))
      return { file: process.execPath, args, env }
    },
    changed: () => {
      const home = homeOf(getCurrentProject()?.path ?? null)
      if (home) emit('experiments:changed', { home })
    },
  }))
}

/** The game a folder belongs to (an experiment's copy belongs to its game). */
export function homeOf(dir: string | null): string | null {
  if (!dir) return null
  return registry ? registry.homeOf(dir) : dir
}

/** The game the window's conversations belong to: the open game, also while one of its experiments is in view. */
export const currentHome = (): string | null => homeOf(getCurrentProject()?.path ?? null)

/** What the agent host needs (main/agent/types.ts `experiments`). */
export const agentExperiments = {
  dirOf(id: string): string | null {
    const e = registry?.get(id)
    const home = currentHome()
    return e && home && samePath(e.home, home) ? e.dir : null
  },
  active(dir: string): boolean {
    const home = currentHome()
    return !!home && samePath(homeOf(dir) ?? dir, home)
  },
  note(dir: string): string | null {
    const e = registry?.ofDir(dir)
    if (!e) return null
    return `## You work in an experiment\nThis conversation works in "${e.name}", a copy of the user's game made so they can try a bigger change without risk. Work in it exactly as you would in the game itself (your working folder is the copy). The user switches between their game and this experiment at the top of the window, plays both, and brings the parts they like into their game afterwards. Don't touch the game's own folder.`
  },
  prepare(dir: string): void {
    editorHosts().prepare(dir)
  },
}

async function experimentOf(id: string): Promise<StoredExperiment> {
  const known = experiments().get(id)
  if (known) return known
  const home = currentHome()
  if (home) for (const e of await experiments().list(home)) if (e.id === id) return e
  throw new Error('This experiment is no longer here.')
}

const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' }
const MAX_SHOWN = 4 * 1024 * 1024

export function registerExperimentsIpc(dependencies: ExperimentDeps): void {
  deps = dependencies
  setEngineRouter((method, params, options) => {
    const dir = options.project
    if (!dir) return null
    return editorHosts().route(dir, (host) => host.request(hostEngineMessage(method, params, options), options.timeoutMs + 10_000, options.signal))
  })

  handle('experiments:list', async (home) => (typeof home === 'string' && home ? (await experiments().list(home)).map(info) : []))

  handle('experiments:create', async (request): Promise<Result<ExperimentInfo>> => {
    try {
      const home = currentHome()
      if (!home || typeof request?.home !== 'string' || !samePath(request.home, home)) return { ok: false, error: 'Open the game first.' }
      const threads = Array.isArray(request.threads) ? request.threads.filter((t) => typeof t === 'string').slice(0, 20) : []
      const from = request.fromVersion
      if (from !== undefined && (typeof from !== 'string' || !from || from.length > 100 || deps!.busy(home))) {
        return { ok: false, error: 'Wait for any replies to finish and choose a saved version again.' }
      }
      let reply: ReplyCopy | undefined
      if (request.fromReply !== undefined) {
        if (from || threads.length || deps!.busy(home)) return { ok: false, error: 'Wait for the active replies to finish before comparing changes.' }
        reply = await deps!.replyCopy(home, request.fromReply)
      }
      const made = await experiments().create(home, typeof request.name === 'string' ? request.name : 'Experiment', threads, from, reply)
      emit('experiments:changed', { home })
      return { ok: true, value: info(made) }
    } catch (error) { return failure(error) }
  })

  handle('experiments:update', async (id, patch) => {
    try {
      const e = await experimentOf(String(id))
      const next: StoredExperiment = {
        ...e,
        ...(typeof patch?.name === 'string' && patch.name.trim() ? { name: patch.name.replace(/\s+/g, ' ').trim().slice(0, 48) } : {}),
        ...(Array.isArray(patch?.threads) ? { threads: patch.threads.filter((t) => typeof t === 'string').slice(0, 20) } : {}),
      }
      await experiments().save(next)
      emit('experiments:changed', { home: e.home })
      return { ok: true, value: info(next) }
    } catch (error) { return failure(error) }
  })

  handle('experiments:discard', async (id) => {
    try {
      const e = await experimentOf(String(id))
      if (deps!.busy(e.dir)) return { ok: false, error: 'Claude is still working in this experiment. Stop it first.' }
      const shown = getCurrentProject()?.path
      if (shown && samePath(shown, e.dir)) return { ok: false, error: 'Switch to your game first.' }
      await editorHosts().forgetDir(e.dir)
      await experiments().discard(e.id)
      emit('experiments:changed', { home: e.home })
      return { ok: true, value: null }
    } catch (error) { return failure(error) }
  })

  handle('experiments:changes', async (id) => {
    try {
      const e = await experimentOf(String(id))
      await editorHosts().flush(e.dir).catch(() => undefined)
      const { parts, skipped, revision } = await experimentChanges(e, deps!.checkpoints(e.home))
      for (const part of parts) {
        if (part.kind === 'file' && part.change === 'removed' && playUsage.saw(e.home, part.file)) part.loadedInPlay = true
      }
      return { ok: true, value: { parts, skipped, revision } }
    } catch (error) { return failure(error) }
  })

  handle('experiments:file', async (id, side: ExperimentSide, path) => {
    try {
      const e = await experimentOf(String(id))
      if (typeof path !== 'string' || !path || path.includes('..')) return null
      const read = reader(e, deps!.checkpoints(e.home))
      const data = side === 'base' ? await read.base(path) : side === 'experiment' ? await read.exp(path) : await read.mine(path)
      if (!data || data.length > MAX_SHOWN) return null
      const type = IMAGE_TYPES[extname(path).toLowerCase()]
      return type ? `data:${type};base64,${data.toString('base64')}` : data.toString('utf8')
    } catch { return null }
  })

  handle('experiments:bringIn', async (id, choices: Record<string, PartChoice>, revision) => {
    try {
      const e = await experimentOf(String(id))
      const shown = getCurrentProject()?.path
      if (!shown || !samePath(shown, e.home)) return { ok: false, error: 'Switch to your game first: the parts are brought into it.' }
      if (deps!.busy(e.home)) return { ok: false, error: 'An assistant is working in your game. Wait for it to finish, or stop it, then try again.' }
      await editorHosts().flush(e.dir).catch(() => undefined)
      const store = deps!.checkpoints(e.home)
      const result = await bringIn(e, store, choices && typeof choices === 'object' ? choices : {}, revision, async () => (await store.create('experiment')).id)
      const next: StoredExperiment = { ...e, broughtIn: { at: Date.now(), parts: result.parts, before: result.before, after: result.after } }
      await experiments().save(next)
      emit('experiments:changed', { home: e.home })
      return { ok: true, value: { written: result.written, before: result.before, after: result.after } }
    } catch (error) { return failure(error) }
  })

  handle('experiments:undoBringIn', async (id) => {
    try {
      const e = await experimentOf(String(id))
      const last = e.broughtIn
      if (!last?.after || last.after === last.before) return { ok: false, error: 'Nothing was brought in to undo.' }
      if (deps!.busy(e.home)) return { ok: false, error: 'An assistant is working in your game. Wait for it to finish, or stop it, then try again.' }
      const store = deps!.checkpoints(e.home)
      const request = { target: last.before, from: last.before, to: last.after, expected: last.after }
      const plan = await store.plan(request)
      if (plan.laterEdits.length || plan.unavailable.length) return { ok: false, error: 'Some files changed or became unavailable. Use Project history to recover the earlier version without overwriting newer edits.' }
      const outcome = await store.restore({ ...request, seen: plan.seen })
      if (outcome.stale) return { ok: false, error: 'The game changed while undoing. Try again.' }
      if (outcome.failed.length) return { ok: false, error: 'Undo could not restore every file. Check Project history for the saved version.' }
      await experiments().save({ ...e, broughtIn: null })
      emit('experiments:changed', { home: e.home })
      return { ok: true, value: { restored: outcome.restored } }
    } catch (error) { return failure(error) }
  })

  handle('experiments:release', async (dir) => {
    try {
      if (typeof dir !== 'string' || !dir) return { ok: false, error: 'No folder.' }
      await editorHosts().release(dir)
      return { ok: true, value: null }
    } catch (error) { return failure(error) }
  })
  handle('experiments:shown', (dir) => editorHosts().shown(typeof dir === 'string' ? dir : null))
  handle('experiments:flush', async (dir) => {
    try {
      if (typeof dir === 'string') await editorHosts().flush(dir)
      return { ok: true, value: null }
    } catch (error) { return failure(error) }
  })
  handle('experiments:replyWrites', async (turnId) => {
    if (typeof turnId !== 'string') return []
    const own = editorWritesSince(0).filter((w) => w.origin?.reply === turnId).map((w) => w.path)
    return [...new Set([...own, ...(await editorHosts().replyWrites(turnId))])]
  })
  handle('experiments:hosts', () => editorHosts().list())
}

/** Whether a folder is an experiment's copy (kept out of recent projects). */
export function isExperimentDir(dir: string): boolean {
  if (registry?.ofDir(dir)) return true
  const base = resolve(root()) + sep
  return (process.platform === 'win32' ? resolve(dir).toLowerCase().startsWith(base.toLowerCase()) : resolve(dir).startsWith(base))
}

export async function shutdownExperiments(): Promise<void> {
  await hosts?.shutdown()
}
