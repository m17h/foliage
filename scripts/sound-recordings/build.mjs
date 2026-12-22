/**
 * Makes the recordings of effects a program can play (audio.sample, audio.recording), from public-domain sources:
 *
 *   node scripts/sound-recordings/build.mjs --from <folder with the downloads> [--work <folder>]
 *
 * sources.json says which file and which seconds each take comes from (names starting "V:" are
 * files of the Versilian Community Sample Library, <instrument folder>__<file>; the others are
 * the track numbers of the Red Library on the Internet Archive). prepare.py cuts and cleans them
 * (Python with numpy, scipy, soundfile), Electron's own encoder makes them Ogg Opus:
 *   src/renderer/src/music/recorded-effects/<id>.ogg, LICENSE.txt
 *   src/shared/program/recordings.json
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const from = option('--from')
if (!from) throw new Error('--from <folder with the downloaded recordings> is needed.')
const work = path.resolve(option('--work') ?? path.join(os.tmpdir(), 'foliage-sound-recordings'))
const out = path.join(root, 'src/renderer/src/music/recorded-effects')
const encoder = path.join(root, 'scripts/music-samples')
for (const folder of [work, out]) fs.mkdirSync(folder, { recursive: true })

const spec = path.join(here, 'sources.json')
execFileSync('python', ['-I', path.join(here, 'prepare.py'), spec, path.resolve(from), work], { stdio: 'inherit' })
const sources = JSON.parse(fs.readFileSync(spec, 'utf8'))
const takes = JSON.parse(fs.readFileSync(path.join(work, 'takes.json'), 'utf8'))

const files = Object.keys(sources.sets).map((name) => {
  // The shared encoder reads two channels one after the other and takes the first.
  const strip = fs.readFileSync(path.join(work, `${name}.f32`))
  const twice = path.join(work, `${name}.2.f32`)
  fs.writeFileSync(twice, Buffer.concat([strip, strip]))
  return { name, from: twice, to: path.join(out, `${name}.ogg`), mono: true, bitrate: 80_000 }
})
await build({ entryPoints: [path.join(encoder, 'encode-window.ts')], bundle: true, platform: 'browser', external: ['node:fs'], format: 'iife', globalName: 'Encode', outfile: path.join(work, 'encode.js'), alias: { '@shared': path.join(root, 'src/shared') }, logLevel: 'error' })
fs.writeFileSync(path.join(work, 'encode.html'), '<!doctype html><script src="encode.js"></script>')
const job = path.join(work, 'job.json')
fs.writeFileSync(job, JSON.stringify({ page: path.join(work, 'encode.html'), files }))
const done = spawnSync(createRequire(import.meta.url)('electron'), ['--mute-audio', path.join(encoder, 'encode-main.cjs'), job], { stdio: 'inherit' })
if (done.status !== 0) throw new Error('Encoding failed.')
for (const file of fs.readdirSync(out)) if (file.endsWith('.ogg') && !sources.sets[file.slice(0, -4)]) fs.rmSync(path.join(out, file))

const list = Object.entries(sources.sets).map(([name, s]) => `${JSON.stringify(name)}: ${JSON.stringify({ about: s.about, tags: s.tags, takes: takes[name] })}`)
fs.writeFileSync(path.join(root, 'src/shared/program/recordings.json'), `{\n${list.join(',\n')}\n}\n`)
const origin = (key) => (key.startsWith('V:') ? `VCSL ${key.slice(2)}` : `Red Library ${key}`)
const used = Object.entries(sources.sets).map(([name, s]) => `  ${name}: ${[...new Set([...(s.auto ? [s.auto[0]] : []), ...(s.takes ?? []).map((t) => t[0])])].map(origin).join(', ')}`)
fs.writeFileSync(path.join(out, 'LICENSE.txt'), `Recordings for sound programs
============================

All of these are in the public domain (CC0 1.0, https://creativecommons.org/publicdomain/zero/1.0/).
They may be used, changed and given away, in any game, without asking and without a credit.

Sources
  ${sources.R.title}
    ${sources.R.url}
  ${sources.V.title}
    ${sources.V.url}

They were cut into single takes, cleaned of tape hiss and rumble, levelled and encoded for Foliage
(scripts/sound-recordings).

What comes from where
${used.join('\n')}
`)
const total = fs.readdirSync(out).reduce((sum, f) => sum + fs.statSync(path.join(out, f)).size, 0)
console.log(`${files.length} recordings, ${(total / 1e6).toFixed(1)} MB in all`)
