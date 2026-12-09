import { useMemo } from 'react'
import { Clapperboard, SunMedium } from 'lucide-react'
import { HelpButton } from '@/learn/HelpButton'
import { EnvironmentSchema, SCENE_MODES } from '@shared/scene'
import type { Environment, SceneDoc, SceneMode, Vec3 } from '@shared/scene'
import { ColorField, Field, More, NumberField, Section, SegmentedControl, Select, Switch, VectorField } from '@/components/ui'
import type { Vec3Tuple } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { CommitInput } from './EntityHeader'
import { clampNumber, commitScene, makeGesture } from './edit'
import { SectionNote } from './section-kit'
import { LookSection } from './LookSection'
import { ScreenFilterRows } from '@/filters/FilterRows'
import { WeatherFields, WindFields } from '@/effects/WeatherFields'
import { SceneSoundSection } from '@/sound/SceneSoundSection'
import { Look2DMoods, Look2DMore } from '@/layers2d/inspector'
import { SceneShadowsField } from '@/layers2d/ShadowFields'

const INTENSITY_MIN = EnvironmentSchema.shape.ambientIntensity.unwrap().minValue ?? 0

function setEnvironment<K extends keyof Environment>(doc: SceneDoc, key: K, value: Environment[K]): SceneDoc {
  if (doc.environment[key] === value) return doc
  const environment = { ...doc.environment, [key]: value }
  return EnvironmentSchema.safeParse(environment).success ? { ...doc, environment } : doc
}

function useEnvironmentGesture<K extends keyof Environment>(key: K, label: string) {
  return useMemo(
    () =>
      makeGesture<Environment[K]>({
        label: () => label,
        apply: (doc, value) =>
          setEnvironment(doc, key, (typeof value === 'number' ? clampNumber(value, INTENSITY_MIN, undefined) : value) as Environment[K]),
      }),
    [key, label],
  )
}

// --- world type ---------------------------------------------------------------------

const MODE_INFO: Record<SceneMode, { title: string; line: string }> = {
  '2d': { title: '2D', line: 'A flat world seen from the front or from above.' },
  '3d': { title: '3D', line: 'A world with depth.' },
}
const MODE_ORDER: SceneMode[] = ['2d', '3d']

function setMode(mode: SceneMode) {
  commitScene(`Make the scene ${MODE_INFO[mode].title}`, (doc) => (doc.mode === mode ? doc : { ...doc, mode }))
}

/** 2D or 3D, one compact choice; each option's tooltip says what it means. */
function ModeChoice({ value }: { value: SceneMode }) {
  const options = MODE_ORDER.filter((m) => SCENE_MODES.includes(m)).map((mode) => ({ value: mode, label: MODE_INFO[mode].title, tooltip: MODE_INFO[mode].line }))
  return <SegmentedControl aria-label="Kind of world" value={value} options={options} onValueChange={(next: SceneMode) => setMode(next)} fullWidth />
}

// --- gravity --------------------------------------------------------------------------------

type GravityPreset = 'down' | 'none' | 'custom'

const EARTH: Vec3 = [0, -9.81, 0]
const ZERO: Vec3 = [0, 0, 0]
const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i])

function gravityPreset(g: Vec3): GravityPreset {
  if (same(g, EARTH)) return 'down'
  if (same(g, ZERO)) return 'none'
  return 'custom'
}

const GRAVITY_OPTIONS = [
  { value: 'down' as const, label: 'Things fall down' },
  { value: 'none' as const, label: 'Nothing falls (top-down games)' },
  { value: 'custom' as const, label: 'Custom', disabled: true },
]

function setGravity(doc: SceneDoc, value: readonly number[]): SceneDoc {
  if (!value.every(Number.isFinite)) return doc
  const gravity: Vec3 = [value[0]!, value[1]!, value[2]!]
  return same(doc.gravity, gravity) ? doc : { ...doc, gravity }
}

function GravityFields({ gravity }: { gravity: Vec3 }) {
  const preset = gravityPreset(gravity)
  const gesture = useMemo(() => makeGesture<readonly number[]>({ label: () => 'Edit gravity', apply: setGravity }), [])
  return (
    <>
      <Field label="Gravity" hint="What pulls physics objects while the game plays">
        <Select<GravityPreset>
          value={preset}
          options={preset === 'custom' ? GRAVITY_OPTIONS : GRAVITY_OPTIONS.filter((o) => o.value !== 'custom')}
          className="flex-1"
          aria-label="Gravity"
          onValueChange={(next) => {
            if (next === 'custom') return
            commitScene(next === 'down' ? 'Make things fall' : 'Turn off gravity', (doc) => setGravity(doc, next === 'down' ? EARTH : ZERO))
          }}
        />
      </Field>
      <More id="inspector.scene" changed={preset === 'custom'}>
          <Field label="Pull" hint="Gravity in meters per second squared along X, Y and Z. Earth is 0, -9.81, 0.">
            <VectorField
              value={gravity}
              step={0.1}
              scrubStep={0.02}
              precision={3}
              aria-label="Gravity"
              className="min-w-0 flex-1"
              onScrubStart={gesture.begin}
              onChange={(v: Vec3Tuple) => gesture.live(v)}
              onScrubEnd={(v: Vec3Tuple) => gesture.end(v)}
              onCommit={(v: Vec3Tuple) => gesture.commit(v)}
            />
          </Field>
          <SectionNote>Meters per second², per axis. Earth is 0, −9.81, 0 (Y is up).</SectionNote>
      </More>
    </>
  )
}

/** 2D: "Sort by where things stand" (sort2d): things lower on screen draw in front, for top-down games. */
function StandSortField() {
  const on = useSceneStore((s) => s.doc?.sort2d === 'feet')
  return (
    <Field label="Draw order" hint="Seen from above, things lower on the screen draw in front of things behind them, by where they stand. No z to set.">
      <Switch
        checked={on}
        label="Sort by where things stand"
        onCheckedChange={(next) =>
          commitScene(next ? 'Sort by where things stand' : 'Sort by depth', (doc) => {
            if (next) return doc.sort2d === 'feet' ? doc : { ...doc, sort2d: 'feet' }
            const { sort2d: _sort, ...rest } = doc
            return rest as SceneDoc
          })
        }
      />
    </Field>
  )
}

/** Shown when nothing is selected: scene name, kind of world, gravity and environment. */
export function SceneSettings() {
  const name = useSceneStore((s) => s.doc?.name ?? '')
  const mode = useSceneStore((s) => s.doc?.mode ?? '3d')
  const gravity = useSceneStore((s) => s.doc?.gravity ?? EARTH)
  const environment = useSceneStore((s) => s.doc?.environment ?? null)
  const background = useEnvironmentGesture('background', 'Edit background color')
  const ambientColor = useEnvironmentGesture('ambientColor', 'Edit ambient color')
  const ambientIntensity = useEnvironmentGesture('ambientIntensity', 'Edit ambient intensity')
  if (!environment) return null

  return (
    <>
      <Section title="Scene" icon={Clapperboard} storageKey="inspector.scene" help={<HelpButton topic="place.scene" />}>
        <Field label="Name">
          <CommitInput
            value={name}
            aria-label="Scene name"
            className="flex-1"
            onCommit={(next) => commitScene('Rename scene', (doc) => (doc.name === next.trim() ? doc : { ...doc, name: next.trim() }))}
          />
        </Field>
        <Field label="World" hint="Whether this scene is a flat 2D world or a 3D world with depth">
          <ModeChoice value={mode} />
        </Field>
        <GravityFields gravity={gravity} />
        {mode === '2d' ? <StandSortField /> : null}
      </Section>
      {mode === '3d' ? <LookSection /> : null}
      {mode === '3d' ? null : <Section title="Look" icon={SunMedium} storageKey="inspector.environment" help={<HelpButton topic="place.look" />}>
        {/* 2D moods (layers2d), then the weather: the same order as a 3D scene's Look. */}
        <Look2DMoods />
        <WeatherFields />
        <Field label="Background" hint="Clear color behind everything">
          <ColorField
            value={environment.background}
            aria-label="Background color"
            className="flex-1"
            onChangeStart={background.begin}
            onChange={background.live}
            onChangeEnd={background.end}
            onCommit={background.commit}
          />
        </Field>
        <Field label="Fill light" hint="Flat light everywhere (ambient light): its color and how strong it is">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <ColorField
              value={environment.ambientColor}
              aria-label="Fill light color"
              className="min-w-0 flex-1"
              onChangeStart={ambientColor.begin}
              onChange={ambientColor.live}
              onChangeEnd={ambientColor.end}
              onCommit={ambientColor.commit}
            />
            <NumberField
              value={environment.ambientIntensity}
              min={INTENSITY_MIN}
              step={0.05}
              scrubStep={0.005}
              precision={2}
              aria-label="Fill amount"
              className="w-16"
              onScrubStart={ambientIntensity.begin}
              onChange={ambientIntensity.live}
              onScrubEnd={ambientIntensity.end}
              onCommit={ambientIntensity.commit}
            />
          </div>
        </Field>
        {/* Shadows from 2D light (layers2d/ShadowFields). */}
        <SceneShadowsField />
        {/* Wind, then grade, glow, vignette, screen effects, how 2D light falls (layers2d). */}
        <Look2DMore>
          <WindFields />
          <ScreenFilterRows />
        </Look2DMore>
      </Section>}
      <SceneSoundSection />
      <p className="px-3 py-3 text-xs text-fg-subtle">Select an object in the viewport or the Objects panel to change it.</p>
    </>
  )
}
