/**
 * Makes the recorded instruments songs are played with, from free recordings (sources.mjs):
 *
 *   node scripts/music-samples/build.mjs [--work <folder>] [--only harp,flute]
 *
 * Downloads what sources.mjs names (about 1.3 GB, only once per work folder), prepares each
 * instrument (prepare.mjs), encodes it as one Ogg Opus file and writes the list of its notes:
 *   src/renderer/src/music/recorded/<instrument>.ogg
 *   src/shared/music/recorded.json
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { addEars, listText } from './ear.mjs'
import { prepareSet, RATE } from './prepare.mjs'
import { SETS } from './sources.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const work = path.resolve(option('--work') ?? path.join(os.tmpdir(), 'foliage-recordings'))
const only = option('--only')?.split(',')
const recordings = path.join(work, 'recordings')
const strips = path.join(work, 'strips')
const audio = path.join(root, 'src/renderer/src/music/recorded')
const list = path.join(root, 'src/shared/music/recorded.json')
for (const folder of [recordings, strips, audio]) fs.mkdirSync(folder, { recursive: true })

execFileSync(process.execPath, [path.join(here, 'download.mjs'), recordings, ...(only ? [only.join(',')] : [])], { stdio: 'inherit' })

const sets = only ? JSON.parse(fs.readFileSync(list, 'utf8')) : {}
const files = []
for (const [name, set] of Object.entries(SETS)) {
  if (only && !only.includes(name)) continue
  const { L, R, zones } = prepareSet(set, recordings)
  const strip = new Float32Array(L.length * 2)
  strip.set(L)
  strip.set(R, L.length)
  const from = path.join(strips, `${name}.f32`)
  fs.writeFileSync(from, Buffer.from(strip.buffer))
  sets[name] = { held: set.kind === 'held', zones }
  files.push({ name, from, to: path.join(audio, `${name}.ogg`), mono: !!set.mono, bitrate: set.bitrate ?? (set.mono ? 48_000 : 80_000) })
  console.log(`${name}: ${zones.length} notes, ${Math.round(L.length / RATE)} s`)
}
await build({ entryPoints: [path.join(here, 'encode-window.ts')], bundle: true, platform: 'browser', external: ['node:fs'], format: 'iife', globalName: 'Encode', outfile: path.join(work, 'encode.js'), alias: { '@shared': path.join(root, 'src/shared') }, logLevel: 'error' })
fs.writeFileSync(path.join(work, 'encode.html'), '<!doctype html><script src="encode.js"></script>')
const job = path.join(work, 'job.json')
fs.writeFileSync(job, JSON.stringify({ page: path.join(work, 'encode.html'), files }))
const done = spawnSync(createRequire(import.meta.url)('electron'), [path.join(here, 'encode-main.cjs'), job], { stdio: 'inherit' })
if (done.status !== 0) throw new Error('Encoding failed.')
const ordered = Object.fromEntries(Object.keys(SETS).filter((n) => sets[n]).map((n) => [n, sets[n]]))
await addEars(Object.fromEntries(files.map(({ name }) => [name, ordered[name]])), (name) => {
  const strip = new Float32Array(new Uint8Array(fs.readFileSync(path.join(strips, `${name}.f32`))).buffer)
  const half = strip.length / 2
  return Float32Array.from({ length: half }, (_, i) => (strip[i] + strip[half + i]) / 2)
})
fs.writeFileSync(list, listText(ordered))
const total = fs.readdirSync(audio).reduce((sum, f) => sum + fs.statSync(path.join(audio, f)).size, 0)
console.log(`${(total / 1e6).toFixed(1)} MB in all`)
