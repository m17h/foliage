import { afterEach, describe, expect, it, vi } from 'vitest'
import { Music } from 'lucide-react'
import type { AgentTag } from '@shared/agent-tags'
import { openTag, refreshTags, registerTagKind, renamedTo, tagIcon, tagState, tagWord, type TagLook } from './registry'

let look: () => TagLook | Promise<TagLook>
const open = vi.fn()
registerTagKind<{ path: string }>({ kind: 'song', word: ({ path }) => (path ? 'Song' : 'Music'), icon: Music, look: () => look(), open })
const song: AgentTag = { id: 'a', label: 'Theme', kind: 'song', ref: { path: 'music/theme.json' }, facts: { name: 'Theme', bpm: 90, whenTagged: 'playing' } }
const refreshed = async (tag = song, inView = true) => (await refreshTags([tag], inView))[0]!.facts

describe('a kind of thing that can be tagged', () => {
  afterEach(() => vi.useRealTimers())

  it('is told as it is now, with what was seen when it was tagged', async () => {
    look = () => ({ now: 'here', name: 'Theme', facts: { name: 'Theme', bpm: 120 } })
    expect(await refreshed()).toEqual({ name: 'Theme', bpm: 120, whenTagged: 'playing' })
  })

  it('says when it was renamed or deleted since', async () => {
    look = () => ({ now: 'here', name: 'Boss', facts: { name: 'Boss' } })
    expect(await refreshed()).toMatchObject({ name: 'Boss', renamedFrom: 'Theme' })
    look = () => ({ now: 'gone', why: 'The file was deleted.' })
    expect((await refreshed()).gone).toMatch(/^The file was deleted\. .*when the user tagged it/)
  })

  it('goes with what was noted when it cannot be looked at: another copy of the game, an error, a hang', async () => {
    look = () => { throw new Error('no') }
    expect(await refreshed()).toMatchObject({ bpm: 90, noted: 'when the user tagged it' })
    look = () => ({ now: 'here', name: 'x', facts: { bpm: 1 } })
    expect(await refreshed(song, false)).toMatchObject({ bpm: 90, noted: 'when the user tagged it' })
    vi.useFakeTimers()
    look = () => new Promise(() => undefined)
    const waiting = refreshed()
    await vi.advanceTimersByTimeAsync(5000)
    expect(await waiting).toMatchObject({ bpm: 90, noted: 'when the user tagged it' })
  })

  it('has its word and icon, and opens; an unknown kind (a newer version made it) still shows', () => {
    expect(tagWord(song)).toBe('Song')
    expect(tagIcon(song)).toBe(Music)
    openTag(song)
    expect(open).toHaveBeenCalledWith(song.ref)
    const strange = { ...song, kind: 'hologram' }
    expect(tagWord(strange)).toBe('Tag')
    expect(tagState(strange)).toEqual({ now: 'here' })
    expect(() => openTag(strange)).not.toThrow()
    expect(renamedTo(song, { now: 'here', name: 'Boss' })).toBe('Boss')
    expect(renamedTo(song, { now: 'here', name: 'Theme' })).toBeNull()
  })
})
