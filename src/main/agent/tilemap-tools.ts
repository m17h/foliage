/**
 * Agent tools for tilemaps (2D worlds): make one from a starting map, change
 * it in bulk, and look at it with coordinates. They run in the live editor
 * (undoable, visible at once). Op fields, terrains, files and game code:
 * engine_reference("tilemaps").
 */
import { z } from 'zod'
import { tilemapRpcSchemas, type TilemapRpcMethods } from '../../shared/tilemap/rpc'
import { TilemapOpSchema } from '../../shared/tilemap/ops'
import { STARTS } from '../../shared/tilemap/generate'
import { BUILTIN_TERRAINS } from '../../shared/tilemap/terrains'
import { compactTool, referenceText } from './compact-tools'
import type { EngineInvoker } from './types'

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

async function call(fn: () => Promise<Content[]>) {
  try {
    return { content: await fn() }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}

const image = (map: { base64: string; mimeType: string } | null): Content[] => (map ? [{ type: 'image', data: map.base64, mimeType: map.mimeType }] : [])

const terrainList = (view: 'top' | 'side') =>
  BUILTIN_TERRAINS.filter((t) => t.view === view)
    .map((t) => `${t.id}${t.kind === 'ground' || t.kind === 'solid' ? '' : ` (${t.kind})`}${[t.blocks && 'blocks', t.oneWay && 'one-way', t.ladder && 'ladder', t.water && 'water', t.hazard && 'hazard'].filter(Boolean).map((f) => `, ${f}`).join('')}`)
    .join('; ')

export const TILEMAP_REFERENCE_INTRO = `2D worlds are tilemaps: an object with a \`tilemap\` component pointing at tilemaps/<name>.tilemap.json (size, look classic 16 px | rich 32 px tiles, view top|side, layers, terrains used, marked places) and its folder of 32x32 chunk files. One cell = 1 world meter. Cells: x right, y DOWN from the top-left cell (as text grids read); the object sits at the map's top-left corner, so world x = objX + x + 0.5, world y = objY - y - 0.5.
Paint TERRAINS, not tiles: edges, corners, transitions between any terrains, variants and animation are chosen when drawing. Ground terrains blend by priority (grass over path over dirt over sand over water). Walls (stone-wall, wood-wall, plaster-wall, cave-wall) get a face on their south side and a top drawn above characters; make the top row of a room's wall face-height + 1 thick (the room op does). Cliffs: plateau tops are walkable, faces block. Objects (oak, pine, birch, palm, boulder) cover several cells from their anchor (bottom center): trunk below characters, canopy above. Decor (flowers, tufts, pebbles, mushrooms, reeds, lilies, crops, torch...) goes on the details layer.
Layers (top-down): ground, details, walls, on-walls (torches; below characters), above (over them). Side view: back (no collision), ground, details, front. A terrain goes to its usual layer unless layer is given.
Top-down terrains: ${terrainList('top')}.
Side-view terrains: ${terrainList('side')}.
Starting maps: ${STARTS.map((s) => `${s.id} (${s.view}, ${s.size.join('x')}): ${s.description}`).join(' ')}
Marked places (map file "places", cells): player-start, building (rect, facing = door side), door, yard, plaza, path (points), forest-edge, room, camp, field, water-edge, clearing, tree, prop, enemy, item, chest, spawn, exit. tilemap_create leaves them empty and lists them (dress: true fills them with ready-made 2D kit things). Put this game's own things there: the populate op with object (a reusable object path) puts one on each matching place, or place_objects at their coordinates; populate without object uses the 2D kit.
Your own tiles (a game's own ground, walls, ledges): an autotile set is a PNG plus \`<name>.tileset.json\` ({type: "autotile", rule: "blob47" | "corner16", tileSize: [32, 32], image (beside it), columns, tiles: [{id (index in the image, row-major), mask (blob47: neighbours N 1, NE 2, E 4, SE 8, S 16, SW 32, W 64, NW 128; a diagonal counts only with both its sides) | corners [NW, NE, SW, SE] 0/1 (corner16)}], variants: {"<id>": [other ids drawn the same place, picked per cell]}, pattern?: {size: 2-8, tiles: [ids row-major]} (whole tiles by position: pieces of one seamless field, so a big area shows no tile grid; pixel_generate writes it), diagonals?: true (blob47 seen from above: where the edge goes down one cell at a time, straight diagonals cut from the set's own edges instead of steps, so slanted paths and round ponds look right; pixel_generate writes it; a map's terrain can say otherwise), blocks?, oneWay?, water?, hazard?, surface? (grass, stone, wood, sand...), cycles?}); pixel_generate kind "autotile" writes one, or paint it with your own script. The whole set is ONE terrain: paint it as "<file>#<terrain>" ("art/tiles/rock.tileset.json#rock") with any op (fill, grid legend, path...); the map lists it once under its short name, which works in later ops too. Side view: it is solid ground unless the file says oneWay (a ledge you jump up through), water, hazard or blocks: false; top-down: floor. Any PNG also works as single tiles "<image>/<index>".
Collision comes from tiles: solid tiles are merged boxes; one-way tiles act as OneWayPlatform, ladders as Ladder, water and hazard tiles are triggers tagged water / hazard; PlatformerCharacter and TopDownCharacter work on them as they are. Footsteps sound like the tile underfoot.
Map settings: change them with the settings op ({op: "settings", water: {waves: 0.8}}), not by rewriting the map file: fields not given stay as they are (values the user set by hand too), water and sway merge key by key, null takes one away. A running or paused game shows the change at once.
Living water: the map's "water" (side and top view) makes its water tiles reflect, wave when things fall in and wobble what is under them; {} is the usual look, settings and game code (game.water.surfaceAt, splash) in engine_reference("water"). New maps have "water": {}; water: null gives plain water tiles. Example: {op: "settings", water: {"strength": 0.6, "waves": 0.8, "clearness": 0.6}}.
Torch and lava tiles give 2D light by themselves in lit scenes (merged per 4x4 cells, nearest shown); tileLight (0..3, default 1; 0 off) sets how strongly, tileLightReach (0.5..3) how far. Light objects still work for other light. With the scene's 2D shadows on, walls and solid tiles block light (blocksLight: false lets light through the whole map; per terrain: its blocksLight in the map file); things the map dressing places (pillars, crates, barrels, rocks, buildings) have sprite.occluder.
Color cycling: the map's "cycles" (same fields as sprite sheet cycles, engine_reference("sprites")) moves tile colors along a ramp over game time, so water and lava flow without frames; an outside *.tileset.json may carry its own "cycles". Built-in water and lava tiles are not drawn in bands, so give them a short cycle (back-and-forth, slow, smooth), not a long loop: water its lighter tones, lava its orange and a hotter one.
Plants sway with the scene's wind and bend when walked through when the map has sway { amount 0..2 (1), touch 0..1 (0.7) }: tufts, flowers, reeds, crops, bushes and trees lean, vines and chains swing, tall grass ripples. New maps have it; maps without it keep still plants. Grass, flowers, reeds, bushes and trees the dressing places as objects sway too (sprite.sway; hanging things from their top). Check it with play_game frames.
Game code (game.tilemap): infoAt(x, y) {terrain, blocks, oneWay, ladder, water, hazard, slope, surface, cost}, terrainAt(x, y, layer?), isWalkable(x, y), blocked(x, y), findPath(from, to, {diagonal?, avoid?}) -> Vector3[] | null (enemies, click-to-move), setTerrain(x, y, terrain, layer?) and fillCells(cx, cy, w, h, terrain, layer?) while playing (doors, crops), places(kind?, tag?) -> {id, kind, tags, cell, world, size, points}, place(id), findSpot({size, near, radius, on, avoid, kind, tag}), markBlocked(x, y, size), cellAt(x, y), cellToWorld(cx, cy), onChange(fn). x, y are world meters.
Files by hand: the chunk text is 32 rows of 32 two-character cells ("01" = the map's first terrain, ".." empty) under "@<layer>" lines; prefer tilemap_edit (grid op for exact layouts).
A big level: tilemap_create (blank or a layout, size like [160, 120]), then one tilemap_edit with many ops (paths between places, a river with bank:"sand", rooms with doors, scatter decor and trees, a grid for a special spot), then tilemap_view (region to zoom) to check.`

export function tilemapReference(): string {
  return referenceText('tilemap_edit ops: {op, ...fields}', z.array(TilemapOpSchema), { discriminator: 'op', intro: TILEMAP_REFERENCE_INTRO })
}

export function tilemapTools(invoke: EngineInvoker) {
  const s = tilemapRpcSchemas
  return [
    compactTool(
      'tilemap_create',
      'Make a 2D world (tilemap): blank, or a generated layout with paths, water, walls and empty marked places (player start, building plots) for your own things. Returns facts and a picture with cell coordinates.',
      s['tilemap.create'].shape,
      {},
      (p) => call(async () => {
        const r = (await invoke('tilemap.create', p)) as TilemapRpcMethods['tilemap.create']['result']
        return [{ type: 'text', text: r.summary }, ...image(r.map)]
      }),
    ),
    compactTool(
      'tilemap_edit',
      'Change a tilemap in one undoable step, ops in order: fill, erase, replace, path (roads, rivers), room (walls, doors), scatter, stamp, grid (text rows + legend), place/unplace, populate, settings (water, sway, light: merged); grow resizes first. Cells x right, y down, within ±8192; at most 16,777,216 cells per op and 33,554,432 per call; a failed call changes nothing; locked maps refuse. Fields: engine_reference("tilemaps").',
      s['tilemap.edit'].shape,
      { loose: { ops: 'Ops {op, ...}' }, topic: 'tilemaps' },
      (p) => call(async () => {
        const r = (await invoke('tilemap.edit', p)) as TilemapRpcMethods['tilemap.edit']['result']
        return [{ type: 'text', text: `${r.lines.join('\n')}\n${r.summary}` }, ...image(r.map)]
      }),
    ),
    compactTool(
      'tilemap_view',
      'See a tilemap as drawn, with cell coordinates and marked places; region zooms; probe says what is at cells.',
      s['tilemap.view'].shape,
      {},
      (p) => call(async () => {
        const r = (await invoke('tilemap.view', p)) as TilemapRpcMethods['tilemap.view']['result']
        return [{ type: 'text', text: `${r.caption}\n${r.summary}${r.probes.length ? `\nprobes: ${r.probes.join('; ')}` : ''}` }, ...image(r.map)]
      }),
    ),
  ]
}

export function tilemapToolLabels(p: Record<string, unknown>): Record<string, string> {
  const ops = Array.isArray(p.ops) ? p.ops.map((o) => (o && typeof o === 'object' ? String((o as { op?: unknown }).op ?? '') : '')).filter(Boolean) : []
  return {
    tilemap_create: `Create map ${JSON.stringify(typeof p.name === 'string' ? p.name : typeof p.start === 'string' ? p.start : '')}`,
    tilemap_edit: `Edit map: ${ops.slice(0, 4).join(', ')}${ops.length > 4 ? '…' : ''}`,
    tilemap_view: 'View map',
  }
}
