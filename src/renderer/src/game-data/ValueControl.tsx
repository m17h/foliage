/**
 * The control for one value of game data, by its field's type: a number with
 * its range and unit (drag to scrub, type, arrows), text, a switch, a choice,
 * a color, a picture or file (with its thumbnail), a link to a row (with a
 * button to go there), or a list. Used by the row form, the sheet's cell
 * editor, list items and field defaults.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowUpRight, GripVertical, Plus, X } from 'lucide-react'
import {
  Button,
  buttonFieldSurface,
  ColorField,
  ICON_STROKE,
  IconButton,
  Input,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Slider,
  Switch,
  Textarea,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import {
  defaultValue,
  fieldLabel,
  newListItem,
  pictureField,
  rowPicture,
  rowTitle,
  tablePath,
  titleField,
  type DataField,
  type ValueSpec,
} from '@shared/game-data/format'
import { useGameData } from './store'
import { useDataUi } from './ui-store'
import { FilePickList, KIND_WORDS, PickList, Thumb, type PickItem } from './Pickers'

export interface ValueControlProps {
  spec: ValueSpec
  value: unknown
  onCommit: (value: unknown) => void
  /** A drag of a number: live values between start and end (one step). */
  onLiveStart?: () => void
  onLive?: (value: unknown) => void
  onLiveEnd?: () => void
  'aria-label': string
  /** In a sheet cell: no frame of its own, fills the cell. */
  compact?: boolean
  autoFocus?: boolean
  /** Numbers with a range show a slider beside the field (the row form). */
  ranged?: boolean
}

const NONE_CHOICE = '\u0000none'

export function ValueControl(props: ValueControlProps) {
  const { spec, value, onCommit, 'aria-label': label } = props
  switch (spec.type) {
    case 'number': {
      const v = typeof value === 'number' ? value : (defaultValue(spec) as number)
      const step = spec.step ?? (spec.whole ? 1 : 0.1)
      // A number with a range shows where it sits in it (a slider beside the field): easy to try values while playing.
      if (props.ranged && spec.min !== undefined && spec.max !== undefined && spec.max > spec.min && (spec.max - spec.min) / step <= 100000) {
        return (
          <Slider
            value={v}
            min={spec.min}
            max={spec.max}
            step={step}
            withInput
            precision={spec.whole ? 0 : undefined}
            unit={spec.unit ? ` ${spec.unit}` : undefined}
            inputClassName={spec.unit ? 'w-24' : 'w-20'}
            marks={spec.default !== undefined ? [spec.default] : undefined}
            className="w-full"
            aria-label={label}
            onChangeStart={props.onLiveStart}
            onChange={(n) => (props.onLive ? props.onLive(n) : onCommit(n))}
            onChangeEnd={props.onLiveEnd ? () => props.onLiveEnd!() : undefined}
            onCommit={(n) => onCommit(n)}
          />
        )
      }
      return (
        <NumberField
          value={v}
          min={spec.min}
          max={spec.max}
          step={step}
          precision={spec.whole ? 0 : undefined}
          unit={spec.unit ? ` ${spec.unit}` : undefined}
          className="w-full"
          aria-label={label}
          onScrubStart={props.onLiveStart}
          onChange={(n) => (props.onLive ? props.onLive(n) : onCommit(n))}
          onScrubEnd={props.onLiveEnd ? () => props.onLiveEnd!() : undefined}
          onCommit={(n) => onCommit(n)}
        />
      )
    }
    case 'text':
      return <TextValue value={typeof value === 'string' ? value : ''} long={!!spec.long && !props.compact} onCommit={onCommit} aria-label={label} autoFocus={props.autoFocus} />
    case 'yesno':
      return <Switch checked={value === true} onCheckedChange={(b) => onCommit(b)} aria-label={label} />
    case 'choice': {
      const options = spec.options.map((o) => ({ value: o, label: o }))
      return (
        <Select
          value={typeof value === 'string' && spec.options.includes(value) ? value : NONE_CHOICE}
          onValueChange={(v) => onCommit(v === NONE_CHOICE ? '' : v)}
          options={[{ value: NONE_CHOICE, label: 'None' }, ...options]}
          className="w-full"
          aria-label={label}
        />
      )
    }
    case 'color':
      return <ColorField value={typeof value === 'string' ? value : '#ffffff'} onChange={(c) => (props.onLive ? props.onLive(c) : onCommit(c))} onChangeStart={props.onLiveStart} onChangeEnd={props.onLiveEnd} onCommit={(c) => onCommit(c)} aria-label={label} />
    case 'asset':
      return <AssetValue spec={spec} value={typeof value === 'string' ? value : ''} onCommit={onCommit} aria-label={label} />
    case 'link':
      return <LinkValue table={spec.table} value={typeof value === 'string' ? value : ''} onCommit={onCommit} aria-label={label} />
    case 'list':
      return <ListValue spec={spec} value={Array.isArray(value) ? value : []} onCommit={onCommit} aria-label={label} />
  }
}

/** Text kept when Enter is pressed or the field is left (one step, not one per letter); Escape puts it back. */
export function TextValue({ value, long = false, onCommit, autoFocus, placeholder, maxLength, mono, className = 'w-full', 'aria-label': label }: { value: string; long?: boolean; onCommit: (v: string) => void; autoFocus?: boolean; placeholder?: string; maxLength?: number; mono?: boolean; className?: string; 'aria-label': string }) {
  const [draft, setDraft] = useState(value)
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setDraft(value)
  }, [value])
  const keep = () => {
    editing.current = false
    if (draft !== value) onCommit(draft)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      editing.current = false
      setDraft(value)
      ;(event.target as HTMLElement).blur()
    } else if (event.key === 'Enter' && (!long || event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      keep()
      ;(event.target as HTMLElement).blur()
    }
  }
  const common = {
    value: draft,
    'aria-label': label,
    autoFocus,
    onFocus: () => (editing.current = true),
    onBlur: keep,
    onKeyDown,
    'data-ui-consume-escape': draft !== value ? '' : undefined,
    placeholder,
    maxLength,
  }
  return long ? (
    <Textarea {...common} minRows={2} maxRows={8} mono={mono} onChange={(e) => setDraft(e.target.value)} className={className} />
  ) : (
    <Input {...common} mono={mono} onChange={(e) => setDraft(e.target.value)} className={className} />
  )
}

function AssetValue({ spec, value, onCommit, 'aria-label': label }: { spec: Extract<ValueSpec, { type: 'asset' }>; value: string; onCommit: (v: string) => void; 'aria-label': string }) {
  const [open, setOpen] = useState(false)
  const name = value ? value.slice(value.lastIndexOf('/') + 1) : ''
  const kind = spec.kind ?? 'file'
  const image = kind === 'image'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${name || 'none'}`}
          className={cn(buttonFieldSurface, 'flex h-6 w-full min-w-0 items-center gap-1.5 px-0.5 pr-2 text-left text-sm')}
        >
          {image ? <Thumb picture={value} label={name || '?'} size={18} className="rounded-sm" /> : null}
          <span className={cn('min-w-0 flex-1 truncate', value ? 'text-fg' : 'text-fg-subtle')}>{name || `Choose a ${KIND_WORDS[kind].one}…`}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent padded={false} className="w-auto">
        <FilePickList
          kind={spec.kind}
          value={value}
          aria-label={label}
          onPick={(path) => {
            onCommit(path ?? '')
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Rows of a table as pick items (picture, name, id). */
export function useRowItems(table: string): PickItem[] {
  const doc = useGameData((s) => s.files[tablePath(table)]?.doc)
  return useMemo(() => {
    if (!doc || !('rows' in doc)) return []
    return doc.rows.map((r) => ({ value: r.id, label: rowTitle(doc, r), sub: r.id, picture: rowPicture(doc, r) || undefined }))
  }, [doc])
}

function LinkValue({ table, value, onCommit, 'aria-label': label }: { table: string; value: string; onCommit: (v: string) => void; 'aria-label': string }) {
  const [open, setOpen] = useState(false)
  const doc = useGameData((s) => s.files[tablePath(table)]?.doc)
  const items = useRowItems(table)
  const row = items.find((i) => i.value === value)
  const missing = !!value && !row
  const go = () => {
    const ui = useDataUi.getState()
    ui.select(tablePath(table))
    ui.selectRow(tablePath(table), value)
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${label}: ${row?.label ?? (value || 'none')}`}
            className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center gap-1.5 px-0.5 pr-2 text-left text-sm', missing && 'border-danger')}
          >
            {row ? <Thumb picture={row.picture ?? ''} label={row.label} size={18} className="rounded-sm" /> : null}
            <span className={cn('min-w-0 flex-1 truncate', row ? 'text-fg' : missing ? 'text-danger' : 'text-fg-subtle')}>
              {row ? row.label : missing ? `“${value}” is not in ${doc?.name ?? table}` : doc ? `Choose from ${doc.name}…` : `No table “${table}”`}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent padded={false} className="w-auto">
          <PickList
            items={items}
            value={value || null}
            allowNone
            placeholder={`Search ${doc?.name ?? table}`}
            empty={doc ? `${doc.name} has no rows yet.` : `There is no table “${table}”.`}
            aria-label={label}
            onPick={(v) => {
              onCommit(v ?? '')
              setOpen(false)
            }}
          />
        </PopoverContent>
      </Popover>
      {row ? <IconButton label={`Go to ${row.label}`} icon={ArrowUpRight} onClick={go} /> : null}
    </div>
  )
}

/** A list: single values one per row, or small records as a little table. */
function ListValue({ spec, value, onCommit, 'aria-label': label }: { spec: Extract<ValueSpec, { type: 'list' }>; value: unknown[]; onCommit: (v: unknown[]) => void; 'aria-label': string }) {
  const fields = spec.fields?.length ? spec.fields : null
  const setItem = (i: number, item: unknown) => onCommit(value.map((x, j) => (j === i ? item : x)))
  const remove = (i: number) => onCommit(value.filter((_, j) => j !== i))
  const move = (from: number, to: number) => {
    if (to < 0 || to >= value.length) return
    const next = [...value]
    const [x] = next.splice(from, 1)
    next.splice(to, 0, x)
    onCommit(next)
  }
  return (
    <div className="flex w-full min-w-0 flex-col gap-1" role="group" aria-label={label}>
      {fields && value.length ? (
        <div className="grid items-center gap-1 pl-5 text-2xs font-medium text-fg-subtle" style={{ gridTemplateColumns: `repeat(${fields.length}, minmax(0, 1fr)) 24px` }}>
          {fields.map((f) => (
            <span key={f.key} className="truncate">
              {fieldLabel(f)}
            </span>
          ))}
        </div>
      ) : null}
      {value.map((item, i) => (
        <div key={i} className="group/item flex min-w-0 items-center gap-1">
          <span className="flex w-4 shrink-0 flex-col items-center text-fg-subtle" aria-hidden>
            <GripVertical size={12} strokeWidth={ICON_STROKE} />
          </span>
          {fields ? (
            <div className="grid min-w-0 flex-1 items-center gap-1" style={{ gridTemplateColumns: `repeat(${fields.length}, minmax(0, 1fr))` }}>
              {fields.map((f) => (
                <ValueControl
                  key={f.key}
                  spec={f}
                  value={(item as Record<string, unknown> | null)?.[f.key]}
                  aria-label={`${label} ${i + 1}: ${fieldLabel(f)}`}
                  onCommit={(v) => setItem(i, { ...(item as Record<string, unknown>), [f.key]: v })}
                />
              ))}
            </div>
          ) : (
            <div className="min-w-0 flex-1">
              <ValueControl spec={spec.of ?? { type: 'text' }} value={item} aria-label={`${label} ${i + 1}`} onCommit={(v) => setItem(i, v)} />
            </div>
          )}
          <IconButton
            label="Remove"
            icon={X}
            tooltip={false}
            className="opacity-0 group-focus-within/item:opacity-100 group-hover/item:opacity-100"
            onClick={() => remove(i)}
            onKeyDown={(e) => {
              if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                e.preventDefault()
                move(i, i + (e.key === 'ArrowUp' ? -1 : 1))
              }
            }}
          />
        </div>
      ))}
      <div>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => onCommit([...value, newListItem(spec)])}>
          Add
        </Button>
      </div>
    </div>
  )
}

/** A short text of a value, for lists and sheet cells that are not being edited. */
export function valueText(field: DataField | ValueSpec, value: unknown, tables?: Record<string, { name: string; rows: { id: string }[]; fields: DataField[]; title?: string }>): string {
  switch (field.type) {
    case 'number':
      return typeof value === 'number' ? `${Math.round(value * 1000) / 1000}${field.unit ? ` ${field.unit}` : ''}` : ''
    case 'yesno':
      return value === true ? 'Yes' : 'No'
    case 'asset':
      return typeof value === 'string' && value ? value.slice(value.lastIndexOf('/') + 1) : ''
    case 'link': {
      if (typeof value !== 'string' || !value) return ''
      const t = tables?.[field.table]
      const row = t?.rows.find((r) => r.id === value)
      return row && t ? rowTitle(t as never, row as never) : value
    }
    case 'list':
      return Array.isArray(value) ? (value.length ? `${value.length} ${value.length === 1 ? 'item' : 'items'}` : '') : ''
    default:
      return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
  }
}

export { pictureField, titleField }
