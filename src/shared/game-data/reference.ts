/**
 * engine_reference("data"): game data for Claude: the files (tables and
 * inventories), how game code reads them, the built-in behaviors and UI
 * documents that use them, and how to work with the user's own changes.
 */
import { ASSET_KINDS, DATA_ICONS, FIELD_TYPES, STAT_HOWS } from './format'

export const DATA_REFERENCE = `## Game data: tables and inventories (the Data screen)

A project's own database, like RPG Maker's but every part the user's: tables of anything the game has
(items, weapons, enemies, skills, levels, dialogue, cars, upgrades, cards, buildings...) with fields
the user names and types, and inventory kinds with spaces and slots. The user sees and changes them on
the Data screen (title bar › Data, Mod+8; a list with a form per row, or a sheet); changes reach a
running game at once. Use game data for numbers and lists a person will want to see and tune (stats,
prices, drops, unlocks), not for one-off constants. It is a default, not a rule: code of your own is
fine when the data doesn't fit. Never assume an RPG: name tables and fields for this game.

### Files (write them with your file tools; the file check reads them like the editor)

\`data/<id>.data.json\`, one table; the file name is the id code uses. One field and one row per line:
\`\`\`json
{
  "format": "foliage.data", "version": 1, "name": "Weapons", "one": "weapon", "icon": "sword", "stack": 1,
  "fields": [
    { "key": "name", "label": "Name", "type": "text" },
    { "key": "picture", "label": "Picture", "type": "asset", "kind": "image" },
    { "key": "attack", "label": "Attack", "type": "number", "min": 0, "max": 999, "whole": true, "default": 1 },
    { "key": "kind", "label": "Kind", "type": "choice", "options": ["sword", "axe", "bow"] },
    { "key": "upgradesTo", "label": "Upgrades to", "type": "link", "table": "weapons" },
    { "key": "drops", "label": "Drops", "type": "list", "fields": [{ "key": "item", "type": "link", "table": "items" }, { "key": "chance", "type": "number", "unit": "%" }] }
  ],
  "rows": [
    { "id": "iron-sword", "name": "Iron sword", "picture": "art/iron-sword.png", "attack": 5, "kind": "sword", "upgradesTo": "", "drops": [] }
  ]
}
\`\`\`
- Field types: ${FIELD_TYPES.join(', ')}. number: min, max, whole, step, unit. text: long. choice: options (strings).
  asset: kind (${ASSET_KINDS.join(', ')}), a project path. link: table (a row id of it). list: \`of\` (one value of a
  type, e.g. { "type": "link", "table": "skills" }) or \`fields\` (small records). Every field: key (code name:
  letters, digits, _; never "id"), label (what people read), default, description (one sentence: what it means here).
- Rows: \`id\` (letters, digits, _ or -) and values by key; a missing value reads as the field's default.
  Ids stay when names change; links and code use ids.
- Table settings: name, one (singular for buttons), icon (${DATA_ICONS.join(', ')}), title (the field that names a row;
  default "name"), picture (the image field shown for a row), stack (how many of one share an inventory space,
  default 99), description.

\`data/<id>.inventory.json\`, one inventory kind:
\`\`\`json
{
  "format": "foliage.inventory", "version": 1, "name": "Equipment", "icon": "shirt",
  "spaces": 0, "holds": [], "bag": "bag",
  "slots": [
    { "id": "head", "name": "Head", "takes": { "tables": ["armor"], "field": "part", "is": ["head"] }, "shows": "head" },
    { "id": "main-hand", "name": "Main hand", "takes": { "tables": ["weapons"] }, "shows": "hand-right" }
  ],
  "stats": [{ "field": "defense", "how": "add", "changes": { "behavior": "Health", "param": "max" } }],
  "start": [{ "item": "weapons/wooden-sword", "slot": "main-hand" }]
}
\`\`\`
- spaces (0: none, only slots), grows (spaces added as needed), holds (table ids; empty: any), slots (one thing
  each; takes: tables, and optionally only rows whose choice \`field\` is one of \`is\`), stats (number fields of what
  is in the slots: how ${STAT_HOWS.join(' | ')}; changes: put base + total onto that behavior setting of the owner,
  no code needed), bag (where things taken off go; default its own spaces), start (what a new game has: "table/id",
  count, slot). \`shows\` on a slot is where it shows on a character (for equipment drawn on characters).

### Game code

- \`game.data.get('weapons', 'iron-sword')\` (a frozen row with every field; null when missing), \`rows('enemies')\`,
  \`find(table, row => ...)\`, \`where(table, field, value)\`, \`item('weapons/iron-sword')\` (or an id or a name only one
  table has), \`follow(row, 'upgradesTo')\`, \`nameOf(row)\`, \`pictureOf(row)\`, \`table(id)\` (fields, ranges, options),
  \`tables\`. Rows are typed from the project's tables for the type check.
- \`game.data.set(table, id, field, value)\`: a change for this run (shop stock, an unlocked level), kept in the save;
  \`reset()\`. \`game.data.on(table | '*', fn)\` hears changes (the user's edits while playing too): read values when
  they are used (or listen), so a stat changed in the Data screen shows at once.
- \`game.inventories.get('bag')\` is the player's; \`get('chest', 'Old chest')\` another owner's (an object's name).
  An inventory: \`add(item, count?, { slot? })\` (returns how many went in), \`remove\`, \`take\` (all or nothing), \`count\`,
  \`has\`, \`move(from, to, into?)\` (space index or slot id), \`equip(item | spaceIndex, slot?)\` (from its spaces or
  its bag; what was there goes back), \`unequip(slot)\`, \`fits(item, slot)\`, \`use(place)\` (says "use": what it
  does is the game's: \`on(e => { if (e.type === 'use') ... })\`), \`spaces\`, \`slots\`, \`items()\`, \`stats\`,
  \`stat('attack', base)\`, \`clear()\`, \`on(fn)\`. \`game.inventories.placeFor(item)\`: the first of the player's that
  takes it and has room. Saved with the game's progress (Continue, Restart level, New game act on them).
- \`game.inventory\` (counters: coins, keys) stays; its \`has\`/\`count\`/\`take\` also count things of game data the
  player holds by id or name, so a Door { key: "old key" } opens for the Old key item.
- Behavior parameters can pick game data: \`{ type: 'data', of: 'row' | 'table' | 'inventory', table?, default: '' }\`
  ("table/id", a table id, an inventory id), shown as a picker with pictures.

### Built in

- Pickup { gives: "item", item: "weapons/iron-sword", amount, into (an inventory; empty: the first with room),
  equips: true }: picked up into the inventory (stays when there is no room). Chest { item: "items/potion" }.
- UI documents read \`tables.<table>\` (rows with \`label\`, \`picture\`, \`item\`), \`tables.<table>.<id>.<field>\`,
  \`inventories.<kind>.spaces\` / \`.slots\` (index, empty, item, label, picture, count, countText, slot, slotName and the
  row's fields), \`inventories.<kind>.stats.<field>\`, \`.used\`, \`.size\`; another owner's (a car, a shop; a name without
  spaces): \`inventories.<kind>.of.<owner>.stats.topSpeed\`. In a list, an icon or image can be
  "{item.picture}"; buttons do \`{ "do": "item", "act": "use" | "equip" | "unequip" | "drop", "inventory": "bag",
  "at": "{index}" }\` (slots: "{item.slot}") or \`{ "do": "item", "act": "buy", "inventory": "bag", "item": "{item.item}",
  "price": "price", "currency": "coins" }\`; a button with width and height is a tile (picture over its text).
  The Data screen's "Make an inventory screen" writes one (ui/<name>.ui.json) with a Screen object opening it on
  the "inventory" action (I, Back): start from it, or from \`ui_screen\`.

### Working with the user's data

- Read the files before changing them; keep what the user set (their numbers are decisions). What they changed
  by hand is told with their next message ("data/weapons.data.json: Iron sword: Attack 5 → 7").
- Add fields rather than repurposing them; change a key only when asked (code reads keys). Keep ids stable.
- After writing a file, a problem is answered right away (the file check); a broken file keeps the last good one.
- To show the user, \`editor_command({ id: 'view.data' })\` opens the Data screen.
`
