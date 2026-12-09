/**
 * The inspector's Effect section: which effect (with its moving picture),
 * then what people change most: amount, size, speed, color and looping.
 * Everything else is one step away under More: plays on start, its light,
 * pixel art or smooth, following a bone, a fixed seed, its impact (shake,
 * flash, freeze), making your own copy, the project's effect style, and
 * playing every effect in the view. A warning shows when the scene's effects
 * can reach more particles than the project's budget. The selected object's effect plays
 * in the viewport while it is selected.
 */
import { useMemo } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import { BookmarkPlus, ChevronDown, Play, Sparkles } from 'lucide-react'
import { EffectComponentSchema, EFFECT_STYLES, isBuiltinEffect, type EffectComponent, type EffectStyle } from '@shared/effects/format'
import { builtinEffect } from '@shared/effects/library'
import { Button, ColorField, Field, IconButton, More, Section, SegmentedControl, Slider, Switch } from '@/components/ui'
import { CommitInput } from '@/panels/inspector/EntityHeader'
import { commitEntities, makeGesture, applyToEntities, useEntitySlice } from '@/panels/inspector/edit'
import { getViewportHandle } from '@/viewport/handle'
import { useSceneStore } from '@/store/scene'
import { EffectThumbnail, openEffectPicker } from './EffectPicker'
import { makeOwnEffect } from './actions'
import { effectsPreview } from './preview'
import { SliderSource } from '@/sliders/MakeSlider'
import { EffectSoundRow, EffectSoundVolumeRow } from '@/sound/EffectSoundRow'
import { useEffectFile } from './effect-files'
import { ImpactFields } from './ImpactFields'
import { EffectStyleRow, SceneBudgetWarning } from './EffectStyleCard'
import { EntityPicker } from '@/panels/inspector/EntityPicker'
import { effectRefOf } from '@shared/effects/refs'
import { saveToMyEffects } from './my-effects'

const STYLE_LABELS: Record<EffectStyle, string> = { auto: 'Automatic', smooth: 'Smooth', pixel: 'Pixel art' }

function effectName(ref: string): string {
  if (isBuiltinEffect(ref)) return builtinEffect(ref.slice(8))?.name ?? ref
  return ref.split('/').pop()?.replace(/\.effect\.json$/i, '') ?? ref
}

function patchEffect(ids: readonly string[], label: string, patch: Partial<EffectComponent> | ((c: EffectComponent) => Partial<EffectComponent>)) {
  commitEntities(label, ids, (entity) => {
    const current = entity.components.effect
    if (!current) return null
    const change = typeof patch === 'function' ? patch(EffectComponentSchema.parse(current)) : patch
    const next = EffectComponentSchema.safeParse({ ...current, ...change })
    return next.success ? { components: { effect: next.data } } : null
  })
}

function useEffectGesture(ids: readonly string[], key: keyof EffectComponent, label: string) {
  return useMemo(
    () =>
      makeGesture<number | string>({
        label: () => label,
        apply: (doc, value) =>
          applyToEntities(doc, ids, (entity) => {
            const current = entity.components.effect
            if (!current) return null
            const next = EffectComponentSchema.safeParse({ ...current, [key]: value })
            return next.success ? { components: { effect: next.data } } : null
          }),
      }),
    [ids, key, label],
  )
}

function NumberRow({ ids, field, label, hint, value, min, max, step, unit }: { ids: readonly string[]; field: 'amount' | 'size' | 'speed'; label: string; hint: string; value: number; min: number; max: number; step: number; unit?: string }) {
  const gesture = useEffectGesture(ids, field, `Change effect ${label.toLowerCase()}`)
  return (
    <Field label={label} hint={hint}>
      <SliderSource address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: `effect.${field}`, label: `Effect ${label.toLowerCase()}`, min, max, step, unit }}>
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

export function EffectSection({ ids }: { ids: readonly string[] }) {
  const components = useEntitySlice(ids, (e) => e.components.effect)
  const sceneIs2d = useSceneStore((s) => s.doc?.mode === '2d')
  const previewAll = effectsPreview((s) => s.all)
  const primary = components[components.length - 1]
  const color = useEffectGesture(ids, 'color', 'Change effect color')
  const primaryRef = primary ? EffectComponentSchema.safeParse(primary) : null
  const file = useEffectFile(primaryRef?.success && !isBuiltinEffect(primaryRef.data.effect) ? primaryRef.data.effect : null)
  if (!primary) return null
  const c = EffectComponentSchema.parse(primary)
  const doc = isBuiltinEffect(c.effect) ? builtinEffect(c.effect.slice(8)) : null
  const impactSet = !!(doc ?? file?.doc)?.impact
  // An effect with beams aims them: at another object, or at its own point.
  const beams = !!(doc ?? file?.doc)?.emitters.some((e) => e.beam)
  const self = ids[ids.length - 1]
  const loopsByDefault = (doc ?? file?.doc)?.loop ?? true
  const loops = c.loop ?? loopsByDefault
  const own = !isBuiltinEffect(c.effect)
  const changed = !c.autoplay || !c.light || c.style !== 'auto' || !!c.bone || c.seed !== undefined || c.speed !== 1 || c.loop !== undefined || impactSet
  const replay = () => {
    const id = ids[ids.length - 1]!
    const handle = getViewportHandle() as unknown as { sync?: { effects?: { replay(id: string): void } } } | null
    handle?.sync?.effects?.replay(id)
  }

  return (
    <Section
      title="Effect"
      icon={Sparkles}
      storageKey="inspector.effect"
      help={<HelpButton topic="place.effect" />}
      actions={<IconButton label="Play from the start" icon={Play} onClick={replay} />}
    >
      {/* The picker row every section uses (Material, Image...): a thumbnail, the name, a chevron; it opens the effect picker. */}
      <Field label="Effect" hint={own ? c.effect : 'Choose another effect (they play as you hover)'}>
        <button
          type="button"
          onClick={() => openEffectPicker((ref) => ref && patchEffect(ids, 'Change effect', { effect: ref }), { current: c.effect, ids })}
          aria-label={`Effect: ${effectName(c.effect)}`}
          className="flex h-6 w-full min-w-0 items-center gap-2 overflow-hidden rounded-md border border-line bg-raised pr-1.5 text-left text-sm text-fg hover:border-line-strong"
          data-testid="effect-choose"
        >
          <EffectThumbnail effect={c.effect} pixel={sceneIs2d} className="h-full w-8 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{effectName(c.effect)}</span>
          <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-subtle" />
        </button>
      </Field>
      <NumberRow ids={ids} field="amount" label="Amount" hint="How many particles" value={c.amount} min={0} max={3} step={0.05} />
      <NumberRow ids={ids} field="size" label="Size" hint="Scales the whole effect: particles, spread and light" value={c.size} min={0.1} max={5} step={0.05} />
      {beams ? (
        <Field label="Aims at" hint="Where its beams go: another object (they follow it), or the beam's own point">
          <EntityPicker
            value={typeof c.target === 'string' ? c.target : null}
            aria-label="Aims at"
            noneLabel="Its own point"
            filter={(entity) => entity.id !== self}
            onChange={(id) => patchEffect(ids, id ? 'Aim the effect’s beams' : 'Aim the beams at their own point', (cur) => ({ ...cur, target: id ?? undefined }))}
          />
        </Field>
      ) : null}
      <Field label="Color" hint="Recolors the whole effect around this color">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <SliderSource address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: 'effect.color', label: 'Effect color' }} color>
          <ColorField
            value={c.color ?? doc?.color ?? '#ffffff'}
            aria-label="Effect color"
            className="flex-1"
            onChangeStart={color.begin}
            onChange={(v) => color.live(v)}
            onChangeEnd={(v) => color.end(v)}
            onCommit={(v) => color.commit(v)}
          />
          </SliderSource>
          {c.color ? (
            <Button size="sm" variant="ghost" onClick={() => patchEffect(ids, 'Use the effect’s own colors', (cur) => ({ ...cur, color: undefined }))}>
              Original
            </Button>
          ) : null}
        </div>
      </Field>
      {/* The sound the effect carries (sound/EffectSoundRow). */}
      <EffectSoundRow ids={ids} effect={c.effect} />
      <SceneBudgetWarning />
      <More id="inspector.effect" changed={changed}>
        <EffectSoundVolumeRow ids={ids} effect={c.effect} />
        <NumberRow ids={ids} field="speed" label="Speed" hint="Plays faster or slower" value={c.speed} min={0} max={3} step={0.05} />
        <Field label="Loops" hint={loops ? 'Plays again and again' : 'Plays once, then stops'}>
          <Switch checked={loops} aria-label="Loops" onCheckedChange={(on) => patchEffect(ids, on ? 'Loop the effect' : 'Play the effect once', { loop: on === loopsByDefault ? undefined : on })} />
        </Field>
        <Field label="On start" hint="Starts when the game starts (otherwise game code plays it)">
          <Switch checked={c.autoplay} aria-label="Plays on start" onCheckedChange={(on) => patchEffect(ids, on ? 'Play on start' : 'Wait for game code', { autoplay: on })} />
        </Field>
        {doc?.light || own ? (
          <Field label="Light" hint="The light the effect gives off (fire glows on what is near)">
            <Switch checked={c.light} aria-label="Effect light" onCheckedChange={(on) => patchEffect(ids, on ? 'Turn on the effect light' : 'Turn off the effect light', { light: on })} />
          </Field>
        ) : null}
        <Field label="Style" hint="Automatic: pixel art in 2D scenes, smooth in 3D">
          <SegmentedControl<EffectStyle>
            value={c.style}
            options={EFFECT_STYLES.map((s) => ({ value: s, label: STYLE_LABELS[s] }))}
            fullWidth
            className="flex-1"
            aria-label="Style"
            onValueChange={(style) => patchEffect(ids, `Draw the effect as ${STYLE_LABELS[style].toLowerCase()}`, { style })}
          />
        </Field>
        <Field label="Follow bone" hint="A bone of this object's model to follow, e.g. hand_r">
          <CommitInput
            value={c.bone ?? ''}
            placeholder="None"
            aria-label="Follow bone"
            className="flex-1"
            onCommit={(next) => patchEffect(ids, 'Change the followed bone', (cur) => ({ ...cur, bone: next.trim() || undefined }))}
          />
        </Field>
        <Field label="Same every time" hint="Plays exactly the same way on every run (a fixed seed)">
          <Switch checked={c.seed !== undefined} aria-label="Same every time" onCheckedChange={(on) => patchEffect(ids, on ? 'Fix the effect’s randomness' : 'Vary the effect each run', (cur) => ({ ...cur, seed: on ? 1 + Math.floor(Math.random() * 99999) : undefined }))} />
        </Field>
        <Field label="In the view" hint="Play every effect and the weather in the editor, not only the selected ones">
          <Switch checked={previewAll} aria-label="Play every effect in the view" onCheckedChange={(on) => effectsPreview.getState().setAll(on)} />
        </Field>
        <ImpactFields ids={ids} effect={c.effect} />
        <EffectStyleRow />
        <div className="flex justify-end gap-1 pt-1">
          {/* Kept in my effects: in the effect picker of every project (my-effects.ts). */}
          <Button size="sm" variant="ghost" icon={BookmarkPlus} onClick={() => void saveToMyEffects(effectRefOf(c.effect))} data-testid="effect-save-mine">
            Save to my effects
          </Button>
          {!own ? (
            <Button size="sm" variant="secondary" onClick={() => void makeOwnEffect(ids, c.effect)}>
              Make my own from this…
            </Button>
          ) : null}
        </div>
      </More>
    </Section>
  )
}
