/**
 * Game build service: one build queue per open project, the bundles kept in
 * memory for the game origin, and stack mapping for the console.
 */
import { dirname } from 'node:path'
import { PlayRuntimeCache } from './play-cache'
import type { BuildResult } from '@shared/play'
import type { GameBuildInfo, MappedStack } from '@shared/ipc'
import type { ProjectInfo } from '@shared/project'
import { emit } from '../context'
import { onProjectFileChanged } from '../project/service'
import { getCurrentProject, onCurrentProjectChanged } from '../project/state'
import { installMissing, PackageError } from '../project/packages'
import { BuildQueue, createPlayRunner, engineFolderLabels, type BuildOutput, type BuildTrigger } from './builder'
import { getEnginePaths } from './engine-paths'
import type { RuntimeFile } from './play-runtime'
import type { ServedBuild } from './protocol'
import { SourceMapIndex, StackMapper } from './sourcemap'

/** Successful builds kept for serving (a page may still be loading the previous one). */
const KEEP_BUILDS = 2
const MAX_STACKS = 200
const MAX_STACK_LENGTH = 8000

interface Session {
  project: ProjectInfo
  queue: BuildQueue | null
  /** Set when the engine itself cannot be found. */
  setupError: string | null
  outputs: BuildOutput[]
  mappers: Map<number, StackMapper>
  /** Also serve delayed imports from a running frame after a fallback rebuild. */
  runtime?: ReadonlyMap<string, RuntimeFile>
  runtimeMappers: Map<string, StackMapper>
  latest: GameBuildInfo | null
}

const runtimeCache = new PlayRuntimeCache()
let nextBuildId = 1
let session: Session | null = null
const builtListeners = new Set<(info: GameBuildInfo) => void>()

/** Called after every finished build of the open project (the Console's type check, type-console.ts). */
export function onGameBuilt(listener: (info: GameBuildInfo) => void): () => void {
  builtListeners.add(listener)
  return () => builtListeners.delete(listener)
}

function failed(text: string): BuildResult {
  return { id: nextBuildId++, ok: false, errors: [{ text }], warnings: [], durationMs: 0, behaviorFiles: [] }
}

function info(current: Session, result: BuildResult, hash: string | null, trigger: BuildTrigger): GameBuildInfo {
  const live = hash === null ? null : (current.outputs.find((o) => o.id === result.id)?.live ?? null)
  return {
    projectPath: current.project.path,
    result,
    hash,
    latestOkId: current.outputs.at(-1)?.id ?? null,
    trigger,
    ...(live ? { live } : {}),
  }
}

function openSession(project: ProjectInfo): void {
  const engine = getEnginePaths()
  const current: Session = {
    project,
    queue: null,
    setupError: engine ? null : 'The engine runtime files were not found, so game code cannot be built.',
    outputs: [],
    mappers: new Map(),
    runtimeMappers: new Map(),
    latest: null,
  }
  session = current
  if (!engine) return
  const runner = createPlayRunner({
    projectRoot: project.path,
    projectName: project.name,
    mainScene: project.manifest.mainScene,
    engine,
  }, runtimeCache)
  current.queue = new BuildQueue(runner, {
    nextId: () => nextBuildId++,
    onStart: () => {
      if (session === current) emit('game:buildStarted', { projectPath: project.path })
    },
    onEnd: (result, output, trigger) => {
      if (session !== current) return
      if (output) {
        if (output.runtime) current.runtime = output.runtime
        current.outputs.push(output)
        while (current.outputs.length > KEEP_BUILDS) {
          const dropped = current.outputs.shift()
          if (dropped) current.mappers.delete(dropped.id)
        }
      }
      current.latest = info(current, result, output?.hash ?? null, trigger)
      emit('game:built', current.latest)
      for (const listener of builtListeners) listener(current.latest)
    },
  })
  void current.queue.request({ trigger: 'open' }).catch(() => undefined)
}

function closeSession(): void {
  const previous = session
  session = null
  void previous?.queue?.dispose().catch(() => undefined)
}

/** Builds the open project (see `game:build`). Null when no project is open. */
export async function buildGame(options: { force?: boolean } = {}): Promise<GameBuildInfo | null> {
  const current = session
  if (!current) return null
  if (!current.queue) {
    current.latest = info(current, failed(current.setupError ?? 'Game code cannot be built.'), null, 'request')
    return current.latest
  }
  let result = await current.queue.request({ force: options.force === true })
  // Packages the game lists but that were not copied with it (an experiment, another computer, an undo).
  if (!result.ok && session === current) {
    try {
      if (await installMissing(current.project.path, result.errors)) result = await current.queue.request({ force: true })
    } catch (error) {
      if (!(error instanceof PackageError)) throw error
      result = { ...result, errors: [{ text: `The game's packages are not here yet. ${error.message}` }, ...result.errors] }
      return info(current, result, null, 'request')
    }
  }
  if (session !== current) throw new Error('The project was closed during the build.')
  if (current.latest?.result.id === result.id) return current.latest
  return info(current, result, current.outputs.find((o) => o.id === result.id)?.hash ?? null, 'request')
}

/** The newest successful build, or a specific one while it is still kept. */
export function getServedBuild(id: number | null): ServedBuild | null {
  const current = session
  if (!current || current.project !== getCurrentProject()) return null
  const output = (id !== null ? current.outputs.find((o) => o.id === id) : undefined) ?? current.outputs.at(-1)
  return output ? { id: output.id, js: output.js, map: output.map } : null
}

export function getRuntimeFile(name: string): RuntimeFile | undefined {
  if (!session || session.project !== getCurrentProject()) return undefined
  return session.runtime?.get(name)
}

function mapperFor(current: Session, buildId: number): StackMapper | null {
  const cached = current.mappers.get(buildId)
  if (cached) return cached
  const output = current.outputs.find((o) => o.id === buildId)
  const engine = getEnginePaths()
  if (!output || !engine) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(output.map))
  } catch {
    return null
  }
  const mapper = new StackMapper(new SourceMapIndex(parsed as { sources?: unknown; mappings?: unknown }), {
    projectRoot: current.project.path,
    engineFolders: engineFolderLabels(engine),
    runtimeMapper(name) {
      const file = output.runtime?.get(name)
      if (!file?.map) return null
      const hit = current.runtimeMappers.get(name)
      if (hit) return hit
      const index = new SourceMapIndex(JSON.parse(new TextDecoder().decode(file.map)))
      const mapped = new StackMapper(index, { projectRoot: dirname(engine.nodeModulesDir), engineFolders: engineFolderLabels(engine) })
      current.runtimeMappers.set(name, mapped)
      return mapped
    },
  })
  current.mappers.set(buildId, mapper)
  return mapper
}

export function mapStacks(buildId: unknown, stacks: unknown): MappedStack[] {
  if (!Array.isArray(stacks)) return []
  const list = stacks.slice(0, MAX_STACKS).map((s) => (typeof s === 'string' ? s.slice(0, MAX_STACK_LENGTH) : ''))
  const current = session
  const mapper = current && typeof buildId === 'number' && Number.isSafeInteger(buildId) ? mapperFor(current, buildId) : null
  return list.map((stack) => (mapper ? mapper.mapStack(stack) : { stack, location: null }))
}

export function startGameService(): () => void {
  const unsubscribeProject = onCurrentProjectChanged((project) => {
    closeSession()
    if (project) openSession(project)
  })
  const unsubscribeFiles = onProjectFileChanged((event) => {
    session?.queue?.notifyChange(event)
  })
  const project = getCurrentProject()
  if (project) openSession(project)
  return () => {
    unsubscribeProject()
    unsubscribeFiles()
    closeSession()
    runtimeCache.clear()
  }
}

export function stopGameService(): Promise<void> {
  runtimeCache.clear()
  const previous = session
  session = null
  return previous?.queue?.dispose() ?? Promise.resolve()
}
