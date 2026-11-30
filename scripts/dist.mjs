#!/usr/bin/env node
/**
 * Builds Foliage's installer: compiles the app (a normal build, without the
 * development automation) into its own folder, then runs electron-builder
 * (electron-builder.yml). Other arguments go to electron-builder.
 *
 *   npm run dist             installer for this system (Windows: NSIS .exe, macOS: .dmg)
 *   npm run dist:mac         macOS .dmg (run on a Mac)
 *   npm run dist:dir         the unpacked app only (quick check, no installer)
 *
 * The compiled app goes to release/app-build (not out/), so a running
 * `npm run dev` is never disturbed. Output: release/<version>/.
 */
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const APP_BUILD_DIR = join(root, 'release', 'app-build')

function run(script, args, env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: root, stdio: 'inherit', env })
    child.on('error', fail)
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${script} exited with ${code}`))))
  })
}

const env = { ...process.env }
// The installed app must never carry the automation hooks.
delete env.VITE_FOLIAGE_DEV_HOOKS
const started = Date.now()
rmSync(APP_BUILD_DIR, { recursive: true, force: true })
console.log('Compiling Foliage...')
await run(join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['build', '--outDir', APP_BUILD_DIR, '--logLevel', 'warn'], env)
console.log('Packaging...')
await run(join(root, 'node_modules', 'electron-builder', 'cli.js'), process.argv.slice(2), env)
console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s. Output: release/`)
