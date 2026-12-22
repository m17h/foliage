#!/usr/bin/env node
/**
 * How long a person or an agent waits for a song, measured in the real app (muted, one window):
 * the first check, a check after one volume, a slider moved while the song plays, a sound effect on
 * the whole mix, a note, and the first check after the project was closed and opened again. Also how
 * much memory each process took.
 *
 *   node scripts/song-speed.mjs path/to/a.song.json [more songs] [--no-build] [--json out.json]
 *       [--app path/to/main/index.js]     measure another build, to compare
 *
 * The songs (with the .js files beside them) are copied into a throwaway project; the originals are
 * only read. A song that sits in a folder "music" keeps its files' paths.
 */
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, freemem, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { appBuild, cleanupOnExit, removeTree } from './lib/housekeeping.mjs'
import { App } from './ui-tests/driver.mjs'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const jsonFile = option('--json')
const other = option('--app')
const songs = args.filter((a) => !a.startsWith('--') && a !== jsonFile && a !== other)
if (!songs.length) throw Error('Which songs? node scripts/song-speed.mjs a.song.json')
const S = 'window.__foliage'
const out = join(root, '.shots', 'song-speed')
mkdirSync(out, { recursive: true })
const build = other ? { mainScript: resolve(other) } : await appBuild(root, { reuse: args.includes('--no-build'), keep: [out], stdio: ['ignore', 'ignore', 'inherit'], logLevel: 'error' })

/** Private memory of the app's processes, four times a second. */
function watchMemory(pid) {
  const text = `$ids=@{}; while($true){ $all=Get-CimInstance Win32_Process -Filter "Name='electron.exe'"; $mine=@(${pid}); foreach($p in $all){ if($mine -contains $p.ParentProcessId){ $mine+=$p.ProcessId } }; $now=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); $rows=foreach($p in $all){ if($mine -contains $p.ProcessId){ $kind=if($p.CommandLine -match '--type=(\\S+)'){$matches[1]}else{'main'}; "$($p.ProcessId):$($kind):$([math]::Round($p.PrivatePageCount/1MB))" } }; "$now $($rows -join ' ')"; Start-Sleep -Milliseconds 200 }`
  const samples = []
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', text], { stdio: ['ignore', 'pipe', 'ignore'] })
  let rest = ''
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split(/\r?\n/)
    rest = lines.pop()
    for (const line of lines) {
      const [time, ...rows] = line.split(' ').filter(Boolean)
      samples.push({ time: Number(time), rows: rows.map((r) => r.split(':')).map(([id, kind, mb]) => ({ id, kind, mb: Number(mb) })) })
    }
  })
  return {
    /** Highest of the editor's own page, and of all processes together, between two moments. */
    peak(from, to) {
      const window = samples.filter((s) => s.time >= from && s.time <= to)
      const renderers = new Map()
      for (const s of window) for (const r of s.rows) if (r.kind === 'renderer') renderers.set(r.id, Math.max(renderers.get(r.id) ?? 0, r.mb))
      // The editor's page came first; the instrument sandbox is another renderer.
      const editor = samples[0]?.rows.find((r) => r.kind === 'renderer')?.id
      return { editorMb: renderers.get(editor) ?? 0, sandboxMb: Math.max(0, ...[...renderers].filter(([id]) => id !== editor).map(([, mb]) => mb)), allMb: Math.max(0, ...window.map((s) => s.rows.reduce((sum, r) => sum + r.mb, 0))) }
    },
    stop: () => child.kill(),
  }
}

const results = []
for (const file of songs) {
  const dir = mkdtempSync(join(tmpdir(), 'foliage-song-speed-'))
  const song = JSON.parse(readFileSync(file, 'utf8'))
  const path = `music/${basename(file)}`
  const name = basename(file, '.song.json')
  const options = { mainScript: build.mainScript, userData: join(dir, 'user'), projectsDir: join(dir, 'projects'), shotBase: join(out, name), logFile: join(out, `${name}.log`) }
  let app = new App(options)
  let memory = null
  const cleanup = cleanupOnExit(() => { memory?.stop(); app.child?.kill(); removeTree(dir) })
  const row = { song: song.name, tracks: song.tracks.length, code: song.tracks.filter((t) => song.instruments?.[t.instrument]?.type === 'code').length, steps: {} }
  results.push(row)
  const step = async (label, run) => {
    const from = Date.now()
    const value = await run()
    const ms = Date.now() - from
    await new Promise((done) => setTimeout(done, 400))
    row.steps[label] = { ms, ...memory.peak(from, Date.now()) }
    console.log(`  ${label.padEnd(44)} ${(ms / 1000).toFixed(1).padStart(6)} s   editor ${String(row.steps[label].editorMb).padStart(5)} MB   sandbox ${String(row.steps[label].sandboxMb).padStart(5)} MB   all ${String(row.steps[label].allMb).padStart(5)} MB`)
    return value
  }
  const compose = async (params) => {
    const reply = await app.call('tool:compose_song', { path, ...params }, 300_000)
    if (reply.isError) throw Error(reply.text)
    return reply.text
  }
  const status = `window.__foliageSound.songs.getState().songs['${path}']`
  const idle = () => app.waitFor(`(() => { const s = ${status}; return s && !s.rendering && s.render })()`, 'the background render', 300_000)
  const ready = () => app.waitFor(`${S}.project.getState().project && ${S}.scene.getState().doc && !${S}.project.getState().busy && !document.querySelector('[data-testid=project-loading]')`, 'the project', 60_000)
  console.log(`${song.name}: ${row.tracks} tracks, ${row.code} by code. ${cpus()[0].model}, ${(freemem() / 2 ** 30).toFixed(0)} GB free`)
  try {
    await app.start()
    memory = watchMemory(app.child.pid)
    const made = await app.eval(`${S}.project.getState().create({ name: 'Songs', parentDir: ${JSON.stringify(options.projectsDir)}, template: '2d' })`, 60_000)
    if (made !== true) throw Error('The project could not be made.')
    await ready()
    const folder = join(options.projectsDir, 'Songs')
    mkdirSync(join(folder, 'music'), { recursive: true })
    for (const f of readdirSync(dirname(file))) if (f.endsWith('.js')) copyFileSync(join(dirname(file), f), join(folder, 'music', f))
    await new Promise((done) => setTimeout(done, 2500))
    const gain = typeof song.tracks[1].gain === 'number' ? song.tracks[1].gain : 0
    await step('first check', () => compose({ song }))
    await step('  then the game’s audio is ready', idle)
    await step('check after one volume', () => compose({ changes: [{ at: `tracks/2/gain`, to: gain - 3 }] }))
    await step('  then the game’s audio is ready', idle)
    await step('check after a master effect', () => compose({ changes: [{ at: 'master', to: { ...song.master, effects: [{ type: 'compressor', ratio: 2.2 }] } }] }))
    await idle()
    await step('check after muting a track', () => compose({ changes: [{ at: 'tracks/1/mute', to: true }] }))
    await idle()
    await step('check after a note of one track', () => compose({ changes: [{ at: 'tracks/2/transpose', to: 12 }] }))
    await idle()

    // By hand, while it plays (muted).
    await app.eval(`${S}.shell.getState().setScreen('data')`)
    await app.click({ text: 'Music and sounds', selector: 'nav button' })
    await app.waitFor(`!!document.querySelector('[data-sound-row="${path}"]')`, 'the list')
    await app.click(`[data-sound-row="${path}"]`)
    await app.click('[data-testid=sound-detail] [data-play-sound]')
    await app.waitFor(`document.querySelector('[data-testid=sound-clock]').innerText !== '0:00'`, 'the song to be heard', 60_000)
    const third = song.tracks[2].name
    const updating = `document.querySelector('[data-testid=sound-detail]').innerText.includes('Making your change')`
    const byHand = async (label) => {
      await step(label, async () => {
        await app.click(`[aria-label="Mute ${third}"], [aria-label="Hear ${third}"]`)
        await app.waitFor(updating, 'the change to be made')
        await app.waitFor(`!${updating}`, 'the change to be heard', 120_000)
      })
      await idle()
    }
    await byHand('by hand: mute, heard after')
    await byHand('by hand: hear it again, heard after')

    // Closed and opened again.
    await app.quit()
    memory.stop()
    app = new App(options)
    await app.start()
    memory = watchMemory(app.child.pid)
    await app.eval(`${S}.project.getState().open(${JSON.stringify(folder)})`, 60_000)
    await ready()
    // Loads the page's sound tools, which the state is read through.
    await app.call('tool:describe_sound', { sound: 'builtin:coin' })
    await idle()
    await step('opened again: one volume', () => compose({ changes: [{ at: `tracks/2/gain`, to: gain - 5 }] }))
    await idle()
  } catch (error) {
    row.error = error instanceof Error ? error.message : String(error)
    console.error(`  ${row.error}`)
    process.exitCode = 1
  } finally {
    await app.quit().catch(() => undefined)
    memory?.stop()
    cleanup()
    removeTree(dir)
  }
}
if (jsonFile) writeFileSync(jsonFile, JSON.stringify(results, null, 1))
