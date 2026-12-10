/**
 * A behavior parameter of type "data": a row of game data ("table/id", with
 * its picture), a table or an inventory, picked from a searchable list; the
 * arrow opens it on the Data screen. With nothing to pick yet, the button
 * offers the Data screen to make some.
 */
import { useMemo, useState } from 'react'
import { ArrowUpRight, Database } from 'lucide-react'
import { buttonFieldSurface, IconButton, Popover, PopoverContent, PopoverTrigger } from '@/components/ui'
import { cn } from '@/lib/cn'
import { shellStore } from '@/shell/shell-store'
import { inventoryPath, splitItemRef, tablePath } from '@shared/game-data/format'
import { DATA_ICON, tintOf } from './icons'
import { allRowItems } from './InventoryView'
import { PickList, Thumb, type PickItem } from './Pickers'
import { inventoryEntries, tableEntries, tablesById, useGameData } from './store'

export function DataParamPicker({ value, of = 'row', table, mixed, onChange, 'aria-label': label }: { value: string; of?: 'row' | 'table' | 'inventory'; table?: string; mixed: boolean; onChange: (value: string) => void; 'aria-label': string }) {
  const files = useGameData((s) => s.files)
  const [open, setOpen] = useState(false)
  const items = useMemo<PickItem[]>(() => {
    if (of === 'row') return allRowItems(tablesById(files), table ? (t) => t === table : undefined)
    const entries = of === 'table' ? tableEntries(files) : inventoryEntries(files)
    return entries.map((e) => {
      const Icon = DATA_ICON[e.doc?.icon ?? (of === 'table' ? 'table' : 'box')]
      return { value: e.id, label: e.doc?.name || e.id, sub: e.id, mark: <Icon size={14} strokeWidth={1.75} style={{ color: tintOf(e.doc?.icon) }} /> }
    })
  }, [files, of, table])
  const current = items.find((i) => i.value === value)
  const missing = !!value && !current
  const where = of === 'row' ? (value ? `${tablePath(splitItemRef(value).table)}#${splitItemRef(value).id}` : null) : of === 'table' ? (value ? tablePath(value) : null) : value ? inventoryPath(value) : null
  const what = of === 'row' ? (table ? (tablesById(files)[table]?.name ?? table) : 'game data') : of === 'table' ? 'tables' : 'inventories'
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={`${label}: ${mixed ? 'mixed' : (current?.label ?? (value || 'none'))}`} className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center gap-1.5 px-0.5 pr-2 text-left text-sm', missing && 'border-danger')}>
            {current && of === 'row' ? <Thumb picture={current.picture ?? ''} label={current.label} size={18} className="rounded-sm" /> : current?.mark ? <span className="flex size-[18px] items-center justify-center">{current.mark}</span> : null}
            <span className={cn('min-w-0 flex-1 truncate', current ? 'text-fg' : missing ? 'text-danger' : 'text-fg-subtle')}>{mixed ? '—' : current ? current.label : missing ? `“${value}” is not there` : `Choose from ${what}…`}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent padded={false} className="w-auto">
          <PickList
            items={items}
            value={value || null}
            allowNone
            placeholder={`Search ${what}`}
            empty={
              <span className="flex flex-col items-center gap-2">
                Nothing here yet.
                <button type="button" className="flex items-center gap-1 text-accent hover:underline" onClick={() => (setOpen(false), shellStore.getState().setScreen('data'))}>
                  <Database size={12} aria-hidden /> Open the Data screen
                </button>
              </span>
            }
            aria-label={label}
            onPick={(v) => {
              onChange(v ?? '')
              setOpen(false)
            }}
          />
        </PopoverContent>
      </Popover>
      {where && current ? <IconButton label={`Open ${current.label} on the Data screen`} icon={ArrowUpRight} onClick={() => shellStore.getState().setScreen('data', where)} /> : null}
    </div>
  )
}
