/** Engine RPC handlers for tilemaps (see shared/tilemap/rpc). Edits go through the tilemap store: live and undoable. */
import { tilemapRpcSchemas, type TilemapRpcMethods } from '@shared/tilemap/rpc'
import { tilemapSummary } from '@shared/tilemap/summary'
import { cellInfo } from '@shared/tilemap/query'
import { checkPlacesReach } from '@shared/tilemap/reach'
import type { SideFinishReport } from '@shared/tilemap/generate-side'
import { loadedResolver, sheetProblems } from '@runtime/tilemap/sheets'
import { readProjectBytes } from '@/tilemap/views'
import { startInfo } from '@shared/tilemap/generate'
import type { TilemapOp } from '@shared/tilemap/ops'
import type { EngineCapture } from '@shared/engine-rpc'
import { canvasPngBase64 } from '@/terrain/map-image'
import { createTilemap, dressPlaces, resizeTilemapEdges, runTilemapOps, sceneTilemaps, tilemapOfEntity } from '@/tilemap/actions'
import { getTilemap, openTilemap, type OpenTilemap } from '@/tilemap/store'
import { drawMapPicture } from '@/tilemap/map-picture'
import { discardLastWorldStep } from '@/terrain/store'
import { refuseLockedForAi } from './locks'
import { gameRulesLine } from '@shared/gameplay/game-rules'
import { sceneStore } from '@/store/scene'
import { applyPaletteInput } from '@/palette/store'
import { activePalette, PaletteInputSchema, paletteSummary } from '@shared/kit2d/palette'

/** The places a new map leaves for the game's own things, by kind, with the exit a side-view level needs. */
function emptyPlaces(map: OpenTilemap, origin: readonly [number, number, number]): string {
  const byKind = new Map<string, string[]>()
  for (const p of map.doc.places) {
    if (p.kind === 'player-start') continue
    const spots = byKind.get(p.kind) ?? []
    const at = p.points?.length ? '' : p.w && p.h ? `[${origin[0] + p.x}, ${origin[1] - p.y - p.h}] ${p.w}x${p.h}` : `[${origin[0] + p.x + 0.5}, ${origin[1] - p.y - 1}]`
    spots.push(at)
    byKind.set(p.kind, spots)
  }
  if (!byKind.size) return ''
  const list = [...byKind].map(([kind, spots]) => `${spots.length} ${kind}${spots[0] ? ` (${spots.filter(Boolean).slice(0, 6).join(', ')}${spots.length > 6 ? '...' : ''})` : ''}`)
  const exit = byKind.has('exit') ? ' The level has no way to end yet: the thing at the exit needs a Teleport with "Ends the level" (endsLevel).' : ''
  return `
Marked places, still empty (world meters, feet or lower left corner and size): ${list.join('; ')}. They are for things made for this game: place_objects at these spots, or tilemap_edit populate with object. The layout is only a start: move, reshape or erase what doesn't suit.${exit}`
}

/** What the map's colors are, and the one call that makes them this game's. */
function paletteNote(): string {
  const doc = activePalette()
  if (!doc || !Object.keys(doc.colors).length) return `${paletteSummary(doc)} These are the engine's default tile colors, the same in every game: give built-in tiles this game's own (set_environment palette, colors per group from your art direction), or paint its own tile sets (engine_reference("making")).`
  return paletteSummary(doc)
}

type Handlers = { [M in keyof TilemapRpcMethods]: (params: TilemapRpcMethods[M]['params']) => Promise<TilemapRpcMethods[M]['result']> }

export const tilemapSchemas = tilemapRpcSchemas

async function resolve(id: string | undefined): Promise<{ id: string; name: string; map: OpenTilemap; origin: [number, number, number] }> {
  let target = id ? tilemapOfEntity(id) : null
  if (id && !target) throw new Error(`Entity "${id}" has no tilemap. Tilemaps in the scene: ${sceneTilemaps().map((t) => t.entity.id).join(', ') || 'none (make one with tilemap_create)'}.`)
  if (!target) {
    const all = sceneTilemaps()
    if (!all.length) throw new Error('The scene has no tilemap. Make one with tilemap_create.')
    if (all.length > 1) throw new Error(`The scene has ${all.length} tilemaps; say which (map): ${all.map((t) => `${t.entity.id} (${t.entity.name})`).join(', ')}.`)
    target = all[0]!
  }
  const map = await openTilemap(target.file)
  if (!map) throw new Error(`Tilemap "${target.file}" could not be opened.`)
  const p = target.entity.transform.position
  return { id: target.entity.id, name: target.entity.name, map, origin: [p[0], p[1], p[2]] }
}

async function picture(map: OpenTilemap, region?: { x: number; y: number; w: number; h: number }, marks?: [number, number][]): Promise<{ map: EngineCapture; caption: string }> {
  const resolver = await loadedResolver(map.doc, readProjectBytes)
  const pic = drawMapPicture(map.doc, map.data, { region, marks, resolver })
  return { caption: pic.caption, map: { mimeType: 'image/png', base64: canvasPngBase64(pic.canvas), width: pic.canvas.width, height: pic.canvas.height } }
}

/** What a new side-view level promises, checked on the map as made: its ends, reach, the exit. */
async function levelLine(map: OpenTilemap, settled: SideFinishReport | undefined, edges: boolean, exitDoor: boolean): Promise<string> {
  // Very large maps: the generator checked them already; skip the second pass.
  if (map.doc.size[0] * map.doc.size[1] > 4_000_000) return `
Level: ${edges ? 'walls at both ends' : 'open ends'}.`
  const resolver = await loadedResolver(map.doc, readProjectBytes)
  const { problems, pits } = checkPlacesReach(map.doc, map.data, { info: (x, y) => cellInfo(map.doc, map.data, resolver, x, y), pits: true })
  const moved = settled?.moved.length ? ` (the generator moved ${settled.moved.length} onto the ground or within reach)` : ''
  const reach = problems.length
    ? `${problems.length} marked places fail the reach check: ${problems.slice(0, 6).map((q) => `${q.id} ${q.x},${q.y} ${q.problem}`).join('; ')}.`
    : `Every marked place rests on the ground and is reachable from the start with one 3 m jump${moved}.`
  const exit = exitDoor ? ' The exit door ends the level (its Teleport "Ends the level": "Level complete!", then the scene starts over); set its Scene to go on to another level.' : ''
  const holes = pits.length
    ? ` ${pits.length} pit${pits.length > 1 ? 's' : ''} a short hop can't climb out of (a player who taps jump is stuck): ${pits.slice(0, 4).map((q) => `cells ${q.x0}-${q.x1}, row ${q.y1}`).join('; ')}; give each a step one cell high or make it shallower.`
    : ' No pit needs a held jump to get out of.'
  return `
Level: ${edges ? 'walls at both ends' : 'open ends (the player can fall off them)'}. ${reach}${holes}${exit} A 3 m jump climbs 3 cells, a short hop 1: keep coins and ledges you add within that, and pits you dig one cell deep or stepped.`
}

export const tilemapHandlers: Handlers = {
  async 'tilemap.create'(p) {
    // The game's colors first, so the map and its dressing are drawn in them.
    const paletteLine = p.palette !== undefined ? await applyPaletteInput(PaletteInputSchema.parse(p.palette)) : null
    const made = await createTilemap({ start: p.start, name: p.name, size: p.size, look: p.look, seed: p.seed, view: p.view, dress: p.dress === true, rough: p.rough, edges: p.edges, select: false })
    const map = getTilemap(made.file)!
    const entity = tilemapOfEntity(made.id)!.entity
    const origin = entity.transform.position as [number, number, number]
    const { map: shot } = await picture(map)
    const d = made.dress
    const dressed = d ? `
Dressed: ${d.placed.length} of ${d.asked} 2D kit things placed on the marked places${d.placed.length ? ` (${[...new Set(d.placed.map((x) => x.name))].slice(0, 12).join(', ')})` : ''}.${d.missing.length ? ` Could not place: ${d.missing.slice(0, 6).join('; ')}.` : ''}` : emptyPlaces(map, origin)
    const scene = sceneStore.getState().doc
    const camera = made.moved.camera ? scene?.entities.find((e) => e.id === made.moved.camera) : undefined
    const follows = !!(camera?.components.behaviors as Record<string, unknown> | undefined)?.FollowCamera2D
    const at = camera ? ` to [${camera.transform.position[0]}, ${camera.transform.position[1]}]` : ''
    const startLine = `
Player start: world [${made.start[0]}, ${made.start[1]}] (feet). ${made.moved.player.length ? `Moved there: ${made.moved.player.join(', ')}.` : 'No player character yet: put the player there (set_up_character then makes it one).'} ${camera ? `The camera "${camera.name}" was moved${at}, looking at the start${follows ? ' and following inside the map' : ' (it does not follow anyone yet; set_up_character adds FollowCamera2D)'}.` : 'The scene has no 2D camera to move.'}${made.moved.removed?.length ? ` Removed the starter ground strip ${made.moved.removed.map((n) => `"${n}"`).join(', ')}: the map's tiles are the ground now (left in, it was a solid slab through the level).` : ''}`
    const level = map.doc.view === 'side' && p.start !== 'blank' ? await levelLine(map, made.settled, p.edges !== false, d?.placed.some((x) => /exit/i.test(x.name)) ?? false) : ''
    const rules = made.rules ? `
Added ${gameRulesLine(made.rules.goal)} (on "${made.rules.on}"; its card sets the goal, lives, time limit and screen texts).` : ''
    return { summary: `${tilemapSummary(entity.name, made.id, made.file, map.doc, map.data, origin)}${dressed}${startLine}${level}${rules}\nStarting map: ${startInfo(p.start)?.description ?? p.start}\n${paletteLine ?? paletteNote()}`, id: made.id, file: made.file, map: shot }
  },

  async 'tilemap.edit'(p) {
    const t = await resolve(p.map)
    const ops = (p.ops ?? []) as TilemapOp[]
    if (!ops.length && !p.grow) throw new Error('Give ops, grow, or both.')
    // A map object the user locked (or that sits in a locked group or on a locked layer) keeps its tiles.
    refuseLockedForAi(p, t.id, 'its tiles were not changed')
    const grown = p.grow ? await resizeTilemapEdges(t.map.path, p.grow) : null
    const tileOps = ops.filter((o) => o.op !== 'populate')
    let lines: string[] = []
    try {
      lines = tileOps.length ? await runTilemapOps(t.map.path, tileOps, `AI: edit ${t.name}`) : []
    } catch (error) {
      // All or nothing: the growing goes too.
      if (grown) discardLastWorldStep(t.map.path)
      throw error
    }
    if (grown) lines.unshift(`grow: now ${grown.size[0]} x ${grown.size[1]} cells (new space has the main ground; the map object moved when the left or top edge did)`)
    for (const op of ops) {
      if (op.op !== 'populate') continue
      const r = await dressPlaces(t.id, { kinds: op.kind, tag: op.tag, object: op.object, seed: op.seed })
      lines.push(`populate: ${r.placed.length} of ${r.asked} placed${r.placed.length ? ` (${[...new Set(r.placed.map((x) => x.name))].slice(0, 8).join(', ')})` : r.asked ? '' : ' (no matching places)'}${r.missing.length ? `; could not place ${r.missing.slice(0, 6).join('; ')}` : ''}`)
    }
    const map = getTilemap(t.map.path)!
    // A tile set that can't be read draws nothing: said here, not left to be found in a picture.
    await loadedResolver(map.doc, readProjectBytes)
    for (const problem of sheetProblems(map.doc)) lines.push(`Not drawn: ${problem}`)
    return { summary: tilemapSummary(t.name, t.id, map.path, map.doc, map.data, t.origin, 30), lines, map: p.view ? (await picture(map)).map : null }
  },

  async 'tilemap.view'(p) {
    const t = await resolve(p.map)
    const region = p.region ? { x: p.region[0], y: p.region[1], w: p.region[2], h: p.region[3] } : undefined
    const { map, caption } = await picture(t.map, region, p.probe as [number, number][] | undefined)
    const resolver = await loadedResolver(t.map.doc, readProjectBytes)
    const probes = (p.probe ?? []).map(([x, y]) => {
      const info = cellInfo(t.map.doc, t.map.data, resolver, Math.floor(x), Math.floor(y), false)
      const flags = ['blocks', 'oneWay', 'ladder', 'water', 'hazard'].filter((k) => info[k as 'blocks'])
      return `${x},${y}: ${info.layers.map((l) => `${l.layer} ${l.terrain}`).join(', ') || 'empty'}${flags.length ? ` (${flags.join(', ')})` : ''}`
    })
    return { summary: tilemapSummary(t.name, t.id, t.map.path, t.map.doc, t.map.data, t.origin), caption: [caption, ...sheetProblems(t.map.doc).map((problem) => `Not drawn: ${problem}`)].join('\n'), map, probes }
  },
}
