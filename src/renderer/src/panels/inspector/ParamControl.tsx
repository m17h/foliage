/**
 * One behavior parameter as a plain control: slider, switch, text, list,
 * color, vector, entity picker, key capture or input action, chosen by the parameter type
 * the behavior's code declared. Edits go through the scene store (one undo
 * step per commit or scrub) and are forwarded to the running game by the
 * play controller.
 */
import { SliderSource } from '@/sliders/MakeSlider'
import { FollowedParam } from '@/sliders/Followed'
import { memo, useState } from 'react'
import { Wand2 } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import type { ParamSpec } from '@shared/behavior'
import { looksLikePath } from '@shared/path/format'
import { looksLikeSequence } from '@shared/sequence/format'
import type { Entity, Vec3 } from '@shared/scene'
import {
  Button,
  IconButton,
  ColorField,
  Field,
  Input,
  KeyField,
  NumberField,
  Select,
  Slider,
  Switch,
  Textarea,
  Tooltip,
  decimalsOf,
  formatNumber,
  isMac,
  keyDisplayName,
} from '@/components/ui'
import { BoundVector, useBoundGesture } from './bound-fields'
import type { Apply } from './bound-fields'
import {
  defaultStep,
  formatStoredValue,
  mergeParam,
  paramLabel,
  paramValue,
  removeParamsPatch,
  selectOptions,
  setParamPatch,
  unitSuffix,
} from './behavior-model'
import type { Overrides } from './behavior-model'
import { commitEntities, describeEntities } from './edit'
import { EntityPicker } from './EntityPicker'
import { ListParam } from './ListParam'
import { TransitionPicker } from '@/transitions/TransitionPicker'
import { ActionPicker } from '@/panels/controls/ActionPicker'
import { ObjectParamPicker } from '@/world/ui/ObjectParamPicker'
import { SoundParamPicker } from '@/sound/SoundParamPicker'
import { EffectParamPicker } from '@/effects/EffectParamPicker'
import { DataParamPicker } from '@/game-data/DataParamPicker'
import { effectDisplayName } from '@shared/effects/refs'
import { controlsStore } from '@/store/controls'
import { isOriginalId } from '@/world/originals'

/** An entity parameter's `pick`: only objects with that part are offered (one function per part, so pickers keep their list). */
const PICK_FILTERS = new Map<string, (entity: Entity) => boolean>()
function pickFilter(part: string): (entity: Entity) => boolean {
  let filter = PICK_FILTERS.get(part)
  if (!filter) {
    const has = part === 'path' ? looksLikePath : part === 'sequence' ? looksLikeSequence : (v: unknown) => !!v
    filter = (entity) => has((entity.components as Record<string, unknown>)[part])
    PICK_FILTERS.set(part, filter)
  }
  return filter
}

type NumberSpec = Extract<ParamSpec, { type: 'number' }>

export function NumberParam(props: ControlProps<number> & { spec: NumberSpec }) {
  const { spec, value, mixed, apply, ids, label } = props
  const set = useBoundGesture(ids, label, apply)
  // A value the behavior works out itself at 0 ("Automatic"): the word, and a way to pick a number.
  if (spec.zero && value === 0 && !mixed) {
    const range = (spec.max ?? 10) - (spec.min ?? 0)
    const step = defaultStep(spec)
    const start = Math.max(spec.min ?? 0, Math.min(10, Math.round((range * 0.1) / step) * step || step))
    return (
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate pl-1 text-sm text-fg-subtle">{spec.zero}</span>
        <Button size="sm" variant="ghost" onClick={() => set.commit(start)}>
          Set
        </Button>
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <NumberParamField {...props} />
      {spec.zero && !mixed ? <IconButton size="sm" variant="ghost" icon={Wand2} label={`Back to ${spec.zero.toLowerCase()}`} onClick={() => set.commit(0)} /> : null}
    </div>
  )
}

function NumberParamField({ spec, value, mixed, apply, ids, label }: ControlProps<number> & { spec: NumberSpec }) {
  const gesture = useBoundGesture(ids, label, apply)
  const step = defaultStep(spec)
  const precision = Math.min(6, Math.max(decimalsOf(step), Number.isInteger(spec.default) ? 0 : decimalsOf(spec.default)))
  const unit = unitSuffix(spec.unit)
  const field = (
    <NumberField
      value={value}
      mixed={mixed}
      min={spec.min}
      max={spec.max}
      step={step}
      scrubStep={step / 5}
      precision={precision}
      unit={unit}
      className="flex-1"
      aria-label={label.accessibleName}
      onScrubStart={gesture.begin}
      onChange={gesture.live}
      onScrubEnd={gesture.end}
      onCommit={gesture.commit}
    />
  )
  if (spec.min !== undefined && spec.max !== undefined && spec.max > spec.min) {
    // In a narrow inspector the track would be too short to use: show the (scrubbable) number alone.
    return (
      <>
        <div className="flex min-w-0 flex-1 @max-[300px]:hidden">
          <Slider
            value={value}
            mixed={mixed}
            min={spec.min}
            max={spec.max}
            step={step}
            precision={precision}
            unit={unit}
            withInput
            // One width for every slider in a card so the tracks line up; fits values like "7.5 m/s".
            inputClassName="w-16"
            aria-label={label.accessibleName}
            onChangeStart={gesture.begin}
            onChange={gesture.live}
            onChangeEnd={gesture.end}
            onCommit={gesture.commit}
          />
        </div>
        <div className="hidden min-w-0 flex-1 @max-[300px]:flex">{field}</div>
      </>
    )
  }
  return field
}

export function TextParam({
  value,
  mixed,
  multiline,
  onCommit,
  name,
}: {
  value: string
  mixed: boolean
  multiline: boolean
  onCommit: (value: string) => void
  name: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && (draft !== value || mixed)) onCommit(draft)
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(null)
      event.currentTarget.blur()
    } else if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    }
  }
  const shared = {
    value: draft ?? (mixed ? '' : value),
    placeholder: mixed ? '—' : undefined,
    'aria-label': name,
    'data-ui-consume-escape': draft !== null ? '' : undefined,
    onBlur: commit,
    onKeyDown,
  }
  if (multiline) {
    return <Textarea {...shared} minRows={2} maxRows={6} className="flex-1" onChange={(e) => setDraft(e.target.value)} />
  }
  return <Input {...shared} className="flex-1" onChange={(e) => setDraft(e.target.value)} />
}

export interface LabelFn {
  (): string
  /** Accessible name of the control. */
  accessibleName: string
}

export interface ControlProps<V> {
  ids: readonly string[]
  value: V
  mixed: boolean
  apply: Apply<V>
  label: LabelFn
}

/** Field row for one parameter: label (with a reset dot when changed), then the control. */
export const ParamRow = memo(function ParamRow({
  ids,
  behavior,
  behaviorTitle,
  paramKey,
  spec,
  overridesList,
}: {
  ids: readonly string[]
  /** Behavior name as stored. */
  behavior: string
  behaviorTitle: string
  paramKey: string
  spec: ParamSpec
  /** Stored overrides of this behavior, one per selected entity (last = primary). */
  overridesList: readonly (Overrides | undefined)[]
}) {
  // Lists and tables: their own block (rows below the label), see ListParam.tsx.
  if (spec.type === 'list') return <ListParam ids={ids} behavior={behavior} behaviorTitle={behaviorTitle} paramKey={paramKey} spec={spec} overridesList={overridesList} />
  // Scene transitions: small moving pictures and Try it (transitions/TransitionPicker.tsx).
  if (spec.type === 'select' && spec.picker === 'transition') return <TransitionPicker ids={ids} behavior={behavior} behaviorTitle={behaviorTitle} paramKey={paramKey} spec={spec} overridesList={overridesList} />
  const merged = mergeParam(spec, paramKey, overridesList)
  const text = paramLabel(paramKey, spec)
  const label: LabelFn = Object.assign(() => `Change ${text} (${behaviorTitle})`, { accessibleName: text })
  const apply: Apply<unknown> = (entity: Entity, value: unknown) => setParamPatch(entity, behavior, paramKey, spec, value)
  const reset = () =>
    commitEntities(
      () => `Reset ${text} (${behaviorTitle}) on ${describeEntities(ids)}`,
      ids,
      (e) => removeParamsPatch(e, behavior, [paramKey]),
    )
  const commitValue = (value: unknown) => commitEntities(label, ids, (e) => apply(e, value))

  const control = (() => {
    switch (spec.type) {
      case 'number':
        return <NumberParam ids={ids} spec={spec} value={merged.value as number} mixed={merged.mixed} apply={apply as Apply<number>} label={label} />
      case 'boolean':
        return (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Switch
              checked={!merged.mixed && merged.value === true}
              aria-label={text}
              onCheckedChange={(next) => commitValue(merged.mixed ? true : next)}
            />
            {merged.mixed ? <span className="text-xs text-fg-subtle">Mixed</span> : null}
          </div>
        )
      case 'string':
        return <TextParam value={merged.value as string} mixed={merged.mixed} multiline={!!spec.multiline} name={text} onCommit={commitValue} />
      case 'select':
        return (
          <Select<string>
            value={merged.mixed ? undefined : (merged.value as string)}
            mixed={merged.mixed}
            options={selectOptions(spec)}
            className="flex-1"
            aria-label={text}
            onValueChange={commitValue}
          />
        )
      case 'color':
        return <ColorParam ids={ids} value={merged.value as string} mixed={merged.mixed} apply={apply as Apply<string>} label={label} />
      case 'vec3':
        return (
          <BoundVector
            ids={ids}
            values={overridesList.map((o) => paramValue(spec, o, paramKey) as Vec3)}
            label={label}
            read={(e) => paramValue(spec, e.components.behaviors?.[behavior], paramKey) as Vec3}
            write={(e, v) => setParamPatch(e, behavior, paramKey, spec, v)}
            step={0.1}
            scrubStep={0.01}
            aria-label={text}
          />
        )
      case 'entity':
        // In a reusable object's own file there is no scene to pick from.
        if (isOriginalId(ids[0])) return <span className="truncate text-xs text-fg-subtle">{merged.value ? 'Set in the original' : 'Found when the game makes it'}</span>
        return <EntityPicker value={merged.value as string | null} mixed={merged.mixed} aria-label={text} onChange={commitValue} auto={spec.auto} self={ids[ids.length - 1]} filter={spec.pick ? pickFilter(spec.pick) : undefined} />
      case 'key':
        return <KeyField value={merged.value as string} mixed={merged.mixed} aria-label={text} onChange={commitValue} />
      case 'action':
        return <ActionPicker value={merged.value as string} kind={spec.kind} mixed={merged.mixed} aria-label={text} onChange={commitValue} />
      case 'object':
        return <ObjectParamPicker value={merged.value as string} mixed={merged.mixed} aria-label={text} onChange={commitValue} />
      case 'sound':
        return <SoundParamPicker value={merged.value as string} mixed={merged.mixed} aria-label={text} onChange={commitValue} />
      case 'effect':
        return <EffectParamPicker value={merged.value as string} mixed={merged.mixed} aria-label={text} onChange={commitValue} defaultValue={spec.default} description={spec.description} />
      case 'data':
        return <DataParamPicker value={merged.value as string} of={spec.of} table={spec.table} mixed={merged.mixed} aria-label={text} onChange={commitValue} />
    }
  })()

  const defaultText = formatDefault(spec)
  return (
    <Field
      data-field={paramKey}
      label={<span className={merged.overridden ? 'text-fg' : undefined}>{text}</span>}
      hint={spec.description ? `${text}: ${spec.description}` : text}
      alignTop={spec.type === 'string' && !!spec.multiline}
      accessory={
        merged.overridden ? (
          <Tooltip content={`Changed from the default (${defaultText}). Click to reset.`}>
            <button
              type="button"
              aria-label={`Reset ${text} to its default, ${defaultText}`}
              onClick={reset}
              className="group/reset -mr-1 flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-hover"
            >
              <span aria-hidden className="size-1.5 rounded-full bg-accent transition-transform group-hover/reset:scale-125" />
            </button>
          </Tooltip>
        ) : null
      }
    >
      {spec.slider ? (
        // The parameter follows a Tuning control (`slider: '<id>'` in its declaration): shown, not edited here.
        <FollowedParam id={spec.slider}>{control}</FollowedParam>
      ) : SLIDABLE.has(spec.type) || (spec.type === 'string' && !spec.multiline) ? (
        <SliderSource
          address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: `behaviors.${behavior}.${paramKey}`, label: text, ...(spec.type === 'number' ? { min: spec.min, max: spec.max, step: spec.step, unit: spec.unit } : {}) }}
          color={spec.type === 'color'}
          menuLabel={MAKE_WORDS[spec.type]}
        >
          {control}
        </SliderSource>
      ) : (
        control
      )}
    </Field>
  )
})

/** Parameter types a slider can drive (numbers, on/off, colors, lists). */
const SLIDABLE = new Set(['number', 'boolean', 'color', 'select'])
/** "Make a … for this": the control that fits the setting (Tuning picks the same kind). */
const MAKE_WORDS: Partial<Record<string, string>> = { boolean: 'Make a switch for this', select: 'Make a choice for this', string: 'Make a text control for this' }

export function ColorParam({ ids, value, mixed, apply, label }: ControlProps<string>) {
  const gesture = useBoundGesture(ids, label, apply)
  return (
    <ColorField
      value={value}
      mixed={mixed}
      className="flex-1"
      aria-label={label.accessibleName}
      onChangeStart={gesture.begin}
      onChange={gesture.live}
      onChangeEnd={gesture.end}
      onCommit={gesture.commit}
    />
  )
}

function formatDefault(spec: ParamSpec): string {
  switch (spec.type) {
    case 'number':
      return `${formatNumber(spec.default, Math.max(decimalsOf(defaultStep(spec)), decimalsOf(spec.default)))}${unitSuffix(spec.unit) ?? ''}`
    case 'select':
      return selectOptions(spec).find((o) => o.value === spec.default)?.label ?? spec.default
    case 'string':
      return spec.default ? `“${spec.default.length > 24 ? `${spec.default.slice(0, 23)}…` : spec.default}”` : 'empty'
    case 'key':
      return keyDisplayName(spec.default, isMac ? 'mac' : 'other')
    case 'effect':
      return spec.default ? effectDisplayName(spec.default) : 'none'
    case 'action': {
      const action = controlsStore.getState().doc.actions.find((a) => a.id === spec.default)
      return action ? `“${action.label || action.id}”` : spec.default ? `“${spec.default}”` : 'none'
    }
    default:
      return formatStoredValue(spec.default)
  }
}
