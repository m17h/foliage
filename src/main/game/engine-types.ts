/**
 * The engine's types for game code: a folder shaped like `node_modules` that
 * a project's type check (and any editor opened on the project) reads.
 *
 *   node_modules/engine/            declarations of the runtime (`import ... from 'engine'`),
 *                                   emitted from the engine's own sources
 *   node_modules/@types/three,      the declarations of the packages the engine provides
 *   node_modules/@types/webxr,      (only `.d.ts`/`.d.cts` files and `package.json`)
 *   node_modules/zod,
 *   node_modules/@dimforge/rapier3d-compat
 *
 * Made once per engine version with the TypeScript compiler that ships with
 * the app (`typeScriptCompiler`), kept in a cache folder, and copied into
 * projects by `type-check.ts`. The compiler is TypeScript 7's native program
 * (Apache-2.0): in development the repository's own copy, in the installed app
 * `resources/engine/node_modules/@typescript/typescript-<platform>-<arch>`
 * (electron-builder.yml), next to the engine's other packages.
 */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { EnginePaths } from './engine-paths'

/** Packages whose declarations game code sees, by where they are in the engine's node_modules. */
export const TYPE_PACKAGES = ['@types/three', '@types/webxr', 'zod', '@dimforge/rapier3d-compat'] as const

/** Bumped when the layout of a pack changes, so old caches are not reused. */
const PACK_FORMAT = 1
const EMIT_TIMEOUT_MS = 120_000
const toPosix = (path: string) => path.split(sep).join('/')

/** The TypeScript compiler program shipped with the engine for this computer, or null when it is missing. */
export function typeScriptCompiler(engine: EnginePaths, platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const path = join(engine.nodeModulesDir, '@typescript', `typescript-${platform}-${arch}`, 'lib', platform === 'win32' ? 'tsc.exe' : 'tsc')
  return existsSync(path) ? path : null
}

export interface RunResult {
  code: number | null
  output: string
  timedOut: boolean
}

/** Runs the compiler without a console window; never rejects for a non-zero exit. */
export function runCompiler(exe: string, args: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let size = 0
    const take = (chunk: Buffer) => {
      // Enough for hundreds of errors; the rest is not needed.
      if (size < 4 * 1024 * 1024) chunks.push(chunk)
      size += chunk.length
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output: Buffer.concat(chunks).toString('utf8'), timedOut })
    })
  })
}

// --- engine stamp -----------------------------------------------------------

async function listFiles(dir: string, keep: (rel: string) => boolean, skipDir: (name: string) => boolean = () => false): Promise<string[]> {
  const out: string[] = []
  const walk = async (current: string): Promise<void> => {
    let entries
    try { entries = await readdir(current, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        if (!skipDir(entry.name)) await walk(full)
      } else if (entry.isFile()) {
        const rel = toPosix(relative(dir, full))
        if (keep(rel)) out.push(rel)
      }
    }
  }
  await walk(dir)
  return out.sort()
}

const isSource = (rel: string) => /\.tsx?$/.test(rel) && !/\.test\.tsx?$/.test(rel) && !/\.d\.ts$/.test(rel)

/** Changes whenever the engine's sources, its type packages or the compiler change (sizes and times, not contents). */
export async function engineTypesKey(engine: EnginePaths, compiler: string): Promise<string> {
  const hash = createHash('sha1').update(`format ${PACK_FORMAT}\n`)
  for (const [label, dir] of [['runtime', engine.runtimeDir], ['shared', engine.sharedDir]] as const) {
    for (const rel of await listFiles(dir, isSource)) {
      const s = await stat(join(dir, rel)).catch(() => null)
      hash.update(`${label}/${rel}:${s?.size}:${s?.mtimeMs}\n`)
    }
  }
  for (const name of TYPE_PACKAGES) {
    hash.update(`${name}:${await readFile(join(engine.nodeModulesDir, ...name.split('/'), 'package.json'), 'utf8').catch(() => 'missing')}\n`)
  }
  const exe = await stat(compiler).catch(() => null)
  hash.update(`compiler:${exe?.size}:${exe?.mtimeMs}`)
  return hash.digest('hex').slice(0, 16)
}

// --- the pack ---------------------------------------------------------------

export interface EngineTypesPack {
  /** Folder holding `node_modules/` (engine, three, ...). */
  dir: string
  /** Content hash of every file in it: equal hashes, equal types. */
  hash: string
  /** Problems the compiler reported in the engine's own sources (declarations are emitted anyway). */
  emitNotes: string[]
}

/** `@shared/x` imports in emitted declarations, made relative so the folder stands alone. */
export function rewriteSharedImports(text: string, fileRel: string): string {
  const fromDir = dirname(fileRel)
  return text.replace(/(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])@shared\/([^'"]+)\2/g, (_m, lead: string, quote: string, rest: string) => {
    let rel = toPosix(relative(fromDir, `shared/${rest}`))
    if (!rel.startsWith('.')) rel = `./${rel}`
    return `${lead}${quote}${rel}${quote}`
  })
}

const isTypeFile = (rel: string) => /\.d\.[cm]?ts$/.test(rel) || rel === 'package.json' || /^LICEN[CS]E/i.test(rel)

async function copyTypePackage(from: string, to: string): Promise<void> {
  for (const rel of await listFiles(from, isTypeFile, (name) => name === 'node_modules')) {
    await mkdir(dirname(join(to, rel)), { recursive: true })
    await cp(join(from, rel), join(to, rel))
  }
}

async function contentHash(dir: string): Promise<string> {
  const hash = createHash('sha1')
  for (const rel of await listFiles(dir, () => true)) {
    hash.update(`${rel}\n`)
    hash.update(await readFile(join(dir, rel)))
  }
  return hash.digest('hex').slice(0, 16)
}

/** Emits the runtime's declarations and assembles a pack in `dir` (which must not exist). */
async function makePack(engine: EnginePaths, compiler: string, dir: string): Promise<EngineTypesPack> {
  const root = dirname(engine.runtimeDir)
  if (dirname(engine.sharedDir) !== root) throw new Error('The engine runtime and shared folders are not side by side.')
  const work = join(dir, 'emit')
  await mkdir(work, { recursive: true })
  const config = {
    compilerOptions: {
      target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES2023', 'DOM', 'DOM.Iterable'], types: [],
      strict: true, skipLibCheck: true, esModuleInterop: true, resolveJsonModule: true, allowImportingTsExtensions: true,
      declaration: true, emitDeclarationOnly: true, outDir: toPosix(join(work, 'out')), rootDir: toPosix(root),
      paths: { '@shared/*': [`${toPosix(engine.sharedDir)}/*`] },
    },
    files: [toPosix(join(engine.runtimeDir, 'index.ts'))],
  }
  await writeFile(join(work, 'tsconfig.json'), JSON.stringify(config, null, 2))
  const run = await runCompiler(compiler, ['-p', 'tsconfig.json', '--pretty', 'false'], work, EMIT_TIMEOUT_MS)
  if (run.timedOut) throw new Error('Making the engine\'s type declarations took too long.')
  const out = join(work, 'out')
  const runtimeOut = join(out, relative(root, engine.runtimeDir))
  if (!existsSync(join(runtimeOut, 'index.d.ts'))) throw new Error(`The engine's type declarations could not be made: ${run.output.trim().slice(0, 500) || `exit code ${run.code}`}`)
  const types = join(dir, 'node_modules')
  const engineDir = join(types, 'engine')
  for (const [label, from] of [['runtime', runtimeOut], ['shared', join(out, relative(root, engine.sharedDir))]] as const) {
    for (const rel of await listFiles(from, (r) => r.endsWith('.d.ts'))) {
      const target = `${label}/${rel}`
      await mkdir(dirname(join(engineDir, target)), { recursive: true })
      await writeFile(join(engineDir, target), rewriteSharedImports(await readFile(join(from, rel), 'utf8'), target))
    }
  }
  await writeFile(join(engineDir, 'package.json'), `${JSON.stringify({ name: 'engine', private: true, types: 'runtime/index.d.ts' }, null, 2)}\n`)
  for (const name of TYPE_PACKAGES) {
    const from = join(engine.nodeModulesDir, ...name.split('/'))
    if (existsSync(join(from, 'package.json'))) await copyTypePackage(from, join(types, ...name.split('/')))
  }
  await rm(work, { recursive: true, force: true })
  const emitNotes = run.output.split(/\r?\n/).filter((line) => /error TS\d+/.test(line)).slice(0, 50)
  const pack = { dir, hash: await contentHash(types), emitNotes }
  await writeFile(join(dir, 'pack.json'), JSON.stringify({ hash: pack.hash, emitNotes }, null, 2))
  return pack
}

async function readPack(dir: string): Promise<EngineTypesPack | null> {
  try {
    const data = JSON.parse(await readFile(join(dir, 'pack.json'), 'utf8')) as { hash?: unknown; emitNotes?: unknown }
    if (typeof data.hash !== 'string' || !existsSync(join(dir, 'node_modules', 'engine', 'runtime', 'index.d.ts'))) return null
    return { dir, hash: data.hash, emitNotes: Array.isArray(data.emitNotes) ? data.emitNotes.map(String) : [] }
  } catch {
    return null
  }
}

export function defaultTypesCacheRoot(): string {
  return join(tmpdir(), 'foliage-engine-types')
}

const making = new Map<string, Promise<EngineTypesPack>>()

/**
 * The engine's types, made when this engine version has none in `cacheRoot`
 * yet (well under a second with the native compiler; once per version). Old
 * versions in the cache are removed.
 */
export async function engineTypesPack(engine: EnginePaths, options: { cacheRoot?: string; compiler?: string } = {}): Promise<EngineTypesPack> {
  const compiler = options.compiler ?? typeScriptCompiler(engine)
  if (!compiler) throw new Error('The TypeScript compiler that comes with the engine is missing, so game code types cannot be checked. Reinstall Foliage.')
  const cacheRoot = options.cacheRoot ?? defaultTypesCacheRoot()
  const key = await engineTypesKey(engine, compiler)
  const dir = join(cacheRoot, key)
  const pending = making.get(dir)
  if (pending) return pending
  const job = (async () => {
    const found = await readPack(dir)
    if (found) return found
    await mkdir(cacheRoot, { recursive: true })
    const temp = join(cacheRoot, `${key}.${randomBytes(4).toString('hex')}.tmp`)
    try {
      const made = await makePack(engine, compiler, temp)
      try {
        await rename(temp, dir)
      } catch {
        // Another app window made it meanwhile.
        const other = await readPack(dir)
        if (other) return other
        throw new Error('The engine\'s types could not be stored.')
      }
      await pruneCache(cacheRoot, key)
      return { ...made, dir }
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    }
  })()
  making.set(dir, job)
  try {
    return await job
  } finally {
    making.delete(dir)
  }
}

/** Removes cached packs of other engine versions (and leftovers of interrupted ones) older than an hour. */
async function pruneCache(cacheRoot: string, keep: string): Promise<void> {
  let entries: string[]
  try { entries = await readdir(cacheRoot) } catch { return }
  const hourAgo = Date.now() - 60 * 60 * 1000
  for (const name of entries) {
    if (name === keep) continue
    const full = join(cacheRoot, name)
    const s = await stat(full).catch(() => null)
    if (s && s.mtimeMs < hourAgo) await rm(full, { recursive: true, force: true }).catch(() => undefined)
  }
}
