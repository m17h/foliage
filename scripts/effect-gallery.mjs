#!/usr/bin/env node
/**
 * The built-in effects gallery, for reviewing the library by eye: every built-in
 * as contact sheets in 3D (the game's bloom, on dusk and light) and in 2D pixel art
 * (16 px a meter, on dark and light), one image per category, plus an index.html.
 *
 *   node scripts/effect-gallery.mjs                  every category
 *   node scripts/effect-gallery.mjs --only rewards   one category, or ids: --only hit,hurt
 *   node scripts/effect-gallery.mjs --top            add a top-down 2D sheet per effect
 *   node scripts/effect-gallery.mjs --ppu 32         2D at another pixels per meter
 *   node scripts/effect-gallery.mjs --strips         add the picker's moving thumbnails, every frame
 *                                                    (2D and 3D), as <category>-strips.png
 *   node scripts/effect-gallery.mjs --no-build       reuse the newest app build as it is
 *
 * Output: .shots/effect-gallery/<category>.png and index.html (replaced on every run).
 * It drives ONE app window (the shared automation build, .shots/build/app-<hash>; see
 * scripts/lib/housekeeping.mjs) and renders a few effects at a time, so memory stays low.
 * The app's settings go in a temporary folder that is removed when the run ends, also
 * when it fails or is stopped.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { App } from './ui-tests/driver.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const outDir = join(root, '.shots', 'effect-gallery')
/** Effects drawn per call: a band each, so a call's picture stays a few MB. */
const BATCH = 4

const build = await appBuild(root, { reuse: flag('no-build'), keep: [outDir], stdio: ['ignore', 'ignore', 'inherit'], logLevel: 'error', onBuild: () => console.log('Building the app with automation hooks...') })

const dir = mkdtempSync(join(tmpdir(), 'foliage-gallery-'))
const app = new App({ mainScript: build.mainScript, userData: join(dir, 'user-data'), projectsDir: join(dir, 'projects'), shotBase: join(dir, 'shot'), logFile: join(dir, 'app.log'), size: '1280x800' })
const stop = cleanupOnExit(() => {
  app.child?.kill()
  removeTree(dir)
})

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

try {
  await app.start()
  await app.waitFor('!!(window.__foliageEffects && window.__foliageEffects.gallery)', 'the effects dev hooks', 30_000)
  const only = option('only', '')
  const wanted = only ? only.split(',').map((s) => s.trim()).filter(Boolean) : []
  let groups = await app.eval('window.__foliageEffects.categories()')
  if (wanted.length) {
    groups = groups
      .map((g) => (wanted.includes(g.category) ? g : { ...g, ids: g.ids.filter((id) => wanted.includes(id)) }))
      .filter((g) => g.ids.length)
  }
  if (!groups.length) throw new Error(`Nothing matches --only ${only}.`)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const options = { pixelsPerUnit: Number(option('ppu', '16')), top: flag('top'), cell: Number(option('cell', '150')) }
  const written = []
  for (const group of groups) {
    const parts = []
    for (let i = 0; i < group.ids.length; i += BATCH) {
      const ids = group.ids.slice(i, i + BATCH)
      process.stdout.write(`${group.label}: ${ids.join(', ')}... `)
      const url = await app.eval(`window.__foliageEffects.gallery(${JSON.stringify(ids)}, ${JSON.stringify(options)})`, 240_000)
      const file = join(outDir, `${group.category}${group.ids.length > BATCH ? `-${i / BATCH + 1}` : ''}.png`)
      writeFileSync(file, Buffer.from(String(url).split(',')[1] ?? '', 'base64'))
      parts.push({ file, ids })
      if (flag('strips')) {
        const stripsUrl = await app.eval(`window.__foliageEffects.stripSheet(${JSON.stringify(ids)})`, 240_000)
        const stripsFile = join(outDir, `${group.category}${group.ids.length > BATCH ? `-${i / BATCH + 1}` : ''}-strips.png`)
        writeFileSync(stripsFile, Buffer.from(String(stripsUrl).split(',')[1] ?? '', 'base64'))
        parts.push({ file: stripsFile, ids })
      }
      console.log('done')
    }
    written.push({ group, parts })
  }
  const html = `<!doctype html><meta charset="utf-8"><title>Foliage built-in effects</title>
<style>body{background:#0c0d10;color:#e8eaf0;font:14px system-ui,sans-serif;margin:24px}img{max-width:100%;display:block;margin:8px 0 28px}a{color:#9fc3ff}</style>
<h1>Built-in effects</h1><p>3D with the game's bloom (dusk, light) and 2D pixel art at ${options.pixelsPerUnit} px a meter (dark, light)${options.top ? ', then top-down' : ''}. Made ${new Date().toISOString().slice(0, 16).replace('T', ' ')}.</p>
<p>${written.map(({ group }) => `<a href="#${group.category}">${escape(group.label)}</a>`).join(' · ')}</p>
${written.map(({ group, parts }) => `<h2 id="${group.category}">${escape(group.label)}</h2><p>${group.ids.map((id) => `builtin:${escape(id)}`).join(', ')}</p>${parts.map((p) => `<img src="${escape(relative(outDir, p.file).replaceAll('\\', '/'))}" alt="${escape(p.ids.join(', '))}">`).join('')}`).join('\n')}
`
  writeFileSync(join(outDir, 'index.html'), html)
  console.log(`\nGallery: ${join(outDir, 'index.html')}`)
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`)
  console.error(`App log: ${join(dir, 'app.log')} (removed at exit)`)
  process.exitCode = 1
} finally {
  await app.quit().catch(() => undefined)
  stop()
}
