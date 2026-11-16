/**
 * The inspector's Sound section: the sound (its waveform, a play button),
 * then what people change most: how loud, whether it loops, and whether it
 * comes from this object or is heard everywhere. Everything else is under
 * More: how far it is heard (the ring in the view), pitch, playing on start
 * or when an event happens, fading in, walls muffling it, its mix group, and
 * making your own copy of a built-in.
 */
import { useMemo } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import { Volume2 } from 'lucide-react'
import { isBuiltinSound, SOUND_GROUPS, SoundComponentSchema, type SoundComponent, type SoundGroup } from '@shared/sound/format'
import { builtinSound } from '@shared/sound/library'
import { GROUP_LABELS } from '@shared/sound/format'
import { Button, Field, More, Section, Select, Slider, Switch } from '@/components/ui'
import { CommitInput } from '@/panels/inspector/EntityHeader'
import { applyToEntities, commitEntities, makeGesture, useEntitySlice } from '@/panels/inspector/edit'
import { useSceneStore } from '@/store/scene'
import { SliderSource } from '@/sliders/MakeSlider'
import { Waveform } from './Waveform'
import { openSoundPicker, PlayButton } from './SoundPicker'
import { makeOwnSound, soundName, turnSceneSoundOn } from './actions'

function patchSound(ids: readonly string[], label: string, patch: Partial<SoundComponent> | ((c: SoundComponent) => Partial<SoundComponent>)) {
  commitEntities(label, ids, (entity) => {
    const current = (entity.components as { sound?: unknown }).sound
    if (!current) return null
    const change = typeof patch === 'function' ? patch(SoundComponentSchema.parse(current)) : patch
    const next = SoundComponentSchema.safeParse({ ...(current as object), ...change })
    return next.success ? { components: { sound: next.data } } : null
  })
}

function useSoundGesture(ids: readonly string[], key: keyof SoundComponent, label: string) {
  return useMemo(
    () =>
      makeGesture<number>({
        label: () => label,
        apply: (doc, value) =>
          applyToEntities(doc, ids, (entity) => {
            const current = (entity.components as { sound?: unknown }).sound
            if (!current) return null
            const next = SoundComponentSchema.safeParse({ ...(current as object), [key]: value })
            return next.success ? { components: { sound: next.data } } : null
          }),
      }),
    [ids, key, label],
  )
}

function NumberRow({ ids, field, label, hint, value, min, max, step, unit }: { ids: readonly string[]; field: 'volume' | 'radius' | 'pitch' | 'fadeIn'; label: string; hint: string; value: number; min: number; max: number; step: number; unit?: string }) {
  const gesture = useSoundGesture(ids, field, `Change sound ${label.toLowerCase()}`)
  return (
    <Field label={label} hint={hint}>
      <SliderSource address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: `sound.${field}`, label: `Sound ${label.toLowerCase()}`, min, max, step, unit }}>
        <Slider
          value={value}
          min={min}
          max={max}
          step={step}
          withInput
          precision={2}
          unit={unit}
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

const HEARD = [
  { value: 'near', label: 'Near this object' },
  { value: 'everywhere', label: 'Everywhere the same' },
] as const

export function SoundSection({ ids }: { ids: readonly string[] }) {
  const components = useEntitySlice(ids, (e) => (e.components as { sound?: unknown }).sound)
  const sceneSilent = useSceneStore((s) => !!s.doc && !(s.doc.environment as { sound?: unknown }).sound)
  const primary = components[components.length - 1]
  if (!primary) return null
  const c = SoundComponentSchema.parse(primary)
  const doc = isBuiltinSound(c.sound) ? builtinSound(c.sound.slice(8)) : null
  const loopsByDefault = doc?.loop ?? false
  const loops = c.loop ?? loopsByDefault
  const radius = c.radius ?? doc?.radius ?? 25
  const own = !isBuiltinSound(c.sound)
  const changed = c.radius !== undefined || c.pitch !== 1 || !c.autoplay || c.fadeIn > 0 || !c.muffle || !!c.on || !!c.group

  return (
    <Section title="Sound" icon={Volume2} storageKey="inspector.sound" help={<HelpButton topic="place.sound" />} actions={<PlayButton sound={c.sound} label="Listen" className="mr-1" />}>
      <div className="pt-1 pb-1">
        <button
          type="button"
          onClick={() => openSoundPicker((ref) => patchSound(ids, 'Change sound', { sound: ref }))}
          className="group flex w-full items-center gap-2 overflow-hidden rounded-md border border-line px-2 py-1.5 text-left transition-colors duration-100 ease-out hover:border-line-strong"
          data-testid="sound-choose"
        >
          <Waveform sound={c.sound} className="h-8 w-[72px] shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-fg">{soundName(c.sound)}</span>
            <span className="block truncate text-2xs text-fg-subtle">{own ? c.sound : 'Change…'}</span>
          </span>
        </button>
      </div>
      <NumberRow ids={ids} field="volume" label="Volume" hint="How loud it plays (1: as the sound is made)" value={c.volume} min={0} max={2} step={0.05} />
      <Field label="Loops" hint={loops ? 'Plays again and again' : 'Plays once'}>
        <Switch checked={loops} aria-label="Loops" onCheckedChange={(on) => patchSound(ids, on ? 'Loop the sound' : 'Play the sound once', { loop: on === loopsByDefault ? undefined : on })} />
      </Field>
      <Field label="Heard" hint="Near this object: louder close by, from its side. Everywhere the same: music in a room, a voice over a radio.">
        <Select<'near' | 'everywhere'>
          value={c.spatial ? 'near' : 'everywhere'}
          options={HEARD.map((h) => ({ value: h.value, label: h.label }))}
          className="flex-1"
          aria-label="Heard"
          onValueChange={(v) => patchSound(ids, v === 'near' ? 'Play the sound from the object' : 'Play the sound everywhere', { spatial: v === 'near' })}
        />
      </Field>
      <More id="inspector.sound" changed={changed}>
        {c.spatial ? <NumberRow ids={ids} field="radius" label="Heard within" hint="How far away it can still be heard (the ring in the view)" value={radius} min={1} max={Math.max(200, radius)} step={0.5} unit="m" /> : null}
        <NumberRow ids={ids} field="pitch" label="Pitch" hint="Lower or higher (and slower or faster)" value={c.pitch} min={0.25} max={3} step={0.01} />
        <Field label="On start" hint="Starts when the game starts (otherwise game code or an event plays it)">
          <Switch checked={c.autoplay} aria-label="Plays on start" onCheckedChange={(on) => patchSound(ids, on ? 'Play the sound on start' : 'Wait for game code', { autoplay: on })} />
        </Field>
        <Field label="Plays when" hint="Also plays whenever game code emits this event, e.g. door-opened">
          <CommitInput
            value={c.on ?? ''}
            placeholder="No event"
            aria-label="Plays when"
            className="flex-1"
            onCommit={(next) => patchSound(ids, 'Change when the sound plays', (cur) => ({ ...cur, on: next.trim() || undefined }))}
          />
        </Field>
        <NumberRow ids={ids} field="fadeIn" label="Fade in" hint="Seconds it takes to rise when it starts" value={c.fadeIn} min={0} max={10} step={0.1} unit="s" />
        {c.spatial ? (
          <Field label="Behind walls" hint="Sounds dull and quieter with something solid in between">
            <Switch checked={c.muffle} aria-label="Muffled behind walls" onCheckedChange={(on) => patchSound(ids, on ? 'Muffle the sound behind walls' : 'Do not muffle the sound', { muffle: on })} />
          </Field>
        ) : null}
        <Field label="Group" hint="Which volume it follows in the game's sound settings">
          <Select<string>
            value={c.group ?? 'auto'}
            options={[{ value: 'auto', label: `Automatic (${GROUP_LABELS[(doc?.group ?? 'effects') as SoundGroup]})` }, 'separator', ...SOUND_GROUPS.map((g) => ({ value: g, label: GROUP_LABELS[g] }))]}
            className="flex-1"
            aria-label="Group"
            onValueChange={(v) => patchSound(ids, 'Change the sound group', (cur) => ({ ...cur, group: v === 'auto' ? undefined : (v as SoundGroup) }))}
          />
        </Field>
        {!own ? (
          <div className="flex justify-end pt-1">
            <Button size="sm" variant="secondary" onClick={() => void makeOwnSound(ids, c.sound)}>
              Make my own from this…
            </Button>
          </div>
        ) : null}
      </More>
      {sceneSilent ? <SceneSilentNote /> : null}
    </Section>
  )
}

/** The object's sound plays; but scenes from before sound existed do not make sounds by themselves. */
function SceneSilentNote() {
  return (
    <p className="px-0 pt-1.5 pb-0.5 text-2xs text-fg-subtle">
      This sound plays. The scene's own sounds (ambience, effects, footsteps) are off.{' '}
      <button type="button" className="text-accent hover:underline" onClick={turnSceneSoundOn}>
        Turn them on
      </button>
    </p>
  )
}
