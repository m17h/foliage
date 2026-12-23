/**
 * One Blender run, end to end: check the request, save the script next to
 * what it makes, start Blender headlessly with the bootstrap, enforce the time
 * limit and cancellation, then report what happened in a form the agent can
 * act on: a readable error pointing at the script's line, the files created
 * or replaced in the project, model facts and preview images.
 *
 * No Electron imports: tested with a fake process, and run for real by the
 * live test (`FOLIAGE_BLENDER_LIVE=1`).
 */
import { randomBytes } from 'node:crypto'
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve, win32 } from 'node:path'
import type { BlenderInstall } from '../../shared/blender'
import { BLENDER_SCRIPT_SUFFIX, blenderScriptStem } from '../../shared/blender'
import { physicallyInsideProject } from '../agent/permissions'
import { blenderArgs, blenderEnv, type RunPaths } from './command'
import { formatScriptError, scriptLog, type ScriptError } from './output'
import { classifyChanges, diffSnapshots, readManifest, recordFor, replaceableOutputs, snapshot, updateRecord, writeManifest } from './outputs'
import { runProcess, type KillTreeFn, type SpawnFn } from './process'
import { PROJECT_DATA_DIRS, PROJECT_MANIFEST_FILES } from '../../shared/project'
import foliageSource from './python/foliage.py?raw'
import bootstrapSource from './python/bootstrap.py?raw'
import previewSource from './python/preview.py?raw'
import buildersSource from './python/builders.py?raw'

export const RUN_LIMITS = { defaultSeconds: 120, maxSeconds: 1800, maxScriptBytes: 1_000_000, maxImports: 64 } as const
const IMPORTABLE = /\.(glb|gltf|fbx|obj|stl|ply|usd|usda|usdc|usdz)$/i
/** Engine files a script must never write, even new ones (with their names from before the rename to Foliage). */
const PROTECTED = [...PROJECT_MANIFEST_FILES, ...PROJECT_DATA_DIRS, '.git']

export interface BlenderRunRequest {
  /** What the run makes, in a few words ("Make sword.glb"). Shown to the user. */
  purpose: string
  /** Project-relative script file, e.g. "assets/models/sword.blender.py". */
  scriptPath: string
  /** New script text; omitted runs the script file as it is. */
  script?: string
  /** Project-relative .blend file to start from instead of an empty scene. */
  open?: string
  /** Project-relative model files imported before the script runs. */
  imports?: string[]
  timeoutSeconds?: number
  /** Render preview sheets of exported models (default true). */
  previews?: boolean
}

export interface ModelFacts {
  path: string
  /** Width, height, depth in meters (engine axes: Y up). */
  size: [number, number, number]
  /** Lowest point; 0 means it stands on the ground. */
  base: number
  center: [number, number]
  triangles: number
  vertices: number
  meshes: number
  materials: { name: string; color?: string; textured?: boolean; roughness?: number; metallic?: number; glow?: number }[]
  textures: number
  bones: number
  clips: { name: string; seconds: number; frames: number }[]
  fileBytes: number
}

export interface PreviewImage { kind: 'views' | 'clip'; label: string; file: string; clip?: string }

export interface BlenderRunResult {
  ok: boolean
  /** One plain line: what happened. */
  summary: string
  error: string | null
  log: string
  files: { created: string[]; replaced: string[]; removed: string[]; unexpected: string[] }
  exports: string[]
  saved: string[]
  models: { facts: ModelFacts; previews: PreviewImage[] }[]
  warnings: string[]
  blocked: string[]
  stopped: 'timeout' | 'cancelled' | null
  /** The program would not start: detection should look again. */
  launchFailed: boolean
  timing: { totalMs: number; startupMs: number | null; scriptMs: number | null; previewMs: number | null }
  blender: string
  scriptPath: string
  /** Temporary folder with the previews; remove with `disposeRun` once read. */
  runDir: string | null
}

export interface RunDeps {
  install: BlenderInstall
  projectDir: string
  /** Folder for run folders and the empty Blender profile (outside any project). */
  workRoot: string
  signal?: AbortSignal
  baseEnv?: NodeJS.ProcessEnv
  spawnFn?: SpawnFn
  killTreeFn?: KillTreeFn
  now?: () => number
}

class RunRefused extends Error {}

const toPosix = (p: string) => p.replace(/\\/g, '/')

/** A project-relative path the run may use, or a plain reason why not. */
export async function projectPath(projectDir: string, raw: string, what: string): Promise<string> {
  const rel = toPosix(String(raw ?? '').trim()).replace(/^\.\//, '')
  if (!rel || rel.includes('\0')) throw new RunRefused(`${what} is empty.`)
  if (isAbsolute(rel) || win32.isAbsolute(rel) || /^[a-z]:/i.test(rel)) throw new RunRefused(`${what} must be a path inside the project, like "assets/models/sword.blender.py", not ${rel}.`)
  if (rel.split('/').some((part) => part === '..')) throw new RunRefused(`${what} must stay inside the project (no "..").`)
  if (!await physicallyInsideProject(rel, projectDir)) throw new RunRefused(`${what} is outside the project.`)
  return rel
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true } catch { return false }
}

async function writeAtomic(target: string, text: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temp, text, 'utf8')
  try { await rename(temp, target) } catch (error) { await rm(temp, { force: true }); throw error }
}

/** Removes run folders left behind (crash, dev runs) after a day. */
export async function pruneRuns(workRoot: string, now = Date.now()): Promise<void> {
  const runs = join(workRoot, 'runs')
  let names: string[] = []
  try { names = await readdir(runs) } catch { return }
  await Promise.all(names.map(async (name) => {
    try {
      const s = await stat(join(runs, name))
      if (now - s.mtimeMs > 24 * 3600_000) await rm(join(runs, name), { recursive: true, force: true })
    } catch { /* gone */ }
  }))
}

export async function disposeRun(result: Pick<BlenderRunResult, 'runDir'>): Promise<void> {
  if (result.runDir) await rm(result.runDir, { recursive: true, force: true }).catch(() => undefined)
}

function refused(request: BlenderRunRequest, deps: RunDeps, message: string): BlenderRunResult {
  return {
    ok: false, summary: message, error: message, log: '', files: { created: [], replaced: [], removed: [], unexpected: [] },
    exports: [], saved: [], models: [], warnings: [], blocked: [], stopped: null, launchFailed: false,
    timing: { totalMs: 0, startupMs: null, scriptMs: null, previewMs: null }, blender: deps.install.version,
    scriptPath: toPosix(request.scriptPath ?? ''), runDir: null,
  }
}

interface PythonReport {
  startedAt: number
  scriptStartedAt: number | null
  scriptEndedAt: number | null
  endedAt?: number
  error: ScriptError | null
  exports: { path: string; file: string }[]
  saved: { path: string; file: string }[]
  warnings: string[]
  blocked: string[]
  models: { facts: ModelFacts; previews: PreviewImage[] }[]
  previewError: string | null
  blender: string | null
}

export async function runBlender(request: BlenderRunRequest, deps: RunDeps): Promise<BlenderRunResult> {
  const now = deps.now ?? Date.now
  const started = now()
  const root = deps.projectDir
  let scriptRel: string
  let openRel: string | null = null
  const importRels: string[] = []
  try {
    scriptRel = await projectPath(root, request.scriptPath, 'script_path')
    if (!/\.py$/i.test(scriptRel)) throw new RunRefused(`script_path must be a Python file ending in "${BLENDER_SCRIPT_SUFFIX}", e.g. "assets/models/${basename(scriptRel).replace(/\.[^.]*$/, '')}${BLENDER_SCRIPT_SUFFIX}".`)
    if (request.open) {
      openRel = await projectPath(root, request.open, 'open')
      if (!/\.blend$/i.test(openRel)) throw new RunRefused('open must be a .blend file in the project.')
      if (!await exists(join(root, openRel))) throw new RunRefused(`${openRel} doesn't exist.`)
    }
    for (const item of request.imports ?? []) {
      const rel = await projectPath(root, item, 'imports')
      if (!IMPORTABLE.test(rel)) throw new RunRefused(`${rel} can't be imported (supported: .glb, .gltf, .fbx, .obj, .stl, .ply, .usd).`)
      if (!await exists(join(root, rel))) throw new RunRefused(`${rel} doesn't exist.`)
      importRels.push(rel)
    }
    if (importRels.length > RUN_LIMITS.maxImports) throw new RunRefused(`At most ${RUN_LIMITS.maxImports} files can be imported per run.`)
  } catch (error) {
    if (error instanceof RunRefused) return refused(request, deps, error.message)
    throw error
  }

  const manifest = await readManifest(root)
  const scriptAbs = join(root, scriptRel)
  if (request.script !== undefined) {
    if (Buffer.byteLength(request.script, 'utf8') > RUN_LIMITS.maxScriptBytes) return refused(request, deps, `The script is larger than ${RUN_LIMITS.maxScriptBytes / 1000} KB. Split the work into several scripts.`)
    if (await exists(scriptAbs) && !recordFor(manifest, scriptRel)) {
      return refused(request, deps, `${scriptRel} already exists and wasn't written by a Blender run, so it won't be replaced. Run it as it is (leave out "script"), or choose a new script_path.`)
    }
    await writeAtomic(scriptAbs, request.script.endsWith('\n') ? request.script : `${request.script}\n`)
  } else if (!await exists(scriptAbs)) {
    return refused(request, deps, `${scriptRel} doesn't exist. Pass the script text in "script" to create it.`)
  }

  const replaceable = await replaceableOutputs(root, manifest, scriptRel)
  const before = await snapshot(root)

  // Everything for this run lives in its own temporary folder, outside the project.
  const runDir = join(deps.workRoot, 'runs', `${new Date(started).toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`)
  const lib = join(runDir, 'lib')
  const profileDir = join(deps.workRoot, 'profile')
  await Promise.all([mkdir(lib, { recursive: true }), mkdir(join(runDir, 'tmp'), { recursive: true }), mkdir(join(runDir, 'previews'), { recursive: true }),
    ...['config', 'scripts', 'datafiles', 'extensions', 'resources'].map((d) => mkdir(join(profileDir, d), { recursive: true }))])
  const paths: RunPaths = { runDir, profileDir, bootstrap: join(lib, 'bootstrap.py'), config: join(runDir, 'run.json') }
  const reportPath = join(runDir, 'report.json')
  await Promise.all([
    writeFile(paths.bootstrap, bootstrapSource, 'utf8'),
    writeFile(join(lib, 'foliage.py'), foliageSource, 'utf8'),
    writeFile(join(lib, 'preview.py'), previewSource, 'utf8'),
    writeFile(join(lib, 'builders.py'), buildersSource, 'utf8'),
    writeFile(paths.config, JSON.stringify({
      project: resolve(root), script: scriptAbs, scriptRel, stem: blenderScriptStem(scriptRel), lib, report: reportPath,
      previewDir: join(runDir, 'previews'), previews: request.previews !== false,
      open: openRel ? join(root, openRel) : null, imports: importRels.map((r) => join(root, r)),
      writableRoots: [runDir, profileDir], replaceable: replaceable.map((r) => join(root, r)), protected: PROTECTED,
    }), 'utf8'),
  ])

  const seconds = Math.min(Math.max(Math.round(request.timeoutSeconds ?? RUN_LIMITS.defaultSeconds), 5), RUN_LIMITS.maxSeconds)
  const spawnedAt = now()
  const proc = await runProcess(deps.install.path, blenderArgs(paths), {
    cwd: root, env: blenderEnv(deps.baseEnv ?? process.env, paths), timeoutMs: seconds * 1000,
    signal: deps.signal, spawnFn: deps.spawnFn, killTreeFn: deps.killTreeFn,
  })

  let report: PythonReport | null = null
  try { report = JSON.parse(await readFile(reportPath, 'utf8')) as PythonReport } catch { report = null }

  const after = await snapshot(root)
  const sorted = classifyChanges(diffSnapshots(before, after), scriptRel, replaceable)
  let updated = manifest
  try {
    updated = await updateRecord(root, manifest, scriptRel, sorted.produced, replaceable, now())
    await writeManifest(root, updated)
  } catch { /* the outputs exist either way; only regeneration loses track */ }

  const scriptName = basename(scriptRel)
  const warnings = [...(report?.warnings ?? [])]
  if (sorted.unexpected.length) warnings.push(`These files changed although this script did not make them (they can't be undone by the engine): ${sorted.unexpected.join(', ')}.`)
  if (sorted.removed.length) warnings.push(`These files were removed during the run: ${sorted.removed.join(', ')}.`)
  if (report?.previewError) warnings.push(`The preview could not be rendered: ${report.previewError.trim().split('\n').pop()}`)

  const own = new Set(replaceable.map((p) => p.toLowerCase()))
  const replaced = sorted.produced.filter((p) => own.has(p.toLowerCase()))
  const created = sorted.produced.filter((p) => !own.has(p.toLowerCase()))
  const launchFailed = !!proc.spawnError || (!report && !proc.stopped && proc.exitCode !== 0 && proc.durationMs < 15_000 && !/Blender/i.test(proc.stdout))

  let error: string | null = null
  if (proc.stopped === 'timeout') error = `Blender was stopped after ${seconds} s (the time limit). Look for an endless loop or very heavy geometry, or pass a larger timeout_seconds (at most ${RUN_LIMITS.maxSeconds}).`
  else if (proc.stopped === 'cancelled') error = 'The run was cancelled.'
  else if (proc.spawnError) error = `Blender could not be started: ${proc.spawnError}`
  else if (report?.error) error = formatScriptError(report.error, scriptName)
  else if (!report) {
    const tail = scriptLog(proc.stdout, proc.stderr, 1200)
    error = `Blender stopped before the script finished (exit code ${proc.exitCode ?? proc.signal}).${tail ? `\n${tail}` : ''}`
  }
  if (report?.blocked.length && report.error?.type !== 'PermissionError') warnings.push(`Blocked: ${report.blocked.join('; ')}`)

  const exports = [...new Set((report?.exports ?? []).map((e) => e.path))]
  const saved = [...new Set((report?.saved ?? []).map((e) => e.path))]
  const models = report?.models ?? []
  const ok = !error
  const made = [...exports, ...saved]
  const summary = ok
    ? made.length ? `Made ${made.join(', ')}${replaced.length ? ' (replacing the previous version)' : ''}.` : 'The script ran, but exported nothing (call foliage.export_glb()).'
    : error!.split('\n')[0]!

  const ended = now()
  return {
    ok, summary, error, log: scriptLog(proc.stdout, proc.stderr),
    files: { created, replaced, removed: sorted.removed, unexpected: sorted.unexpected },
    exports, saved, models, warnings, blocked: report?.blocked ?? [], stopped: proc.stopped, launchFailed,
    timing: {
      totalMs: ended - started,
      startupMs: report ? Math.max(0, Math.round(report.startedAt - spawnedAt)) : null,
      scriptMs: report?.scriptStartedAt && report.scriptEndedAt ? Math.round(report.scriptEndedAt - report.scriptStartedAt) : null,
      previewMs: report?.scriptEndedAt && report.endedAt && models.length ? Math.round(report.endedAt - report.scriptEndedAt) : null,
    },
    blender: report?.blender ?? deps.install.version,
    scriptPath: scriptRel,
    runDir,
  }
}
