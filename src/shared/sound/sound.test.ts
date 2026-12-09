import { describe, expect, it } from 'vitest'
import { parseSound, soundRef, SoundComponentSchema, validateSound } from './format'
import { BUILTIN_SOUND_IDS, BUILTIN_SOUNDS, builtinSound, EFFECT_SOUNDS, footstepSound, surfaceFromName, SURFACES } from './library'
import { hashText, normalize, renderSound, renderVariants, rng, ONE_SHOT_LEVEL, LOOP_LEVEL, PEAK_LEVEL } from './synth'
import { analyzeSound, fft } from './analysis'
import { AMBIENCES, autoAmbience, sceneAmbience, sceneSound, weatherSounds } from './scene'
import { BUILTIN_EFFECT_IDS, builtinEffect, builtinEffectSource } from '../effects/library'
import { validateScene, type Environment } from '../scene'

const SR = 22050

describe('sound files', () => {
  it('reads a recipe and fills in what it leaves out', () => {
    const r = parseSound(JSON.stringify({ format: 'foliage.sound', name: 'Blip', length: 0.2, layers: [{ source: { type: 'tone', pitch: 880 } }] }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.doc.group).toBe('effects')
    expect(r.doc.loop).toBe(false)
    expect(r.doc.layers![0]!.gain).toBe(1)
    expect(r.doc.variation.variants).toBe(1)
  })

  it('answers a wrong file with the field and what is allowed', () => {
    const bad = validateSound({ name: 'X', layers: [{ source: { type: 'laser' } }] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toContain('layers.0.source')
    const extra = validateSound({ name: 'X', layers: [{ source: { type: 'noise' }, volum: 1 }] })
    expect(!extra.ok && extra.error).toContain('unknown field volum')
    const neither = validateSound({ name: 'X' })
    expect(!neither.ok && neither.error).toContain('"layers"')
    const both = validateSound({ name: 'X', layers: [{ source: { type: 'noise' } }], files: ['a.wav'] })
    expect(both.ok).toBe(false)
    const notAudio = validateSound({ name: 'X', files: ['a.png'] })
    expect(!notAudio.ok && notAudio.error).toContain('not an audio file')
    expect(parseSound('{').ok).toBe(false)
  })

  it('warns about layers that are never heard', () => {
    const r = validateSound({ name: 'X', length: 0.5, layers: [{ start: 1, source: { type: 'noise' } }] })
    expect(r.ok && r.warnings[0]).toContain('never heard')
  })

  it('names sounds the short way in code', () => {
    expect(soundRef('coin')).toBe('builtin:coin')
    expect(soundRef('builtin:coin')).toBe('builtin:coin')
    expect(soundRef('assets/sfx/jump.wav')).toBe('assets/sfx/jump.wav')
    expect(soundRef('zap.sound.json')).toBe('zap.sound.json')
    expect(() => soundRef('')).toThrow()
  })

  it('has a sound component that needs only its sound', () => {
    const c = SoundComponentSchema.parse({ sound: 'builtin:fire' })
    expect(c).toMatchObject({ volume: 1, autoplay: true, spatial: true, pitch: 1, muffle: true })
    expect(c.loop).toBeUndefined()
    const scene = validateScene({ entities: [{ id: 'a', components: { sound: { sound: 'builtin:fire' } } }], environment: { sound: {} } })
    expect(scene.ok).toBe(true)
  })
})

describe('the built-in library', () => {
  it('parses every recipe, with ids that are unique', () => {
    expect(new Set(BUILTIN_SOUND_IDS).size).toBe(BUILTIN_SOUND_IDS.length)
    expect(BUILTIN_SOUND_IDS.length).toBeGreaterThan(60)
    for (const id of BUILTIN_SOUND_IDS) {
      const doc = builtinSound(id)
      expect(doc, id).not.toBeNull()
      const { id: _id, ...fields } = BUILTIN_SOUNDS.find((s) => s.id === id)!
      const v = validateSound(fields)
      expect(v.ok && v.warnings, id).toEqual([])
    }
  })

  it('has a footstep for every surface and sounds for effects and ambiences', () => {
    for (const s of SURFACES) expect(builtinSound(footstepSound(s).slice(8)), s).not.toBeNull()
    for (const [effect, sound] of Object.entries(EFFECT_SOUNDS)) {
      expect(BUILTIN_EFFECT_IDS, effect).toContain(effect)
      expect(builtinSound(sound.slice(8)), sound).not.toBeNull()
    }
    for (const a of Object.values(AMBIENCES)) for (const s of [...a.beds, ...a.spots]) expect(builtinSound(s.sound.slice(8)), s.sound).not.toBeNull()
  })

  it('a copy of a built-in carries its sound; the first built-ins that were silent stay silent', () => {
    for (const id of BUILTIN_EFFECT_IDS) {
      expect(builtinEffectSource(id)!.sound, id).toBe(EFFECT_SOUNDS[id])
      expect(builtinEffect(id)!.sound, id).toBe(EFFECT_SOUNDS[id])
    }
    // Games made with these sound as they did.
    for (const id of ['footstep-dust', 'dust-puff', 'fireflies', 'falling-leaves', 'pollen', 'snow-puff', 'smoke-column', 'chimney-smoke']) expect(EFFECT_SOUNDS[id], id).toBeUndefined()
    // The game's moments have one.
    for (const id of ['hit', 'hurt', 'coin-pickup', 'level-up', 'explosion-big', 'lightning', 'laser', 'defeat-puff']) expect(EFFECT_SOUNDS[id], id).toBeTruthy()
  })

  it('recognizes surfaces from names', () => {
    expect(surfaceFromName('builtin:wood-planks')).toBe('wood')
    expect(surfaceFromName('Mossy stone')).toBe('stone')
    expect(surfaceFromName('grass')).toBe('grass')
    expect(surfaceFromName('beach sand')).toBe('sand')
    expect(surfaceFromName('dirt path')).toBe('dirt')
    expect(surfaceFromName('Steel grate')).toBe('metal')
    expect(surfaceFromName('Platform')).toBeNull()
  })
})

describe('the synthesizer', () => {
  const coin = builtinSound('coin')!

  it('renders the same samples for the same seed, other samples for another', () => {
    const a = renderSound(coin, { sampleRate: SR, seed: 5 })
    const b = renderSound(coin, { sampleRate: SR, seed: 5 })
    expect(a.channels[0]!.length).toBe(Math.round(coin.length * SR))
    expect(Array.from(a.channels[0]!.slice(0, 2000))).toEqual(Array.from(b.channels[0]!.slice(0, 2000)))
    const step = builtinSound('footstep-grass')!
    const v = renderVariants(step, SR)
    expect(v.length).toBe(step.variation.variants)
    expect(Array.from(v[0]!.channels[0]!.slice(0, 500))).not.toEqual(Array.from(v[1]!.channels[0]!.slice(0, 500)))
  })

  it('levels one-shots by their loudest 50 ms and never passes -1 dBFS', () => {
    for (const id of ['coin', 'hit', 'explosion', 'footstep-stone', 'ui-click']) {
      const r = renderSound(builtinSound(id)!, { sampleRate: SR })
      const c = r.channels[0]!
      let peak = 0
      for (const x of c) peak = Math.max(peak, Math.abs(x))
      expect(peak, id).toBeLessThanOrEqual(PEAK_LEVEL + 1e-4)
      // Loudest 50 ms window at the target, unless the peak limit held it lower.
      const win = Math.round(SR * 0.05)
      let best = 0
      for (let i = 0; i + win <= c.length; i += Math.max(1, win >> 2)) {
        let e = 0
        for (let k = i; k < i + win; k++) e += c[k]! * c[k]!
        best = Math.max(best, Math.sqrt(e / win))
      }
      expect(best, id).toBeLessThanOrEqual(ONE_SHOT_LEVEL * 1.05)
      expect(peak >= PEAK_LEVEL - 0.01 || best > ONE_SHOT_LEVEL * 0.8, id).toBe(true)
    }
  })

  it('makes loops that repeat without a seam', () => {
    for (const id of ['wind', 'fire', 'rain-light', 'stream', 'crickets']) {
      const doc = builtinSound(id)!
      const r = renderSound(doc, { sampleRate: SR })
      expect(r.loop).toBe(true)
      const a = analyzeSound(r.channels, SR, { loop: true })
      expect(a.seam!, id).toBeLessThan(2)
      expect(a.rmsDb, id).toBeLessThan(-14)
      if (doc.stereo) expect(r.channels.length, id).toBe(2)
    }
  })

  it('normalizes loops by their average', () => {
    const channels = [new Float32Array(1000).map((_, i) => Math.sin(i / 3) * 0.01)]
    normalize(channels, true)
    let s = 0
    for (const x of channels[0]!) s += x * x
    expect(Math.sqrt(s / 1000)).toBeCloseTo(LOOP_LEVEL, 2)
  })

  it('has a seeded random source and stable name hashes', () => {
    const r = rng(1)
    const first = [r(), r(), r()]
    const again = rng(1)
    expect([again(), again(), again()]).toEqual(first)
    expect(first.every((v) => v >= 0 && v < 1)).toBe(true)
    expect(hashText('Coin')).toBe(hashText('Coin'))
    expect(hashText('Coin')).not.toBe(hashText('coin'))
  })
})

describe('measuring a sound', () => {
  it('finds the pitch of a tone and the brightness of noise', () => {
    const tone = new Float32Array(SR).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / SR) * 0.5)
    const a = analyzeSound([tone], SR)
    expect(a.pitch).toBeGreaterThan(430)
    expect(a.pitch).toBeLessThan(450)
    expect(a.pitchClarity).toBeGreaterThan(0.9)
    const r = rng(3)
    const noise = new Float32Array(SR).map(() => r() * 2 - 1)
    const n = analyzeSound([noise], SR)
    expect(n.pitch).toBeNull()
    expect(n.brightness).toBeGreaterThan(4000)
  })

  it('does a correct FFT', () => {
    const re = new Float32Array(64).map((_, i) => Math.cos((2 * Math.PI * 4 * i) / 64))
    const im = new Float32Array(64)
    fft(re, im)
    expect(Math.abs(re[4]!)).toBeCloseTo(32, 3)
    expect(Math.abs(re[5]!)).toBeLessThan(1e-3)
  })
})

describe('scene sound', () => {
  const env = (extra: Partial<Environment> = {}): Environment => ({ background: '#000000', ambientColor: '#ffffff', ambientIntensity: 0.3, ...extra })

  it('stays silent in scenes without sound settings', () => {
    expect(sceneSound(env())).toBeNull()
    expect(sceneAmbience(env({ sky: { timeOfDay: 12 } as never }), { mode: '3d', terrain: true, trees: true })).toBeNull()
    expect(sceneSound(env({ sound: {} as never }))?.automatic).toBe(true)
  })

  it('picks the ambience from weather, time of day and place', () => {
    const ctx = { mode: '3d' as const, terrain: true, trees: false }
    expect(autoAmbience(env({ weather: { kind: 'heavy-rain', amount: 1, wind: 0.6, windDirection: 0, wet: true } }), ctx)).toBe('storm')
    expect(autoAmbience(env({ weather: { kind: 'rain', amount: 1, wind: 0.2, windDirection: 0, wet: true } }), ctx)).toBe('rain')
    expect(autoAmbience(env({ mood: 'night' }), ctx)).toBe('night')
    expect(autoAmbience(env({ sky: { timeOfDay: 23 } as never }), ctx)).toBe('night')
    expect(autoAmbience(env(), ctx)).toBe('meadow')
    expect(autoAmbience(env(), { ...ctx, trees: true })).toBe('forest')
    // An empty world with only a sky (a new project) stays silent.
    expect(autoAmbience(env({ sky: { timeOfDay: 12 } as never }), { ...ctx, terrain: false })).toBeNull()
    expect(autoAmbience(env({ mood: 'night' }), { ...ctx, terrain: false })).toBeNull()
    expect(autoAmbience(env(), { mode: '2d', terrain: false, trees: false })).toBeNull()
  })

  it('makes weather sounds as strong as the weather', () => {
    const light = weatherSounds(env({ weather: { kind: 'rain', amount: 0.2, wind: 0.1, windDirection: 0, wet: true } }))
    const heavy = weatherSounds(env({ weather: { kind: 'rain', amount: 1, wind: 0.1, windDirection: 0, wet: true } }))
    expect(light[0]!.sound).toBe('builtin:rain-light')
    expect(heavy[0]!.volume).toBeGreaterThan(light[0]!.volume)
    expect(weatherSounds(env({ weather: { kind: 'none', amount: 0, wind: 0.9, windDirection: 0, wet: true } }))[0]!.sound).toBe('builtin:wind')
    expect(weatherSounds(env())).toEqual([])
  })
})

describe('grains, friction and formants', () => {
  const render = (layers: unknown[], length = 0.5) => {
    const r = validateSound({ name: 'T', length, layers })
    if (!r.ok) throw new Error(r.error)
    return renderSound(r.doc, { sampleRate: SR, seed: 9 })
  }

  it('makes crunch from grains: noise-like and dense', () => {
    const r = render([{ source: { type: 'grains', rate: 2500, length: [0.001, 0.003] } }])
    const a = analyzeSound(r.channels, SR)
    expect(a.pitchClarity).toBeLessThan(0.5)
    expect(a.onsetsPerSecond).toBeGreaterThan(20)
  })

  it('makes a creak from stick-slip: a pulse train at about the slip rate, not a steady tone', () => {
    const r = render([{ source: { type: 'friction', material: 'wood', pitch: 300, rate: 40, jitter: 0.4 } }], 1)
    const a = analyzeSound(r.channels, SR)
    expect(a.onsetsPerSecond).toBeGreaterThan(15)
    expect(a.pitchClarity).toBeLessThan(0.9)
  })

  it('shapes a voice with vowel resonances: "a" is brighter than "u"', () => {
    const voice = (vowel: string) => analyzeSound(render([{ source: { type: 'tone', wave: 'saw', pitch: 140 }, filter: { type: 'formant', vowel, cutoff: 1000 } }]).channels, SR).brightness
    expect(voice('a')).toBeGreaterThan(voice('u') * 1.5)
  })
})
