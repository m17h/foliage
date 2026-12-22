/**
 * Songs sound the same however they are made: like the version of the engine that made
 * same-sound.json, and the same to the last bit whether their tracks are rendered one after the
 * other or side by side in workers, anew or from the cache.
 *
 * When songs are meant to sound different, raise SONG_RENDER_VERSION (./rendered.ts), so what was
 * rendered before is made again, and write the file anew: UPDATE_SAME_SOUND=1 npx vitest run same-sound
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { checkSteps, describeSong } from './check'
import { playHere } from './code/jobs'
import { inSixteenBits } from './code/rpc'
import type { TrackAudio } from './engine/types'
import { validateSong, type SongDoc } from './format'
import { provideRecording, recordedZones } from './recorded'
import { RecentTracks, renderSong, renderSteps, type RenderedSong } from './render'
import { SONG_RENDER_VERSION } from './rendered'
import { madeUpRecording, SAME_SOUND_SONGS } from './same-sound.songs'
import { doHere, doWork, type SongWork, type Steps, type TrackCache } from './work'

const FILE = join(__dirname, 'same-sound.json')
/** Every so manieth sample is kept in the file. */
const STRIDE = 997

const read = (name: string): SongDoc => {
  const parsed = validateSong(SAME_SOUND_SONGS[name])
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}
/** The code's sound as the sandbox hands it over: in 16 bits. */
function playedBy(doc: SongDoc): Map<string, TrackAudio> {
  const { played } = playHere(doc, 48000)
  return new Map([...played].map(([name, { L, R, sampleRate, key }]) => [name, { sampleRate, key, ...inSixteenBits(L, R) }]))
}
const sides = ({ mix, stems }: RenderedSong): Float32Array[] => [mix, ...stems.map((s) => s.audio)].flatMap(({ L, R }) => [L, R])
const some = (rendered: RenderedSong): Float32Array => Float32Array.from(sides(rendered).flatMap((x) => Array.from({ length: Math.ceil(x.length / STRIDE) }, (_, i) => x[i * STRIDE]!)))

/** What the workers of the editor do, on one thread: the work of a round in any order, everything copied on its way. */
function sideBySideHere<T>(steps: Steps<T>, cache: TrackCache, done: SongWork[] = []): T {
  let turn = steps.next()
  while (!turn.done) {
    const { value } = turn
    const results: unknown[] = []
    for (const i of value.map((_, i) => i).reverse()) {
      const work = structuredClone(value[i]!)
      const known = work.kind === 'track' ? cache.get(work.key) : undefined
      if (!known) done.push(work)
      results[i] = known ?? structuredClone(doWork(work))
      if (work.kind === 'track' && !known) cache.set(work.key, results[i] as ReturnType<TrackCache['get']> & object)
    }
    turn = steps.next(results)
  }
  return turn.value
}

describe('every song sounds as it did', () => {
  const kept = (JSON.parse(readFileSync(FILE, 'utf8')) as { version: number; songs: Record<string, string> })
  const played = new Map<string, Map<string, TrackAudio>>()
  const plain = new Map<string, RenderedSong>()

  beforeAll(() => {
    for (const name of ['electric-guitar']) {
      const { left, right } = madeUpRecording(recordedZones(name)!)
      provideRecording(name, left, right)
    }
    for (const name of Object.keys(SAME_SOUND_SONGS)) {
      const doc = read(name)
      played.set(name, playedBy(doc))
      plain.set(name, renderSong(doc, { played: played.get(name) }))
    }
    if (process.env.UPDATE_SAME_SOUND) writeFileSync(FILE, `${JSON.stringify({ version: SONG_RENDER_VERSION, songs: Object.fromEntries([...plain].map(([name, r]) => [name, Buffer.from(some(r).buffer).toString('base64')])) }, null, 1)}\n`)
  }, 120_000)

  it.each(Object.keys(SAME_SOUND_SONGS))('%s: within -120 dB of the sound on file', (name) => {
    expect(kept.version, 'SONG_RENDER_VERSION went up: write same-sound.json anew (see the top of this file)').toBe(SONG_RENDER_VERSION)
    const before = new Float32Array(new Uint8Array(Buffer.from(kept.songs[name]!, 'base64')).buffer)
    const now = some(plain.get(name)!)
    expect(now.length).toBe(before.length)
    let worst = 0
    let loudest = 0
    for (let i = 0; i < now.length; i++) {
      worst = Math.max(worst, Math.abs(now[i]! - before[i]!))
      loudest = Math.max(loudest, Math.abs(now[i]!))
    }
    expect(loudest).toBeGreaterThan(0.05)
    expect(worst, 'Songs sound different now. If that is meant, see the top of this file.').toBeLessThan(1e-6)
  })

  it.each(Object.keys(SAME_SOUND_SONGS))('%s: the same bits side by side, anew and from the cache', (name) => {
    const cache = new RecentTracks()
    for (const round of ['anew', 'from the cache']) {
      const { rendered } = sideBySideHere(renderSteps(read(name), { played: played.get(name) }), cache)
      const [a, b] = [sides(plain.get(name)!), sides(rendered)]
      expect(b.length).toBe(a.length)
      a.forEach((x, i) => expect(Buffer.from(b[i]!.buffer, b[i]!.byteOffset, b[i]!.byteLength).equals(Buffer.from(x.buffer, x.byteOffset, x.byteLength)), round).toBe(true))
    }
  }, 60_000)

  it('renders no track again for a level, a pan, a mute, a section level or an effect on the whole mix, and only its own for a note', () => {
    const doc = read('plain')
    const cache = new RecentTracks()
    doHere(renderSteps(doc), cache)
    const madeAgain = (change: (doc: SongDoc) => void): string[] => {
      const next = structuredClone(doc)
      change(next)
      const done: SongWork[] = []
      const { rendered } = sideBySideHere(renderSteps(next), cache, done)
      // And it is what the changed song sounds like when it is rendered from nothing.
      expect(Buffer.from(rendered.mix.L.buffer).equals(Buffer.from(renderSong(next).mix.L.buffer))).toBe(true)
      return done.flatMap((w) => (w.kind === 'track' ? [w.name] : []))
    }
    expect(madeAgain((d) => { d.tracks[0]!.gain = -9 })).toEqual([])
    expect(madeAgain((d) => { d.tracks[1]!.pan = 0.8; d.tracks[2]!.mute = true })).toEqual([])
    expect(madeAgain((d) => { d.tracks[1]!.levels = { calm: 0, storm: -5 } })).toEqual([])
    expect(madeAgain((d) => { d.master = { effects: [{ type: 'compressor', ratio: 4 }] } })).toEqual([])
    expect(madeAgain((d) => { d.tracks[2]!.transpose = 5 })).toEqual(['Low'])
  }, 60_000)

  it('renders what ducks under a track again when that track gets louder', () => {
    const doc = read('buses')
    const cache = new RecentTracks()
    doHere(renderSteps(doc), cache)
    const done: SongWork[] = []
    const next = structuredClone(doc)
    next.tracks[0]!.gain = -4
    sideBySideHere(renderSteps(next), cache, done)
    expect(done.flatMap((w) => (w.kind === 'track' ? [w.name] : [])).sort()).toEqual(['Bass', 'Pad'])
  })

  it('is described in the same words side by side', () => {
    const doc = read('code')
    const say = ({ report, rendered }: { report: Parameters<typeof describeSong>[2]; rendered: RenderedSong }): string => describeSong(doc, rendered, report, 'music/code.song.json')
    expect(say(sideBySideHere(checkSteps(doc, { played: played.get('code') }), new RecentTracks()))).toBe(say(doHere(checkSteps(doc, { played: played.get('code') }))))
  }, 60_000)
})
