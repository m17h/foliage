/**
 * One table on the Data screen: a toolbar (name, count, search, list or
 * sheet, settings, add), then either the list (rows with pictures and their
 * key stats beside the selected row's form, RPG Maker's way) or the sheet
 * (SheetView.tsx). Fields are changed in place from the form.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { CopyPlus, Ellipsis, ImagePlus, List as ListIcon, Plus, Settings2, Sheet, Trash2, ArrowUp, ArrowDown, Code2 } from 'lucide-react'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  EmptyState,
  Field,
  IconButton,
  InlineText,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchInput,
  SegmentedControl,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import {
  defaultValue,
  fieldLabel,
  oneOf,
  pictureField,
  rowPicture,
  rowTitle,
  titleField,
  type DataField,
  type DataRow,
  type DataTable,
} from '@shared/game-data/format'
import { searchRows } from '@shared/game-data/ops'
import { addRowTo, deleteRowsIn, duplicateRowsIn, moveRowsIn, renameRowId, setValue, valueGesture } from './actions'
import { AddFieldMenu, FieldSettings } from './FieldSettings'
import { DATA_ICON, tintOf } from './icons'
import { SheetView } from './SheetView'
import { tablesById, useGameData } from './store'
import { TableSettings } from './TableSettings'
import { useDataUi, viewOf } from './ui-store'
import { FilePickList, Thumb } from './Pickers'
import { AssetThumb } from '@/panels/sprites/AssetThumb'
import { ValueControl, valueText } from './ValueControl'
import { TryOnButton } from './TryOnButton'

export function TableView({ id, path, table }: { id: string; path: string; table: DataTable }) {
  const view = useDataUi((s) => viewOf(s, path))
  const query = useDataUi((s) => s.queries[path] ?? '')
  const selectedRow = useDataUi((s) => s.rows[path] ?? null)
  const sort = useDataUi((s) => s.sorts[path])
  const rows = useMemo(() => sortRows(table, searchRows(table, query), sort), [table, query, sort])
  const one = oneOf(table)
  const Icon = DATA_ICON[table.icon ?? 'table']
  // The selected row stays one that exists (the first when none is picked).
  const current = table.rows.find((r) => r.id === selectedRow) ?? rows[0] ?? null
  useEffect(() => {
    if (current?.id !== selectedRow && (current || selectedRow)) useDataUi.getState().selectRow(path, current?.id ?? null)
  }, [current, selectedRow, path])

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-table={id}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <Icon size={16} strokeWidth={1.75} aria-hidden style={{ color: tintOf(table.icon) }} className="shrink-0" />
        <InlineText value={table.name} required aria-label="Table name" className="-ml-0.5 min-w-0 max-w-64 text-md font-semibold" onCommit={(v) => import('./actions').then((a) => a.setTableSettings(id, { name: v }, `Rename table “${table.name}” to “${v}”`))} />
        <span className="shrink-0 text-xs text-fg-subtle tabular-nums">
          {table.rows.length} {table.rows.length === 1 ? one : plural(one)}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <SearchInput value={query} onValueChange={(q) => useDataUi.getState().setQuery(path, q)} placeholder={`Search ${table.name.toLowerCase()}`} className="w-48" aria-label={`Search ${table.name}`} />
          <SegmentedControl
            value={view}
            onValueChange={(v) => useDataUi.getState().setView(path, v)}
            options={[
              { value: 'list', label: 'List', icon: ListIcon, tooltip: 'One at a time, with its form' },
              { value: 'sheet', label: 'Sheet', icon: Sheet, tooltip: 'Every field as a column, like a spreadsheet' },
            ]}
          />
          <Popover>
            <Tooltip content="Table settings">
              <PopoverTrigger asChild>
                <IconButton label="Table settings" icon={Settings2} tooltip={false} />
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent align="end" padded={false} className="w-auto">
              <TableSettings id={id} path={path} table={table} />
            </PopoverContent>
          </Popover>
          <Button variant="primary" size="sm" icon={Plus} onClick={() => addRowTo(id, current ? table.rows.indexOf(current) + 1 : undefined)}>
            Add {one}
          </Button>
        </div>
      </div>
      {view === 'sheet' ? (
        <SheetView id={id} path={path} table={table} rows={rows} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <RowList id={id} path={path} table={table} rows={rows} current={current} query={query || (sort ? 'sorted' : '')} />
          {current ? <RowForm key={`${path}:${current.id}`} id={id} table={table} row={current} /> : <NoRows table={table} id={id} filtered={!!query && table.rows.length > 0} />}
        </div>
      )}
    </div>
  )
}

/** Rows in the order a sort asks for (numbers by value, the rest as text; ties keep the table's order). */
function sortRows(table: DataTable, rows: DataRow[], sort: { key: string; dir: 1 | -1 } | undefined): DataRow[] {
  const field = sort ? table.fields.find((f) => f.key === sort.key) : null
  if (!sort || !field) return rows
  const at = new Map(table.rows.map((r, i) => [r.id, i]))
  const value = (r: DataRow) => (r[field.key] === undefined ? defaultValue(field) : r[field.key])
  return [...rows].sort((a, b) => {
    const x = value(a)
    const y = value(b)
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true, sensitivity: 'base' })
    return c * sort.dir || at.get(a.id)! - at.get(b.id)!
  })
}

export const plural = (one: string): string => (/[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(s|sh|ch|x|z)$/.test(one) ? `${one}es` : `${one}s`)

function NoRows({ table, id, filtered }: { table: DataTable; id: string; filtered: boolean }) {
  const one = oneOf(table)
  return (
    <div className="flex min-w-0 flex-1 items-center justify-center">
      {filtered ? (
        <EmptyState title="Nothing matches" description="Try other words, or clear the search." />
      ) : (
        <EmptyState
          icon={DATA_ICON[table.icon ?? 'table']}
          title={`No ${plural(one)} yet`}
          description={`Add the first ${one}, then fill in its fields. Game code reads them with game.data.rows('${id}').`}
          action={
            <Button variant="primary" icon={Plus} onClick={() => addRowTo(id)}>
              Add {one}
            </Button>
          }
        />
      )}
    </div>
  )
}

/** Two numbers that say the most about a row ("Attack 5 · Price 60"). */
function summaryOf(table: DataTable, row: DataRow, tables: Record<string, DataTable>): string {
  const skip = new Set([titleField(table)?.key, pictureField(table)?.key])
  const picks = table.fields.filter((f) => !skip.has(f.key) && (f.type === 'number' || f.type === 'choice' || f.type === 'link')).slice(0, 3)
  return picks
    .map((f) => {
      const text = valueText(f, row[f.key], tables)
      return text ? (f.type === 'number' ? `${fieldLabel(f)} ${text}` : text) : ''
    })
    .filter(Boolean)
    .join(' · ')
}

function RowList({ id, path, table, rows, current, query }: { id: string; path: string; table: DataTable; rows: DataRow[]; current: DataRow | null; query: string }) {
  const listRef = useRef<HTMLDivElement>(null)
  const files = useGameData((s) => s.files)
  const tables = useMemo(() => tablesById(files), [files])
  const [drop, setDrop] = useState<{ index: number } | null>(null)
  const dragging = useRef<string | null>(null)
  const one = oneOf(table)
  const select = (rowId: string | null) => useDataUi.getState().selectRow(path, rowId)

  useEffect(() => {
    if (current) listRef.current?.querySelector(`[data-row="${CSS.escape(current.id)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!current) return
    const i = rows.indexOf(current)
    const mod = event.ctrlKey || event.metaKey
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.altKey && !query) {
      event.preventDefault()
      const at = table.rows.indexOf(current)
      moveRowsIn(id, [current.id], at + (event.key === 'ArrowUp' ? -1 : 1))
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = rows[Math.max(0, Math.min(rows.length - 1, i + (event.key === 'ArrowDown' ? 1 : -1)))]
      if (next) select(next.id)
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const next = event.key === 'Home' ? rows[0] : rows.at(-1)
      if (next) select(next.id)
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      deleteRowsIn(id, [current.id])
    } else if (mod && event.key.toLowerCase() === 'd') {
      event.preventDefault()
      duplicateRowsIn(id, [current.id])
    } else if (event.key === 'Enter') {
      event.preventDefault()
      document.querySelector<HTMLElement>('[data-row-form] input, [data-row-form] button[role="switch"], [data-row-form] button')?.focus()
    }
  }

  const onDragOver = (event: DragEvent<HTMLDivElement>, index: number) => {
    if (!dragging.current || query) return
    event.preventDefault()
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    setDrop({ index: event.clientY > box.top + box.height / 2 ? index + 1 : index })
  }

  return (
    <div className="flex w-[300px] shrink-0 flex-col border-r border-line">
      <div
        ref={listRef}
        role="listbox"
        aria-label={table.name}
        tabIndex={0}
        aria-activedescendant={current ? `row-${current.id}` : undefined}
        onKeyDown={onKeyDown}
        className="min-h-0 flex-1 overflow-y-auto py-1 outline-none focus-visible:bg-[color-mix(in_srgb,var(--color-accent)_3%,transparent)]"
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null)
        }}
      >
        {rows.map((row, index) => {
          const title = rowTitle(table, row)
          const selected = row.id === current?.id
          return (
            <ContextMenu key={row.id}>
              <ContextMenuTrigger asChild>
                <div
                  id={`row-${row.id}`}
                  data-row={row.id}
                  role="option"
                  aria-selected={selected}
                  draggable={!query}
                  onDragStart={(e) => {
                    dragging.current = row.id
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', row.id)
                  }}
                  onDragEnd={() => {
                    dragging.current = null
                    setDrop(null)
                  }}
                  onDragOver={(e) => onDragOver(e, index)}
                  onDrop={(e) => {
                    e.preventDefault()
                    const from = dragging.current
                    const at = drop?.index ?? index
                    dragging.current = null
                    setDrop(null)
                    if (!from) return
                    const fromIndex = table.rows.findIndex((r) => r.id === from)
                    moveRowsIn(id, [from], fromIndex < at ? at - 1 : at)
                  }}
                  onClick={() => {
                    select(row.id)
                    listRef.current?.focus({ preventScroll: true })
                  }}
                  className={cn(
                    'relative mx-1 flex h-12 cursor-default items-center gap-2.5 rounded-md px-2 select-none',
                    selected ? 'bg-accent-soft' : 'hover:bg-hover',
                  )}
                >
                  {drop && drop.index === index ? <span aria-hidden className="absolute inset-x-1 -top-px h-0.5 rounded-full bg-accent" /> : null}
                  {drop && drop.index === index + 1 && index === rows.length - 1 ? <span aria-hidden className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-accent" /> : null}
                  <Thumb picture={rowPicture(table, row)} label={title} size={32} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn('truncate text-sm', selected ? 'font-medium text-fg' : 'text-fg')}>{title}</span>
                    <span className="truncate text-xs text-fg-subtle">{summaryOf(table, row, tables) || row.id}</span>
                  </span>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem icon={CopyPlus} shortcut="Mod+D" onSelect={() => duplicateRowsIn(id, [row.id])}>
                  Duplicate
                </ContextMenuItem>
                <ContextMenuItem icon={ArrowUp} shortcut="Alt+ArrowUp" disabled={index === 0 || !!query} onSelect={() => moveRowsIn(id, [row.id], table.rows.indexOf(row) - 1)}>
                  Move up
                </ContextMenuItem>
                <ContextMenuItem icon={ArrowDown} shortcut="Alt+ArrowDown" disabled={index === rows.length - 1 || !!query} onSelect={() => moveRowsIn(id, [row.id], table.rows.indexOf(row) + 1)}>
                  Move down
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem icon={Trash2} danger shortcut="Delete" onSelect={() => deleteRowsIn(id, [row.id])}>
                  Delete
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
      </div>
      <div className="flex shrink-0 items-center border-t border-line px-2 py-1.5">
        <Button variant="ghost" size="sm" icon={Plus} onClick={() => addRowTo(id, current ? table.rows.indexOf(current) + 1 : undefined)}>
          Add {one}
        </Button>
      </div>
    </div>
  )
}

/** The selected row: its picture and name on top, then every field. */
function RowForm({ id, table, row }: { id: string; table: DataTable; row: DataRow }) {
  const title = titleField(table)
  const picture = pictureField(table)
  const name = rowTitle(table, row)
  const fields = table.fields.filter((f) => f.key !== title?.key && f.key !== picture?.key)
  const [fresh, setFresh] = useState<string | null>(null)

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-row-form={row.id}>
      <div className="mx-auto flex max-w-[640px] flex-col gap-5 px-6 py-5">
        <div className="flex items-start gap-4">
          {picture ? (
            <PictureButton tableId={id} row={row} field={picture} name={name} />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1">
            {title ? (
              <InlineText value={typeof row[title.key] === 'string' ? (row[title.key] as string) : ''} placeholder={`Name this ${oneOf(table)}`} aria-label={fieldLabel(title)} className="-ml-1 text-lg font-semibold" onCommit={(v) => setValue(id, row.id, title.key, v)} />
            ) : (
              <span className="text-lg font-semibold text-fg">{row.id}</span>
            )}
            <RowIdLine tableId={id} row={row} />
          </div>
          <div className="flex shrink-0 items-center gap-0.5 pt-1">
            <TryOnButton tableId={id} row={row} name={name} />
            <IconButton label={`Duplicate ${name}`} icon={CopyPlus} shortcut="Mod+D" onClick={() => duplicateRowsIn(id, [row.id])} />
            <IconButton label={`Delete ${name}`} icon={Trash2} onClick={() => deleteRowsIn(id, [row.id])} />
          </div>
        </div>
        <div className="flex flex-col gap-1.5 [--field-label-width:150px]">
          {fields.map((f) => (
            <FieldLine key={f.key} tableId={id} field={f} row={row} editName={fresh === f.key} onNamed={() => setFresh(null)} onKeyChange={setFresh} />
          ))}
          {!fields.length ? <p className="py-2 text-sm text-fg-subtle">Add the fields a {oneOf(table)} has: stats, a price, a kind, a picture…</p> : null}
          <div className="pt-1">
            <AddFieldMenu tableId={id} onAdded={(key) => setFresh(key)}>
              <Button variant="ghost" size="sm" icon={Plus}>
                Add field
              </Button>
            </AddFieldMenu>
          </div>
        </div>
      </div>
    </div>
  )
}

function RowIdLine({ tableId, row }: { tableId: string; row: DataRow }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(row.id)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => setDraft(row.id), [row.id])
  const save = () => {
    const next = draft.trim()
    if (next === row.id) return setOpen(false)
    if (renameRowId(tableId, row.id, next)) setOpen(false)
    else setProblem(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(next) ? 'Another row has it already.' : 'Letters, digits, _ and - only.')
  }
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), setProblem(null), setDraft(row.id))}>
      <PopoverTrigger asChild>
        <button type="button" className="flex w-fit items-center gap-1 rounded-sm text-xs text-fg-subtle hover:text-fg-muted" aria-label={`In code: ${row.id}. Change it`}>
          <Code2 size={12} strokeWidth={1.75} aria-hidden />
          <span className="font-mono">{row.id}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72">
        <div className="flex flex-col gap-2">
          <p className="text-sm text-fg-muted">What game code and links use for this row. Links to it in other tables change with it.</p>
          <Input
            mono
            autoFocus
            value={draft}
            invalid={!!problem}
            aria-label="Row id in code"
            onChange={(e) => (setDraft(e.target.value), setProblem(null))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save()
            }}
          />
          {problem ? <p className="text-xs text-danger">{problem}</p> : null}
          <div className="flex justify-end">
            <Button size="sm" variant="primary" onClick={save}>
              Change
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function PictureButton({ tableId, row, field, name }: { tableId: string; row: DataRow; field: DataField; name: string }) {
  const [open, setOpen] = useState(false)
  const value = typeof row[field.key] === 'string' ? (row[field.key] as string) : ''
  const label = fieldLabel(field)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${label} of ${name}: ${value ? value.slice(value.lastIndexOf('/') + 1) : 'none'}. Change it`}
          className="group/picture relative flex size-[72px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-raised hover:border-line-strong focus-visible:outline-2 focus-visible:outline-accent"
        >
          {value ? <AssetThumb path={value} box={70} badge={false} /> : <span className="flex flex-col items-center gap-1 text-fg-subtle"><ImagePlus size={18} strokeWidth={1.5} aria-hidden /><span className="text-2xs">{label}</span></span>}
        </button>
      </PopoverTrigger>
      <PopoverContent padded={false} className="w-auto">
        <FilePickList
          kind={field.type === 'asset' ? field.kind : 'image'}
          value={value}
          aria-label={label}
          onPick={(path) => {
            setValue(tableId, row.id, field.key, path ?? '')
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** One field of the row: its name (with its settings a click away) and its value. */
function FieldLine({ tableId, field, row, editName, onNamed, onKeyChange }: { tableId: string; field: DataField; row: DataRow; editName: boolean; onNamed: () => void; onKeyChange: (key: string) => void }) {
  const [open, setOpen] = useState(editName)
  const label = fieldLabel(field)
  return (
    <Field
      data-field={field.key}
      alignTop={field.type === 'list' || (field.type === 'text' && !!field.long)}
      label={
        <Popover
          open={open}
          onOpenChange={(o) => {
            setOpen(o)
            if (!o) onNamed()
          }}
        >
          <PopoverTrigger asChild>
            <button type="button" className="group/name flex max-w-full items-center gap-1 rounded-sm text-left hover:text-fg" title={field.description ? `${label}: ${field.description}` : `${label}: click for its settings`}>
              <span className="truncate">{label}</span>
              <Ellipsis size={12} strokeWidth={1.75} aria-hidden className="shrink-0 opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100" />
            </button>
          </PopoverTrigger>
          <PopoverContent padded={false} side="right" align="start" className="w-auto">
            <FieldSettings tableId={tableId} field={field} onClose={() => setOpen(false)} onKeyChange={onKeyChange} />
          </PopoverContent>
        </Popover>
      }
    >
      <ValueControl
        spec={field}
        value={row[field.key]}
        aria-label={label}
        ranged
        onCommit={(v) => setValue(tableId, row.id, field.key, v)}
        onLiveStart={() => valueGesture.begin(tableId, row.id, field.key)}
        onLive={(v) => valueGesture.update(row.id, field.key, v)}
        onLiveEnd={() => valueGesture.end(tableId, row.id, field.key)}
      />
    </Field>
  )
}
