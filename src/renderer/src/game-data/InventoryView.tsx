/**
 * One inventory kind on the Data screen: its spaces and what goes in them,
 * its named slots and what fits each, what worn things add up to (and which
 * behavior setting of the owner that changes), where things taken off go, and
 * what a new game starts with; beside it a picture of how it holds things.
 * Every change is one undo step.
 */
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, CopyPlus, Ellipsis, FolderOpen, LayoutPanelTop, Plus, Trash2, X } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  IconButton,
  InlineText,
  More,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Switch,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { bridge } from '@/lib/bridge'
import { fileManagerName, useAppInfo } from '@/shell/platform'
import { usePlayStore } from '@/store/play'
import {
  fieldLabel,
  idFromName,
  inventoryHolds,
  rowPicture,
  rowTitle,
  slotTakes,
  splitItemRef,
  STAT_HOWS,
  type DataTable,
  type InventoryKind,
  type InventorySlot,
  type StartItem,
  type StatHow,
  type StatRule,
} from '@shared/game-data/format'
import { duplicateDataFile, setInventory } from './actions'
import { DATA_ICON, tintOf } from './icons'
import { PickList, Thumb, type PickItem } from './Pickers'
import { IconGrid } from './TableSettings'
import { inventoryEntries, removeDataFile, tablesById, useGameData } from './store'
import { makeInventoryScreen } from './inventory-screen'
import { TextValue } from './ValueControl'

const HOW_WORDS: Record<StatHow, string> = { add: 'Adds up', percent: 'Adds up as %', highest: 'The highest' }

export function InventoryView({ id, path, inv }: { id: string; path: string; inv: InventoryKind }) {
  const files = useGameData((s) => s.files)
  const tables = useMemo(() => tablesById(files), [files])
  const platform = useAppInfo((s) => s.platform)
  const set = (label: string, change: (i: InventoryKind) => InventoryKind) => setInventory(id, label, change)
  const Icon = DATA_ICON[inv.icon ?? 'box']
  const others = inventoryEntries(files).filter((e) => e.id !== id && e.doc)
  const summary = [inv.spaces || inv.grows ? (inv.grows ? `${inv.spaces} spaces, grows` : `${inv.spaces} spaces`) : '', inv.slots.length ? `${inv.slots.length} ${inv.slots.length === 1 ? 'slot' : 'slots'}` : ''].filter(Boolean).join(' · ')

  // An inventory of slots only (equipment) shows its slots first.
  const slotsFirst = inv.spaces === 0 && !inv.grows && inv.slots.length > 0
  const spacesPart = (
    <Part title="Spaces" line="Where things go, one kind per space (or a stack of one kind).">
      <Field label="Spaces">
        <NumberField value={inv.spaces} min={0} max={500} step={1} precision={0} onCommit={(v) => set(`${inv.name}: ${Math.round(v)} spaces`, (i) => ({ ...i, spaces: Math.round(v) }))} aria-label="Spaces" className="w-28" />
        <span className="text-xs text-fg-subtle">{inv.spaces === 0 && !inv.grows ? 'none: only slots' : ''}</span>
      </Field>
      {/* Slots only (equipment): what spaces would hold doesn't matter until it has some. */}
      {inv.spaces > 0 || inv.grows || !inv.slots.length ? (
        <>
          <Field label="Grows when full" hint="More spaces are added as things come in (no limit)">
            <Switch checked={!!inv.grows} onCheckedChange={(b) => set(b ? `${inv.name} grows when full` : `${inv.name} has a limit`, (i) => ({ ...i, grows: b || undefined }))} aria-label="Grows when full" />
          </Field>
          <Field label="Holds" alignTop>
            <TableChips value={inv.holds} tables={tables} anyLabel="Anything" onChange={(holds, what) => set(`${inv.name} holds ${what}`, (i) => ({ ...i, holds }))} />
          </Field>
        </>
      ) : null}
    </Part>
  )
  const slotsPart = (
    <Part title="Slots" line="Named places for one thing each: a head, a hand, a car's engine. They can add to stats." action={<Button size="sm" variant="ghost" icon={Plus} onClick={() => set(`Add a slot to ${inv.name}`, (i) => ({ ...i, slots: [...i.slots, { id: idFromName('Slot', i.slots.map((s) => s.id), 'slot'), name: `Slot ${i.slots.length + 1}` }] }))}>Add slot</Button>}>
      {inv.slots.length ? (
        <div className="flex flex-col gap-1">
          {inv.slots.map((slot, index) => (
            <SlotLine key={slot.id} inv={inv} slot={slot} index={index} tables={tables} set={set} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-fg-subtle">No slots. Add one for each place something is worn, held or fitted.</p>
      )}
    </Part>
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-inventory={id}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <Popover>
          <PopoverTrigger asChild>
            <IconButton label="Icon" icon={<Icon size={16} strokeWidth={1.75} style={{ color: tintOf(inv.icon) }} />} />
          </PopoverTrigger>
          <PopoverContent className="w-auto">
            <IconGrid value={inv.icon} onPick={(icon) => set(`Change the icon of ${inv.name}`, (i) => ({ ...i, icon }))} />
          </PopoverContent>
        </Popover>
        <InlineText value={inv.name} required aria-label="Inventory name" className="-ml-1 min-w-0 max-w-64 text-md font-semibold" onCommit={(v) => set(`Rename inventory “${inv.name}” to “${v}”`, (i) => ({ ...i, name: v }))} />
        <span className="shrink-0 text-xs text-fg-subtle">{summary || 'Empty'}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            icon={LayoutPanelTop}
            onClick={async () => {
              const made = await makeInventoryScreen(id, inv)
              if (made) toast.success(`Made ${made}`, { description: 'A screen for this inventory, ready to change by hand. Show it with a Screen object, or open it from a button.' })
            }}
          >
            Make an inventory screen
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="More" icon={Ellipsis} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem icon={CopyPlus} onSelect={() => duplicateDataFile(path, inv)}>
                Duplicate inventory
              </DropdownMenuItem>
              <DropdownMenuItem icon={FolderOpen} onSelect={() => void bridge.invoke('project:reveal', path)}>
                Show in {fileManagerName(platform)}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={Trash2} danger onSelect={() => removeDataFile(path)}>
                Delete inventory
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[980px] items-start gap-8 px-6 py-5">
          <div className="flex min-w-0 flex-1 flex-col gap-6 [--field-label-width:130px]">
            {slotsFirst ? (
              <>
                {slotsPart}
                {spacesPart}
              </>
            ) : (
              <>
                {spacesPart}
                {slotsPart}
              </>
            )}
            {inv.slots.length ? <StatsPart inv={inv} tables={tables} set={set} /> : null}
            {inv.slots.length && (others.length || inv.spaces > 0) ? (
              <Field label="Taken off into" hint="Where things go when they come out of a slot">
                <Select
                  value={inv.bag && others.some((o) => o.id === inv.bag) ? inv.bag : '\u0000self'}
                  options={[{ value: '\u0000self', label: inv.spaces > 0 || inv.grows ? `Its own spaces` : 'Nowhere (they stay on)' }, ...others.map((o) => ({ value: o.id, label: o.doc!.name || o.id }))]}
                  onValueChange={(v) => set(`Things taken off ${inv.name} go to ${v === '\u0000self' ? 'its spaces' : v}`, (i) => ({ ...i, bag: v === '\u0000self' ? undefined : v }))}
                  className="w-56"
                  aria-label="Taken off into"
                />
              </Field>
            ) : null}
            <StartPart inv={inv} tables={tables} set={set} />
            <More id="data.inventory">
              <p className="text-sm text-fg-muted">
                In game code: <span className="font-mono text-fg">game.inventories.get('{id}')</span> for the player's, <span className="font-mono text-fg">get('{id}', 'Merchant')</span> for another owner's. Saved with the game's progress.
              </p>
            </More>
          </div>
          <Preview inv={inv} tables={tables} />
        </div>
      </div>
    </div>
  )
}

function Part({ title, line, action, children }: { title: string; line: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{line}</span>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Tables as toggles (none on: any table). */
function TableChips({ value, tables, anyLabel, onChange }: { value: readonly string[]; tables: Record<string, DataTable>; anyLabel: string; onChange: (next: string[], what: string) => void }) {
  const ids = Object.keys(tables)
  if (!ids.length) return <span className="text-sm text-fg-subtle">{anyLabel} (make a table first to limit it)</span>
  const chip = (on: boolean, label: ReactNode, onClick: () => void, key: string) => (
    <button key={key} type="button" aria-pressed={on} onClick={onClick} className={cn('flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-xs', on ? 'border-accent-line bg-accent-soft text-fg' : 'border-line text-fg-muted hover:border-line-strong hover:text-fg')}>
      {label}
    </button>
  )
  return (
    <div className="flex flex-wrap gap-1">
      {chip(!value.length, anyLabel, () => onChange([], anyLabel.toLowerCase()), '\u0000any')}
      {ids.map((t) => {
        const Icon = DATA_ICON[tables[t]!.icon ?? 'table']
        const on = value.includes(t)
        return chip(
          on,
          <>
            <Icon size={12} strokeWidth={1.75} aria-hidden style={{ color: tintOf(tables[t]!.icon) }} />
            {tables[t]!.name || t}
          </>,
          () => {
            const next = on ? value.filter((x) => x !== t) : [...value, t]
            onChange(next, next.length ? next.map((x) => tables[x]?.name ?? x).join(', ') : anyLabel.toLowerCase())
          },
          t,
        )
      })}
    </div>
  )
}

function SlotLine({ inv, slot, index, tables, set }: { inv: InventoryKind; slot: InventorySlot; index: number; tables: Record<string, DataTable>; set: (label: string, change: (i: InventoryKind) => InventoryKind) => void }) {
  const change = (label: string, patch: Partial<InventorySlot>) => set(label, (i) => ({ ...i, slots: i.slots.map((s) => (s.id === slot.id ? { ...s, ...patch } : s)) }))
  const move = (to: number) => set(`Move slot “${slot.name}”`, (i) => {
    const slots = [...i.slots]
    const [s] = slots.splice(index, 1)
    slots.splice(to, 0, s!)
    return { ...i, slots }
  })
  const takes = slot.takes
  const tableIds = useMemo(() => takes?.tables ?? [], [takes?.tables])
  // Choice fields of the tables it takes, for "only where".
  const choiceFields = useMemo(() => {
    const out = new Map<string, { key: string; label: string; options: string[] }>()
    for (const t of tableIds.length ? tableIds : Object.keys(tables)) for (const f of tables[t]?.fields ?? []) if (f.type === 'choice' && !out.has(f.key)) out.set(f.key, { key: f.key, label: fieldLabel(f), options: f.options })
    return [...out.values()]
  }, [tableIds, tables])
  const where = takes?.field ? choiceFields.find((f) => f.key === takes.field) : null
  const takesText = `${tableIds.length ? tableIds.map((t) => tables[t]?.name ?? t).join(', ') : 'Anything'}${takes?.field && takes.is?.length ? ` where ${where?.label ?? takes.field} is ${takes.is.join(' or ')}` : ''}`

  return (
    <div className="group/slot flex min-w-0 items-center gap-2 rounded-md border border-line bg-raised px-2 py-1.5">
      <InlineText value={slot.name} required aria-label={`Slot ${index + 1} name`} className="-ml-1 w-32 min-w-0 shrink-0 text-sm font-medium" onCommit={(v) => change(`Rename slot “${slot.name}” to “${v}”`, { name: v })} />
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="min-w-0 flex-1 truncate rounded-sm px-1 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg" aria-label={`What fits in ${slot.name}: ${takesText}`}>
            Takes {takesText}
            <span className="text-fg-subtle">{slot.shows?.trim() ? ` · shows on ${SHOWS_PLACES.find((p) => p.value === slot.shows!.trim().toLowerCase())?.label.toLowerCase() ?? slot.shows.trim()}` : ' · not shown'}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-80">
          <div className="flex flex-col gap-2 [--field-label-width:90px]">
            <p className="text-sm font-semibold text-fg">What fits in {slot.name}</p>
            <TableChips value={tableIds} tables={tables} anyLabel="Anything" onChange={(next, what) => change(`${slot.name} takes ${what}`, { takes: next.length || takes?.field ? { ...takes, tables: next } : undefined })} />
            {choiceFields.length ? (
              <>
                <Field label="Only where">
                  <Select
                    value={takes?.field ?? '\u0000any'}
                    options={[{ value: '\u0000any', label: 'Any of them' }, ...choiceFields.map((f) => ({ value: f.key, label: f.label }))]}
                    onValueChange={(k) => change(`${slot.name}: only where ${k}`, { takes: k === '\u0000any' ? (tableIds.length ? { tables: tableIds } : undefined) : { tables: tableIds, field: k, is: [] } })}
                    className="w-full"
                    aria-label="Only where"
                  />
                </Field>
                {where ? (
                  <Field label="is" alignTop>
                    <div className="flex flex-wrap gap-1">
                      {where.options.map((o) => {
                        const on = takes?.is?.includes(o) ?? false
                        return (
                          <button key={o} type="button" aria-pressed={on} onClick={() => change(`${slot.name}: ${where.label} ${on ? 'not ' : ''}${o}`, { takes: { ...takes, is: on ? (takes?.is ?? []).filter((x) => x !== o) : [...(takes?.is ?? []), o] } })} className={cn('h-6 rounded-full border px-2.5 text-xs', on ? 'border-accent-line bg-accent-soft text-fg' : 'border-line text-fg-muted hover:text-fg')}>
                            {o}
                          </button>
                        )
                      })}
                    </div>
                  </Field>
                ) : null}
              </>
            ) : null}
            <ShowsField slot={slot} change={change} />
            <Field label="In code">
              <span className="font-mono text-xs text-fg-muted">{slot.id}</span>
            </Field>
          </div>
        </PopoverContent>
      </Popover>
      <div className="flex shrink-0 items-center opacity-0 group-focus-within/slot:opacity-100 group-hover/slot:opacity-100">
        <IconButton label="Move up" icon={ArrowUp} disabled={index === 0} onClick={() => move(index - 1)} />
        <IconButton label="Move down" icon={ArrowDown} disabled={index === inv.slots.length - 1} onClick={() => move(index + 1)} />
        <IconButton label={`Remove slot “${slot.name}”`} icon={X} onClick={() => set(`Remove slot “${slot.name}”`, (i) => ({ ...i, slots: i.slots.filter((s) => s.id !== slot.id), start: i.start.map((s) => (s.slot === slot.id ? { item: s.item, ...(s.count ? { count: s.count } : {}) } : s)) }))} />
      </div>
    </div>
  )
}

/** Where things in a slot show on characters (gear): a usual place, a part by name, or not at all. */
const SHOWS_PLACES: { value: string; label: string }[] = [
  { value: 'head', label: 'Head' },
  { value: 'main-hand', label: 'Main hand' },
  { value: 'off-hand', label: 'Off hand' },
  { value: 'body', label: 'Body' },
  { value: 'back', label: 'Back (a cape)' },
  { value: 'hands', label: 'Both hands' },
  { value: 'legs', label: 'Legs' },
  { value: 'feet', label: 'Feet' },
  { value: 'waist', label: 'Waist' },
  { value: 'neck', label: 'Neck' },
]
const NOT_SHOWN = '\u0000none'
const BY_NAME = '\u0000part'

function ShowsField({ slot, change }: { slot: InventorySlot; change: (label: string, patch: Partial<InventorySlot>) => void }) {
  const shows = slot.shows?.trim() ?? ''
  const usual = SHOWS_PLACES.find((p) => p.value === shows.toLowerCase())
  const [byName, setByName] = useState(!!shows && !usual)
  const value = !shows && !byName ? NOT_SHOWN : usual && !byName ? usual.value : BY_NAME
  return (
    <>
      <Field label="Shows" hint="Whether and where things in this slot show on a character. Each character can fine-tune the place in its Gear view.">
        <Select
          value={value}
          onValueChange={(v) => {
            if (v === BY_NAME) return setByName(true)
            setByName(false)
            change(v === NOT_SHOWN ? `${slot.name} not shown on characters` : `${slot.name} shows on ${v}`, { shows: v === NOT_SHOWN ? undefined : v })
          }}
          options={[{ value: NOT_SHOWN, label: 'Not shown (a ring)' }, ...SHOWS_PLACES, { value: BY_NAME, label: 'A part by name…' }]}
          className="w-full"
          aria-label="Shows on the character"
        />
      </Field>
      {value === BY_NAME ? (
        <Field label="Part">
          <TextValue value={usual ? '' : shows} placeholder="a part's name, e.g. tail" maxLength={60} aria-label="Shows on part" onCommit={(v) => change(`${slot.name} shows on ${v.trim() || 'nothing'}`, { shows: v.trim() || undefined })} />
        </Field>
      ) : null}
    </>
  )
}

function StatsPart({ inv, tables, set }:{ inv: InventoryKind; tables: Record<string, DataTable>; set: (label: string, change: (i: InventoryKind) => InventoryKind) => void }) {
  const behaviors = usePlayStore((s) => s.behaviors)
  // Number fields of the tables the slots take (any table when a slot takes anything).
  const numberFields = useMemo(() => {
    const ids = new Set<string>()
    for (const s of inv.slots) for (const t of s.takes?.tables?.length ? s.takes.tables : Object.keys(tables)) ids.add(t)
    const out = new Map<string, string>()
    for (const t of ids) for (const f of tables[t]?.fields ?? []) if (f.type === 'number' && !out.has(f.key)) out.set(f.key, fieldLabel(f))
    return [...out].map(([key, label]) => ({ key, label }))
  }, [inv.slots, tables])
  const targets = useMemo(() => behaviors.flatMap((b) => Object.entries(b.params).filter(([, p]) => p.type === 'number').map(([k, p]) => ({ value: `${b.name}.${k}`, label: `${b.name}: ${p.label ?? k}` }))).slice(0, 400), [behaviors])
  const change = (index: number, label: string, patch: Partial<StatRule> | null) => set(label, (i) => ({ ...i, stats: patch === null ? i.stats.filter((_, j) => j !== index) : i.stats.map((s, j) => (j === index ? { ...s, ...patch } : s)) }))
  const unused = numberFields.find((f) => !inv.stats.some((s) => s.field === f.key))
  return (
    <Part
      title="Stats"
      line="What worn things add up to: game code asks stat('attack', base); or it changes a setting by itself."
      action={
        <Button size="sm" variant="ghost" icon={Plus} disabled={!numberFields.length} onClick={() => set(`Add a stat to ${inv.name}`, (i) => ({ ...i, stats: [...i.stats, { field: unused?.key ?? numberFields[0]!.key, how: 'add' }] }))}>
          Add stat
        </Button>
      }
    >
      {inv.stats.length ? (
        <div className="flex flex-col gap-1">
          {inv.stats.map((rule, index) => (
            <div key={`${rule.field}-${index}`} className="group/stat flex min-w-0 flex-wrap items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1.5 text-sm">
              <Select value={rule.field} options={(numberFields.some((f) => f.key === rule.field) ? numberFields : [...numberFields, { key: rule.field, label: rule.field }]).map((f) => ({ value: f.key, label: f.label }))} onValueChange={(k) => change(index, `Stat: ${k}`, { field: k })} className="w-32" aria-label="Stat" />
              <Select value={rule.how} options={STAT_HOWS.map((h) => ({ value: h, label: HOW_WORDS[h] }))} onValueChange={(h) => change(index, `Stat ${rule.field}: ${HOW_WORDS[h as StatHow].toLowerCase()}`, { how: h as StatHow })} className="w-36" aria-label="How it adds up" />
              <span className="text-xs text-fg-subtle">and changes</span>
              <Select
                value={rule.changes ? `${rule.changes.behavior}.${rule.changes.param}` : '\u0000none'}
                options={[{ value: '\u0000none', label: 'Nothing by itself' }, ...(rule.changes && !targets.some((t) => t.value === `${rule.changes!.behavior}.${rule.changes!.param}`) ? [{ value: `${rule.changes.behavior}.${rule.changes.param}`, label: `${rule.changes.behavior}: ${rule.changes.param}` }] : []), ...targets]}
                onValueChange={(v) => {
                  if (v === '\u0000none') return change(index, `Stat ${rule.field} changes nothing by itself`, { changes: undefined })
                  const dot = v.indexOf('.')
                  change(index, `Stat ${rule.field} changes ${v}`, { changes: { behavior: v.slice(0, dot), param: v.slice(dot + 1) } })
                }}
                className="min-w-0 flex-1"
                aria-label="Changes a behavior setting of the owner"
              />
              <IconButton label={`Remove stat ${rule.field}`} icon={X} tooltip={false} className="opacity-0 group-focus-within/stat:opacity-100 group-hover/stat:opacity-100" onClick={() => change(index, `Remove stat ${rule.field}`, null)} />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-fg-subtle">{numberFields.length ? 'None yet. Add one to total a number field of what is worn (attack, defense, top speed).' : 'The tables its slots take have no number fields yet.'}</p>
      )}
    </Part>
  )
}

/** Every row of every table, grouped by table, as pick items ("table/id"). */
export function allRowItems(tables: Record<string, DataTable>, only?: (table: string) => boolean): PickItem[] {
  const out: PickItem[] = []
  for (const [t, table] of Object.entries(tables)) {
    if (only && !only(t)) continue
    for (const r of table.rows) out.push({ value: `${t}/${r.id}`, label: rowTitle(table, r), sub: `${table.name} · ${r.id}`, picture: rowPicture(table, r) || undefined, group: table.name })
  }
  return out
}

function StartPart({ inv, tables, set }: { inv: InventoryKind; tables: Record<string, DataTable>; set: (label: string, change: (i: InventoryKind) => InventoryKind) => void }) {
  const [open, setOpen] = useState(false)
  const items = useMemo(() => allRowItems(tables, (t) => inventoryHolds(inv, t) || inv.slots.some((s) => !s.takes?.tables?.length || s.takes.tables.includes(t))), [tables, inv])
  const name = (ref: string) => items.find((i) => i.value === ref)?.label ?? splitItemRef(ref).id
  const change = (index: number, label: string, patch: Partial<StartItem> | null) => set(label, (i) => ({ ...i, start: patch === null ? i.start.filter((_, j) => j !== index) : i.start.map((s, j) => (j === index ? ({ ...s, ...patch } as StartItem) : s)) }))
  return (
    <Part
      title="Starts with"
      line="What a new game begins with in it."
      action={
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="ghost" icon={Plus} disabled={!items.length}>
              Add
            </Button>
          </PopoverTrigger>
          <PopoverContent padded={false} align="end" className="w-auto">
            <PickList
              items={items}
              value={null}
              placeholder="Search everything"
              empty="No rows yet."
              aria-label="Starts with"
              onPick={(ref) => {
                setOpen(false)
                if (ref) set(`${inv.name} starts with ${name(ref)}`, (i) => ({ ...i, start: [...i.start, { item: ref }] }))
              }}
            />
          </PopoverContent>
        </Popover>
      }
    >
      {inv.start.length ? (
        <div className="flex flex-col gap-1">
          {inv.start.map((s, index) => {
            const item = items.find((i) => i.value === s.item)
            const fits = inv.slots.filter((slot) => {
              const { table, id } = splitItemRef(s.item)
              return slotTakes(slot, table, tables[table]?.rows.find((r) => r.id === id) ?? null)
            })
            return (
              <div key={`${s.item}-${index}`} className="group/start flex min-w-0 items-center gap-2 rounded-md border border-line bg-raised px-2 py-1">
                <Thumb picture={item?.picture ?? ''} label={item?.label ?? '?'} size={24} className="rounded-sm" />
                <span className={cn('min-w-0 flex-1 truncate text-sm', item ? 'text-fg' : 'text-danger')}>{item ? item.label : `${s.item} (not in game data)`}</span>
                {fits.length ? (
                  <Select
                    value={s.slot ?? '\u0000space'}
                    options={[{ value: '\u0000space', label: inv.spaces > 0 || inv.grows ? 'In a space' : 'Not worn' }, ...fits.map((f) => ({ value: f.id, label: `Worn: ${f.name}` }))]}
                    onValueChange={(v) => change(index, `${name(s.item)} starts ${v === '\u0000space' ? 'in a space' : `worn (${v})`}`, v === '\u0000space' ? { slot: undefined } : { slot: v, count: undefined })}
                    className="w-36"
                    aria-label="Where it starts"
                  />
                ) : null}
                {!s.slot ? <NumberField value={s.count ?? 1} min={1} max={100000} step={1} precision={0} onCommit={(v) => change(index, `${inv.name} starts with ${Math.round(v)} ${name(s.item)}`, { count: Math.round(v) === 1 ? undefined : Math.round(v) })} aria-label="How many" className="w-16" /> : null}
                <IconButton label={`Remove ${name(s.item)}`} icon={Trash2} tooltip={false} className="opacity-0 group-focus-within/start:opacity-100 group-hover/start:opacity-100" onClick={() => change(index, `${inv.name} no longer starts with ${name(s.item)}`, null)} />
              </div>
            )
          })}
        </div>
      ) : (
        <p className="text-sm text-fg-subtle">Nothing: a new game starts with it empty.</p>
      )}
    </Part>
  )
}

/** How it holds things: its spaces as a grid and its slots, filled with what it starts with. */
function Preview({ inv, tables }: { inv: InventoryKind; tables: Record<string, DataTable> }) {
  const cells = useMemo(() => {
    const spaces: ({ picture: string; label: string; count: number } | null)[] = Array.from({ length: Math.min(60, Math.max(inv.spaces, inv.grows ? 8 : 0)) }, () => null)
    const worn = new Map<string, { picture: string; label: string }>()
    let next = 0
    for (const s of inv.start) {
      const { table, id } = splitItemRef(s.item)
      const t = tables[table]
      const row = t?.rows.find((r) => r.id === id)
      if (!t || !row) continue
      const shown = { picture: rowPicture(t, row), label: rowTitle(t, row) }
      if (s.slot) worn.set(s.slot, shown)
      else if (next < spaces.length) spaces[next++] = { ...shown, count: s.count ?? 1 }
    }
    return { spaces, worn }
  }, [inv, tables])
  return (
    <aside aria-label="How it looks" className="sticky top-5 hidden w-[280px] shrink-0 flex-col gap-3 rounded-xl border border-line bg-[color-mix(in_srgb,var(--color-raised)_60%,var(--color-panel))] p-4 @min-[900px]/data:flex">
      <p className="text-2xs font-semibold tracking-wide text-fg-subtle uppercase">As a new game starts</p>
      {inv.slots.length ? (
        <div className="grid grid-cols-2 gap-1.5">
          {inv.slots.map((slot) => {
            const w = cells.worn.get(slot.id)
            return (
              <div key={slot.id} className="flex min-w-0 items-center gap-2 rounded-md border border-line bg-panel p-1.5">
                <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-md border border-dashed', w ? 'border-transparent' : 'border-line-strong')}>{w ? <Thumb picture={w.picture} label={w.label} size={36} /> : null}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-xs font-medium text-fg">{slot.name}</span>
                  <span className="truncate text-2xs text-fg-subtle">{w?.label ?? 'Empty'}</span>
                </span>
              </div>
            )
          })}
        </div>
      ) : null}
      {cells.spaces.length ? (
        <div className="grid grid-cols-5 gap-1">
          {cells.spaces.map((c, i) => (
            <div key={i} className="relative flex aspect-square items-center justify-center rounded-md border border-line bg-panel" title={c?.label}>
              {c ? <Thumb picture={c.picture} label={c.label} size={34} /> : null}
              {c && c.count > 1 ? <span className="absolute right-0.5 bottom-0 text-2xs font-semibold text-fg tabular-nums [text-shadow:0_1px_2px_#000]">{c.count}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      {inv.spaces > 60 ? <p className="text-xs text-fg-subtle">and {inv.spaces - 60} more spaces</p> : null}
      {!cells.spaces.length && !inv.slots.length ? <p className="text-sm text-fg-subtle">No spaces and no slots yet.</p> : null}
    </aside>
  )
}
