/**
 * The built-in terrains: what can be painted on a tilemap without any art of
 * the project's own, and what each one means to the game (blocks, one-way,
 * ladder, water, hazard, footstep sound, walking cost). Their pictures are
 * drawn by our own code in both looks (art/).
 *
 * Kinds (how cells of a terrain become pictures, see autotile.ts):
 *   ground   fills cells; edges and corners against other ground terrains
 *            are chosen from its 8 neighbours (47 shapes); where two meet,
 *            the one with the higher `priority` lies on top (grass over
 *            dirt over sand over water), so any two meet properly
 *   wall     top-down walls with a face `height` cells tall at their front
 *            (south) edge and a top drawn over things behind them
 *   cliff    like a wall, but its top is walkable ground (a plateau)
 *   solid    side view ground: a surface lip where open to the sky, sides
 *            and undersides shaded (platformer ground)
 *   slope    side view 45 degree ramps ('right' rises to the right)
 *   decor    one picture per cell picked among variants (flowers, pebbles,
 *            tufts, torches); never edges
 *   fence    connects to its 4 neighbours (fences, hedges, rails)
 *   object   one picture several cells big anchored at its cell (trees,
 *            big rocks): the bottom rows draw below things standing near,
 *            the rest above them; only the anchor cell collides
 */
import type { TilemapView } from './format'

export type TerrainKind = 'ground' | 'wall' | 'cliff' | 'solid' | 'slope' | 'decor' | 'fence' | 'object'

export interface TerrainSpec {
  id: string
  name: string
  view: TilemapView
  kind: TerrainKind
  /** Kit material names (art). */
  material: string
  /** Second material (wall faces, cliff faces, grass lip of side ground, trunks). */
  material2?: string
  /** Which picture recipe draws it (art/recipes.ts); default: the id. */
  art?: string
  /** Ground blending: higher lies on top. */
  priority: number
  /** The layer it is normally painted on. */
  layer: 'ground' | 'details' | 'walls' | 'on-walls' | 'above' | 'back' | 'front'
  blocks?: boolean
  oneWay?: boolean
  ladder?: boolean
  water?: boolean
  hazard?: boolean
  /** Makes cells under it walkable again (bridges, floors over water). */
  floor?: boolean
  surface: 'grass' | 'dirt' | 'stone' | 'wood' | 'sand' | 'snow' | 'water' | 'metal'
  /** Path-finding cost (1 normal). */
  cost?: number
  /** Wall / cliff face rows. */
  height?: number
  /** Object size in cells [w, h] and how many bottom rows draw below things standing near. */
  footprint?: [number, number]
  below?: number
  /** Slope direction. */
  rises?: 'right' | 'left'
  /** Animation frames per picture (water, torches, swaying grass) and their speed. */
  frames?: number
  fps?: number
  /** Decor: share of cells left empty when painting a spread (0..1). */
  sparse?: number
  /** Search words. */
  words?: string
}

const T: TerrainSpec[] = [
  // --- top-down ground ---------------------------------------------------------------------
  { id: 'water', name: 'Water', view: 'top', kind: 'ground', material: 'water', priority: 0, layer: 'ground', blocks: true, water: true, surface: 'water', frames: 4, fps: 3, words: 'lake river sea pond' },
  { id: 'deep-water', name: 'Deep water', view: 'top', kind: 'ground', material: 'water-deep', art: 'water', priority: -1, layer: 'ground', blocks: true, water: true, surface: 'water', frames: 4, fps: 3, words: 'ocean sea' },
  { id: 'sand', name: 'Sand', view: 'top', kind: 'ground', material: 'sand', priority: 10, layer: 'ground', surface: 'sand', words: 'beach desert shore' },
  { id: 'cave-floor', name: 'Cave floor', view: 'top', kind: 'ground', material: 'stone-dark', art: 'cave-floor', priority: 14, layer: 'ground', surface: 'stone', words: 'dungeon underground' },
  { id: 'dirt', name: 'Dirt', view: 'top', kind: 'ground', material: 'dirt', priority: 20, layer: 'ground', surface: 'dirt', words: 'earth soil mud' },
  { id: 'farmland', name: 'Farmland', view: 'top', kind: 'ground', material: 'dirt', art: 'farmland', priority: 22, layer: 'ground', surface: 'dirt', words: 'field crops tilled soil' },
  { id: 'path', name: 'Path', view: 'top', kind: 'ground', material: 'path', priority: 25, layer: 'ground', surface: 'dirt', cost: 0.7, words: 'road trail track' },
  { id: 'path-worn', name: 'Worn path', view: 'top', kind: 'ground', material: 'path', art: 'worn', priority: 25.5, layer: 'ground', surface: 'dirt', cost: 0.7, words: 'road middle trodden variation' },
  { id: 'dirt-light', name: 'Dry dirt', view: 'top', kind: 'ground', material: 'path', art: 'dirt', priority: 20.5, layer: 'ground', surface: 'dirt', words: 'worn yard variation patch' },
  { id: 'grass', name: 'Grass', view: 'top', kind: 'ground', material: 'grass', priority: 30, layer: 'ground', surface: 'grass', words: 'meadow lawn field' },
  { id: 'grass-dark', name: 'Dark grass', view: 'top', kind: 'ground', material: 'grass', art: 'grass-dark', priority: 30.4, layer: 'ground', surface: 'grass', words: 'shade variation patch lush' },
  { id: 'grass-light', name: 'Light grass', view: 'top', kind: 'ground', material: 'grass', art: 'grass-light', priority: 30.6, layer: 'ground', surface: 'grass', words: 'sunny variation patch dry' },
  { id: 'tall-grass', name: 'Tall grass', view: 'top', kind: 'ground', material: 'grass', art: 'tall-grass', priority: 32, layer: 'ground', surface: 'grass', cost: 1.4, frames: 2, fps: 1.5, words: 'meadow long grass weeds' },
  { id: 'snow', name: 'Snow', view: 'top', kind: 'ground', material: 'snow', priority: 36, layer: 'ground', surface: 'snow', words: 'winter ice' },
  { id: 'stone-floor', name: 'Stone floor', view: 'top', kind: 'ground', material: 'cobble', art: 'stone-floor', priority: 40, layer: 'ground', surface: 'stone', cost: 0.8, words: 'cobbles paving plaza street dungeon floor' },
  { id: 'wood-floor', name: 'Wood floor', view: 'top', kind: 'ground', material: 'plank', art: 'wood-floor', priority: 42, layer: 'ground', surface: 'wood', words: 'boards planks interior house floor' },
  { id: 'carpet', name: 'Carpet', view: 'top', kind: 'ground', material: 'cloth-red', art: 'carpet', priority: 44, layer: 'details', surface: 'wood', words: 'rug interior' },
  // --- top-down walls and cliffs ---------------------------------------------------------------
  { id: 'stone-wall', name: 'Stone wall', view: 'top', kind: 'wall', material: 'stone-dark', material2: 'stone', art: 'stone-wall', priority: 60, layer: 'walls', blocks: true, height: 2, surface: 'stone', words: 'castle dungeon brick wall' },
  { id: 'wood-wall', name: 'Wood wall', view: 'top', kind: 'wall', material: 'plank-dark', material2: 'plank', art: 'wood-wall', priority: 61, layer: 'walls', blocks: true, height: 2, surface: 'wood', words: 'house interior cabin wall' },
  { id: 'plaster-wall', name: 'Plaster wall', view: 'top', kind: 'wall', material: 'wood', material2: 'plaster', art: 'plaster-wall', priority: 62, layer: 'walls', blocks: true, height: 2, surface: 'stone', words: 'house interior wall' },
  { id: 'cave-wall', name: 'Cave wall', view: 'top', kind: 'wall', material: 'stone-dark', material2: 'rock', art: 'cave-wall', priority: 63, layer: 'walls', blocks: true, height: 2, surface: 'stone', words: 'rock cave dungeon' },
  { id: 'cliff', name: 'Cliff', view: 'top', kind: 'cliff', material: 'grass', material2: 'rock', art: 'cliff', priority: 50, layer: 'walls', height: 2, surface: 'grass', words: 'plateau hill ledge rock height' },
  { id: 'hedge', name: 'Hedge', view: 'top', kind: 'fence', material: 'leaf-dark', art: 'hedge', priority: 70, layer: 'walls', blocks: true, surface: 'grass', words: 'bush wall garden' },
  { id: 'fence', name: 'Fence', view: 'top', kind: 'fence', material: 'wood', art: 'fence', priority: 71, layer: 'walls', blocks: true, surface: 'wood', words: 'wooden fence pen' },
  { id: 'bridge', name: 'Bridge', view: 'top', kind: 'ground', material: 'plank', art: 'bridge', priority: 80, layer: 'details', floor: true, surface: 'wood', words: 'boards dock pier' },
  // --- top-down decor ----------------------------------------------------------------------
  { id: 'flowers', name: 'Flowers', view: 'top', kind: 'decor', material: 'flower-red', art: 'flowers', priority: 0, layer: 'details', surface: 'grass', sparse: 0.35, words: 'meadow blossoms' },
  { id: 'tufts', name: 'Grass tufts', view: 'top', kind: 'decor', material: 'grass', art: 'tufts', priority: 0, layer: 'details', surface: 'grass', sparse: 0.5, words: 'weeds grass detail' },
  { id: 'pebbles', name: 'Pebbles', view: 'top', kind: 'decor', material: 'stone', art: 'pebbles', priority: 0, layer: 'details', surface: 'stone', sparse: 0.5, words: 'stones gravel' },
  { id: 'mushrooms', name: 'Mushrooms', view: 'top', kind: 'decor', material: 'mushroom-red', art: 'mushrooms', priority: 0, layer: 'details', surface: 'grass', sparse: 0.6, words: 'forest toadstool' },
  { id: 'leaves', name: 'Fallen leaves', view: 'top', kind: 'decor', material: 'leaf-autumn', art: 'leaves', priority: 0, layer: 'details', surface: 'grass', sparse: 0.4, words: 'autumn forest' },
  { id: 'reeds', name: 'Reeds', view: 'top', kind: 'decor', material: 'reed', art: 'reeds', priority: 0, layer: 'details', surface: 'grass', sparse: 0.3, frames: 2, fps: 1.2, words: 'water edge cattails' },
  { id: 'lilies', name: 'Lily pads', view: 'top', kind: 'decor', material: 'leaf-light', art: 'lilies', priority: 0, layer: 'details', surface: 'water', sparse: 0.6, words: 'pond water' },
  { id: 'crops', name: 'Crops', view: 'top', kind: 'decor', material: 'wheat', art: 'crops', priority: 0, layer: 'details', surface: 'grass', words: 'farm wheat cabbage vegetables' },
  { id: 'bones', name: 'Bones', view: 'top', kind: 'decor', material: 'bone', art: 'bones', priority: 0, layer: 'details', surface: 'stone', sparse: 0.7, words: 'dungeon skull' },
  { id: 'rubble', name: 'Rubble', view: 'top', kind: 'decor', material: 'stone', art: 'rubble', priority: 0, layer: 'details', surface: 'stone', sparse: 0.5, words: 'dungeon cave rocks' },
  { id: 'bush', name: 'Bush', view: 'top', kind: 'decor', material: 'leaf', art: 'bush', priority: 0, layer: 'walls', blocks: true, surface: 'grass', words: 'shrub' },
  { id: 'rock', name: 'Rock', view: 'top', kind: 'decor', material: 'rock', art: 'rock', priority: 0, layer: 'walls', blocks: true, surface: 'stone', words: 'stone boulder' },
  { id: 'torch', name: 'Wall torch', view: 'top', kind: 'decor', material: 'fire', art: 'torch', priority: 0, layer: 'on-walls', surface: 'stone', frames: 4, fps: 8, words: 'light fire dungeon' },
  // --- top-down objects (several cells, anchored at the trunk) ---------------------------------
  { id: 'oak', name: 'Oak tree', view: 'top', kind: 'object', material: 'leaf', material2: 'bark', art: 'oak', priority: 0, layer: 'walls', blocks: true, footprint: [3, 4], below: 1, surface: 'wood', words: 'tree forest' },
  { id: 'pine', name: 'Pine tree', view: 'top', kind: 'object', material: 'pine', material2: 'bark', art: 'pine', priority: 0, layer: 'walls', blocks: true, footprint: [3, 4], below: 1, surface: 'wood', words: 'tree forest conifer fir' },
  { id: 'birch', name: 'Birch tree', view: 'top', kind: 'object', material: 'leaf-light', material2: 'bark-light', art: 'birch', priority: 0, layer: 'walls', blocks: true, footprint: [3, 4], below: 1, surface: 'wood', words: 'tree forest' },
  { id: 'palm', name: 'Palm tree', view: 'top', kind: 'object', material: 'leaf-light', material2: 'log', art: 'palm', priority: 0, layer: 'walls', blocks: true, footprint: [3, 4], below: 1, surface: 'wood', words: 'tree beach island' },
  { id: 'boulder', name: 'Boulder', view: 'top', kind: 'object', material: 'rock', art: 'boulder', priority: 0, layer: 'walls', blocks: true, footprint: [2, 2], below: 1, surface: 'stone', words: 'big rock stone' },
  // --- side view ---------------------------------------------------------------------------
  { id: 'earth', name: 'Earth', view: 'side', kind: 'solid', material: 'dirt', material2: 'grass', art: 'earth', priority: 30, layer: 'ground', blocks: true, surface: 'grass', words: 'ground soil grass platformer' },
  { id: 'stone', name: 'Stone', view: 'side', kind: 'solid', material: 'stone', material2: 'moss', art: 'stone', priority: 31, layer: 'ground', blocks: true, surface: 'stone', words: 'rock' },
  { id: 'bricks', name: 'Bricks', view: 'side', kind: 'solid', material: 'brick', art: 'bricks', priority: 32, layer: 'ground', blocks: true, surface: 'stone', words: 'castle wall' },
  { id: 'castle', name: 'Castle stone', view: 'side', kind: 'solid', material: 'stone-dark', art: 'castle', priority: 33, layer: 'ground', blocks: true, surface: 'stone', words: 'castle blocks' },
  { id: 'wood', name: 'Wood', view: 'side', kind: 'solid', material: 'plank', art: 'wood', priority: 34, layer: 'ground', blocks: true, surface: 'wood', words: 'planks crate' },
  { id: 'ice', name: 'Ice', view: 'side', kind: 'solid', material: 'ice', material2: 'snow', art: 'ice', priority: 35, layer: 'ground', blocks: true, surface: 'snow', words: 'snow winter frozen' },
  { id: 'cave', name: 'Cave rock', view: 'side', kind: 'solid', material: 'stone-dark', material2: 'moss', art: 'cave', priority: 36, layer: 'ground', blocks: true, surface: 'stone', words: 'rock underground' },
  { id: 'sandstone', name: 'Sand', view: 'side', kind: 'solid', material: 'sand', art: 'sandstone', priority: 37, layer: 'ground', blocks: true, surface: 'sand', words: 'desert beach' },
  { id: 'earth-slope', name: 'Earth slope', view: 'side', kind: 'slope', material: 'dirt', material2: 'grass', art: 'earth', priority: 30, layer: 'ground', blocks: true, rises: 'right', surface: 'grass', words: 'ramp hill incline' },
  { id: 'earth-slope-left', name: 'Earth slope (left)', view: 'side', kind: 'slope', material: 'dirt', material2: 'grass', art: 'earth', priority: 30, layer: 'ground', blocks: true, rises: 'left', surface: 'grass', words: 'ramp hill incline' },
  { id: 'stone-slope', name: 'Stone slope', view: 'side', kind: 'slope', material: 'stone', material2: 'moss', art: 'stone', priority: 31, layer: 'ground', blocks: true, rises: 'right', surface: 'stone', words: 'ramp' },
  { id: 'stone-slope-left', name: 'Stone slope (left)', view: 'side', kind: 'slope', material: 'stone', material2: 'moss', art: 'stone', priority: 31, layer: 'ground', blocks: true, rises: 'left', surface: 'stone', words: 'ramp' },
  { id: 'platform', name: 'Platform', view: 'side', kind: 'fence', material: 'plank', art: 'platform', priority: 50, layer: 'ground', oneWay: true, surface: 'wood', words: 'one-way ledge jump through' },
  { id: 'ladder', name: 'Ladder', view: 'side', kind: 'fence', material: 'wood', art: 'ladder', priority: 51, layer: 'details', ladder: true, surface: 'wood', words: 'climb' },
  { id: 'spikes', name: 'Spikes', view: 'side', kind: 'decor', material: 'metal', art: 'spikes', priority: 0, layer: 'details', hazard: true, surface: 'metal', words: 'hazard trap danger' },
  { id: 'side-water', name: 'Water', view: 'side', kind: 'ground', material: 'water', art: 'side-water', priority: 5, layer: 'details', water: true, surface: 'water', frames: 4, fps: 4, words: 'lake pool swim' },
  { id: 'lava', name: 'Lava', view: 'side', kind: 'ground', material: 'lava', art: 'lava', priority: 6, layer: 'details', hazard: true, surface: 'stone', frames: 4, fps: 3, words: 'fire hazard' },
  { id: 'cave-back', name: 'Cave backdrop', view: 'side', kind: 'ground', material: 'stone-dark', art: 'cave-back', priority: 1, layer: 'back', surface: 'stone', words: 'background wall' },
  { id: 'brick-back', name: 'Brick backdrop', view: 'side', kind: 'ground', material: 'stone-dark', art: 'brick-back', priority: 2, layer: 'back', surface: 'stone', words: 'background castle wall' },
  { id: 'wood-back', name: 'Wood backdrop', view: 'side', kind: 'ground', material: 'plank-dark', art: 'wood-back', priority: 3, layer: 'back', surface: 'wood', words: 'background interior' },
  { id: 'grass-tufts', name: 'Grass tufts', view: 'side', kind: 'decor', material: 'grass', art: 'side-tufts', priority: 0, layer: 'details', surface: 'grass', sparse: 0.3, frames: 2, fps: 1.5, words: 'grass plants' },
  { id: 'side-flowers', name: 'Flowers', view: 'side', kind: 'decor', material: 'flower-yellow', art: 'side-flowers', priority: 0, layer: 'details', surface: 'grass', sparse: 0.4, words: 'plants' },
  { id: 'side-rocks', name: 'Rocks', view: 'side', kind: 'decor', material: 'rock', art: 'side-rocks', priority: 0, layer: 'details', surface: 'stone', sparse: 0.5, words: 'stones' },
  { id: 'side-mushrooms', name: 'Mushrooms', view: 'side', kind: 'decor', material: 'mushroom-red', art: 'side-mushrooms', priority: 0, layer: 'details', surface: 'grass', sparse: 0.6, words: 'cave forest' },
  { id: 'vines', name: 'Vines', view: 'side', kind: 'decor', material: 'leaf', art: 'vines', priority: 0, layer: 'details', surface: 'grass', sparse: 0.3, frames: 2, fps: 1, words: 'hanging plants' },
  { id: 'side-torch', name: 'Torch', view: 'side', kind: 'decor', material: 'fire', art: 'side-torch', priority: 0, layer: 'details', surface: 'stone', frames: 4, fps: 8, words: 'light fire castle' },
  { id: 'chain', name: 'Chain', view: 'side', kind: 'decor', material: 'iron', art: 'chain', priority: 0, layer: 'details', surface: 'metal', words: 'castle hanging' },
  { id: 'side-tree', name: 'Tree', view: 'side', kind: 'object', material: 'leaf', material2: 'bark', art: 'side-tree', priority: 0, layer: 'details', footprint: [3, 4], below: 4, surface: 'wood', words: 'forest background' },
  { id: 'side-bush', name: 'Bush', view: 'side', kind: 'object', material: 'leaf', art: 'side-bush', priority: 0, layer: 'details', footprint: [2, 1], below: 1, surface: 'grass', words: 'plants' },
]

export const BUILTIN_TERRAINS: readonly TerrainSpec[] = T
const byId = new Map(T.map((t) => [t.id, t]))

export function builtinTerrain(id: string): TerrainSpec | undefined {
  return byId.get(id)
}

export function terrainsFor(view: TilemapView): TerrainSpec[] {
  return T.filter((t) => t.view === view)
}

/** What a terrain means to the game, after the map's own overrides. */
export interface TerrainMeaning {
  blocks: boolean
  oneWay: boolean
  ladder: boolean
  water: boolean
  hazard: boolean
  floor: boolean
  surface: string
  cost: number
}

export function meaningOf(spec: TerrainSpec | undefined, overrides?: Partial<TerrainMeaning>): TerrainMeaning {
  return {
    blocks: overrides?.blocks ?? spec?.blocks ?? false,
    oneWay: overrides?.oneWay ?? spec?.oneWay ?? false,
    ladder: overrides?.ladder ?? spec?.ladder ?? false,
    water: overrides?.water ?? spec?.water ?? false,
    hazard: overrides?.hazard ?? spec?.hazard ?? false,
    floor: overrides?.floor ?? spec?.floor ?? false,
    surface: overrides?.surface ?? spec?.surface ?? 'dirt',
    cost: overrides?.cost ?? spec?.cost ?? 1,
  }
}
