import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Backpack, Box, Clock3, Flag, Heart, Keyboard, Layers, Link2, Package, Plus, RotateCcw, Save, Trophy, X } from 'lucide-react'
import { rowPicture, rowTitle, splitItemRef } from '@shared/game-data/format'
import { CHECK_LIMITS, type CheckStep } from '@shared/play-checks'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
  DropdownMenuTrigger, IconButton, Input, KeyField, NumberField, Popover, PopoverContent, PopoverTrigger, Select, type SelectOption,
} from '@/components/ui'
import { PickList } from '@/game-data/Pickers'
import { inventoryEntries, tablesById, useGameData } from '@/game-data/store'
import { cn } from '@/lib/cn'
import { getFileIndex } from '@/panels/assets/file-index'
import { useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'

const kinds = {
  keys: { label: 'Press keys', icon: Keyboard },
  wait: { label: 'Wait', icon: Clock3 },
  reopen: { label: 'Reopen', icon: RotateCcw },
  saved: { label: 'Save state', icon: Save },
  object: { label: 'Object', icon: Box },
  scene: { label: 'Scene', icon: Layers },
  score: { label: 'Score', icon: Trophy },
  health: { label: 'Health', icon: Heart },
  counter: { label: 'Counter', icon: Package },
  item: { label: 'Data item', icon: Backpack },
  event: { label: 'Event', icon: Flag },
}

function DataItemFields({ step, update }: { step: Extract<CheckStep, { kind: 'item' }>; update: (next: CheckStep) => void }) {
  const files = useGameData((s) => s.files)
  const [open, setOpen] = useState(false)
  const inventories = useMemo(() => inventoryEntries(files).filter((e) => e.doc)
    .map((e) => ({ value: e.id, label: e.doc!.name || e.id })), [files])
  const tables = useMemo(() => tablesById(files), [files])
  // Only build the full search list while this picker is open.
  const items = useMemo(() => open ? Object.entries(tables).flatMap(([id, table]) => table.rows.map((row) => ({
    value: `${id}/${row.id}`, label: rowTitle(table, row), sub: `${table.name} · ${row.id}`, picture: rowPicture(table, row), group: table.name,
  }))) : [], [open, tables])
  const ref = splitItemRef(step.item)
  const table = Object.hasOwn(tables, ref.table) ? tables[ref.table] : undefined
  const row = table?.rows.find((r) => r.id === ref.id)
  return <div className="flex min-w-0 flex-1 flex-col gap-1.5">
    <div className="flex items-center gap-1.5">
      <Select className="flex-1" size="md" aria-label="Inventory" placeholder="Inventory" value={step.inventory}
        options={!step.inventory || inventories.some((o) => o.value === step.inventory) ? inventories : [{ value: step.inventory, label: 'Missing · ' + step.inventory }, ...inventories]}
        onValueChange={(inventory) => update({ ...step, inventory })} />
      <span className="text-xs text-fg-muted">Owner</span>
      <Input className="flex-1" size="md" aria-label="Inventory owner" value={step.owner ?? 'player'}
        onChange={(e) => update({ ...step, owner: e.target.value })} />
    </div>
    <div className="flex items-center gap-1.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button aria-label="Data item" title={step.item} className="min-w-0 flex-1 justify-start">
            <span className="truncate">{table && row ? rowTitle(table, row) : step.item ? 'Missing · ' + step.item : 'Choose an item…'}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent padded={false} className="w-auto">
          <PickList items={items} value={step.item} placeholder="Search game data" empty="Add an item to a table in Data first."
            aria-label="Find an item" onPick={(item) => { if (item) update({ ...step, item }); setOpen(false) }} />
        </PopoverContent>
      </Popover>
      <span className="text-xs text-fg-muted">equals</span>
      <NumberField className="w-22" size="md" aria-label="Expected item count" min={0} step={1} precision={0}
        value={step.value} onChange={(value) => update({ ...step, value })} />
    </div>
    {!inventories.length && <p className="text-xs text-fg-muted">Add an inventory in Data first.</p>}
  </div>
}

function StepFields({ step, update, objects, scenes, fixed }: {
  fixed?: boolean
  step: CheckStep
  update: (next: CheckStep) => void
  objects: SelectOption[]
  scenes: SelectOption[]
}) {
  if (step.kind === 'reopen') return <span className="text-xs text-fg-muted">Restart with this run’s save. Add a key press for Continue if needed.</span>
  if (step.kind === 'saved') return <Select size="md" aria-label="Expected save" className="flex-1"
    options={[{ value: 'yes', label: 'Has saved progress' }, { value: 'no', label: 'No saved progress' }]}
    value={step.present ? 'yes' : 'no'} onValueChange={(value) => update({ ...step, present: value === 'yes' })} />
  if (step.kind === 'wait' || step.kind === 'keys') {
    const next = step.kind === 'keys' && ['KeyW', 'ShiftLeft', 'Space', 'KeyA', 'KeyD', 'KeyS', 'KeyE', 'Enter'].find((key) => !step.keys.includes(key))
    return <>
      {step.kind === 'keys' && (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {step.keys.map((key, i) => (
            <div className="flex min-w-36 flex-1 items-center" key={i}>
              <KeyField aria-label={`Key ${i + 1}`} value={key} allowMouse={false}
                onChange={(value) => update({ ...step, keys: step.keys.map((k, j) => i === j ? value : k) })} />
              {step.keys.length > 1 && <IconButton label={`Remove key ${i + 1}`} icon={X}
                onClick={() => update({ ...step, keys: step.keys.filter((_, j) => i !== j) })} />}
            </div>
          ))}
          {next && step.keys.length < CHECK_LIMITS.maxKeys && <IconButton label="Hold another key at the same time" icon={Plus}
            onClick={() => update({ ...step, keys: [...step.keys, next] })} />}
        </div>
      )}
      <NumberField className="w-22" size="md" aria-label="Duration in milliseconds" min={step.kind === 'wait' ? 1 : fixed ? 16 : CHECK_LIMITS.minKeyMs}
        max={CHECK_LIMITS.maxStepMs} step={50} precision={0} value={step.ms} onChange={(ms) => update({ ...step, ms })} />
      <span className="text-xs text-fg-muted">ms</span>
    </>
  }
  if (step.kind === 'item') return <DataItemFields step={step} update={update} />
  if (step.kind === 'scene') return (
    <Select className="flex-1" size="md" aria-label="Expected scene" value={step.path}
      options={scenes.some((s) => s.value === step.path) ? scenes : [{ value: step.path, label: 'Missing · ' + step.path }, ...scenes]}
      onValueChange={(path) => update({ kind: 'scene', path })} />
  )
  return <>
    {(step.kind === 'object' || step.kind === 'health') && (
      <Select className="flex-1" size="md" aria-label="Object" placeholder="Choose an object" value={step.id}
        options={!step.id || objects.some((o) => o.value === step.id) ? objects : [{ value: step.id, label: step.id }, ...objects]}
        onValueChange={(id) => update({ ...step, id })} />
    )}
    {step.kind === 'object' && <Select size="md" aria-label="Expected state" className="w-24" value={step.enabled ? 'on' : 'off'}
      options={[{ value: 'on', label: 'Enabled' }, { value: 'off', label: 'Disabled' }]}
      onValueChange={(value) => update({ ...step, enabled: value === 'on' })} />}
    {(step.kind === 'counter' || step.kind === 'event') && (
      <Input size="md" className="flex-1" value={step.name} aria-label={step.kind === 'counter' ? 'Item name' : 'Event name'}
        placeholder={step.kind === 'counter' ? 'Item name' : 'Event name, e.g. sold'} onChange={(e) => update({ ...step, name: e.target.value })} />
    )}
    {'value' in step && <>
      <span className="text-xs text-fg-muted">equals</span>
      <NumberField className="w-22" size="md" aria-label={'Expected ' + (step.kind === 'counter' ? 'count' : step.kind)}
        min={step.kind === 'score' ? undefined : 0} step={1} value={step.value} onChange={(value) => update({ ...step, value })} />
    </>}
  </>
}

export function Steps({ steps, change, active, failed, busy, fixed }: {
  fixed?: boolean
  steps: CheckStep[]
  change: (steps: CheckStep[]) => void
  active: number
  failed: number
  busy: boolean
}) {
  const doc = useSceneStore((s) => s.doc)
  const scene = useSceneStore((s) => s.path)
  const selection = useSceneStore((s) => s.selection)
  const files = useProjectStore((s) => s.files)
  const objects = useMemo(() => {
    const names = new Set<string>()
    const duplicates = new Set<string>()
    for (const { name } of doc?.entities ?? []) {
      if (names.has(name)) duplicates.add(name)
      names.add(name)
    }
    return (doc?.entities ?? []).map(({ id, name }) => ({ value: id, label: duplicates.has(name) ? name + ' · ' + id : name || id }))
  }, [doc])
  const scenes = useMemo(() => getFileIndex(files).all.filter((n) => n.kind === 'file' && n.path.endsWith('.scene.json'))
    .map(({ path }) => ({ value: path, label: path })), [files])
  const id = selection[0] ?? objects.find((o) => o.value === 'player')?.value ?? objects[0]?.value ?? ''
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const current = failed >= 0 ? failed : active
    if (current >= 0) list.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [active, failed])
  const add = (step: CheckStep) => {
    change([...steps, step])
    requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }))
  }
  const move = (from: number, to: number) => {
    const next = steps.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    change(next)
  }
  const item = (step: CheckStep, hint?: string) => <DropdownMenuItem icon={kinds[step.kind].icon} description={hint}
    onSelect={() => add(step)}>{kinds[step.kind].label}</DropdownMenuItem>

  return <>
    <div className="flex items-center justify-between">
      <span className="text-sm font-medium">Steps <span className="text-fg-subtle">· {steps.length}</span></span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button size="sm" icon={Plus} disabled={busy || steps.length >= CHECK_LIMITS.steps}>Add step</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Do</DropdownMenuLabel>
          {item({ kind: 'keys', keys: ['Enter'], ms: 150 })}
          {item({ kind: 'wait', ms: 500 })}
          {item({ kind: 'reopen' }, 'Quit and restart with saved progress')}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Check</DropdownMenuLabel>
          {item({ kind: 'object', id, enabled: true }, 'Enabled or disabled')}
          {scene && item({ kind: 'scene', path: scene })}
          {item({ kind: 'score', value: 0 })}
          {item({ kind: 'health', id, value: 1 })}
          {item({ kind: 'counter', name: '', value: 1 }, 'Simple inventory count by name')}
          {item({ kind: 'item', inventory: '', item: '', value: 1 }, 'Count an item in a Data inventory')}
          {item({ kind: 'event', name: '' }, 'Since starting or last reopening')}
          {item({ kind: 'saved', present: true }, 'Check for saved progress')}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <div ref={list} className="flex max-h-[36vh] flex-col gap-1.5 overflow-y-auto">
      {steps.map((step, i) => {
        const { icon: Icon, label } = kinds[step.kind]
        const next = steps[i + 1]
        return (
          <div key={i} data-testid="check-step" className={cn('flex items-center gap-2 rounded-md border px-2 py-2',
            failed === i ? 'border-danger/60 bg-danger-soft' : active === i ? 'border-accent bg-accent-soft' : 'border-line bg-panel')}>
            <span className="w-4 text-center text-xs text-fg-subtle tabular">{i + 1}</span>
            <span className="flex w-24 items-center gap-1.5 text-sm font-medium">
              <Icon aria-hidden size={15} strokeWidth={1.75} className={'ms' in step ? 'text-fg-subtle' : 'text-accent-hover'} />{label}
            </span>
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <StepFields fixed={fixed} step={step} objects={objects} scenes={scenes}
                update={(next) => change(steps.map((s, j) => i === j ? next : s))} />
            </div>
            <div className="flex items-center">
              {step.kind === 'keys' && next?.kind === 'keys' && step.keys.some((key) => next.keys.includes(key)) &&
                <IconButton icon={Link2} label="Keep shared keys held into the next step" pressed={!!step.join}
                  onClick={() => change(steps.map((s, j) => i === j ? { ...step, join: !step.join } : s))} />}
              <IconButton label={`Move step ${i + 1} up`} icon={ArrowUp} disabled={!i} onClick={() => move(i, i - 1)} />
              <IconButton label={`Move step ${i + 1} down`} icon={ArrowDown} disabled={i === steps.length - 1} onClick={() => move(i, i + 1)} />
              <IconButton label={`Remove step ${i + 1}`} icon={X} onClick={() => change(steps.filter((_, j) => i !== j))} />
            </div>
          </div>
        )
      })}
      {!steps.length && <p className="text-sm text-fg-muted">Add a step to press a key, wait or check what happens.</p>}
    </div>
  </>
}
