/**
 * The sound an effect carries (a campfire crackles, an explosion booms), in
 * the Effect section: which sound (its own, one picked for this object, or
 * none), a play button, and its volume under More. Built-in effects have
 * theirs in the library, project effects in their file's `sound` field; any
 * effect can be given one. In scenes whose own sounds are off it says so.
 */
import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { EffectComponentSchema, isBuiltinEffect, type EffectComponent } from '@shared/effects/format'
import { EFFECT_SOUNDS } from '@shared/sound/library'
import { soundRef } from '@shared/sound/format'
import { sceneSound } from '@shared/sound/scene'
import { buttonFieldSurface, Button, Field, IconButton, Slider } from '@/components/ui'
import { cn } from '@/lib/cn'
import { applyToEntities, commitEntities, makeGesture } from '@/panels/inspector/edit'
import { useSceneStore } from '@/store/scene'
import { SliderSource } from '@/sliders/MakeSlider'
import { loadEffectFresh } from '@/effects/effect-handlers'
import { openSoundPicker, PlayButton } from './SoundPicker'
import { soundName } from './actions'

const ownSounds = new Map<string, Promise<string | null>>()

/** The sound an effect brings by itself: the library's for built-ins, the file's `sound` for project effects. */
function useOwnSound(effect: string): string | null {
  const builtin = isBuiltinEffect(effect) ? (EFFECT_SOUNDS[effect.slice(8)] ?? null) : undefined
  const [own, setOwn] = useState<string | null>(null)
  useEffect(() => {
    if (builtin !== undefined) return
    let alive = true
    let entry = ownSounds.get(effect)
    if (!entry) {
      entry = loadEffectFresh(effect).then((r) => (r.doc.sound ? soundRef(r.doc.sound) : null), () => null)
      ownSounds.set(effect, entry)
      // A file may change (the AI added a sound): ask again next time.
      setTimeout(() => ownSounds.delete(effect), 3000)
    }
    void entry.then((s) => alive && setOwn(s))
    return () => {
      alive = false
    }
  }, [effect, builtin])
  return builtin !== undefined ? builtin : own
}

function useEffectComponent(ids: readonly string[]): EffectComponent | null {
  const raw = useSceneStore((s) => s.doc?.entities.find((e) => e.id === ids[ids.length - 1])?.components.effect)
  return raw ? EffectComponentSchema.parse(raw) : null
}

function patchSound(ids: readonly string[], label: string, sound: EffectComponent['sound']) {
  commitEntities(label, ids, (entity) => {
    const current = entity.components.effect
    if (!current) return null
    const parsed = EffectComponentSchema.safeParse({ ...current, sound })
    return parsed.success ? { components: { effect: parsed.data } } : null
  })
}

/** The first-view row: which sound, listen, silence. */
export function EffectSoundRow({ ids, effect }: { ids: readonly string[]; effect: string }) {
  const own = useOwnSound(effect)
  const c = useEffectComponent(ids)
  const automatic = useSceneStore((s) => !!sceneSound(s.doc?.environment)?.automatic)
  if (!c) return null
  const chosen = typeof c.sound === 'string' ? soundRef(c.sound) : null
  const silent = c.sound === false
  const sound = silent ? null : (chosen ?? own)
  const label = sound ? soundName(sound) : silent && own ? 'Silent' : 'None'
  const pick = () => openSoundPicker((ref) => patchSound(ids, 'Change the effect’s sound', ref === own ? undefined : ref), { title: 'Choose the effect’s sound' })
  return (
    <Field label="Sound" hint={automatic ? 'The sound this effect makes when the game runs' : 'This scene’s own sounds are off (Scene settings, Sound)'}>
      <div className="flex min-w-0 flex-1 items-center gap-1" data-testid="effect-sound">
        <button
          type="button"
          onClick={pick}
          disabled={!automatic}
          className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center px-2 text-left text-xs disabled:opacity-50')}
        >
          <span className={cn('truncate', sound && automatic ? 'text-fg' : 'text-fg-subtle')}>{automatic ? label : 'Off in this scene'}</span>
        </button>
        {automatic && sound ? (
          <>
            <PlayButton sound={sound} />
            <IconButton label="Silence this effect" icon={X} onClick={() => patchSound(ids, 'Silence the effect', false)} />
          </>
        ) : null}
        {automatic && (silent || chosen) && own ? (
          <Button size="sm" variant="ghost" onClick={() => patchSound(ids, 'Use the effect’s own sound', undefined)}>
            Original
          </Button>
        ) : null}
      </div>
    </Field>
  )
}

/** Under More: how loud the effect's sound is (only when it has one). */
export function EffectSoundVolumeRow({ ids, effect }: { ids: readonly string[]; effect: string }) {
  const own = useOwnSound(effect)
  const c = useEffectComponent(ids)
  const automatic = useSceneStore((s) => !!sceneSound(s.doc?.environment)?.automatic)
  const volume = useMemo(
    () =>
      makeGesture<number>({
        label: () => 'Change effect sound volume',
        apply: (doc, value) =>
          applyToEntities(doc, ids, (entity) => {
            const current = entity.components.effect
            if (!current) return null
            const next = EffectComponentSchema.safeParse({ ...current, soundVolume: value })
            return next.success ? { components: { effect: next.data } } : null
          }),
      }),
    [ids],
  )
  if (!c || !automatic || c.sound === false || !(typeof c.sound === 'string' || own)) return null
  return (
    <Field label="Sound volume" hint="How loud the effect’s sound is">
      <SliderSource address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: 'effect.soundVolume', label: 'Effect sound volume', min: 0, max: 2, step: 0.05 }}>
        <Slider
          value={c.soundVolume ?? 1}
          min={0}
          max={2}
          step={0.05}
          withInput
          precision={2}
          className="flex-1"
          aria-label="Effect sound volume"
          onChangeStart={volume.begin}
          onChange={(v) => volume.live(v)}
          onChangeEnd={(v) => volume.end(v)}
          onCommit={(v) => volume.commit(v)}
        />
      </SliderSource>
    </Field>
  )
}
