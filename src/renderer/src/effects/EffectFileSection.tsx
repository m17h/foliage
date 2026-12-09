/**
 * The inspector's Particles section: the settings of the effect the selected
 * object plays, edited without touching its file. About six settings first
 * (how it plays, how many, lifetime, swirl, size, colors, picture);
 * everything else under More; "Open in workbench" for the whole effect on
 * its own with every setting (effects/workbench). Labels and the settings
 * themselves are in `particle-fields.ts`.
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
import { useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import { Copy, Flame, LayoutTemplate, SlidersHorizontal, Trash2 } from 'lucide-react'
import { EffectComponentSchema, isBuiltinEffect, type EffectDoc, type Emitter } from '@shared/effects/format'
import { builtinEffect } from '@shared/effects/library'
import { effectUsers, emitterNameOf, type EffectRaw } from '@shared/effects/edit'
import { Button, Field, IconButton, More, Section, Select } from '@/components/ui'
import { HelpButton } from '@/learn/HelpButton'
import { useEntitySlice } from '@/panels/inspector/edit'
import { useSceneStore } from '@/store/scene'
import { openEffectPicker } from './EffectPicker'
import { copyForObjects, effectFile, ownCopy, replaceEffect, startFrom, useEffectFile } from './effect-files'
import { EffectViewContext, effectViewOf, FieldRowFor } from './field-controls'
import { visibleFields } from './particle-fields'
import { openEffectWorkbench } from './workbench/store'

/** Where gestures look up the file at the moment they start (a built-in becomes the own copy there). */
interface Current {
  ref: string
  ids: readonly string[]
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
  const mode = useSceneStore((s) => s.doc?.mode)
  const gravity = useSceneStore((s) => s.doc?.gravity)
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
        <EffectViewContext.Provider value={effectViewOf({ mode, gravity }, settings?.success ? settings.data.style : 'auto')}>
          <ParticleFields doc={doc} emitter={emitter} current={current} setPart={setPartChoice} />
        </EffectViewContext.Provider>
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
  const simple = visibleFields(doc, emitter, false)
  const more = visibleFields(doc, emitter, true)
  // A built-in becomes the project's own copy for the selected objects when a change starts.
  const resolve = useCallback(() => {
    const { ref, ids } = current.current
    if (!isBuiltinEffect(ref)) return ref
    const copy = ownCopy(ids, ref)
    if (copy) current.current = { ref: copy, ids }
    return copy
  }, [current])
  const effect = current.current.ref
  // How it plays belongs to the whole effect: it comes before the part.
  const loopField = simple.find((f) => f.id === 'loop')
  const partFields = simple.filter((f) => f !== loopField)
  const canRemove = doc.emitters.length > 1 && !doc.emitters.some((e) => e.subEmitters.some((s) => s.emitter === emitter.name)) && !emitter.subEmitters.length
  return (
    <>
      {loopField ? <FieldRowFor resolve={resolve} effect={effect} field={loopField} doc={doc} emitter={emitter} /> : null}
      {doc.emitters.length > 1 ? (
        <Field label="Part" hint="This effect is made of parts (flames, smoke, sparks...): the settings below are for this part">
          <Select value={emitter.name} options={doc.emitters.map((e) => ({ value: e.name, label: partLabel(doc, e) }))} className="flex-1" aria-label="Part" onValueChange={setPart} />
        </Field>
      ) : null}
      {partFields.map((f) => (
        <FieldRowFor key={`${emitter.name}.${f.id}`} resolve={resolve} effect={effect} field={f} doc={doc} emitter={emitter} />
      ))}
      <More id="inspector.particles">
        {more.map((f) => (
          <FieldRowFor key={`${emitter.name}.${f.id}`} resolve={resolve} effect={effect} field={f} doc={doc} emitter={emitter} />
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
      <div className="flex pt-1">
        <Button
          size="sm"
          variant="secondary"
          icon={Flame}
          fullWidth
          data-testid="particles-open-workbench"
          onClick={() => openEffectWorkbench(current.current.ref, { ids: current.current.ids, part: emitter.name })}
        >
          Open in workbench
        </Button>
      </div>
    </>
  )
}
