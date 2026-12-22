/**
 * The 2D layer parts of the inspector:
 *   - Look2DMoods / Look2DMore: the 2D scene's moods and the rest of its look
 *     (grade, bloom, vignette, screen effects, how light falls), inside the
 *     scene settings' Look section;
 *   - ObjectLayerField: which layer the selected objects are in;
 *   - SpriteLayeringSection ("Light and color"): per-sprite mixing, glow, shadow, outline,
 *     color overlay, gradient map, stacked images;
 *   - Light2DFields: softness and flicker of a light in 2D.
 * Every edit is one undo step (sliders: one per drag) and writes the
 * scene's layers when it had none (these need the layer compositor).
 */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useWindChanged } from '@/effects/WeatherFields'
import { Layers as LayersIcon, Plus, Sparkles, Trash2 } from 'lucide-react'
import { Button, Checkbox, ColorField, Field, IconButton, More, NumberField, Section, Select, Slider, Switch } from '@/components/ui'
import { cn } from '@/lib/cn'
import { GRADES, LookSchema, type GradeName, type Look } from '@shared/look/schema'
import {
  defaultLight2d,
  defaultScreen,
  GradientMapSchema,
  NORMAL_MODES,
  SPRITE_MIX_MODES,
  SpriteGlowSchema,
  SpriteOutlineSchema,
  SpriteShadowSchema,
  StackImageSchema,
  type Light2DSettings,
  type NormalMode,
  type Screen,
  type SpriteMixMode,
} from '@shared/layers2d/format'
import { entityLayers, sceneLayers, withLayers } from '@shared/layers2d/ops'
import { MOODS_2D } from '@shared/layers2d/moods'
import type { Entity, SceneDoc, SpriteComponent } from '@shared/scene'
import { useSceneStore } from '@/store/scene'
import { applyToEntities, makeGesture, type Gesture } from '@/panels/inspector/edit'
import { applyMood, moveObjectsToLayer } from './actions'
import { SliderSource } from '@/sliders/MakeSlider'
import { useLayersStore } from './store'
import { renderMood2dPreviews } from './bridge'
import { ShadowMoreFields, SpriteBlocksLightField, SpriteBlocksWithField, SpriteShadowFallsField } from './ShadowFields'

// --- the scene's 2D look ------------------------------------------------------------------

/** A neutral 2D look: nothing changes until a slider moves (2D art is not graded by default). */
function lookOf(doc: SceneDoc): Look {
  return doc.environment.look ?? LookSchema.parse({ bloom: 0, vignette: 0, ao: 0, antialias: false })
}

function envGesture<T>(label: string, apply: (doc: SceneDoc, value: T) => SceneDoc): Gesture<T> {
  return makeGesture<T>({ label: () => label, apply: (doc, value) => apply(withLayers(doc), value) })
}

function lookGesture<K extends keyof Look>(field: K): Gesture<Look[K]> {
  return envGesture(`Edit look`, (doc, value) => ({ ...doc, environment: { ...doc.environment, look: { ...lookOf(doc), [field]: value }, mood: undefined } }))
}

function screenGesture<K extends keyof Screen>(field: K): Gesture<Screen[K]> {
  return envGesture(`Edit screen effects`, (doc, value) => ({ ...doc, environment: { ...doc.environment, screen: { ...(doc.environment.screen ?? defaultScreen()), [field]: value } } }))
}

function lightGesture<K extends keyof Light2DSettings>(field: K): Gesture<Light2DSettings[K]> {
  return envGesture(`Edit how light falls`, (doc, value) => ({ ...doc, environment: { ...doc.environment, light2d: { ...(doc.environment.light2d ?? defaultLight2d()), [field]: value } } }))
}

/** Moods for 2D scenes, as swatches at the top of the Look section. */
/** Pictures of the scene in each 2D mood (as the view frames it), redrawn a moment after the scene changes. */
function useMood2dPreviews(): Record<string, string> {
  const doc = useSceneStore((s) => s.doc)
  const [images, setImages] = useState<Record<string, string>>({})
  const busy = useRef(false)
  // The scene changed while its pictures were being made: they are made again.
  const missed = useRef(false)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!doc || doc.mode !== '2d') return
    const timer = window.setTimeout(async () => {
      if (busy.current) {
        missed.current = true
        return
      }
      busy.current = true
      try {
        const ids = MOODS_2D.map((m) => m.id)
        const urls = await renderMood2dPreviews(ids, 112, 64)
        const next: Record<string, string> = {}
        ids.forEach((id, i) => {
          const url = urls[i]
          if (url) next[id] = url
        })
        setImages((shown) => ({ ...shown, ...next }))
      } finally {
        busy.current = false
        if (missed.current) {
          missed.current = false
          setRound((n) => n + 1)
        }
      }
    }, 650)
    return () => window.clearTimeout(timer)
  }, [doc?.entities, doc?.environment, doc?.layers, doc?.mode, round])
  return images
}

export function Look2DMoods() {
  const mood = useSceneStore((s) => s.doc?.environment.mood)
  const images = useMood2dPreviews()
  return (
    <div className="mb-1 grid grid-cols-5 gap-1" role="radiogroup" aria-label="Mood">
      {MOODS_2D.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={mood === m.id}
          title={`${m.label}: ${m.line}`}
          onClick={() => applyMood(m.id)}
          className={cn(
            'flex flex-col items-center gap-1 rounded-md p-1 text-[11px] leading-3 text-fg-muted transition-colors hover:bg-hover hover:text-fg',
            mood === m.id && 'bg-accent/15 text-fg ring-1 ring-accent-line',
          )}
        >
          <span
            className="h-8 w-full rounded-sm border border-line-strong bg-cover bg-center"
            style={{ backgroundImage: images[m.id] ? `url(${images[m.id]})` : `linear-gradient(160deg, ${m.swatch[0]}, ${m.swatch[1]})` }}
            data-preview={images[m.id] ? 'rendered' : 'swatch'}
          />
          <span className="w-full truncate text-center">{m.label}</span>
        </button>
      ))}
    </div>
  )
}

const GRADE_LABELS: Record<GradeName, string> = {
  none: 'None',
  warm: 'Warm',
  cool: 'Cool',
  vivid: 'Vivid',
  muted: 'Muted',
  cinematic: 'Cinematic',
  noir: 'Black and white',
  storybook: 'Storybook',
}

/** The rest of a 2D scene's look, under one More. */
export function Look2DMore({ children }: { children?: ReactNode } = {}) {
  const env = useSceneStore((s) => s.doc?.environment)
  const windChanged = useWindChanged()
  const g = useMemo(
    () => ({
      exposure: lookGesture('exposure'),
      temperature: lookGesture('temperature'),
      contrast: lookGesture('contrast'),
      saturation: lookGesture('saturation'),
      bloom: lookGesture('bloom'),
      vignette: lookGesture('vignette'),
      scanlines: screenGesture('scanlines'),
      aberration: screenGesture('aberration'),
      grain: screenGesture('grain'),
      curvature: screenGesture('curvature'),
      shape: lightGesture('shape'),
    }),
    [],
  )
  if (!env) return null
  const look = env.look ?? LookSchema.parse({ bloom: 0, vignette: 0, ao: 0, antialias: false })
  const screen = env.screen ?? defaultScreen()
  const light = env.light2d ?? defaultLight2d()
  const slider = (field: string, label: string, value: number, gesture: Gesture<number>, min: number, max: number, hint?: string) => (
    <Field label={label} hint={hint}>
      <SliderSource address={{ on: ['environment'], field, label, min, max, step: 0.01 }}>
        <Slider value={value} min={min} max={max} step={0.01} aria-label={label} className="flex-1" onChangeStart={gesture.begin} onChange={gesture.live} onChangeEnd={gesture.end} onCommit={gesture.commit} />
      </SliderSource>
    </Field>
  )
  const changed = !!env.look || !!env.screen || !!env.light2d || windChanged
  return (
    <More id="inspector.look2d" changed={changed}>
      {children}
      <Field label="Grade" hint="A color grade to start from">
        <Select
          value={look.grade}
          onValueChange={(value) => lookGesture('grade').commit(value as GradeName)}
          options={GRADES.map((grade) => ({ value: grade, label: GRADE_LABELS[grade] }))}
          aria-label="Color grade"
          className="flex-1"
        />
      </Field>
      {slider('look.exposure', 'Exposure', look.exposure, g.exposure, 0.25, 3, 'Overall brightness')}
      {slider('look.temperature', 'Warmth', look.temperature, g.temperature, -1, 1, 'Warmer or cooler')}
      {slider('look.contrast', 'Contrast', look.contrast, g.contrast, -1, 1)}
      {slider('look.saturation', 'Saturation', look.saturation, g.saturation, -1, 1, 'How colorful')}
      {slider('look.bloom', 'Glow', look.bloom, g.bloom, 0, 1, 'Bloom: bright light and glowing sprites spill a soft halo')}
      {slider('look.vignette', 'Vignette', look.vignette, g.vignette, 0, 1, 'Darker corners')}
      <div className="pt-1 text-xs font-medium text-fg-muted">Light</div>
      <Field label="Pixel light" hint="Light changes in whole art pixels, so pixel art stays crisp">
        <Switch checked={light.pixel} onCheckedChange={(on) => lightGesture('pixel').commit(on)} aria-label="Light in whole art pixels" />
      </Field>
      <Field label="Steps" hint="Light in a few steps instead of smoothly (a classic pixel-art look)">
        <Select
          value={String(light.bands)}
          onValueChange={(value) => lightGesture('bands').commit(Number(value))}
          options={[0, 2, 3, 4, 6, 8].map((n) => ({ value: String(n), label: n === 0 ? 'Smooth' : `${n} steps` }))}
          aria-label="Light steps"
          className="flex-1"
        />
      </Field>
      {slider('light2d.shape', 'Shape', light.shape, g.shape, 0, 2, 'How strongly shaped (normal-mapped) art reacts to light')}
      <ShadowMoreFields />
      <div className="pt-1 text-xs font-medium text-fg-muted">Screen</div>
      {slider('screen.scanlines', 'Scanlines', screen.scanlines, g.scanlines, 0, 1, 'Dark lines like an old screen')}
      {slider('screen.aberration', 'Color split', screen.aberration, g.aberration, 0, 1, 'Colors split at the edges')}
      {slider('screen.grain', 'Grain', screen.grain, g.grain, 0, 1, 'Film grain')}
      {slider('screen.curvature', 'Curve', screen.curvature, g.curvature, 0, 1, 'Bends the picture like a tube screen')}
      <Field label="Colors" hint="Fewer colors, dithered in art pixels">
        <Select
          value={String(screen.colors)}
          onValueChange={(value) => screenGesture('colors').commit(Number(value))}
          options={[0, 4, 6, 8, 12, 16].map((n) => ({ value: String(n), label: n === 0 ? 'All' : `${n} per channel` }))}
          aria-label="Colors per channel"
          className="flex-1"
        />
      </Field>
    </More>
  )
}

// --- which layer objects are in --------------------------------------------------------

/** "Layer" for the selected objects (2D scenes). */
export const ObjectLayerField = memo(function ObjectLayerField({ ids }: { ids: readonly string[] }) {
  const mode = useSceneStore((s) => s.doc?.mode)
  const options = useSceneStore((s) => sceneLayers(s.doc).map((l) => `${l.id}\t${l.name}`).join('\n'))
  const value = useSceneStore((s) => {
    if (!s.doc) return ''
    const map = entityLayers(s.doc)
    const values = new Set(ids.map((id) => map.get(id) ?? ''))
    return values.size === 1 ? [...values][0]! : ''
  })
  const setOpen = useLayersStore((s) => s.setOpen)
  if (mode !== '2d') return null
  const list = options.split('\n').map((row) => {
    const [id, name] = row.split('\t')
    return { value: id!, label: name! }
  })
  return (
    <div className="border-b border-line px-3 py-1.5">
      <Field label="Layer" hint="The layer it is drawn in (Layers in the viewport toolbar)">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <Select value={value} onValueChange={(layer) => moveObjectsToLayer(ids, layer)} options={list} mixed={!value} aria-label="Layer" className="min-w-0 flex-1" />
          <IconButton label="Open Layers" icon={LayersIcon} onClick={() => setOpen(true)} />
        </div>
      </Field>
    </div>
  )
})

// --- per-sprite layering ----------------------------------------------------------------

type SpriteFx = Pick<SpriteComponent, 'mix' | 'shadow' | 'outline' | 'overlay' | 'gradientMap' | 'stack' | 'glow' | 'light' | 'normals' | 'occluder'>

function setSprite(ids: readonly string[], label: string, patch: (sprite: SpriteComponent) => Partial<SpriteComponent>): void {
  useSceneStore.getState().commit(label, (doc) => spriteApply(doc, ids, patch))
}

function spriteApply(doc: SceneDoc, ids: readonly string[], patch: (sprite: SpriteComponent) => Partial<SpriteComponent>): SceneDoc {
  return applyToEntities(withLayers(doc), ids, (e: Entity) => {
    const sprite = e.components.sprite
    if (!sprite) return null
    const next: Record<string, unknown> = { ...sprite, ...patch(sprite) }
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    return { components: { sprite: next } }
  })
}

function spriteGesture<V>(ids: readonly string[], patch: (sprite: SpriteComponent, value: V) => Partial<SpriteComponent>): Gesture<V> {
  return makeGesture<V>({ ids, label: () => 'Edit sprite layering', apply: (doc, value) => spriteApply(doc, ids, (s) => patch(s, value)) })
}

const MIX_LABELS: Record<SpriteMixMode, string> = { normal: 'Normal', add: 'Add (glows)', multiply: 'Multiply (darkens)', screen: 'Screen (lightens)' }
const NORMAL_LABELS: Record<NormalMode, string> = { auto: 'Automatic', art: 'From the art', flat: 'Flat' }

export const SpriteLayeringSection = memo(function SpriteLayeringSection({ ids }: { ids: readonly string[] }) {
  const mode = useSceneStore((s) => s.doc?.mode)
  const sprite = useSceneStore((s) => {
    const id = ids[ids.length - 1]
    return s.doc?.entities.find((e) => e.id === id)?.components.sprite as (SpriteComponent & SpriteFx) | undefined
  })
  const g = useMemo(
    () => ({
      glowLight: spriteGesture<number>(ids, (s, v) => ({ glow: { ...(s.glow ?? SpriteGlowSchema.parse({})), light: v } })),
      glowRadius: spriteGesture<number>(ids, (s, v) => ({ glow: { ...(s.glow ?? SpriteGlowSchema.parse({})), radius: v } })),
      glowHalo: spriteGesture<number>(ids, (s, v) => ({ glow: { ...(s.glow ?? SpriteGlowSchema.parse({})), halo: v } })),
      shadowOpacity: spriteGesture<number>(ids, (s, v) => ({ shadow: { ...(s.shadow ?? SpriteShadowSchema.parse({})), opacity: v } })),
      shadowBlur: spriteGesture<number>(ids, (s, v) => ({ shadow: { ...(s.shadow ?? SpriteShadowSchema.parse({})), blur: v } })),
      shadowX: spriteGesture<number>(ids, (s, v) => ({ shadow: { ...(s.shadow ?? SpriteShadowSchema.parse({})), offset: [v, (s.shadow ?? SpriteShadowSchema.parse({})).offset[1]] } })),
      shadowY: spriteGesture<number>(ids, (s, v) => ({ shadow: { ...(s.shadow ?? SpriteShadowSchema.parse({})), offset: [(s.shadow ?? SpriteShadowSchema.parse({})).offset[0], v] } })),
      shadowColor: spriteGesture<string>(ids, (s, v) => ({ shadow: { ...(s.shadow ?? SpriteShadowSchema.parse({})), color: v } })),
      outlineColor: spriteGesture<string>(ids, (s, v) => ({ outline: { ...(s.outline ?? SpriteOutlineSchema.parse({})), color: v } })),
      overlayColor: spriteGesture<string>(ids, (s, v) => ({ overlay: { color: v, amount: s.overlay?.amount ?? 1 } })),
      overlayAmount: spriteGesture<number>(ids, (s, v) => ({ overlay: { color: s.overlay?.color ?? '#ffffff', amount: v } })),
      gradientAmount: spriteGesture<number>(ids, (s, v) => ({ gradientMap: { colors: s.gradientMap?.colors ?? ['#1a1230', '#e0607a', '#ffe6a8'], amount: v } })),
      glowColor: spriteGesture<string>(ids, (s, v) => ({ glow: { ...(s.glow ?? SpriteGlowSchema.parse({})), color: v } })),
    }),
    [ids],
  )
  if (mode !== '2d' || !sprite) return null
  const glow = sprite.glow
  const shadow = sprite.shadow
  const outline = sprite.outline
  const changed = !!(sprite.outline || sprite.overlay || sprite.gradientMap || sprite.stack?.length || sprite.light || sprite.normals || sprite.occluder)
  return (
    <Section title="Light and color" icon={Sparkles} storageKey="inspector.layering">
      <Field label="Mixing" hint="How it mixes with what is drawn before it in its layer">
        <Select
          value={sprite.mix ?? 'normal'}
          onValueChange={(value) => setSprite(ids, 'Change how the sprite mixes', () => ({ mix: value === 'normal' ? undefined : (value as SpriteMixMode) }))}
          options={SPRITE_MIX_MODES.map((m) => ({ value: m, label: MIX_LABELS[m] }))}
          aria-label="Mixing"
          className="flex-1"
        />
      </Field>
      <Field label="Glow" hint="Gives off light around it (in lit layers) and a soft halo">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Switch checked={!!glow} onCheckedChange={(on) => setSprite(ids, on ? 'Make the sprite glow' : 'Stop the glow', () => ({ glow: on ? SpriteGlowSchema.parse({}) : undefined }))} aria-label="Glow" />
          {glow ? <Slider value={glow.light} min={0} max={4} step={0.05} aria-label="Glow light" className="min-w-0 flex-1" onChangeStart={g.glowLight.begin} onChange={g.glowLight.live} onChangeEnd={g.glowLight.end} onCommit={g.glowLight.commit} /> : null}
        </div>
      </Field>
      <Field label="Shadow" hint="A soft shadow the shape of the art">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Switch checked={!!shadow} onCheckedChange={(on) => setSprite(ids, on ? 'Add a shadow' : 'Remove the shadow', () => ({ shadow: on ? SpriteShadowSchema.parse({}) : undefined }))} aria-label="Shadow" />
          {shadow ? <Slider value={shadow.opacity} min={0} max={1} step={0.01} aria-label="Shadow strength" className="min-w-0 flex-1" onChangeStart={g.shadowOpacity.begin} onChange={g.shadowOpacity.live} onChangeEnd={g.shadowOpacity.end} onCommit={g.shadowOpacity.commit} /> : null}
        </div>
      </Field>
      {/* Shadows from 2D light: one that leans away from lights, and blocking light (ShadowFields). */}
      <SpriteShadowFallsField ids={ids} sprite={sprite} />
      <SpriteBlocksLightField ids={ids} sprite={sprite} />
      <More id="inspector.layering" changed={changed}>
        <Field label="Outline" hint="An outline around the art, in art pixels">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Switch checked={!!outline} onCheckedChange={(on) => setSprite(ids, on ? 'Add an outline' : 'Remove the outline', () => ({ outline: on ? SpriteOutlineSchema.parse({}) : undefined }))} aria-label="Outline" />
            {outline ? (
              <>
                <ColorField value={outline.color} aria-label="Outline color" className="min-w-0 flex-1" onChangeStart={g.outlineColor.begin} onChange={g.outlineColor.live} onChangeEnd={g.outlineColor.end} onCommit={g.outlineColor.commit} />
                <Select
                  value={String(outline.width)}
                  onValueChange={(value) => setSprite(ids, 'Change the outline', (s) => ({ outline: { ...(s.outline ?? SpriteOutlineSchema.parse({})), width: Number(value) } }))}
                  options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n} px` }))}
                  aria-label="Outline width"
                  className="w-16"
                />
              </>
            ) : null}
          </div>
        </Field>
        {glow ? (
          <>
            <Field label="Glow color" hint="Automatic uses the art's own colors">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Checkbox checked={glow.color === 'auto'} onCheckedChange={(on) => setSprite(ids, 'Change the glow', (s) => ({ glow: { ...(s.glow ?? SpriteGlowSchema.parse({})), color: on ? 'auto' : '#ffc477' } }))} label="Auto" />
                {glow.color !== 'auto' ? <ColorField value={glow.color} aria-label="Glow color" className="min-w-0 flex-1" onChangeStart={g.glowColor.begin} onChange={g.glowColor.live} onChangeEnd={g.glowColor.end} onCommit={g.glowColor.commit} /> : null}
              </div>
            </Field>
            <Field label="Glow reach" hint="How far its light reaches past the art, world units">
              <NumberField value={glow.radius} min={0} max={1000} step={0.25} precision={2} aria-label="Glow reach" className="flex-1" onScrubStart={g.glowRadius.begin} onChange={g.glowRadius.live} onScrubEnd={g.glowRadius.end} onCommit={g.glowRadius.commit} />
            </Field>
            <Field label="Halo" hint="Soft halo around the art">
              <Slider value={glow.halo} min={0} max={4} step={0.05} aria-label="Halo" className="flex-1" onChangeStart={g.glowHalo.begin} onChange={g.glowHalo.live} onChangeEnd={g.glowHalo.end} onCommit={g.glowHalo.commit} />
            </Field>
          </>
        ) : null}
        {shadow ? (
          <>
            <Field label="Shadow color">
              <ColorField value={shadow.color} aria-label="Shadow color" className="flex-1" onChangeStart={g.shadowColor.begin} onChange={g.shadowColor.live} onChangeEnd={g.shadowColor.end} onCommit={g.shadowColor.commit} />
            </Field>
            {shadow.mode !== 'lights' ? <Field label="Shadow at" hint="Where it falls, in art pixels">
              <div className="flex flex-1 gap-1">
                <NumberField value={shadow.offset[0]} step={1} precision={0} label="X" aria-label="Shadow X" className="min-w-0 flex-1" onScrubStart={g.shadowX.begin} onChange={g.shadowX.live} onScrubEnd={g.shadowX.end} onCommit={g.shadowX.commit} />
                <NumberField value={shadow.offset[1]} step={1} precision={0} label="Y" aria-label="Shadow Y" className="min-w-0 flex-1" onScrubStart={g.shadowY.begin} onChange={g.shadowY.live} onScrubEnd={g.shadowY.end} onCommit={g.shadowY.commit} />
              </div>
            </Field> : null}
            <Field label="Softness" hint="0 is a crisp pixel shadow">
              <Slider value={shadow.blur} min={0} max={8} step={0.5} aria-label="Shadow softness" className="flex-1" onChangeStart={g.shadowBlur.begin} onChange={g.shadowBlur.live} onChangeEnd={g.shadowBlur.end} onCommit={g.shadowBlur.commit} />
            </Field>
          </>
        ) : null}
        <SpriteBlocksWithField ids={ids} sprite={sprite} />
        <Field label="Color over" hint="A flat color over the art (a hit flash, a silhouette)">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Switch checked={!!sprite.overlay} onCheckedChange={(on) => setSprite(ids, on ? 'Add a color over the sprite' : 'Remove the color', () => ({ overlay: on ? { color: '#ffffff', amount: 0.6 } : undefined }))} aria-label="Color over the art" />
            {sprite.overlay ? (
              <>
                <ColorField value={sprite.overlay.color} aria-label="Overlay color" className="w-20" onChangeStart={g.overlayColor.begin} onChange={g.overlayColor.live} onChangeEnd={g.overlayColor.end} onCommit={g.overlayColor.commit} />
                <Slider value={sprite.overlay.amount} min={0} max={1} step={0.01} aria-label="Overlay amount" className="min-w-0 flex-1" onChangeStart={g.overlayAmount.begin} onChange={g.overlayAmount.live} onChangeEnd={g.overlayAmount.end} onCommit={g.overlayAmount.commit} />
              </>
            ) : null}
          </div>
        </Field>
        <Field label="Recolor" hint="Gradient map: the art's brightness picks a color from dark to light">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Switch
              checked={!!sprite.gradientMap}
              onCheckedChange={(on) => setSprite(ids, on ? 'Recolor the sprite' : 'Stop recoloring', () => ({ gradientMap: on ? GradientMapSchema.parse({ colors: ['#1a1230', '#e0607a', '#ffe6a8'] }) : undefined }))}
              aria-label="Recolor by brightness"
            />
            {sprite.gradientMap ? <Slider value={sprite.gradientMap.amount} min={0} max={1} step={0.01} aria-label="Recolor amount" className="min-w-0 flex-1" onChangeStart={g.gradientAmount.begin} onChange={g.gradientAmount.live} onChangeEnd={g.gradientAmount.end} onCommit={g.gradientAmount.commit} /> : null}
          </div>
        </Field>
        {sprite.gradientMap ? (
          <Field label="Colors" hint="Dark to light">
            <div className="flex flex-1 gap-1">
              {sprite.gradientMap.colors.map((c, i) => (
                <ColorField
                  key={i}
                  value={c}
                  aria-label={`Recolor color ${i + 1}`}
                  className="min-w-0 flex-1"
                  onCommit={(value) =>
                    setSprite(ids, 'Change the recolor', (s) => {
                      const colors = [...(s.gradientMap?.colors ?? [])]
                      colors[i] = value
                      return { gradientMap: { colors, amount: s.gradientMap?.amount ?? 1 } }
                    })
                  }
                />
              ))}
            </div>
          </Field>
        ) : null}
        <Field label="Light" hint="Whether 2D light changes it (in lit layers)">
          <Select
            value={sprite.light ?? 'auto'}
            onValueChange={(value) => setSprite(ids, 'Change how light falls on the sprite', () => ({ light: value === 'auto' ? undefined : 'none' }))}
            options={[
              { value: 'auto', label: 'Lit with its layer' },
              { value: 'none', label: 'Shows as drawn' },
            ]}
            aria-label="Light on this sprite"
            className="flex-1"
          />
        </Field>
        <Field label="Shape" hint="How light shapes the art: Automatic uses its normal map, or makes one from pixel art">
          <Select
            value={sprite.normals ?? 'auto'}
            onValueChange={(value) => setSprite(ids, 'Change how light shapes the sprite', () => ({ normals: value === 'auto' ? undefined : (value as NormalMode) }))}
            options={NORMAL_MODES.map((m) => ({ value: m, label: NORMAL_LABELS[m] }))}
            aria-label="Light shape"
            className="flex-1"
          />
        </Field>
        <StackFields ids={ids} sprite={sprite} />
      </More>
    </Section>
  )
})

/** Extra images drawn with the sprite (a glow, a shadow blob, a second part) without more objects. */
function StackFields({ ids, sprite }: { ids: readonly string[]; sprite: SpriteComponent }) {
  const stack = sprite.stack ?? []
  return (
    <>
      <Field label="Extra images" hint="More images drawn with this one, without more objects">
        <Button
          size="sm"
          variant="secondary"
          icon={Plus}
          onClick={() => setSprite(ids, 'Add an image to the sprite', (s) => ({ stack: [...(s.stack ?? []), StackImageSchema.parse({ image: s.image || 'assets/', behind: true })] }))}
        >
          Add image
        </Button>
      </Field>
      {stack.map((item, index) => (
        <div key={index} className="ml-[var(--field-label-width,80px)] flex items-center gap-1 pl-2">
          <input
            className="h-6 min-w-0 flex-1 rounded-md border border-line bg-field px-1.5 text-xs text-fg"
            defaultValue={item.image}
            aria-label={`Extra image ${index + 1}`}
            onBlur={(event) => {
              const image = event.currentTarget.value.trim()
              if (image && image !== item.image) setSprite(ids, 'Change an extra image', (s) => ({ stack: (s.stack ?? []).map((x, i) => (i === index ? { ...x, image } : x)) }))
            }}
          />
          <Select
            value={item.behind ? 'behind' : 'front'}
            onValueChange={(value) => setSprite(ids, 'Change an extra image', (s) => ({ stack: (s.stack ?? []).map((x, i) => (i === index ? { ...x, behind: value === 'behind' } : x)) }))}
            options={[
              { value: 'behind', label: 'Behind' },
              { value: 'front', label: 'In front' },
            ]}
            aria-label="Behind or in front"
            className="w-24"
          />
          <IconButton label="Remove image" icon={Trash2} onClick={() => setSprite(ids, 'Remove an extra image', (s) => ({ stack: (s.stack ?? []).filter((_, i) => i !== index) }))} />
        </div>
      ))}
    </>
  )
}

// --- lights in 2D -------------------------------------------------------------------------

/** Softness and flicker of lights in 2D scenes. */
export function Light2DFields({ ids }: { ids: readonly string[] }) {
  const mode = useSceneStore((s) => s.doc?.mode)
  const light = useSceneStore((s) => {
    const id = ids[ids.length - 1]
    return s.doc?.entities.find((e) => e.id === id)?.components.light
  })
  const soft = useMemo(() => lightField(ids, 'softness'), [ids])
  const flicker = useMemo(() => lightField(ids, 'flicker'), [ids])
  if (mode !== '2d' || !light || light.kind === 'ambient' || light.kind === 'directional') return null
  return (
    <>
      <Field label="Softness" hint="2D: 0 a wide even pool, 1 a small bright core with a soft glow">
        <SliderSource address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: 'light.softness', label: 'Light softness', min: 0, max: 1, step: 0.01 }}>
          <Slider value={light.softness ?? 0.5} min={0} max={1} step={0.01} aria-label="Light softness" className="flex-1" onChangeStart={soft.begin} onChange={soft.live} onChangeEnd={soft.end} onCommit={soft.commit} />
        </SliderSource>
      </Field>
      <Field label="Flicker" hint="2D: flickers like a flame while the game plays">
        <SliderSource address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: 'light.flicker', label: 'Light flicker', min: 0, max: 1, step: 0.01 }}>
          <Slider value={light.flicker ?? 0} min={0} max={1} step={0.01} aria-label="Light flicker" className="flex-1" onChangeStart={flicker.begin} onChange={flicker.live} onChangeEnd={flicker.end} onCommit={flicker.commit} />
        </SliderSource>
      </Field>
    </>
  )
}

function lightField(ids: readonly string[], field: 'softness' | 'flicker'): Gesture<number> {
  return makeGesture<number>({
    ids,
    label: () => 'Edit light',
    apply: (doc, value) =>
      applyToEntities(doc, ids, (e) => {
        const light = e.components.light
        return light ? { components: { light: { ...light, [field]: value } } } : null
      }),
  })
}
