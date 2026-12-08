#!/usr/bin/env node
/**
 * Builds Foliage's installer: compiles the app (a normal build, without the
 * development automation) into its own folder, then runs electron-builder
 * (electron-builder.yml). Other arguments go to electron-builder.
 *
 *   npm run dist             installer for this system (Windows: NSIS .exe, macOS: .dmg)
 *   npm run dist:mac         macOS .dmg (run on a Mac)
 *   npm run dist:dir         the unpacked app only (quick check, no installer)
 *   npm run dist -- --keep   also keep the compiled app and the unpacked app
 *
 * The compiled app goes to release/app-build (not out/), so a running
 * `npm run dev` is never disturbed. Output: release/<version>/.
 *
 * Cleans up after a successful package: release/app-build and the unpacked app
 * (win-unpacked, mac...) are removed unless --keep (or --dir, which asks for the
 * unpacked app), and other versions' folders under release/ are removed, so only
 * the newest installer stays.
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanupOnExit, formatBytes, removeTree } from './lib/housekeeping.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const APP_BUILD_DIR = join(root, 'release', 'app-build')
const RELEASE_DIR = join(root, 'release')

function run(script, args, env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: root, stdio: 'inherit', env })
    const stop = cleanupOnExit(() => {
      if (child.exitCode === null) child.kill()
    })
    child.on('error', (error) => {
      stop()
      fail(error)
    })
    child.on('exit', (code) => {
      stop()
      if (code === 0) done()
      else fail(new Error(`${script} exited with ${code}`))
    })
  })
}

/** electron-builder's unpacked app folders: win-unpacked, win-arm64-unpacked, linux-unpacked, mac, mac-arm64, mac-universal... */
const isUnpacked = (name) => /-unpacked$/.test(name) || /^mac(-[a-z0-9]+)?$/.test(name)
const isInstaller = (name) => /\.(exe|dmg|pkg|AppImage|deb|rpm|snap|zip|7z|tar\.gz)$/i.test(name) && !name.startsWith('__')

/** Removes the compiled app, the unpacked app (unless wanted) and other versions' folders. */
function tidyRelease(version, { keepUnpacked }) {
  const removed = []
  const drop = (path) => {
    const result = removeTree(path)
    removed.push({ path, bytes: result.bytes, failed: result.failed.length })
  }
  drop(APP_BUILD_DIR)
  const current = join(RELEASE_DIR, version)
  if (!keepUnpacked && existsSync(current)) {
    for (const name of readdirSync(current)) if (isUnpacked(name)) drop(join(current, name))
  }
  // Keep this version's folder and, if it has no installer (--dir), the folder with the newest one.
  const versions = existsSync(RELEASE_DIR) ? readdirSync(RELEASE_DIR).filter((name) => /^\d+\.\d+\.\d+/.test(name) && statSync(join(RELEASE_DIR, name)).isDirectory()) : []
  const newestInstaller = versions
    .flatMap((name) => readdirSync(join(RELEASE_DIR, name)).filter(isInstaller).map((file) => ({ name, time: statSync(join(RELEASE_DIR, name, file)).mtimeMs })))
    .sort((a, b) => b.time - a.time)[0]
  for (const name of versions) {
    if (name === version || name === newestInstaller?.name) continue
    drop(join(RELEASE_DIR, name))
  }
  const freed = removed.reduce((sum, r) => sum + r.bytes, 0)
  const stuck = removed.filter((r) => r.failed)
  if (freed) console.log(`Tidied release/: removed ${removed.filter((r) => r.bytes).length} folder(s), ${formatBytes(freed)}.`)
  for (const r of stuck) console.warn(`Could not remove ${r.failed} file(s) in ${r.path} (in use?).`)
}

const ownFlags = ['--keep']
const keep = process.argv.includes('--keep')
const builderArgs = process.argv.slice(2).filter((arg) => !ownFlags.includes(arg))
const env = { ...process.env }
// The installed app must never carry the automation hooks.
delete env.VITE_FOLIAGE_DEV_HOOKS
const started = Date.now()
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
removeTree(APP_BUILD_DIR)
console.log('Compiling Foliage...')
await run(join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['build', '--outDir', APP_BUILD_DIR, '--logLevel', 'warn'], env)
console.log('Packaging...')
await run(join(root, 'node_modules', 'electron-builder', 'cli.js'), builderArgs, env)
if (!keep) tidyRelease(version, { keepUnpacked: builderArgs.includes('--dir') })
console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s. Output: release/${version}/`)
