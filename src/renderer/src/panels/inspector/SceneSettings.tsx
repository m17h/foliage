import { useMemo } from 'react'
import { Clapperboard, Globe } from 'lucide-react'
import { EnvironmentSchema } from '@shared/scene'
import type { Environment, SceneDoc } from '@shared/scene'
import { ColorField, Field, NumberField, Section } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { CommitInput } from './EntityHeader'
import { clampNumber, commitScene, makeGesture } from './edit'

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

/** Shown when nothing is selected: scene name and environment. */
export function SceneSettings() {
  const name = useSceneStore((s) => s.doc?.name ?? '')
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
