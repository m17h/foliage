/**
 * Hand controls for shadows from 2D light (layers2d/shadows.ts):
 *   - SceneShadowsField: the 2D Look's "Shadows" switch and softness, with a
 *     note when no layer that moves with the world is lit (where they fall);
 *   - ShadowQualityField: their quality (the Look's More, with how light falls);
 *   - LightShadowsField: a light's "Casts shadows" (2D);
 *   - SpriteShadowFallsField / SpriteBlocksLightField / SpriteBlocksWithField:
 *     a sprite shadow that leans away from lights, and sprites that block light;
 *   - TilemapShadowFields: a tile map's walls block light, per terrain.
 * Every edit is one undo step (sliders: one per drag), live in the viewport and
 * the paused game like the rest of the Look.
 */
import { memo, useMemo } from 'react'
import { Checkbox, Field, NumberField, Select, Slider, Switch } from '@/components/ui'
import { SliderSource } from '@/sliders/MakeSlider'
import { useSceneStore } from '@/store/scene'
import { applyToEntities, makeGesture } from '@/panels/inspector/edit'
import { withLayers } from '@shared/layers2d/ops'
import { defaultShadows2d, groundOf, SHADOW_QUALITIES, type ShadowQuality } from '@shared/layers2d/shadows'
import { defaultOccluder, OCCLUDER_LABELS, OCCLUDER_SHAPES, setSceneShadows, shadowsCanShow } from '@shared/layers2d/shadow-ops'
import type { SceneDoc, SpriteComponent } from '@shared/scene'
import type { TilemapDoc } from '@shared/tilemap/format'
import { builtinTerrain } from '@shared/tilemap/terrains'
import { setTerrainBlocksLight, setTilemapBlocksLight } from '@/tilemap/light-actions'

// --- the scene ---------------------------------------------------------------------------

const softnessGesture = makeGesture<number>({ label: () => 'Edit shadows', apply: (doc, value) => setSceneShadows(doc, { softness: value }) })

/** "Shadows" in a 2D scene's Look: lights cast shadows from what blocks light. */
export function SceneShadowsField() {
  const shadows = useSceneStore((s) => s.doc?.environment.light2d?.shadows)
  const canShow = useSceneStore((s) => (s.doc ? shadowsCanShow(s.doc) : false))
  const on = !!shadows?.on
  return (
    <>
      <Field label="Shadows" hint="Shadows from lights: walls, solid tiles and objects that block light cast soft shadows">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Switch
            checked={on}
            onCheckedChange={(next) => useSceneStore.getState().commit(next ? 'Turn on shadows from lights' : 'Turn off shadows from lights', (doc) => setSceneShadows(doc, { on: next }))}
            aria-label="Shadows from lights"
            data-testid="scene-shadows"
          />
          {on ? (
            <SliderSource address={{ on: ['environment'], field: 'light2d.shadows.softness', label: 'Shadow softness', min: 0, max: 1, step: 0.01 }}>
              <Slider
                value={shadows?.softness ?? defaultShadows2d().softness}
                min={0}
                max={1}
                step={0.01}
                aria-label="Shadow softness"
                className="min-w-0 flex-1"
                onChangeStart={softnessGesture.begin}
                onChange={softnessGesture.live}
                onChangeEnd={softnessGesture.end}
                onCommit={softnessGesture.commit}
              />
            </SliderSource>
          ) : null}
        </div>
      </Field>
      {on && !canShow ? (
        <p className="pb-1 pl-[calc(var(--field-label-width,80px)+8px)] text-xs text-fg-subtle" data-testid="scene-shadows-note">
          Shadows fall where 2D light does: pick Dusk, Night or Cave above, or light the World layer.
        </p>
      ) : null}
    </>
  )
}

const QUALITY_LABELS: Record<ShadowQuality, string> = { auto: 'With the scene', low: 'Low (3 lights)', medium: 'Medium (6 lights)', high: 'High (6, sharper)' }

/** Shadow quality, beside how light falls (the Look's More). Only while shadows are on. */
export function ShadowQualityField() {
  const shadows = useSceneStore((s) => s.doc?.environment.light2d?.shadows)
  if (!shadows?.on) return null
  return (
    <Field label="Shadow quality" hint="How sharp shadows are and how many lights cast them at once">
      <Select
        value={shadows.quality}
        onValueChange={(value) => useSceneStore.getState().commit('Change shadow quality', (doc) => setSceneShadows(doc, { quality: value as ShadowQuality }))}
        options={SHADOW_QUALITIES.map((q) => ({ value: q, label: QUALITY_LABELS[q] }))}
        aria-label="Shadow quality"
        className="flex-1"
      />
    </Field>
  )
}

// --- lights ------------------------------------------------------------------------------

/** "Casts shadows" of a light in a 2D scene (its `shadows`; omitted: it does). */
export function LightShadowsField({ ids }: { ids: readonly string[] }) {
  const values = useSceneStore((s) =>
    ids
      .map((id) => s.doc?.entities.find((e) => e.id === id)?.components.light)
      .filter((l) => l && l.kind !== 'ambient')
      .map((l) => (l!.shadows === false ? 0 : 1))
      .join(''),
  )
  if (!values) return null
  const checked = values.includes('1') && values.includes('0') ? 'indeterminate' : values.startsWith('1')
  return (
    <Field label="Shadows" hint="2D: this light casts shadows from walls, solid tiles and objects that block light (when the scene's Shadows are on)">
      <Checkbox
        checked={checked}
        label="Casts shadows"
        onCheckedChange={(next) =>
          useSceneStore.getState().commit(next === true ? 'Light casts shadows' : 'Light casts no shadows', (doc) =>
            applyToEntities(doc, ids, (e) => {
              const light = e.components.light
              if (!light || light.kind === 'ambient') return null
              const { shadows: _old, ...rest } = light
              return { components: { light: next === true ? rest : { ...rest, shadows: false } } }
            }),
          )
        }
      />
    </Field>
  )
}

// --- sprites ------------------------------------------------------------------------------

function commitSprite(ids: readonly string[], label: string, patch: (sprite: SpriteComponent, doc: SceneDoc) => Partial<SpriteComponent>): void {
  useSceneStore.getState().commit(label, (doc) => {
    const layered = withLayers(doc)
    return applyToEntities(layered, ids, (e) => {
      const sprite = e.components.sprite
      if (!sprite) return null
      const next: Record<string, unknown> = { ...sprite, ...patch(sprite, layered) }
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
      return { components: { sprite: next } }
    })
  })
}

/** Where a sprite's shadow falls: at its offset, or away from the lights near it. Shown while it has a shadow. */
export const SpriteShadowFallsField = memo(function SpriteShadowFallsField({ ids, sprite }: { ids: readonly string[]; sprite: SpriteComponent }) {
  const shadow = sprite.shadow
  if (!shadow) return null
  return (
    <Field label="Falls" hint="Where the shadow falls. Away from lights: it leans away from the lights near it (up to three), longer the lower and farther they are">
      <Select
        value={shadow.mode === 'lights' ? 'lights' : 'drop'}
        onValueChange={(value) =>
          commitSprite(ids, value === 'lights' ? 'Shadow follows lights' : 'Shadow at its offset', (s) => {
            if (!s.shadow) return {}
            const { mode: _old, ...rest } = s.shadow
            return { shadow: value === 'lights' ? { ...rest, mode: 'lights' } : rest }
          })
        }
        options={[
          { value: 'drop', label: 'Where it is set' },
          { value: 'lights', label: 'Away from lights' },
        ]}
        aria-label="Where the shadow falls"
        className="flex-1"
        data-testid="sprite-shadow-falls"
      />
    </Field>
  )
})

/** "Blocks light": the sprite stops 2D light (when the scene's shadows are on). */
export const SpriteBlocksLightField = memo(function SpriteBlocksLightField({ ids, sprite }: { ids: readonly string[]; sprite: SpriteComponent }) {
  const sceneOn = useSceneStore((s) => !!s.doc?.environment.light2d?.shadows?.on)
  return (
    <Field label="Blocks light" hint={sceneOn ? 'Lights cast shadows behind it (the shape is under More)' : "Lights cast shadows behind it when the scene's Shadows are on (Look)"}>
      <Switch
        checked={!!sprite.occluder}
        onCheckedChange={(on) => commitSprite(ids, on ? 'Object blocks light' : 'Light passes the object', (_s, doc) => ({ occluder: on ? defaultOccluder(groundOf(doc)) : undefined }))}
        aria-label="Blocks light"
        data-testid="sprite-blocks-light"
      />
    </Field>
  )
})

/** What part of a sprite blocks light (its More). */
export const SpriteBlocksWithField = memo(function SpriteBlocksWithField({ ids, sprite }: { ids: readonly string[]; sprite: SpriteComponent }) {
  const occluder = sprite.occluder
  const size = useMemo(
    () =>
      makeGesture<number>({
        label: () => 'Edit how the object blocks light',
        apply: (doc, value) =>
          applyToEntities(doc, ids, (e) => {
            const s = e.components.sprite
            if (!s?.occluder) return null
            return { components: { sprite: { ...s, occluder: { ...s.occluder, size: [value, s.occluder.size?.[1] ?? 0.3] } } } }
          }),
      }),
    [ids],
  )
  const height = useMemo(
    () =>
      makeGesture<number>({
        label: () => 'Edit how the object blocks light',
        apply: (doc, value) =>
          applyToEntities(doc, ids, (e) => {
            const s = e.components.sprite
            if (!s?.occluder) return null
            return { components: { sprite: { ...s, occluder: { ...s.occluder, size: [s.occluder.size?.[0] ?? 0.6, value] } } } }
          }),
      }),
    [ids],
  )
  if (!occluder) return null
  return (
    <>
      <Field label="Blocks with" hint="Seen from above, a box at its base suits things that stand (trees, pillars, crates); its whole shape suits side views">
        <Select
          value={occluder.shape ?? 'art'}
          onValueChange={(value) => commitSprite(ids, 'Change how the object blocks light', (s) => ({ occluder: { ...defaultOccluder('side', value as 'art' | 'box'), ...(s.occluder?.size ? { size: s.occluder.size } : {}), shape: value as 'art' | 'box' } }))}
          options={OCCLUDER_SHAPES.map((shape) => ({ value: shape, label: OCCLUDER_LABELS[shape] }))}
          aria-label="What blocks light"
          className="flex-1"
        />
      </Field>
      {occluder.shape === 'box' ? (
        <Field label="Box" hint="Its width and height, as parts of the art's frame (it sits at the bottom middle)">
          <div className="flex min-w-0 flex-1 gap-1">
            <NumberField value={occluder.size?.[0] ?? 0.6} min={0.05} max={1} step={0.05} precision={2} label="W" aria-label="Box width" className="min-w-0 flex-1" onScrubStart={size.begin} onChange={size.live} onScrubEnd={size.end} onCommit={size.commit} />
            <NumberField value={occluder.size?.[1] ?? 0.3} min={0.05} max={1} step={0.05} precision={2} label="H" aria-label="Box height" className="min-w-0 flex-1" onScrubStart={height.begin} onChange={height.live} onScrubEnd={height.end} onCommit={height.commit} />
          </div>
        </Field>
      ) : null}
    </>
  )
})

// --- tile maps ----------------------------------------------------------------------------

/** A tile map's walls block light, and per terrain (its More). */
export function TilemapShadowFields({ file, doc }: { file: string; doc: TilemapDoc }) {
  const on = doc.blocksLight !== false
  // Terrains whose tiles are solid (the ones that can block light), in the map's order.
  const solid = doc.terrains.filter((t) => {
    const spec = builtinTerrain(t.source ?? t.id)
    const blocks = t.blocks ?? spec?.blocks ?? false
    const water = t.water ?? spec?.water ?? false
    return blocks && !water && spec?.kind !== 'slope'
  })
  return (
    <div className="flex flex-col gap-1" data-testid="tilemap-shadows">
      <Checkbox checked={on} label="Walls block light" onCheckedChange={(v) => setTilemapBlocksLight(file, v === true)} />
      {on && solid.length > 1 ? (
        <div className="flex flex-col gap-1 pl-6">
          {solid.map((t) => (
            <Checkbox key={t.id} checked={t.blocksLight !== false} label={builtinTerrain(t.source ?? t.id)?.name ?? t.id} onCheckedChange={(v) => setTerrainBlocksLight(file, t.id, v === true)} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
