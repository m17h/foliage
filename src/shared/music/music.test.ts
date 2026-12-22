/**
 * Songs: the format explains mistakes, sections and layers land where they should, a loop is
 * seamless, stems add up to the mix, and the checks find what is audibly wrong.
 */
import { describe, expect, it } from 'vitest'
import { checkNotes, checkSong, describeSong, isFault } from './check'
import { compileSong, songLength, transposeKey } from './compile'
import { changeSong, changeSongByHand, keepHand, songText, songValue } from './edit'
import { instrumentList, parseSong, validateSong, type SongDoc, type SongDocInput } from './format'
import { musicReference } from './guide'
import { oggOpus, opusHead } from './ogg'
import { RecentTracks, renderSong } from './render'
import { isSongRender, songAudioKey, songRenderId, SONG_CACHE_FILE } from './rendered'

const song = (change: Partial<SongDocInput> = {}): SongDocInput => ({
  format: 'foliage.song',
  version: 1,
  name: 'Two sections and a storm',
  tempo: 120,
  key: 'A minor',
  sections: [{ name: 'calm', bars: 1 }, { name: 'storm', bars: 1 }],
  layers: [{ name: 'drums', on: false }],
  tracks: [
    { name: 'Tune', instrument: 'soft-pluck', parts: [{ in: 'calm', kind: 'melody', notes: 'A4:1:0.6 C5:1:0.9 E5:2:0.7' }] },
    { name: 'Low', instrument: 'round-synth-bass', parts: [{ kind: 'chords', progression: 'Am F G Am', style: 'root', octave: 2, repeat: 'fill' }] },
    { name: 'Beat', instrument: 'standard-kit', layer: 'drums', parts: [{ in: 'storm', kind: 'steps', rows: { kick: 'x...x...x...x...' } }] },
  ],
  ...change,
})
const doc = (change: Partial<SongDocInput> = {}): SongDoc => {
  const r = validateSong(song(change))
  if (!r.ok) throw new Error(r.error)
  return r.doc
}
const errorOf = (change: Record<string, unknown>): string => {
  const r = validateSong({ ...song(), ...change })
  return r.ok ? '' : r.error
}

describe('the song format', () => {
  it('names the place of a mistake and what is allowed there', () => {
    const [tune, ...rest] = song().tracks
    expect(errorOf({ tracks: [{ ...tune, instrument: 'electric-piano' }, ...rest] })).toMatch(/tracks\.0 \(Tune\).*fm-electric-piano/)
    expect(errorOf({ tracks: [{ ...tune, parts: [{ in: 'bridge', kind: 'melody', notes: 'A4:1' }] }, ...rest] })).toMatch(/no section "bridge" \(sections: "calm", "storm"\)/)
    expect(errorOf({ layers: [] })).toMatch(/layer "drums" is not in the song's "layers"/)
    expect(errorOf({ key: 'H major' })).toMatch(/is not a key/)
    expect(errorOf({ order: ['calm', 'end'] })).toMatch(/no section "end"/)
    expect(errorOf({ tracks: [{ ...tune, sends: { cave: -6 } }, ...rest] })).toMatch(/no bus "cave".*"hall"/)
    expect(errorOf({ tracks: [{ ...tune, parts: [{ notes: 'A4:1' }] }] })).toMatch(/kind.*melody/)
    expect(parseSong('{').ok).toBe(false)
  })

  it('reads a song with unknown fields and says they are ignored', () => {
    const r = validateSong({ ...song(), mood: 'sad' })
    expect(r.ok && r.warnings[0]).toMatch(/ignored: mood/)
  })

  it('has a plain name and a heading for every instrument', () => {
    for (const i of instrumentList()) {
      expect(i.label).toMatch(/^[A-Z0-9]/)
      expect(i.category).not.toBe('Other')
    }
  })
})

describe('sections', () => {
  it('play in order, repeat, and leave when turned off; parts stop where their section does', () => {
    const { spec, sections } = compileSong(doc({ order: ['calm', 'storm', 'calm'] }))
    expect(sections.map((s) => [s.name, s.startBar])).toEqual([['calm', 0], ['storm', 1], ['calm', 2]])
    expect(spec.tracks[0]!.parts.map((p) => [p.bar, p.until])).toEqual([[1, 2], [3, 4]])
    expect(songLength(doc({ sections: [{ name: 'calm', bars: 1 }, { name: 'storm', bars: 1, on: false }] })).bars).toBe(1)
    expect(errorOf({ sections: [{ name: 'calm', bars: 1, on: false }, { name: 'storm', bars: 1, on: false }] })).toMatch(/at least one/)
  })

  it('refuses a song that would take minutes to render', () => {
    expect(() => compileSong(doc({ tempo: 40, sections: [{ name: 'calm', bars: 100 }, { name: 'storm', bars: 1 }] }))).toThrow(/360 s is the most/)
  })

  it('transposes the notes and the key together', () => {
    expect(transposeKey('A minor', 3)).toBe('C minor')
    expect(transposeKey('Bb major', -1)).toBe('A major')
    expect(compileSong(doc({ transpose: 3 })).spec.key).toBe('C minor')
  })
})

describe('rendering', () => {
  const rendered = renderSong(doc(), { sampleRate: 24000 })

  it('gives one stem per layer that adds up to the mix, at the target loudness without clipping', () => {
    expect(rendered.stems.map((s) => s.layer)).toEqual(['', 'drums'])
    const n = 24000 * 4
    expect(rendered.mix.L.length).toBe(n)
    let difference = 0
    let peak = 0
    for (let i = 0; i < n; i++) {
      difference = Math.max(difference, Math.abs(rendered.stems[0]!.audio.L[i]! + rendered.stems[1]!.audio.L[i]! - rendered.mix.L[i]!))
      peak = Math.max(peak, Math.abs(rendered.mix.L[i]!))
    }
    expect(difference).toBeLessThan(0.02)
    expect(peak).toBeLessThan(1)
  })

  it('is the same every time, with and without cached tracks', () => {
    const tracks = new RecentTracks()
    renderSong(doc(), { sampleRate: 24000, tracks })
    const again = renderSong(doc(), { sampleRate: 24000, tracks })
    expect(Buffer.from(again.mix.L.buffer).equals(Buffer.from(rendered.mix.L.buffer))).toBe(true)
  })
})

it('a song that plays once ends when it is no longer heard', () => {
  const { mix, stems } = renderSong(doc({ loop: false, bars: 8, sections: undefined, layers: undefined, tracks: [{ name: 'Tune', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes: 'A4:1 C5:1' }] }] }), { sampleRate: 24000 })
  expect(mix.L.length).toBeLessThan(24000 * 8)
  expect(mix.L.length).toBeGreaterThan(24000)
  expect(stems[0]!.audio.L.length).toBe(mix.L.length)
})

describe('checking a song', () => {
  const codes = (change: Partial<SongDocInput>): string[] => checkNotes(doc(change)).map((f) => f.code)
  const melody = (notes: string): SongDocInput['tracks'][number] => ({ name: 'Tune', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes }] })

  it('hears notes a semitone apart, but not the ones a chord holds itself', () => {
    const chords = { name: 'Pad', instrument: 'warm-analog-pad', parts: [{ kind: 'chords' as const, progression: 'Cmaj7' }] }
    const base = { sections: undefined, layers: undefined, bars: 1, key: 'C major' }
    expect(codes({ ...base, tracks: [chords, { name: 'Tune', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes: 'F5:4 ' }] }, { name: 'Wrong', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes: 'F#5:4' }] }] })).toContain('clash')
    expect(codes({ ...base, tracks: [chords, { name: 'Tune', instrument: 'soft-pluck', parts: [{ kind: 'melody', notes: 'B4:4' }] }] })).not.toContain('clash')
  })

  it('finds bars that never change, melodies without shape and notes that are all as loud', () => {
    const flat = codes({ sections: undefined, layers: undefined, tracks: [melody(Array.from({ length: 8 }, () => 'C5:1 D5:1 C5:1 D5:1').join(' '))] })
    expect(flat).toEqual(expect.arrayContaining(['monotony', 'flat-melody', 'flat-dynamics', 'no-breath']))
  })

  it('says in words how loud, balanced and long it is', () => {
    const { rendered, report } = checkSong(doc())
    const text = describeSong(doc(), rendered, report, 'music/a.song.json')
    expect(text).toMatch(/120 BPM, A minor, 4\/4, 2 bars, 4\.0 s, loops/)
    expect(text).toMatch(/drums \(off at the start\)/)
    expect(text).toMatch(/- Tune: soft-pluck, -?[\d.]+ LU, 3 notes, A4 to E5/)
    expect(report.barLoudness).toHaveLength(2)
  })
})

describe('changing a song by place', () => {
  const written = song() as unknown as Record<string, unknown>

  it('finds things by name or number, adds with + and removes with null', () => {
    const next = changeSong(written, [{ at: 'tracks/tune/gain', to: -3 }, { at: 'tracks/2/pan', to: 0.2 }, { at: 'sections/+', to: { name: 'end', bars: 2 } }, { at: 'tracks/Beat', to: null }]) as unknown as SongDocInput
    expect(next.tracks.map((t) => [t.name, t.gain ?? t.pan])).toEqual([['Tune', -3], ['Low', 0.2]])
    expect(next.sections!.at(-1)).toEqual({ name: 'end', bars: 2 })
    expect(written).toEqual(song())
  })

  it('says what there is when the place is wrong', () => {
    expect(() => changeSong(written, [{ at: 'tracks/Violin/gain', to: 0 }])).toThrow(/no "Violin" here \(there is: Tune, Low, Beat\)/)
  })

  it('renaming a section or layer keeps the parts that play in it', () => {
    const next = changeSong(written, [{ at: 'sections/storm/name', to: 'battle' }, { at: 'layers/drums/name', to: 'war' }])
    expect(songValue(next, 'tracks/Beat/parts/1/in')).toBe('battle')
    expect(songValue(next, 'tracks/Beat/layer')).toBe('war')
    expect(validateSong(next).ok).toBe(true)
  })

  it('keeps what the person set by hand when the agent writes the song again', () => {
    const mine = changeSongByHand(written, [{ at: 'tempo', to: 96 }, { at: 'tracks/Low/gain', to: -7 }, { at: 'tracks/Beat/mute', to: true }])
    expect(mine.hand).toEqual(['tempo', 'tracks/Low/gain', 'tracks/Beat/mute'])
    const { song: next, kept, lost } = keepHand(mine, song({ tempo: 140, tracks: song().tracks.slice(0, 2) }) as unknown as Record<string, unknown>)
    expect(next.tempo).toBe(96)
    expect(songValue(next, 'tracks/Low/gain')).toBe(-7)
    expect(kept).toEqual(['tempo', 'tracks/Low/gain'])
    expect(lost).toEqual(['tracks/Beat/mute'])
    // A renamed track takes its hand settings along.
    expect(changeSongByHand(mine, [{ at: 'tracks/Low/name', to: 'Sub' }]).hand).toContain('tracks/Sub/gain')
  })

  it('writes readable JSON that reads back the same', () => {
    expect(JSON.parse(songText(written))).toEqual(written)
    expect(songText(written)).toContain('"name": "Two sections and a storm"')
  })
})

describe('rendered songs', () => {
  it('are out of date when the sound changes, not when the name, the volume or a layer does', () => {
    const key = songAudioKey(song())
    expect(songAudioKey(song({ name: 'Other', volume: 0.3, description: 'x', layers: [{ name: 'drums', on: true }], hand: ['tempo'] }))).toBe(key)
    expect(songAudioKey(song({ tempo: 121 }))).not.toBe(key)
  })

  it('get cache names of their own, safe on every disk', () => {
    expect(songRenderId('music/Ünïcode & co.song.json')).toMatch(/^[a-z0-9-]+$/)
    expect(songRenderId('music/a.song.json')).not.toBe(songRenderId('other/a.song.json'))
    expect(SONG_CACHE_FILE.test(`${songRenderId('music/a.song.json')}.json`)).toBe(true)
    expect(SONG_CACHE_FILE.test('../secret.json')).toBe(false)
    expect(isSongRender({ key: 'a', seconds: 1, sections: [], stems: [{ layer: '', file: '../../x.ogg' }] })).toBe(false)
  })

  it('are written as Ogg pages a decoder accepts', () => {
    const packets = Array.from({ length: 120 }, (_, i) => ({ data: new Uint8Array(300).fill(i), samples: 960 }))
    const file = Buffer.from(oggOpus(packets, opusHead(2, 312), 120 * 960 - 400))
    const pages: { flags: number; granule: number }[] = []
    let at = 0
    while (at < file.length) {
      expect(file.toString('latin1', at, at + 4)).toBe('OggS')
      const segments = file[at + 26]!
      let size = 27 + segments
      for (let i = 0; i < segments; i++) size += file[at + 27 + i]!
      pages.push({ flags: file[at + 5]!, granule: Number(file.readBigInt64LE(at + 6)) })
      at += size
    }
    expect(at).toBe(file.length)
    expect(file.includes('OpusHead')).toBe(true)
    expect(pages[0]!.flags).toBe(2)
    expect(pages.at(-1)!.flags & 4).toBe(4)
  })
})

describe('swapping a drum kit', () => {
  it('plays each row on the closest piece of the new kit, and leaves the song as written', () => {
    const [tune, low, beat] = song().tracks
    const rows = { taiko: 'X...', 'bass-drum': '..x.', woodblock: '.x.x' }
    const swapped = doc({ tracks: [tune!, low!, { ...beat!, instrument: 'lofi-kit', parts: [{ in: 'storm', kind: 'steps', rows, repeat: 'fill' }] }] })
    const parts = compileSong(swapped).spec.tracks[2]!.parts as { rows: Record<string, string> }[]
    expect(parts.map((p) => p.rows)).toEqual([{ kick: 'X...', rim: '.x.x' }, { kick: '..x.' }])
    expect(() => renderSong(swapped)).not.toThrow()
  })
})

describe('what the agent is told', () => {
  it('notices a row of one step, which hits on every step', () => {
    const slip = (crash: string) => checkNotes(doc({ tracks: [{ name: 'Beat', instrument: 'standard-kit', parts: [{ kind: 'steps', rows: { kick: crash } }] }] })).filter((f) => f.code === 'every-step')
    expect(slip('X')[0]?.message).toContain('"Beat" part 1 kick "X"')
    expect(slip('X...............')).toEqual([])
  })

  it('shows an example song that is valid, has no faults and is read back as written', () => {
    const { path, song: example } = JSON.parse(musicReference().split('```json')[1]!.split('```')[0]!) as { path: string; song: Record<string, unknown> }
    const checked = validateSong({ format: 'foliage.song', version: 1, ...example })
    if (!checked.ok) throw new Error(checked.error)
    expect(checked.warnings).toEqual([])
    const { report, rendered } = checkSong(checked.doc)
    expect(report.findings.filter(isFault)).toEqual([])
    const told = describeSong(checked.doc, rendered, report, path)
    for (const line of ['- street, bars 3 to 6', '- depot to street:', '- river to street (going round):', 'Brushes breaks the pattern']) expect(told).toContain(line)
    // A layer that is off is not part of how the song sounds when it starts.
    expect(report.waiting).toEqual(['late'])
    // Quiet checks are not praise.
    expect(told).toContain('says nothing about whether it is good')
  })
})
