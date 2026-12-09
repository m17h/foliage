/**
 * The inspector's Particles section: the settings of the effect the selected
 * object plays, edited without touching its file. Common settings first
 * (how many, lifetime, speed, spread, gravity, size, color and fade over
 * life, where they come from, the look); everything else under More. Labels
 * and the settings themselves are in `particle-fields.ts`.
 *
 * - Live: the viewport's effect changes while a slider moves, and a running
 *   game follows (effect-files.ts).
 * - Sharing: an effect file can be played by many objects. The section says
 *   how many in this scene and offers "Make a copy for this object".
 * - Built-ins: the first change makes the project's own copy for the
 *   selected objects (its own undo step), then changes that.
 * - Undo: each change is one step in the world's history; the AI is told
 *   what the user changed and its later `view_effect` `set` keeps it.
 */
import { useMemo, useRef, useState, type RefObject } from 'react'
import { Copy, LayoutTemplate, SlidersHorizontal, Trash2 } from 'lucide-react'
import { EffectComponentSchema, isBuiltinEffect, type EffectDoc, type Emitter } from '@shared/effects/format'
import { builtinEffect } from '@shared/effects/library'
import { effectUsers, emitterNameOf, pairToRange, rangeToPair, type EffectRaw } from '@shared/effects/edit'
import type { Curve, Gradient, Range } from '@shared/effects/format'
import { Button, ColorField, Field, FieldRow, IconButton, More, NumberField, Section, SegmentedControl, Select, Slider, Switch, VectorField } from '@/components/ui'
import { HelpButton } from '@/learn/HelpButton'
import { CommitInput } from '@/panels/inspector/EntityHeader'
import { useEntitySlice } from '@/panels/inspector/edit'
import { useSceneStore } from '@/store/scene'
import { openEffectPicker } from './EffectPicker'
import { CurveField, GradientField } from './LifeControls'
import { copyForObjects, effectFile, effectGesture, ownCopy, replaceEffect, startFrom, useEffectFile, type EffectGesture } from './effect-files'
import { fieldLabel, fieldOps, fieldValue, visibleFields, type ParticleField } from './particle-fields'
import { PaletteControl, PictureControl } from './PictureFields'

/** Where gestures look up the file at the moment they start (a built-in becomes the own copy there). */
interface Current {
  ref: string
  ids: readonly string[]
}

function useFieldGesture(current: RefObject<Current>, field: ParticleField, part: string): EffectGesture<unknown> {
  return useMemo(
    () =>
      effectGesture<unknown>(
        () => {
          const { ref, ids } = current.current
          if (!isBuiltinEffect(ref)) return ref
          const copy = ownCopy(ids, ref)
          if (copy) current.current = { ref: copy, ids }
          return copy
        },
        (value) => fieldLabel(field, value, part),
        (value, raw) => fieldOps(field, value, raw, part),
      ),
    [current, field, part],
  )
}

function FieldControl({ field, value, gesture, part }: { field: ParticleField; value: unknown; gesture: EffectGesture<unknown>; part: { doc: EffectDoc; emitter: Emitter; effect: string } }) {
  const c = field.control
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
          onScrubStart={gesture.begin}
          onChange={(v) => gesture.live([...v])}
          onScrubEnd={(v) => gesture.end([...v])}
          onCommit={(v) => gesture.commit([...v])}
        />
      )
    case 'color':
      return <ColorField value={String(value ?? '#ffffff')} aria-label={field.label} className="flex-1" {...(live as object)} />
    case 'text':
      return <CommitInput value={String(value ?? '')} aria-label={field.label} className="flex-1" onCommit={(v) => v.trim() && gesture.commit(v.trim())} />
    case 'curve':
      return <CurveField value={value as Curve} max={c.max} aria-label={field.label} className="flex-1" {...(live as object)} />
    case 'gradient':
      return <GradientField value={value as Gradient} aria-label={field.label} className="flex-1" {...(live as object)} />
    case 'picture':
      return <PictureControl field={field} value={String(value)} gesture={gesture} doc={part.doc} emitter={part.emitter} effect={part.effect} />
    case 'palette':
      return <PaletteControl field={field} value={String(value ?? '')} gesture={gesture} />
  }
}

/** Shortest and longest (or smallest and largest): two numbers; the same twice is one value in the file. */
function RangeControl({ field, value, gesture }: { field: ParticleField; value: Range; gesture: EffectGesture<unknown> }) {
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

function FieldRowFor({ current, field, doc, emitter }: { current: RefObject<Current>; field: ParticleField; doc: EffectDoc; emitter: Emitter }) {
  const gesture = useFieldGesture(current, field, emitter.name)
  const value = fieldValue(field, doc, emitter)
  const tall = field.control.kind === 'curve' || field.control.kind === 'gradient'
  return (
    <Field label={field.label} hint={field.hint} alignTop={tall}>
      <FieldControl field={field} value={value} gesture={gesture} part={{ doc, emitter, effect: current.current.ref }} />
    </Field>
  )
}

function partLabel(doc: EffectDoc, e: Emitter): string {
  const parent = doc.emitters.find((p) => p.subEmitters.some((s) => s.emitter === e.name))
  if (!parent) return e.name
  const sub = parent.subEmitters.find((s) => s.emitter === e.name)!
  return `${e.name} (when ${parent.name} ${sub.on === 'death' ? 'ends' : sub.on === 'collide' ? 'hits the ground' : 'starts'})`
}

/** A copy of a part under a free name. */
function copyPart(raw: EffectRaw, name: string): EffectRaw {
  const list = Array.isArray(raw.emitters) ? (raw.emitters as Record<string, unknown>[]) : []
  const source = list.find((e) => emitterNameOf(e) === name)
  if (!source) return raw
  const names = new Set(list.map(emitterNameOf))
  let next = `${name} 2`
  for (let i = 3; names.has(next); i++) next = `${name} ${i}`
  // Sub-emitter links are not copied: the copy is a part of its own.
  const { subEmitters: _subs, ...rest } = JSON.parse(JSON.stringify(source)) as Record<string, unknown>
  void _subs
  return { ...raw, emitters: [...list, { ...rest, name: next }] }
}

function removePart(raw: EffectRaw, name: string): EffectRaw {
  const list = Array.isArray(raw.emitters) ? (raw.emitters as Record<string, unknown>[]) : []
  return { ...raw, emitters: list.filter((e) => emitterNameOf(e) !== name) }
}

export function EffectFileSection({ ids }: { ids: readonly string[] }) {
  const components = useEntitySlice(ids, (e) => e.components.effect)
  const entities = useSceneStore((s) => s.doc?.entities)
  const primary = components[components.length - 1]
  const settings = primary ? EffectComponentSchema.safeParse(primary) : null
  const ref = settings?.success ? settings.data.effect : null
  const builtin = !!ref && isBuiltinEffect(ref)
  const file = useEffectFile(ref && !builtin ? ref : null)
  const doc = ref ? (builtin ? builtinEffect(ref.slice(8)) : (file?.doc ?? null)) : null
  const [partChoice, setPartChoice] = useState<string | null>(null)
  const current = useRef<Current>({ ref: ref ?? '', ids })
  current.current = { ref: ref ?? '', ids }
  const users = useMemo(() => (ref && entities ? effectUsers(entities, ref) : []), [entities, ref])

  if (!ref || !primary) return null
  const mixed = components.some((c) => (c as { effect?: unknown } | undefined)?.effect !== ref)
  const emitter = doc ? (doc.emitters.find((e) => e.name === partChoice) ?? doc.emitters[0]!) : null
  const others = users.filter((id) => !ids.includes(id)).length
  const selectedUsers = users.filter((id) => ids.includes(id)).length

  const startFromMenu = () =>
    openEffectPicker((picked) => {
      if (!isBuiltinEffect(picked)) return
      const path = builtin ? ownCopy(ids, ref) : ref
      if (path) startFrom(path, picked)
    })

  return (
    <Section
      title="Particles"
      icon={SlidersHorizontal}
      storageKey="inspector.particles"
      help={<HelpButton topic="place.particles" />}
      actions={<IconButton label="Start from a built-in effect…" icon={LayoutTemplate} onClick={startFromMenu} />}
    >
      {mixed ? <p className="px-1 pb-1 text-xs text-fg-muted">The selected objects play different effects; these are the settings of {doc?.name ?? ref}.</p> : null}
      {builtin ? (
        <p className="px-1 pb-1 text-xs text-fg-muted" data-testid="particles-builtin-note">
          A built-in effect: your first change here makes your own copy for {ids.length > 1 ? 'these objects' : 'this object'}.
        </p>
      ) : others > 0 ? (
        <div className="flex flex-col gap-1 px-1 pb-1" data-testid="particles-shared-note">
          <p className="text-xs text-warning">
            Used by {users.length} objects in this scene: a change here changes all of them.
          </p>
          <Button size="sm" variant="secondary" icon={Copy} onClick={() => copyForObjects(ids.filter((id) => users.includes(id)), ref)}>
            {selectedUsers > 1 ? 'Make a copy for these objects' : 'Make a copy for this object'}
          </Button>
        </div>
      ) : null}
      {!doc || !emitter ? (
        file?.error ? (
          <p className="px-1 text-xs text-warning">This effect file has a mistake, so it shows nothing: {file.error} Ask the AI to fix it, or start from a built-in effect.</p>
        ) : (
          <p className="px-1 text-xs text-fg-muted">{file?.loading !== false ? 'Reading the effect…' : 'This effect could not be read.'}</p>
        )
      ) : (
        <ParticleFields doc={doc} emitter={emitter} current={current} setPart={setPartChoice} />
      )}
    </Section>
  )
}

/**
 * Changes the parts list of the effect the objects play as one undo step; a built-in first becomes
 * the project's own copy for them (like any other change), then that copy changes.
 */
function changeParts(current: RefObject<Current>, label: string, change: (raw: EffectRaw) => EffectRaw): void {
  const { ref, ids } = current.current
  const path = isBuiltinEffect(ref) ? ownCopy(ids, ref) : ref
  if (!path) return
  if (path !== ref) current.current = { ref: path, ids }
  const raw = effectFile(path)?.raw
  if (raw) replaceEffect(path, label, change(raw))
}

function ParticleFields({
  doc,
  emitter,
  current,
  setPart,
}: {
  doc: EffectDoc
  emitter: Emitter
  current: RefObject<Current>
  setPart: (name: string) => void
}) {
  const common = visibleFields(doc, emitter, false)
  const more = visibleFields(doc, emitter, true)
  // How it plays belongs to the whole effect: it comes before the part.
  const loopField = common.find((f) => f.id === 'loop')
  const partFields = common.filter((f) => f !== loopField)
  const canRemove = doc.emitters.length > 1 && !doc.emitters.some((e) => e.subEmitters.some((s) => s.emitter === emitter.name)) && !emitter.subEmitters.length
  return (
    <>
      {loopField ? <FieldRowFor current={current} field={loopField} doc={doc} emitter={emitter} /> : null}
      {doc.emitters.length > 1 ? (
        <Field label="Part" hint="This effect is made of parts (flames, smoke, sparks...): the settings below are for this part">
          <Select value={emitter.name} options={doc.emitters.map((e) => ({ value: e.name, label: partLabel(doc, e) }))} className="flex-1" aria-label="Part" onValueChange={setPart} />
        </Field>
      ) : null}
      {partFields.map((f) => (
        <FieldRowFor key={`${emitter.name}.${f.id}`} current={current} field={f} doc={doc} emitter={emitter} />
      ))}
      <More id="inspector.particles">
        {more.map((f) => (
          <FieldRowFor key={`${emitter.name}.${f.id}`} current={current} field={f} doc={doc} emitter={emitter} />
        ))}
        <div className="flex justify-end gap-1 pt-1">
          {doc.emitters.length < 12 ? (
            <Button size="sm" variant="ghost" icon={Copy} onClick={() => changeParts(current, `Copy the ${emitter.name} part`, (raw) => copyPart(raw, emitter.name))}>
              Copy this part
            </Button>
          ) : null}
          {canRemove ? (
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => changeParts(current, `Remove the ${emitter.name} part`, (raw) => removePart(raw, emitter.name))}>
              Remove this part
            </Button>
          ) : null}
        </div>
      </More>
    </>
  )
}
