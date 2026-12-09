/**
 * The sprite's sway (Sprite section): "Sway in the wind" on or off, and once
 * on, how much and where it is held (plants keep their base, banners and
 * vines hang from their top, lanterns bob), above the section's More. In the
 * section's More (SpriteSwayMoreFields, while it sways): how much things
 * passing through push it, how stiff it is, how fast it flutters and an
 * optional rustle effect. It moves in Play, and in the view while effects
 * play (▶ turns View › Play effects on: every effect, the weather and sway
 * move). Several selected objects are set at once.
 */
import { Play, Square } from 'lucide-react'
import type { Entity, SpriteComponent } from '@shared/scene'
import { DEFAULT_SWAY, nextSway, SWAY_ANCHOR_LABELS, SWAY_ANCHORS, type SpriteSway, type SwayAnchor } from '@shared/sway'
import { Field, IconButton } from '@/components/ui'
import type { EntityPatch } from '@shared/scene-ops'
import { effectsPreview } from '@/effects/preview'
import { EffectParamPicker } from '@/effects/EffectParamPicker'
import { BoundCheckbox, BoundNumber, BoundSelect, BoundSlider, useBoundGesture, type Apply } from './bound-fields'
import { swayPatch } from './sway-actions'

/** Turns sway on (with a guess of how it is held) or off, for each selected sprite. */
const SWAY_ON: Apply<boolean> = swayPatch

function setSway<K extends keyof SpriteSway>(key: K): Apply<SpriteSway[K]> {
  return (entity: Entity, value: SpriteSway[K]): EntityPatch | null => {
    const sprite = entity.components.sprite as SpriteComponent | undefined
    if (!sprite?.sway) return null
    const next = nextSway(sprite.sway, { [key]: value } as Partial<SpriteSway>)
    if (JSON.stringify(next) === JSON.stringify(sprite.sway)) return null
    return { components: { sprite: { ...sprite, sway: next } } }
  }
}

const AMOUNT = setSway('amount')
const ANCHOR = setSway('anchor')
const TOUCH = setSway('touch')
const STIFFNESS = setSway('stiffness')
const SPEED = setSway('speed')
const RUSTLE = setSway('rustle')
const ANCHOR_OPTIONS = SWAY_ANCHORS.map((value) => ({ value, label: SWAY_ANCHOR_LABELS[value] }))

/** Every sway setting filled in (a scene written by hand may give only some). */
const filled = (comps: readonly SpriteComponent[]) => comps.map((c) => ({ ...DEFAULT_SWAY, ...c.sway }))

/** A swaying sprite has settings of its More changed from the defaults (the section's More shows a dot). */
export function swayMoreChanged(comps: readonly SpriteComponent[]): boolean {
  const sways = filled(comps)
  return comps.some((c, i) => !!c.sway && (sways[i]!.touch !== DEFAULT_SWAY.touch || sways[i]!.stiffness !== DEFAULT_SWAY.stiffness || sways[i]!.speed !== DEFAULT_SWAY.speed || !!sways[i]!.rustle))
}

export function SpriteSwayFields({ ids, comps, label }: { ids: readonly string[]; comps: readonly SpriteComponent[]; label: () => string }) {
  const on = comps.map((c) => !!c.sway)
  const all = on.every(Boolean)
  const playing = effectsPreview((s) => s.all)
  const sways = filled(comps)
  const pick = <K extends keyof SpriteSway>(key: K) => sways.map((s) => s[key])
  return (
    <>
      <Field label="Sway" hint="Leans with the scene's wind (Weather sets it), with gusts that run across the scene, and bends when something walks through it. Moves in Play, and here while effects play (▶)">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <div className="min-w-0 flex-1">
            <BoundCheckbox ids={ids} values={on} label={label} apply={SWAY_ON} text="Sway in the wind" aria-label="Sway in the wind" />
          </div>
          <IconButton
            label={playing ? 'Stop effects in the view' : 'Play effects in the view (sway, weather, effects)'}
            icon={playing ? Square : Play}
            onClick={() => effectsPreview.getState().toggle()}
            data-testid="sprite-sway-preview"
          />
        </div>
      </Field>
      {all ? (
        <>
          <Field label="Amount" hint="How far it moves: 0.5 suits most plants, 1 a lot">
            <BoundSlider ids={ids} values={pick('amount')} label={label} apply={AMOUNT} min={0} max={2} step={0.05} aria-label="Sway amount" />
          </Field>
          <Field label="Held at" hint="Which part stays put: plants keep their base, banners and vines hang from their top, a float bobs as a whole">
            <BoundSelect<SwayAnchor> ids={ids} values={pick('anchor')} label={label} apply={ANCHOR} options={ANCHOR_OPTIONS} aria-label="Sway held at" />
          </Field>
        </>
      ) : null}
    </>
  )
}

/** The rest of a swaying sprite's settings, in the Sprite section's More (only while every selected sprite sways). */
export function SpriteSwayMoreFields({ ids, comps, label }: { ids: readonly string[]; comps: readonly SpriteComponent[]; label: () => string }) {
  const rustle = useBoundGesture<string | undefined>(ids, label, RUSTLE)
  if (!comps.length || !comps.every((c) => !!c.sway)) return null
  const sways = filled(comps)
  const pick = <K extends keyof SpriteSway>(key: K) => sways.map((s) => s[key])
  const rustles = sways.map((s) => s.rustle ?? '')
  return (
    <>
      <div className="pt-1 text-xs font-medium text-fg-muted">Sway</div>
      <Field label="Touch" hint="How much characters and things moving through it push it aside (it springs back after)">
        <BoundSlider ids={ids} values={pick('touch')} label={label} apply={TOUCH} min={0} max={1} step={0.05} aria-label="Sway touch" />
      </Field>
      <Field label="Stiffness" hint="Soft things (tall grass, long banners) swing slowly and far; stiff ones (small shrubs) quickly">
        <BoundSlider ids={ids} values={pick('stiffness')} label={label} apply={STIFFNESS} min={0} max={1} step={0.05} aria-label="Sway stiffness" />
      </Field>
      <Field label="Flutter" hint="How fast its own small movement is: 1 normal, 2 twice as fast">
        <BoundNumber ids={ids} values={pick('speed')} label={label} apply={SPEED} min={0.1} max={4} step={0.1} scrubStep={0.01} precision={2} unit="×" aria-label="Sway flutter speed" />
      </Field>
      <Field label="Rustle" hint="An effect played where something pushes through it (a few leaves, dust). None by default">
        <EffectParamPicker
          value={rustles[rustles.length - 1] ?? ''}
          mixed={rustles.some((r) => r !== rustles[0])}
          onChange={(value) => rustle.commit(value || undefined)}
          description="Played where something pushes through it."
          aria-label="Rustle effect"
        />
      </Field>
    </>
  )
}
