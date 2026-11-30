#!/usr/bin/env node
/**
 * Foliage's UI tests: real clicks, keys and drags in the real app, one window
 * at a time, each scenario in a fresh app with its own empty settings and
 * projects folder. Checks read the app's state (stores, files on disk), not
 * pixels; a screenshot is saved whenever a scenario fails.
 *
 *   npm run test:ui                       build the app with automation hooks, run every scenario
 *   npm run test:ui -- --only 3           only scenario 3 (or part of a name: --only "pixel")
 *   npm run test:ui -- --no-build         reuse the last build (.shots/build/ui-tests)
 *   npm run test:ui -- --keep             keep each scenario's temp folder (projects, app log)
 *
 * Scenarios are in scenarios.mjs; the app side is FOLIAGE_AUTOMATION in
 * src/main/dev-automation.ts. Failure pictures and logs: .shots/ui-tests/.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { App } from './driver.mjs'
import { scenarios } from './scenarios.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}
const buildDir = join(root, '.shots', 'build', 'ui-tests')
const outDir = join(root, '.shots', 'ui-tests')
const color = process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
const green = (t) => paint(32, t)
const red = (t) => paint(31, t)
const dim = (t) => paint(2, t)
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`

function run(script, scriptArgs, env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...scriptArgs], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env })
    child.on('error', fail)
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${script} exited with ${code}`))))
  })
}

const started = Date.now()
if (!flag('no-build')) {
  process.stdout.write('Building the app with automation hooks... ')
  const t = Date.now()
  await run(join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), ['build', '--outDir', buildDir, '--logLevel', 'error'], { ...process.env, VITE_FOLIAGE_DEV_HOOKS: '1' })
  console.log(dim(seconds(Date.now() - t)))
}
const mainScript = join(buildDir, 'main', 'index.js')
if (!existsSync(mainScript)) {
  console.error(`No build at ${relative(root, buildDir)}. Run without --no-build.`)
  process.exit(1)
}

const only = option('only')
const picked = scenarios
  .map((scenario, index) => ({ ...scenario, number: index + 1 }))
  .filter((s) => !only || (/^\d+$/.test(only) ? String(s.number) === only : s.name.toLowerCase().includes(only.toLowerCase())))
if (!picked.length) {
  console.error(`No scenario matches --only ${only}.`)
  process.exit(1)
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })
console.log(`Running ${picked.length} UI test${picked.length === 1 ? '' : 's'}, one window at a time.\n`)

const results = []
for (const scenario of picked) {
  const label = `${scenario.number}. ${scenario.name}`
  const slug = `${scenario.number}-${scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
  const dir = mkdtempSync(join(tmpdir(), 'foliage-ui-'))
  const app = new App({
    mainScript,
    userData: join(dir, 'user-data'),
    projectsDir: join(dir, 'projects'),
    shotBase: join(outDir, slug),
    logFile: join(outDir, `${slug}.log`),
  })
  const t = { app, dir, projectsDir: join(dir, 'projects'), root }
  const begin = Date.now()
  let error = null
  let picture = null
  const limit = scenario.timeoutMs ?? 120_000
  let timer
  try {
    await app.start()
    await Promise.race([
      scenario.run(t),
      new Promise((_, fail) => (timer = setTimeout(() => fail(new Error(`The scenario took longer than ${limit / 1000} s.`)), limit))),
    ])
  } catch (err) {
    error = err
    picture = await app.shot('failure').catch(() => null)
  } finally {
    clearTimeout(timer)
    await app.quit()
    if (!flag('keep')) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  const took = Date.now() - begin
  results.push({ label, ok: !error, took })
  if (!error) {
    console.log(`${green('✓')} ${label} ${dim(seconds(took))}`)
    if (!flag('keep')) rmSync(join(outDir, `${slug}.log`), { force: true })
  } else {
    console.log(`${red('✗')} ${label} ${dim(seconds(took))}`)
    console.log(`    ${String(error.message ?? error).split('\n').join('\n    ')}`)
    if (picture) console.log(dim(`    Screenshot: ${relative(root, picture)}`))
    console.log(dim(`    App log: ${relative(root, join(outDir, `${slug}.log`))}`))
    if (flag('keep')) console.log(dim(`    Files: ${dir}`))
  }
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${failed.length ? red(`${failed.length} failed`) : green('All passed')}, ${results.length - failed.length} of ${results.length} passed in ${seconds(Date.now() - started)}.`)
process.exit(failed.length ? 1 : 0)
