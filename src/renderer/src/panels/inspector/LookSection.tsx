/**
 * Scene settings for a 3D world's look. What most people touch is the row
 * of moods (small pictures of this scene from the current view, each with
 * that mood applied): one click sets sky, sun, fog, light and grade together
 * as one undo step. Everything stays adjustable under "More": time of
 * day (the sun follows), clouds, fog and the color look first, then the rest
 * grouped by what it affects. The same fields are what the agent sets with
 * `set_environment`.
 */
import { patchField, SliderSource } from '@/sliders/MakeSlider'
import { HelpButton } from '@/learn/HelpButton'
import { ScreenFilterRows } from '@/filters/FilterRows'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, SunMedium } from 'lucide-react'
import { MOODS, findMood, sceneTimeOfDay, setTimeOfDay } from '@shared/look/moods'
import { patchEnvironment, type EnvironmentPatch } from '@shared/look/patch'
import { computeSkyTable, horizonColor, linearToHex, skyRadiance } from '@shared/look/atmosphere'
import { formatTimeOfDay, sunDirectionForTime } from '@shared/look/sun'
import { GRADES, QUALITY_LEVELS, SKY_KINDS, defaultFog, defaultIndoor, defaultLook, defaultSky, type GradeName, type Quality, type SkyKind } from '@shared/look/schema'
import type { Environment, SceneDoc } from '@shared/scene'
import { ColorField, Field, More, Section, SegmentedControl, Select, Slider, Switch, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { CommitInput } from './EntityHeader'
import { commitScene, makeGesture } from './edit'
import { SectionNote } from './section-kit'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { WeatherFields, WindFields, useWindChanged } from '@/effects/WeatherFields'
import { applyMood as applyMood2dByHand } from '@/layers2d/actions'
import { setSceneShadows } from '@shared/layers2d/shadow-ops'
import type { Shadows2D } from '@shared/layers2d/shadows'

// Scripted checks (scripts/shot.mjs --eval): change the look the way the inspector does.
if (DEV_HOOKS && typeof window !== 'undefined') {
  ;(window as unknown as { __foliageLook: unknown }).__foliageLook = {
    patch: (patch: EnvironmentPatch) => commitScene('Change the look', (doc) => patchEnvironment(doc, patch)),
    moods: () => MOODS.map((m) => m.id),
    /** A 2D mood (`2d-night`...), as its tile in the 2D Look does. */
    mood2d: (id: string) => applyMood2dByHand(id),
    /** The 2D shadows' settings (on, softness, strength, quality), as the Look's controls change them. */
    shadows2d: (patch: Partial<Shadows2D>) => commitScene('Edit shadows', (doc) => setSceneShadows(doc, patch)),
  }
}

const TILE_W = 96
const TILE_H = 60
const PLAIN = 'none'

const TILES = [...MOODS.map((m) => ({ id: m.id, name: m.name, description: m.description })), { id: PLAIN, name: 'Plain', description: 'No sky or effects: a flat background color and studio light, for blocking out.' }]

const GRADE_LABELS: Record<GradeName, string> = {
  none: 'Natural',
  warm: 'Warm',
  cool: 'Cool',
  vivid: 'Vivid',
  muted: 'Muted',
  cinematic: 'Cinematic',
  noir: 'Black and white',
  storybook: 'Storybook',
}
const SKY_LABELS: Record<SkyKind, string> = { procedural: 'Sky with sun', image: 'Image', color: 'Flat color' }
const QUALITY_LABELS: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High' }

/** A gradient that stands in for a mood's picture until the viewport has drawn it. */
function placeholder(id: string): string {
  const mood = findMood(id)
  if (!mood) return '#1c1f26'
  if (mood.sky.style === 'stylized' && mood.sky.top && mood.sky.horizon) return `linear-gradient(${mood.sky.top}, ${mood.sky.horizon} 70%, #4b5a3c 72%)`
  const table = computeSkyTable(sunDirectionForTime(mood.sky.timeOfDay ?? 14), { haze: mood.sky.haze ?? 0.25 })
  const top = linearToHex(skyRadiance(table, [0, 1, 0]))
  const horizon = linearToHex(horizonColor(table))
  return `linear-gradient(${top}, ${horizon} 70%, #3a3a34 72%)`
}

function useCommitPatch(label: string) {
  return useMemo(
    () =>
      makeGesture<EnvironmentPatch>({
        label: () => label,
        apply: (doc, patch) => {
          try {
            return patchEnvironment(doc, patch)
          } catch {
            return doc
          }
        },
      }),
    [label],
  )
}

/** Pictures of this scene in every mood, redrawn a moment after the scene changes. */
function useMoodPreviews(doc: SceneDoc | null, open: boolean): Record<string, string> {
  const [images, setImages] = useState<Record<string, string>>({})
  const busy = useRef(false)
  useEffect(() => {
    if (!open || !doc || doc.mode !== '3d') return
    const timer = window.setTimeout(async () => {
      const handle = getViewportHandle()
      if (!handle || busy.current) return
      busy.current = true
      try {
        const ids = TILES.map((t) => t.id)
        const urls = await handle.renderMoodPreviews(ids, TILE_W * 2, TILE_H * 2)
        const next: Record<string, string> = {}
        ids.forEach((id, i) => {
          const url = urls[i]
          if (url) next[id] = url
        })
        setImages(next)
      } catch {
        // The viewport is not drawable right now; the placeholders stay.
      } finally {
        busy.current = false
      }
    }, 650)
    return () => window.clearTimeout(timer)
  }, [doc?.entities, doc?.environment, doc?.mode, open])
  return images
}

/** Short tile labels that fit a quarter of the inspector; the tooltip has the full name. */
const SHORT: Record<string, string> = {
  'clear-day': 'Clear',
  'golden-hour': 'Golden',
  overcast: 'Cloudy',
  'foggy-morning': 'Misty',
  night: 'Night',
  stormy: 'Storm',
  stylized: 'Toon',
  [PLAIN]: 'Plain',
}

const MoodGrid = memo(function MoodGrid({ current, images }: { current: string; images: Record<string, string> }) {
  const ref = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(4)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setColumns(el.clientWidth >= 236 ? 4 : 3)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={ref} role="radiogroup" aria-label="Mood" className="grid gap-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {TILES.map((tile) => {
        const checked = tile.id === current
        const image = images[tile.id]
        return (
          <Tooltip key={tile.id} content={`${tile.name}: ${tile.description}`} side="left">
            <button
              type="button"
              role="radio"
              aria-checked={checked}
              data-mood={tile.id}
              onClick={() => {
                if (checked && tile.id !== PLAIN) return
                commitScene(tile.id === PLAIN ? 'Use the plain look' : `Change mood to ${tile.name}`, (doc) => patchEnvironment(doc, { mood: tile.id }))
              }}
              className={cn(
                'group flex min-w-0 flex-col overflow-hidden rounded-md border text-left transition-colors duration-100 ease-out',
                checked ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line-strong',
              )}
            >
              <span
                aria-hidden
                className="block aspect-[8/5] w-full bg-cover bg-center"
                style={{ backgroundImage: image ? `url(${image})` : placeholder(tile.id) }}
              />
              <span className={cn('px-1 py-px text-center text-2xs leading-4 whitespace-nowrap', checked ? 'bg-accent-soft text-fg' : 'bg-raised text-fg-muted group-hover:text-fg')}>{SHORT[tile.id] ?? tile.name}</span>
            </button>
          </Tooltip>
        )
      })}
    </div>
  )
})

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <div className="pt-2.5 pb-0.5 text-2xs font-medium uppercase tracking-wide text-fg-subtle">{title}</div>
      {children}
    </>
  )
}

/** A slider bound to one field of the look; one undo step per drag. */
function LookSlider({ label, hint, value, patch, min = 0, max = 1, step = 0.01, undo, unit, precision = 2 }: {
  label: string
  hint?: string
  value: number
  patch: (value: number) => EnvironmentPatch
  min?: number
  max?: number
  step?: number
  undo: string
  unit?: string
  precision?: number
}) {
  const gesture = useCommitPatch(undo)
  const field = patchField(patch(min) as Record<string, unknown>)
  return (
    <Field label={label} hint={hint}>
      <SliderSource address={field ? { on: ['environment'], field, label, min, max, step, unit } : null}>
      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        withInput
        precision={precision}
        unit={unit}
        className="flex-1"
        aria-label={label}
        onChangeStart={gesture.begin}
        onChange={(v) => gesture.live(patch(v))}
        onChangeEnd={(v) => gesture.end(patch(v))}
        onCommit={(v) => gesture.commit(patch(v))}
      />
      </SliderSource>
    </Field>
  )
}

function TimeOfDay({ hours }: { hours: number }) {
  const gesture = useMemo(
    () => makeGesture<number>({ label: () => 'Change time of day', apply: (doc: SceneDoc, value: number) => setTimeOfDay(doc, value) }),
    [],
  )
  return (
    <Field label="Time of day" hint="Moves the sun; the sky, light, shadows and fog follow">
      <SliderSource address={{ on: ['environment'], field: 'sky.timeOfDay', label: 'Time of day', min: 0, max: 24, step: 0.25, unit: 'h' }}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Slider
          value={hours}
          min={0}
          max={24}
          step={0.25}
          className="flex-1"
          aria-label="Time of day"
          onChangeStart={gesture.begin}
          onChange={gesture.live}
          onChangeEnd={gesture.end}
          onCommit={gesture.commit}
        />
        <span className="w-10 shrink-0 text-right text-xs text-fg-muted tabular">{formatTimeOfDay(hours)}</span>
      </div>
      </SliderSource>
    </Field>
  )
}

/** Indoor light (environment.indoor): roofs keep out the sky's light, lamps bounce around rooms. */
function IndoorRows({ environment }: { environment: Environment }) {
  const indoor = environment.indoor
  return (
    <>
      <Field label="Indoors" hint="Rooms, caves and anything under a roof keep out the sky's light, and lamps and torches fill them with soft bounced light. Open ground looks the same.">
        <Switch
          checked={!!indoor}
          label="Indoor light"
          onCheckedChange={(on) => commitScene(on ? 'Turn on indoor light' : 'Turn off indoor light', (doc) => patchEnvironment(doc, { indoor: on ? {} : null }))}
        />
      </Field>
      {indoor ? (
        <>
          <LookSlider label="Daylight" hint="How much of the sky's light still reaches covered places (0 dark, 1 as outside)" value={indoor.sky} undo="Change daylight inside" patch={(v) => ({ indoor: { sky: v } })} />
          <LookSlider label="Lamp fill" hint="Light from lamps and torches spreading softly around rooms (1 natural)" value={indoor.bounce ?? defaultIndoor().bounce} max={2} undo="Change lamp bounce" patch={(v) => ({ indoor: { bounce: v } })} />
        </>
      ) : null}
    </>
  )
}

/**
 * 3D drawn as pixel art (2.5D). The switch and how chunky the pixels are stay in view (a big
 * creative choice); outlines, inner edges, shading steps, painted texture, crispness and round foliage sit under More.
 */
function PixelRows({ environment, detail }: { environment: Environment; detail: boolean }) {
  const pixels = environment.pixels
  if (detail) {
    if (!pixels) return null
    return (
      <Group title="Pixel art">
        <LookSlider label="Outlines" hint="Dark lines around shapes, where something stands in front of what is behind it" value={pixels.outline} undo="Change pixel outlines" patch={(v) => ({ pixels: { outline: v } })} />
        <LookSlider label="Inner edges" hint="Light lines along ridges and corners inside shapes (roof tops, box edges)" value={pixels.edges} undo="Change inner edges" patch={(v) => ({ pixels: { edges: v } })} />
        <LookSlider label="Shading steps" hint="Light falls in this many tones, like hand-drawn shading (0 smooth)" value={pixels.shades} min={0} max={12} step={1} precision={0} undo="Change shading steps" patch={(v) => ({ pixels: { shades: Math.round(v) } })} />
        <LookSlider label="Painted texture" hint="Plain-colored surfaces painted in small clusters of a darker and a lighter tone, at the size of the art pixels (0 flat)" value={pixels.texture ?? 0} undo="Change painted texture" patch={(v) => ({ pixels: { texture: v } })} />
        <LookSlider label="Crisp" hint="Each art pixel set apart from its neighbours, so soft light and textures read as crisp clusters (0 as drawn)" value={pixels.crisp ?? 0} undo="Change crispness" patch={(v) => ({ pixels: { crisp: v } })} />
        <LookSlider label="Round foliage" hint="Leaves, bushes and crowns lit as one soft round shape, lit on top and shaded underneath, instead of facet by facet (0 as modeled)" value={pixels.round ?? 0} undo="Change round foliage" patch={(v) => ({ pixels: { round: v } })} />
      </Group>
    )
  }
  return (
    <>
      <Field label="Pixel art" hint="Draw this 3D world as pixel art: a low resolution enlarged with hard square pixels, with outlines. The world stays 3D, so any camera angle works.">
        <Switch
          id="look-pixel-art"
          checked={!!pixels}
          label="Pixel art"
          onCheckedChange={(on) => commitScene(on ? 'Draw as pixel art' : 'Stop drawing as pixel art', (doc) => patchEnvironment(doc, { pixels: on ? {} : null }))}
        />
      </Field>
      {pixels ? (
        <LookSlider label="Pixels tall" hint="How many art pixels fit from the top to the bottom of the screen: fewer means bigger, chunkier pixels" value={pixels.height} min={90} max={720} step={10} precision={0} undo="Change pixel size" patch={(v) => ({ pixels: { height: Math.round(v) } })} />
      ) : null}
    </>
  )
}

function Customize({ environment, hours }: { environment: Environment; hours: number }) {
  const sky = environment.sky ?? defaultSky()
  const fog = environment.fog ?? { ...defaultFog(), amount: 0 }
  const look = environment.look ?? defaultLook()
  const active = !!(environment.sky || environment.fog || environment.look)
  const background = useCommitPatch('Edit background color')
  const ambientColor = useCommitPatch('Edit fill light color')

  const lightRows = (
    <>
      <Field label="Fill light" hint="Flat light everywhere, on top of the light from the sky">
        <SliderSource address={{ on: ['environment'], field: 'ambientColor', label: 'Fill light' }} color>
        <ColorField
          value={environment.ambientColor}
          aria-label="Fill light color"
          className="flex-1"
          onChangeStart={ambientColor.begin}
          onChange={(v) => ambientColor.live({ ambientColor: v })}
          onChangeEnd={(v) => ambientColor.end({ ambientColor: v })}
          onCommit={(v) => ambientColor.commit({ ambientColor: v })}
        />
        </SliderSource>
      </Field>
      <LookSlider label="Fill amount" value={environment.ambientIntensity} max={2} undo="Edit fill light" patch={(v) => ({ ambientIntensity: v })} />
      {!active || sky.kind === 'color' ? (
        <Field label="Background" hint="Color behind everything">
          <SliderSource address={{ on: ['environment'], field: 'background', label: 'Background' }} color>
          <ColorField
            value={environment.background}
            aria-label="Background color"
            className="flex-1"
            onChangeStart={background.begin}
            onChange={(v) => background.live({ background: v })}
            onChangeEnd={(v) => background.end({ background: v })}
            onCommit={(v) => background.commit({ background: v })}
          />
          </SliderSource>
        </Field>
      ) : null}
    </>
  )

  if (!active) {
    return (
      <>
        {lightRows}
        <IndoorRows environment={environment} />
        <PixelRows environment={environment} detail />
        <SectionNote>Pick a mood above to give this world a sky, sunlight and fog.</SectionNote>
      </>
    )
  }

  return (
    <>
      <TimeOfDay hours={hours} />
      <LookSlider label="Clouds" value={sky.clouds} undo="Change clouds" patch={(v) => ({ sky: { clouds: v } })} />
      <LookSlider label="Fog" value={fog.amount} undo="Change fog" patch={(v) => ({ fog: { amount: v } })} />
      <Field label="Colors" hint="Color grading of the whole picture">
        <Select<GradeName>
          value={look.grade}
          options={GRADES.map((g) => ({ value: g, label: GRADE_LABELS[g] }))}
          className="flex-1"
          aria-label="Color look"
          onValueChange={(grade) => commitScene(`Use the ${GRADE_LABELS[grade]} look`, (doc) => patchEnvironment(doc, { look: { grade } }))}
        />
      </Field>

      <Group title="Sky">
        <Field label="Sky">
          <Select<SkyKind>
            value={sky.kind}
            options={SKY_KINDS.map((k) => ({ value: k, label: SKY_LABELS[k] }))}
            className="flex-1"
            aria-label="Kind of sky"
            onValueChange={(kind) => commitScene('Change the sky', (doc) => patchEnvironment(doc, { sky: { kind } }))}
          />
        </Field>
        {sky.kind === 'image' ? (
          <Field label="Image" hint="A 2:1 panorama from the project (.hdr, .exr, .png, .jpg, .webp)">
            <CommitInput
              value={typeof sky.image === 'string' ? sky.image : sky.image.join(', ')}
              aria-label="Sky image"
              placeholder="assets/sky.hdr"
              className="flex-1"
              onCommit={(next) => commitScene('Change the sky image', (doc) => patchEnvironment(doc, { sky: { image: next.trim() } }))}
            />
          </Field>
        ) : null}
        {sky.kind === 'procedural' ? (
          <>
            <LookSlider label="Haze" hint="Crisp and deep blue (0) to milky and pale (1)" value={sky.haze} undo="Change haze" patch={(v) => ({ sky: { haze: v } })} />
            <LookSlider label="Storm clouds" hint="How dark the clouds' undersides are" value={sky.cloudShade} undo="Change cloud darkness" patch={(v) => ({ sky: { cloudShade: v } })} />
            <LookSlider label="Stars" value={sky.stars} undo="Change stars" patch={(v) => ({ sky: { stars: v } })} />
          </>
        ) : null}
        {sky.kind === 'image' ? <LookSlider label="Rotation" value={sky.rotation} min={-180} max={180} step={1} precision={0} unit="°" undo="Turn the sky image" patch={(v) => ({ sky: { rotation: v } })} /> : null}
        <LookSlider label="Sky light" hint="How much the sky lights objects (reflections and soft light from all around)" value={sky.lighting} max={3} undo="Change sky light" patch={(v) => ({ sky: { lighting: v } })} />
        {lightRows}
      </Group>

      <Group title="Indoors">
        <IndoorRows environment={environment} />
      </Group>

      <Group title="Fog">
        <LookSlider label="Ground fog" hint="Mist that gathers low down" value={fog.ground} undo="Change ground fog" patch={(v) => ({ fog: { ground: v } })} />
        {fog.ground > 0 ? <LookSlider label="Fog height" value={fog.height} min={0.5} max={60} step={0.5} precision={1} unit=" m" undo="Change fog height" patch={(v) => ({ fog: { height: v } })} /> : null}
      </Group>

      <Group title="Camera">
        <LookSlider label="Brightness" hint="Exposure" value={look.exposure} min={0.25} max={3} undo="Change brightness" patch={(v) => ({ look: { exposure: v } })} />
        <LookSlider label="Glow" hint="Bloom around bright things" value={look.bloom} undo="Change glow" patch={(v) => ({ look: { bloom: v } })} />
        <LookSlider label="Contrast" value={look.contrast} min={-1} max={1} undo="Change contrast" patch={(v) => ({ look: { contrast: v } })} />
        <LookSlider label="Saturation" value={look.saturation} min={-1} max={1} undo="Change saturation" patch={(v) => ({ look: { saturation: v } })} />
        <LookSlider label="Warmth" hint="Cooler (-) or warmer (+)" value={look.temperature} min={-1} max={1} undo="Change warmth" patch={(v) => ({ look: { temperature: v } })} />
        <LookSlider label="Contact shadows" hint="Soft shading in corners and creases (ambient occlusion)" value={look.ao} undo="Change contact shadows" patch={(v) => ({ look: { ao: v } })} />
        <LookSlider label="Vignette" hint="Darker corners" value={look.vignette} undo="Change vignette" patch={(v) => ({ look: { vignette: v } })} />
      </Group>

      <PixelRows environment={environment} detail />

      <Group title="Performance">
        <Field label="Quality" hint="Scales shadows, contact shadows, glow and smoothing. Medium suits most computers.">
          <SegmentedControl<Quality>
            value={environment.quality ?? 'medium'}
            options={QUALITY_LEVELS.map((q) => ({ value: q, label: QUALITY_LABELS[q] }))}
            fullWidth
            className="flex-1"
            aria-label="Quality"
            onValueChange={(quality) => commitScene(`Use ${QUALITY_LABELS[quality].toLowerCase()} quality`, (doc) => patchEnvironment(doc, { quality }))}
          />
        </Field>
      </Group>
    </>
  )
}

/** The Look section of a 3D scene's settings. */
export function LookSection() {
  const doc = useSceneStore((s) => s.doc)
  const [open, setOpen] = useState(true)
  const images = useMoodPreviews(doc, open)
  const windChanged = useWindChanged()
  if (!doc) return null
  const environment = doc.environment
  const current = environment.mood && (environment.sky || environment.look) ? environment.mood : environment.sky || environment.fog || environment.look ? '' : PLAIN
  const hours = sceneTimeOfDay(doc)
  return (
    <Section title="Look" icon={SunMedium} storageKey="inspector.look" onOpenChange={setOpen} help={<HelpButton topic="place.look" />}>
      <MoodGrid current={current} images={images} />
      <div className="pt-1">
        <WeatherFields />
        <PixelRows environment={environment} detail={false} />
      </div>
      <More id="inspector.look" changed={windChanged}>
        <WindFields />
        <Customize environment={environment} hours={hours} />
        <ScreenFilterRows />
      </More>
    </Section>
  )
}
