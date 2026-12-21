/** Engine RPC handlers for world building (the agent's `place_objects`). */
import { worldRpcSchemas, type WorldRpcMethods } from '@shared/objects/rpc'
import { random } from '@shared/objects/place'
import { areaPoints, defaultSpacing, sheetFootprint, solidCollider, type Area, type Avoid, type Footprint } from '@shared/objects/place2d'
import { KIT2D_PREFIX } from '@shared/kit2d/catalog'
import { kitPathFor } from '@/kit2d/actions'
import { ensureObjects } from './library'
import { isObjectPath } from '@shared/objects/format'
import { parseSpriteSheet, IMAGE_EXTENSIONS } from '@shared/sprite'
import { addEntity, findEntity, generateEntityId, topLevelOnly } from '@shared/scene-ops'
import { setEntitiesLayer, sceneLayers } from '@shared/layers2d/ops'
import type { Entity, SceneDoc } from '@shared/scene'
import { readProjectText, projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { entitiesFor, materializeObject, saveAsReusable, unlinkCopies } from './actions'
import { worldViewport } from './viewport-tools'
import { splitModel } from './split-model'
import { amendKitScene } from '@/kit2d/actions'

export const worldSchemas = worldRpcSchemas

const AXES = { x: 0, y: 1, z: 2 } as const

async function place(params: WorldRpcMethods['world.place']['params']): Promise<WorldRpcMethods['world.place']['result']> {
  const store = sceneStore.getState()
  const doc = store.doc
  if (!doc) throw new Error('No scene is open in the editor.')
  if (doc.mode === '2d' && !params.arrange) return place2d(params, doc)
  if (params.arrange?.do === 'split') return split(params.arrange.ids)
  const viewport = worldViewport()
  if (!viewport) throw new Error('The viewport is not visible right now (a screen covers the world): place_objects needs it to find surfaces.')
  if (doc.mode === '2d') throw new Error('arrange works in 3D scenes; in 2D move objects with update_entity.')

  if (params.arrange) {
    const { ids, do: action } = params.arrange
    const missing = ids.filter((id) => !findEntity(doc, id))
    if (missing.length) throw new Error(`Unknown entity ids: ${missing.join(', ')}.`)
    if (action === 'save') {
      if (ids.length !== 1) throw new Error('save takes one entity id (its children come with it).')
      const file = await saveAsReusable(ids[0]!, params.arrange.file ? { path: params.arrange.file } : {})
      if (!file) throw new Error('Could not save it as a reusable object (see the editor message).')
      return { summary: `Saved as ${file}; the entity is now a linked copy of it (id unchanged, children are parts "${ids[0]}/<part>").`, placed: [], file }
    }
    if (action === 'unlink') {
      unlinkCopies(ids)
      return { summary: `Unlinked ${ids.length} ${ids.length === 1 ? 'copy' : 'copies'}: they are ordinary objects now.`, placed: [] }
    }
    store.select(topLevelOnly(doc, ids))
    if (action === 'ground') await viewport.standOnSurface(ids, { lean: params.lean })
    else if (action === 'align') viewport.align(AXES[params.arrange.axis ?? 'x'], params.arrange.edge ?? 'min')
    else viewport.distribute(AXES[params.arrange.axis ?? 'x'] as 0 | 2)
    const after = sceneStore.getState().doc!
    return {
      summary: `${action} done for ${ids.length} objects.`,
      placed: ids.map((id) => {
        const e = findEntity(after, id)!
        return { id, name: e.name, position: e.transform.position, on: '' }
      }),
    }
  }

  const sources = params.source === undefined ? [] : Array.isArray(params.source) ? params.source : [params.source]
  if (!sources.length) throw new Error('Give a source (reusable object, model or Shape) to place, or arrange to act on existing objects.')
  let spots: [number, number][] = (params.points ?? []).map((p) => [p[0], p[1]] as [number, number])
  let turn = params.turn ?? 0
  if (params.scatter) {
    const { count, seed } = params.scatter
    // Footprints need the sources measured: place() measures them first.
    await viewport.placeAt(sources, [], {})
    const spacing = params.scatter.spacing ?? Math.max(...sources.map((s) => viewport.footprint(s)))
    spots = spots.concat(areaPoints(scatterArea(params.scatter), count, spacing, { avoid: avoidList(params.avoid, doc, 'xz'), clearance: spacing / 2, seed: seed ?? 1 }))
    turn = params.turn ?? 360
  }
  if (!spots.length) throw new Error('Give points [[x, z], ...] or a scatter {center, radius, count}.')
  const placed = await viewport.placeAt(sources, spots, { turn, size: params.size, lean: params.lean, parent: params.parent ?? null, seed: params.scatter?.seed })
  const short = params.scatter && placed.length < params.scatter.count ? ` (only ${placed.length} of ${params.scatter.count} fit at that spacing)` : ''
  return { summary: `Placed ${placed.length} in one undo step${short}. Each stands on the surface below it.`, placed: placed.slice(0, 200) }
}

/** Each object's model becomes one object per part (one undo step each). */
async function split(ids: readonly string[]): Promise<WorldRpcMethods['world.place']['result']> {
  const placed: WorldRpcMethods['world.place']['result']['placed'] = []
  const said: string[] = []
  let file: string | undefined
  for (const id of ids) {
    const r = await splitModel(id)
    if (r.file) file = r.file
    said.push(`"${r.name}" (${id}) is now a group holding ${r.pieces.length} objects${r.file ? `, each a part of the new file ${r.file} (the model was one joined mesh, so its pieces have plain names: rename the ones that matter with one update_entity call, updates: [...])` : ', each showing its part of the same file'}.`)
    for (const p of r.pieces) placed.push({ id: p.id, name: p.name, position: p.position, size: p.size, on: '' })
  }
  return { summary: `${said.join(' ')} Collision and materials are kept; undo puts it back.`, placed: placed.slice(0, 200), ...(file ? { file } : {}) }
}

type PlaceParams = WorldRpcMethods['world.place']['params']

function scatterArea(scatter: NonNullable<PlaceParams['scatter']>): Area {
  return scatter.rect ? { rect: scatter.rect } : { center: scatter.center!, radius: scatter.radius! }
}

/** Avoided places; entity ids become discs around them (their scale, at least half a unit). */
function avoidList(avoid: PlaceParams['avoid'], doc: SceneDoc, plane: 'xz' | 'xy'): Avoid[] {
  const out: Avoid[] = []
  for (const a of avoid ?? []) {
    if (typeof a !== 'string') { out.push(a as Avoid); continue }
    const e = findEntity(doc, a)
    if (!e) throw new Error(`avoid: no entity "${a}".`)
    const [x, y, z] = e.transform.position
    out.push({ at: plane === 'xz' ? [x, z] : [x, y], radius: Math.max(0.5, Math.max(...e.transform.scale.map(Math.abs)) / 2) })
  }
  return out
}

const lowerExt = (s: string) => s.toLowerCase()
const isImage = (s: string) => IMAGE_EXTENSIONS.some((ext) => lowerExt(s).endsWith(ext))
const isArt = (s: string) => s.startsWith('builtin:') || lowerExt(s).endsWith('.sprite.json') || isImage(s)

async function imageSize(path: string): Promise<{ width: number; height: number }> {
  const response = await fetch(projectFileUrl(path), { cache: 'no-store' })
  if (!response.ok) throw new Error(`"${path}" does not exist.`)
  const bitmap = await createImageBitmap(await response.blob())
  const size = { width: bitmap.width, height: bitmap.height }
  bitmap.close()
  return size
}

/** Footprint of 2D art (a sheet, an image), or null for builtin: art, objects and Shapes. */
async function footprintOf(source: string): Promise<Footprint | null> {
  if (lowerExt(source).endsWith('.sprite.json')) {
    const text = await readProjectText(source)
    if (text === null) throw new Error(`"${source}" does not exist.`)
    const parsed = parseSpriteSheet(text)
    if (!parsed.ok) throw new Error(`${source}: ${parsed.error}`)
    const folder = source.includes('/') ? source.slice(0, source.lastIndexOf('/') + 1) : ''
    return sheetFootprint(parsed.sheet as Parameters<typeof sheetFootprint>[0], await imageSize(folder + parsed.sheet.image))
  }
  if (isImage(source)) {
    const size = await imageSize(source)
    return { width: size.width / 100, height: size.height / 100, pivot: [0.5, 0.5] }
  }
  return null
}

/**
 * 2D scenes: sprites (sheets, images, builtin: art), reusable objects or
 * Shapes at [x, y] spots or scattered by rules, in draw order by height on
 * screen in a top-down scene, optionally solid; one undo step.
 */
async function place2d(params: PlaceParams, doc: SceneDoc): Promise<WorldRpcMethods['world.place']['result']> {
  // A name wrapped in its own quotes ('"2D kit/bridge-rail"') is the name.
  const asked = (params.source === undefined ? [] : Array.isArray(params.source) ? params.source : [params.source]).map((s) => s.trim().replace(/^(["'])(.+)\1$/, '$2'))
  if (!asked.length) throw new Error('Give a source to place: 2D kit/<id>, a .sprite.json, an image, builtin: art, a .object.json or a Shape.')
  // Reusable objects (the 2D kit's "2D kit/<id>" in the scene's look and view, Starter kit pieces) are copied into the project first.
  const sources: string[] = []
  for (const source of asked) {
    const full = source.startsWith(KIT2D_PREFIX) && !isObjectPath(source) ? kitPathFor(source.slice(KIT2D_PREFIX.length)) : source
    if (!isObjectPath(full)) { sources.push(full); continue }
    const file = await materializeObject(full)
    if (!file) throw new Error(`"${source}" is not a 2D kit item or reusable object this project has (engine_reference("kit2d") lists the kit).`)
    await ensureObjects([file])
    sources.push(file)
  }
  if (params.layer) {
    const ids = sceneLayers(doc).map((l) => l.id)
    if (!ids.includes(params.layer)) throw new Error(ids.length ? `No layer "${params.layer}". Layers: ${ids.join(', ')}.` : 'This scene has no layers.')
  }
  const topdown = Math.abs(doc.gravity[0]) < 1e-6 && Math.abs(doc.gravity[1]) < 1e-6
  const prints = new Map<string, Footprint | null>()
  for (const source of sources) {
    if (!isArt(source) && !isObjectPath(source) && !entitiesFor(source, { position: [0, 0, 0] })) {
      throw new Error(`"${source}" cannot be placed in 2D: use a .sprite.json, an image, builtin: art, a .object.json or a Shape (box, sphere...).`)
    }
    prints.set(source, isArt(source) ? await footprintOf(source) : null)
  }
  const rng = random(params.scatter?.seed ?? 1)
  let spots: [number, number][] = (params.points ?? []).map((p) => [p[0], p[1]])
  if (params.scatter) {
    const spacing = params.scatter.spacing ?? Math.max(...sources.map((s) => { const fp = prints.get(s); return fp ? defaultSpacing(fp) : 1 }))
    const existing = doc.entities.filter((e) => !e.parent && (e.components.sprite || e.components.copyOf)).map((e) => [e.transform.position[0], e.transform.position[1]] as [number, number])
    spots = spots.concat(areaPoints(scatterArea(params.scatter), params.scatter.count, spacing, { avoid: avoidList(params.avoid, doc, 'xy'), existing, clearance: spacing / 2, seed: params.scatter.seed ?? 1 }))
  }
  if (!spots.length) throw new Error('Give points [[x, y], ...] or a scatter {rect | center + radius, count}.')
  const groups: Entity[][] = []
  const placed: { id: string; name: string; position: [number, number, number]; on: string }[] = []
  // As many points as sources (and no scatter): paired in order (a barrel here, a crate there); otherwise a random mix.
  const paired = !params.scatter && sources.length > 1 && sources.length === spots.length
  for (const [i, [x, y]] of spots.entries()) {
    const source = paired ? sources[i]! : sources[Math.floor(rng() * sources.length)]!
    const fp = prints.get(source) ?? null
    const size = Math.round((params.size ? params.size[0] + (params.size[1] - params.size[0]) * rng() : 1) * 1000) / 1000
    // Never z for draw order: top-down scenes sort by where things stand (sort2d "feet", set below).
    const z = 0
    let made: Entity[] | null
    if (isArt(source)) {
      const base = source.replace(/^builtin:/, '').split('/').pop()!.replace(/\.(sprite\.json|png|jpe?g|webp|gif)$/i, '')
      const components: Record<string, unknown> = { sprite: { image: source } }
      if (params.solid) components.collider = fp ? solidCollider(fp, topdown ? 'topdown' : 'side') : {}
      made = [{ id: generateEntityId(), name: base.charAt(0).toUpperCase() + base.slice(1), parent: params.parent ?? null, enabled: true,
        transform: { position: [x, y, z], rotation: [0, 0, 0], scale: [size, size, 1] }, components } as unknown as Entity]
    } else made = entitiesFor(source, { position: [x, y, z], scale: [size, size, 1] }, params.parent ?? null)
    if (!made) continue
    groups.push(made)
    placed.push({ id: made[0]!.id, name: made[0]!.name, position: [x, y, z], on: '' })
  }
  const names = [...new Set(placed.map((r) => r.name))]
  sceneStore.getState().commit(groups.length === 1 ? `Agent: add ${names[0]}` : `Agent: place ${groups.length} ${names.length === 1 ? names[0] : 'objects'}`, (d) => {
    let next = d
    for (const [root, ...parts] of groups) {
      const added = addEntity(next, root!)
      next = { ...added, entities: [...added.entities, ...parts] }
    }
    if (topdown && next.sort2d !== 'feet') next = { ...next, sort2d: 'feet' }
    return params.layer ? setEntitiesLayer(next, groups.map((g) => g[0]!.id), params.layer) : next
  })
  // 2D kit art: the scene sorts by feet and its untouched camera takes the look's pixels per unit (same undo step).
  if (sources.some((s) => s.startsWith('2D kit/') || s.startsWith('builtin:kit/'))) amendKitScene()
  const short = params.scatter && placed.length < params.scatter.count ? ` (only ${placed.length} of ${params.scatter.count} fit at that spacing outside the avoided places)` : ''
  const sizes = [...prints].filter(([, fp]) => fp).map(([s, fp]) => `${s.split('/').pop()} ${fp!.width.toFixed(2)} x ${fp!.height.toFixed(2)} units`)
  return {
    summary: `Placed ${placed.length} in one undo step${short}.${topdown ? ` The scene sorts by where things stand (sort2d "feet")${doc.sort2d === 'feet' ? '' : ', turned on in this step'}: never use z for that.` : ''}${params.solid ? ' Each has a static collider.' : ''}${sizes.length ? ` Sizes: ${sizes.join('; ')}.` : ''}`,
    placed: placed.slice(0, 200),
  }
}

export const worldHandlers = {
  'world.place': place,
}
