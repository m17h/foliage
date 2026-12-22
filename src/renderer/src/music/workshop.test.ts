import { describe, expect, it } from 'vitest'
import { checkSteps, checkSong } from '@shared/music/check'
import { validateSong, type SongDoc } from '@shared/music/format'
import type { Made } from '@shared/music/engine/music/index'
import { fromKept, toKeep, type KeptTrack } from '@shared/music/kept'
import { SAME_SOUND_SONGS } from '@shared/music/same-sound.songs'
import { doWork, type SongWork } from '@shared/music/work'
import { helperCount } from './helpers'
import { Workshop, type WorkshopTools } from './workshop'

/** A song with a duck, so one track depends on another. */
const song = (change: (doc: SongDoc) => void = () => {}): SongDoc => {
  const parsed = validateSong(Object.values(SAME_SOUND_SONGS).find((s) => JSON.stringify(s).includes('"duck"') && !JSON.stringify(s).includes('"code"')))
  if (!parsed.ok) throw new Error(parsed.error)
  change(parsed.doc)
  return parsed.doc
}

/** Helpers that answer in their own time, and a disk. */
function shop(disk = new Map<string, KeptTrack>(), standIn: (work: SongWork) => boolean = () => false): { workshop: Workshop; made: string[]; disk: Map<string, KeptTrack> } {
  const made: string[] = []
  const tools: WorkshopTools = {
    do: async (work) => {
      made.push('name' in work ? work.name : work.kind)
      const copy = structuredClone(work)
      await new Promise((done) => setTimeout(done, made.length % 3))
      return { result: doWork(copy), ms: 1000, standIn: standIn(work) }
    },
    play: () => Promise.reject(new Error('No code here.')),
    read: async (key) => {
      const kept = disk.get(key)
      return kept ? fromKept(key, kept) : null
    },
    keep: (key, track: Made) => void disk.set(key, toKeep(track)),
  }
  return { workshop: new Workshop(tools, 2 ** 28), made, disk }
}
/** The tracks others duck under: they are made even when they are muted. */
const ducking = (doc: SongDoc): string[] => doc.tracks.flatMap((t) => (t.effects ?? []).flatMap((e) => (e.type === 'duck' ? [e.key] : [])))
const names = (doc: SongDoc): string[] => doc.tracks.filter((t) => !t.mute || ducking(doc).includes(t.name)).map((t) => t.name).sort()
const tracksOf = (doc: SongDoc, made: string[]): string[] => made.filter((name) => doc.tracks.some((t) => t.name === name)).sort()

describe('the workshop of the song worker', () => {
  it('makes only what a change concerns, and always the same song', async () => {
    const doc = song()
    const { workshop, made, disk } = shop()
    const first = await workshop.run(checkSteps(doc), true)
    expect(first.sure).toBe(true)
    expect(tracksOf(doc, made)).toEqual(names(doc))
    const plain = checkSong(doc)
    expect(first.value.report).toEqual(plain.report)
    expect(first.value.rendered.mix).toEqual(plain.rendered.mix)

    // A volume nobody ducks under, pan, the mix: no track is made, or measured, again.
    const louder = song((d) => {
      const track = d.tracks.find((t) => !ducking(doc).includes(t.name) && !t.mute)!
      track.gain = -9
      track.pan = 0.4
      d.master = { ...d.master, effects: [{ type: 'compressor', ratio: 2 }] }
    })
    made.length = 0
    const second = await workshop.run(checkSteps(louder), true)
    expect(tracksOf(doc, made)).toEqual([])
    expect(made).not.toContain('measure')
    expect(second.value.rendered.mix).toEqual(checkSong(louder).rendered.mix)

    // The project is opened again: the tracks come from disk.
    const later = shop(disk)
    const third = await later.workshop.run(checkSteps(louder), true)
    expect(tracksOf(doc, later.made)).toEqual([])
    expect(third.value.rendered.mix).toEqual(second.value.rendered.mix)
  }, 60_000)

  it('makes a track once for two that want it, and keeps nothing a stand-in played', async () => {
    const doc = song()
    const both = shop()
    await Promise.all([both.workshop.run(checkSteps(doc), true), both.workshop.run(checkSteps(doc), false)])
    expect(tracksOf(doc, both.made)).toEqual(names(doc))

    const key = ducking(doc)[0]!
    const without = shop(new Map(), (work) => work.kind === 'track' && work.name === key)
    const { sure } = await without.workshop.run(checkSteps(doc), true)
    expect(sure).toBe(false)
    without.made.length = 0
    await without.workshop.run(checkSteps(doc), true)
    // The track itself, and those that ducked under what played instead of it; the one beside it stays.
    const under = doc.tracks.filter((t) => (t.effects ?? []).some((e) => e.type === 'duck' && e.key === key)).map((t) => t.name)
    expect(tracksOf(doc, without.made)).toEqual(expect.arrayContaining([key, ...under]))
    expect(tracksOf(doc, without.made)).not.toContain('Stab')
  }, 60_000)

  it('takes a share of the machine', () => {
    expect([helperCount(2, 8), helperCount(8, 16), helperCount(32, 32), helperCount(16, 4)]).toEqual([1, 4, 6, 2])
  })
})
