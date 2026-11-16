/**
 * The starter kit: reusable objects made from built-in Shapes and
 * materials, so a new project is not empty-handed. They live here, not in
 * projects: using one (Add > Starter kit, or dragging it from Assets) copies
 * its file into `assets/objects/kit/` first, once, and places a linked copy
 * of that file. Every piece stands on its origin (y = 0 is the floor) and
 * fits a 2 m grid, so walls, floors and stairs line up.
 */
import { EntitySchema, type Entity } from '../scene'
import { OBJECTS_DIR, type ObjectDoc } from './format'
import { isKit2dPath, kit2dDefaults, kit2dDocAt, kit2dProjectPath, parseKitObjectPath } from '../kit2d/catalog'

/** Virtual paths of kit objects (the Assets panel shows them as a folder, the Add menu): "Starter kit/crate.object.json". */
export const KIT_PREFIX = 'Starter kit/'
/** Where a kit object is copied in a project when it is first used. */
export const KIT_DIR = `${OBJECTS_DIR}/kit`

type Vec = [number, number, number]

interface Piece {
  id: string
  name: string
  description: string
  keywords: string
  build(): Entity[]
}

const box = (id: string, name: string, parent: string | null, position: Vec, scale: Vec, material: string, extra: Record<string, unknown> = {}, rotation: Vec = [0, 0, 0]): Entity =>
  EntitySchema.parse({ id, name, parent, transform: { position, rotation, scale }, components: { mesh: { shape: 'box', material }, collider: {}, ...extra } }) as Entity

const shape = (shapeName: string, id: string, name: string, parent: string | null, position: Vec, scale: Vec, material: string, extra: Record<string, unknown> = {}, rotation: Vec = [0, 0, 0]): Entity =>
  EntitySchema.parse({ id, name, parent, transform: { position, rotation, scale }, components: { mesh: { shape: shapeName, material }, collider: {}, ...extra } }) as Entity

const empty = (id: string, name: string, extra: Record<string, unknown> = {}): Entity =>
  EntitySchema.parse({ id, name, parent: null, components: extra }) as Entity

const WOOD = 'builtin:wood'
const PLANKS = 'builtin:planks'
const METAL = 'builtin:metal'
const STONE = 'builtin:stone'
const PLASTER = 'builtin:plaster'
const COBBLES = 'builtin:cobbles'

const PIECES: Piece[] = [
  {
    id: 'crate',
    name: 'Crate',
    description: 'A wooden crate, 1 m on each side. Solid; give it Physics to push it around.',
    keywords: 'box wooden prop container',
    build: () => [
      empty('crate', 'Crate'),
      box('body', 'Body', 'crate', [0, 0.5, 0], [1, 1, 1], PLANKS),
      box('band', 'Band', 'crate', [0, 0.5, 0], [1.02, 0.12, 1.02], WOOD, { collider: undefined }),
    ],
  },
  {
    id: 'barrel',
    name: 'Barrel',
    description: 'A wooden barrel with metal hoops, 1.1 m tall.',
    keywords: 'cask keg prop container',
    build: () => [
      empty('barrel', 'Barrel'),
      shape('cylinder', 'body', 'Body', 'barrel', [0, 0.55, 0], [0.8, 1.1, 0.8], WOOD),
      shape('torus', 'hoop-low', 'Lower hoop', 'barrel', [0, 0.25, 0], [0.86, 0.5, 0.86], METAL, { collider: undefined }),
      shape('torus', 'hoop-high', 'Upper hoop', 'barrel', [0, 0.85, 0], [0.86, 0.5, 0.86], METAL, { collider: undefined }),
    ],
  },
  {
    id: 'wall',
    name: 'Wall piece',
    description: 'A wall 2 m wide and 2.5 m tall; pieces snap side to side.',
    keywords: 'wall building house room panel',
    build: () => [empty('wall', 'Wall piece'), box('panel', 'Panel', 'wall', [0, 1.25, 0], [2, 2.5, 0.2], PLASTER), box('base', 'Base', 'wall', [0, 0.1, 0], [2, 0.2, 0.26], STONE, { collider: undefined })],
  },
  {
    id: 'floor',
    name: 'Floor tile',
    description: 'A 2 by 2 m stone floor tile, 0.2 m thick, its top at floor level.',
    keywords: 'floor ground tile paving slab',
    build: () => [empty('floor', 'Floor tile'), box('tile', 'Tile', 'floor', [0, -0.1, 0], [2, 0.2, 2], COBBLES)],
  },
  {
    id: 'door-frame',
    name: 'Door frame',
    description: 'A doorway 2 m wide and 2.5 m tall, open in the middle; lines up with wall pieces.',
    keywords: 'door doorway entrance arch gate building',
    build: () => [
      empty('door-frame', 'Door frame'),
      box('left', 'Left post', 'door-frame', [-0.8, 1.25, 0], [0.4, 2.5, 0.22], PLASTER),
      box('right', 'Right post', 'door-frame', [0.8, 1.25, 0], [0.4, 2.5, 0.22], PLASTER),
      box('lintel', 'Lintel', 'door-frame', [0, 2.3, 0], [1.2, 0.4, 0.22], PLASTER),
      box('trim', 'Trim', 'door-frame', [0, 2.08, 0], [1.24, 0.08, 0.26], WOOD, { collider: undefined }),
    ],
  },
  {
    id: 'stairs',
    name: 'Stairs',
    description: 'Five steps rising 1 m over 2 m, 1.5 m wide.',
    keywords: 'steps staircase climb',
    build: () => [
      empty('stairs', 'Stairs'),
      ...[0, 1, 2, 3, 4].map((i) => box(`step-${i + 1}`, `Step ${i + 1}`, 'stairs', [0, 0.1 * (i + 1), -0.8 + i * 0.4], [1.5, 0.2 * (i + 1), 0.4], STONE)),
    ],
  },
  {
    id: 'platform',
    name: 'Platform',
    description: 'A 3 by 3 m deck on four posts, 1 m high.',
    keywords: 'deck stage raised floor jump',
    build: () => [
      empty('platform', 'Platform'),
      box('deck', 'Deck', 'platform', [0, 0.9, 0], [3, 0.2, 3], PLANKS),
      ...([[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]] as const).map(([x, z], i) => box(`post-${i + 1}`, `Post ${i + 1}`, 'platform', [x, 0.4, z], [0.2, 0.8, 0.2], WOOD)),
    ],
  },
  {
    id: 'ramp',
    name: 'Ramp',
    description: 'A ramp rising 1 m over 3 m, 2 m wide.',
    keywords: 'slope incline wedge',
    build: () => [empty('ramp', 'Ramp'), box('slope', 'Slope', 'ramp', [0, 0.45, 0], [2, 0.2, 3.16], PLANKS, {}, [18.43, 0, 0])],
  },
  {
    id: 'fence',
    name: 'Fence',
    description: 'A wooden fence 2 m long and 1 m tall; pieces line up end to end.',
    keywords: 'fence railing barrier garden',
    build: () => [
      empty('fence', 'Fence'),
      box('post-left', 'Left post', 'fence', [-0.95, 0.5, 0], [0.12, 1, 0.12], WOOD),
      box('post-right', 'Right post', 'fence', [0.95, 0.5, 0], [0.12, 1, 0.12], WOOD),
      box('rail-low', 'Lower rail', 'fence', [0, 0.35, 0], [1.9, 0.1, 0.06], PLANKS),
      box('rail-high', 'Upper rail', 'fence', [0, 0.8, 0], [1.9, 0.1, 0.06], PLANKS),
    ],
  },
  {
    id: 'torch-post',
    name: 'Torch post',
    description: 'A post with a glowing torch on top that lights its surroundings.',
    keywords: 'torch lamp light fire post lantern',
    build: () => [
      empty('torch-post', 'Torch post'),
      shape('cylinder', 'post', 'Post', 'torch-post', [0, 0.8, 0], [0.12, 1.6, 0.12], WOOD),
      shape('cone', 'bowl', 'Bowl', 'torch-post', [0, 1.68, 0], [0.32, 0.2, 0.32], METAL, { collider: undefined }, [180, 0, 0]),
      EntitySchema.parse({
        id: 'flame', name: 'Flame', parent: 'torch-post', transform: { position: [0, 1.86, 0], scale: [0.22, 0.3, 0.22] },
        components: { mesh: { shape: 'sphere', color: '#ffb347', roughness: 1, castShadow: false } },
      }) as Entity,
      EntitySchema.parse({
        id: 'glow', name: 'Glow', parent: 'torch-post', transform: { position: [0, 2.05, 0] },
        components: { light: { kind: 'point', color: '#ffb05a', intensity: 6, range: 8 } },
      }) as Entity,
    ],
  },
  {
    id: 'sign',
    name: 'Sign',
    description: 'A signpost with a board 1.2 m wide.',
    keywords: 'signpost board notice marker',
    build: () => [
      empty('sign', 'Sign'),
      box('post', 'Post', 'sign', [0, 0.75, 0], [0.12, 1.5, 0.12], WOOD),
      box('board', 'Board', 'sign', [0, 1.35, 0.08], [1.2, 0.5, 0.06], PLANKS),
    ],
  },
]

function makeDoc(piece: Piece): ObjectDoc {
  const entities = piece.build().map((e) => {
    // `collider: undefined` above means "no collision" for thin trims.
    const components = { ...e.components } as Record<string, unknown>
    for (const key of Object.keys(components)) if (components[key] === undefined) delete components[key]
    return { ...e, components } as Entity
  })
  return { format: 'foliage.object', version: 1, id: `obj_kit_${piece.id.replaceAll('-', '_')}`, name: piece.name, description: piece.description, entities } as ObjectDoc
}

const DOCS = new Map<string, ObjectDoc>()

export interface KitItem {
  /** Virtual path: "Starter kit/crate.object.json". */
  path: string
  /** File name it gets in a project: "crate.object.json". */
  file: string
  name: string
  description: string
  keywords: string
}

export const KIT_ITEMS: readonly KitItem[] = PIECES.map((p) => ({ path: `${KIT_PREFIX}${p.id}.object.json`, file: `${p.id}.object.json`, name: p.name, description: p.description, keywords: p.keywords }))

export function isKitPath(path: string): boolean {
  return path.startsWith(KIT_PREFIX) || isKit2dPath(path)
}

/** The kit object at a virtual path, or null. */
export function kitDoc(path: string): ObjectDoc | null {
  if (isKit2dPath(path)) return kit2dDocAt(path)
  const cached = DOCS.get(path)
  if (cached) return cached
  const piece = PIECES.find((p) => `${KIT_PREFIX}${p.id}.object.json` === path)
  if (!piece) return null
  const doc = makeDoc(piece)
  DOCS.set(path, doc)
  return doc
}

/** Where a kit object goes in a project: "assets/objects/kit/crate.object.json". */
export function kitProjectPath(path: string): string {
  const ref = isKit2dPath(path) ? parseKitObjectPath(path, kit2dDefaults()) : null
  if (ref) return kit2dProjectPath(ref)
  return `${KIT_DIR}/${path.slice(KIT_PREFIX.length)}`
}
