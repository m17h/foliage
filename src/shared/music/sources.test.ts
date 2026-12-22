/** Who recorded what, and what that asks of a game. */
import { describe, expect, it } from 'vitest'
// @ts-expect-error a plain script without types
import { REPOS, SETS } from '../../../scripts/music-samples/sources.mjs'
import { instrumentList, validateSong, type SongDoc } from './format'
import { musicReference } from './guide'
import { realInstrumentsReference } from './real-instruments'
import { recordingNames } from './recorded'
import { creditFree, creditProblems, creditsText, instrumentSources, needsCredit, RECORDING_SOURCES, songSources, SOUND_SOURCES, withoutCredited } from './sources'

const song = (instrument: string, code?: string): SongDoc => {
  const parsed = validateSong({
    format: 'foliage.song', version: 1, name: 'Low sun', tempo: 120, loop: true, sections: [{ name: 'a', bars: 1 }],
    ...(code ? { instruments: { [instrument]: { type: 'code', code, play: 'x', pieces: ['snare'] } } } : {}),
    tracks: [{ name: 'Drums', instrument, parts: [{ in: 'a', kind: 'steps', rows: { snare: '....x...' } }] }],
  })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

describe('sources', () => {
  it('names the source of every recording, the one its files were taken from', () => {
    expect(Object.keys(RECORDING_SOURCES).sort()).toEqual([...recordingNames()].sort())
    for (const [set, { zones }] of Object.entries(SETS as Record<string, { zones: { repo: string }[] }>)) {
      const repos = new Set(zones.map((z) => (REPOS as Record<string, string>)[z.repo]!.split('/').slice(0, 2).join('/')))
      expect(new Set(RECORDING_SOURCES[set]!.map((id) => SOUND_SOURCES.find((s) => s.id === id)!.url.replace('https://github.com/', ''))), set).toEqual(repos)
    }
  })

  it('knows what a song plays, also in its code', () => {
    expect(songSources(song('rock-drum-kit')).sources.map((s) => s.id)).toEqual(['muldjord'])
    expect(songSources(song('acoustic-drum-kit')).sources.map((s) => s.id)).toEqual(['vcsl'])
    const own = songSources(song('mine', `export function x(audio) { return () => { audio.sample('rock-kit/snare'); audio.sample('sounds/clank.wav') } }`))
    expect(own).toMatchObject({ sources: [{ id: 'muldjord' }], files: ['sounds/clank.wav'] })
    expect(songSources(song('mine', 'export function x() {}'))).toEqual({ sources: [], files: [] })
  })

  it('writes a credits file with the words that are asked for, and none for a game without recordings', () => {
    const songs = ['rock-drum-kit', 'garage-drum-kit'].map((kit) => ({ name: `Song with ${kit}`, sources: songSources(song(kit)).sources }))
    const text = creditsText('Night Run', songs)!
    expect(text).toContain('Night Run')
    expect(text).toContain('Drum samples provided by DrumGizmo.org.')
    expect(text).toContain('https://creativecommons.org/licenses/by/4.0/')
    expect(text.indexOf('DrumGizmo')).toBeLessThan(text.indexOf('Karoryfer'))
    expect(creditsText('Night Run', songs.slice(1))).not.toMatch(/Keep this file|DrumGizmo/)
    expect(creditsText('Night Run', [{ name: 'Beeps', sources: [] }])).toBeNull()
  })

  it('leaves out what needs a credit when only the others are wanted, and says what to take instead', () => {
    expect(instrumentList().filter((i) => needsCredit(i.id)).map((i) => i.id)).toEqual(['rock-drum-kit'])
    expect(creditFree('rock-drum-kit')[0]).toBe('garage-drum-kit')
    expect(creditProblems(song('garage-drum-kit'))).toEqual([])
    expect(creditProblems(song('rock-drum-kit')).join()).toMatch(/Track "Drums" plays rock-drum-kit.*garage-drum-kit/)
    expect(creditProblems(song('mine', `export function x(audio) { return () => audio.sample('rock-kit/snare') }`)).join()).toMatch(/recording rock-kit.*garage-kit/)
    const guide = musicReference() + realInstrumentsReference()
    expect(guide).toContain('- rock-drum-kit:')
    expect(withoutCredited(guide)).not.toContain('- rock-drum-kit:')
    expect(withoutCredited(guide)).toContain('- garage-drum-kit:')
    expect(instrumentSources('clean-guitar').sources[0]!.credit).toBeNull()
  })
})
