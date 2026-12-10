/**
 * A field's settings, changed in place (each change one undo step): its name,
 * type (values are converted), range and unit, options, what kind of file or
 * which table it takes, what a list holds, its default and description, and
 * under More the name code uses. Also the "Add field" menu.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Field,
  FieldRow,
  IconButton,
  InlineText,
  Input,
  More,
  NumberField,
  Select,
  Switch,
  Textarea,
} from '@/components/ui'
import {
  ASSET_KINDS,
  FIELD_TYPES,
  KEY_PATTERN,
  fieldLabel,
  type DataField,
  type FieldInput,
  type FieldType,
  type ValueSpec,
} from '@shared/game-data/format'
import { addFieldTo, changeTypeOf, deleteFieldOf, moveFieldOf, renameOptionOf, updateFieldOf } from './actions'
import { FIELD_TYPE_INFO } from './icons'
import { KIND_WORDS } from './Pickers'
import { getTable, tableEntries, useGameData } from './store'
import { TextValue, ValueControl } from './ValueControl'

/** A new field of a type, with sensible settings. */
export function newFieldOf(type: FieldType, tableId: string): FieldInput {
  const label = FIELD_TYPE_INFO[type].label
  switch (type) {
    case 'number':
      return { type, label: 'Number', min: 0, max: 999, whole: true }
    case 'choice':
      return { type, label: 'Kind', options: ['first', 'second'] }
    case 'asset':
      return { type, label: 'Picture', kind: 'image' }
    case 'link':
      return { type, label: 'Link', table: tableId }
    case 'list':
      return { type, label: 'List', of: { type: 'text' } }
    case 'yesno':
      return { type, label: 'Yes or no' }
    default:
      return { type, label } as FieldInput
  }
}

/** The "Add field" menu: a type, then the field appears (named after its type) for its name to be typed. */
export function AddFieldMenu({ tableId, index, onAdded, children }: { tableId: string; index?: number; onAdded: (key: string) => void; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>What it holds</DropdownMenuLabel>
        {FIELD_TYPES.map((type) => (
          <DropdownMenuItem key={type} icon={FIELD_TYPE_INFO[type].icon} description={FIELD_TYPE_INFO[type].line} onSelect={() => onAdded(addFieldTo(tableId, newFieldOf(type, tableId), index))}>
            {FIELD_TYPE_INFO[type].label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const TYPE_OPTIONS = FIELD_TYPES.map((t) => ({ value: t, label: FIELD_TYPE_INFO[t].label, icon: FIELD_TYPE_INFO[t].icon }))

export function FieldSettings({ tableId, field, onClose, onKeyChange }: { tableId: string; field: DataField; onClose?: () => void; /** Its code name changed (a new field named for the first time). */ onKeyChange?: (key: string) => void }) {
  const files = useGameData((s) => s.files)
  const tables = tableEntries(files)
  const table = getTable(tableId)
  const index = table?.fields.findIndex((f) => f.key === field.key) ?? -1
  const count = table?.fields.length ?? 0
  const update = (patch: Partial<DataField>, what?: string) => {
    const key = updateFieldOf(tableId, field.key, patch, what)
    if (key !== field.key) onKeyChange?.(key)
  }
  const name = fieldLabel(field)
  const [keyDraft, setKeyDraft] = useState<string | null>(null)
  const keyText = keyDraft ?? field.key
  const keyOk = KEY_PATTERN.test(keyText) && keyText !== 'id' && (keyText === field.key || !table?.fields.some((f) => f.key === keyText))

  return (
    <div className="flex w-80 flex-col gap-2 p-3" data-field-settings={field.key}>
      <div className="flex items-center gap-1">
        <InlineText value={name} onCommit={(v) => update({ label: v })} required aria-label="Field name" className="-ml-1 min-w-0 flex-1 text-md font-semibold" />
        <IconButton label="Move up" icon={ArrowUp} disabled={index <= 0} onClick={() => moveFieldOf(tableId, field.key, index - 1)} />
        <IconButton label="Move down" icon={ArrowDown} disabled={index < 0 || index >= count - 1} onClick={() => moveFieldOf(tableId, field.key, index + 1)} />
        {onClose ? <IconButton label="Close" icon={X} onClick={onClose} /> : null}
      </div>
      <Field label="Type">
        <Select value={field.type} options={TYPE_OPTIONS} onValueChange={(t) => changeTypeOf(tableId, field.key, t as FieldType)} className="w-full" aria-label="Type" />
      </Field>
      <TypeSettings spec={field} tables={tables.map((t) => ({ id: t.id, name: t.doc?.name || t.id }))} onChange={(patch, what) => update(patch as Partial<DataField>, what)} onRenameOption={(from, to) => renameOptionOf(tableId, field.key, from, to)} />
      {field.type !== 'list' ? (
        <Field label="New rows get" hint="What a new row starts with">
          <ValueControl spec={field} value={field.default ?? undefined} aria-label="Default value" onCommit={(v) => update({ default: v } as Partial<DataField>, `Change the default of “${name}”`)} />
        </Field>
      ) : null}
      <Field label="About" alignTop hint="One plain sentence: what it means in this game (Claude reads it too)">
        <DescriptionText value={field.description ?? ''} onCommit={(v) => update({ description: v || undefined }, `Describe “${name}”`)} />
      </Field>
      <More id="data.field">
        <Field label="In code" hint="What game code reads: row.<name>. Changing it can break code that uses the old one.">
          <Input
            mono
            value={keyText}
            invalid={!keyOk}
            aria-label="Name in code"
            onChange={(e) => setKeyDraft(e.target.value)}
            onBlur={() => {
              if (keyOk && keyText !== field.key) update({ key: keyText }, `Rename “${name}” in code to “${keyText}”`)
              setKeyDraft(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') setKeyDraft(null)
            }}
            className="w-full"
          />
        </Field>
      </More>
      <div className="flex justify-end border-t border-line pt-2">
        <Button
          variant="danger"
          size="sm"
          icon={Trash2}
          onClick={() => {
            deleteFieldOf(tableId, field.key)
            onClose?.()
          }}
        >
          Delete field
        </Button>
      </div>
    </div>
  )
}

function DescriptionText({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Textarea
      value={draft ?? value}
      minRows={1}
      maxRows={4}
      placeholder="What it means here"
      aria-label="About this field"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== value) onCommit(draft.trim())
        setDraft(null)
      }}
      className="w-full"
    />
  )
}

/** The settings of a value's type (a field, or what a list holds). */
function TypeSettings({ spec, tables, onChange, onRenameOption, nested = false }: { spec: ValueSpec; tables: { id: string; name: string }[]; onChange: (patch: Partial<ValueSpec>, what?: string) => void; onRenameOption?: (from: string, to: string) => void; nested?: boolean }) {
  switch (spec.type) {
    case 'number':
      return (
        <>
          <FieldRow>
            <Field label="From">
              <NumberField value={spec.min ?? 0} onCommit={(v) => onChange({ min: v }, 'Change the lowest value')} aria-label="Lowest" className="w-full" />
            </Field>
            <Field label="To" className="[--field-label-width:24px]">
              <NumberField value={spec.max ?? 0} onCommit={(v) => onChange({ max: v }, 'Change the highest value')} aria-label="Highest" className="w-full" />
            </Field>
          </FieldRow>
          <Field label="Whole numbers">
            <Switch checked={!!spec.whole} onCheckedChange={(b) => onChange({ whole: b || undefined, ...(b ? {} : { step: spec.step ?? 0.1 }) }, b ? 'Use whole numbers' : 'Allow fractions')} aria-label="Whole numbers" />
          </Field>
          <Field label="Unit" hint="Shown after the value: gold, m/s, %, HP">
            <TextValue value={spec.unit ?? ''} placeholder="none" maxLength={16} aria-label="Unit" onCommit={(v) => onChange({ unit: v.trim() || undefined }, 'Change the unit')} />
          </Field>
        </>
      )
    case 'text':
      return (
        <Field label="Long text">
          <Switch checked={!!spec.long} onCheckedChange={(b) => onChange({ long: b || undefined }, b ? 'Allow long text' : 'Use one line')} aria-label="Long text" />
        </Field>
      )
    case 'choice':
      return <OptionsEditor options={spec.options} onChange={(options, what) => onChange({ options }, what)} onRename={onRenameOption} />
    case 'asset':
      return (
        <Field label="Takes">
          <Select value={spec.kind ?? 'file'} options={ASSET_KINDS.map((k) => ({ value: k, label: KIND_WORDS[k].one.charAt(0).toUpperCase() + KIND_WORDS[k].one.slice(1) }))} onValueChange={(k) => onChange({ kind: k === 'file' ? undefined : (k as never) }, 'Change what it takes')} className="w-full" aria-label="Takes" />
        </Field>
      )
    case 'link':
      return (
        <Field label="Rows of">
          <Select value={spec.table} options={tables.length ? tables.map((t) => ({ value: t.id, label: t.name })) : [{ value: spec.table, label: spec.table }]} onValueChange={(t) => onChange({ table: t }, 'Change the table it links to')} className="w-full" aria-label="Links to rows of" />
        </Field>
      )
    case 'list':
      if (nested) return null
      return <ListSettings spec={spec} tables={tables} onChange={onChange} />
    default:
      return null
  }
}

function OptionsEditor({ options, onChange, onRename }: { options: string[]; onChange: (options: string[], what: string) => void; onRename?: (from: string, to: string) => void }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const name = draft.trim()
    if (!name || options.includes(name)) return
    onChange([...options, name], `Add option “${name}”`)
    setDraft('')
  }
  return (
    <Field label="Options" alignTop>
      <div className="flex w-full min-w-0 flex-col gap-0.5">
        {options.map((o, i) => (
          <div key={o} className="group/opt flex min-w-0 items-center gap-1">
            <InlineText value={o} required aria-label={`Option ${i + 1}`} className="-ml-1 min-w-0 flex-1 text-sm" onCommit={(v) => (onRename ? onRename(o, v) : onChange(options.map((x) => (x === o ? v : x)), `Rename option “${o}”`))} />
            <IconButton label={`Remove “${o}”`} icon={X} tooltip={false} className="opacity-0 group-focus-within/opt:opacity-100 group-hover/opt:opacity-100" onClick={() => onChange(options.filter((x) => x !== o), `Remove option “${o}”`)} />
          </div>
        ))}
        <Input
          value={draft}
          placeholder="Add an option"
          aria-label="New option"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
          onBlur={add}
          trailing={draft ? <Plus size={12} aria-hidden /> : null}
          className="w-full"
        />
      </div>
    </Field>
  )
}

/** What a list holds: single values of a type, or records with fields of their own. */
function ListSettings({ spec, tables, onChange }: { spec: Extract<ValueSpec, { type: 'list' }>; tables: { id: string; name: string }[]; onChange: (patch: Partial<ValueSpec>, what?: string) => void }) {
  const record = !!spec.fields?.length
  const singles = FIELD_TYPES.filter((t) => t !== 'list')
  const fields = spec.fields ?? []
  const setFields = (next: DataField[], what: string) => onChange({ fields: next, of: undefined }, what)
  return (
    <>
      <Field label="Each item">
        <Select
          value={record ? 'record' : (spec.of?.type ?? 'text')}
          options={[...singles.map((t) => ({ value: t, label: `One ${FIELD_TYPE_INFO[t].label.toLowerCase()}`, icon: FIELD_TYPE_INFO[t].icon })), { value: 'record', label: 'Several fields (like item and chance)' }]}
          onValueChange={(v) =>
            v === 'record'
              ? setFields([{ key: 'name', label: 'Name', type: 'text' }, { key: 'amount', label: 'Amount', type: 'number', min: 0, max: 999, whole: true }], 'Make each item a record')
              : onChange({ of: { type: v as Exclude<FieldType, 'list'>, ...(v === 'choice' ? { options: ['first', 'second'] } : v === 'link' ? { table: tables[0]?.id ?? '' } : {}) } as ValueSpec, fields: undefined }, 'Change what the list holds')
          }
          className="w-full"
          aria-label="Each item"
        />
      </Field>
      {!record && spec.of ? <TypeSettings spec={spec.of} tables={tables} nested onChange={(patch, what) => onChange({ of: { ...spec.of!, ...patch } as ValueSpec }, what)} /> : null}
      {record ? (
        <Field label="Its fields" alignTop>
          <div className="flex w-full min-w-0 flex-col gap-1">
            {fields.map((f, i) => (
              <div key={f.key} className="group/sub flex min-w-0 items-center gap-1">
                <InlineText value={fieldLabel(f)} required aria-label={`Field ${i + 1} name`} className="-ml-1 w-24 min-w-0 text-sm" onCommit={(v) => setFields(fields.map((x, j) => (j === i ? { ...x, label: v } : x)), `Rename “${fieldLabel(f)}”`)} />
                <Select
                  value={f.type}
                  size="sm"
                  options={singles.map((t) => ({ value: t, label: FIELD_TYPE_INFO[t].label }))}
                  onValueChange={(t) => setFields(fields.map((x, j) => (j === i ? ({ key: x.key, label: x.label, type: t, ...(t === 'choice' ? { options: ['first', 'second'] } : t === 'link' ? { table: tables[0]?.id ?? '' } : t === 'number' ? { min: 0, max: 999, whole: true } : {}) } as DataField) : x)), `Change “${fieldLabel(f)}”`)}
                  className="min-w-0 flex-1"
                  aria-label={`Field ${i + 1} type`}
                />
                {f.type === 'link' ? (
                  <Select value={f.table} size="sm" options={tables.map((t) => ({ value: t.id, label: t.name }))} onValueChange={(t) => setFields(fields.map((x, j) => (j === i ? ({ ...x, table: t } as DataField) : x)), `Change “${fieldLabel(f)}”`)} className="w-24" aria-label={`Field ${i + 1} table`} />
                ) : null}
                <IconButton label={`Remove “${fieldLabel(f)}”`} icon={X} tooltip={false} disabled={fields.length <= 1} className="opacity-0 group-focus-within/sub:opacity-100 group-hover/sub:opacity-100" onClick={() => setFields(fields.filter((_, j) => j !== i), `Remove “${fieldLabel(f)}”`)} />
              </div>
            ))}
            <div>
              <Button
                size="sm"
                variant="ghost"
                icon={Plus}
                onClick={() => {
                  const taken = new Set(fields.map((f) => f.key))
                  let n = fields.length + 1
                  while (taken.has(`field${n}`)) n++
                  setFields([...fields, { key: `field${n}`, label: `Field ${n}`, type: 'text' }], 'Add a field to the list')
                }}
              >
                Add field
              </Button>
            </div>
          </div>
        </Field>
      ) : null}
    </>
  )
}
