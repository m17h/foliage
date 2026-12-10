/**
 * A table as a sheet: every field a column, every row a line, edited like a
 * spreadsheet. Arrows move; Enter or F2 edits (Enter again keeps it and goes
 * down); typing starts editing over the value; Tab and Shift+Tab move across;
 * Delete puts the field's default back; Space flips a yes or no; Mod+C and
 * Mod+V copy and paste a value; Mod+D duplicates the row. A column's name
 * opens its settings; "+" adds a field. Rows are drawn as they scroll into
 * view, so thousands stay quick.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, CopyPlus, Plus, Trash2, BetweenHorizontalStart } from 'lucide-react'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { coerceValue, defaultValue, fieldLabel, oneOf, rowPicture, rowTitle, titleField, type DataField, type DataRow, type DataTable } from '@shared/game-data/format'
import { convertValue } from '@shared/game-data/ops'
import { addRowTo, deleteRowsIn, duplicateRowsIn, setValue } from './actions'
import { AddFieldMenu, FieldSettings } from './FieldSettings'
import { FIELD_TYPE_INFO } from './icons'
import { Thumb } from './Pickers'
import { tablesById, useGameData } from './store'
import { useDataUi } from './ui-store'
import { ValueControl, valueText } from './ValueControl'

const ROW_H = 32
const widthOf = (f: DataField, title: boolean): number => (title ? 220 : f.type === 'text' ? (f.long ? 260 : 170) : f.type === 'list' ? 150 : f.type === 'yesno' ? 96 : f.type === 'number' ? (f.unit ? 140 : 112) : 160)

export function SheetView({ id, path, table, rows }: { id: string; path: string; table: DataTable; rows: DataRow[] }) {
  const files = useGameData((s) => s.files)
  const tables = useMemo(() => tablesById(files), [files])
  const title = titleField(table)
  const columns = useMemo(() => (title ? [title, ...table.fields.filter((f) => f.key !== title.key)] : table.fields), [table.fields, title])
  const selectedRow = useDataUi((s) => s.rows[path] ?? null)
  const [col, setCol] = useState(0)
  const [editing, setEditing] = useState<{ seed: string | null } | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const rowIndex = Math.max(0, rows.findIndex((r) => r.id === selectedRow))
  const row = rows[rowIndex] ?? null
  const field = columns[Math.min(col, columns.length - 1)] ?? null
  const template = `40px ${columns.map((f, i) => `${widthOf(f, i === 0 && !!title)}px`).join(' ')} 44px`

  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => ROW_H, overscan: 12 })

  useEffect(() => {
    if (row) virtual.scrollToIndex(rowIndex, { align: 'auto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowIndex])
  useEffect(() => {
    gridRef.current?.querySelector(`[data-cell="${rowIndex}:${col}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [rowIndex, col])

  const select = (r: number, c: number) => {
    const next = rows[Math.max(0, Math.min(rows.length - 1, r))]
    if (next) useDataUi.getState().selectRow(path, next.id)
    setCol(Math.max(0, Math.min(columns.length - 1, c)))
    setEditing(null)
  }
  const focusGrid = () => requestAnimationFrame(() => gridRef.current?.focus({ preventScroll: true }))
  const commit = (value: unknown, move: [number, number] | null = null) => {
    if (row && field) setValue(id, row.id, field.key, value)
    setEditing(null)
    if (move) select(rowIndex + move[0], col + move[1])
    focusGrid()
  }

  const onKeyDown = async (event: KeyboardEvent<HTMLDivElement>) => {
    if (editing || !row || !field) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key
    const go = (dr: number, dc: number) => {
      event.preventDefault()
      select(rowIndex + dr, col + dc)
    }
    if (key === 'ArrowDown') go(1, 0)
    else if (key === 'ArrowUp') go(-1, 0)
    else if (key === 'ArrowRight') go(0, 1)
    else if (key === 'ArrowLeft') go(0, -1)
    else if (key === 'Tab') go(0, event.shiftKey ? -1 : 1)
    else if (key === 'Home') go(0, -col)
    else if (key === 'End') go(0, columns.length)
    else if (key === 'PageDown') go(12, 0)
    else if (key === 'PageUp') go(-12, 0)
    else if (key === 'Enter' || key === 'F2') {
      event.preventDefault()
      if (field.type === 'yesno') commit(!(row[field.key] === true))
      else setEditing({ seed: null })
    } else if (key === ' ' && field.type === 'yesno') {
      event.preventDefault()
      commit(!(row[field.key] === true))
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault()
      commit(defaultValue(field))
    } else if (mod && key.toLowerCase() === 'd') {
      event.preventDefault()
      duplicateRowsIn(id, [row.id])
    } else if (mod && key.toLowerCase() === 'c') {
      event.preventDefault()
      const v = row[field.key]
      await navigator.clipboard?.writeText(typeof v === 'object' && v !== null ? JSON.stringify(v) : v === undefined ? '' : String(v))
      toast('Copied', { duration: 1200 })
    } else if (mod && key.toLowerCase() === 'v') {
      event.preventDefault()
      const text = (await navigator.clipboard?.readText().catch(() => '')) ?? ''
      let value: unknown = text
      if (field.type === 'list') {
        try {
          value = JSON.parse(text)
        } catch {
          value = text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
        }
      } else value = convertValue({ type: 'text' }, field, text.trim())
      commit(coerceValue(field, value).value)
    } else if (key.length === 1 && !mod && !event.altKey && (field.type === 'text' || field.type === 'number')) {
      event.preventDefault()
      setEditing({ seed: key })
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        <div
          ref={gridRef}
          role="grid"
          aria-label={`${table.name} sheet`}
          aria-rowcount={rows.length + 1}
          tabIndex={0}
          onKeyDown={(e) => void onKeyDown(e)}
          className="relative w-max min-w-full outline-none"
        >
          <div role="row" className="sticky top-0 z-20 grid h-8 border-b border-line bg-panel text-xs text-fg-muted select-none" style={{ gridTemplateColumns: template }}>
            <div role="columnheader" aria-label="Row" className="sticky left-0 z-10 border-r border-line bg-panel" />
            {columns.map((f, c) => (
              <ColumnHeader key={f.key} path={path} tableId={id} field={f} sticky={c === 0 && !!title} open={fresh === f.key} onClosed={() => setFresh(null)} onKeyChange={setFresh} />
            ))}
            <div className="flex items-center justify-center">
              <AddFieldMenu tableId={id} onAdded={(k) => setFresh(k)}>
                <IconButton label="Add field" icon={Plus} />
              </AddFieldMenu>
            </div>
          </div>
          <div role="rowgroup" className="relative" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((v) => {
              const r = rows[v.index]!
              const rowSelected = r.id === row?.id
              return (
                <div key={r.id} role="row" aria-rowindex={v.index + 2} aria-selected={rowSelected} className={cn('absolute inset-x-0 grid border-b border-line', rowSelected ? 'bg-[color-mix(in_srgb,var(--color-accent)_7%,transparent)]' : 'hover:bg-[color-mix(in_srgb,var(--color-hover)_60%,transparent)]')} style={{ top: v.start, height: ROW_H, gridTemplateColumns: template }}>
                  <RowGutter tableId={id} table={table} row={r} index={v.index} selected={rowSelected} onSelect={() => (select(v.index, col), focusGrid())} />
                  {columns.map((f, c) => {
                    const active = rowSelected && c === col
                    const sticky = c === 0 && !!title
                    return (
                      <div
                        key={f.key}
                        role="gridcell"
                        data-cell={`${v.index}:${c}`}
                        aria-selected={active}
                        onMouseDown={(e) => {
                          if (active && editing) return
                          if (e.detail === 2) return
                          select(v.index, c)
                          focusGrid()
                        }}
                        onDoubleClick={() => {
                          select(v.index, c)
                          if (f.type === 'yesno') setValue(id, r.id, f.key, !(r[f.key] === true))
                          else setEditing({ seed: null })
                        }}
                        className={cn(
                          'relative flex min-w-0 items-center border-r border-line px-2 text-sm',
                          sticky && 'sticky left-10 z-10 bg-panel',
                          sticky && rowSelected && 'bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-panel))]',
                          f.type === 'number' && 'justify-end tabular-nums',
                          active && 'z-[11] outline-2 -outline-offset-2 outline-accent',
                        )}
                      >
                        {active && editing ? (
                          <CellEditor field={f} value={r[f.key]} seed={editing.seed} onCommit={commit} onCancel={() => (setEditing(null), focusGrid())} />
                        ) : (
                          <CellText field={f} row={r} table={table} tables={tables} titleCell={sticky} />
                        )}
                      </div>
                    )
                  })}
                  <div />
                </div>
              )
            })}
          </div>
          <div className="sticky left-0 flex h-9 items-center px-1.5">
            <Button variant="ghost" size="sm" icon={Plus} onClick={() => (addRowTo(id), focusGrid())}>
              Add {oneOf(table)}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function ColumnHeader({ path, tableId, field, sticky, open: openAtFirst, onClosed, onKeyChange }: { path: string; tableId: string; field: DataField; sticky: boolean; open: boolean; onClosed: () => void; onKeyChange: (key: string) => void }) {
  const sort = useDataUi((s) => (s.sorts[path]?.key === field.key ? s.sorts[path]!.dir : 0))
  const [open, setOpen] = useState(openAtFirst)
  useEffect(() => {
    if (openAtFirst) setOpen(true)
  }, [openAtFirst])
  const Icon = FIELD_TYPE_INFO[field.type].icon
  return (
    <div role="columnheader" aria-sort={sort === 1 ? 'ascending' : sort === -1 ? 'descending' : 'none'} className={cn('group/col flex min-w-0 items-center border-r border-line', sticky && 'sticky left-10 z-10 bg-panel', field.type === 'number' && 'justify-end')}>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (!o) onClosed()
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" title={field.description ? `${fieldLabel(field)}: ${field.description}` : `${fieldLabel(field)} (${FIELD_TYPE_INFO[field.type].label}): its settings`} className={cn('flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 hover:bg-hover hover:text-fg', field.type === 'number' && 'flex-row-reverse')}>
            <Icon size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
            <span className="truncate font-medium">{fieldLabel(field)}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent padded={false} className="w-auto">
          <FieldSettings tableId={tableId} field={field} onClose={() => setOpen(false)} onKeyChange={onKeyChange} />
        </PopoverContent>
      </Popover>
      {field.type !== 'list' ? (
        <IconButton
          label={sort === 1 ? `Sorted by ${fieldLabel(field)}, low to high: sort high to low` : sort === -1 ? `Sorted by ${fieldLabel(field)}, high to low: show the table's own order` : `Sort by ${fieldLabel(field)}`}
          icon={sort === -1 ? ArrowDownWideNarrow : ArrowUpNarrowWide}
          tooltip={false}
          className={cn('mr-1 shrink-0', sort ? 'text-accent' : 'opacity-0 group-hover/col:opacity-100 focus-visible:opacity-100')}
          onClick={() => useDataUi.getState().cycleSort(path, field.key)}
        />
      ) : null}
    </div>
  )
}

function RowGutter({ tableId, table, row, index, selected, onSelect }: { tableId: string; table: DataTable; row: DataRow; index: number; selected: boolean; onSelect: () => void }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div role="rowheader" onMouseDown={onSelect} className={cn('sticky left-0 z-10 flex items-center justify-end border-r border-line bg-panel pr-2 text-xs tabular-nums select-none', selected ? 'text-accent' : 'text-fg-subtle')}>
          {index + 1}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem icon={BetweenHorizontalStart} onSelect={() => addRowTo(tableId, table.rows.indexOf(row))}>
          Add {oneOf(table)} above
        </ContextMenuItem>
        <ContextMenuItem icon={Plus} onSelect={() => addRowTo(tableId, table.rows.indexOf(row) + 1)}>
          Add {oneOf(table)} below
        </ContextMenuItem>
        <ContextMenuItem icon={CopyPlus} shortcut="Mod+D" onSelect={() => duplicateRowsIn(tableId, [row.id])}>
          Duplicate
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash2} danger onSelect={() => deleteRowsIn(tableId, [row.id])}>
          Delete {rowTitle(table, row)}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function CellText({ field, row, table, tables, titleCell }: { field: DataField; row: DataRow; table: DataTable; tables: Record<string, DataTable>; titleCell: boolean }) {
  const v = row[field.key] === undefined ? defaultValue(field) : row[field.key]
  if (titleCell) {
    const name = typeof v === 'string' && v ? v : row.id
    return (
      <span className="flex min-w-0 items-center gap-2">
        <Thumb picture={rowPicture(table, row)} label={name} size={22} className="rounded-sm" />
        <span className="truncate font-medium text-fg">{name}</span>
      </span>
    )
  }
  if (field.type === 'yesno') return <span className={cn('flex size-3.5 items-center justify-center rounded-sm border', v === true ? 'border-accent bg-accent' : 'border-line-strong')} aria-label={v === true ? 'Yes' : 'No'}>{v === true ? <svg viewBox="0 0 12 12" className="size-2.5 text-accent-fg" aria-hidden><path d="M2.5 6.2 5 8.5 9.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg> : null}</span>
  if (field.type === 'color') return <span className="flex items-center gap-1.5"><span className="size-3.5 rounded-sm border border-line-strong" style={{ background: typeof v === 'string' ? v : '#fff' }} /><span className="font-mono text-xs text-fg-muted">{String(v)}</span></span>
  if (field.type === 'asset' && (field.kind ?? 'image') === 'image' && typeof v === 'string' && v) return <span className="flex min-w-0 items-center gap-1.5"><Thumb picture={v} label="?" size={22} className="rounded-sm" /><span className="truncate text-fg-muted">{valueText(field, v)}</span></span>
  const text = valueText(field, v, tables)
  if (field.type === 'link' && text) return <span className="truncate rounded-sm bg-raised px-1.5 py-0.5 text-xs text-fg">{text}</span>
  return <span className={cn('truncate', field.type === 'list' || field.type === 'asset' ? 'text-fg-muted' : 'text-fg', field.type === 'number' && 'text-right')}>{text}</span>
}

/** The cell being edited: plain text for text and numbers (typed like a spreadsheet), the field's own control for the rest. */
function CellEditor({ field, value, seed, onCommit, onCancel }: { field: DataField; value: unknown; seed: string | null; onCommit: (v: unknown, move?: [number, number] | null) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(() => (seed ?? (value === undefined || value === null ? '' : String(value))))
  // Focused before the next paint: keys typed right after the first one land in it.
  useLayoutEffect(() => {
    const input = ref.current
    if (!input) return
    input.focus()
    if (seed === null) input.select()
  }, [seed])
  if (field.type === 'text' || field.type === 'number') {
    const done = (move: [number, number] | null) => onCommit(field.type === 'number' ? convertValue({ type: 'text' }, field, draft) : draft, move)
    return (
      <input
        ref={ref}
        value={draft}
        aria-label={fieldLabel(field)}
        data-ui-consume-escape=""
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => done(null)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          } else if (e.key === 'Enter') {
            e.preventDefault()
            done([e.shiftKey ? -1 : 1, 0])
          } else if (e.key === 'Tab') {
            e.preventDefault()
            done([0, e.shiftKey ? -1 : 1])
          }
        }}
        className={cn('absolute inset-0 w-full bg-overlay px-2 text-sm text-fg outline-2 -outline-offset-2 outline-accent', field.type === 'number' && 'text-right tabular-nums')}
      />
    )
  }
  return (
    <div
      className="absolute inset-x-0 top-0 z-20 min-h-full rounded-sm bg-overlay p-1 shadow-popover"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <ValueControl spec={field} value={value} aria-label={fieldLabel(field)} onCommit={(v) => onCommit(v, field.type === 'list' ? null : [0, 0])} autoFocus />
    </div>
  )
}
