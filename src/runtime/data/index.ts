/**
 * The game's side of game data (BUILD-PLAN 4k; docs/design/2026-12-10-game-data.md):
 * `game.data` (the project's tables) and `game.inventories` (its inventory
 * kinds as the player and others hold them).
 *
 * - Tables and kinds are read before game code runs (`load`), so every read
 *   is immediate. The editor sends a table or kind again when it changes
 *   (`set-data`): rows read after that see the new values, listeners hear it,
 *   and what equipped things add to a character is worked out again.
 * - Values game code changes (`game.data.set`) and what inventories hold are
 *   the run's state: saved with the game's progress (gameplay/progress.ts),
 *   put back by Continue and by starting a level over, cleared by a new game.
 */
import {
  coerceValue,
  fullRow,
  inventoryHolds,
  isDataPath,
  isInventoryPath,
  dataIdOf,
  parseDataTable,
  parseInventory,
  readDataTable,
  readInventory,
  rowPicture,
  rowTitle,
  slotTakes,
  splitItemRef,
  type DataTable,
  type InventoryKind,
} from '@shared/game-data/format'
import type { Entity } from '../api'
import type { DataChange, DataRow, DataTableInfo, GameData, Inventories, ItemInventory, InventoryEvent, InventoryPlace, ItemRef, ItemStack, RowOf } from './types'

export type { DataChange, DataRow, DataTableInfo, GameData, Inventories, ItemInventory, InventoryEvent, InventoryPlace, ItemRef, ItemStack } from './types'

/** What a stack is in a save: "table/id" and how many. */
export interface SavedStack {
  item: string
  count: number
}
export interface SavedInventory {
  kind: string
  owner: string
  spaces: (SavedStack | null)[]
  slots: Record<string, SavedStack>
}
/** The run's game data state, as a save keeps it. */
export interface SavedGameData {
  inventories: SavedInventory[]
  /** Values game code set: "table/id" → field → value. */
  values: Record<string, Record<string, unknown>>
}

export interface GameDataHost {
  warn(message: string): void
  /** The object an inventory's owner names ("player": the player), for stats that change behavior settings. */
  owner(name: string): Entity | null
  /** A behavior's settings on an object as they are now (null: it has no such behavior). */
  params(entity: Entity, behavior: string): Record<string, unknown> | null
  /** Changes a behavior's settings on an object (all of them, as stored). */
  setParams(entity: Entity, behavior: string, params: Record<string, unknown>): boolean
  /** Stored settings of a behavior on an object (what the scene file says). */
  storedParams(entity: Entity, behavior: string): Record<string, unknown>
  /**
   * Gear: what an owner has in slots that show on a character (slot -> item "table/id" and the slot's
   * `shows`), for its object to wear (runtime/gear.ts). Called when it changes, and with {} to take all off.
   */
  dress?(entity: Entity, worn: Record<string, { item: string; hint: string }>): void
}

const registry = new WeakMap<object, GameDataImpl>()

/** The game data of a game (the runtime and the test harness attach it). */
export function gameDataOf(game: object): GameDataImpl | null {
  return registry.get(game) ?? null
}

/** Gives a game its data (once). */
export function attachGameData(game: object, host: GameDataHost): GameDataImpl {
  const impl = new GameDataImpl(host)
  registry.set(game, impl)
  return impl
}

const norm = (s: string) => s.trim().toLowerCase()

interface TableEntry {
  table: DataTable
  /** Full rows by id (defaults filled in, values game code set laid over), made when first read. */
  rows: Map<string, DataRow> | null
  list: DataRow[] | null
}

export class GameDataImpl implements GameData {
  private readonly entries = new Map<string, TableEntry>()
  readonly kinds = new Map<string, InventoryKind>()
  /** Values game code set: table → id → field → value. */
  private values = new Map<string, Map<string, Record<string, unknown>>>()
  private readonly listeners = new Map<string, Set<(change: DataChange) => void>>()
  readonly inventories: InventoriesImpl
  /** Files the editor sent (newer than what a load still in flight reads). */
  private readonly fromEditor = new Set<string>()

  constructor(readonly host: GameDataHost) {
    this.inventories = new InventoriesImpl(this)
  }

  // --- reading the files ---------------------------------------------------------------

  /** Reads the project's data files (paths from the build). */
  async load(paths: readonly string[], read: (path: string) => Promise<string | null>): Promise<void> {
    await Promise.all(paths.map(async (path) => {
      const text = await read(path).catch(() => null)
      if (text !== null && !this.fromEditor.has(path)) this.useText(path, text)
    }))
  }

  /** One file's text (a table or an inventory kind). */
  useText(path: string, text: string): void {
    const id = dataIdOf(path)
    if (isDataPath(path)) {
      const r = parseDataTable(text)
      if (!r.ok) this.host.warn(`${path} can't be used: ${r.error}`)
      else this.setTable(id, r.table)
    } else if (isInventoryPath(path)) {
      const r = parseInventory(text)
      if (!r.ok) this.host.warn(`${path} can't be used: ${r.error}`)
      else this.setKind(id, r.inventory)
    }
  }

  /** The editor sent a table or kind (`doc` null: its file is gone). */
  fromHost(path: string, doc: unknown): void {
    const id = dataIdOf(path)
    this.fromEditor.add(path)
    if (isDataPath(path)) {
      if (doc === null) this.removeTable(id)
      else {
        const r = readDataTable(doc)
        if (r.ok) this.setTable(id, r.table)
      }
    } else if (isInventoryPath(path)) {
      if (doc === null) {
        this.kinds.delete(id)
        this.inventories.kindChanged(id)
      } else {
        const r = readInventory(doc)
        if (r.ok) this.setKind(id, r.inventory)
      }
    }
  }

  setTable(id: string, table: DataTable): void {
    this.entries.set(id, { table, rows: null, list: null })
    this.emit({ table: id })
  }

  private removeTable(id: string): void {
    if (!this.entries.delete(id)) return
    this.emit({ table: id })
  }

  setKind(id: string, kind: InventoryKind): void {
    this.kinds.set(id, kind)
    this.inventories.kindChanged(id)
  }

  /** A table as read from its file. */
  raw(id: string): DataTable | null {
    return this.entries.get(id)?.table ?? null
  }

  // --- the API ------------------------------------------------------------------------------

  get tables(): readonly string[] {
    return [...this.entries.keys()]
  }

  table(id: string): DataTableInfo | null {
    const e = this.entries.get(id)
    if (!e) return null
    return {
      id,
      name: e.table.name,
      stack: e.table.stack ?? 99,
      fields: e.table.fields.map((f) => ({
        key: f.key,
        label: f.label || f.key,
        type: f.type,
        ...(f.type === 'number' ? { min: f.min, max: f.max, unit: f.unit } : {}),
        ...(f.type === 'choice' ? { options: [...f.options] } : {}),
        ...(f.type === 'link' ? { table: f.table } : {}),
      })),
    }
  }

  private build(id: string): TableEntry | null {
    const e = this.entries.get(id)
    if (!e) return null
    if (!e.rows) {
      const set = this.values.get(id)
      e.rows = new Map()
      e.list = []
      for (const r of e.table.rows) {
        const own = set?.get(r.id)
        const row = Object.freeze(fullRow(e.table, own ? { ...r, ...own } : r))
        e.rows.set(r.id, row)
        e.list.push(row)
      }
    }
    return e
  }

  /** Every row of a table (full, frozen). */
  rowsOf(table: string): readonly DataRow[] {
    return this.build(table)?.list ?? []
  }

  /** One row (ids match in any case), or null. */
  rowOf(table: string, id: string): DataRow | null {
    const e = this.build(table)
    if (!e || typeof id !== 'string') return null
    return e.rows!.get(id) ?? e.list!.find((r) => r.id.toLowerCase() === id.toLowerCase()) ?? null
  }

  rows<T extends string>(table: T): readonly RowOf<T>[] {
    return this.rowsOf(table) as unknown as readonly RowOf<T>[]
  }

  get<T extends string>(table: T, id: string): RowOf<T> | null {
    return this.rowOf(table, id) as unknown as RowOf<T> | null
  }

  find<T extends string>(table: T, test: (row: RowOf<T>) => boolean): RowOf<T> | null {
    for (const r of this.rows(table)) {
      try {
        if (test(r)) return r
      } catch (error) {
        this.host.warn(`game.data.find("${table}"): ${error instanceof Error ? error.message : String(error)}`)
        return null
      }
    }
    return null
  }

  where<T extends string>(table: T, field: string, value: unknown): RowOf<T>[] {
    return this.rows(table).filter((r) => {
      const v = (r as DataRow)[field]
      return Array.isArray(v) ? v.includes(value) : v === value
    })
  }

  follow(row: DataRow | null | undefined, field: string, table?: string): DataRow | null {
    if (!row) return null
    const from = table ?? this.tableOf(row)
    const spec = this.entries.get(from)?.table.fields.find((f) => f.key === field)
    let target = spec?.type === 'link' ? spec.table : spec?.type === 'list' && spec.of?.type === 'link' ? spec.of.table : ''
    const v = row[field]
    const id = Array.isArray(v) ? v[0] : v
    if (typeof id !== 'string' || !id) return null
    if (!target) target = splitItemRef(id).table
    return target ? this.rowOf(target, splitItemRef(id).id) : this.item(id)
  }

  item(ref: string): DataRow | null {
    const r = this.resolve(ref)
    return r ? this.rowOf(r.table, r.id) : null
  }

  /** "table/id" or an id → the table and row id (null: no such row). `prefer`: tables to look in first. */
  resolve(ref: ItemRef, prefer: readonly string[] = []): { table: string; id: string } | null {
    if (ref && typeof ref === 'object') {
      const table = this.tableOf(ref)
      return table ? { table, id: ref.id } : null
    }
    const { table, id } = splitItemRef(String(ref ?? ''))
    if (!id) return null
    if (table) {
      const row = this.rowOf(table, id)
      return row ? { table, id: row.id } : null
    }
    for (const t of [...prefer, ...this.entries.keys()]) {
      const row = this.rowOf(t, id)
      if (row) return { table: t, id: row.id }
    }
    // By name ("Potion"), as people write it.
    for (const t of [...prefer, ...this.entries.keys()]) {
      const e = this.entries.get(t)
      const hit = e?.table.rows.find((r) => norm(rowTitle(e.table, r)) === norm(id))
      if (hit) return { table: t, id: hit.id }
    }
    return null
  }

  tableOf(row: DataRow): string {
    for (const [id] of this.entries) {
      const e = this.build(id)
      if (e?.rows?.get(row.id) === row) return id
    }
    for (const [id, e] of this.entries) if (e.table.rows.some((r) => r.id === row.id)) return id
    return ''
  }

  nameOf(row: DataRow | string | null | undefined): string {
    const r = typeof row === 'string' ? this.item(row) : row
    if (!r) return typeof row === 'string' ? splitItemRef(row).id : ''
    const t = this.raw(this.tableOf(r))
    return t ? rowTitle(t, r) : r.id
  }

  pictureOf(row: DataRow | string | null | undefined): string {
    const r = typeof row === 'string' ? this.item(row) : row
    if (!r) return ''
    const t = this.raw(this.tableOf(r))
    return t ? rowPicture(t, r) : ''
  }

  set(table: string, id: string, field: string, value: unknown): void {
    const e = this.entries.get(table)
    const f = e?.table.fields.find((x) => x.key === field)
    const row = e?.table.rows.find((r) => r.id === id)
    if (!e || !f || !row) {
      this.host.warn(`game.data.set("${table}", "${id}", "${field}"): ${!e ? `there is no table "${table}"` : !row ? `"${table}" has no row "${id}"` : `"${table}" has no field "${field}"`}`)
      return
    }
    const v = coerceValue(f, value).value
    let rows = this.values.get(table)
    if (!rows) this.values.set(table, (rows = new Map()))
    rows.set(id, { ...rows.get(id), [field]: v })
    e.rows = null
    e.list = null
    this.emit({ table, id, field })
  }

  reset(table?: string): void {
    const tables = table ? [table] : [...this.values.keys()]
    for (const t of tables) {
      if (!this.values.delete(t)) continue
      const e = this.entries.get(t)
      if (e) {
        e.rows = null
        e.list = null
      }
      this.emit({ table: t })
    }
  }

  on(table: string, fn: (change: DataChange) => void): () => void {
    let set = this.listeners.get(table)
    if (!set) this.listeners.set(table, (set = new Set()))
    set.add(fn)
    return () => set!.delete(fn)
  }

  private emit(change: DataChange): void {
    const e = this.entries.get(change.table)
    if (e && !change.id) {
      e.rows = null
      e.list = null
    }
    for (const fn of [...(this.listeners.get(change.table) ?? []), ...(this.listeners.get('*') ?? [])]) {
      try {
        fn(change)
      } catch (error) {
        this.host.warn(`A game.data.on listener failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    this.inventories.dataChanged()
  }

  // --- the run's state ------------------------------------------------------------------

  /** What a save keeps. */
  snapshot(): SavedGameData {
    const values: SavedGameData['values'] = {}
    for (const [t, rows] of this.values) for (const [id, v] of rows) values[`${t}/${id}`] = { ...v }
    return { inventories: this.inventories.snapshot(), values }
  }

  /** Puts a saved state back (null: a new run: nothing set, inventories as they start). */
  restore(saved: SavedGameData | null): void {
    const tables = new Set([...this.values.keys()])
    this.values = new Map()
    for (const [ref, v] of Object.entries(saved?.values ?? {})) {
      const { table, id } = splitItemRef(ref)
      if (!table || !id || !v || typeof v !== 'object') continue
      let rows = this.values.get(table)
      if (!rows) this.values.set(table, (rows = new Map()))
      rows.set(id, { ...v })
      tables.add(table)
    }
    for (const t of tables) {
      const e = this.entries.get(t)
      if (e) {
        e.rows = null
        e.list = null
      }
    }
    this.inventories.restore(saved?.inventories ?? null)
    for (const t of tables) this.emit({ table: t })
  }

  /** The running scene was built: what equipped things add is put on the new objects. */
  sceneBuilt(): void {
    this.inventories.sceneBuilt()
  }

  /** How many the player holds of a thing named `name` (an id or a row's name), in all their inventories. */
  heldByPlayer(name: string): number {
    return this.inventories.heldBy('player', name)
  }

  /** Takes `count` of a thing named `name` from the player's inventories (as many as there are). Returns how many. */
  takeFromPlayer(name: string, count: number): number {
    return this.inventories.takeFrom('player', name, count)
  }
}

// --- inventories ------------------------------------------------------------------------------------

interface Cell {
  table: string
  id: string
  count: number
}

const key = (kind: string, owner: string) => `${kind}\u0001${owner}`

export class InventoriesImpl implements Inventories {
  private readonly boxes = new Map<string, InventoryImpl>()
  /** Settings this changed on objects: what they were before (the base) and what was put. */
  private readonly applied = new Map<string, { entity: Entity; behavior: string; param: string; base: number; put: number }>()
  private applying = false

  constructor(readonly data: GameDataImpl) {}

  get kinds(): readonly string[] {
    return [...this.data.kinds.keys()]
  }

  kind(id: string): InventoryKind | null {
    return this.data.kinds.get(id) ?? null
  }

  get(kind: string, owner = 'player'): ItemInventory {
    const k = key(String(kind ?? ''), String(owner ?? 'player') || 'player')
    let box = this.boxes.get(k)
    if (!box) {
      if (!this.data.kinds.has(kind)) this.data.host.warn(`game.inventories.get("${kind}"): there is no inventory "${kind}" (data/${kind}.inventory.json); it holds nothing until there is${this.kinds.length ? ` (there are: ${this.kinds.join(', ')})` : ''}.`)
      box = new InventoryImpl(this, kind, owner || 'player')
      this.boxes.set(k, box)
      box.fillStart()
    }
    return box
  }

  all(): ItemInventory[] {
    return [...this.boxes.values()]
  }

  /** A Play check must not turn a missing row into zero, create a saved bag or equip starting items. */
  inspectCount(kind: string, item: string, owner = 'player'): number | undefined {
    if (!this.kind(kind) || !this.data.resolve(item)) return undefined
    const box = this.boxes.get(key(kind, owner))
    if (box) return box.count(item)
    const preview = new InventoryImpl(this, kind, owner, true)
    preview.fillStart()
    return preview.count(item)
  }

  placeFor(item: ItemRef, owner = 'player'): string {
    const r = this.data.resolve(item)
    if (!r) return ''
    for (const kind of this.kinds) {
      const k = this.data.kinds.get(kind)!
      if (k.spaces <= 0 && !k.grows) continue
      if (!inventoryHolds(k, r.table)) continue
      const box = this.get(kind, owner) as InventoryImpl
      if (box.room(r.table, r.id) > 0) return kind
    }
    return ''
  }

  /** How many of `name` an owner holds in all their inventories. */
  heldBy(owner: string, name: string): number {
    const n = norm(name)
    if (!n) return 0
    let total = 0
    for (const box of this.boxes.values()) if (box.owner === owner) total += box.countNamed(n)
    return total
  }

  takeFrom(owner: string, name: string, count: number): number {
    const n = norm(name)
    let left = count
    for (const box of this.boxes.values()) {
      if (left <= 0) break
      if (box.owner === owner) left -= box.removeNamed(n, left)
    }
    return count - left
  }

  /** A kind's file changed: its inventories follow (spaces, slots, stats). */
  kindChanged(id: string): void {
    for (const box of this.boxes.values()) if (box.kind === id) box.fit()
    this.reapply()
  }

  dataChanged(): void {
    this.reapply()
  }

  snapshot(): SavedInventory[] {
    return [...this.boxes.values()].map((b) => b.save())
  }

  restore(saved: readonly SavedInventory[] | null): void {
    // Settings put on objects go back to their own values first.
    this.unapplyAll()
    this.boxes.clear()
    for (const s of saved ?? []) {
      if (!s || typeof s.kind !== 'string' || typeof s.owner !== 'string') continue
      const box = new InventoryImpl(this, s.kind, s.owner)
      box.load(s)
      this.boxes.set(key(s.kind, s.owner), box)
    }
    for (const box of this.boxes.values()) box.emit({ type: 'clear' })
    // Not put onto objects here: a restore comes as a scene starts (Continue, Restart level, a new game), and
    // the scene's own objects get it once built (sceneBuilt). Looking for the player now would find none.
  }

  sceneBuilt(): void {
    // The objects are new: nothing of this is on them yet.
    this.applied.clear()
    this.dressed.clear()
    this.reapply()
  }

  /** What each owner's object was last dressed in (owner -> the object and its worn things as text). */
  private readonly dressed = new Map<string, { entity: Entity; text: string }>()

  /** Puts what owners have in slots that show onto their objects (gear on characters). */
  redress(): void {
    const dress = this.data.host.dress
    if (!dress) return
    const byOwner = new Map<string, Record<string, { item: string; hint: string }>>()
    for (const box of this.boxes.values()) {
      const kind = this.data.kinds.get(box.kind)
      if (!kind) continue
      const slots = box.slots
      for (const slot of kind.slots) {
        const hint = slot.shows?.trim()
        const stack = slots[slot.id]
        if (!hint || !stack) continue
        const worn = byOwner.get(box.owner) ?? {}
        worn[slot.id] = { item: stack.item, hint }
        byOwner.set(box.owner, worn)
      }
    }
    for (const owner of new Set([...byOwner.keys(), ...this.dressed.keys()])) {
      const entity = this.data.host.owner(owner)
      const worn = byOwner.get(owner) ?? {}
      const text = JSON.stringify(worn)
      const was = this.dressed.get(owner)
      if (!entity || entity.destroyed) {
        this.dressed.delete(owner)
        continue
      }
      if (was && was.entity === entity && was.text === text) continue
      if (was && was.entity !== entity && !was.entity.destroyed) dress(was.entity, {})
      dress(entity, worn)
      if (Object.keys(worn).length) this.dressed.set(owner, { entity, text })
      else this.dressed.delete(owner)
    }
  }

  private unapplyAll(): void {
    for (const a of this.applied.values()) {
      if (a.entity.destroyed) continue
      const stored = this.data.host.storedParams(a.entity, a.behavior)
      if (stored[a.param] === a.put) this.data.host.setParams(a.entity, a.behavior, { ...stored, [a.param]: a.base })
    }
    this.applied.clear()
  }

  /** Puts what equipped things add onto the owners' behavior settings (stat rules with `changes`). */
  reapply(): void {
    if (this.applying) return
    this.applying = true
    try {
      this.redress()
      const wanted = new Map<string, { entity: Entity; behavior: string; param: string; value: (base: number) => number }>()
      for (const box of this.boxes.values()) {
        const kind = this.data.kinds.get(box.kind)
        if (!kind?.stats.some((s) => s.changes)) continue
        const entity = this.data.host.owner(box.owner)
        if (!entity || entity.destroyed) continue
        for (const rule of kind.stats) {
          if (!rule.changes) continue
          const k = `${entity.id}\u0001${rule.changes.behavior}\u0001${rule.changes.param}`
          const prev = wanted.get(k)
          const field = rule.field
          wanted.set(k, { entity, behavior: rule.changes.behavior, param: rule.changes.param, value: (base) => box.stat(field, prev ? prev.value(base) : base) })
        }
      }
      // Settings no rule changes any more go back.
      for (const [k, a] of this.applied) {
        if (wanted.has(k)) continue
        this.applied.delete(k)
        if (a.entity.destroyed) continue
        const stored = this.data.host.storedParams(a.entity, a.behavior)
        const now = this.data.host.params(a.entity, a.behavior)?.[a.param]
        if (now === a.put) this.data.host.setParams(a.entity, a.behavior, { ...stored, [a.param]: a.base })
      }
      for (const [k, w] of wanted) {
        const resolved = this.data.host.params(w.entity, w.behavior)
        if (!resolved || typeof resolved[w.param] !== 'number') continue
        const now = resolved[w.param] as number
        const was = this.applied.get(k)
        // Changed by someone else since (the editor, game code): that is the new base.
        const base = was && now === was.put ? was.base : now
        const put = Math.round(w.value(base) * 1000) / 1000
        this.applied.set(k, { entity: w.entity, behavior: w.behavior, param: w.param, base, put })
        if (put !== now) this.data.host.setParams(w.entity, w.behavior, { ...this.data.host.storedParams(w.entity, w.behavior), [w.param]: put })
      }
    } finally {
      this.applying = false
    }
  }
}

class InventoryImpl implements ItemInventory {
  private cells: (Cell | null)[] = []
  private slotCells = new Map<string, Cell>()
  private readonly listeners = new Set<(event: InventoryEvent) => void>()

  constructor(private readonly all: InventoriesImpl, readonly kind: string, readonly owner: string, private readonly preview = false) {
    this.fit()
  }

  private get data(): GameDataImpl {
    return this.all.data
  }

  private get def(): InventoryKind | null {
    return this.all.kind(this.kind)
  }

  /** Spaces as many as the kind says (more while things are in the extra ones). */
  fit(): void {
    const want = this.def?.spaces ?? 0
    let last = this.cells.length - 1
    while (last >= 0 && !this.cells[last]) last--
    const length = Math.max(want, last + 1)
    if (this.cells.length > length) this.cells.length = length
    while (this.cells.length < length) this.cells.push(null)
  }

  fillStart(): void {
    const def = this.def
    if (!def) return
    for (const s of def.start) {
      const added = this.add(s.item, s.count ?? 1, s.slot ? { slot: s.slot } : undefined)
      if (!added && !this.preview) this.data.host.warn(`${this.kind}: "${s.item}" it starts with is not a row of game data, or doesn't fit.`)
    }
  }

  // --- reading -------------------------------------------------------------------------------

  private stack(c: Cell | null): ItemStack | null {
    if (!c) return null
    const table = this.data.raw(c.table)
    const row = this.data.rowOf(c.table, c.id)
    return {
      item: `${c.table}/${c.id}`,
      table: c.table,
      id: c.id,
      row,
      count: c.count,
      name: table && row ? rowTitle(table, row) : c.id,
      picture: table && row ? rowPicture(table, row) : '',
    }
  }

  get spaces(): readonly (ItemStack | null)[] {
    return this.cells.map((c) => this.stack(c))
  }

  get slots(): Readonly<Record<string, ItemStack | null>> {
    const out: Record<string, ItemStack | null> = {}
    for (const s of this.def?.slots ?? []) out[s.id] = this.stack(this.slotCells.get(s.id) ?? null)
    return out
  }

  items(): ItemStack[] {
    return [...this.cells.filter((c): c is Cell => !!c), ...[...this.slotCells.values()]].map((c) => this.stack(c)!)
  }

  private ref(item: ItemRef): { table: string; id: string } | null {
    return this.data.resolve(item, this.def?.holds ?? [])
  }

  count(item: ItemRef): number {
    const r = this.ref(item)
    if (!r) return 0
    let n = 0
    for (const c of [...this.cells, ...this.slotCells.values()]) if (c && c.table === r.table && c.id === r.id) n += c.count
    return n
  }

  has(item: ItemRef, count = 1): boolean {
    return this.count(item) >= count
  }

  /** How many of `name` (an id or a row's name, lower case) it holds. */
  countNamed(n: string): number {
    let total = 0
    for (const c of [...this.cells, ...this.slotCells.values()]) if (c && this.named(c, n)) total += c.count
    return total
  }

  removeNamed(n: string, count: number): number {
    const hit = [...this.cells, ...this.slotCells.values()].find((c) => c && this.named(c, n))
    return hit ? this.remove(`${hit.table}/${hit.id}`, count) : 0
  }

  private named(c: Cell, n: string): boolean {
    if (c.id.toLowerCase() === n || `${c.table}/${c.id}`.toLowerCase() === n) return true
    const table = this.data.raw(c.table)
    const row = table?.rows.find((r) => r.id === c.id)
    return !!table && !!row && norm(rowTitle(table, row)) === n
  }

  private stackSize(table: string, id: string): number {
    const row = this.data.rowOf(table, id)
    const own = row && typeof row.stack === 'number' && row.stack >= 1 ? row.stack : null
    return Math.max(1, Math.round(own ?? this.data.raw(table)?.stack ?? 99))
  }

  /** How many more of a row fit in its spaces. */
  room(table: string, id: string): number {
    const def = this.def
    if (!def || !inventoryHolds(def, table)) return 0
    const size = this.stackSize(table, id)
    let room = 0
    for (const c of this.cells) room += !c ? size : c.table === table && c.id === id ? Math.max(0, size - c.count) : 0
    return def.grows ? Number.MAX_SAFE_INTEGER : room
  }

  private row(table: string, id: string): Record<string, unknown> | null {
    return this.data.rowOf(table, id)
  }

  fits(item: ItemRef, slot: string): boolean {
    const r = this.ref(item)
    const s = this.def?.slots.find((x) => x.id === slot)
    return !!r && !!s && slotTakes(s, r.table, this.row(r.table, r.id))
  }

  get stats(): Readonly<Record<string, number>> {
    const out: Record<string, number> = {}
    for (const rule of this.def?.stats ?? []) out[rule.field] = this.total(rule.field, rule.how)
    return out
  }

  private total(field: string, how: string): number {
    let total = how === 'highest' ? Number.NEGATIVE_INFINITY : 0
    let any = false
    for (const c of this.slotCells.values()) {
      const v = (this.row(c.table, c.id) as Record<string, unknown> | null)?.[field]
      if (typeof v !== 'number' || !Number.isFinite(v)) continue
      any = true
      total = how === 'highest' ? Math.max(total, v) : total + v
    }
    return any ? total : 0
  }

  stat(field: string, base = 0): number {
    const rule = this.def?.stats.find((s) => s.field === field)
    const how = rule?.how ?? 'add'
    const total = this.total(field, how)
    if (how === 'percent') return base * (1 + total / 100)
    if (how === 'highest') return Math.max(base, total)
    return base + total
  }

  // --- changing ----------------------------------------------------------------------------

  add(item: ItemRef, count = 1, options: { slot?: string } = {}): number {
    const def = this.def
    const r = this.ref(item)
    const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0))
    if (!def || !r || !n) return 0
    if (options.slot) {
      const slot = def.slots.find((s) => s.id === options.slot)
      if (!slot || this.slotCells.has(slot.id) || !slotTakes(slot, r.table, this.row(r.table, r.id))) return 0
      this.slotCells.set(slot.id, { table: r.table, id: r.id, count: 1 })
      this.changed({ type: 'equip', item: `${r.table}/${r.id}`, count: 1, slot: slot.id })
      return 1
    }
    if (!inventoryHolds(def, r.table)) return 0
    const size = this.stackSize(r.table, r.id)
    let left = n
    for (const c of this.cells) {
      if (left <= 0) break
      if (c && c.table === r.table && c.id === r.id && c.count < size) {
        const put = Math.min(left, size - c.count)
        c.count += put
        left -= put
      }
    }
    for (let i = 0; left > 0; i++) {
      if (i >= this.cells.length) {
        if (!def.grows) break
        this.cells.push(null)
      }
      if (!this.cells[i]) {
        const put = Math.min(left, size)
        this.cells[i] = { table: r.table, id: r.id, count: put }
        left -= put
      }
    }
    const added = n - left
    if (added) this.changed({ type: 'add', item: `${r.table}/${r.id}`, count: added })
    return added
  }

  remove(item: ItemRef, count = 1): number {
    const r = this.ref(item)
    let left = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0))
    if (!r || !left) return 0
    const want = left
    for (let i = this.cells.length - 1; i >= 0 && left > 0; i--) {
      const c = this.cells[i]
      if (!c || c.table !== r.table || c.id !== r.id) continue
      const take = Math.min(left, c.count)
      c.count -= take
      left -= take
      if (c.count <= 0) this.cells[i] = null
    }
    for (const [slot, c] of [...this.slotCells]) {
      if (left <= 0) break
      if (c.table !== r.table || c.id !== r.id) continue
      this.slotCells.delete(slot)
      left -= c.count
    }
    const removed = want - Math.max(0, left)
    if (removed) {
      this.fit()
      this.changed({ type: 'remove', item: `${r.table}/${r.id}`, count: removed })
    }
    return removed
  }

  take(item: ItemRef, count = 1): boolean {
    if (!this.has(item, count)) return false
    this.remove(item, count)
    return true
  }

  private at(place: InventoryPlace): Cell | null {
    return typeof place === 'number' ? (this.cells[place] ?? null) : (this.slotCells.get(place) ?? null)
  }

  private put(place: InventoryPlace, c: Cell | null): void {
    if (typeof place === 'number') {
      while (this.cells.length <= place) this.cells.push(null)
      this.cells[place] = c
    } else if (c) this.slotCells.set(place, c)
    else this.slotCells.delete(place)
  }

  private placeOk(place: InventoryPlace, c: Cell | null): boolean {
    const def = this.def
    if (!def) return false
    if (typeof place === 'number') {
      if (!Number.isInteger(place) || place < 0 || (place >= this.cells.length && !def.grows)) return false
      return !c || inventoryHolds(def, c.table)
    }
    const slot = def.slots.find((s) => s.id === place)
    return !!slot && (!c || (c.count === 1 && slotTakes(slot, c.table, this.row(c.table, c.id))))
  }

  move(from: InventoryPlace, to: InventoryPlace, into?: ItemInventory): boolean {
    const target = (into as InventoryImpl | undefined) ?? this
    const a = this.at(from)
    if (!a || (target === this && from === to)) return false
    const b = target.at(to)
    // The same thing: stack as much as fits.
    if (b && b.table === a.table && b.id === a.id && typeof to === 'number') {
      const size = this.stackSize(a.table, a.id)
      const put = Math.min(a.count, size - b.count)
      if (put <= 0) return false
      b.count += put
      a.count -= put
      if (a.count <= 0) this.put(from, null)
      this.fit()
      this.changed({ type: 'move', item: `${a.table}/${a.id}`, count: put, place: to })
      if (target !== this) target.changed({ type: 'add', item: `${a.table}/${a.id}`, count: put })
      return true
    }
    // A stack into a slot: one of it goes in.
    if (typeof to === 'string' && a.count > 1) {
      if (b || !target.placeOk(to, { ...a, count: 1 })) return false
      a.count -= 1
      target.put(to, { ...a, count: 1 })
      this.changed({ type: 'equip', item: `${a.table}/${a.id}`, count: 1, slot: to })
      if (target !== this) target.changed({ type: 'equip', item: `${a.table}/${a.id}`, count: 1, slot: to })
      return true
    }
    if (!target.placeOk(to, a) || !this.placeOk(from, b)) return false
    target.put(to, a)
    this.put(from, b)
    this.fit()
    target.fit()
    const type = typeof to === 'string' ? 'equip' : typeof from === 'string' ? 'unequip' : 'move'
    const slot = typeof to === 'string' ? to : typeof from === 'string' ? from : undefined
    this.changed({ type, item: `${a.table}/${a.id}`, count: a.count, ...(slot ? { slot } : {}), place: to })
    if (target !== this) target.changed({ type, item: `${a.table}/${a.id}`, count: a.count, ...(slot ? { slot } : {}) })
    return true
  }

  /** Where things taken off go: the kind's bag (same owner), else this. */
  private bag(): InventoryImpl {
    const id = this.def?.bag
    return id && id !== this.kind && this.all.kind(id) ? (this.all.get(id, this.owner) as InventoryImpl) : this
  }

  equip(item: ItemRef | number, slot?: string): boolean {
    const def = this.def
    if (!def?.slots.length) return false
    // Where it is now: a space here, or in the bag.
    let from: { box: InventoryImpl; place: number } | null = null
    const bag = this.bag()
    if (typeof item === 'number') {
      if (this.cells[item]) from = { box: this, place: item }
    } else {
      const r = this.ref(item)
      if (!r) return false
      for (const box of bag === this ? [this] : [this, bag]) {
        const i = box.cells.findIndex((c) => c && c.table === r.table && c.id === r.id)
        if (i >= 0) {
          from = { box, place: i }
          break
        }
      }
      if (!from) return false
    }
    if (!from) return false
    const c = from.box.cells[from.place]!
    const fitting = def.slots.filter((s) => slotTakes(s, c.table, this.row(c.table, c.id)))
    const target = slot ? fitting.find((s) => s.id === slot) : (fitting.find((s) => !this.slotCells.has(s.id)) ?? fitting[0])
    if (!target) return false
    const old = this.slotCells.get(target.id) ?? null
    // What was there goes back where the new one came from (or anywhere in the bag).
    if (old) {
      if (c.count === 1) {
        this.slotCells.set(target.id, { ...c, count: 1 })
        from.box.cells[from.place] = old
      } else {
        if (bag.room(old.table, old.id) < 1) return false
        c.count -= 1
        this.slotCells.set(target.id, { ...c, count: 1 })
        bag.add(`${old.table}/${old.id}`, 1)
      }
    } else {
      this.slotCells.set(target.id, { ...c, count: 1 })
      c.count -= 1
      if (c.count <= 0) from.box.cells[from.place] = null
    }
    from.box.fit()
    if (from.box !== this) from.box.changed({ type: 'remove', item: `${c.table}/${c.id}`, count: 1 })
    this.changed({ type: 'equip', item: `${c.table}/${c.id}`, count: 1, slot: target.id })
    return true
  }

  unequip(slot: string): boolean {
    const c = this.slotCells.get(slot)
    if (!c) return false
    const bag = this.bag()
    if (bag.room(c.table, c.id) < c.count) return false
    this.slotCells.delete(slot)
    bag.add(`${c.table}/${c.id}`, c.count)
    this.changed({ type: 'unequip', item: `${c.table}/${c.id}`, count: c.count, slot })
    return true
  }

  use(place: InventoryPlace): boolean {
    const c = this.at(place)
    if (!c) return false
    this.changed({ type: 'use', item: `${c.table}/${c.id}`, count: 1, place, ...(typeof place === 'string' ? { slot: place } : {}) })
    return true
  }

  clear(): void {
    this.cells = []
    this.slotCells.clear()
    this.fit()
    this.changed({ type: 'clear' })
  }

  on(fn: (event: InventoryEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  emit(event: InventoryEvent): void {
    for (const fn of [...this.listeners]) {
      try {
        fn(event)
      } catch (error) {
        this.data.host.warn(`An inventory listener (${this.kind}) failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  changed(event: InventoryEvent): void {
    if (this.preview) return
    this.emit(event)
    if (event.type !== 'use') this.all.reapply()
  }

  // --- saves ----------------------------------------------------------------------------------

  save(): SavedInventory {
    const cell = (c: Cell | null): SavedStack | null => (c ? { item: `${c.table}/${c.id}`, count: c.count } : null)
    return { kind: this.kind, owner: this.owner, spaces: this.cells.map(cell), slots: Object.fromEntries([...this.slotCells].map(([s, c]) => [s, cell(c)!])) }
  }

  load(saved: SavedInventory): void {
    const cell = (s: SavedStack | null | undefined): Cell | null => {
      if (!s || typeof s.item !== 'string') return null
      const { table, id } = splitItemRef(s.item)
      const count = Math.max(1, Math.floor(Number(s.count) || 1))
      return table && id ? { table, id, count } : null
    }
    this.cells = Array.isArray(saved.spaces) ? saved.spaces.slice(0, 2000).map(cell) : []
    this.slotCells = new Map()
    for (const [slot, s] of Object.entries(saved.slots ?? {})) {
      const c = cell(s)
      if (c) this.slotCells.set(slot, c)
    }
    this.fit()
  }
}

/** A save's game data, checked (anything that isn't one is left out). */
export function readSavedGameData(v: unknown): SavedGameData | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const raw = v as Record<string, unknown>
  const stack = (s: unknown): SavedStack | null => {
    if (!s || typeof s !== 'object') return null
    const o = s as Record<string, unknown>
    if (typeof o.item !== 'string' || o.item.length > 200 || !o.item.includes('/')) return null
    const count = Number(o.count)
    return Number.isFinite(count) && count >= 1 ? { item: o.item, count: Math.min(1e9, Math.floor(count)) } : null
  }
  const inventories: SavedInventory[] = []
  if (Array.isArray(raw.inventories)) {
    for (const i of raw.inventories.slice(0, 5000)) {
      if (!i || typeof i !== 'object') continue
      const o = i as Record<string, unknown>
      if (typeof o.kind !== 'string' || typeof o.owner !== 'string' || o.kind.length > 80 || o.owner.length > 200) continue
      const spaces = Array.isArray(o.spaces) ? o.spaces.slice(0, 2000).map(stack) : []
      const slots: Record<string, SavedStack> = {}
      if (o.slots && typeof o.slots === 'object') for (const [k, s] of Object.entries(o.slots as Record<string, unknown>).slice(0, 60)) {
        const st = stack(s)
        if (st && k.length <= 80) slots[k] = st
      }
      inventories.push({ kind: o.kind, owner: o.owner, spaces, slots })
    }
  }
  const values: SavedGameData['values'] = {}
  if (raw.values && typeof raw.values === 'object' && !Array.isArray(raw.values)) {
    for (const [ref, fields] of Object.entries(raw.values as Record<string, unknown>).slice(0, 5000)) {
      if (ref.length > 200 || !fields || typeof fields !== 'object' || Array.isArray(fields)) continue
      values[ref] = { ...(fields as Record<string, unknown>) }
    }
  }
  return { inventories, values }
}
