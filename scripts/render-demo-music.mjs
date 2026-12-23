#!/usr/bin/env node
/**
 * Renders the songs of the demos (and their sounds made by a program) into the demos themselves, so the first Play of a
 * copy has its music: src/demos/<id>/.foliage/music/. Run it after changing such a song, or when songs
 * render differently (SONG_RENDER_VERSION); a unit test says when it is needed.
 *
 *   npm run demo-music              the demos whose music is not up to date
 *   npm run demo-music -- --all     all of them, new
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { App } from './ui-tests/driver.mjs'

const root = resolve(import.meta.dirname, '..')
const all = process.argv.includes('--all')
const demos = join(root, 'src', 'demos')
const { mainScript } = await appBuild(root, { reuse: process.argv.includes('--no-build'), stdio: ['ignore', 'ignore', 'inherit'], logLevel: 'error' })

for (const id of readdirSync(demos)) {
  const kept = join(demos, id, '.foliage', 'music')
  const dir = mkdtempSync(join(tmpdir(), 'foliage-demo-music-'))
  const app = new App({ mainScript, userData: join(dir, 'settings'), projectsDir: join(dir, 'projects'), logFile: join(dir, 'app.log'), shotBase: join(dir, 'shot'), env: { FOLIAGE_SCRIPTED_ONLY: '1' } })
  const cleanup = cleanupOnExit(() => {
    if (app.child && app.child.exitCode === null) app.kill()
    removeTree(dir)
  })
  try {
    if (all) rmSync(kept, { recursive: true, force: true })
    await app.start()
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    const opened = await app.eval(`window.bridge.invoke('project:copyDemo', ${JSON.stringify(id)}).then((r) => r.ok ? r.value.path : Promise.reject(new Error(r.error)))`, 60_000)
    await app.eval(`window.__foliage.project.getState().open(${JSON.stringify(opened)})`, 60_000)
    // Every song and sound is looked at once; then nothing is being rendered any more.
    await app.waitFor('window.__foliageSound?.songsSettled()', 'the music to be rendered', 180_000)
    const failed = await app.eval('Object.entries(window.__foliageSound.songs.getState().songs).filter(([, s]) => s.error).map(([path, s]) => path + ": " + s.error)')
    if (failed.length) throw new Error(failed.join('\n'))
    await app.quit()
    const made = join(opened, '.foliage', 'music')
    const names = existsSync(made) ? readdirSync(made).filter((name) => /\.(?:ogg|json)$/.test(name)) : []
    rmSync(kept, { recursive: true, force: true })
    if (names.length) {
      mkdirSync(kept, { recursive: true })
      for (const name of names) cpSync(join(made, name), join(kept, name))
    }
    console.log(`${id}: ${names.length ? `${names.filter((n) => n.endsWith('.json')).length} rendered, ${(names.reduce((sum, n) => sum + statSync(join(kept, n)).size, 0) / 2 ** 20).toFixed(2)} MB` : 'no songs'}`)
  } finally {
    await app.quit()
    cleanup()
  }
}
