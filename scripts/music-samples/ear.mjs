/**
 * The pitch an ear hears of every recorded note (`ear` in src/shared/music/recorded.json), where it
 * is not the one it was tuned by. prepare.mjs tunes by how the wave repeats; a stiff string's
 * overtones lie higher than that says, a section of players or a scooped note spreads. This looks at
 * the overtones themselves (src/shared/program/tuning.ts), like the check of a finished song.
 * Older songs go on playing by `note`, so nothing but `ear` may change here.
 */
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const RATE = 48000
/** Tuned by hand: their strongest overtones are not their note. */
const BY_HAND = ['tubular-bells', 'timpani']
/** Less than this nobody hears; more is a wrong measurement. */
const LEAST = 3
const MOST = 40

async function measurer() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'foliage-ear-')), 'tuning.mjs')
  await build({ entryPoints: [path.join(root, 'src/shared/program/tuning.ts')], bundle: true, format: 'esm', platform: 'node', outfile: file, logLevel: 'error' })
  const { notePitch } = await import(pathToFileURL(file).href)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
  return notePitch
}

/** Puts `ear` into the zones of `sets`; `audioOf(name)`: the set's audio as one channel. */
export async function addEars(sets, audioOf) {
  const notePitch = await measurer()
  for (const [name, set] of Object.entries(sets)) {
    if (BY_HAND.includes(name) || set.zones.every((z) => z.note === undefined)) continue
    const audio = audioOf(name)
    for (const zone of set.zones) {
      delete zone.ear
      const x = audio.subarray(zone.at, zone.at + zone.length)
      const seconds = zone.length / RATE
      const heard = (from, to) => {
        const note = { time: from, seconds: Math.min(to, seconds - 0.02) - from, midi: zone.note, velocity: 1 }
        return notePitch(x, RATE, note, [note])
      }
      // A held note is heard as it begins as much as while it lasts.
      const looks = (set.held ? [heard(0, 0.4), heard(Math.min(0.12, seconds * 0.2), 2.5)] : [heard(0, /short|plucked/.test(name) ? 0.5 : 1.2)]).filter((p) => p && p.sure >= 0.5)
      if (!looks.length) continue
      const cents = looks.reduce((s, p) => s + p.cents, 0) / looks.length
      if (Math.abs(cents) >= LEAST && Math.abs(cents) <= MOST) zone.ear = Math.round((zone.note + cents / 100) * 100) / 100
    }
  }
}

export const listText = (sets) => `{\n${Object.entries(sets).map(([n, s]) => `"${n}": {"held": ${s.held}, "zones": [\n${s.zones.map((z) => JSON.stringify(z)).join(',\n')}]}`).join(',\n')}\n}\n`
