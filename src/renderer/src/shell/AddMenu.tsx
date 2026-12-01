/**
 * The Add menu's rows, rendered from `add-items.ts` for a dropdown (toolbar,
 * Objects panel +) or a context menu (right-click in the Objects panel):
 * a search field (type to find anything, the starter kit and your own
 * reusable objects included), the last three things added, then about six
 * rows with families one step away.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent, ReactNode } from 'react'
import { Boxes, Brush, Grid3x3, Ellipsis, Gamepad2, Import, LayoutGrid, Lightbulb, Trees, MountainSnow, PersonStanding, Search, Shapes, Sparkles, Stamp, UserRoundPlus, Volume2, Skull, Heart, SquareDashed, Flag, Flame, Scan, Timer, SunMoon, Sparkle, Trophy, Route, Link2, Spline, Clapperboard } from 'lucide-react'
import { addGameplayThing, isGameplayAdd } from '@/gameplay/add'
import { startFlow } from '@/learn/flows/store'
import { addDecal } from '@/surfaces/decal-actions'
import { addPath } from '@/paths/actions'
import { addSequenceObject } from '@/sequences/actions'
import { addChain } from '@/joints/actions'
import type { LucideIcon } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  ICON_STROKE,
} from '@/components/ui'
import { toast } from '@/components/ui'
import type { IconSource } from '@/components/ui'
import { ColliderComponentSchema } from '@shared/scene'
import type { Entity } from '@shared/scene'
import type { EntityPreset } from '@shared/scene-ops'
import { KIT_ITEMS } from '@shared/objects/kit'
import { itemsForView } from '@shared/kit2d/catalog'
import { amendKitScene, kitPathFor, useSceneKit } from '@/kit2d/actions'
import { openKitPicker } from '@/kit2d/KitPicker'
import { openSetDialog } from '@/kit2d/SetDialog'
import { importWithPicker } from '@/panels/assets/import'
import { openNewCharacterDialog } from '@/panels/character/character-store'
import { newPixelArt } from '@/panels/pixel/NewPixelArtDialog'
import { PRESET_GROUPS } from '@/panels/hierarchy/entity-kind'
import { newTerrain } from '@/terrain/NewTerrainDialog'
import { newTilemap } from '@/tilemap/NewTilemapDialog'
import { openEffectPicker } from '@/effects/EffectPicker'
import { openSplatPicker } from '@/splats/SplatPicker'
import { splatsEnabled } from '@/lib/app-settings'
import { openSoundPicker } from '@/sound/SoundPicker'
import { terrainStandPoint } from '@/terrain/actions'
import { editorSplatWorlds } from '@/splats/world/actions'
import { splatStandPoint } from '@/splats/world/stand'
import { getViewportHandle } from '@/viewport/handle'
import { sceneStore, useSceneStore } from '@/store/scene'
import { light2dPreset } from '@/layers2d/placement'
import { addPlayableCharacter } from './playable-character'
import { addPlayable2DByHand } from '@/characters2d/actions'
import { ADD_ITEMS, addMenuLayout, allAddItems, recentFor, searchAdd } from './add-items'
import type { AddAction, AddEntry, AddGroup, AddItem, AddItemId, AddSearchRow, RecentKey, SceneKind } from './add-items'
import { rememberAdded, useRecentKeys } from './add-recent'
import { placeObject, settleNew } from '@/world/actions'
import { useObjectLibrary } from '@/world/library'
import { ObjectThumb } from '@/world/ui/ObjectThumb'
import { cn } from '@/lib/cn'

const ACTION_ICONS: Record<AddAction, LucideIcon> = {
  'playable-character': Gamepad2,
  terrain: MountainSnow,
  tilemap: Grid3x3,
  effect: Sparkles,
  sound: Volume2,
  'pixel-art': Brush,
  'layered-character': PersonStanding,
  import: Import,
  decal: Stamp,
  path: Route,
  sequence: Clapperboard,
  chain: Link2,
  'rope-bridge': Spline,
  'pixel-from-3d': UserRoundPlus,
  splat: Sparkle,
  enemy: Skull,
  hud: Heart,
  'game-rules': Trophy,
  'trigger-area': SquareDashed,
  checkpoint: Flag,
  'hazard-area': Flame,
  'camera-zone': Scan,
  timer: Timer,
  'day-night': SunMoon,
}

const SUBMENU_ICONS: Record<string, LucideIcon> = { shape: Shapes, light: Lightbulb, objects: Boxes, more: Ellipsis }

const PRESET_ICONS = new Map<string, LucideIcon>(PRESET_GROUPS.flatMap((group) => group.items.map((entry) => [entry.preset, entry.icon] as const)))

export function addItemIcon(id: AddItemId): LucideIcon {
  return (ACTION_ICONS as Record<string, LucideIcon>)[id] ?? PRESET_ICONS.get(id) ?? Import
}

const SHAPES = new Set<EntityPreset>(['box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'])

/**
 * Parts that come with a preset added by hand (Add menus, palette): a shape
 * is solid, like in every other editor (Collision that matches the shape, not
 * moving). The agent's tools create presets as they always did.
 */
export function presetExtras(preset: EntityPreset): Partial<Entity['components']> | undefined {
  // 2D scenes: a light sized for a 2D view, a soft lantern-like pool (layers2d).
  if ((preset === 'point-light' || preset === 'spot-light') && sceneStore.getState().doc?.mode === '2d') return { light: light2dPreset(preset) }
  return SHAPES.has(preset) ? { collider: ColliderComponentSchema.parse({}) } : undefined
}

/** Adds a preset object by hand: with its extras, at the root or under `parent`, selected. */
export function addPresetByHand(preset: EntityPreset, options: { parent?: string | null } = {}): string | null {
  const id = sceneStore.getState().createFromPreset(preset, { ...options, components: presetExtras(preset) })
  // In 3D it lands on what is in the middle of the view, standing on it (world/actions.ts).
  if (id && !options.parent) void settleNew(id, preset)
  return id
}

/** Adds a character that runs on Play (see playable-character.ts), as one undo step, and selects it. */
export function addPlayableCharacterByHand(): void {
  const store = sceneStore.getState()
  if (!store.doc) return
  // 2D: the built-in character, platformer or top-down by the scene's gravity (characters2d/playable.ts).
  if (store.doc.mode === '2d') {
    addPlayable2DByHand()
    return
  }
  // On a terrain, else on a splat's floor with the camera inside the room (splats/world/stand.ts).
  const inSplat = terrainStandPoint() ? null : splatStandPoint(editorSplatWorlds())
  const standAt = terrainStandPoint() ?? inSplat?.feet
  let result: ReturnType<typeof addPlayableCharacter> | null = null
  store.commit('Add playable character', (doc) => (result = addPlayableCharacter(doc, { standAt, cameraAt: inSplat?.camera })).doc)
  const done = result as ReturnType<typeof addPlayableCharacter> | null
  if (!done) return
  store.select(done.player)
  // On a terrain the view may be far away or under a hill: look at the new character.
  if (standAt) getViewportHandle()?.frameAround([standAt[0], standAt[1] + 1, standAt[2]], 7)
  const where = done.ground ? 'It has a ground to run on' : inSplat ? 'It stands on the floor of the splat' : standAt ? 'It stands on the terrain' : 'It is at the middle of the scene'
  const camera = done.cameraAdded ? 'a new camera follows it' : 'the camera follows it'
  const rules = done.rules ? ` Game rules on ${done.rules}: 3 lives, a win and a game-over screen (change them on its card).` : ''
  toast('Player added', { description: `${where} and ${camera}. Press Play to run around (WASD or a controller).${rules}` })
}

/** Runs an Add item that is not a preset. */
export function runAddAction(id: AddAction): void {
  if (id === 'playable-character') addPlayableCharacterByHand()
  else if (id === 'terrain') newTerrain()
  else if (id === 'tilemap') newTilemap()
  else if (id === 'effect') openEffectPicker()
  else if (id === 'sound') openSoundPicker()
  else if (id === 'pixel-art') newPixelArt()
  else if (id === 'layered-character') openNewCharacterDialog()
  else if (id === 'decal') addDecal()
  else if (id === 'path') addPath()
  else if (id === 'sequence') addSequenceObject()
  else if (id === 'chain') addChain('chain')
  else if (id === 'rope-bridge') addChain('bridge')
  else if (id === 'pixel-from-3d') startFlow('pixel-from-3d')
  else if (id === 'splat') { if (splatsEnabled()) openSplatPicker() }
  else if (isGameplayAdd(id)) addGameplayThing(id)
  else void importWithPicker()
}

/**
 * Adds what an Add row stands for (an item id, or "object:<path>" for a
 * reusable object or kit piece) and remembers it for the menu's Recent rows.
 * `onPreset` places presets somewhere else (Add child).
 */
export function chooseAdd(key: RecentKey, onPreset: (preset: EntityPreset) => void = (preset) => void addPresetByHand(preset)): void {
  if (key.startsWith('object:')) {
    const kit = key.startsWith('object:2D kit/')
    void placeObject(key.slice(7)).then((id) => (id && kit ? amendKitScene() : undefined))
  }
  else {
    const entry = ADD_ITEMS[key as AddItemId]
    if (!entry) return
    if (entry.preset) onPreset(entry.id as EntityPreset)
    else runAddAction(entry.id as AddAction)
  }
  // Import is not something in the scene: it is not offered again on top.
  if (key !== 'import') rememberAdded(key)
}

/** The kind of the open scene. */
export function useSceneKind(): SceneKind {
  return useSceneStore((s) => (s.doc?.mode === '2d' ? '2d' : '3d'))
}

interface Parts {
  Item: ComponentType<{ icon?: IconSource; onSelect?: () => void; children?: ReactNode; className?: string; disabled?: boolean; 'data-testid'?: string }>
  Label: ComponentType<{ children?: ReactNode }>
  Separator: ComponentType
  Sub: ComponentType<{ children?: ReactNode }>
  SubTrigger: ComponentType<{ children?: ReactNode; icon?: IconSource; 'data-testid'?: string }>
  SubContent: ComponentType<{ children?: ReactNode; className?: string }>
}

const DROPDOWN: Parts = {
  Item: DropdownMenuItem,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
}
const CONTEXT: Parts = {
  Item: ContextMenuItem,
  Label: ContextMenuLabel,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
}

// --- reusable objects ---------------------------------------------------------------------------

interface ObjectRow {
  key: RecentKey
  path: string
  name: string
  group: 'In this project' | 'Starter kit' | '2D kit'
  keywords: string
}

/** The project's own reusable objects (by name), then the starter kit. */
function useObjectRows(): ObjectRow[] {
  const docs = useObjectLibrary((s) => s.docs)
  const kind = useSceneKind()
  const kit2d = useSceneKit()
  return useMemo(() => {
    const kitIds = new Set(KIT_ITEMS.map((k) => k.path))
    const own = Object.entries(docs)
      .filter(([path]) => !path.startsWith('assets/objects/kit/') && !path.startsWith('assets/objects/kit2d/') && !kitIds.has(path))
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([path, doc]): ObjectRow => ({ key: `object:${path}`, path, name: doc.name, group: 'In this project', keywords: `reusable ${doc.description ?? ''}` }))
    // 2D scenes: the 2D kit in the scene's look and view; 3D scenes: the starter kit.
    const kit =
      kind === '2d'
        ? itemsForView(kit2d.view).map((d): ObjectRow => { const path = kitPathFor(d.id, kit2d); return { key: `object:${path}`, path, name: d.name, group: '2D kit', keywords: `2d kit ${d.tags.join(' ')}` } })
        : KIT_ITEMS.map((k): ObjectRow => ({ key: `object:${k.path}`, path: k.path, name: k.name, group: 'Starter kit', keywords: `starter kit ${k.keywords}` }))
    return [...own, ...kit]
  }, [docs, kind, kit2d.look, kit2d.view])
}

function ObjectRowItem({ parts, row, onDone }: { parts: Parts; row: ObjectRow; onDone?: () => void }) {
  const { Item } = parts
  return (
    <Item
      onSelect={() => {
        chooseAdd(row.key)
        onDone?.()
      }}
      data-testid={`add-object-${row.path}`}
    >
      <span className="flex items-center gap-2">
        <ObjectThumb path={row.path} box={20} className="-my-0.5 rounded bg-raised" />
        {row.name}
      </span>
    </Item>
  )
}

/** "Reusable objects ▸": the project's own first, then the starter kit; a search field once the list is long. */
function ObjectsSubmenu({ parts, rows, label }: { parts: Parts; rows: ObjectRow[]; label: string }) {
  const { Sub, SubTrigger, SubContent, Label } = parts
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const shown = needle ? rows.filter((r) => `${r.name} ${r.keywords}`.toLowerCase().includes(needle)) : rows
  const own = shown.filter((r) => r.group === 'In this project')
  const kit = shown.filter((r) => r.group === 'Starter kit' || r.group === '2D kit')
  const kitLabel = rows.some((r) => r.group === '2D kit') ? '2D kit' : 'Starter kit'
  return (
    <Sub>
      <SubTrigger icon={SUBMENU_ICONS.objects} data-testid="add-objects">
        {label}
      </SubTrigger>
      <SubContent className="max-h-[440px] min-w-56 overflow-y-auto">
        <TypeToFind query={query} onQuery={setQuery} placeholder="Find an object" autoFocus={false}>
          {own.length ? <Label>In this project</Label> : null}
          {own.map((r) => (
            <ObjectRowItem key={r.key} parts={parts} row={r} />
          ))}
          {kitLabel === '2D kit' && !needle ? (
            <parts.Item icon={LayoutGrid} onSelect={() => openKitPicker()} data-testid="add-kit2d-browse">
              Browse the 2D kit…
            </parts.Item>
          ) : null}
          {kitLabel === '2D kit' && !needle ? (
            <parts.Item icon={Trees} onSelect={() => openSetDialog()} data-testid="add-kit2d-sets">
              Dress an area with a set…
            </parts.Item>
          ) : null}
          {kit.length ? <Label>{kitLabel}</Label> : null}
          {kit.map((r) => (
            <ObjectRowItem key={r.key} parts={parts} row={r} />
          ))}
          {!shown.length ? <p className="px-2 py-1.5 text-xs text-fg-subtle">Nothing called “{query.trim()}”.</p> : null}
          {!needle && !rows.some((r) => r.group === 'In this project') ? (
            <p className="max-w-56 px-2 pt-1 pb-1.5 text-xs leading-4 text-fg-subtle">Make your own: right-click any object, Save as reusable.</p>
          ) : null}
        </TypeToFind>
      </SubContent>
    </Sub>
  )
}

// --- type to find -------------------------------------------------------------------------------

/**
 * A search field at the top of a menu. Typing anywhere in the menu goes into
 * it (Radix's first-letter jump is replaced by a real search); Down moves into
 * the rows; Enter picks the first row; Esc clears, then closes.
 */
function TypeToFind({ query, onQuery, placeholder, autoFocus = true, children }: { query: string; onQuery: (q: string) => void; placeholder: string; autoFocus?: boolean; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!autoFocus) return
    const frame = requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [autoFocus])
  const rows = () => Array.from(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not([data-disabled])') ?? [])
  const onInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      rows()[0]?.focus()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      rows()[0]?.click()
    } else if (event.key === 'Escape' && query) {
      event.preventDefault()
      event.stopPropagation()
      onQuery('')
    } else if (event.key !== 'Escape' && event.key !== 'Tab' && !(event.key === 'ArrowLeft' && !query)) {
      // Letters, Backspace, Home/End... belong to the field, not to the menu's first-letter jump.
      event.stopPropagation()
    }
  }
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys in a submenu (portaled, but still a React child) belong to that submenu's own field.
    if (event.target === input.current || !box.current?.contains(event.target as Node)) return
    const typed = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== ' '
    if (typed || (event.key === 'Backspace' && query)) {
      event.preventDefault()
      event.stopPropagation()
      onQuery(typed ? query + event.key : query.slice(0, -1))
      input.current?.focus({ preventScroll: true })
    }
  }
  return (
    <div ref={box} role="none" onKeyDownCapture={onMenuKey}>
      <div className="px-1 pt-0.5 pb-1">
        <div className="flex h-7 items-center gap-1.5 rounded-md border border-line bg-raised px-2 focus-within:border-accent-line">
          <Search size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
          <input
            ref={input}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onInputKey}
            placeholder={placeholder}
            aria-label={placeholder}
            data-testid="add-search"
            spellCheck={false}
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-faint"
          />
        </div>
      </div>
      {children}
    </div>
  )
}

// --- rows ---------------------------------------------------------------------------------------

function ItemRow({ parts, entry, onPreset, where }: { parts: Parts; entry: AddItem; onPreset: (preset: EntityPreset) => void; where?: string }) {
  const { Item } = parts
  return (
    <Item icon={addItemIcon(entry.id)} onSelect={() => chooseAdd(entry.id, onPreset)} data-testid={entry.id === 'terrain' ? 'add-terrain' : `add-${entry.id}`}>
      {where ? (
        <span className="flex min-w-0 flex-1 items-center gap-3">
          <span className="truncate">{entry.label}</span>
          <span className="ml-auto shrink-0 text-xs text-fg-subtle">{where}</span>
        </span>
      ) : (
        entry.label
      )}
    </Item>
  )
}

function Groups({ groups, parts, onPreset, presetsOnly }: { groups: AddGroup[]; parts: Parts; onPreset: (preset: EntityPreset) => void; presetsOnly?: boolean }) {
  const { Label, Separator } = parts
  const shown = groups.map((group) => ({ ...group, items: group.items.filter((i) => !presetsOnly || i.preset) })).filter((g) => g.items.length)
  return (
    <>
      {shown.map((group, index) => (
        <Fragment key={group.label ?? group.items[0]!.id}>
          {index > 0 ? <Separator /> : null}
          {group.label ? <Label>{group.label}</Label> : null}
          {group.items.map((entry) => (
            <ItemRow key={entry.id} parts={parts} entry={entry} onPreset={onPreset} />
          ))}
        </Fragment>
      ))}
    </>
  )
}

function Entry({ entry, parts, onPreset, presetsOnly, objects }: { entry: AddEntry; parts: Parts; onPreset: (preset: EntityPreset) => void; presetsOnly?: boolean; objects: ObjectRow[] }) {
  const { Sub, SubTrigger, SubContent } = parts
  if (entry.kind === 'item') {
    if (presetsOnly && !entry.item.preset) return null
    return <ItemRow parts={parts} entry={entry.item} onPreset={onPreset} />
  }
  if (entry.id === 'objects') return presetsOnly ? null : <ObjectsSubmenu parts={parts} rows={objects} label={entry.label} />
  const has = (groups: AddGroup[]) => groups.some((g) => g.items.some((i) => !presetsOnly || i.preset))
  if (!has(entry.groups) && !(entry.nested && has(entry.nested.groups))) return null
  return (
    <Sub>
      <SubTrigger icon={SUBMENU_ICONS[entry.id]} data-testid={`add-${entry.id}`}>
        {entry.label}
      </SubTrigger>
      <SubContent className="min-w-48">
        <Groups groups={entry.groups} parts={parts} onPreset={onPreset} presetsOnly={presetsOnly} />
        {entry.nested && has(entry.nested.groups) ? (
          <>
            <parts.Separator />
            <Sub>
              <SubTrigger>{entry.nested.label}</SubTrigger>
              <SubContent className="min-w-48">
                <Groups groups={entry.nested.groups} parts={parts} onPreset={onPreset} presetsOnly={presetsOnly} />
              </SubContent>
            </Sub>
          </>
        ) : null}
      </SubContent>
    </Sub>
  )
}

function RecentRows({ parts, keys, kind, objects, onPreset }: { parts: Parts; keys: RecentKey[]; kind: SceneKind; objects: ObjectRow[]; onPreset: (preset: EntityPreset) => void }) {
  const { Label, Separator } = parts
  const items = new Map(allAddItems(kind).map((i) => [i.id as string, i]))
  return (
    <>
      <Label>Recent</Label>
      {keys.map((key) => {
        const object = objects.find((o) => o.key === key)
        if (object) return <ObjectRowItem key={key} parts={parts} row={object} />
        const entry = items.get(key)
        return entry ? <ItemRow key={key} parts={parts} entry={entry} onPreset={onPreset} /> : null
      })}
      <Separator />
    </>
  )
}

function Results({ parts, rows, onPreset, objects, kind }: { parts: Parts; rows: AddSearchRow[]; onPreset: (preset: EntityPreset) => void; objects: ObjectRow[]; kind: SceneKind }) {
  const items = new Map([...allAddItems(kind), ...addMenuLayout(kind).searchOnly].map((i) => [i.id as string, i]))
  if (!rows.length) return <p className="px-2 py-1.5 text-xs text-fg-subtle">Nothing to add by that name. Try another word, or ask the AI.</p>
  return (
    <>
      {rows.map((row) => {
        const object = objects.find((o) => o.key === row.key)
        if (object) return <ObjectRowItem key={row.key} parts={parts} row={object} />
        const entry = items.get(row.key)
        return entry ? <ItemRow key={row.key} parts={parts} entry={entry} onPreset={onPreset} where={row.where} /> : null
      })}
    </>
  )
}

/**
 * Rows of an Add menu for the open scene's kind. `presetsOnly` leaves out
 * the rows that open a dialog or place several things, and the search
 * (used by "Add child", which places the new object under the clicked one).
 */
export function AddMenuItems({ menu, onPreset, presetsOnly }: { menu: 'dropdown' | 'context'; onPreset: (preset: EntityPreset) => void; presetsOnly?: boolean }) {
  const kind = useSceneKind()
  const parts = menu === 'dropdown' ? DROPDOWN : CONTEXT
  const objects = useObjectRows()
  const recentKeys = useRecentKeys()
  const [query, setQuery] = useState('')
  const layout = addMenuLayout(kind)
  // 2D: reusable objects appear once the project has its own (the starter kit is made of 3D shapes).
  const ownObjects = objects.filter((o) => o.group === 'In this project')
  const entries: AddEntry[] =
    kind === '2d' && !layout.entries.some((e) => e.kind === 'submenu' && e.id === 'objects') ? [...layout.entries.slice(0, -1), { kind: 'submenu', id: 'objects', label: 'Reusable objects', groups: [] }, layout.entries.at(-1)!] : layout.entries
  void ownObjects
  const menuObjects = objects
  const exists = (path: string) => menuObjects.some((o) => o.path === path)
  const recent = presetsOnly ? [] : recentFor(kind, recentKeys, exists)
  const searchRows = useMemo(() => menuObjects.map((o): AddSearchRow => ({ key: o.key, label: o.name, where: `Reusable objects, ${o.group}`, keywords: o.keywords })), [menuObjects])
  const results = query.trim() ? searchAdd(kind, query, searchRows) : null

  const body = results ? (
    <Results parts={parts} rows={results} onPreset={onPreset} objects={menuObjects} kind={kind} />
  ) : (
    <>
      {recent.length ? <RecentRows parts={parts} keys={recent} kind={kind} objects={menuObjects} onPreset={onPreset} /> : null}
      {entries.map((entry) => (
        <Entry key={entry.kind === 'item' ? entry.item.id : entry.id} entry={entry} parts={parts} onPreset={onPreset} presetsOnly={presetsOnly} objects={menuObjects} />
      ))}
    </>
  )
  if (presetsOnly) return body
  return (
    <TypeToFind query={query} onQuery={setQuery} placeholder="Find anything to add">
      <div className={cn(results && 'min-w-64')}>{body}</div>
    </TypeToFind>
  )
}

