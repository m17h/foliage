/** Engine RPC handlers for world building (the agent's `place_objects`). */
import { worldRpcSchemas, type WorldRpcMethods } from '@shared/objects/rpc'
import { random, scatterPoints } from '@shared/objects/place'
import { findEntity, topLevelOnly } from '@shared/scene-ops'
import { sceneStore } from '@/store/scene'
import { saveAsReusable, unlinkCopies } from './actions'
import { worldViewport } from './viewport-tools'

export const worldSchemas = worldRpcSchemas

const AXES = { x: 0, y: 1, z: 2 } as const

async function place(params: WorldRpcMethods['world.place']['params']): Promise<WorldRpcMethods['world.place']['result']> {
  const store = sceneStore.getState()
  const doc = store.doc
  if (!doc) throw new Error('No scene is open in the editor.')
  const viewport = worldViewport()
  if (!viewport) throw new Error('The viewport is not visible right now (a screen covers the world): place_objects needs it to find surfaces.')
  if (doc.mode === '2d') throw new Error('place_objects works in 3D scenes. In 2D, use create_entity or write the scene file.')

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
    const { center, radius, count, seed } = params.scatter
    // Footprints need the sources measured: place() measures them first.
    await viewport.placeAt(sources, [], {})
    const spacing = params.scatter.spacing ?? Math.max(...sources.map((s) => viewport.footprint(s)))
    spots = spots.concat(scatterPoints(center, radius, spacing, count, [], random(seed ?? 1)))
    turn = params.turn ?? 360
  }
  if (!spots.length) throw new Error('Give points [[x, z], ...] or a scatter {center, radius, count}.')
  const placed = await viewport.placeAt(sources, spots, { turn, size: params.size, lean: params.lean, parent: params.parent ?? null, seed: params.scatter?.seed })
  const short = params.scatter && placed.length < params.scatter.count ? ` (only ${placed.length} of ${params.scatter.count} fit at that spacing)` : ''
  return { summary: `Placed ${placed.length} in one undo step${short}. Each stands on the surface below it.`, placed: placed.slice(0, 200) }
}

export const worldHandlers = {
  'world.place': place,
}
