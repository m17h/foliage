/**
 * Tilemaps (2D worlds) in Make and Find: plain data. The pictures (drawn
 * from real generated maps) and the openers `tilemap-painter` and
 * `tilemap-size` are registered by `tilemap/learn.ts` when the editor starts.
 */
import { registerHowTos, type HowTo } from '../howto'

export const TILEMAP_HOWTOS: HowTo[] = [
  {
    id: 'world.tilemap',
    group: 'world',
    modes: ['2d'],
    title: 'Tile map',
    sentence: 'A big 2D world of tiles: paint grass, paths, water and walls, and every edge and corner fits by itself.',
    where: 'Add › Tilemap…',
    asks: ['tile map', 'tilemap', 'rpg map', 'zelda map', 'pokemon map', 'make a map', 'top down map', 'level map', '2d world', 'ground tiles', 'tileset', 'autotile', 'make a level', 'stardew map', 'grass and paths'],
    keywords: 'tilemap tileset tiles grid autotile map level',
    make: { add: 'tilemap' },
    ask: 'Make a large top-down map for this scene with tilemap_create (a village), then add a river with sandy banks and a path to a clearing in the woods.',
    preview: { kind: 'drawn', id: 'tilemap' },
    since: '2026-11-14',
  },
  {
    id: 'world.tile-painter',
    group: 'world',
    modes: ['2d'],
    title: 'Paint tiles',
    sentence: 'Paint terrains on a tile map with a brush, a rectangle or a fill, place tiles from a sheet, or copy an area and stamp it elsewhere; Shift erases and every stroke can be undone.',
    where: 'Select the tile map › the brushes at the top left of the view',
    asks: ['paint tiles', 'tile brush', 'draw the map', 'paint the ground', 'paint grass', 'add a path', 'erase tiles', 'fill with water', 'tile painter', 'edit the map', 'place tiles', 'copy part of the map', 'stamp tiles', 'tiles from a sheet'],
    keywords: 'brush paint tiles eraser fill rectangle pick stamp copy sheet tileset single tile',
    make: { open: 'tilemap-painter' },
    ask: 'Paint a winding dirt path from the player start to the village square on the tile map, and a pond with a sandy shore beside it.',
    preview: { kind: 'drawn', id: 'tilemap-paint' },
    since: '2026-11-14',
    tour: [
      { target: '[data-testid="tile-tool-paint"]', say: 'The brush: drag on the map to paint; edges fit as you go.' },
      { target: '[data-testid="tile-more-terrains"]', say: 'Every terrain and tile, as pictures you can search.' },
      { target: '[data-testid="tile-tool-stamp"]', say: 'Stamp: tiles from a sheet, or an area you copied with the tool below it.' },
      { target: '[data-testid="tile-options"]', say: 'Size and the layer it paints on; Done puts the brush away.' },
    ],
  },
  {
    id: 'world.tilemap-starts',
    group: 'world',
    modes: ['2d'],
    title: 'Starting maps',
    sentence: 'A village, forest, cave, dungeon, island, farm or house, or platformer hills, caves and castles, ready in one step.',
    where: 'Add › Tilemap… › pick a starting map',
    asks: ['village', 'dungeon', 'forest map', 'cave level', 'island map', 'farm map', 'castle level', 'platformer level', 'house interior', 'make a town', 'starting map', 'random map', 'generate a map', 'procedural map', 'dungeon generator'],
    keywords: 'village dungeon forest cave island farm interior hills castle generate procedural',
    make: { add: 'tilemap' },
    ask: 'Start this 2D scene from the Dungeon rooms map with tilemap_create, then put a chest and two enemies in the last room.',
    preview: { kind: 'drawn', id: 'tilemap-starts' },
    since: '2026-11-14',
  },
  {
    id: 'world.tileset',
    group: 'world',
    modes: ['2d'],
    title: 'Use your own tileset',
    sentence: 'Bring in a tileset image: an autotile set paints like the built-in terrains, any sheet gives single tiles.',
    where: 'Assets › Import…, then the tile brushes › … › From this project',
    asks: ['import a tileset', 'use my tileset', 'my own tiles', 'tileset image', 'add tiles', 'custom tiles', 'load a tileset', 'blob tileset', 'wang tiles'],
    keywords: 'tileset import sheet autotile blob47 corner16',
    make: { open: 'tilemap-painter' },
    ask: 'Make a 47-tile autotile set for a mossy stone floor in our tile size with pixel_generate, then paint the castle courtyard on the tile map with it.',
    preview: { kind: 'drawn', id: 'tilemap-paint' },
    since: '2026-11-14',
  },
  {
    // 2D only: the map's size is the world's size (3D: core.ts, "world.bigger-3d").
    id: 'world.bigger',
    group: 'world',
    modes: ['2d'],
    title: 'Make the world bigger',
    sentence: 'Grow or shrink a tile map on any side from the Tilemap section (More › Size), then paint the new space or ask the AI to fill it.',
    where: 'Select the tile map › Tilemap › More › Size',
    asks: ['make the map bigger', 'bigger world', 'more space', 'extend the level', 'make the level longer', 'map is too small', 'level is too small', 'resize the map', 'world size', 'bigger map'],
    keywords: 'size extend grow bounds edges resize',
    make: { open: 'tilemap-size' },
    ask: 'Make the map twice as big and fill the new space so it feels like the rest: more woods, a second path and a lake.',
    preview: { kind: 'drawn', id: 'tilemap-bigger' },
  },
  {
    id: 'world.tile-light',
    group: 'world',
    modes: ['2d'],
    title: 'Light from torch and lava tiles',
    sentence: 'Wall torches and lava painted on a tile map light what is around them in dark 2D scenes. Turn it up, down or off with Tile light.',
    where: 'Select the tile map › Tilemap › More › Tile light',
    asks: ['torches dont give light', 'torch tiles are dark', 'cave is too dark', 'lava should glow', 'tile light', 'make the torches brighter', 'turn off torch light'],
    keywords: 'light torch lava glow dark cave dungeon night tiles brightness',
    make: { open: 'tilemap-light' },
    ask: 'The cave is too dark: add torches along the walls so the path is lit, and check it in Play.',
  },
]

registerHowTos(TILEMAP_HOWTOS)
