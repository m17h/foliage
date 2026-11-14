#!/usr/bin/env node
/**
 * Builds the app into an isolated output folder, launches it, saves a
 * screenshot of the window and exits. The build includes the renderer's
 * automation hooks (window.__foliage: the stores, and others; see
 * src/renderer/src/lib/dev-hooks.ts). Safe to run from several terminals at
 * once as long as each run uses its own --name.
 *
 *   node scripts/shot.mjs --name shell
 *   node scripts/shot.mjs --name viewport --project "C:/path/to/project" --delay 4000
 *   node scripts/shot.mjs --name menu --eval "document.querySelector('[data-testid=add]').click()"
 *
 * Options:
 *   --name <id>        run id; output goes to .shots/<id>.png (default "shot")
 *   --project <dir>    project folder to open before capturing
 *   --sample           create (once) and open a sample project in .shots/sample-project
 *                      (a copy of the ring-runner demo)
 *   --template <id>    with --project: create the project from this bare template (3d, 2d)
 *                      when the folder does not exist yet
 *   --demo <id>        with --project: create the project as a copy of this demo
 *                      (ring-runner, lantern-hollow) when the folder does not exist yet
 *   --projects <dir>   folder the app uses instead of Documents/Foliage Projects for new
 *                      projects and demo copies (default .shots/user-data/<id>/projects)
 *   --delay <ms>       wait after load before capturing (default 2500)
 *   --size <WxH>       window content size (default 1600x980)
 *   --eval <js>        JavaScript to run in the page before the delay; its value (awaited)
 *                      is written to .shots/<id>.json
 *   --no-build         reuse the previous build of this --name
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const name = option('name', 'shot').replace(/[^a-z0-9_-]/gi, '_')
const shotsDir = join(root, '.shots')
const outDir = join(shotsDir, 'build', name)
const shotPath = join(shotsDir, `${name}.png`)
const userData = join(shotsDir, 'user-data', name)

function run(command, commandArgs, env = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, ...env },
      shell: false,
    })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`${command} exited with ${code}`))))
  })
}

mkdirSync(shotsDir, { recursive: true })

if (!flag('no-build')) {
  const cli = join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
  // With the renderer's automation hooks (window.__foliage...), which normal production builds leave out.
  await run(process.execPath, [cli, 'build', '--outDir', outDir, '--logLevel', 'warn'], { VITE_FOLIAGE_DEV_HOOKS: '1' })
}

let project = option('project', '')
if (flag('sample')) project = join(shotsDir, 'sample-project')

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
  FOLIAGE_CREATE_SAMPLE: (flag('sample') || option('template', '') || option('demo', '')) && !['foliage.project.json', 'agentic.project.json'].some((name) => existsSync(join(project, name))) ? '1' : '',
  FOLIAGE_TEMPLATE: option('template', ''),
  FOLIAGE_DEMO: option('demo', ''),
  // Never let automated runs write into the real Documents folder.
  FOLIAGE_DEFAULT_PARENT_DIR: resolve(option('projects', join(userData, 'projects'))),
}

await run(electron, [join(outDir, 'main', 'index.js')], env)

if (!existsSync(shotPath)) {
  console.error('No screenshot was produced.')
  process.exit(1)
}
console.log(`Screenshot: ${shotPath}`)
