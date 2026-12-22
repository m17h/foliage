/**
 * An npm package of the project as one script a sound program can carry into its sandbox
 * (shared/program/packages.ts). Only what is in the project's own node_modules is read, nothing of it runs
 * here, and what needs Node (files, the network, native add-ons) is not there in the sandbox either.
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { readProgram } from '@shared/program/code'
import { isPackage, packageFile, packageName, packageText, type PackageInfo } from '@shared/program/packages'

/** Characters of one package, with everything it uses. */
const MOST_CODE = 12_000_000
const kept = new Map<string, { stamp: string; text: string }>()

/** A script that says why when it is imported: the person and the agent read it where the program's own errors are. */
const failing = (why: string): string => packageText([], `throw new Error(${JSON.stringify(why)})`)

const folderIn = (name: string): string => name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')

async function infoOf(folder: string): Promise<PackageInfo | null> {
  try {
    const raw = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as Record<string, unknown>
    if (typeof raw.name !== 'string') return null
    const text = (value: unknown, key: string): string => (typeof value === 'string' ? value : String((value as Record<string, unknown> | null)?.[key] ?? '')).slice(0, 200)
    const url = text(raw.homepage, 'url') || text(raw.repository, 'url').replace(/^git\+/, '').replace(/\.git$/, '')
    return { name: raw.name, version: text(raw.version, 'version'), licence: text(raw.license ?? (Array.isArray(raw.licenses) ? raw.licenses[0] : ''), 'type'), by: text(raw.author, 'name').replace(/\s*[<(].*$/, ''), url: /^https?:/.test(url) ? url : `https://www.npmjs.com/package/${raw.name}` }
  } catch {
    return null
  }
}

/** The packages whose files are in a bundle. */
async function infosOf(root: string, inputs: readonly string[]): Promise<PackageInfo[]> {
  const folders = new Set<string>()
  for (const input of inputs) {
    const parts = input.split('/')
    const at = parts.lastIndexOf('node_modules')
    if (at >= 0) folders.add(resolve(root, parts.slice(0, at + (parts[at + 1]?.startsWith('@') ? 3 : 2)).join('/')))
  }
  return (await Promise.all([...folders].map(infoOf))).filter((i) => i !== null)
}

/** A file of the project; null when it is missing or outside. */
export async function readInside(projectRoot: string, file: string): Promise<Buffer | null> {
  const absolute = resolve(projectRoot, file)
  const inside = relative(projectRoot, absolute)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
  return readFile(absolute).catch(() => null)
}

/** A program with every project file and package it imports. */
export const readProgramFiles = (projectRoot: string, entry: string): Promise<Record<string, string>> =>
  readProgram(entry, async (file) => (isPackage(file) ? readPackage(projectRoot, file) : (await readInside(projectRoot, file))?.toString('utf8') ?? null))

/** The script of `file` ("npm:tonal"), or null when the package is not installed. */
export async function readPackage(projectRoot: string, file: string): Promise<string | null> {
  const name = packageName(file)
  if (!isPackage(file) || !packageFile(name)) return null
  const folder = join(projectRoot, 'node_modules', ...folderIn(name).split('/'))
  const info = await stat(join(folder, 'package.json')).catch(() => null)
  if (!info) return null
  const stamp = `${info.mtimeMs}:${info.size}`
  const key = `${projectRoot}|${name}`
  const known = kept.get(key)
  if (known?.stamp === stamp) return known.text
  const text = await bundle(projectRoot, name)
  kept.set(key, { stamp, text })
  if (kept.size > 40) kept.delete(kept.keys().next().value!)
  return text
}

async function bundle(projectRoot: string, name: string): Promise<string> {
  const esbuild = await import('esbuild')
  const root = await realpath(projectRoot)
  try {
    const out = await esbuild.build({
      absWorkingDir: root,
      stdin: { contents: `module.exports = require(${JSON.stringify(name)})`, resolveDir: root, loader: 'js' },
      bundle: true,
      write: false,
      metafile: true,
      format: 'cjs',
      platform: 'browser',
      conditions: ['module', 'import'],
      mainFields: ['browser', 'module', 'main'],
      define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
      loader: { '.wasm': 'binary' },
      target: 'chrome120',
      charset: 'utf8',
      minifyWhitespace: true,
      logLevel: 'silent',
      legalComments: 'none',
      // Settings of the project's own (paths, plugins) are not for its packages.
      tsconfigRaw: {},
    })
    const inputs = Object.keys(out.metafile.inputs)
    const outside = inputs.find((input) => { const at = relative(root, resolve(root, input)); return !input.startsWith('<') && !/^[a-z-]{3,}:|^\(disabled\):/i.test(input) && (at.startsWith(`..${sep}`) || isAbsolute(at)) })
    if (outside) return failing(`The package "${name}" is not in this project (${dirname(outside)}). Install it here: npm install ${folderIn(name)}`)
    const code = out.outputFiles[0]!.text
    if (code.length > MOST_CODE) return failing(`The package "${name}" is too large for a sound program (${Math.round(code.length / 1e6)} MB; ${MOST_CODE / 1e6} is the most).`)
    return packageText(await infosOf(root, inputs), code)
  } catch (error) {
    const errors = (error as { errors?: { text: string }[] }).errors
    const why = errors?.slice(0, 3).map((e) => e.text).join('; ') ?? (error instanceof Error ? error.message : String(error))
    return failing(`The package "${name}" cannot be used in a sound program: ${why}. A program runs without Node (no files, no network, no native add-ons).`)
  }
}
