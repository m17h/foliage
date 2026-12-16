/**
 * Building the app and its installer: shared by scripts/dist.mjs and
 * scripts/check-update.mjs. Nothing here can upload: electron-builder always
 * runs with `--publish never` (releases are made by scripts/release.mjs).
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { cleanupOnExit } from './housekeeping.mjs'

/** Runs one of the repo's own Node programs. `quiet`: its output is shown only when it fails. */
function run(root, script, args, { env = process.env, quiet = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: root, stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', env })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream?.on('data', (data) => (output += data))
    const stop = cleanupOnExit(() => {
      if (child.exitCode === null) child.kill()
    })
    child.on('error', (error) => {
      stop()
      fail(error)
    })
    child.on('close', (code) => {
      stop()
      if (code === 0) return done()
      if (quiet) console.error(output.slice(-6000))
      fail(new Error(`${script} exited with ${code}`))
    })
  })
}

/** Compiles a normal build (never with the automation hooks) into `outDir`. `version`: shown instead of package.json's. */
export function compileApp(root, outDir, { version, quiet } = {}) {
  const env = { ...process.env }
  delete env.VITE_FOLIAGE_DEV_HOOKS
  delete env.FOLIAGE_BUILD_VERSION
  if (version) env.FOLIAGE_BUILD_VERSION = version
  return run(root, join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['build', '--outDir', outDir, '--logLevel', 'warn'], { env, quiet })
}

/** The arguments without any `--publish` / `-p`, then `--publish never`. */
export function neverPublish(args) {
  const kept = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--publish' || args[i] === '-p') i++
    else if (!/^(--publish|-p)=/.test(args[i])) kept.push(args[i])
  }
  return [...kept, '--publish', 'never']
}

export function packageApp(root, args, options) {
  return run(root, join(root, 'node_modules', 'electron-builder', 'cli.js'), neverPublish(args), options)
}
