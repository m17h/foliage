import { useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronRight, Clapperboard, Globe } from 'lucide-react'
import { EnvironmentSchema, SCENE_MODES } from '@shared/scene'
import type { Environment, SceneDoc, SceneMode, Vec3 } from '@shared/scene'
import { ColorField, Field, NumberField, Section, Select, VectorField } from '@/components/ui'
import type { Vec3Tuple } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { CommitInput } from './EntityHeader'
import { clampNumber, commitScene, makeGesture } from './edit'
import { SectionNote } from './section-kit'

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

/** Two radio cards, each with its one-line explanation, so the choice is understood without trying it. */
function ModeChoice({ value }: { value: SceneMode }) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const next = MODE_ORDER[(MODE_ORDER.indexOf(value) + 1) % MODE_ORDER.length]!
    setMode(next)
    ;(event.currentTarget.querySelector(`[data-mode="${next}"]`) as HTMLElement | null)?.focus()
  }
  return (
    <div role="radiogroup" aria-label="Kind of world" onKeyDown={onKeyDown} className="flex min-w-0 flex-1 flex-col gap-1">
      {MODE_ORDER.filter((m) => SCENE_MODES.includes(m)).map((mode) => {
        const checked = mode === value
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            data-mode={mode}
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => setMode(mode)}
            className={cn(
              'flex min-w-0 items-start gap-2 rounded-md border px-2 py-1.5 text-left transition-colors duration-100 ease-out',
              checked ? 'border-accent-line bg-accent-soft' : 'border-line bg-raised hover:border-line-strong',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'mt-0.5 flex size-3 shrink-0 items-center justify-center rounded-full border',
                checked ? 'border-accent bg-accent' : 'border-line-strong',
              )}
            >
              {checked ? <span className="size-1 rounded-full bg-accent-fg" /> : null}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className={cn('text-sm font-medium', checked ? 'text-fg' : 'text-fg-muted')}>{MODE_INFO[mode].title}</span>
              <span className="text-xs text-fg-subtle">{MODE_INFO[mode].line}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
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
  const [advanced, setAdvanced] = useState(preset === 'custom')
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
      <div className="flex gap-2">
        <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
        <button
          type="button"
          aria-expanded={advanced}
          onClick={() => setAdvanced((a) => !a)}
          className="flex items-center gap-1 rounded-sm text-xs text-fg-subtle hover:text-fg-muted"
        >
          <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('transition-transform duration-150', advanced && 'rotate-90')} />
          Exact values
        </button>
      </div>
      {advanced ? (
        <>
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
        </>
      ) : null}
    </>
  )
}

/** Shown when nothing is selected: scene name, kind of world, gravity and environment. */
export function SceneSettings() {
  const name = useSceneStore((s) => s.doc?.name ?? '')
  const mode = useSceneStore((s) => s.doc?.mode ?? '3d')
  const gravity = useSceneStore((s) => s.doc?.gravity ?? EARTH)
  const environment = useSceneStore((s) => s.doc?.environment ?? null)
  const count = useSceneStore((s) => s.doc?.entities.length ?? 0)
  const background = useEnvironmentGesture('background', 'Edit background color')
  const ambientColor = useEnvironmentGesture('ambientColor', 'Edit ambient color')
  const ambientIntensity = useEnvironmentGesture('ambientIntensity', 'Edit ambient intensity')
  if (!environment) return null

  return (
    <>
      <Section title="Scene" icon={Clapperboard} storageKey="inspector.scene">
        <Field label="Name">
          <CommitInput
            value={name}
            aria-label="Scene name"
            className="flex-1"
            onCommit={(next) => commitScene('Rename scene', (doc) => (doc.name === next.trim() ? doc : { ...doc, name: next.trim() }))}
          />
        </Field>
        <Field label="World" hint="Whether this scene is a flat 2D world or a 3D world with depth" alignTop>
          <ModeChoice value={mode} />
        </Field>
        <GravityFields gravity={gravity} />
        <Field label="Entities">
          <span className="text-sm text-fg-muted tabular">{count}</span>
        </Field>
      </Section>
      <Section title="Environment" icon={Globe} storageKey="inspector.environment">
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
        <Field label="Ambient" hint="Ambient light color">
          <ColorField
            value={environment.ambientColor}
            aria-label="Ambient color"
            className="flex-1"
            onChangeStart={ambientColor.begin}
            onChange={ambientColor.live}
            onChangeEnd={ambientColor.end}
            onCommit={ambientColor.commit}
          />
        </Field>
        <Field label="Intensity" hint="Ambient light intensity">
          <NumberField
            value={environment.ambientIntensity}
            min={INTENSITY_MIN}
            step={0.05}
            scrubStep={0.005}
            precision={3}
            aria-label="Ambient intensity"
            className="flex-1"
            onScrubStart={ambientIntensity.begin}
            onChange={ambientIntensity.live}
            onScrubEnd={ambientIntensity.end}
            onCommit={ambientIntensity.commit}
          />
        </Field>
      </Section>
      <p className="px-3 py-3 text-xs text-fg-subtle">Select an entity in the viewport or hierarchy to edit its properties.</p>
    </>
  )
}
