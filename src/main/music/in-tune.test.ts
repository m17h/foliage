/** Recordings tuned by ear in new songs, old songs as they were, and what is said about pitch and about sounds that keep coming back. */
import { describe, expect, it } from 'vitest'
import { changeSongByHand, keepHand } from '@shared/music/edit'
import { recordedZones } from '@shared/music/recorded'
import { supply } from '@shared/program/code'
import { planRuns, programAudioKey, readFrame } from '@shared/program/frame'
import { driftRemarks, listenTo, returnRemarks, type HeardIn } from '@shared/program/listen'
import { momentary } from '@shared/program/mix'
import type { HeardNote } from '@shared/program/score'
import { hzOf, notePitch } from '@shared/program/tuning'
import { runHere } from './program-here'

const RATE = 48000
const old = {
  format: 'foliage.song', version: 1, name: 'Old', code: 'music/a.js', tempo: 120, sections: [{ name: 'a', bars: 2 }, { name: 'b', bars: 2 }], sliders: { x: { value: 0.5 } },
  parts: [{ name: 'Lead', gain: -3, levels: { a: 2 } }, { name: 'Bass', mute: true }], score: [{ name: 'Lead', parts: [{ kind: 'melody', notes: 'A4:4 C5:4' }] }],
  $code: { 'music/a.js': 'export default (audio) => audio.sample("flute", { note: 60 })' },
}

it('leaves every song made before as it was: the same runs, the same audio', () => {
  // Both keys are from before recordings had a second tuning and parts had moments.
  expect(programAudioKey(old)).toBe('55a11a3a23344ffe')
  expect(planRuns(readFrame('music/a.song.json', old)).map((r) => r.key)).toEqual(['5ced25dfdceb6d2034584df651991ff8'])
  const key = (more: object): string => programAudioKey({ ...old, ...more })
  expect(key({ tuning: 2 })).not.toBe(key({}))
  expect(key({ parts: [{ ...old.parts[0], moments: [{ from: 1, to: 2, gain: -6 }] }, old.parts[1]] })).not.toBe(key({}))
})

/** A plucked string at the exact pitch of whichever zone it stands in for. */
const string = (hz: number, length: number): Float32Array => Float32Array.from({ length }, (_, i) => {
  const t = i / RATE
  let v = 0
  for (let h = 1; h * hz < 9000 && h < 24; h++) v += (Math.sin(2 * Math.PI * h * hz * t) / h) * Math.exp(-t * (0.8 + h * 0.5))
  return v * 0.2
})
async function played(code: string, tuning?: number, shelfHz = 110): Promise<Float32Array> {
  const frame = readFrame('sounds/a.sound.json', supply({ format: 'foliage.sound', version: 1, name: 'One note', code: 'a.js', ...(tuning ? { tuning } : {}) }, { 'a.js': code }, () => 'x'))
  const shelf = { length: () => RATE * 600, take: ({ from, to }: { from: number; to: number }) => ({ left: Int16Array.from(string(shelfHz, to - from), (v) => v * 20000), right: null, scale: 1 / 20000 }) }
  return (await runHere(planRuns(frame)[0]!.job, shelf as never)).parts[0]!.channels[0]!
}
const centsOf = (x: Float32Array, midi: number, seconds = 0.16): number => {
  const n = { time: 0, seconds, midi, velocity: 1 }
  return notePitch(x, RATE, n, [n])!.cents
}

describe('recordings in new songs', () => {
  it('play by the pitch an ear hears', async () => {
    const zone = recordedZones('saxophone')!.find((z) => z.ear !== undefined)!
    const midi = Math.round(zone.note!)
    const code = `export default (audio) => { const s = audio.sample('saxophone', { note: ${midi}, take: 0 }); s.start(0); s.stop(1); return s }`
    // The recording sounds at `ear`: tuned by `note` it is off by as much.
    const off = (zone.note! - zone.ear!) * -100
    expect(centsOf(await played(code, undefined, hzOf(zone.ear!)), midi, 0.8)).toBeCloseTo(off, 0)
    expect(Math.abs(centsOf(await played(code, 2, hzOf(zone.ear!)), midi, 0.8))).toBeLessThan(1)
  })

  it('stay in tune under the palm, where they went flat', async () => {
    const zone = recordedZones('electric-guitar')!.find((z) => Math.round(z.note!) === 45 && z.level! < 0.6)!
    const code = "export default (audio) => { const s = audio.sample('electric-guitar', { note: 45, velocity: 0.62, how: 'mute', take: 0 }); s.start(0); return s }"
    expect(centsOf(await played(code, undefined, hzOf(zone.note!)), 45)).toBeLessThan(-8)
    expect(Math.abs(centsOf(await played(code, 2, hzOf(zone.ear ?? zone.note!)), 45))).toBeLessThan(5)
  })
})

it('makes an instrument of a struck bar when asked, and leaves it a bar when not', async () => {
  const hit = (more: string): Promise<Float32Array> => played(`export default (audio, dsp) => dsp.hit(1, { material: 'steel', shape: 'bar', pitch: 220, hardness: 0.6${more} })`)
  const sure = (x: Float32Array): number => { const n = { time: 0, seconds: 0.8, midi: 57, velocity: 1 }; const p = notePitch(x, RATE, n, [n]); return p ? p.sure * p.share : 0 }
  const [bar, tuned] = [await hit(''), await hit(', tuned: 1')]
  expect(sure(tuned)).toBeGreaterThan(0.9)
  expect(sure(tuned)).toBeGreaterThan(sure(bar))
  expect(await hit(', tuned: 0')).toEqual(bar)
}, 30_000)

it('turns a part down for a moment only, also where a loop with an intro comes round', () => {
  const x = new Float32Array(RATE * 5).fill(0.5)
  const out = momentary({ sampleRate: RATE, L: x, R: x }, [{ from: RATE, to: RATE * 2, db: -20 }], { loops: true, intro: RATE }, RATE * 4).L as Float32Array
  expect([0.5, 1.5, 2.5, 4.5].map((s) => Math.round(out[s * RATE]! * 100) / 100)).toEqual([0.5, 0.05, 0.5, 0.05])
  expect(out.reduce((most, v, i) => Math.max(most, i ? Math.abs(v - out[i - 1]!) : 0), 0)).toBeLessThan(0.002)
})

it('keeps what was set for a moment when the AI writes the song anew', () => {
  const mine = changeSongByHand(old as Record<string, unknown>, [{ at: 'parts/Bass/moments', to: [{ from: 2, to: 2.5, gain: -9 }] }, { at: 'score/Lead/often', to: 0.5 }, { at: 'score/Lead/fixes', to: [{ bar: 1, beat: 1, n: 69, to: null }] }])
  const { song, kept, lost } = keepHand(mine, { ...old, score: [{ name: 'Lead', parts: [{ kind: 'melody', notes: 'A4:4 E5:4' }] }], parts: [{ name: 'Lead' }] } as Record<string, unknown>)
  expect([kept.toSorted(), lost]).toEqual([['parts/Bass/moments', 'score/Lead/fixes', 'score/Lead/often'], []])
  expect(song).toMatchObject({ score: [{ often: 0.5, fixes: [{ to: null }], parts: [{ notes: 'A4:4 E5:4' }] }], parts: [{ name: 'Lead' }, { name: 'Bass', moments: [{ gain: -9 }] }] })
})

describe('what an ear notices', () => {
  const BEAT = 0.5
  const place = { bar: 2, seconds: 32 }
  type Play = (hz: number, t: number, n: HeardNote) => number
  /** A line played with `voice`, and what is said about it. `cents`: how far off each note sounds. */
  function said(notes: HeardNote[], voice: Play, under = 3, cents: (n: HeardNote, t: number) => number = () => 0): string[] {
    const L = new Float32Array(place.seconds * RATE)
    for (const n of notes) {
      const from = Math.round(n.time * RATE)
      let phase = 0
      for (let i = 0; i < n.duration * RATE && from + i < L.length; i++) {
        const t = i / RATE
        phase += (hzOf(n.midi ?? 60) * 2 ** (cents(n, t) / 1200)) / RATE
        L[from + i]! += voice(phase, t, n) * Math.min(1, t / 0.005, (n.duration - t) / 0.03) * 0.2 * n.velocity
      }
    }
    const part: HeardIn = { name: 'Lead', listened: listenTo({ sampleRate: RATE, L, R: L }, 'Lead', { lines: [{ name: 'Lead', notes }], beat: BEAT }), under: () => under }
    return [...driftRemarks([part], place), ...returnRemarks([part], place)]
  }
  const organ: Play = (phase, _t) => [1, 2, 3, 4, 5].reduce((s, h) => s + Math.sin(2 * Math.PI * h * phase) / h, 0)
  const tune = [57, 60, 64, 62, 60, 67, 65, 64, 62, 59, 60, 57, 64, 69, 67, 60]
  const melody = (length = 1.8, how = (_i: number) => ''): HeardNote[] => tune.map((midi, i) => ({ time: i * 2, duration: length, midi, velocity: 0.8, how: how(i), piece: '' }))

  it('says that a part is flat all along, or one note of it, and by how much', () => {
    expect(said(melody(), organ, 3, () => -30)).toEqual([expect.stringMatching(/"Lead" sounds (29|30|31) cents under its notes throughout/)])
    // In bar 11 it follows the B a semitone under it, whose ringing end hides it: nothing is said of it.
    expect(said(melody(), organ, 3, (n) => (n.midi === 60 ? 35 : 0))).toEqual([expect.stringMatching(/in tune but for C4 \(3[456] cents over, bars 2, 5, 16\)/)])
    // Nobody hears it in the mix.
    expect(said(melody(), organ, 25, () => -30)).toEqual([])
  })

  it('has nothing to say about a part in tune, a chorus, vibrato, blue notes and slides, or a scale of its own', () => {
    expect(said(melody(), organ)).toEqual([])
    const chorus: Play = (phase, t, n) => [-9, 0, 9].reduce((s, c) => s + organ(phase + hzOf(n.midi!) * (2 ** (c / 1200) - 1) * t, t, n), 0) / 3
    expect(said(melody(), chorus)).toEqual([])
    expect(said(melody(), organ, 3, (_n, t) => 45 * Math.sin(2 * Math.PI * 5.5 * t))).toEqual([])
    // Bent up into the note from a whole tone below; thirds that lie between minor and major.
    expect(said(melody(1.8, (i) => (i % 3 ? '' : 'bend')), organ, 3, (n, t) => (n.how ? -200 * Math.exp(-t / 0.12) : n.midi === 60 ? 40 * Math.min(1, t / 0.6) : 0))).toEqual([])
    // A gamelan: every pitch class has a place of its own, and a twin a few Hz up that beats with it.
    const own = [0, 31, -22, 44, 12, -38, 27, 0, 35, -29, 18, -41]
    const gong: Play = (phase, t, n) => (Math.sin(2 * Math.PI * phase) + Math.sin(2 * Math.PI * (phase + 6 * t)) + 0.5 * Math.sin(2 * Math.PI * 2.76 * phase + n.midi!)) * Math.exp(-t * 1.5)
    expect(said(melody(), gong, 3, (n) => own[n.midi! % 12]!)).toEqual([])
  })

  it('counts a sound that stands out and comes back the same, not a groove and not one that changes', () => {
    const hits = (every: number, midi: (i: number) => number): HeardNote[] => Array.from({ length: Math.floor(place.seconds / every) }, (_, i) => ({ time: i * every, duration: 0.4, midi: midi(i), velocity: 0.8, how: '', piece: '' }))
    const clang: Play = (phase, t) => (Math.sin(2 * Math.PI * phase) + Math.sin(2 * Math.PI * 2.76 * phase) + Math.sin(2 * Math.PI * 5.4 * phase)) * Math.exp(-t * 9)
    expect(said(hits(4, () => 72), clang, 1)).toEqual([expect.stringMatching(/^Sounds that stand out and come back: "Lead" 8 times \(bars 1, 3, 5, 7, 9, 11, 13, 15\), the same each time\.$/)])
    expect(said(hits(0.5, () => 72), clang, 1)).toEqual([])
    expect(said(hits(4, () => 72), clang, 15)).toEqual([])
    const changing: Play = (phase, t, n) => (n.time % 8 ? clang(phase, t, n) : Math.sin(2 * Math.PI * phase * (1 + n.time / 40)) * t * 4) * Math.exp(-t * (1 + n.time / 3))
    expect(said(hits(4, (i) => 50 + ((i * 17) % 40)), changing, 1)).toEqual([])
  })
})
