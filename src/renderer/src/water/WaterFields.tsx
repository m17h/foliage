/**
 * The water controls shared by a tile map's water and a Water area: the
 * things people change most (reflections and how strong, waves calm or
 * lively, color, clearness), the rest under More (ripple, how deep the
 * reflection reaches, wobble, shimmer, the splash effect, clouds seen from
 * above). Live in the view and in Play; each drag is one undo step.
 *
 * Where the values live is up to the caller (`WaterBinding`): the scene's
 * objects (Water area) or the tile map's file.
 */
import { Checkbox, ColorField, Field, More, SegmentedControl, Slider } from '@/components/ui'
import { WATER_DEFAULTS, WAVES_CALM, WAVES_LIVELY, type ResolvedWater, type WaterSettings } from '@shared/water/format'
import type { Gesture } from '@/panels/inspector/edit'
import { EffectParamPicker } from '@/effects/EffectParamPicker'

export interface WaterBinding {
  /** The primary's settings, defaults filled in. */
  values: ResolvedWater
  /** What is actually set (a dot on More when something under it changed). */
  raw: WaterSettings
  /** Settings that differ between the selected objects. */
  mixed?: Partial<Record<keyof ResolvedWater, boolean>>
  gesture<K extends keyof ResolvedWater>(key: K): Gesture<ResolvedWater[K]>
}

const MORE_KEYS: (keyof WaterSettings)[] = ['ripple', 'fade', 'wobble', 'shimmer', 'splash', 'sky']

function Amount({ binding, field, label, disabled }: { binding: WaterBinding; field: 'strength' | 'clearness' | 'ripple' | 'fade' | 'wobble' | 'shimmer' | 'waves'; label: string; disabled?: boolean }) {
  const g = binding.gesture(field)
  return (
    <Slider
      value={binding.values[field]}
      mixed={binding.mixed?.[field]}
      min={0}
      max={1}
      step={0.01}
      precision={2}
      withInput
      dimmed={disabled}
      marks={[WATER_DEFAULTS[field]]}
      aria-label={label}
      onChangeStart={g.begin}
      onChange={g.live}
      onChangeEnd={g.end}
      onCommit={g.commit}
      onReset={() => g.commit(WATER_DEFAULTS[field])}
    />
  )
}

export function WaterFields({ binding, view, moreId }: { binding: WaterBinding; view: 'side' | 'top'; moreId: string }) {
  const v = binding.values
  const side = view === 'side'
  const reflect = binding.gesture('reflect')
  const waves = binding.gesture('waves')
  const color = binding.gesture('color')
  const splash = binding.gesture('splash')
  const sky = binding.gesture('sky')
  const lively = v.waves >= (WAVES_CALM + WAVES_LIVELY) / 2
  const changedMore = MORE_KEYS.some((k) => binding.raw[k] !== undefined)
  return (
    <>
      <Field label="Reflections" hint={side ? 'Mirrors what is above the water' : 'Things at the edge show upside down in the water'}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Checkbox checked={binding.mixed?.reflect ? 'indeterminate' : v.reflect} aria-label="Reflections" onCheckedChange={(on) => reflect.commit(on === true)} />
          <div className="min-w-0 flex-1">
            <Amount binding={binding} field="strength" label="Reflection strength" disabled={!v.reflect} />
          </div>
        </div>
      </Field>
      {side ? (
        <Field label="Waves" hint="How the surface moves when things go in and with the wind (waves move in Play)">
          <SegmentedControl
            value={binding.mixed?.waves ? '' : lively ? 'lively' : 'calm'}
            onValueChange={(value) => waves.commit(value === 'lively' ? WAVES_LIVELY : WAVES_CALM)}
            options={[
              { value: 'calm', label: 'Calm' },
              { value: 'lively', label: 'Lively' },
            ]}
            fullWidth
          />
        </Field>
      ) : null}
      <Field label="Color">
        <ColorField value={v.color} mixed={binding.mixed?.color} className="flex-1" aria-label="Water color" onChangeStart={color.begin} onChange={color.live} onChangeEnd={color.end} onCommit={color.commit} />
      </Field>
      <Field label="Clearness" hint="1: crystal clear; lower: what is under it fades into the water's color">
        <Amount binding={binding} field="clearness" label="Water clearness" />
      </Field>
      <More id={moreId} changed={changedMore}>
        {side ? (
          <Field label="Wave size" hint="Any amount between still and lively">
            <Amount binding={binding} field="waves" label="Wave size" />
          </Field>
        ) : null}
        <Field label="Ripple" hint="How much the reflection ripples (0: a still mirror)">
          <Amount binding={binding} field="ripple" label="Ripple" disabled={!v.reflect} />
        </Field>
        {side ? (
          <Field label="Reach" hint="How far down the reflection shows before it fades">
            <Amount binding={binding} field="fade" label="Reflection reach" disabled={!v.reflect} />
          </Field>
        ) : null}
        <Field label="Wobble" hint="How much what is under the surface wobbles">
          <Amount binding={binding} field="wobble" label="Wobble" />
        </Field>
        <Field label="Shimmer" hint="Light dancing under the surface">
          <Amount binding={binding} field="shimmer" label="Shimmer" />
        </Field>
        {side ? (
          <Field label="Splash" hint="Plays where something falls in fast">
            <EffectParamPicker
              value={v.splash}
              mixed={!!binding.mixed?.splash}
              defaultValue={WATER_DEFAULTS.splash}
              description="Plays where something falls into the water fast."
              aria-label="Splash effect"
              onChange={(ref) => splash.commit(ref)}
            />
          </Field>
        ) : (
          <Checkbox checked={binding.mixed?.sky ? 'indeterminate' : v.sky} label="Clouds reflect in it" onCheckedChange={(on) => sky.commit(on === true)} />
        )}
      </More>
    </>
  )
}
