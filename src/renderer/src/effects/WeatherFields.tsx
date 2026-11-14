/**
 * Weather in scene settings, next to the mood: one choice (Clear, Rain,
 * Heavy rain, Snow, Blowing leaves, Dust, Mist) and, when there is
 * weather, how strong it is; the wind (which also moves grass, trees and
 * effects) is in Look's More. One undo step per change or drag.
 */
import { useMemo } from 'react'
import { patchEnvironment } from '@shared/look/patch'
import { WEATHER_KINDS, WEATHER_LABELS, WeatherSchema, type Weather, type WeatherKind } from '@shared/effects/weather'
import type { SceneDoc } from '@shared/scene'
import { Field, Select, Slider } from '@/components/ui'
import { commitScene, makeGesture } from '@/panels/inspector/edit'
import { useSceneStore } from '@/store/scene'
import { SliderSource } from '@/sliders/MakeSlider'

const DIRECTIONS = [
  { value: '0', label: 'North' },
  { value: '45', label: 'North-east' },
  { value: '90', label: 'East' },
  { value: '135', label: 'South-east' },
  { value: '180', label: 'South' },
  { value: '225', label: 'South-west' },
  { value: '270', label: 'West' },
  { value: '315', label: 'North-west' },
]

function nearestDirection(degrees: number): string {
  const d = ((Math.round(degrees / 45) * 45) % 360 + 360) % 360
  return String(d)
}

function setWeather(doc: SceneDoc, patch: Partial<Weather> | null): SceneDoc {
  try {
    return patchEnvironment(doc, { weather: patch as Record<string, unknown> | null })
  } catch {
    return doc
  }
}

function useWeatherGesture(field: 'amount' | 'wind', label: string) {
  return useMemo(() => makeGesture<number>({ label: () => label, apply: (doc, value) => setWeather(doc, { [field]: value }) }), [field, label])
}

function useWeather(): Weather | null {
  const raw = useSceneStore((s) => (s.doc?.environment as { weather?: unknown } | undefined)?.weather)
  return raw ? WeatherSchema.parse(raw) : null
}

/** The breeze weather comes with; only a different wind marks Look's More as changed. */
const DEFAULT_WIND = WeatherSchema.parse({}).wind

/** Wind is set to something of its own (Look's More shows its changed dot). */
export function useWindChanged(): boolean {
  const weather = useWeather()
  return !!weather && weather.wind > 0 && Math.abs(weather.wind - DEFAULT_WIND) > 1e-6
}

/** Weather (the first view of Look): what falls and how much. */
export function WeatherFields() {
  const weather = useWeather()
  const kind: WeatherKind = weather?.kind ?? 'none'
  const amount = useWeatherGesture('amount', 'Change weather strength')
  return (
    <>
      <Field label="Weather" hint="Rain, snow, leaves, dust or mist everywhere the camera goes">
        <Select<WeatherKind>
          value={kind}
          options={WEATHER_KINDS.map((k) => ({ value: k, label: WEATHER_LABELS[k] }))}
          className="flex-1"
          aria-label="Weather"
          onValueChange={(next) =>
            commitScene(next === 'none' ? 'Clear the weather' : `Make it ${WEATHER_LABELS[next].toLowerCase()}`, (doc) =>
              next === 'none' && !(weather && weather.wind > 0) ? setWeather(doc, null) : setWeather(doc, { kind: next }),
            )
          }
        />
      </Field>
      {weather && kind !== 'none' ? (
        <Field label="Strength" hint="A few drops (0) to a downpour (1)">
          <SliderSource address={{ on: ['environment'], field: 'weather.amount', label: `${WEATHER_LABELS[kind]} strength`, min: 0, max: 1, step: 0.01 }}>
          <Slider value={weather.amount} min={0} max={1} step={0.01} withInput precision={2} className="flex-1" aria-label="Weather strength" onChangeStart={amount.begin} onChange={amount.live} onChangeEnd={amount.end} onCommit={amount.commit} />
          </SliderSource>
        </Field>
      ) : null}
    </>
  )
}

/** Wind (Look's More): moves the weather, effects, grass and trees, with or without weather. */
export function WindFields() {
  const weather = useWeather()
  const wind = useWeatherGesture('wind', 'Change wind')
  const strength = weather?.wind ?? 0
  return (
    <>
      <Field label="Wind" hint="Moves the weather, effects, grass and trees: calm (0) to a gale (1)">
        <SliderSource address={{ on: ['environment'], field: 'weather.wind', label: 'Wind', min: 0, max: 1, step: 0.01 }}>
          <Slider value={strength} min={0} max={1} step={0.01} withInput precision={2} className="flex-1" aria-label="Wind" onChangeStart={wind.begin} onChange={wind.live} onChangeEnd={wind.end} onCommit={wind.commit} />
        </SliderSource>
      </Field>
      {weather && strength > 0 ? (
        <Field label="Blows to" hint="The direction the wind blows toward">
          <Select
            value={nearestDirection(weather.windDirection)}
            options={DIRECTIONS}
            className="flex-1"
            aria-label="Wind direction"
            onValueChange={(value) => commitScene('Turn the wind', (doc) => setWeather(doc, { windDirection: Number(value) }))}
          />
        </Field>
      ) : null}
    </>
  )
}
