/**
 * engine_reference("kit2d"): the 2D kit for the AI: how items are named and
 * placed, every item with its size and tags, the sets, and where the
 * pictures of the whole kit are.
 */
import { KIT2D_ITEMS, itemViews } from './catalog'
import { KIT_CATEGORY_LABELS, KIT_CATEGORIES, type KitItemDef } from './item'
import { KIT_SETS } from './sets'
import { MARK_KINDS } from './marks'
import { camera, screenBounds, type Bounds } from './render'

/** Folder (project-relative) where the editor writes contact sheets of the kit. */
export const KIT2D_SHEETS_DIR = '.foliage/kit2d'
/** Bumped when items change, so contact sheets are written again. */
export const KIT2D_VERSION = 6

/** About how big an item is in a view (meters, from its model's bounds; within ~20%). */
export function approxSize(def: KitItemDef, view: 'top' | 'side'): [number, number] {
  const still = def.still && def.anims?.[def.still] ? def.still : Object.keys(def.anims ?? {})[0] ?? ''
  const shapes = def.model({ view, look: 'rich', anim: still, frame: 0, t: 0 })
  const b: Bounds = screenBounds(camera(view), shapes)
  const r = (v: number) => Math.max(0.25, Math.round(v * 4) / 4)
  return [r((b.x1 - b.x0) * 0.85), r((b.y1 - Math.max(b.y0, view === 'side' ? 0 : b.y0)) * 0.85)]
}

function line(def: KitItemDef): string {
  const views = itemViews(def)
  const [w, h] = approxSize(def, views[0]!)
  const notes: string[] = []
  if (views.length === 1) notes.push(`${views[0]} only`)
  if (def.anims) notes.push(`animated: ${Object.keys(def.anims).join(', ')}${def.facings ? `, ${def.facings === 'four' ? '4' : '8'} facings` : ''}`)
  if (def.footprint) notes.push(`plot ${def.footprint[0]}x${def.footprint[1]} tiles`)
  if (def.flat) notes.push('flat')
  if (def.light) notes.push('gives light')
  if (def.collide === 'none') notes.push('no collision')
  return `- ${def.id}: ${def.name}, ~${w} x ${h} m${notes.length ? ` (${notes.join('; ')})` : ''}. Tags: ${def.tags.join(', ')}`
}

export function kit2dReference(): string {
  const out: string[] = [
    '# 2D kit',
    '',
    'Ready-made pixel art drawn by the engine from its own 3D models (no files, no Blender): props, buildings, nature, items, characters and creatures, in two looks and two views. For quick tests, and for when the user asks for it. A game built from it looks like the others built from it, so a finished game has art of its own (topics art-direction, making).',
    '',
    '## Names',
    '- Looks: `classic` (16 px per meter, a 16 px tile is 1 m, 4 tones, one dark outline) and `rich` (32 px per meter, 6 hue-shifted tones, selective outlines). Keep one look per game.',
    '- Views: `top` (3/4 top-down: RPGs, adventure) and `side` (platformers). A 2D scene with no gravity is top-down.',
    '- Sprite value: `builtin:kit/<look>/<view>/<id>`, e.g. `builtin:kit/rich/top/oak` as a sprite component\'s `image` (create_entity, scene files). Animated items (characters, torches, pickups) play their clips by name: `idle`, `walk`, `run`, `attack`, `hurt`, `die`; top-down characters face `down`, `right`, `up` (left mirrors right) through the sprite\'s `direction` or `face(x, y)`. For smooth eight-way movement a character can draw the diagonals too: `builtin:kit/rich/top/knight?directions=8` (about 1.8x the build time, once; kept across sessions).',
    '- Reusable object (sprite + collision where it stands + draw-order settings + light): `2D kit/<id>` (takes the scene\'s view and the look it already uses, else rich) or `2D kit/<look>/<view>/<id>.object.json`. place_objects takes these as `source` (several mix); in 2D its points are [x, y] (y up). The editor copies a used one into `assets/objects/kit2d/<look>-<view>/`. game.spawn takes the full form.',
    '- Every item\'s pivot is at its feet: the bottom-center of the front edge of what it stands on. A tree blocks at its trunk, a house at its walls, a character at its feet (top view); in side view things block where they are drawn, backgrounds and plants not at all.',
    '- Draw order: set the scene\'s `"sort2d": "feet"` in top-down games; kit objects carry `sprite.sort` (`flat` for rugs, plates, bridges) and `sortOffset` (wall torches), so characters walk behind trees and houses and in front of them.',
    '- The game palette (`art/palette.json`, View › Game palette; Claude: `set_environment` `palette`) repaints every kit item and built-in tile in the game\'s colors: a preset or one color per group (grass, leaves, earth, sand, stone, water, wood, roofs, walls, snow), saturation, brightness and a light tint; single kit materials under `materials`. Set it first, so the kit matches the hero and the mood instead of looking like every other game. Characters, creatures and treasure keep their own colors.',
    '- Recolor one thing with the sprite\'s `color` (tint) or `gradientMap`; light with 2D lights (every kit sheet has a normal map; `lit: true` uses it in 3D-lit scenes).',
    '- To change an item\'s art, copy it into the project ("Make my own from this…" in the editor, or write the PNG yourself) and point the sprite at the copy.',
    '',
    '## Pictures of the whole kit',
    `When a 2D scene is open the editor writes contact sheets to \`${KIT2D_SHEETS_DIR}/<look>-<view>.png\` (every item with its id under it), e.g. \`${KIT2D_SHEETS_DIR}/rich-top.png\`. Read the one for the game's look and view before choosing items.`,
    '',
    '## Sets (dress an area by rule)',
    'A tilemap\'s starting map marks places; sets say what goes there (`dressMarks` in shared/kit2d/sets.ts). By hand: Add > Reusable objects > Dress an area with a set…',
    ...KIT_SETS.map((s) => `- ${s.id} (${s.name}; marks: ${s.kinds.join(', ')}): ${s.description}`),
    `Mark kinds: ${MARK_KINDS.join(', ')}. Marks are in world meters, y up.`,
    '',
    '## Items',
  ]
  for (const c of KIT_CATEGORIES) {
    const items = KIT2D_ITEMS.filter((d) => d.category === c)
    if (!items.length) continue
    out.push('', `### ${KIT_CATEGORY_LABELS[c]}`, ...items.map(line))
  }
  return out.join('\n')
}
