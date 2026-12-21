/**
 * Scene settings > Sound: one calm row for the music (a file or none) and
 * one for the ambience (Automatic follows the mood, the weather and the time
 * of day, and says what it chose). Volumes, whether things make their own
 * sounds (effects, weather, water, footsteps) and the scene's volume are
 * under More. Scenes made before sound existed say so and offer one button.
 */
import { useMemo } from 'react'
import { Music2, SlidersHorizontal, Volume2, X } from 'lucide-react'
import { AMBIENCE_CHOICES, AMBIENCE_LABELS, autoAmbience, SceneSoundSchema, type AmbienceChoice, type SceneSound } from '@shared/sound/scene'
import { Button, Field, IconButton, More, Section, Select, Slider, Switch } from '@/components/ui'
import { makeGesture } from '@/panels/inspector/edit'
import { useSceneStore } from '@/store/scene'
import { SliderSource } from '@/sliders/MakeSlider'
import { openSoundPicker, PlayButton } from './SoundPicker'
import { useSoundName } from '@/sounds-page/names'
import { openSoundsPage } from '@/sounds-page/ui-store'
import { patchSceneSound, turnSceneSoundOn } from './actions'

type VolumeField = 'ambienceVolume' | 'musicVolume' | 'volume'

function useVolumeGesture(field: VolumeField, label: string) {
  return useMemo(
    () =>
      makeGesture<number>({
        label: () => label,
        apply: (doc, value) => {
          const current = (doc.environment as { sound?: unknown }).sound
          const next = SceneSoundSchema.safeParse({ ...(current && typeof current === 'object' ? current : {}), [field]: value })
          return next.success ? { ...doc, environment: { ...doc.environment, sound: next.data } } : doc
        },
      }),
    [field, label],
  )
}

function VolumeRow({ field, label, hint, value }: { field: VolumeField; label: string; hint: string; value: number }) {
  const gesture = useVolumeGesture(field, `Change ${label.toLowerCase()}`)
  return (
    <Field label={label} hint={hint}>
      <SliderSource address={{ on: ['environment'], field: `sound.${field}`, label, min: 0, max: 1, step: 0.01 }}>
        <Slider
          value={value}
          min={0}
          max={1}
          step={0.01}
          withInput
          precision={2}
          className="flex-1"
          aria-label={label}
          onChangeStart={gesture.begin}
          onChange={(v) => gesture.live(v)}
          onChangeEnd={(v) => gesture.end(v)}
          onCommit={(v) => gesture.commit(v)}
        />
      </SliderSource>
    </Field>
  )
}

function SoundName({ sound }: { sound: string }) {
  return useSoundName(sound)
}

export function SceneSoundSection() {
  const raw = useSceneStore((s) => (s.doc?.environment as { sound?: unknown } | undefined)?.sound)
  const environment = useSceneStore((s) => s.doc?.environment ?? null)
  const mode = useSceneStore((s) => s.doc?.mode ?? '3d')
  const hasTerrain = useSceneStore((s) => !!s.doc?.entities.some((e) => e.components.terrain))
  if (!environment) return null
  if (raw === undefined || raw === null) {
    return (
      <Section title="Sound" icon={Volume2} storageKey="inspector.sceneSound">
        <p className="pb-2 text-xs text-fg-muted">This scene is silent: it was made before Foliage had sound. Turn it on for ambience, music and sounds that effects, weather and footsteps make.</p>
        <div className="flex justify-end pb-1">
          <Button size="sm" variant="secondary" icon={Volume2} onClick={turnSceneSoundOn} data-testid="scene-sound-on">
            Turn on sound
          </Button>
        </div>
      </Section>
    )
  }
  const sound: SceneSound = SceneSoundSchema.parse(raw)
  const chosen = autoAmbience(environment, { mode, terrain: hasTerrain, trees: hasTerrain })
  const changed = sound.ambienceVolume !== 0.6 || sound.musicVolume !== 0.6 || sound.volume !== 1 || !sound.automatic

  return (
    <Section title="Sound" icon={Volume2} storageKey="inspector.sceneSound">
      <Field label="Music" hint="A track that plays, looping, while this scene runs">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            onClick={() => openSoundPicker((ref) => patchSceneSound('Change scene music', { music: ref }), { title: 'Choose the music', only: 'music' })}
            className="flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line px-2 text-left text-xs transition-colors duration-100 ease-out hover:border-line-strong"
            data-testid="scene-music"
          >
            <Music2 size={12} strokeWidth={1.75} className="shrink-0 text-fg-subtle" aria-hidden />
            <span className={sound.music ? 'truncate text-fg' : 'truncate text-fg-subtle'}>{sound.music ? <SoundName sound={sound.music} /> : 'None'}</span>
          </button>
          {sound.music ? (
            <>
              <PlayButton sound={sound.music} />
              <IconButton label="Change this music" icon={SlidersHorizontal} onClick={() => openSoundsPage(sound.music)} />
              <IconButton label="No music" icon={X} onClick={() => patchSceneSound('Remove scene music', { music: '' })} />
            </>
          ) : null}
        </div>
      </Field>
      <Field label="Ambience" hint="The background sound of the place">
        <Select<AmbienceChoice>
          value={sound.ambience}
          options={AMBIENCE_CHOICES.map((a) => ({ value: a, label: a === 'auto' ? `Automatic (${chosen ? AMBIENCE_LABELS[chosen] : 'none'})` : AMBIENCE_LABELS[a] }))}
          className="flex-1"
          aria-label="Ambience"
          onValueChange={(v) => patchSceneSound(`Ambience: ${AMBIENCE_LABELS[v]}`, { ambience: v })}
        />
      </Field>
      <More id="inspector.sceneSound" changed={changed}>
        <VolumeRow field="ambienceVolume" label="Ambience volume" hint="How loud the ambience is" value={sound.ambienceVolume} />
        <VolumeRow field="musicVolume" label="Music volume" hint="How loud the music is" value={sound.musicVolume} />
        <Field label="Own sounds" hint="Effects, weather, water and footsteps make their sounds by themselves">
          <Switch checked={sound.automatic} aria-label="Things make their own sounds" onCheckedChange={(on) => patchSceneSound(on ? 'Turn on automatic sounds' : 'Turn off automatic sounds', { automatic: on })} />
        </Field>
        <VolumeRow field="volume" label="Scene volume" hint="Everything this scene plays" value={sound.volume} />
      </More>
    </Section>
  )
}
