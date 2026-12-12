/**
 * A list or table parameter on a behavior card: a heading row (label, count,
 * Add), then one row per item. Simple lists show one control per row; short
 * tables show their fields as columns; longer tables fold each row to a
 * summary that opens to its fields. Rows can be dragged by their grip (or
 * moved with Alt+Up/Down), duplicated and removed from their menu.
 *
 * Every change is one undo step (number scrubs and color drags: one per
 * gesture) and applies to each selected object's own list (list-model.ts);
 * the play controller sends it to a running game like any other setting.
 */
import { useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent, ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Copy, Ellipsis, GripVertical, Plus, Trash } from 'lucide-react'
import type { ListItemSpec } from '@shared/param-list'
import type { Entity } from '@shared/scene'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  IconButton,
  KeyField,
  NumberField,
  Select,
  Switch,
  Tooltip,
  VectorField,
  decimalsOf,
  Collapse,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { ActionPicker } from '@/panels/controls/ActionPicker'
import { ObjectParamPicker } from '@/world/ui/ObjectParamPicker'
import { SoundParamPicker } from '@/sound/SoundParamPicker'
import { EffectParamPicker } from '@/effects/EffectParamPicker'
import { useBoundGesture } from './bound-fields'
import type { Apply } from './bound-fields'
import { defaultStep, formatStoredValue, paramLabel, removeParamsPatch, selectOptions, unitSuffix } from './behavior-model'
import type { Overrides } from './behavior-model'
import { commitEntities, describeEntities, entityById } from './edit'
import { EntityPicker } from './EntityPicker'
import {
  cellKey,
  countText,
  defaultText,
  fieldLabel,
  itemAsParam,
  itemWord,
  listEditPatch,
  listMax,
  mergeList,
  recordSummary,
  rowName,
  rowTitle,
  storedMismatch,
  tableLayout,
} from './list-model'
import type { ListEdit, ListParamSpec } from './list-model'
import { ColorParam, NumberParam, TextParam } from './ParamControl'
import type { LabelFn } from './ParamControl'

interface CellProps {
  ids: readonly string[]
  item: ListItemSpec
  value: unknown
  mixed: boolean
  apply: Apply<unknown>
  label: LabelFn
  /** Narrow table column: plain number fields instead of sliders. */
  compact?: boolean
}

/** One value of a list or one field of a row, with the same control a setting of that type gets. */
function Cell({ ids, item, value, mixed, apply, label, compact }: CellProps) {
  const commit = (next: unknown) => commitEntities(label, ids, (e) => apply(e, next))
  const name = label.accessibleName
  switch (item.type) {
    case 'number': {
      const spec = itemAsParam(item) as Extract<ReturnType<typeof itemAsParam>, { type: 'number' }>
      if (compact) return <CompactNumber ids={ids} spec={spec} value={value as number} mixed={mixed} apply={apply as Apply<number>} label={label} />
      return <NumberParam ids={ids} spec={spec} value={value as number} mixed={mixed} apply={apply as Apply<number>} label={label} />
    }
    case 'boolean':
      return (
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Switch checked={!mixed && value === true} aria-label={name} onCheckedChange={(next) => commit(mixed ? true : next)} />
          {mixed ? <span className="text-xs text-fg-subtle">Mixed</span> : null}
        </div>
      )
    case 'string':
      return <TextParam value={value as string} mixed={mixed} multiline={!!item.multiline} name={name} onCommit={commit} />
    case 'select':
      return (
        <Select<string>
          value={mixed ? undefined : (value as string)}
          mixed={mixed}
          options={selectOptions(itemAsParam(item) as Extract<ReturnType<typeof itemAsParam>, { type: 'select' }>)}
          className="min-w-0 flex-1"
          aria-label={name}
          onValueChange={commit}
        />
      )
    case 'color':
      return <ColorParam ids={ids} value={value as string} mixed={mixed} apply={apply as Apply<string>} label={label} />
    case 'vec3':
      return <VectorCell ids={ids} value={value as [number, number, number]} mixed={mixed} apply={apply} label={label} />
    case 'entity':
      return <EntityPicker value={value as string | null} mixed={mixed} aria-label={name} onChange={commit} self={ids[ids.length - 1]} />
    case 'key':
      return <KeyField value={value as string} mixed={mixed} aria-label={name} onChange={commit} />
    case 'action':
      return <ActionPicker value={value as string} kind={item.kind} mixed={mixed} aria-label={name} onChange={commit} />
    case 'object':
      return <ObjectParamPicker value={value as string} mixed={mixed} aria-label={name} onChange={commit} />
    case 'sound':
      return <SoundParamPicker value={value as string} mixed={mixed} aria-label={name} onChange={commit} />
    case 'effect':
      return <EffectParamPicker value={value as string} mixed={mixed} aria-label={name} onChange={commit} />
  }
}

function CompactNumber({ ids, spec, value, mixed, apply, label }: { ids: readonly string[]; spec: Extract<ReturnType<typeof itemAsParam>, { type: 'number' }>; value: number; mixed: boolean; apply: Apply<number>; label: LabelFn }) {
  const gesture = useBoundGesture(ids, label, apply)
  const step = defaultStep(spec)
  return (
    <NumberField
      value={value}
      mixed={mixed}
      min={spec.min}
      max={spec.max}
      step={step}
      scrubStep={step / 5}
      precision={Math.min(6, Math.max(decimalsOf(step), Number.isInteger(spec.default) ? 0 : decimalsOf(spec.default)))}
      unit={unitSuffix(spec.unit)}
      className="min-w-0 flex-1"
      aria-label={label.accessibleName}
      onScrubStart={gesture.begin}
      onChange={gesture.live}
      onScrubEnd={gesture.end}
      onCommit={gesture.commit}
    />
  )
}

function VectorCell({ ids, value, mixed, apply, label }: { ids: readonly string[]; value: [number, number, number]; mixed: boolean; apply: Apply<unknown>; label: LabelFn }) {
  const gesture = useBoundGesture<[number, number, number]>(ids, label, apply)
  return (
    <VectorField
      value={value}
      mixed={mixed}
      step={0.1}
      className="min-w-0 flex-1"
      aria-label={label.accessibleName}
      onScrubStart={gesture.begin}
      onChange={gesture.live}
      onScrubEnd={gesture.end}
      onCommit={gesture.commit}
    />
  )
}

export function ListParam({
  ids,
  behavior,
  behaviorTitle,
  paramKey,
  spec,
  overridesList,
}: {
  ids: readonly string[]
  behavior: string
  behaviorTitle: string
  paramKey: string
  spec: ListParamSpec
  overridesList: readonly (Overrides | undefined)[]
}) {
  const merged = mergeList(spec, paramKey, overridesList)
  const text = paramLabel(paramKey, spec)
  const word = itemWord(spec)
  const items = merged.items
  const count = items.length
  const canAdd = count < listMax(spec)
  const canRemove = count > (spec.min ?? 0)
  const primary = overridesList[overridesList.length - 1]
  const mismatch = storedMismatch(primary, paramKey)
  const folded = spec.fields ? tableLayout(spec.fields) === 'folded' : false
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set())
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const rowRefs = useRef<(HTMLDivElement | null)[]>([])
  // Entity names for folded summaries (only while a table holds entity fields).
  const hasEntities = !!spec.fields && Object.values(spec.fields).some((f) => f.type === 'entity')
  const doc = useSceneStore((s) => (hasEntities ? s.doc : null))
  const entityName = (id: string) => entityById(doc, id)?.name || undefined

  const edit = (what: string, change: ListEdit) =>
    commitEntities(() => `${what} (${behaviorTitle})`, ids, (e: Entity) => listEditPatch(e, behavior, paramKey, spec, change))
  const add = () => {
    edit(`Add ${word} to ${text}`, { kind: 'add' })
    if (folded) setOpen((s) => new Set(s).add(count))
  }
  const remove = (index: number) => {
    edit(`Remove ${rowName(spec, index)} from ${text}`, { kind: 'remove', index })
    // Open rows after it move up one place.
    setOpen((s) => new Set([...s].filter((i) => i !== index).map((i) => (i > index ? i - 1 : i))))
  }
  const duplicate = (index: number) => {
    edit(`Duplicate ${rowName(spec, index)} in ${text}`, { kind: 'duplicate', index })
    setOpen((s) => new Set([...s].map((i) => (i > index ? i + 1 : i))))
  }
  const move = (from: number, to: number) => {
    if (to < 0 || to >= count || to === from) return
    edit(`Reorder ${text}`, { kind: 'move', from, to })
    // The open state follows the rows that moved.
    setOpen((s) => {
      const order = Array.from({ length: count }, (_, i) => i)
      const [moved] = order.splice(from, 1)
      order.splice(to, 0, moved!)
      return new Set(order.flatMap((was, now) => (s.has(was) ? [now] : [])))
    })
  }
  const reset = () =>
    commitEntities(
      () => `Reset ${text} (${behaviorTitle}) on ${describeEntities(ids)}`,
      ids,
      (e) => removeParamsPatch(e, behavior, [paramKey]),
    )

  const cellApply = (index: number, field?: string): Apply<unknown> => (entity, value) =>
    listEditPatch(entity, behavior, paramKey, spec, { kind: 'set', index, field, value })
  const cellLabel = (index: number, field?: string): LabelFn => {
    const what = `${rowName(spec, index)}${field && spec.fields ? ` ${fieldLabel(field, spec.fields[field]!).toLowerCase()}` : ''}`
    return Object.assign(() => `Change ${text}: ${what} (${behaviorTitle})`, { accessibleName: what.charAt(0).toUpperCase() + what.slice(1) })
  }

  // --- drag to reorder -------------------------------------------------------------------
  const onDragOver = (event: DragEvent, index: number) => {
    if (dragFrom === null) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    setDropAt(event.clientY < rect.top + rect.height / 2 ? index : index + 1)
  }
  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    if (dragFrom !== null && dropAt !== null) {
      const to = dropAt > dragFrom ? dropAt - 1 : dropAt
      move(dragFrom, to)
    }
    setDragFrom(null)
    setDropAt(null)
  }

  const grip = (index: number) => (
    <Tooltip content="Drag to reorder (Alt+Up/Down)">
      <button
        type="button"
        draggable
        aria-label={`Move ${rowName(spec, index)} (Alt+Up or Alt+Down)`}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', String(index))
          const row = rowRefs.current[index]
          if (row) event.dataTransfer.setDragImage(row, 8, 8)
          setDragFrom(index)
        }}
        onDragEnd={() => {
          setDragFrom(null)
          setDropAt(null)
        }}
        onKeyDown={(event: KeyboardEvent) => {
          if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
          event.preventDefault()
          event.stopPropagation()
          const to = index + (event.key === 'ArrowUp' ? -1 : 1)
          if (to < 0 || to >= count) return
          move(index, to)
          // Keep the keyboard on the row that moved.
          requestAnimationFrame(() => rowRefs.current[to]?.querySelector<HTMLElement>('button[draggable]')?.focus())
        }}
        className="flex h-6 w-3 shrink-0 cursor-grab items-center justify-center rounded-sm text-fg-faint hover:text-fg-muted focus-visible:text-fg-muted active:cursor-grabbing"
      >
        <GripVertical size={12} strokeWidth={2} aria-hidden />
      </button>
    </Tooltip>
  )

  const menu = (index: number) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="sm" icon={Ellipsis} label={`${rowTitle(spec, index)} options`} tooltip={false} className="opacity-60 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuItem icon={Copy} disabled={!canAdd} onSelect={() => duplicate(index)}>
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem icon={ArrowUp} disabled={index === 0} onSelect={() => move(index, index - 1)}>
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem icon={ArrowDown} disabled={index === count - 1} onSelect={() => move(index, index + 1)}>
          Move down
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={Trash} danger disabled={!canRemove} onSelect={() => remove(index)}>
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const rowShell = (index: number, children: ReactNode, className?: string) => (
    <div
      key={index}
      ref={(el) => {
        rowRefs.current[index] = el
      }}
      role="listitem"
      aria-label={rowTitle(spec, index)}
      onDragOver={(event) => onDragOver(event, index)}
      onDrop={onDrop}
      className={cn('group/row relative', dragFrom === index && 'opacity-40', className)}
    >
      {dropAt === index && dragFrom !== null ? <span aria-hidden className="absolute -top-px right-0 left-0 h-0.5 rounded-full bg-accent" /> : null}
      {dropAt === index + 1 && index === count - 1 && dragFrom !== null ? <span aria-hidden className="absolute right-0 -bottom-px left-0 h-0.5 rounded-full bg-accent" /> : null}
      {children}
    </div>
  )

  const fields = spec.fields
  const columns = fields && !folded ? Object.entries(fields) : null
  const gridStyle = columns ? { gridTemplateColumns: `12px 14px repeat(${columns.length}, minmax(0, 1fr)) 24px` } : undefined

  const rows = items.map((item, index) => {
    if (!fields) {
      return rowShell(
        index,
        <div className="flex min-h-6 items-center gap-1">
          {grip(index)}
          <span className="w-3.5 shrink-0 text-right text-2xs text-fg-subtle tabular select-none">{index + 1}</span>
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <Cell ids={ids} item={spec.item!} value={item} mixed={merged.mixedCells.has(cellKey(index))} apply={cellApply(index)} label={cellLabel(index)} />
          </div>
          {menu(index)}
        </div>,
      )
    }
    const record = item as Record<string, unknown>
    if (columns) {
      return rowShell(
        index,
        <div className="grid min-h-6 items-center gap-1" style={gridStyle}>
          {grip(index)}
          <span className="text-right text-2xs text-fg-subtle tabular select-none">{index + 1}</span>
          {columns.map(([field, fieldSpec]) => (
            <div key={field} className="flex min-w-0 items-center">
              <Cell
                ids={ids}
                item={fieldSpec}
                value={record[field]}
                mixed={merged.mixedCells.has(cellKey(index, field))}
                apply={cellApply(index, field)}
                label={cellLabel(index, field)}
                compact
              />
            </div>
          ))}
          {menu(index)}
        </div>,
      )
    }
    const isOpen = open.has(index)
    const rowMixed = Object.keys(fields).some((f) => merged.mixedCells.has(cellKey(index, f)))
    return rowShell(
      index,
      <>
        <div className="flex min-h-6 items-center gap-1">
          {grip(index)}
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => setOpen((s) => {
              const next = new Set(s)
              if (next.has(index)) next.delete(index)
              else next.add(index)
              return next
            })}
            className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-sm text-left text-xs hover:bg-hover"
          >
            <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 text-fg-subtle transition-transform duration-100', isOpen && 'rotate-90')} />
            <span className="shrink-0 text-fg-muted">{rowTitle(spec, index)}</span>
            <span className="min-w-0 truncate text-fg-subtle">{rowMixed ? 'Mixed' : recordSummary(fields, record, entityName)}</span>
          </button>
          {menu(index)}
        </div>
        <Collapse open={isOpen}>
          <div className="flex flex-col gap-1 pt-0.5 pb-1 pl-4">
            {Object.entries(fields).map(([field, fieldSpec]) => (
              <Field key={field} label={fieldLabel(field, fieldSpec)} hint={fieldSpec.description ? `${fieldLabel(field, fieldSpec)}: ${fieldSpec.description}` : undefined} alignTop={fieldSpec.type === 'string' && !!fieldSpec.multiline}>
                <Cell ids={ids} item={fieldSpec} value={record[field]} mixed={merged.mixedCells.has(cellKey(index, field))} apply={cellApply(index, field)} label={cellLabel(index, field)} />
              </Field>
            ))}
          </div>
        </Collapse>
      </>,
    )
  })

  const defaults = defaultText(spec)
  return (
    <div className="flex flex-col gap-0.5">
      <Field
        data-field={paramKey}
        label={<span className={merged.overridden ? 'text-fg' : undefined}>{text}</span>}
        hint={spec.description ? `${text}: ${spec.description}` : text}
        accessory={
          merged.overridden ? (
            <Tooltip content={`Changed from the default (${defaults}). Click to reset.`}>
              <button
                type="button"
                aria-label={`Reset ${text} to its default, ${defaults}`}
                onClick={reset}
                className="group/reset -mr-1 flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-hover"
              >
                <span aria-hidden className="size-1.5 rounded-full bg-accent transition-transform group-hover/reset:scale-125" />
              </button>
            </Tooltip>
          ) : null
        }
      >
        <span className="min-w-0 flex-1 truncate pl-1 text-xs text-fg-subtle tabular">
          {countText(spec, count)}
          {merged.lengthsDiffer ? ' (differs)' : ''}
        </span>
        <IconButton size="sm" icon={Plus} label={canAdd ? `Add ${word}` : `At most ${listMax(spec)}`} disabled={!canAdd} onClick={add} />
      </Field>
      {mismatch !== undefined ? (
        <p className="text-2xs text-fg-subtle" title={formatStoredValue(mismatch)}>
          The saved value ({formatStoredValue(mismatch).slice(0, 24)}) isn’t a list; the default is used. It’s kept until you change this list.
        </p>
      ) : null}
      {merged.mixed && ids.length > 1 ? (
        <p className="text-2xs text-fg-subtle">The selected objects have different lists. Each change applies to every object’s own list.</p>
      ) : null}
      {count > 0 ? (
        <div
          role="list"
          aria-label={text}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropAt(null)
          }}
          className="flex flex-col gap-0.5 rounded-md border border-line px-1 py-0.5"
        >
          {columns ? (
            <div className="grid items-end gap-1 select-none" style={gridStyle} aria-hidden>
              <span />
              <span />
              {columns.map(([field, fieldSpec]) => (
                <span key={field} className="truncate px-0.5 text-2xs text-fg-subtle" title={fieldSpec.description ?? fieldLabel(field, fieldSpec)}>
                  {fieldLabel(field, fieldSpec)}
                </span>
              ))}
              <span />
            </div>
          ) : null}
          {rows}
        </div>
      ) : canAdd ? (
        <div className="flex">
          <Button size="sm" variant="ghost" icon={Plus} onClick={add}>
            Add {word}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
