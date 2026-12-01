/**
 * One Blender run that converts a batch of model files (FBX, OBJ, Collada)
 * to .glb with `python/convert.py`, the same way agent runs start Blender
 * (`command.ts`: no window, factory settings, the engine's empty profile, a
 * clean environment; `process.ts`: time limit, cancellation, whole-tree
 * kill). Blender writes each result into the run's own folder; the engine
 * moves it into the project only afterwards, and never over a file that
 * appeared meanwhile.
 *
 * No Electron imports: tested with a fake process, and run for real by the
 * live test (`FOLIAGE_BLENDER_LIVE=1`).
 */
import { randomBytes } from 'node:crypto'
import { copyFile, link, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { BlenderInstall } from '../../shared/blender'
import { convertibleModelExtension, type ModelConversionFacts } from '../../shared/model-convert'
import { physicallyInsideProject } from '../agent/permissions'
import { blenderArgs, blenderEnv, type RunPaths } from './command'
import { scriptLog } from './output'
import { hashFile } from './outputs'
import { runProcess, type KillTreeFn, type SpawnFn } from './process'
import { objMaterialLibraries, type FileStat, type PlanFs } from './convert-plan'
import convertSource from './python/convert.py?raw'

export const CONVERT_LIMITS = { batch: 4, baseSeconds: 60, perFileSeconds: 120, maxSeconds: 600 } as const

export interface ConvertJob {
  id: string
  /** Project-relative source and output. */
  source: string
  glb: string
}

export interface ConvertJobResult {
  id: string
  ok: boolean
  error: string | null
  notes: string[]
  facts: ModelConversionFacts | null
  /** The finished .glb in the run folder (moved into the project by `placeConverted`). */
  file: string | null
}

export interface ConvertRunResult {
  results: ConvertJobResult[]
  /** Blender would not start: detection should look again. */
  launchFailed: boolean
  blender: string
  runDir: string
}

export interface ConvertDeps {
  install: BlenderInstall
  projectDir: string
  workRoot: string
  signal?: AbortSignal
  baseEnv?: NodeJS.ProcessEnv
  spawnFn?: SpawnFn
  killTreeFn?: KillTreeFn
}

interface PythonResult {
  id: string
  ok: boolean
  error?: string
  notes?: string[]
  facts?: ModelConversionFacts & { base?: number; meshes?: number }
}

export async function runConversions(jobs: ConvertJob[], deps: ConvertDeps): Promise<ConvertRunResult> {
  const runDir = join(deps.workRoot, 'runs', `${new Date().toISOString().replace(/[:.]/g, '-')}-convert-${randomBytes(4).toString('hex')}`)
  const profileDir = join(deps.workRoot, 'profile')
  const outDir = join(runDir, 'out')
  await Promise.all([mkdir(join(runDir, 'lib'), { recursive: true }), mkdir(outDir, { recursive: true }), mkdir(join(runDir, 'tmp'), { recursive: true }),
    ...['config', 'scripts', 'datafiles', 'extensions', 'resources'].map((d) => mkdir(join(profileDir, d), { recursive: true }))])
  const paths: RunPaths = { runDir, profileDir, bootstrap: join(runDir, 'lib', 'convert.py'), config: join(runDir, 'convert.json') }
  const reportPath = join(runDir, 'report.json')
  const pyJobs = jobs.map((job, i) => ({
    id: job.id,
    source: join(resolve(deps.projectDir), ...job.source.split('/')),
    ext: convertibleModelExtension(job.source) ?? '',
    target: join(outDir, `${i}.glb`),
  }))
  await Promise.all([
    writeFile(paths.bootstrap, convertSource, 'utf8'),
    writeFile(paths.config, JSON.stringify({ jobs: pyJobs, report: reportPath, writableRoots: [runDir, profileDir] }), 'utf8'),
  ])

  const seconds = Math.min(CONVERT_LIMITS.baseSeconds + CONVERT_LIMITS.perFileSeconds * jobs.length, CONVERT_LIMITS.maxSeconds)
  const proc = await runProcess(deps.install.path, blenderArgs(paths), {
    cwd: runDir, env: blenderEnv(deps.baseEnv ?? process.env, paths), timeoutMs: seconds * 1000,
    signal: deps.signal, spawnFn: deps.spawnFn, killTreeFn: deps.killTreeFn,
  })

  let report: { results?: PythonResult[]; blender?: string } | null = null
  try { report = JSON.parse(await readFile(reportPath, 'utf8')) } catch { report = null }
  const launchFailed = !!proc.spawnError || (!report && !proc.stopped && proc.exitCode !== 0 && proc.durationMs < 15_000 && !/Blender/i.test(proc.stdout))

  const why = proc.stopped === 'timeout' ? `Blender took longer than ${seconds} s and was stopped (a very large file?).`
    : proc.stopped === 'cancelled' ? 'The conversion was cancelled.'
      : proc.spawnError ? `Blender could not be started: ${proc.spawnError}`
        : `Blender stopped before it finished (exit code ${proc.exitCode ?? proc.signal}).${scriptLog(proc.stdout, proc.stderr, 600) ? `\n${scriptLog(proc.stdout, proc.stderr, 600)}` : ''}`
  const byId = new Map((report?.results ?? []).map((r) => [r.id, r]))
  const results = await Promise.all(jobs.map(async (job, i): Promise<ConvertJobResult> => {
    const r = byId.get(job.id)
    if (!r) return { id: job.id, ok: false, error: why, notes: [], facts: null, file: null }
    if (!r.ok) return { id: job.id, ok: false, error: r.error ?? 'Blender could not read the file.', notes: [], facts: null, file: null }
    const file = pyJobs[i]!.target
    const exists = await stat(file).then((s) => s.isFile() && s.size > 0, () => false)
    if (!exists) return { id: job.id, ok: false, error: 'Blender wrote no .glb.', notes: [], facts: null, file: null }
    const f = r.facts
    const facts: ModelConversionFacts | null = f ? { size: f.size, triangles: f.triangles, bones: f.bones, clips: f.clips ?? [], materials: f.materials, textures: f.textures } : null
    return { id: job.id, ok: true, error: null, notes: r.notes ?? [], facts, file }
  }))
  return { results, launchFailed, blender: report?.blender ?? deps.install.version, runDir }
}

/**
 * Moves a finished .glb into the project at `glb`. `replace` allows
 * overwriting (the file is this conversion's own earlier output, or the user
 * asked to convert again); otherwise an existing file stops it. Copy, then
 * rename, so the game never sees half a file.
 */
export async function placeConverted(file: string, projectDir: string, glb: string, replace: boolean): Promise<void> {
  if (!await physicallyInsideProject(glb, projectDir)) throw new Error(`${glb} is outside the project.`)
  const target = join(projectDir, ...glb.split('/'))
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
  await copyFile(file, temp)
  try {
    if (replace) await rename(temp, target)
    else {
      // A hard link fails when something appeared at the name since the plan (and appears all at once).
      try {
        await link(temp, target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${glb} appeared meanwhile, so it was left alone.`)
        // Drives without hard links: claim the name, then replace the empty claim.
        const handle = await open(target, 'wx')
        await handle.close()
        await rename(temp, target)
      }
    }
  } finally {
    await rm(temp, { force: true })
  }
}

/** The planner's file access on the real project. */
export function projectPlanFs(projectDir: string): PlanFs {
  const abs = (rel: string) => join(projectDir, ...rel.split('/'))
  return {
    async stat(rel): Promise<FileStat | null> {
      try {
        const s = await stat(abs(rel))
        return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null
      } catch { return null }
    },
    hash: (rel) => hashFile(abs(rel)),
    async deps(rel) {
      if (convertibleModelExtension(rel) !== '.obj') return []
      try {
        // mtllib lines come first in practice; the first megabyte is plenty.
        const handle = await open(abs(rel), 'r')
        try {
          const { buffer, bytesRead } = await handle.read(Buffer.alloc(1 << 20), 0, 1 << 20, 0)
          return objMaterialLibraries(rel, buffer.subarray(0, bytesRead).toString('utf8'))
        } finally { await handle.close() }
      } catch { return [] }
    },
  }
}
