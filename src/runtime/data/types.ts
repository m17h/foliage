/**
 * `game.data` and `game.inventories`: the project's tables (`data/*.data.json`)
 * and inventories (`data/*.inventory.json`) for game code. The Data screen
 * edits the files; see engine_reference("data").
 */

/**
 * Tables the project has, by id, with the fields of their rows. Foliage writes these for type checking
 * (`.foliage/types/game-data.d.ts`), so `game.data.get('weapons', 'iron-sword').attack` is a number.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface GameDataTables {}

/** A row of a table: its `id` and a value per field (every field is there: a missing value reads as the field's default). */
export interface DataRow {
  readonly id: string
  readonly [field: string]: unknown
}

/** The row type of a table: typed for the project's tables, `DataRow` for any other name. */
export type RowOf<T extends string> = T extends keyof GameDataTables ? GameDataTables[T] & DataRow : DataRow

/** A field of a table as game code sees it. */
export interface DataFieldInfo {
  readonly key: string
  readonly label: string
  readonly type: 'text' | 'number' | 'yesno' | 'choice' | 'color' | 'asset' | 'link' | 'list'
  /** Number fields. */
  readonly min?: number
  readonly max?: number
  readonly unit?: string
  /** Choice fields. */
  readonly options?: readonly string[]
  /** Link fields: the table it points into. */
  readonly table?: string
}

export interface DataTableInfo {
  readonly id: string
  readonly name: string
  readonly fields: readonly DataFieldInfo[]
  /** How many of one row share an inventory space. */
  readonly stack: number
}

/** What changed in a table (the editor, Claude or game code's `set`). */
export interface DataChange {
  table: string
  /** The row, when one value changed (`set`); absent when the whole table changed. */
  id?: string
  field?: string
}

/**
 * `game.data`: the project's tables. Every table is read before game code runs, so reads are
 * immediate: `game.data.get('weapons', 'iron-sword').attack`. Changes made in the Data screen
 * while playing arrive at once (`on`).
 */
export interface GameData {
  /** The ids of the project's tables ("weapons", "enemies"...). */
  readonly tables: readonly string[]
  /** A table's name and fields, or null. */
  table(id: string): DataTableInfo | null
  /** Every row of a table, in order ([] when there is no such table). */
  rows<T extends string>(table: T): readonly RowOf<T>[]
  /** One row by id, or null. */
  get<T extends string>(table: T, id: string): RowOf<T> | null
  /** The first row `test` says yes to, or null. */
  find<T extends string>(table: T, test: (row: RowOf<T>) => boolean): RowOf<T> | null
  /** Rows whose `field` equals `value` (a list field: holds it). */
  where<T extends string>(table: T, field: string, value: unknown): RowOf<T>[]
  /** The row a link field points at (`follow(weapon, 'upgradesTo')`), or null. For a list of links: the first. */
  follow(row: DataRow | null | undefined, field: string, table?: string): DataRow | null
  /** A row by "table/id" (or an id only one table has). */
  item(ref: string): DataRow | null
  /** The table a row belongs to, or ''. */
  tableOf(row: DataRow): string
  /** A row's name (the field the table names rows by), or its id. Takes a row or "table/id". */
  nameOf(row: DataRow | string | null | undefined): string
  /** A row's picture (a project path), or ''. Takes a row or "table/id". */
  pictureOf(row: DataRow | string | null | undefined): string
  /** Changes a value for this run of the game (kept in its save; the file stays as it is): shop stock, an unlocked level. */
  set(table: string, id: string, field: string, value: unknown): void
  /** Puts back values `set` changed (all, or one table's). */
  reset(table?: string): void
  /** Calls `fn` when a table changes ('*': any). Returns a function that stops listening. */
  on(table: string, fn: (change: DataChange) => void): () => void
}

/** Things of one kind together in one space or slot. */
export interface ItemStack {
  /** "table/id". */
  readonly item: string
  readonly table: string
  readonly id: string
  /** The row (null when the table no longer has it). */
  readonly row: DataRow | null
  readonly count: number
  /** The row's name. */
  readonly name: string
  /** The row's picture (a project path), or ''. */
  readonly picture: string
}

/** An item: "table/id", an id only one table has, or a row. */
export type ItemRef = string | DataRow

/** A space (its index) or a named slot (its id). */
export type InventoryPlace = number | string

export interface InventoryEvent {
  type: 'add' | 'remove' | 'move' | 'equip' | 'unequip' | 'use' | 'clear'
  item?: string
  count?: number
  /** The slot (equip, unequip) or place (use). */
  slot?: string
  place?: InventoryPlace
}

/** One inventory: a kind from `data/<kind>.inventory.json` for one owner. */
export interface ItemInventory {
  readonly kind: string
  /** "player", or another owner's name (a chest, a shop, a second player). */
  readonly owner: string
  /** Its spaces in order (null: empty). */
  readonly spaces: readonly (ItemStack | null)[]
  /** Its named slots: slot id → what is in it. */
  readonly slots: Readonly<Record<string, ItemStack | null>>
  /** Everything in it (spaces, then slots). */
  items(): ItemStack[]
  count(item: ItemRef): number
  has(item: ItemRef, count?: number): boolean
  /** Adds up to `count` (stacks first, then empty spaces; or into `slot`). Returns how many went in. */
  add(item: ItemRef, count?: number, options?: { slot?: string }): number
  /** Removes up to `count` (spaces first, then slots). Returns how many came out. */
  remove(item: ItemRef, count?: number): number
  /** Removes `count` if there are that many, else nothing. */
  take(item: ItemRef, count?: number): boolean
  /** Moves what is at `from` to `to` (swapping, or stacking the same thing); `into`: another inventory. */
  move(from: InventoryPlace, to: InventoryPlace, into?: ItemInventory): boolean
  /** Puts a held thing in a slot (`slot`, else the first that takes it; what was there goes back). */
  equip(item: ItemRef | number, slot?: string): boolean
  /** Takes off what is in a slot, into the bag (the kind's `bag`, else its own spaces). */
  unequip(slot: string): boolean
  /** Whether a slot takes the item. */
  fits(item: ItemRef, slot: string): boolean
  /** Says the thing at `place` is used (`on` hears a "use"; what it does is up to the game). */
  use(place: InventoryPlace): boolean
  /** What equipped things add up to, by stat field. */
  readonly stats: Readonly<Record<string, number>>
  /** `base` with what is equipped added the way the kind says (add, percent, highest). */
  stat(field: string, base?: number): number
  clear(): void
  /** Calls `fn` on every change. Returns a function that stops listening. */
  on(fn: (event: InventoryEvent) => void): () => void
}

/**
 * `game.inventories`: the project's inventory kinds (bags, equipment, hotbars, garages...) as the
 * player and others hold them. Kept for the whole run and saved with the game's progress.
 */
export interface Inventories {
  /** The ids of the project's inventory kinds. */
  readonly kinds: readonly string[]
  /** The inventory of `kind` for `owner` ("player" by default), made with its starting contents on first use. */
  get(kind: string, owner?: string): ItemInventory
  /** Every inventory in use. */
  all(): ItemInventory[]
  /** The first of the owner's inventories that takes the item and has room ('' : none). */
  placeFor(item: ItemRef, owner?: string): string
}
