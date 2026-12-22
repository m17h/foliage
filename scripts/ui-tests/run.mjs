#!/usr/bin/env node
/**
 * Foliage's UI tests: real clicks, keys and drags in the real app, one window
 * at a time, each scenario in a fresh app with its own empty settings and
 * projects folder. Checks read the app's state (stores, files on disk), not
 * pixels; a screenshot is saved whenever a scenario fails.
 *
 *   npm run test:ui                       build the app with automation hooks, run every scenario
 *   npm run test:ui -- --only 3           only scenario 3 (or part of a name: --only "pixel")
 *   npm run test:ui -- --only 6,21,36     run several scenarios with one build
 *   npm run test:ui -- --no-build         reuse the newest build as it is (.shots/build/app-*)
 *   npm run test:ui -- --keep             keep each scenario's temp folder (projects, app log)
 *   npm run test:ui -- --list             the scenarios and their numbers, nothing is run
 *
 * Scenarios are in scenarios.mjs; the app side is FOLIAGE_AUTOMATION in
 * src/main/dev-automation.ts. Failure pictures and logs: .shots/ui-tests/.
 *
 * The app is the shared automation build (.shots/build/app-<hash>), made only when the sources
 * changed (scripts/lib/housekeeping.mjs), and .shots is pruned first. Each scenario's temp folder
 * (settings, projects) is removed when it ends, also when the run is stopped, unless --keep.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appBuild, cleanupOnExit, removeTree } from '../lib/housekeeping.mjs'
import { App } from './driver.mjs'
import { scenarios } from './scenarios.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}
// An option nobody knows must not start an hour of tests.
const unknown = args.find((arg, i) => !['--only', '--no-build', '--keep'].includes(arg) && args[i - 1] !== '--only')
if (unknown) {
  if (unknown === '--list') scenarios.forEach((s, i) => console.log(`${i + 1}  ${s.name}`))
  else console.log('npm run test:ui -- [--only <number, numbers or part of a name>] [--no-build] [--keep] [--list]')
  process.exit(['--list', '--help', '-h'].includes(unknown) ? 0 : 1)
}
const outDir = join(root, '.shots', 'ui-tests')
const color = process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
const green = (t) => paint(32, t)
const red = (t) => paint(31, t)
const dim = (t) => paint(2, t)
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`

const started = Date.now()
let buildStarted = 0
let mainScript
try {
  const build = await appBuild(root, {
    reuse: flag('no-build'),
    keep: [outDir],
    stdio: ['ignore', 'ignore', 'inherit'],
    logLevel: 'error',
    onBuild: () => {
      buildStarted = Date.now()
      process.stdout.write('Building the app with automation hooks... ')
    },
  })
  if (build.built) console.log(dim(seconds(Date.now() - buildStarted)))
  else console.log(dim(`Using the app build in ${relative(root, build.dir)} (the sources have not changed).`))
  mainScript = build.mainScript
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

const only = option('only')
// A numbered set shares one app build and retains all screenshots.
const numbers = only && /^\d+(,\d+)*$/.test(only) ? new Set(only.split(',').map(Number)) : null
if (numbers && [...numbers].some(n => n < 1 || n > scenarios.length)) throw Error('Unknown scenario in --only ' + only)
const picked = scenarios
  .map((scenario, index) => ({ ...scenario, number: index + 1 }))
  .filter((s) => !only || (numbers ? numbers.has(s.number) : s.name.toLowerCase().includes(only.toLowerCase())))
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
  // Stopped mid-scenario (Ctrl+C): end the app, then remove its folder.
  const dropDir = cleanupOnExit(() => {
    app.child?.kill()
    if (t.app !== app) t.app.child?.kill()
    if (!flag('keep')) removeTree(dir)
  })
  const app = new App({
    mainScript,
    userData: join(dir, 'user-data'),
    projectsDir: join(dir, 'projects'),
    shotBase: join(outDir, slug),
    logFile: join(outDir, `${slug}.log`),
    ...(scenario.env ? { env: scenario.env } : {}),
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
    // A scenario may restart the app (t.app is then the new one).
    picture = await t.app.shot('failure').catch(() => null)
  } finally {
    clearTimeout(timer)
    await app.quit()
    if (t.app !== app) await t.app.quit()
    dropDir()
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
