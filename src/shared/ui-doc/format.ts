/**
 * UI documents: menus, HUD panels and screens as data (`ui/<name>.ui.json`).
 * The game draws them with the same look and placement as the built-in
 * screens (ScreenStyle's theme, `placeBox`), and the user moves, sizes,
 * retypes and restyles them by hand in the editor, also in the paused game.
 *
 *   { "format": "foliage.ui", "version": 1, "name": "Shop", "layer": "screen",
 *     "pauses": true, "backdrop": "#0b0814", "look": "game", "style": {},
 *     "focus": "buy", "back": { "do": "close" },
 *     "nodes": [
 *       { "id": "panel", "type": "panel", "place": { "at": "center", "x": 0, "y": 0, "size": 1 }, "width": "40%",
 *         "children": [
 *           { "id": "title", "type": "text", "text": "Shop", "role": "title" },
 *           { "id": "gold", "type": "text", "text": "Gold: {inventory.gold}" },
 *           { "id": "buy", "type": "button", "text": "Buy potion (5)", "visible": "inventory.gold >= 5",
 *             "action": [{ "do": "event", "name": "buy", "payload": "potion" }] },
 *           { "id": "close", "type": "button", "text": "Back", "action": { "do": "close" } } ] } ],
 *     "hand": { "buy": ["text", "place"] } }
 *
 * `hand` names the fields the user set by hand (node id → fields; style and
 * props per key, "style.textSize", while "style" alone covers all of it):
 * Claude keeps them when it rewrites the file. Texts and values bind to the game
 * with read-only paths (bind.ts); buttons do actions (below), never code.
 * Pure: the runtime, the editor and the file check read it the same way.
 */
import { z } from 'zod'
import { parseLenient } from '../repair-input'
import { parseCondition, parseNumberSource, parsePath, parseTemplate, WRITABLE_ROOTS } from './bind'

export const UI_DOC_FORMAT = 'foliage.ui'
export const UI_DOC_VERSION = 1
export const UI_DOC_SUFFIX = '.ui.json'
/** Where the project's UI documents live. */
export const UI_DOC_DIR = 'ui'
/** At most this many nodes in a document (lists count their template once). */
export const MAX_UI_NODES = 300

export const isUiDocPath = (path: string): boolean => path.toLowerCase().endsWith(UI_DOC_SUFFIX)

/** "shop" or "ui/shop" or "./ui\\shop.ui.json" → "ui/shop.ui.json". */
export function screenPath(file: string): string {
  let p = String(file ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '')
  if (!p) return p
  if (!isUiDocPath(p) && !p.toLowerCase().endsWith('.json')) p += UI_DOC_SUFFIX
  if (!p.includes('/')) p = `ui/${p}`
  return p
}

// --- the theme's words (the same as ScreenStyle's; runtime/gameplay/ui-style.ts) --------------------

export const UI_DOC_ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
export const UI_DOC_FONTS = ['look', 'sans', 'rounded', 'serif', 'mono', 'display', 'hand'] as const
export const UI_DOC_ROUNDINGS = ['look', 'none', 'small', 'medium', 'large', 'round'] as const
export const UI_DOC_BORDERS = ['look', 'none', 'thin', 'thick'] as const
export const UI_DOC_SHADOWS = ['look', 'none', 'soft', 'hard'] as const
export const UI_DOC_LOOKS = ['game', 'pixel', 'clean', 'storybook'] as const
export type UiDocLook = (typeof UI_DOC_LOOKS)[number]

export const UI_LAYERS = ['hud', 'screen', 'panel'] as const
export type UiLayer = (typeof UI_LAYERS)[number]

/** A hex color, with an optional alpha (#rgb, #rrggbb, #rrggbbaa). */
const Color = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'a hex color like "#ffd34a" (or "#0b0814aa" with see-through)')

/** Where a top-level node sits: an anchor, a shift in % of the view (x right, y up) and a size (1: as it is). ScreenStyle's `PartPlace`. */
export const UiPlaceSchema = z.object({
  at: z.enum(['auto', ...UI_DOC_ANCHORS]).default('center'),
  x: z.number().min(-200).max(200).default(0),
  y: z.number().min(-200).max(200).default(0),
  size: z.number().min(0.05).max(20).default(1),
})
export type UiPlace = z.infer<typeof UiPlaceSchema>
export const DEFAULT_UI_PLACE: Readonly<UiPlace> = Object.freeze({ at: 'center', x: 0, y: 0, size: 1 })

/** A length: "40%" of the view, "12em" (text sizes), or a number (em). */
export const UiLengthSchema = z.union([z.number().min(0).max(1000), z.string().regex(/^\d+(?:\.\d+)?(?:%|em)$/, 'a length like "40%" (of the view) or "12em"')])
export type UiLength = z.infer<typeof UiLengthSchema>

/** A look over the project's (ScreenStyle's) for a document or a node and what is in it. */
export const UiStyleSchema = z.object({
  font: z.enum(UI_DOC_FONTS).optional(),
  /** A font file in the project. */
  fontFile: z.string().max(300).optional(),
  /** All text in it, 1: as it is. */
  textSize: z.number().min(0.05).max(40).optional(),
  textColor: Color.optional(),
  panelColor: Color.optional(),
  /** Titles, the picked button, bars' highlights. */
  accentColor: Color.optional(),
  /** How solid panels are (0..1). */
  panelOpacity: z.number().min(0).max(1).optional(),
  rounding: z.enum(UI_DOC_ROUNDINGS).optional(),
  border: z.enum(UI_DOC_BORDERS).optional(),
  shadow: z.enum(UI_DOC_SHADOWS).optional(),
  /** Text alignment in it. */
  align: z.enum(['left', 'center', 'right']).optional(),
  /** A background of its own (a color) or none. */
  background: z.union([Color, z.literal('none')]).optional(),
  /** CSS of its own, over everything else (runtime/ui-doc/own-css.ts): declarations and "&:hover { }" on a node, a whole stylesheet on the document. */
  css: z.string().max(100_000).optional(),
})
export type UiStyle = z.infer<typeof UiStyleSchema>
export const UI_STYLE_KEYS = Object.keys(UiStyleSchema.shape) as (keyof UiStyle)[]

// --- actions --------------------------------------------------------------------------------------

/** What a button (or Esc, `back`) does. Never code: these, in order. */
const Payload = z.union([z.string().max(500), z.number(), z.boolean()])
export const UiActionSchema = z.discriminatedUnion('do', [
  /** Through GameRules when the scene has it (its title, pause, win and game-over cards' buttons), else the engine's own. */
  z.object({ do: z.literal('start') }),
  z.object({ do: z.literal('continue') }),
  z.object({ do: z.literal('newGame') }),
  z.object({ do: z.literal('resume') }),
  z.object({ do: z.literal('restart') }),
  z.object({ do: z.literal('next') }),
  z.object({ do: z.literal('quit') }),
  /** Opens a screen: a UI file, or "builtin:settings" / "builtin:help" (GameRules' how to play). */
  z.object({ do: z.literal('open'), screen: z.string().min(1).max(300) }),
  /** Closes this screen (or the one named). */
  z.object({ do: z.literal('close'), screen: z.string().min(1).max(300).optional() }),
  /** What Esc / B does here: the document's `back`, else close. */
  z.object({ do: z.literal('back') }),
  z.object({ do: z.literal('scene'), path: z.string().min(1).max(300), fade: z.boolean().optional() }),
  /** `game.events.emit(name, payload)`; game code listens with game.events.on or game.screens.on. */
  z.object({ do: z.literal('event'), name: z.string().min(1).max(80), payload: Payload.optional() }),
  /** Writes a value (a slider, toggle or choice writes its own when `value` is left out). */
  z.object({ do: z.literal('set'), path: z.string().min(1).max(120), value: z.union([Payload, z.null()]).optional() }),
  z.object({ do: z.literal('toggle'), path: z.string().min(1).max(120) }),
  /** Waits for a key and gives it to an input action ("jump"). */
  z.object({ do: z.literal('rebind'), action: z.string().min(1).max(60) }),
  z.object({ do: z.literal('sound'), id: z.string().min(1).max(300) }),
  /**
   * Game data inventories (`inventory`: a kind's id): `use`, `equip`, `unequip` or `drop` the thing at `at` (a space's
   * index or a slot's id; inside a list "{index}" or "{item.slot}"); `buy` the row `item` ("{item.item}" in a list of
   * a table) for its number field `price` taken from the counter `currency` (default "coins").
   */
  z.object({ do: z.literal('item'), act: z.enum(['use', 'equip', 'unequip', 'drop', 'buy']), inventory: z.string().min(1).max(80), at: z.string().max(140).optional(), item: z.string().max(200).optional(), price: z.string().max(40).optional(), currency: z.string().max(60).optional() }),
])
export type UiAction = z.infer<typeof UiActionSchema>
export type UiActionName = UiAction['do']
export const UI_ACTIONS = UiActionSchema.options.map((o) => o.shape.do.value) as UiActionName[]
const Actions = z.union([UiActionSchema, z.array(UiActionSchema).max(100)])
export type UiActions = z.infer<typeof Actions>

/** The actions as a list. */
export function actionList(a: UiActions | undefined): UiAction[] {
  return a === undefined ? [] : Array.isArray(a) ? a : [a]
}

// --- nodes --------------------------------------------------------------------------------------

export const UI_NODE_TYPES = ['panel', 'column', 'row', 'grid', 'text', 'button', 'image', 'icon', 'bar', 'toggle', 'slider', 'choice', 'list', 'spacer', 'keys', 'controls', 'hearts', 'counters', 'bossBar', 'status', 'widget'] as const
export type UiNodeType = (typeof UI_NODE_TYPES)[number]

/** How a text reads: a card's title, a subtitle, a quieter line, plain text, small print, or in the look's highlight color (a speaker's name). */
export const TEXT_ROLES = ['title', 'subtitle', 'line', 'body', 'small', 'highlight'] as const
export type TextRole = (typeof TEXT_ROLES)[number]

const OptionSchema = z.object({ value: z.union([z.string().max(200), z.number(), z.boolean()]), label: z.string().max(200) })
const Source = z.union([z.number(), z.string().max(200)])

/** One node: a flat record whose fields depend on its `type` (NODE_FIELDS). */
export interface UiNode {
  id: string
  type: UiNodeType
  /** A name for the editor ("Buy button"); default: its id. */
  name?: string
  /** Top-level nodes: where in the view. */
  place?: Partial<UiPlace>
  width?: UiLength
  height?: UiLength
  /** Shows only while this condition holds ("inventory.gold >= 5"). */
  visible?: string
  style?: UiStyle
  children?: UiNode[]
  /** Space between children (em). */
  gap?: number
  /** How children line up across: start, center, end, stretch. */
  align?: 'start' | 'center' | 'end' | 'stretch'
  /** Space inside the edge (em). */
  padding?: number
  /** Grid: how many columns. */
  columns?: number
  /** Panel: its frame (panel: the HUD's panels; card: the title and menu cards'; pill: the HUD's counters, lives and time; none). */
  frame?: 'panel' | 'card' | 'pill' | 'none'
  /** Text with values ("Gold: {inventory.gold}"); a button's or row's label. */
  text?: string
  role?: TextRole
  action?: UiActions
  /** Can't be picked while this condition holds. */
  disabled?: string
  /** A bar, toggle, slider or choice's value: a path ("player.health") or a number. */
  value?: string | number
  max?: string | number
  min?: number
  step?: number
  options?: { value: string | number | boolean; label: string }[]
  /** A project image ("assets/logo.png"). */
  image?: string
  /** A built-in icon (heart, coin, ring, key, gem, star, potion, arrow, bomb, apple, scroll) or a project image. */
  icon?: string
  fit?: 'contain' | 'cover'
  /** List: the path of the list to repeat over ("inventory.items", "data.quests"); `template` is drawn per item (item.<field>, index). */
  items?: string
  template?: UiNode
  /** List: shown when it is empty. */
  empty?: string
  /** Keys: an input action ("jump", "move"), or pick / back / choose (the menus' keys); shows the key or button the player has for it. */
  key?: string
  /** Hearts: hearts or a bar. */
  health?: 'hearts' | 'bar'
  perHeart?: number
  /** Counters: which ("coins", "keys"), or "*" for every one the player has. */
  counters?: string[]
  /** Counters: show the total when known (default true). */
  totals?: boolean
  /** Counters: label each amount with its name (default false). */
  showNames?: boolean
  /** Widget: the name game code registered (`game.screens.widget(name, render)`). */
  widget?: string
  props?: Record<string, string | number | boolean>
}

const COMMON = ['id', 'type', 'name', 'place', 'width', 'height', 'visible', 'style'] as const
const CONTAINER = ['children', 'gap', 'align', 'padding'] as const

/** The fields each node type uses (besides id, type, name, place, width, height, visible, style). */
export const NODE_FIELDS: Readonly<Record<UiNodeType, readonly (keyof UiNode)[]>> = {
  panel: [...CONTAINER, 'frame'],
  column: CONTAINER,
  row: CONTAINER,
  grid: [...CONTAINER, 'columns'],
  text: ['text', 'role'],
  button: ['text', 'action', 'disabled', 'icon'],
  image: ['image', 'fit'],
  icon: ['icon'],
  bar: ['text', 'value', 'max'],
  toggle: ['text', 'value', 'action', 'disabled'],
  slider: ['text', 'value', 'min', 'max', 'step', 'action', 'disabled'],
  choice: ['text', 'value', 'options', 'action', 'disabled'],
  list: ['items', 'template', 'empty', 'gap', 'align', 'columns'],
  spacer: [],
  keys: ['key', 'text'],
  controls: ['text'],
  hearts: ['value', 'max', 'health', 'perHeart'],
  counters: ['counters', 'totals', 'showNames'],
  bossBar: ['text', 'value', 'max'],
  status: [],
  widget: ['widget', 'props', 'text'],
}

/** Node types a player can pick with the keys or the mouse. */
export const FOCUSABLE_TYPES: readonly UiNodeType[] = ['button', 'toggle', 'slider', 'choice']
export const CONTAINER_TYPES: readonly UiNodeType[] = ['panel', 'column', 'row', 'grid']

const NodeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'letters, digits, _ or - (up to 64), like "buy" or "music-volume"')

export const UiNodeSchema: z.ZodType<UiNode> = z.lazy(() =>
  z.object({
    id: NodeId,
    type: z.enum(UI_NODE_TYPES),
    name: z.string().max(80).optional(),
    place: UiPlaceSchema.partial().optional(),
    width: UiLengthSchema.optional(),
    height: UiLengthSchema.optional(),
    visible: z.string().max(300).optional(),
    style: UiStyleSchema.optional(),
    children: z.array(UiNodeSchema).max(1000).optional(),
    gap: z.number().min(0).max(100).optional(),
    align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
    padding: z.number().min(0).max(100).optional(),
    columns: z.number().int().min(1).max(200).optional(),
    frame: z.enum(['panel', 'card', 'pill', 'none']).optional(),
    text: z.string().max(50_000).optional(),
    role: z.enum(TEXT_ROLES).optional(),
    action: Actions.optional(),
    disabled: z.string().max(300).optional(),
    value: Source.optional(),
    max: Source.optional(),
    min: z.number().optional(),
    step: z.number().positive().optional(),
    options: z.array(OptionSchema).max(500).optional(),
    image: z.string().max(500).optional(),
    icon: z.string().max(300).optional(),
    fit: z.enum(['contain', 'cover']).optional(),
    items: z.string().max(200).optional(),
    template: UiNodeSchema.optional(),
    empty: z.string().max(500).optional(),
    key: z.string().max(60).optional(),
    health: z.enum(['hearts', 'bar']).optional(),
    perHeart: z.number().min(0.001).max(1_000_000).optional(),
    counters: z.array(z.string().min(1).max(60)).max(100).optional(),
    totals: z.boolean().optional(),
    showNames: z.boolean().optional(),
    widget: z.string().min(1).max(60).optional(),
    props: z.record(z.string(), z.union([z.string().max(100_000), z.number(), z.boolean()])).optional(),
  }),
)

export const UiDocSchema = z.object({
  format: z.literal(UI_DOC_FORMAT),
  version: z.literal(UI_DOC_VERSION),
  name: z.string().max(80).default(''),
  /** hud: under the menus, never takes keys or clicks; screen: the whole view, takes input (a menu); panel: a part of the view that takes input. */
  layer: z.enum(UI_LAYERS).default('screen'),
  /** The game stands still while it shows (default: screens do, HUD and panels don't). */
  pauses: z.boolean().optional(),
  /** The color the game dims to behind it (screens; default "#0b0814"; "#00000000": none). */
  backdrop: Color.optional(),
  /** game: the project's look (ScreenStyle and the HUD's look); or one look of its own. */
  look: z.enum(UI_DOC_LOOKS).default('game'),
  style: UiStyleSchema.optional(),
  /** The node the keys start on (default: the first button). */
  focus: z.string().max(64).optional(),
  /** What Esc or a controller's B does (default: close; HUD documents take no keys). */
  back: Actions.optional(),
  nodes: z.array(UiNodeSchema).max(1000),
  /** Made-up values for previews without a game ({"inventory.gold": 12, "rules.lives": 3}). */
  sample: z.record(z.string(), z.unknown()).optional(),
  /** Fields the user set by hand, per node id ("@doc" for the document's own; "style.textSize" a key of one): Claude keeps these. */
  hand: z.record(z.string(), z.array(z.string().max(60)).max(40)).optional(),
})
export type UiDoc = z.infer<typeof UiDocSchema>

// --- reading files ------------------------------------------------------------------------------

/**
 * Upgrades an older document to this version, step by step (version 1 is the first: nothing to do
 * yet). A document from a newer Foliage is refused rather than misread.
 */
const MIGRATIONS: Record<number, (doc: Record<string, unknown>) => Record<string, unknown>> = {}

export function upgradeUiDoc(raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'a UI document is a JSON object { "format": "foliage.ui", "version": 1, "nodes": [...] }' }
  let doc = raw as Record<string, unknown>
  if (doc.format === undefined) doc = { ...doc, format: UI_DOC_FORMAT }
  let version = doc.version === undefined ? UI_DOC_VERSION : doc.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return { ok: false, error: `"version" must be ${UI_DOC_VERSION}` }
  if (version > UI_DOC_VERSION) return { ok: false, error: `it was made by a newer Foliage (version ${version}; this one reads up to ${UI_DOC_VERSION})` }
  while (version < UI_DOC_VERSION) {
    const step = MIGRATIONS[version]
    if (!step) return { ok: false, error: `no way to upgrade version ${version}` }
    doc = step(doc)
    version++
  }
  return { ok: true, value: { ...doc, version } }
}

/** Every node in a document, depth first (list templates too), with its parent's id. */
export function walkNodes(nodes: readonly UiNode[], visit: (node: UiNode, parent: UiNode | null, depth: number) => void, parent: UiNode | null = null, depth = 0): void {
  for (const n of nodes) {
    visit(n, parent, depth)
    if (n.children) walkNodes(n.children, visit, n, depth + 1)
    if (n.template) walkNodes([n.template], visit, n, depth + 1)
  }
}

/** A node by id (null: none). */
export function findNode(doc: Pick<UiDoc, 'nodes'>, id: string): UiNode | null {
  let found: UiNode | null = null
  walkNodes(doc.nodes, (n) => {
    if (!found && n.id === id) found = n
  })
  return found
}

/** Problems in what a document's texts, conditions, values and actions say (errors) and fields a node doesn't use (warnings). */
export function checkUiDoc(doc: UiDoc): { errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  const ids = new Set<string>()
  let count = 0
  const at = (n: UiNode, field: string) => `nodes "${n.id}" ${field}`
  const text = (n: UiNode, field: string, value: string | undefined) => {
    if (value === undefined) return
    const r = parseTemplate(value)
    if (!r.ok) errors.push(`${at(n, field)}: ${r.error}`)
  }
  const cond = (where: string, value: string | undefined) => {
    if (value === undefined) return
    const r = parseCondition(value)
    if (!r.ok) errors.push(`${where}: ${r.error}`)
  }
  const source = (n: UiNode, field: string, value: string | number | undefined) => {
    if (value === undefined) return
    const r = parseNumberSource(value)
    if (!r.ok) errors.push(`${at(n, field)}: ${r.error}`)
  }
  const actions = (where: string, a: UiActions | undefined) => {
    for (const action of actionList(a)) {
      if (action.do === 'set' || action.do === 'toggle') {
        const p = parsePath(action.path)
        if (!p.ok) errors.push(`${where} ${action.do}: ${p.error}`)
        else if (!WRITABLE_ROOTS.includes(p.value.root)) errors.push(`${where} ${action.do}: "${action.path}" can't be changed (${action.do} writes ${WRITABLE_ROOTS.join(', ')})`)
      }
    }
  }
  walkNodes(doc.nodes, (n, parent) => {
    count++
    if (ids.has(n.id)) errors.push(`nodes: the id "${n.id}" is used twice (each node needs its own)`)
    ids.add(n.id)
    const allowed = new Set<string>([...COMMON, ...NODE_FIELDS[n.type]])
    const unused = Object.keys(n).filter((k) => !allowed.has(k) && (n as unknown as Record<string, unknown>)[k] !== undefined)
    if (unused.length) warnings.push(`nodes "${n.id}" (${n.type}) doesn't use ${unused.join(', ')}; it uses ${NODE_FIELDS[n.type].join(', ') || 'only the common fields'}`)
    if (n.place && parent && parent.type !== 'list') warnings.push(`${at(n, 'place')}: only top-level nodes are placed in the view; inside "${parent.id}" it follows its container`)
    text(n, 'text', n.text)
    text(n, 'empty', n.empty)
    cond(at(n, 'visible'), n.visible)
    cond(at(n, 'disabled'), n.disabled)
    source(n, 'value', n.value)
    source(n, 'max', n.max)
    actions(at(n, 'action'), n.action)
    if (n.items !== undefined) {
      const p = parsePath(n.items)
      if (!p.ok) errors.push(`${at(n, 'items')}: ${p.error}`)
    }
    if ((n.type === 'slider' || n.type === 'toggle' || n.type === 'choice') && typeof n.value === 'string' && !n.action) {
      const p = parsePath(n.value)
      if (p.ok && !WRITABLE_ROOTS.includes(p.value.root)) warnings.push(`${at(n, 'value')}: "${n.value}" can't be changed, so this ${n.type} only shows it (give it an action, or a value under ${WRITABLE_ROOTS.join(', ')})`)
    }
    const needs: Partial<Record<UiNodeType, keyof UiNode>> = { text: 'text', image: 'image', icon: 'icon', bar: 'value', toggle: 'value', slider: 'value', choice: 'options', list: 'template', keys: 'key', widget: 'widget' }
    const need = needs[n.type]
    if (need && n[need] === undefined) errors.push(`nodes "${n.id}" (${n.type}) needs "${need}"`)
    if (n.type === 'list' && n.items === undefined) errors.push(`nodes "${n.id}" (list) needs "items" (the path of the list, like "inventory.items")`)
  })
  if (count > MAX_UI_NODES) errors.push(`too many nodes (${count}, at most ${MAX_UI_NODES})`)
  actions('back', doc.back)
  if (doc.focus && !ids.has(doc.focus)) warnings.push(`focus: there is no node "${doc.focus}"`)
  for (const id of Object.keys(doc.hand ?? {})) if (id && !ids.has(id)) warnings.push(`hand: there is no node "${id}" (its hand-set fields are kept for nothing)`)
  return { errors, warnings }
}

export type UiDocResult = { ok: true; doc: UiDoc; warnings: string[] } | { ok: false; error: string }

/** Reads a document (an object already parsed from JSON). */
export function readUiDoc(raw: unknown): UiDocResult {
  const up = upgradeUiDoc(raw)
  if (!up.ok) return up
  // One slip in a file written by hand must not cost the whole screen: read as it was meant, and said.
  const parsed = parseLenient(UiDocSchema, up.value)
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 4).map((i) => `${pathText(i.path, up.value)}: ${i.message}`)
    return { ok: false, error: issues.join('; ') }
  }
  const { errors, warnings } = checkUiDoc(parsed.data)
  if (errors.length) return { ok: false, error: errors.slice(0, 5).join('; ') }
  return { ok: true, doc: parsed.data, warnings: [...parsed.notes, ...warnings] }
}

/** A zod issue path in words: node ids instead of indexes ("nodes "buy" action"). */
function pathText(path: readonly PropertyKey[], raw: unknown): string {
  const out: string[] = []
  let at: unknown = raw
  for (const key of path) {
    const next = at && typeof at === 'object' ? (at as Record<PropertyKey, unknown>)[key] : undefined
    if (typeof key === 'number' && next && typeof next === 'object' && typeof (next as { id?: unknown }).id === 'string') out.push(`"${(next as { id: string }).id}"`)
    else out.push(String(key))
    at = next
  }
  return out.join(' ') || 'the document'
}

/** Reads a document file's text. */
export function parseUiDoc(text: string): UiDocResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: `not valid JSON (${error instanceof Error ? error.message : String(error)})` }
  }
  return readUiDoc(raw)
}

/** A document as its file holds it (two-space JSON, ending in a new line). */
export function serializeUiDoc(doc: UiDoc): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

/** An empty screen document. */
export function emptyUiDoc(name: string, layer: UiLayer = 'screen'): UiDoc {
  return { format: UI_DOC_FORMAT, version: UI_DOC_VERSION, name, layer, look: 'game', nodes: [] }
}
