#!/usr/bin/env node
/**
 * Launches the app, saves a screenshot of the window and exits. The app is the
 * shared automation build (.shots/build/app-<hash>, made only when the sources
 * changed; scripts/lib/housekeeping.mjs), which includes the renderer's
 * automation hooks (window.__foliage: the stores, and others; see
 * src/renderer/src/lib/dev-hooks.ts). Safe to run from several terminals at
 * once as long as each run uses its own --name.
 *
 * Cleans up after itself: this run's user data (settings, the default projects
 * folder) is removed at the end, also when the run fails or is stopped, unless
 * --keep is given. Every run first prunes .shots (outputs older than 7 days; the
 * oldest while it is over 2 GB). Only the .png and .json outputs stay.
 *
 *   node scripts/shot.mjs --name shell
 *   node scripts/shot.mjs --name viewport --project "C:/path/to/project" --delay 4000
 *   node scripts/shot.mjs --name menu --eval "document.querySelector('[data-testid=add]').click()"
 *
 * Options:
 *   --name <id>        run id; output goes to .shots/<id>.png (default "shot")
 *   --project <dir>    project folder to open before capturing
 *   --sample           create (once) and open a sample project in .shots/sample-project
 *                      (a copy of src/test-projects/capsule-rings, a small 3D game)
 *   --template <id>    with --project: create the project from this bare template (3d, 2d)
 *                      when the folder does not exist yet
 *   --demo <id>        with --project: create the project as a copy of this demo
 *                      (what-the-water-kept, a-slight-chance-of-me, kitepost, tidechime) when the folder does not exist yet
 *   --projects <dir>   folder the app uses instead of Documents/Foliage Projects for new
 *                      projects and demo copies (default .shots/user-data/<id>/projects)
 *   --delay <ms>       wait after load before capturing (default 2500)
 *   --size <WxH>       window content size (default 1600x980)
 *   --eval <js>        JavaScript to run in the page before the delay; its value (awaited)
 *                      is written to .shots/<id>.json
 *   --no-build         reuse the newest existing build as it is (even if the sources changed)
 *   --build-id <id>    reuse a specific automation build held by the calling benchmark
 *   --keep             keep this run's user data in .shots/user-data/<id> (for the next run
 *                      with this --name, or to inspect it)
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { copyTestProject } from './lib/test-projects.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const name = option('name', 'shot').replace(/[^a-z0-9_-]/gi, '_')
const shotsDir = join(root, '.shots')
const shotPath = join(shotsDir, `${name}.png`)
const userData = join(shotsDir, 'user-data', name)

function run(command, commandArgs, env = {}) {
  return new Promise((resolvePromise, reject) => {
    // Electron-based terminals can leave this set on their child processes.
    // We need the desktop app here, including its browser process.
    const childEnv = { ...process.env, ...env }
    delete childEnv.ELECTRON_RUN_AS_NODE
    const child = spawn(command, commandArgs, {
      cwd: root,
      stdio: 'inherit',
      env: childEnv,
      shell: false,
    })
    // Stopped (Ctrl+C): end the app too, so its files can be removed.
    const stop = cleanupOnExit(() => {
      if (child.exitCode === null) child.kill()
    })
    child.on('error', (error) => {
      stop()
      reject(error)
    })
    child.on('exit', (code) => {
      stop()
      if (code === 0) resolvePromise()
      else reject(new Error(`${command} exited with ${code}`))
    })
  })
}

mkdirSync(shotsDir, { recursive: true })

let project = option('project', '')
if (flag('sample')) {
  project = join(shotsDir, 'sample-project')
  if (!existsSync(project)) copyTestProject('capsule-rings', shotsDir, 'sample-project')
}

// This run's user data goes when the run ends (however it ends), unless --keep.
if (!flag('keep')) {
  cleanupOnExit(() => {
    const left = removeTree(userData)
    if (left.failed.length) console.error(`Could not remove ${left.failed.length} file(s) in ${userData} (still in use?).`)
  })
}

// With the renderer's automation hooks (window.__foliage...), which normal production builds leave out.
const build = await appBuild(root, { reuse: flag('no-build'), buildId: option('build-id', ''), keep: [project && resolve(project), option('projects', '') && resolve(option('projects', '')), userData, shotPath], stdio: 'inherit' })

const require = createRequire(import.meta.url)
const electron = require('electron')
rmSync(shotPath, { force: true })
rmSync(shotPath.replace(/.png$/, '.json'), { force: true })

const env = {
  FOLIAGE_SHOT: shotPath,
  FOLIAGE_SHOT_DELAY: option('delay', '2500'),
  FOLIAGE_SHOT_SIZE: option('size', '1600x980'),
  FOLIAGE_USER_DATA: userData,
  FOLIAGE_EVAL: option('eval', ''),
  FOLIAGE_OPEN_PROJECT: project ? resolve(project) : '',
  FOLIAGE_CREATE_SAMPLE: (option('template', '') || option('demo', '')) && !['foliage.project.json', 'agentic.project.json'].some((name) => existsSync(join(project, name))) ? '1' : '',
  FOLIAGE_TEMPLATE: option('template', ''),
  FOLIAGE_DEMO: option('demo', ''),
  // Never let automated runs write into the real Documents folder.
  FOLIAGE_DEFAULT_PARENT_DIR: resolve(option('projects', join(userData, 'projects'))),
}

await run(electron, [build.mainScript], env)

if (!existsSync(shotPath)) {
  console.error('No screenshot was produced.')
  process.exit(1)
}
console.log(`Screenshot: ${shotPath}`)
