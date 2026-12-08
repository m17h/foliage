#!/usr/bin/env node
/**
 * Runs a project on the game runtime outside the editor, for checking the
 * runtime in a real browser (Electron) with screenshots. It bundles the
 * runtime and the project's code with esbuild (like Play does), opens a host
 * page that embeds the game in an iframe and talks the editor's postMessage
 * protocol, runs a script of actions, saves screenshots and every message the
 * game sent.
 *
 *   node scripts/runtime-harness.mjs --project .shots/runtime-demo --name runtime-demo
 *   node scripts/runtime-harness.mjs --project <dir> --script '[{"wait":1500},{"shot":"start"},
 *        {"send":{"type":"input","events":[{"kind":"key","code":"KeyW","down":true}]}},{"wait":1000},{"shot":"moved"}]'
 *
 * Options:
 *   --project <dir>   project folder (behaviors/, optional game.ts, scenes/)
 *   --name <id>       output folder .shots/<id>/ (default "runtime-harness")
 *   --scene <path>    project-relative scene (default: the manifest's mainScene)
 *   --mode <mode>     play (default) or inspect
 *   --size <WxH>      window size (default 1280x720)
 *   --editor          run as Play in the editor does (`editor=1`): the paused game can be changed by
 *                     hand (pause, then {"send":{"type":"edit","on":true}}, "pick", "set-transform"...)
 *   --script <json>   actions: {"wait": ms} | {"shot": "name"} | {"send": HostMessage}
 *                     | {"eval": "js run in the game frame"} | {"hostEval": "js run in the host page"}
 *                     (default: wait 2500 ms, then one shot "game")
 *   --keep            keep the bundled game (.shots/<id>/site/, entry.ts) after the run
 *
 * Output: .shots/<id>/<shot>.png, .shots/<id>/messages.json, .shots/<id>/console.txt.
 * The bundle it builds for the run is removed at the end (also when the run fails or is
 * stopped) unless --keep, and .shots is pruned first (scripts/lib/housekeeping.mjs).
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cleanupOnExit, pruneShots, removeTree } from './lib/housekeeping.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}

// In Electron, a top-level await in the main module would delay the app's ready event forever.
if (process.versions.electron) void runElectron()
else await runLauncher()

// --- launcher (plain Node): bundle, then start Electron on this file ---------------------

async function runLauncher() {
  const project = resolve(option('project', ''))
  // Projects made before the rename to Foliage still have agentic.project.json until opened in the editor.
  const manifestFile = ['foliage.project.json', 'agentic.project.json'].map((name) => join(project, name)).find((path) => existsSync(path))
  if (!manifestFile) {
    console.error('--project must be a project folder (with foliage.project.json).')
    process.exit(1)
  }
  const name = option('name', 'runtime-harness').replace(/[^a-z0-9_-]/gi, '_')
  const outDir = join(root, '.shots', name)
  const siteDir = join(outDir, 'site')
  if (resolve(outDir) === project || !relative(outDir, project).startsWith('..')) {
    console.error(`--name ${name} would overwrite the project folder; choose another --name.`)
    process.exit(1)
  }
  pruneShots(root, { keep: [project, outDir] })
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(siteDir, { recursive: true })
  // The bundle is scratch: only the pictures, messages and console log stay.
  if (!args.includes('--keep')) {
    cleanupOnExit(() => {
      removeTree(siteDir)
      removeTree(join(outDir, 'entry.ts'))
    })
  }

  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  const behaviorsDir = join(project, 'behaviors')
  const behaviorFiles = existsSync(behaviorsDir)
    ? readdirSync(behaviorsDir, { recursive: true })
        .map(String)
        .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts'))
        .sort()
    : []
  const entryFile = ['game.ts', 'game.js'].map((f) => join(project, f)).find((f) => existsSync(f))
  const spec = (file) => JSON.stringify(file.replace(/\\/g, '/'))
  const lines = [`import { boot } from ${spec(join(root, 'src/runtime/boot.ts'))}`]
  const modules = []
  behaviorFiles.forEach((file, i) => {
    lines.push(`import * as m${i} from ${spec(join(behaviorsDir, file))}`)
    modules.push(`{ path: ${JSON.stringify(`behaviors/${file.replace(/\\/g, '/')}`)}, exports: m${i} }`)
  })
  if (entryFile) lines.push(`import * as entry from ${spec(entryFile)}`)
  // As Play in the editor: the code that edits the paused game, loaded on first use (main/game/entry.ts).
  const editor = args.includes('--editor')
  const editHost = editor ? `, loadEditHost: () => import(${spec(join(root, 'src/runtime/edit/host.ts'))})` : ''
  lines.push(
    `boot({ projectName: ${JSON.stringify(manifest.name)}, mainScene: ${JSON.stringify(manifest.mainScene)}, modules: [${modules.join(', ')}], entry: ${entryFile ? 'entry' : 'null'}${editHost} })`,
  )
  const entryPath = join(outDir, 'entry.ts')
  writeFileSync(entryPath, lines.join('\n') + '\n')

  const esbuild = await import('esbuild')
  const started = Date.now()
  const result = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    outfile: join(siteDir, 'game.js'),
    sourcemap: 'linked',
    nodePaths: [join(root, 'node_modules')],
    alias: {
      engine: join(root, 'src/runtime/index.ts'),
      '@shared': join(root, 'src/shared'),
      '@runtime': join(root, 'src/runtime'),
    },
    logLevel: 'silent',
  }).catch((error) => error)
  if (result.errors?.length) {
    for (const e of result.errors) console.error(`build error: ${e.text}${e.location ? ` (${e.location.file}:${e.location.line})` : ''}`)
    process.exit(1)
  }
  console.log(`bundled ${behaviorFiles.length} behavior module(s) in ${Date.now() - started} ms`)

  writeFileSync(
    join(siteDir, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}</style></head><body><script type="module" src="game.js"></script></body></html>`,
  )
  const scene = option('scene', manifest.mainScene)
  const mode = option('mode', 'play')
  writeFileSync(
    join(siteDir, 'host.html'),
    `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#222}iframe{border:0;width:100%;height:100%;display:block}</style></head><body>
<iframe id="game" allow="pointer-lock; gamepad" src="index.html?mode=${encodeURIComponent(mode)}&scene=${encodeURIComponent(scene)}${editor ? '&editor=1' : ''}"></iframe>
<script>
  const frame = document.getElementById('game')
  window.__messages = []
  addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || !e.data || e.data.channel !== 'age-game') return
    window.__messages.push({ t: Math.round(performance.now()), ...e.data.message })
  })
  window.__send = (message) => frame.contentWindow.postMessage({ channel: 'age-game', message }, '*')
</script></body></html>`,
  )

  const require = createRequire(import.meta.url)
  const electron = require('electron')
  const child = spawn(electron, [fileURLToPath(import.meta.url), ...args], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, FOLIAGE_HARNESS_SITE: siteDir, FOLIAGE_HARNESS_PROJECT: project, FOLIAGE_HARNESS_OUT: outDir },
  })
  const stop = cleanupOnExit(() => {
    if (child.exitCode === null) child.kill()
  })
  child.on('exit', (code) => {
    stop()
    process.exit(code ?? 1)
  })
}

// --- Electron main ---------------------------------------------------------------------

async function runElectron() {
  const { app, BrowserWindow, net, protocol } = await import('electron')
  const siteDir = process.env.FOLIAGE_HARNESS_SITE
  const projectDir = process.env.FOLIAGE_HARNESS_PROJECT
  const outDir = process.env.FOLIAGE_HARNESS_OUT
  const [width, height] = option('size', '1280x720').split('x').map(Number)
  const script = JSON.parse(option('script', '[{"wait":2500},{"shot":"game"}]'))
  const consoleLines = []

  protocol.registerSchemesAsPrivileged([{ scheme: 'foliage-test', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  await app.whenReady()
  protocol.handle('foliage-test', (request) => {
    const url = new URL(request.url)
    const path = decodeURIComponent(url.pathname)
    const file = path.startsWith('/project/') ? join(projectDir, path.slice('/project/'.length)) : join(siteDir, path)
    const base = path.startsWith('/project/') ? projectDir : siteDir
    if (relative(base, file).startsWith('..')) return new Response('forbidden', { status: 403 })
    if (!existsSync(file)) return new Response('not found', { status: 404 })
    return net.fetch(pathToFileURL(file).href)
  })

  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    show: true,
    backgroundColor: '#222222',
    webPreferences: { backgroundThrottling: false },
  })
  win.webContents.on('console-message', (event) => {
    consoleLines.push(`[${event.level}] ${event.message}`)
  })
  await win.loadURL('foliage-test://game/host.html')
  const gameFrame = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('index.html'))
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  try {
    for (const step of script) {
      if (step.wait) await sleep(step.wait)
      if (step.send) await win.webContents.executeJavaScript(`window.__send(${JSON.stringify(step.send)})`)
      if (step.hostEval) await win.webContents.executeJavaScript(step.hostEval)
      if (step.eval) {
        const value = await gameFrame()?.executeJavaScript(step.eval)
        if (value !== undefined) consoleLines.push(`[eval] ${JSON.stringify(value)}`)
      }
      if (step.shot) {
        const image = await win.webContents.capturePage()
        writeFileSync(join(outDir, `${step.shot}.png`), image.toPNG())
        console.log(`shot: ${join(outDir, `${step.shot}.png`)}`)
      }
    }
    const messages = await win.webContents.executeJavaScript('window.__messages')
    writeFileSync(join(outDir, 'messages.json'), JSON.stringify(messages, null, 2))
    writeFileSync(join(outDir, 'console.txt'), consoleLines.join('\n'))
    const summary = messages.filter((m) => m.type !== 'stats' && m.type !== 'snapshot').map((m) => {
      if (m.type === 'log') return `log/${m.level}: ${m.text}`
      if (m.type === 'error') return `error${m.fatal ? ' (fatal)' : ''}: ${m.message}${m.origin ? ' ' + JSON.stringify(m.origin) : ''}`
      if (m.type === 'ready') return `ready: ${m.mode}, behaviors: ${m.behaviors.map((b) => b.name).join(', ')}`
      return `${m.type}: ${JSON.stringify({ ...m, type: undefined, t: undefined })}`
    })
    const stats = messages.filter((m) => m.type === 'stats').pop()
    console.log(summary.join('\n'))
    if (stats) console.log(`last stats: ${JSON.stringify(stats.stats)}`)
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
  app.exit(process.exitCode ?? 0)
}
