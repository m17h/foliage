/**
 * Everything the Add menus can put in a scene, in one list: the toolbar's
 * Add, the Objects panel's +, its right-click "Add child" and the command
 * palette all read it, so they never disagree. The order follows the
 * scene's kind: a 2D scene leads with sprites and pixel art and tucks 3D
 * shapes into "3D"; a 3D scene leads with shapes and tucks 2D into "2D".
 */
import type { EntityPreset } from '@shared/scene-ops'

export type SceneKind = '2d' | '3d'

/** Something that is not a preset: it opens a dialog or a picker. */
export type AddAction = 'playable-character' | 'terrain' | 'pixel-art' | 'layered-character' | 'import'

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

export interface AddMenuLayout {
  /** Shown at the top level of the menu. */
  main: AddGroup[]
  /** One submenu for the other kind of scene ("3D" in a 2D scene, "2D" in a 3D one). */
  other: { label: string; groups: AddGroup[] }
}

const ACTIONS: readonly string[] = ['playable-character', 'terrain', 'pixel-art', 'layered-character', 'import']

const item = (id: AddItemId, label: string, keywords = ''): AddItem => ({
  id,
  label,
  keywords,
  preset: !ACTIONS.includes(id),
  dialog: label.endsWith('…'),
})

export const ADD_ITEMS: Record<AddItemId, AddItem> = {
  'playable-character': item('playable-character', 'Playable character', 'player hero controller run jump third person ready'),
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
  sprite: item('sprite', 'Sprite', 'image picture 2d'),
  'pixel-art': item('pixel-art', 'New pixel art…', 'draw paint sprite image pixel studio'),
  'layered-character': item('layered-character', 'New layered character…', 'rig parts animate character 2d'),
  'directional-light': item('directional-light', 'Directional light', 'sun sunlight daylight'),
  'point-light': item('point-light', 'Point light', 'lamp bulb torch light'),
  'spot-light': item('spot-light', 'Spot light', 'spotlight cone light'),
  camera: item('camera', 'Camera', 'view'),
  import: item('import', 'Import files…', 'image png model glb sound bring in'),
}

const pick = (...ids: AddItemId[]) => ids.map((id) => ADD_ITEMS[id])

const SHAPES_MAIN = pick('box', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus')

export function addMenuLayout(kind: SceneKind): AddMenuLayout {
  const lights2d = { label: 'Lights', items: pick('point-light', 'spot-light', 'directional-light') }
  const lights3d = { label: 'Lights', items: pick('directional-light', 'point-light', 'spot-light') }
  if (kind === '2d') {
    return {
      main: [
        // In 2D a playable character starts as a layered character (drawn once, animated by posing).
        { label: null, items: [{ ...ADD_ITEMS['layered-character'], label: 'Playable character…', keywords: `${ADD_ITEMS['layered-character'].keywords} player hero playable` }, ...pick('sprite', 'pixel-art')] },
        lights2d,
        { label: null, items: pick('camera', 'empty', 'import') },
      ],
      other: { label: '3D', groups: [{ label: null, items: pick('playable-character') }, { label: 'Shapes', items: SHAPES_MAIN }, { label: null, items: pick('model', 'terrain') }] },
    }
  }
  return {
    main: [
      { label: null, items: pick('playable-character') },
      { label: 'Shapes', items: SHAPES_MAIN },
      { label: null, items: pick('model', 'terrain') },
      lights3d,
      { label: null, items: pick('camera', 'empty', 'import') },
    ],
    other: { label: '2D', groups: [{ label: null, items: pick('sprite', 'pixel-art', 'layered-character') }] },
  }
}

/** Every item once, main first, for search (the palette). */
export function allAddItems(kind: SceneKind): AddItem[] {
  const layout = addMenuLayout(kind)
  return [...layout.main, ...layout.other.groups].flatMap((group) => group.items)
}
