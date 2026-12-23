import { describe, expect, it } from 'vitest'
import { createEmptyScene, parseScene, serializeScene } from '../scene'
import { applyMood, clearMood } from '../look/moods'
import { patchEnvironment } from '../look/patch'
import { MAX_WIND, weatherForMood, windVector, WeatherSchema } from './weather'

describe('weather', () => {
  it('reads "clear" and other words for no weather as none instead of refusing the scene', () => {
    for (const kind of ['clear', 'sunny', 'off', 'calm']) expect(WeatherSchema.parse({ kind }).kind).toBe('none')
    expect(WeatherSchema.parse({}).kind).toBe('none')
    expect(() => WeatherSchema.parse({ kind: 'hail' })).toThrow()
  })

  it('scenes without weather stay without it', () => {
    const doc = createEmptyScene('a')
    expect(doc.environment.weather).toBeUndefined()
    expect(applyMood(doc, 'clear-day').environment.weather).toBeUndefined()
    expect(windVector(undefined)).toEqual([0, 0])
  })

  it('Stormy brings heavy rain and wind, Foggy morning mist; the next mood takes them away', () => {
    const stormy = applyMood(createEmptyScene('a'), 'stormy')
    expect(stormy.environment.weather).toMatchObject({ kind: 'heavy-rain', fromMood: true })
    expect(stormy.environment.weather!.wind).toBeGreaterThan(0.4)
    const foggy = applyMood(stormy, 'foggy-morning')
    expect(foggy.environment.weather).toMatchObject({ kind: 'mist', fromMood: true })
    expect(applyMood(foggy, 'clear-day').environment.weather).toBeUndefined()
    expect(clearMood(stormy).environment.weather).toBeUndefined()
  })

  it('weather chosen by hand stays when the mood changes', () => {
    const snowy = patchEnvironment(createEmptyScene('a'), { weather: { kind: 'snow', amount: 0.7 } })
    expect(snowy.environment.weather).toMatchObject({ kind: 'snow', amount: 0.7 })
    expect(snowy.environment.weather!.fromMood).toBeUndefined()
    expect(applyMood(snowy, 'stormy').environment.weather?.kind).toBe('snow')
    expect(clearMood(applyMood(snowy, 'night')).environment.weather?.kind).toBe('snow')
    // Changing mood weather by hand makes it the user's own.
    const stormy = patchEnvironment(applyMood(createEmptyScene('a'), 'stormy'), { weather: { amount: 0.3 } })
    expect(stormy.environment.weather!.fromMood).toBeUndefined()
    expect(applyMood(stormy, 'clear-day').environment.weather?.kind).toBe('heavy-rain')
    expect(patchEnvironment(stormy, { weather: null }).environment.weather).toBeUndefined()
  })

  it('reports bad fields clearly', () => {
    expect(() => patchEnvironment(createEmptyScene('a'), { weather: { kind: 'hail' } })).toThrow(/weather\.kind/)
    expect(() => patchEnvironment(createEmptyScene('a'), { weather: { thunder: true } })).toThrow(/unknown field thunder/)
  })

  it('survives saving and loading the scene', () => {
    const doc = patchEnvironment(createEmptyScene('a'), { weather: { kind: 'rain', amount: 0.4, wind: 0.5, windDirection: 90 } })
    const again = parseScene(serializeScene(doc))
    expect(again.ok && again.doc.environment.weather).toMatchObject({ kind: 'rain', amount: 0.4, wind: 0.5, windDirection: 90 })
  })

  it('takes a picture, color, size and speed of its own, and null takes one off again', () => {
    const own = patchEnvironment(createEmptyScene('a'), { weather: { kind: 'snow', picture: 'art/petal.png', tint: '#ff8040', size: 2, fall: -0.5 } })
    expect(own.environment.weather).toMatchObject({ kind: 'snow', picture: 'art/petal.png', tint: '#ff8040', size: 2, fall: -0.5 })
    const again = parseScene(serializeScene(own))
    expect(again.ok && again.doc.environment.weather).toEqual(own.environment.weather)
    const usual = patchEnvironment(own, { weather: { picture: null, tint: null } as never }).environment.weather!
    expect(usual).toMatchObject({ kind: 'snow', size: 2 })
    expect(usual.picture).toBeUndefined()
    expect(usual.tint).toBeUndefined()
  })

  it('wind points where it blows, stronger with strength', () => {
    const east = windVector(WeatherSchema.parse({ wind: 1, windDirection: 90 }))
    expect(east[0]).toBeCloseTo(MAX_WIND)
    expect(east[1]).toBeCloseTo(0)
    const north = windVector(WeatherSchema.parse({ wind: 0.5, windDirection: 0 }))
    expect(north[1]).toBeLessThan(0)
    expect(Math.hypot(...north)).toBeLessThan(MAX_WIND / 2)
  })

  it('weatherForMood keeps the user’s weather', () => {
    const own = WeatherSchema.parse({ kind: 'dust' })
    expect(weatherForMood('stormy', own)).toBe(own)
    expect(weatherForMood('night', undefined)).toBeUndefined()
  })
})
