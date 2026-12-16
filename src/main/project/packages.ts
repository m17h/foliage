/**
 * npm packages of a game: adding, removing and downloading them without Node or
 * npm on the computer. They land in the project's own `node_modules`, where
 * game code finds them (game/resolve.ts), and in its ordinary `package.json`
 * and lock file, so `npm install` works on the same project too.
 *
 * - Only from the public npm registry, and a package's install scripts never
 *   run: adding one runs none of its code outside the game.
 * - Nothing is downloaded that the user did not agree to on this computer: a
 *   list that came another way (an AI wrote package.json, a project from
 *   someone else) waits for File › Packages or an approved install_packages.
 * - npm's own installer library does the work (@npmcli/arborist), in a process
 *   of its own that can be stopped.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GamePackage, PackageChange } from '../../shared/packages'
import { ENGINE_PACKAGES } from '../game/engine-paths'

const LIMIT_MS = 5 * 60_000
const NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i
/** A version, range or tag: never an address, a folder or another package's name. */
const VERSION = /^[\w.^~<>=*|+ -]{1,100}$/

export class PackageError extends Error {}

const WORKER = `process.once('message', async ({ library, options, change }) => {
  let answer
  try {
    const Arborist = require(library)
    await new Arborist(options).reify(change)
    answer = { ok: true }
  } catch (error) { answer = { ok: false, code: String(error && error.code), text: String(error && error.message).slice(0, 500) } }
  process.send(answer, () => process.exit(0))
})`

interface Options {
  signal?: AbortSignal
  /** Tests: another registry. */
  registry?: string
  /** Downloaded packages, kept for next time. */
  cache?: string
}
interface Change { add?: string[]; rm?: string[]; prune?: boolean }

let cacheDir = join(tmpdir(), 'foliage-npm-cache')
export function setPackageCache(dir: string): void { cacheDir = dir }

function explain(code: string, text: string): string {
  if (code === 'E404') return 'npm has no package by that name. Check the spelling.'
  if (code === 'ETARGET') return 'That version does not exist. Leave the version out for the newest one.'
  if (/^(?:ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|ENETUNREACH|ERR_SOCKET|FETCH_ERROR|EIDLETIMEOUT)/.test(code)) return 'npm could not be reached. Check the internet connection and try again.'
  if (code === 'EJSONPARSE') return 'The game\'s package.json is not valid JSON. Fix it first.'
  if (code === 'ENOSPC') return 'The disk is full.'
  if (['EPERM', 'EACCES', 'EBUSY'].includes(code)) return 'A file in node_modules is in use or protected. Close programs using this folder and try again.'
  return `The packages could not be installed (${code === 'undefined' ? text || 'unknown error' : code}).`
}

/** One change at a time per project. */
const queues = new Map<string, Promise<unknown>>()

function reify(dir: string, change: Change, { signal, registry, cache }: Options): Promise<void> {
  const run = () => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new PackageError('Stopped.'))
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMPDIR|TEMP|TMP|LANG|LC_ALL|HTTPS?_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS)$/i.test(key)))
    const child = spawn(process.execPath, ['-e', WORKER], { cwd: tmpdir(), env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
    let answer: { ok: boolean; code?: string; text?: string } | null = null
    let why: string | null = null
    const end = (reason: string) => { why = reason; child.kill('SIGKILL') }
    const stop = () => end('Stopped.')
    const timer = setTimeout(() => end('Installing took too long. Check the internet connection and try again.'), LIMIT_MS)
    signal?.addEventListener('abort', stop, { once: true })
    child.on('message', (message) => { answer = message as typeof answer })
    child.once('error', () => { why ??= 'The installer could not start.' })
    child.once('close', () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (answer?.ok) resolve()
      else reject(new PackageError(why ?? (answer ? explain(answer.code ?? '', answer.text ?? '') : 'The installer stopped unexpectedly. Try again.')))
    })
    child.send({
      library: createRequire(import.meta.url).resolve('@npmcli/arborist'),
      options: {
        path: dir, cache: cache ?? cacheDir, registry: registry ?? 'https://registry.npmjs.org/',
        ignoreScripts: true, binLinks: false, audit: false, fund: false, legacyPeerDeps: true, allowGit: 'none', allowRemote: 'none',
      },
      change: { ...change, save: !!(change.add ?? change.rm), ignoreScripts: true },
    }, () => undefined)
  })
  const next = (queues.get(dir) ?? Promise.resolve()).then(run)
  const settled = next.catch(() => undefined)
  queues.set(dir, settled)
  void settled.then(() => { if (queues.get(dir) === settled) queues.delete(dir) })
  return next
}

async function json(path: string): Promise<Record<string, unknown> | null> {
  try { return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown> } catch { return null }
}
const listed = (manifest: Record<string, unknown> | null): Record<string, string> => {
  const deps = manifest?.dependencies
  return deps && typeof deps === 'object' ? deps as Record<string, string> : {}
}
/** Every package the game lists, its tools too: what an install downloads. */
const wanted = (manifest: Record<string, unknown> | null): [string, string][] =>
  ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((group) => {
    const deps = manifest?.[group]
    return deps && typeof deps === 'object' ? Object.entries(deps).map(([name, range]): [string, string] => [name, String(range)]) : []
  })

/** What the user agreed to on this computer ("name@range"), kept with the downloads. */
const approvedFile = (options: Options) => join(options.cache ?? cacheDir, 'approved.json')
async function approved(options: Options): Promise<Set<string>> {
  try { return new Set(JSON.parse(await readFile(approvedFile(options), 'utf8')) as string[]) } catch { return new Set() }
}
async function approve(entries: [string, string][], options: Options): Promise<void> {
  const known = await approved(options)
  for (const [name, range] of entries) known.add(`${name}@${range}`)
  await mkdir(options.cache ?? cacheDir, { recursive: true })
  await writeFile(approvedFile(options), JSON.stringify([...known].slice(-5000)))
}

/** Folders in node_modules that npm did not put there (copied in by hand): an install must not clear them away. */
async function handPlaced(dir: string): Promise<boolean> {
  const own = new Set(wanted(await json(join(dir, 'package.json'))).map(([name]) => name))
  for (const file of ['package-lock.json', 'node_modules/.package-lock.json']) {
    const packages = (await json(join(dir, file)))?.packages
    for (const [path, entry] of Object.entries((packages ?? {}) as Record<string, { extraneous?: boolean }>)) {
      if (path.startsWith('node_modules/') && !entry?.extraneous) own.add(path.slice('node_modules/'.length))
    }
  }
  const list = (path: string) => readdir(join(dir, 'node_modules', path)).catch(() => [] as string[])
  for (const name of await list('')) {
    if (name.startsWith('.')) continue
    const names = name.startsWith('@') ? (await list(name)).map((part) => `${name}/${part}`) : [name]
    if (names.some((n) => !own.has(n) && !(ENGINE_PACKAGES as readonly string[]).includes(n))) return true
  }
  return false
}
const installed = (dir: string, name: string) => json(join(dir, 'node_modules', ...name.split('/'), 'package.json'))

/** The packages the game uses (its package.json), as they are installed now. */
export async function gamePackages(dir: string): Promise<GamePackage[]> {
  return Promise.all(Object.keys(listed(await json(join(dir, 'package.json')))).filter((name) => NAME.test(name)).sort().map(async (name) => {
    const found = await installed(dir, name)
    return {
      name,
      version: typeof found?.version === 'string' ? found.version : null,
      description: typeof found?.description === 'string' ? found.description.slice(0, 300) : '',
      license: typeof found?.license === 'string' ? found.license.slice(0, 60) : null,
    }
  }))
}

function parse(spec: string): { name: string; spec: string } {
  const at = spec.indexOf('@', 1)
  const name = (at < 0 ? spec : spec.slice(0, at)).trim()
  const version = at < 0 ? '' : spec.slice(at + 1).trim()
  if (!NAME.test(name) || (at >= 0 && !VERSION.test(version))) throw new PackageError(`"${spec}" is not a package name. Use a name from npm, like "simplex-noise" or "simplex-noise@4".`)
  if ((ENGINE_PACKAGES as readonly string[]).includes(name)) throw new PackageError(`Foliage already provides "${name}": import it as it is.`)
  return { name, spec: version ? `${name}@${version}` : name }
}

/** Adds and removes packages; with neither, downloads whatever package.json lists. The user agreed to it. Says what else they should know. */
export async function changePackages(dir: string, { add = [], remove = [] }: PackageChange, options: Options = {}): Promise<{ packages: GamePackage[]; notes: string[] }> {
  const adding = add.map(parse)
  const manifest = join(dir, 'package.json')
  if (existsSync(manifest) && !await json(manifest)) throw new PackageError('The game\'s package.json is not valid JSON. Fix it first.')
  const before = listed(await json(manifest))
  const unknown = remove.find((name) => !Object.hasOwn(before, name))
  if (unknown) throw new PackageError(`The game has no package "${unknown}".`)
  if (adding.length || remove.length || Object.keys(before).length) {
    const prune = !await handPlaced(dir)
    await reify(dir, { prune, ...(adding.length && { add: adding.map((p) => p.spec) }), ...(remove.length && { rm: remove }) }, options)
    if (!prune && remove.length) {
      // Without clearing up, npm leaves a removed package behind: it goes unless another one needs it.
      const left = (await json(join(dir, 'node_modules', '.package-lock.json')))?.packages as Record<string, { extraneous?: boolean }> | undefined
      for (const name of remove) {
        if (NAME.test(name) && left?.[`node_modules/${name}`]?.extraneous) await rm(join(dir, 'node_modules', ...name.split('/')), { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
      }
    }
  }
  const now = wanted(await json(manifest))
  // Downloading agrees to the whole list; a change only to what it adds.
  await approve(adding.length || remove.length ? now.filter(([name]) => adding.some((p) => p.name === name)) : now, options).catch(() => undefined)
  const packages = await gamePackages(dir)
  const notes: string[] = []
  const absent = packages.filter((p) => p.version === null).map((p) => p.name)
  if (absent.length) notes.push(`Not installed: ${absent.join(', ')}.`)
  const needs = new Map<string, string[]>()
  for (const { name } of adding) {
    const found = await installed(dir, name)
    const optional = (found?.peerDependenciesMeta ?? {}) as Record<string, { optional?: boolean }>
    for (const peer of Object.keys((found?.peerDependencies ?? {}) as object)) {
      if (optional[peer]?.optional || (ENGINE_PACKAGES as readonly string[]).includes(peer) || await installed(dir, peer)) continue
      needs.set(peer, [...needs.get(peer) ?? [], name])
    }
  }
  for (const [peer, by] of needs) notes.push(`${by.join(', ')} also needs "${peer}", which the game doesn't have yet.`)
  return { packages, notes }
}

/**
 * Downloads what package.json lists now, if the user agreed to all of it before (an undo, an
 * experiment's copy of the game) or has it already. False: they have to be asked.
 */
export async function syncPackages(dir: string, options: Options = {}): Promise<boolean> {
  const known = await approved(options)
  for (const [name, range] of wanted(await json(join(dir, 'package.json')))) {
    if (!known.has(`${name}@${range}`) && !await installed(dir, name)) return false
  }
  await changePackages(dir, {}, options)
  return true
}

const MISSING = /^Package "([^"]+)" was not found/

/**
 * A build failed over packages the game lists but that are not here (it was copied without them,
 * or an undo brought their entry back): downloads them. True when it is worth building again.
 */
export async function installMissing(dir: string, errors: readonly { text: string }[], options: Options = {}): Promise<boolean> {
  const missing = errors.flatMap((e) => MISSING.exec(e.text)?.[1] ?? [])
  if (!missing.length) return false
  const listing = listed(await json(join(dir, 'package.json')))
  if (!missing.some((name) => Object.hasOwn(listing, name))) return false
  if (!await syncPackages(dir, options)) throw new PackageError('Download them in File › Packages, or with install_packages without names.')
  return true
}
