/**
 * Everything the Add menus can put in a scene, in one list: the toolbar's
 * Add, the Objects panel's +, its right-click menus and Find (Mod+K) all
 * read it, so they never disagree.
 *
 * The menu is short on purpose (about six rows, Procreate-calm): what this
 * kind of scene is made of first, families one step away in submenus
 * (Shape, Light, Reusable objects, More), the last three things added on
 * top, and a search field that finds every item, including the starter kit
 * and the project's own reusable objects. A 3D scene tucks 2D into More and
 * a 2D scene tucks 3D into More. Import lives in Assets and the File menu;
 * typing "import" in Add still finds it.
 *
 * Pure (no React, no stores) so the layout and the search are tested.
 */
import type { EntityPreset } from '@shared/scene-ops'
import { rankPalette } from './palette'

export type SceneKind = '2d' | '3d'

/** Items that only make sense in a 3D scene (left out of 2D menus): decals project onto 3D surfaces. */
export const ONLY_3D: readonly string[] = ['decal']

/** Something that is not a preset: it opens a dialog or a picker, or makes several objects. */
export type AddAction = 'playable-character' | 'terrain' | 'tilemap' | 'pixel-art' | 'layered-character' | 'import' | 'effect' | 'decal' | 'sound' | 'pixel-from-3d' | 'path' | 'chain' | 'rope-bridge' | 'sequence' | 'water-area' | GameplayAddAction | ScreenAddAction

/** The gameplay kit's things that need no art (gameplay/add.ts). */
export type GameplayAddAction = 'enemy' | 'hud' | 'game-rules' | 'trigger-area' | 'checkpoint' | 'hazard-area' | 'camera-zone' | 'timer' | 'day-night'
export const GAMEPLAY_ITEMS: readonly GameplayAddAction[] = ['enemy', 'hud', 'game-rules', 'trigger-area', 'checkpoint', 'hazard-area', 'camera-zone', 'timer', 'day-night']
/** Screens made as UI documents from a template, with an object that shows them (ui-docs/add.ts). */
export type ScreenAddAction = 'screen-menu' | 'screen-shop' | 'screen-hud-panel' | 'screen-settings' | 'screen-dialog'
export const SCREEN_ITEMS: readonly ScreenAddAction[] = ['screen-menu', 'screen-shop', 'screen-hud-panel', 'screen-settings', 'screen-dialog']

export type AddItemId = EntityPreset | AddAction

export interface AddItem {
  id: AddItemId
  /** Menu label, sentence case; "…" when it opens a dialog first. */
  label: string
  /** Extra words people may search for. */
  keywords: string
  /** Presets make an object from the preset list; everything else runs an action. */
  preset: boolean
  /** Opens a dialog first (its label ends with "…"). */
  dialog: boolean
}

export interface AddGroup {
  label: string | null
  items: AddItem[]
}

/** Submenus of the Add menu. "objects" is filled by the renderer (the starter kit and the project's reusable objects). */
export type AddSubmenuId = 'shape' | 'light' | 'objects' | 'more'

export type AddEntry =
  | { kind: 'item'; item: AddItem }
  | { kind: 'submenu'; id: AddSubmenuId; label: string; groups: AddGroup[]; nested?: { label: string; groups: AddGroup[] } }

export interface AddMenuLayout {
  /** The top level, in order. */
  entries: AddEntry[]
  /** Found by typing in Add (and by Find through its own command), never listed. */
  searchOnly: AddItem[]
}

const ACTIONS: readonly string[] = ['playable-character', 'terrain', 'tilemap', 'pixel-art', 'layered-character', 'import', 'effect', 'decal', 'sound', 'pixel-from-3d', 'path', 'chain', 'rope-bridge', 'sequence', 'water-area', ...GAMEPLAY_ITEMS, ...SCREEN_ITEMS]

const item = (id: AddItemId, label: string, keywords = ''): AddItem => ({
  id,
  label,
  keywords,
  preset: !ACTIONS.includes(id),
  dialog: label.endsWith('…'),
})

export const ADD_ITEMS: Record<AddItemId, AddItem> = {
  'playable-character': item('playable-character', 'Playable character', 'player hero controller run jump third person platformer top-down ready'),
  empty: item('empty', 'Empty object', 'group folder parent pivot nothing'),
  box: item('box', 'Cube', 'box block shape mesh'),
  sphere: item('sphere', 'Sphere', 'ball shape mesh'),
  plane: item('plane', 'Plane', 'floor ground flat shape mesh'),
  cylinder: item('cylinder', 'Cylinder', 'tube pillar shape mesh'),
  cone: item('cone', 'Cone', 'shape mesh'),
  capsule: item('capsule', 'Capsule', 'pill character shape mesh'),
  torus: item('torus', 'Torus', 'ring donut shape mesh'),
  model: item('model', '3D model', 'glb gltf mesh character prop'),
  terrain: item('terrain', 'Terrain…', 'landscape ground hills island mountains'),
  tilemap: item('tilemap', 'Tilemap…', 'map tiles tileset level world ground grass path water rpg village dungeon platformer autotile'),
  decal: item('decal', 'Decal', 'sticker puddle crack stain scorch leaves moss path blood sign projected image'),
  effect: item('effect', 'Effect…', 'particles fire smoke sparks explosion magic rain splash dust fireflies leaves vfx'),
  // A route of points (renderer/src/paths): moving platforms, patrols.
  path: item('path', 'Path', 'route waypoints rail track spline curve patrol moving platform follow line loop'),
  // A timeline of keys (renderer/src/sequences): doors, camera moves, light changes, cutscenes.
  sequence: item('sequence', 'Sequence', 'timeline keyframe keys animate cutscene cinematic intro door opening camera move fly through light flicker boss intro moment'),
  // Jointed pieces made in one go (renderer/src/joints, shared/joint/chain.ts).
  chain: item('chain', 'Chain', 'hanging chain links rope swing lamp wrecking ball joints physics'),
  'rope-bridge': item('rope-bridge', 'Rope bridge', 'bridge planks sway sag hanging suspension wobbly joints physics'),
  // 2D water without a tile map (renderer/src/water): reflects, waves, wobbles what is under it.
  'water-area': item('water-area', 'Water area', 'water pond lake river sea pool puddle reflection reflect mirror waves swim splash ocean'),
  sound: item('sound', 'Sound…', 'audio sfx noise music ambience crackle footsteps water birds wind speaker'),
  sprite: item('sprite', 'Sprite', 'image picture 2d'),
  'pixel-art': item('pixel-art', 'New pixel art…', 'draw paint sprite image pixel studio'),
  'layered-character': item('layered-character', 'New layered character…', 'rig parts animate character 2d'),
  // The guided flow (learn/flows/PixelFlow.tsx): a 3D model baked into a playable pixel-art character.
  'pixel-from-3d': item('pixel-from-3d', 'Pixel character from a 3D model…', 'bake 3d to sprite 2d dead cells prerendered model directions pixel art'),
  'directional-light': item('directional-light', 'Directional light', 'sun sunlight daylight'),
  'point-light': item('point-light', 'Point light', 'lamp bulb torch lantern light'),
  'spot-light': item('spot-light', 'Spot light', 'spotlight cone light'),
  camera: item('camera', 'Camera', 'view'),
  import: item('import', 'Import files…', 'image png model glb sound bring in'),
  // The gameplay kit (gameplay/add.ts).
  enemy: item('enemy', 'Enemy', 'monster foe slime goblin chase attack ai npc patrol guard bad guy creature'),
  hud: item('hud', 'HUD', 'hearts health bar counters coins score interface ui overlay screen'),
  'game-rules': item('game-rules', 'Game rules', 'win lose lives game over restart level complete goal title screen menu loop retry continue'),
  'trigger-area': item('trigger-area', 'Trigger area', 'zone region event area enter leave message cutscene'),
  checkpoint: item('checkpoint', 'Checkpoint', 'respawn save point flag'),
  'hazard-area': item('hazard-area', 'Hazard', 'spikes lava pit damage hurt danger fire acid kill zone'),
  'camera-zone': item('camera-zone', 'Camera zone', 'room bounds view area camera limits'),
  timer: item('timer', 'Timer', 'countdown clock stopwatch time limit race'),
  'day-night': item('day-night', 'Day and night', 'time of day clock night cycle sun dusk'),
  // Screens as UI documents (ui-docs/add.ts).
  'screen-menu': item('screen-menu', 'Menu screen', 'menu ui screen buttons start main title pause interface'),
  'screen-shop': item('screen-shop', 'Shop screen', 'shop store buy sell merchant trade ui screen menu'),
  'screen-hud-panel': item('screen-hud-panel', 'HUD panel', 'hud panel overlay score health bar counter ui corner'),
  'screen-settings': item('screen-settings', 'Settings screen', 'settings options volume sound full screen ui menu'),
  'screen-dialog': item('screen-dialog', 'Dialog screen', 'dialog dialogue talk conversation speech box choices ui'),
}

const pick = (...ids: AddItemId[]) => ids.map((id) => ADD_ITEMS[id])

export const SHAPE_IDS: readonly AddItemId[] = ['box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus']

/** In 2D a playable character starts as a layered character (drawn once, animated by posing). */
const sub = (id: AddSubmenuId, label: string, groups: AddGroup[], nested?: { label: string; groups: AddGroup[] }): AddEntry => ({ kind: 'submenu', id, label, groups, nested })
const row = (entry: AddItem): AddEntry => ({ kind: 'item', item: entry })

/** Ids placed by the layouts below; anything else registered in ADD_ITEMS lands in More, so a new item is never lost. */
const PLACED = new Set<string>([
  'playable-character', 'layered-character', 'pixel-from-3d', 'empty', ...SHAPE_IDS, 'model', 'terrain', 'tilemap', 'decal', 'effect', 'sprite', 'pixel-art', 'water-area',
  'directional-light', 'point-light', 'spot-light', 'camera', 'import', ...GAMEPLAY_ITEMS, ...SCREEN_ITEMS,
])

function unplaced(kind: SceneKind): AddItem[] {
  return Object.values(ADD_ITEMS).filter((i) => !PLACED.has(i.id) && (kind === '3d' || !ONLY_3D.includes(i.id)))
}

export function addMenuLayout(kind: SceneKind): AddMenuLayout {
  const extra = unplaced(kind)
  if (kind === '2d') {
    return {
      entries: [
        row(ADD_ITEMS['playable-character']),
        // 2D worlds are made of tilemaps.
        row(ADD_ITEMS.tilemap),
        row(ADD_ITEMS.sprite),
        row(ADD_ITEMS['pixel-art']),
        sub('light', 'Light', [{ label: null, items: pick('point-light', 'spot-light', 'directional-light') }]),
        row(ADD_ITEMS.effect),
        sub(
          'more',
          'More',
          [{ label: null, items: [...pick('water-area', 'pixel-from-3d', 'layered-character', 'camera', 'empty'), ...extra] }, { label: 'Gameplay', items: pick(...GAMEPLAY_ITEMS) }, { label: 'Screens', items: pick(...SCREEN_ITEMS) }],
          // The other kind of scene, one more step away: rarely what a 2D scene is made of.
          { label: '3D', groups: [{ label: null, items: pick('playable-character') }, { label: 'Shapes', items: pick(...SHAPE_IDS) }, { label: null, items: pick('model', 'terrain') }] },
        ),
      ],
      searchOnly: pick('import'),
    }
  }
  return {
    entries: [
      row(ADD_ITEMS['playable-character']),
      sub('shape', 'Shape', [{ label: null, items: pick(...SHAPE_IDS) }]),
      sub('objects', 'Reusable objects', []),
      sub('light', 'Light', [{ label: null, items: pick('directional-light', 'point-light', 'spot-light') }]),
      row(ADD_ITEMS.effect),
      row(ADD_ITEMS.terrain),
      sub('more', 'More', [
        { label: null, items: [...pick('decal', 'model', 'camera', 'empty'), ...extra] },
        { label: 'Gameplay', items: pick(...GAMEPLAY_ITEMS) },
        { label: 'Screens', items: pick(...SCREEN_ITEMS) },
        { label: '2D', items: pick('tilemap', 'sprite', 'pixel-art', 'layered-character', 'pixel-from-3d', 'water-area') },
      ]),
    ],
    searchOnly: pick('import'),
  }
}

function groupsOf(entry: AddEntry): AddGroup[] {
  if (entry.kind === 'item') return [{ label: null, items: [entry.item] }]
  return [...entry.groups, ...(entry.nested?.groups ?? [])]
}

/** Every listed item once, top level first (Find, tests). Search-only rows are left out: they have their own commands. */
export function allAddItems(kind: SceneKind): AddItem[] {
  const seen = new Set<string>()
  const out: AddItem[] = []
  for (const entry of addMenuLayout(kind).entries) {
    for (const group of groupsOf(entry)) {
      for (const i of group.items) {
        if (seen.has(i.id)) continue
        seen.add(i.id)
        out.push(i)
      }
    }
  }
  return out
}

// --- recent -------------------------------------------------------------------------------------

/** Keys of things added recently: an item id, or "object:<path>" for a reusable object or kit piece. */
export type RecentKey = string

export const RECENT_SHOWN = 3

/** The recent keys that apply to this kind of scene, newest first, at most three. */
export function recentFor(kind: SceneKind, recent: readonly RecentKey[], objectExists: (path: string) => boolean): RecentKey[] {
  const listed = new Set(allAddItems(kind).map((i) => i.id as string))
  const out: RecentKey[] = []
  for (const key of recent) {
    if (out.includes(key)) continue
    if (key.startsWith('object:') ? objectExists(key.slice(7)) : listed.has(key)) out.push(key)
    if (out.length >= RECENT_SHOWN) break
  }
  return out
}

/** Puts a key first (dropping its older place); keeps at most ten. */
export function pushRecent(recent: readonly RecentKey[], key: RecentKey): RecentKey[] {
  return [key, ...recent.filter((k) => k !== key)].slice(0, 10)
}

// --- search -------------------------------------------------------------------------------------

/** One row the Add search can find: an item, or a reusable object passed in by the renderer. */
export interface AddSearchRow {
  key: RecentKey
  label: string
  /** Where it lives in the menu ("Shape", "Starter kit"...), shown on the row. */
  where: string
  keywords?: string
}

function whereOf(kind: SceneKind, id: string): string {
  for (const entry of addMenuLayout(kind).entries) {
    if (entry.kind === 'item') {
      if (entry.item.id === id) return ''
      continue
    }
    if (entry.groups.some((g) => g.items.some((i) => i.id === id))) {
      const group = entry.groups.find((g) => g.items.some((i) => i.id === id))
      return group?.label ? `${entry.label}, ${group.label}` : entry.label
    }
    if (entry.nested?.groups.some((g) => g.items.some((i) => i.id === id))) return `${entry.label}, ${entry.nested.label}`
  }
  return ''
}

/** Every searchable row of the Add menu for this kind of scene (items, search-only rows, then `extra`). */
export function addSearchRows(kind: SceneKind, extra: readonly AddSearchRow[] = []): AddSearchRow[] {
  const layout = addMenuLayout(kind)
  const rows: AddSearchRow[] = allAddItems(kind).map((i) => ({ key: i.id, label: i.label, where: whereOf(kind, i.id), keywords: `${i.keywords} ${i.id}` }))
  for (const i of layout.searchOnly) rows.push({ key: i.id, label: i.label, where: i.id === 'import' ? 'Assets' : '', keywords: i.keywords })
  return [...rows, ...extra]
}

/** Rows matching every word of `query`, best first (the same ranking as Find), at most `limit`. */
export function searchAdd(kind: SceneKind, query: string, extra: readonly AddSearchRow[] = [], limit = 12): AddSearchRow[] {
  if (!query.trim()) return []
  const rows = addSearchRows(kind, extra)
  const ranked = rankPalette(
    rows.map((r) => ({ id: r.key, label: r.label, where: r.where, keywords: r.keywords })),
    query,
  )
  const byKey = new Map(rows.map((r) => [r.key, r]))
  return ranked.slice(0, limit).map((r) => byKey.get(r.id)!)
}
