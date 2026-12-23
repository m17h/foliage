#!/usr/bin/env node
/**
 * Finds long frames in running games and says what held them up:
 *
 *   npm run bench:smooth                              every game, in the editor and as a web export
 *   npm run bench:smooth -- --games storm,castle      only these (perf/smooth-games.mjs)
 *   npm run bench:smooth -- --where web               only the exported page (or: editor)
 *   npm run bench:smooth -- --project <folder>        any project (a copy is played): keys at random, then everything in it
 *   npm run bench:smooth -- --first-run               a true first run: no shader is known (without it the graphics driver may know them from earlier runs)
 *   npm run bench:smooth -- --out before.json         also keeps all numbers there
 *   npm run bench:smooth -- --trace                   with a CPU profile of the game page in the editor (.cpuprofile)
 *   npm run bench:smooth -- --gl                      also times every WebGL call (frame times are not true then)
 *   npm run bench:smooth -- --settings <folder>       keeps the editor's settings and shaders there: the second run is a computer that knows the game
 *   npm run bench:smooth -- --switches <a,b=c>     starts the editor with these Chromium switches (to try one out)
 *   npm run bench:smooth -- --engine <folder>         the games run on the engine there (src/ and node_modules of another version), to compare
 *   npm run bench:smooth -- --no-build                the newest app build as it is
 *
 * Every game starts with empty settings, is played by script for a minute, then everything in the project appears
 * once (effects, objects, scenes) and lights come and go (perf/smooth-play.mjs). The game itself notes what each
 * long frame waited for (runtime/perf/stalls.ts).
 *
 * Empty settings are not a first run: graphics drivers keep the shaders they made in a store of their own, for all
 * runs, and one that has filled up can make new shaders slow by itself. `--first-run` leaves that store alone: the
 * app and the browser get an empty home folder, where an NVIDIA driver on Windows finds none, and the web page's
 * shaders are made unique (perf/smooth-play.mjs), which holds for every driver. In the editor, drivers of other makers may
 * still know shaders. See docs/research/2026-12-23-first-run.md.
 * Works on copies, muted, one window at a time. Numbers depend on the computer: compare runs of one.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { copyTestProject } from './lib/test-projects.mjs'
import { serve } from './game-builds/lib.mjs'
import { GAMES } from './perf/smooth-games.mjs'
import { findings, installPlayer, uniqueShaders } from './perf/smooth-play.mjs'
import { App, sleep } from './ui-tests/driver.mjs'

const root = resolve(import.meta.dirname, '..')
const { values } = parseArgs({ options: {
  games: { type: 'string' }, where: { type: 'string', default: 'editor,web' }, project: { type: 'string' }, out: { type: 'string' },
  trace: { type: 'boolean' }, gl: { type: 'boolean' }, 'no-build': { type: 'boolean' }, 'play-only': { type: 'boolean' }, settings: { type: 'string' }, engine: { type: 'string' }, 'first-run': { type: 'boolean' }, switches: { type: 'string', default: '' },
} })
const wanted = values.games?.split(',')
const unknown = wanted?.filter((id) => !GAMES.some((g) => g.id === id))
if (unknown?.length) throw new Error(`Unknown game ${unknown.join(', ')}. There are: ${GAMES.map((g) => g.id).join(', ')}.`)
const games = values.project
  ? [{ id: basename(resolve(values.project)), title: basename(resolve(values.project)), folder: resolve(values.project), play: GAMES.find((g) => g.id === 'castle').play }]
  : GAMES.filter((g) => (wanted ? wanted.includes(g.id) : true) && (!g.folder || existsSync(g.folder) || !console.log(`${g.id}: not on this computer, left out`)))
const places = values.where.split(',')
const out = join(root, '.shots', 'smooth')
const { mainScript } = await appBuild(root, { reuse: values['no-build'], keep: [out], stdio: ['ignore', 'ignore', 'inherit'], logLevel: 'error' })
mkdirSync(out, { recursive: true })

const S = 'window.__foliage'
const PLAY = '[role=group][aria-label="Play controls"] button'
const files = (dir, end, base = dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []).flatMap((e) =>
  e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? files(join(dir, e.name), end, base) : e.name.endsWith(end) ? [relative(base, join(dir, e.name)).replaceAll('\\', '/')] : [])

/** Plays in a page: `run` evaluates JavaScript there. */
async function playIn(run, game, things) {
  const until = async (code, what, ms) => {
    for (const end = Date.now() + ms; ;) {
      const value = await run(code).catch(() => undefined)
      if (value) return value
      if (Date.now() > end) throw new Error(`${game.id}: timed out waiting for ${what}`)
      await sleep(150)
    }
  }
  await until('window.__game?.firstFrameAt > 0', 'the first frame', 180_000)
  await run(`(${installPlayer})(${!!values.gl})`)
  const rest = values['play-only'] ? '' : `await p.everything(${JSON.stringify(things)}); await p.lights()`
  await run(`(() => { const p = window.__player; void (async () => { ${game.play}\n;${rest} })().catch((e) => { p.error = String(e?.stack ?? e) }).finally(() => { p.done = true }) })()`)
  await until('window.__player.done', 'the game to be played', 420_000)
  return run(`(${findings})()`)
}

/** An empty home folder: the graphics driver finds no shader store in it (and makes none). */
function emptyHome(dir) {
  for (const name of ['AppData/Local', 'AppData/LocalLow', 'AppData/Roaming', 'Documents']) mkdirSync(join(dir, 'home', name), { recursive: true })
  return { USERPROFILE: join(dir, 'home') }
}

async function measure(game) {
  const dir = mkdtempSync(join(tmpdir(), 'foliage-smooth-'))
  const home = values['first-run'] ? emptyHome(dir) : {}
  const app = new App({ mainScript, userData: values.settings ? resolve(values.settings) : join(dir, 'settings'), projectsDir: join(dir, 'projects'), logFile: join(out, `${game.id}.log`), shotBase: join(out, game.id), args: values.switches.split(',').filter(Boolean).map((s) => `--${s}`), env: { ...home, FOLIAGE_SCRIPTED_ONLY: '1', ...(values.engine ? { FOLIAGE_ENGINE_ROOT: resolve(values.engine) } : {}) } })
  let browser = null
  const cleanup = cleanupOnExit(() => {
    if (app.child && app.child.exitCode === null) app.kill()
    removeTree(dir)
  })
  const result = { id: game.id, title: game.title }
  try {
    await app.start()
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    let folder = null
    if (game.demo) await app.click({ text: `Play the ${game.title} demo` })
    else {
      folder = game.test ? copyTestProject(game.test, join(dir, 'projects'), game.id) : join(dir, 'projects', game.id)
      if (game.folder) cpSync(game.folder, folder, { recursive: true })
      if (game.without) dropBehavior(folder, game.without)
      await app.eval(`${S}.project.getState().open(${JSON.stringify(folder)})`, 60_000)
    }
    await app.waitFor(`${S}.scene.getState().doc && !document.querySelector('[data-testid=project-loading]')`, 'the project to open', 120_000)
    folder ??= await app.eval(`${S}.project.getState().project.path`)
    const things = { objects: files(folder, '.object.json'), effects: files(folder, '.effect.json'), scenes: files(folder, '.scene.json') }
    if (places.includes('editor')) {
      // Songs are made on first use: they would keep the computer busy while the game is measured.
      await sleep(1500)
      const clicked = Date.now()
      await app.click({ text: 'Play', selector: PLAY })
      await app.waitForGame('window.__game?.firstFrameAt > 0', 'the first frame', 180_000)
      if (values.trace) await app.call('dev:cpuProfile', { on: true, game: true })
      const run = (code) => app.gameEval(code)
      result.editor = await playIn(run, game, things)
      result.editor.startMs = Math.round(await app.gameEval('window.__game.firstFrameAt') - clicked)
      if (values.trace) await app.call('dev:cpuProfile', { on: false, game: true, file: join(out, `${game.id}.cpuprofile`) })
      result.editor.errors = await app.eval(`${S}.play.getState().console.filter((l) => l.level === 'error').map((l) => l.text.slice(0, 300))`)
      await app.click({ text: 'Stop', selector: PLAY })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    }
    if (places.includes('web')) {
      const web = await app.call('tool:export_game', { webOnly: true, zip: false, name: 'game', folder: join(dir, 'web') }, 600_000)
      if (web.isError) throw new Error(`export failed: ${web.text}`)
      await app.quit()
      const site = await serve(join(dir, 'web', files(join(dir, 'web'), 'index.html')[0], '..'))
      const { chromium } = createRequire(join(homedir(), '.claude', 'tools', 'screenshot', 'shot.mjs'))('playwright-core')
      // Protected as a player's browser is: graphics drivers can be far slower at making shaders there.
      browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true, env: { ...process.env, ...home }, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--enable-gpu', '--use-angle=default'] })
      try {
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage()
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message.slice(0, 300)))
        if (values['first-run']) await page.addInitScript(uniqueShaders, 1e-5 + Math.random() * 1e-3)
        const opened = Date.now()
        await page.goto(`${site.url}/`)
        result.web = await playIn((code) => page.evaluate(code), game, things)
        result.web.startMs = Math.round(await page.evaluate('window.__game.firstFrameAt') - opened)
        result.web.errors = errors
        result.web.gpu = await page.evaluate(`(() => { const gl = window.__game.view.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e && gl.getParameter(e.UNMASKED_RENDERER_WEBGL) })()`)
      } finally {
        await browser.close()
        browser = null
        site.close()
      }
    }
  } catch (error) {
    result.failed = String(error.message ?? error)
    const told = await app.eval(`(() => { const p = ${S}.play.getState(); return p.status + ': ' + p.console.filter((l) => l.level === 'error').map((l) => l.text.slice(0, 300)).join(' | ') })()`, 5000).catch(() => null)
    if (told) result.failed += ` (${told})`
    await app.shot('failure').catch(() => null)
  } finally {
    await browser?.close()
    await app.quit()
    cleanup()
  }
  return result
}

/** The project without one of its behaviors (a game's own remedy, to see what the engine does by itself). */
function dropBehavior(folder, name) {
  for (const file of files(folder, '.scene.json')) {
    const path = join(folder, file)
    const scene = JSON.parse(readFileSync(path, 'utf8'))
    for (const e of scene.entities) delete e.components?.behaviors?.[name]
    writeFileSync(path, JSON.stringify(scene, null, 2))
  }
}

const words = (c) => `${c.kind} ${c.ms} ms${c.count > 1 ? ` (${c.count}x)` : ''}${c.what.length ? `: ${c.what.slice(0, 3).join('; ')}` : ''}`

function tell(where, r) {
  const shown = r.stalls.filter((s) => !s.loading)
  const over = shown.filter((s) => s.ms > 100)
  const worst = [...shown].sort((a, b) => b.ms - a.ms)
  console.log(`  ${where}: first frame ${r.startMs} ms, ${shown.length} frames over 50 ms, ${over.length} over 100 ms, longest ${worst[0]?.ms ?? 0} ms (${r.seconds} s, ${r.programs} shaders)${r.errors?.length ? `, ${r.errors.length} errors: ${r.errors[0]}` : ''}${r.error ? `, script: ${r.error}` : ''}`)
  for (const s of r.steady) console.log(`    steady (${s.name}): ${s.fps} fps, CPU ${s.cpuMs} ms, GPU ${s.gpuMs} ms, ${s.drawCalls} draws`)
  for (const s of worst.slice(0, 12)) {
    const phase = r.log.findLast((l) => l.at !== undefined && l.at <= s.at + s.ms)?.name ?? 'opening'
    console.log(`    ${String(Math.round(s.ms)).padStart(5)} ms at ${(s.at / 1000).toFixed(1)} s [${phase}] ${s.causes.slice(0, 4).map(words).join(' | ')}`)
  }
}

const report = []
for (const game of games) {
  console.log(`${game.title}`)
  const result = await measure(game)
  if (result.failed) console.log(`  failed: ${result.failed}`)
  for (const where of ['editor', 'web']) if (result[where]) tell(where, result[where])
  report.push(result)
  writeFileSync(join(out, 'latest.json'), JSON.stringify(report, null, 1))
  if (values.out) writeFileSync(resolve(values.out), JSON.stringify(report, null, 1))
}
process.exit(report.some((r) => r.failed) ? 1 : 0)
