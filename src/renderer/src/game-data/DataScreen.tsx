/**
 * The Data screen (title bar › Data, Mod+8): the game's own tables (items,
 * enemies, levels, cars... with fields the user names) and inventories, beside
 * the AI panel like Plan and Controls (shell/CoverScreen.tsx). Tables and
 * inventories are listed down the side; the one picked fills the rest
 * (TableView, InventoryView). With nothing yet, starting points are offered;
 * each is only a start, changed in every way once made.
 * docs/design/2026-12-10-game-data.md
 */
import { useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { CircleAlert, CopyPlus, Database, FolderOpen, Music2, Plus, Redo2, Sparkles, Trash2, Undo2, X } from 'lucide-react'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  EmptyState,
  ICON_STROKE,
  IconButton,
  Spinner,
} from '@/components/ui'
import { HelpButton } from '@/learn/HelpButton'
import { cn } from '@/lib/cn'
import { bridge } from '@/lib/bridge'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { shortcutOf } from '@/shell/commands'
import { fileManagerName, useAppInfo } from '@/shell/platform'
import { shellStore } from '@/shell/shell-store'
import { BLANK_INVENTORY, BLANK_TABLE, INVENTORY_PRESETS, TABLE_PRESETS, type InventoryPreset, type TablePreset } from '@shared/game-data/presets'
import { oneOf, type DataTable, type InventoryKind } from '@shared/game-data/format'
import { duplicateDataFile, forgetFreshFields, newInventory, newTable } from './actions'
import { DATA_ICON, tintOf } from './icons'
import { InventoryView } from './InventoryView'
import { canRedoData, canUndoData, inventoryEntries, redoData, removeDataFile, tableEntries, undoData, useGameData, type DataEntry } from './store'
import { plural, TableView } from './TableView'
import { useDataUi } from './ui-store'
import { askAboutSound } from '@/sounds-page/actions'
import { redoSounds, undoSounds, useSoundFiles } from '@/sounds-page/store'
import { COMPOSE_REQUEST, SoundsView } from '@/sounds-page/SoundsView'
import { SOUNDS_VIEW, useSoundsUi } from '@/sounds-page/ui-store'

const AI_REQUESTS: { label: string; text: string }[] = [
  { label: 'Set up game data for this game', text: 'Look at this game and set up its game data (data/ tables and inventories): the tables it needs, with fields that fit it, a few good rows each, and an inventory if it has things to carry. Then tell me what you made and how the game uses it.' },
  { label: 'Fill in more rows', text: 'Add more rows to the table I have open in the Data screen, in the style of the ones there, with balanced values.' },
  { label: 'Balance the numbers', text: 'Look at the numbers in my game data and balance them (prices, stats, speeds) so the game gets harder at a good pace. Tell me what you changed and why.' },
  { label: 'Use the data in the game', text: 'Make the game use its game data: read the tables with game.data in the code and behaviors where values are written by hand today, so changing a row in the Data screen changes the game.' },
  { label: 'Make pictures for the rows', text: 'Make a picture for every row of the table I have open in the Data screen that has none, in the game\'s art style, and set them in its picture field.' },
]

const SOUND_REQUESTS: { label: string; text: string }[] = [
  { label: 'Compose music for this game', text: COMPOSE_REQUEST },
  { label: 'Make the sounds this game is missing', text: 'Go through this game’s code and scenes, find moments that should make a sound and do not, and make sounds for them, each with a real name. Then tell me what you added.' },
  { label: 'Balance the volumes', text: 'Check how loud the music, the ambience and the effects of this game are next to each other (describe_sound) and balance them. Tell me what you changed.' },
]

export function DataScreen() {
  const rootRef = useRef<HTMLDivElement>(null)
  const connected = useGameData((s) => s.connected)
  const loading = useGameData((s) => s.loading)
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
    // Fields made from now on are named in code after their names until the screen closes (actions.ts).
    forgetFreshFields()
    // Opened for one table or row ("Go to" from a behavior card): "data/items.data.json" or "data/items.data.json#potion".
    const focus = shellStore.getState().screenFocus
    if (focus) {
      // "sounds", or one sound: "sounds:music/lantern-street.song.json".
      if (focus === SOUNDS_VIEW || focus.startsWith(`${SOUNDS_VIEW}:`)) {
        useDataUi.getState().select(SOUNDS_VIEW)
        if (focus !== SOUNDS_VIEW) useSoundsUi.setState({ selected: focus.slice(SOUNDS_VIEW.length + 1), filter: 'all', query: '' })
        return
      }
      const [path, row] = focus.split('#')
      useDataUi.getState().select(path!)
      if (row) useDataUi.getState().selectRow(path!, row)
    }
  }, [])
  return (
    <div ref={rootRef} tabIndex={-1} role="region" aria-label="Data" className="@container/data flex h-full min-h-0 flex-col border-r border-line bg-panel outline-none">
      <Header />
      {!connected ? (
        <EmptyState icon={Database} title="No project open" description="Open or create a project to keep its items, enemies, levels and more here." />
      ) : loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner label="Loading game data" />
        </div>
      ) : (
        <Body />
      )}
    </div>
  )
}

function Header() {
  const sounds = useDataUi((s) => s.selected === SOUNDS_VIEW)
  const data = {
    undoLabel: useGameData((s) => s.past.at(-1)?.label ?? null),
    redoLabel: useGameData((s) => s.future.at(-1)?.label ?? null),
    canUndo: useGameData(canUndoData),
    canRedo: useGameData(canRedoData),
  }
  const soundUndo = useSoundFiles((s) => s.past.at(-1)?.label ?? null)
  const soundRedo = useSoundFiles((s) => s.future.at(-1)?.label ?? null)
  const { undoLabel, redoLabel, canUndo, canRedo } = sounds ? { undoLabel: soundUndo, redoLabel: soundRedo, canUndo: soundUndo !== null, canRedo: soundRedo !== null } : data
  const connected = useGameData((s) => s.connected)
  const dataError = useGameData((s) => s.saveError)
  const soundError = useSoundFiles((s) => s.saveError)
  const saveError = dataError ?? soundError
  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <Database size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
        <h2 className="shrink-0 text-md font-semibold text-fg">Data</h2>
        <HelpButton topic="place.data" quiet={false} />
        <p className="hidden min-w-0 truncate text-sm text-fg-subtle @min-[760px]/data:block">Everything your game has, with the numbers you can try and change</p>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <IconButton label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'} icon={Undo2} shortcut={shortcutOf('edit.undo')} disabled={!canUndo} onClick={sounds ? undoSounds : undoData} />
          <IconButton label={redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'} icon={Redo2} shortcut={shortcutOf('edit.redo')} disabled={!canRedo} onClick={sounds ? redoSounds : redoData} />
          <div className="mx-1.5 h-4 w-px bg-line" aria-hidden />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="accent" size="sm" icon={Sparkles} disabled={!connected}>
                Ask AI
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-64" onCloseAutoFocus={(event) => event.preventDefault()}>
              <DropdownMenuLabel>The request opens in the AI panel for you to send</DropdownMenuLabel>
              {(sounds ? SOUND_REQUESTS : AI_REQUESTS).map((r) => (
                <DropdownMenuItem key={r.label} onSelect={() => (sounds ? askAboutSound(null, r.text) : draftAgentRequest(r.text))}>
                  {r.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => (sounds ? askAboutSound(null, 'About the music and sounds of the game: ') : draftAgentRequest('About the game data (the Data screen, data/*.data.json): '))}>Write my own request…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="mx-1.5 h-4 w-px bg-line" aria-hidden />
          <IconButton label="Back to the world" icon={X} shortcut={shortcutOf('view.data')} onClick={() => shellStore.getState().setScreen('world')} />
        </div>
      </header>
      {saveError ? (
        <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-line bg-danger-soft px-4 py-1.5 text-xs text-danger">
          <CircleAlert size={12} strokeWidth={2} aria-hidden className="shrink-0" />
          <span className="min-w-0 truncate">{saveError}</span>
        </div>
      ) : null}
    </>
  )
}

function Body() {
  const files = useGameData((s) => s.files)
  const selected = useDataUi((s) => s.selected)
  const tables = useMemo(() => tableEntries(files), [files])
  const inventories = useMemo(() => inventoryEntries(files), [files])
  const sounds = selected === SOUNDS_VIEW
  const entry = sounds ? null : (selected && files[selected]) || tables[0] || inventories[0] || null
  useEffect(() => {
    if (!sounds && (entry?.path ?? null) !== selected) useDataUi.getState().select(entry?.path ?? null)
  }, [entry, selected, sounds])

  return (
    <div className="flex min-h-0 flex-1">
      <Sidebar tables={tables} inventories={inventories} selected={sounds ? SOUNDS_VIEW : (entry?.path ?? null)} />
      {sounds ? <SoundsView /> : entry ? <Shown entry={entry} /> : <Starts />}
    </div>
  )
}

function Shown({ entry }: { entry: DataEntry }) {
  if (!entry.doc) return <Broken entry={entry} />
  return entry.kind === 'table' ? (
    <TableView key={entry.path} id={entry.id} path={entry.path} table={entry.doc as DataTable} />
  ) : (
    <InventoryView key={entry.path} id={entry.id} path={entry.path} inv={entry.doc as InventoryKind} />
  )
}

function Broken({ entry }: { entry: DataEntry }) {
  const platform = useAppInfo((s) => s.platform)
  return (
    <div className="flex min-w-0 flex-1 items-start justify-center overflow-y-auto px-6 py-12">
      <div className="flex w-full max-w-120 flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-danger-soft text-danger">
            <CircleAlert size={16} strokeWidth={ICON_STROKE} aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-md font-semibold text-fg">{entry.path} has a problem</p>
            <p className="mt-1 text-sm text-fg-muted">The game can’t use it until it is fixed. Fix it yourself or ask the AI; it shows here as soon as it is saved.</p>
          </div>
        </div>
        <pre className="max-h-56 overflow-auto rounded-md border border-line bg-raised px-3 py-2.5 font-mono text-xs whitespace-pre-wrap break-words text-fg-muted selectable">{entry.error}</pre>
        <div className="flex flex-wrap gap-2">
          <Button variant="accent" icon={Sparkles} onClick={() => draftAgentRequest(`${entry.path} is not valid game data and the editor cannot use it:\n\n${entry.error}\n\nFix the file (engine_reference("data")), keeping its fields and rows.`)}>
            Fix with AI
          </Button>
          <Button icon={FolderOpen} onClick={() => void bridge.invoke('project:reveal', entry.path)}>
            Show in {fileManagerName(platform)}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** The side list: tables, then inventories, each with a "+" for a new one, then the game's sounds. */
function Sidebar({ tables, inventories, selected }: { tables: DataEntry[]; inventories: DataEntry[]; selected: string | null }) {
  return (
    <nav aria-label="Tables, inventories and sounds" className="flex w-56 shrink-0 flex-col overflow-y-auto border-r border-line bg-[color-mix(in_srgb,var(--color-app)_35%,var(--color-panel))] py-2">
      <Group title="Tables" add={<NewTableMenu />}>
        {tables.length ? (
          tables.map((e) => <Item key={e.path} entry={e} selected={selected === e.path} />)
        ) : (
          <button type="button" aria-current={selected === null ? 'page' : undefined} onClick={() => useDataUi.getState().select(null)} className="rounded-md px-2.5 py-1 text-left text-xs text-fg-subtle hover:bg-hover hover:text-fg">
            Starting points
          </button>
        )}
      </Group>
      <Group title="Inventories" add={<NewInventoryMenu />}>
        {inventories.length ? (
          inventories.map((e) => <Item key={e.path} entry={e} selected={selected === e.path} />)
        ) : (
          <p className="px-4 py-1 text-xs text-fg-subtle">A bag, equipment slots, a hotbar, a garage…</p>
        )}
      </Group>
      <Group title="Sounds">
        <button
          type="button"
          aria-current={selected === SOUNDS_VIEW ? 'page' : undefined}
          onClick={() => useDataUi.getState().select(SOUNDS_VIEW)}
          className={cn('flex h-8 min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-sm', selected === SOUNDS_VIEW ? 'bg-active text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg')}
        >
          <Music2 size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-accent" />
          Music and sounds
        </button>
      </Group>
    </nav>
  )
}

function Group({ title, add, children }: { title: string; add?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="mb-3">
      <div className="flex h-7 items-center pr-1.5 pl-4">
        <h3 className="min-w-0 flex-1 text-2xs font-semibold tracking-wide text-fg-subtle uppercase">{title}</h3>
        {add}
      </div>
      <div className="flex flex-col px-1.5">{children}</div>
    </section>
  )
}

function Item({ entry, selected }: { entry: DataEntry; selected: boolean }) {
  const platform = useAppInfo((s) => s.platform)
  const doc = entry.doc
  const icon = doc?.icon ?? (entry.kind === 'table' ? 'table' : 'box')
  const Icon = DATA_ICON[icon]
  const count = !doc ? '!' : entry.kind === 'table' ? String((doc as DataTable).rows.length) : (doc as InventoryKind).slots.length ? `${(doc as InventoryKind).slots.length} ${(doc as InventoryKind).slots.length === 1 ? 'slot' : 'slots'}` : `${(doc as InventoryKind).spaces}`
  const title = doc?.name || entry.id
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          aria-current={selected ? 'page' : undefined}
          onClick={() => useDataUi.getState().select(entry.path)}
          className={cn('flex h-8 min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-sm', selected ? 'bg-active text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg')}
          title={entry.kind === 'table' && doc ? `${title}: ${(doc as DataTable).rows.length} ${plural(oneOf(doc as DataTable))}` : title}
        >
          <Icon size={14} strokeWidth={1.75} aria-hidden className="shrink-0" style={{ color: tintOf(icon) }} />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <span className={cn('shrink-0 text-xs tabular-nums', doc ? 'text-fg-subtle' : 'text-danger')}>{count}</span>
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {doc ? (
          <ContextMenuItem icon={CopyPlus} onSelect={() => duplicateDataFile(entry.path, doc)}>
            Duplicate
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem icon={FolderOpen} onSelect={() => void bridge.invoke('project:reveal', entry.path)}>
          Show in {fileManagerName(platform)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon={Trash2} danger onSelect={() => removeDataFile(entry.path)}>
          Delete {entry.kind}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function NewTableMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="New table" icon={Plus} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem icon={DATA_ICON.table} description="Name it and add your own fields" onSelect={() => newTable(BLANK_TABLE)}>
          Blank table
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger icon={Sparkles}>From a starting point</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-64">
            {TABLE_PRESETS.map((p) => (
              <DropdownMenuItem key={p.id} icon={DATA_ICON[p.icon]} onSelect={() => newTable(p)}>
                {p.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NewInventoryMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="New inventory" icon={Plus} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {[...INVENTORY_PRESETS, BLANK_INVENTORY].map((p) => (
          <DropdownMenuItem key={p.id} icon={DATA_ICON[p.icon]} description={p.blurb} onSelect={() => newInventory(p)}>
            {p.id === 'inventory' ? 'Blank inventory' : p.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Nothing yet: what game data is, in one line, and starting points to pick (or a blank table). */
function Starts() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-[880px] flex-col gap-8 px-8 py-10">
        <div className="flex flex-col gap-2">
          <h3 className="text-xl font-semibold text-fg">Keep everything your game has in one place</h3>
          <p className="max-w-[640px] text-sm text-fg-muted">
            Items, enemies, levels, cars, cards: a table for each, with the fields <em>you</em> name (attack, price, top speed…). Change a number while the game runs to try it. Pick a start below and change it in every way, or start blank.
          </p>
        </div>
        <section aria-label="Tables to start from" className="flex flex-col gap-3">
          <h4 className="text-2xs font-semibold tracking-wide text-fg-subtle uppercase">Tables</h4>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2">
            {[BLANK_TABLE, ...TABLE_PRESETS].map((p) => (
              <StartCard key={p.id} preset={p} onPick={() => newTable(p)} blank={p === BLANK_TABLE} />
            ))}
          </div>
        </section>
        <section aria-label="Inventories to start from" className="flex flex-col gap-3">
          <h4 className="text-2xs font-semibold tracking-wide text-fg-subtle uppercase">Inventories</h4>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2">
            {INVENTORY_PRESETS.map((p) => (
              <StartCard key={p.id} preset={p} onPick={() => newInventory(p)} />
            ))}
          </div>
        </section>
        <div className="flex items-center gap-3 rounded-lg border border-line bg-raised px-4 py-3">
          <Sparkles size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-accent" />
          <p className="min-w-0 flex-1 text-sm text-fg-muted">Not sure what your game needs? The AI can look at it and set up tables that fit.</p>
          <Button variant="accent" size="sm" onClick={() => draftAgentRequest(AI_REQUESTS[0]!.text)}>
            Ask AI
          </Button>
        </div>
      </div>
    </div>
  )
}

function StartCard({ preset, onPick, blank = false }: { preset: TablePreset | InventoryPreset; onPick: () => void; blank?: boolean }) {
  const Icon = DATA_ICON[preset.icon]
  const tint = tintOf(preset.icon)
  return (
    <button
      type="button"
      onClick={onPick}
      className={cn('group/start flex min-w-0 items-start gap-3 rounded-lg border p-3 text-left transition-colors', blank ? 'border-dashed border-line-strong hover:border-accent-line hover:bg-accent-soft' : 'border-line bg-raised hover:border-line-strong hover:bg-hover')}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md" style={{ background: `color-mix(in srgb, ${tint} 16%, transparent)` }}>
        <Icon size={18} strokeWidth={1.6} aria-hidden style={{ color: tint }} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-fg">{blank ? 'Blank table' : preset.name}</span>
        <span className="text-xs leading-snug text-fg-subtle">{preset.blurb}</span>
      </span>
    </button>
  )
}
