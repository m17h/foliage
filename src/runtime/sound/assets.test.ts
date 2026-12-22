/** Replaced sounds: the other file is heard, playing the way the original did; and a song going from section to section. No audio device: buffers and sources are stand-ins. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { builtinSound } from '@shared/sound/library'
import { loopSpan, type SongRender } from '@shared/music/rendered'
import { SoundAssets } from './assets'
import { SongSource } from './song'

const files: Record<string, string> = {}
const response = (body: string | undefined): Response => new Response(body ?? null, { status: body === undefined ? 404 : 200 })
const buffer = { duration: 2, numberOfChannels: 1, length: 2, sampleRate: 48000 } as unknown as AudioBuffer
const context = { sampleRate: 48000, decodeAudioData: async () => buffer, createBuffer: () => ({ ...buffer, copyToChannel: () => undefined }) } as unknown as BaseAudioContext

function load(ref: string, swaps?: Record<string, unknown>) {
  for (const key of Object.keys(files)) delete files[key]
  files['assets/mine.wav'] = 'RIFF'
  files['assets/door.wav'] = 'RIFF'
  if (swaps) files['sounds/sounds.json'] = JSON.stringify({ format: 'foliage.sounds', version: 1, swaps })
  vi.stubGlobal('fetch', async (url: string) => response(files[url]))
  const warnings: string[] = []
  const assets = new SoundAssets({ url: (p) => p, context: () => context, warn: (m) => warnings.push(m) })
  return { assets, warnings, sound: assets.load(ref) }
}
afterEach(() => vi.unstubAllGlobals())

describe('replaced sounds', () => {
  it('play the new file with the volume, reach and group of the original', async () => {
    const coin = builtinSound('coin')!
    const sound = await load('builtin:coin', { 'builtin:coin': { to: 'assets/mine.wav', gain: -6, volume: 0.5 } }).sound
    expect(sound).toMatchObject({ ref: 'builtin:coin', playsFrom: 'assets/mine.wav', duration: 2 })
    expect(sound!.doc).toMatchObject({ group: coin.group, loop: coin.loop, radius: coin.radius })
    expect(sound!.doc.volume).toBeCloseTo(coin.volume * 10 ** (-6 / 20) * 0.5, 5)
  })

  it('two sounds can trade places, and a missing replacement leaves the original', async () => {
    const traded = load('assets/door.wav', { 'assets/door.wav': { to: 'assets/mine.wav' }, 'assets/mine.wav': { to: 'assets/door.wav' } })
    expect((await traded.sound)?.playsFrom).toBe('assets/mine.wav')
    const gone = load('assets/door.wav', { 'assets/door.wav': { to: 'assets/gone.wav' } })
    const sound = await gone.sound
    expect([sound?.ref, sound?.playsFrom]).toEqual(['assets/door.wav', undefined])
    expect(gone.warnings.join(' ')).toContain('assets/gone.wav')
  })
})

describe('a song that plays', () => {
  const render: SongRender = { version: 1, song: 'a.song.json', key: 'k', seconds: 8, lead: 0.25, loop: true, barSeconds: 2, sections: [{ name: 'calm', start: 0, end: 4 }, { name: 'storm', start: 4, end: 8 }], stems: [{ layer: '', file: 'a' }, { layer: 'drums', file: 'b' }], peaks: [], loudness: -16 }

  /** A clock and sources that remember what they were told. */
  function player(more: Partial<SongRender> = {}) {
    const started: { at: number; offset: number; stopped: number }[] = []
    const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime(v: number) { this.value = v }, cancelScheduledValues() {}, setTargetAtTime() {} })
    const ctx = {
      currentTime: 0,
      createGain: () => ({ gain: param(), connect() {}, disconnect() {} }),
      createBufferSource: () => {
        const entry = { at: 0, offset: 0, stopped: Infinity }
        return { playbackRate: param(), connect() {}, disconnect() {}, start(at: number, offset: number) { Object.assign(entry, { at, offset }); started.push(entry) }, stop(at = ctx.currentTime) { entry.stopped = Math.min(entry.stopped, at) } }
      },
    }
    const song = new SongSource(ctx as unknown as BaseAudioContext, { render: { ...render, ...more }, buffers: [buffer, buffer], layers: { drums: 0 } }, {} as AudioNode, true)
    return { ctx, song, started }
  }

  it('moves at the next bar line, stays in the section, and goes on after it', () => {
    const { ctx, song, started } = player()
    song.start(0, 0, 1)
    ctx.currentTime = 1
    expect(song.goTo('Storm')).toBe(true)
    // Both stems hand over together at the bar line, 2 s in.
    expect(started.slice(0, 2).every((s) => Math.abs(s.stopped - 2.01) < 1e-6)).toBe(true)
    ctx.currentTime = 3
    song.update()
    expect([song.section, song.position]).toEqual(['storm', 5])
    // Its next round starts where the section ends.
    ctx.currentTime = 5
    song.update()
    ctx.currentTime = 6.5
    song.update()
    expect(song.position).toBeCloseTo(4.5)
    expect(song.goTo('chorus')).toBe(false)
    song.goTo(null)
    ctx.currentTime = 9
    song.update()
    expect(song.section).toBeNull()
  })

  it('plays an intro once and goes round after it', () => {
    const { ctx, song } = player({ intro: 4, again: 1 })
    song.start(0, 0, 1)
    ctx.currentTime = 3
    expect(song.position).toBe(3)
    ctx.currentTime = 9
    expect(song.position).toBe(5)
    ctx.currentTime = 13
    expect(song.position).toBe(5)
    // In its audio the loop starts a little later, where the end no longer rings.
    expect(loopSpan({ ...render, intro: 4, again: 1 })).toEqual({ start: 5.25, end: 9.25 })
  })

  it('raises a layer by name, in any case', () => {
    const { song } = player()
    song.start(0, 0, 1)
    expect([song.setLayer('Drums', 1, 0.5), song.setLayer('choir', 1, 0.5)]).toEqual([true, false])
  })
})
