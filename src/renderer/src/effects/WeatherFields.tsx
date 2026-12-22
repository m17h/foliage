/**
 * Weather in scene settings, next to the mood: one choice (Clear, Rain,
 * Heavy rain, Snow, Blowing leaves, Dust, Mist) and, when there is
 * weather, how strong it is; the wind (which also moves grass, trees and
 * effects) is in Look's More. One undo step per change or drag.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { patchEnvironment } from '@shared/look/patch'
import { WEATHER_KINDS, WEATHER_LABELS, WeatherSchema, type Weather, type WeatherKind } from '@shared/effects/weather'
import type { SceneDoc } from '@shared/scene'
import { buttonFieldSurface, ColorField, Field, IconButton, Popover, PopoverContent, PopoverTrigger, Select, Slider } from '@/components/ui'
import { cn } from '@/lib/cn'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { commitScene, makeGesture } from '@/panels/inspector/edit'
import { AssetThumb } from '@/panels/sprites/AssetThumb'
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

function useWeatherGesture<F extends 'amount' | 'wind' | 'size' | 'fall' | 'tint'>(field: F, label: string) {
  return useMemo(() => makeGesture<NonNullable<Weather[F]>>({ label: () => label, apply: (doc, value) => setWeather(doc, { [field]: value }) }), [field, label])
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

/** What falls, made one's own (Look's More, while something falls): a picture, its color, size and speed. */
function PieceFields({ weather }: { weather: Weather }) {
  const [open, setOpen] = useState(false)
  const size = useWeatherGesture('size', 'Change what falls: size')
  const fall = useWeatherGesture('fall', 'Change how fast it falls')
  const tint = useWeatherGesture('tint', 'Color what falls')
  const picture = weather.picture ?? null
  const pick = (path: string | null) => {
    setOpen(false)
    commitScene(path ? 'Picture for what falls' : 'Usual look for what falls', (doc) => setWeather(doc, { picture: path as string, ...(path ? {} : { columns: null as unknown as undefined, rows: null as unknown as undefined }) }))
  }
  return (
    <>
      <Field label="What falls" hint="A picture of your own for each piece: petals, ash, embers, pages. The weather still decides how it moves">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button type="button" aria-label={picture ? `What falls: ${picture}` : 'What falls: the usual'} data-testid="weather-picture" className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-0.5 text-left text-sm')}>
              {picture ? <AssetThumb path={picture} box={20} badge={false} /> : <span className="size-1 shrink-0" />}
              <span className={cn('min-w-0 flex-1 truncate', picture ? 'text-fg' : 'text-fg-subtle')}>{picture ? picture.slice(picture.lastIndexOf('/') + 1) : 'The usual'}</span>
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
            </button>
          </PopoverTrigger>
          <PopoverContent padded={false} align="start" className="w-[min(340px,calc(100vw-32px))]">
            {open ? <ImagePicker value={picture} onPick={pick} pixelDocs allowNone aria-label="Pictures for what falls" /> : null}
          </PopoverContent>
        </Popover>
        {picture ? <IconButton label="Use the usual look" icon={X} onClick={() => pick(null)} /> : null}
      </Field>
      <Field label="Its color" hint="The color of what falls (over a picture: tints it)">
        <ColorField value={weather.tint ?? '#ffffff'} aria-label="Color of what falls" onChangeStart={tint.begin} onChange={tint.live} onChangeEnd={tint.end} onCommit={tint.commit} />
        {weather.tint ? <IconButton label="Use its own color" icon={X} onClick={() => commitScene('Own color for what falls', (doc) => setWeather(doc, { tint: null as unknown as undefined }))} /> : null}
      </Field>
      <Field label="Its size" hint="How big each piece is, times the usual">
        <Slider value={weather.size ?? 1} min={0.2} max={5} step={0.05} withInput precision={2} className="flex-1" aria-label="Size of what falls" onChangeStart={size.begin} onChange={size.live} onChangeEnd={size.end} onCommit={size.commit} />
      </Field>
      <Field label="Falls" hint="How fast it falls, times the usual; below 0 it rises, like embers">
        <Slider value={weather.fall ?? 1} min={-3} max={3} step={0.05} withInput precision={2} className="flex-1" aria-label="How fast it falls" onChangeStart={fall.begin} onChange={fall.live} onChangeEnd={fall.end} onCommit={fall.commit} />
      </Field>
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
      {weather && weather.kind !== 'none' && weather.kind !== 'mist' ? <PieceFields weather={weather} /> : null}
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
