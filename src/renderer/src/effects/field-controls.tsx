/**
 * One row per effect setting (particle-fields.ts): its label and hint, and the
 * control its kind asks for, wired to the effect file through a gesture
 * (effect-files.ts `effectGesture`: live while dragging, one undo step when
 * let go, marked as set by hand). Shared by the inspector's Particles section
 * and the effect workbench.
 *
 * `resolve()` names the file to change at the moment a change starts: a
 * built-in becomes the project's own copy there (each caller decides for
 * which objects).
 *
 * How the effect is seen where it is edited (`EffectViewContext`) decides
 * what applies: a 2D side view has no depth, so points and directions show
 * X and Y only (Z keeps its value); in pixel art a part's own picture sets
 * its size (one picture pixel is one art pixel), which its Size row says.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import type { Curve, EffectDoc, Emitter, Gradient, Range } from '@shared/effects/format'
import { pairToRange, rangeToPair } from '@shared/effects/edit'
import { Button, Checkbox, ColorField, ColorPicker, Field, FieldRow, IconButton, NumberField, Popover, PopoverContent, PopoverTrigger, SegmentedControl, Select, Slider, Switch, VectorField } from '@/components/ui'
import { CodeInput } from '@/components/CodeInput'
import { CommitInput } from '@/panels/inspector/EntityHeader'
import { SoundParamPicker } from '@/sound/SoundParamPicker'
import { CurveField, GradientField } from './LifeControls'
import { effectGesture, type EffectGesture } from './effect-files'
import { fieldLabel, fieldOps, fieldValue, type ParticleField } from './particle-fields'
import { PaletteControl, PictureControl } from './PictureFields'

/** The effect file a change goes to, decided when the change starts (null: nothing to change). */
export type ResolveEffect = () => string | null

/** How the effect being edited is seen: smooth 3D, or 2D (pixel art or not) from the side or from above. */
export interface EffectView {
  /** 2D seen from the side (a platformer): no depth. */
  side2d: boolean
  /** Drawn as pixel art. */
  pixel: boolean
}

export const EffectViewContext = createContext<EffectView>({ side2d: false, pixel: false })

/** How an effect is seen in a scene: 2D side view when the scene is 2D with gravity; pixel art as its style says (automatic: in 2D). */
export function effectViewOf(scene: { mode?: string; gravity?: readonly number[] } | null | undefined, style: 'auto' | 'smooth' | 'pixel' = 'auto'): EffectView {
  const flat = scene?.mode === '2d'
  const gravity = scene?.gravity ? Math.hypot(...scene.gravity) : 1
  return { side2d: flat && gravity > 1e-6, pixel: style === 'pixel' || (style === 'auto' && flat) }
}

const XY: readonly (0 | 1 | 2)[] = [0, 1]

export function useFieldGesture(resolve: ResolveEffect, field: ParticleField, part: string): EffectGesture<unknown> {
  return useMemo(
    () =>
      effectGesture<unknown>(
        resolve,
        (value) => fieldLabel(field, value, part),
        (value, raw) => fieldOps(field, value, raw, part),
      ),
    [resolve, field, part],
  )
}

interface PartContext {
  doc: EffectDoc
  emitter: Emitter
  /** The effect's file (or built-in) at the moment. */
  effect: string
}

export function FieldControl({ field, value, gesture, part }: { field: ParticleField; value: unknown; gesture: EffectGesture<unknown>; part: PartContext }) {
  const c = field.control
  const view = useContext(EffectViewContext)
  const live = {
    onChangeStart: gesture.begin,
    onChange: (v: unknown) => gesture.live(v),
    onChangeEnd: (v: unknown) => gesture.end(v),
    onCommit: (v: unknown) => gesture.commit(v),
  }
  switch (c.kind) {
    case 'slider': {
      const n = Number(value ?? 0)
      // Wide values (rain at 2000 a second) widen the slider instead of being cut.
      const max = Math.max(c.max, n * 1.5)
      const min = Math.min(c.min, n * 1.5)
      return <Slider value={n} min={min} max={max} step={c.step} withInput precision={c.precision ?? 2} unit={c.unit} className="flex-1" aria-label={field.label} {...live} />
    }
    case 'number':
      return (
        <NumberField
          value={Number(value ?? 0)}
          min={c.min}
          max={c.max}
          step={c.step}
          precision={c.precision ?? 2}
          unit={c.unit}
          className="flex-1"
          aria-label={field.label}
          onScrubStart={gesture.begin}
          onChange={(v) => gesture.live(v)}
          onScrubEnd={(v) => gesture.end(v)}
          onCommit={(v) => gesture.commit(v)}
        />
      )
    case 'range':
      return <RangeControl field={field} value={value as Range} gesture={gesture} />
    case 'switch':
      return <Switch checked={!!value} aria-label={field.label} onCheckedChange={(on) => gesture.commit(on)} />
    case 'select':
      return <Select value={String(value)} options={c.options} className="flex-1" aria-label={field.label} onValueChange={(v) => gesture.commit(v)} />
    case 'segmented':
      return <SegmentedControl value={String(value)} options={c.options} fullWidth className="flex-1" aria-label={field.label} onValueChange={(v) => gesture.commit(v)} />
    case 'vec3':
      return (
        <VectorField
          value={(value as [number, number, number]) ?? [0, 0, 0]}
          step={c.step}
          unit={c.unit}
          precision={2}
          aria-label={field.label}
          className="flex-1"
          axes={view.side2d ? XY : undefined}
          onScrubStart={gesture.begin}
          onChange={(v) => gesture.live([...v])}
          onScrubEnd={(v) => gesture.end([...v])}
          onCommit={(v) => gesture.commit([...v])}
        />
      )
    case 'color':
      return <ColorField value={String(value ?? '#ffffff')} aria-label={field.label} className="flex-1" {...(live as object)} />
    case 'text':
      return <CommitInput value={String(value ?? '')} aria-label={field.label} className="flex-1" onCommit={(v) => (field.id === 'name' ? v.trim() && gesture.commit(v.trim()) : gesture.commit(v.trim()))} />
    case 'code':
      return <CodeInput value={String(value ?? '')} label={field.label} placeholder={c.placeholder} onCommit={(v) => gesture.commit(v)} />
    case 'curve':
      return <CurveField value={value as Curve} max={c.max} aria-label={field.label} className="flex-1" {...(live as object)} />
    case 'gradient':
      return <GradientField value={value as Gradient} aria-label={field.label} className="flex-1" {...(live as object)} />
    case 'picture':
      return <PictureControl field={field} value={String(value)} gesture={gesture} doc={part.doc} emitter={part.emitter} effect={part.effect} />
    case 'palette':
      return <PaletteControl field={field} value={String(value ?? '')} gesture={gesture} />
    case 'colors':
      return <ColorList value={(value as string[]) ?? []} label={field.label} gesture={gesture} />
    case 'flags': {
      const chosen = (value as string[]) ?? []
      return (
        <div className="grid flex-1 grid-cols-2 gap-x-3 gap-y-1.5 py-1" role="group" aria-label={field.label}>
          {c.options.map((o) => (
            <Checkbox
              key={o.value}
              label={o.label}
              checked={chosen.includes(o.value)}
              onCheckedChange={(on) => gesture.commit(on ? [...chosen, o.value] : chosen.filter((v) => v !== o.value))}
            />
          ))}
        </div>
      )
    }
    case 'sound':
      return <SoundParamPicker value={String(value ?? '')} mixed={false} aria-label={field.label} onChange={(v) => gesture.commit(v)} />
    case 'tags':
      return <TagList value={(value as string[]) ?? []} label={field.label} onChange={(tags) => gesture.commit(tags)} />
  }
}

/** Words as chips (× removes one) and a field that adds what is typed (Enter or a comma). */
export function TagList({ value, label, onChange }: { value: readonly string[]; label: string; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState('')
  const add = (typed: string) => {
    const words = typed
      .split(',')
      .map((w) => w.trim().toLowerCase().slice(0, 40))
      .filter((w) => w && !value.includes(w))
    if (words.length) onChange([...value, ...new Set(words)].slice(0, 20))
    setText('')
  }
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-0.5" role="group" aria-label={label}>
      {value.map((tag) => (
        <span key={tag} className="flex h-5 items-center gap-0.5 rounded-sm bg-raised pr-0.5 pl-1.5 text-xs text-fg-muted">
          {tag}
          <button type="button" aria-label={`Remove ${tag}`} className="flex size-4 items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg" onClick={() => onChange(value.filter((t) => t !== tag))}>
            <X size={10} strokeWidth={2.25} aria-hidden />
          </button>
        </span>
      ))}
      {value.length < 20 ? (
        <input
          value={text}
          aria-label={`Add to ${label.toLowerCase()}`}
          placeholder={value.length ? 'Add…' : 'Add a word…'}
          className="h-5 min-w-16 flex-1 bg-transparent px-1 text-xs text-fg outline-none placeholder:text-fg-faint"
          onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setText(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add(text)
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
          }}
          onBlur={() => text.trim() && add(text)}
        />
      ) : null}
    </div>
  )
}

/** Shortest and longest (or smallest and largest): two numbers; the same twice is one value in the file. */
export function RangeControl({ field, value, gesture }: { field: ParticleField; value: Range; gesture: EffectGesture<unknown> }) {
  const c = field.control as Extract<ParticleField['control'], { kind: 'range' }>
  const [lo, hi] = rangeToPair(value ?? 0)
  const part = (which: 0 | 1) => {
    const make = (v: number) => (which === 0 ? pairToRange(v, Math.max(v, hi)) : pairToRange(Math.min(lo, v), v))
    return (
      <NumberField
        value={which === 0 ? lo : hi}
        min={c.min}
        max={c.max}
        step={c.step}
        precision={3}
        unit={c.unit}
        className="min-w-0 flex-1"
        aria-label={`${field.label} ${which === 0 ? 'from' : 'to'}`}
        onScrubStart={gesture.begin}
        onChange={(v) => gesture.live(make(v))}
        onScrubEnd={(v) => gesture.end(make(v))}
        onCommit={(v) => gesture.commit(make(v))}
      />
    )
  }
  return (
    <FieldRow className="min-w-0 flex-1">
      {part(0)}
      <span className="text-xs text-fg-subtle" aria-hidden>
        to
      </span>
      {part(1)}
    </FieldRow>
  )
}

/** A few colors in a row: click one to change or remove it, + adds one. */
function ColorList({ value, label, gesture }: { value: readonly string[]; label: string; gesture: EffectGesture<unknown> }) {
  const [open, setOpen] = useState<number | null>(null)
  const at = (i: number, color: string) => value.map((c, k) => (k === i ? color : c))
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1" role="group" aria-label={label}>
      {value.map((color, i) => (
        <Popover key={i} open={open === i} onOpenChange={(o) => setOpen(o ? i : null)}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`${label}: ${color}`}
              className="size-5 shrink-0 rounded-sm border border-line-strong shadow-[inset_0_0_0_1px_rgba(0,0,0,0.25)] hover:border-fg-subtle"
              style={{ background: color }}
            />
          </PopoverTrigger>
          <PopoverContent padded align="start" className="w-60">
            <ColorPicker
              value={color}
              onChangeStart={gesture.begin}
              onChange={(c) => gesture.live(at(i, c))}
              onChangeEnd={(c) => gesture.end(at(i, c))}
              onCommit={(c) => gesture.commit(at(i, c))}
            />
            <div className="flex justify-end pt-2">
              <Button
                size="sm"
                variant="ghost"
                icon={Trash2}
                onClick={() => {
                  setOpen(null)
                  gesture.commit(value.filter((_, k) => k !== i))
                }}
              >
                Remove this color
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      ))}
      {value.length < 16 ? <IconButton label="Add a color" icon={Plus} onClick={() => gesture.commit([...value, value[value.length - 1] ?? '#ffffff'])} /> : null}
      {value.length === 0 ? <span className="text-xs text-fg-subtle">None</span> : null}
    </div>
  )
}

/**
 * A setting's row: label, hint and control, for the part called `emitter.name` (effect settings
 * ignore the part). `accessory` sits after the label (the workbench's pin; it may show on hover of
 * the row: `group-hover/row`).
 */
export function FieldRowFor({ resolve, effect, field, doc, emitter, accessory }: { resolve: ResolveEffect; effect: string; field: ParticleField; doc: EffectDoc; emitter: Emitter; accessory?: ReactNode }) {
  const gesture = useFieldGesture(resolve, field, emitter.name)
  const value = fieldValue(field, doc, emitter)
  const tall = field.control.kind === 'curve' || field.control.kind === 'gradient' || field.control.kind === 'flags' || field.control.kind === 'tags' || field.control.kind === 'code'
  const view = useContext(EffectViewContext)
  // Pixel art draws a part's own picture at its own pixels: the size only varies it around that.
  const pictureSized = field.id === 'size' && view.pixel && !!emitter.render.picture
  const row = (
    <Field label={field.label} hint={pictureSized ? 'In pixel art the picture sets the size: one picture pixel is one art pixel. These only make some particles smaller or larger than others' : field.hint} alignTop={tall} accessory={accessory} className={accessory ? 'group/row' : undefined}>
      <FieldControl field={field} value={value} gesture={gesture} part={{ doc, emitter, effect }} />
    </Field>
  )
  if (!pictureSized) return row
  return (
    <div className="flex flex-col gap-0.5" data-testid="size-from-picture">
      {row}
      <p className="pl-[calc(var(--field-label-width,80px)+8px)] text-2xs leading-4 text-fg-subtle">Set by the picture in pixel art (its pixels are art pixels); this only varies it.</p>
    </div>
  )
}
