/**
 * `splat.world` (shared/splat/world-rpc.ts): the AI's path to everything the
 * "Play in it" section and the shaping tools do, through the same actions,
 * so its changes are steps of the world's undo like the user's.
 */
import { Box3, Vector3 } from 'three'
import { findEntity } from '@shared/scene-ops'
import { normalizeSplat } from '@shared/splat/component'
import { splatWorldRpcSchemas, type SplatWorldInfo, type SplatWorldRpcMethods } from '@shared/splat/world-rpc'
import type { EditOp, EditShape } from '@shared/splat/edit-ops'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { worldShapeToFile } from '../edit/tools'
import { buildSplatCollision, collisionStale, editorSplatWorlds, readCollisionFile, readCollisionSettings, setCollisionOverlay, setCollisionSettings, splatWorldStore } from './actions'
import { changeEdits, makeSplatLevel, readEdits, setSplatRealSize, setSplatUp, straightenSplat } from './level'

type Params = SplatWorldRpcMethods['splat.world']['params']

function splatOf(id: string) {
  const doc = sceneStore.getState().doc
  const e = doc ? findEntity(doc, id) : undefined
  const c = e ? normalizeSplat((e.components as { splat?: unknown }).splat) : null
  if (!e || !c) throw new Error(`"${id}" is not an object with a splat. Use describe_scene to find splat objects.`)
  return { e, c }
}

/** Waits for the collision to show up in the editor's splat world (after a build or a fix change). */
async function settled(id: string): Promise<void> {
  const world = editorSplatWorlds()?.world(id)
  if (world) await Promise.race([world.ready, new Promise((r) => setTimeout(r, 3000))])
}

async function info(id: string): Promise<SplatWorldInfo> {
  const { c } = splatOf(id)
  const file = await readCollisionFile(c.file).catch(() => null)
  const { edits } = await readEdits(c).catch(() => ({ edits: { ops: [] as unknown[] } }))
  await settled(id)
  const world = editorSplatWorlds()?.world(id) ?? null
  const fl = world?.floor() ?? null
  const stats = (file?.stats ?? {}) as Record<string, number>
  let bounds: SplatWorldInfo['bounds'] = null
  if (file?.bounds && world) {
    const m = world.toWorld()
    const box = new Box3(new Vector3(...file.bounds.min), new Vector3(...file.bounds.max)).applyMatrix4(m)
    const r = (v: Vector3): [number, number, number] => [Math.round(v.x * 100) / 100, Math.round(v.y * 100) / 100, Math.round(v.z * 100) / 100]
    bounds = { min: r(box.min), max: r(box.max) }
  }
  const stale = file?.mesh ? await collisionStale(id) : false
  const floor = file?.floor && fl ? { y: Math.round(fl.point.y * 1000) / 1000, up: [fl.up.x, fl.up.y, fl.up.z].map((v) => Math.round(v * 1000) / 1000) as [number, number, number], tilt: Math.min(file.floor.tilt, 180 - file.floor.tilt), levels: file.floor.levels, top: file.floor.top } : null
  const collision = file?.mesh || file?.built?.from === 'collider'
    ? { triangles: stats.triangles ?? 0, cameraTriangles: stats.cameraTriangles ?? 0, ms: stats.ms ?? 0, voxel: stats.voxel ?? 0, stale, from: file.built?.from ?? 'built' }
    : null
  const parts: string[] = []
  if (!collision) parts.push('No collision yet: action "make_level" (or "collision") makes it.')
  else parts.push(`Collision: ${collision.triangles.toLocaleString()} triangles at ${Math.round(collision.voxel * 100)} cm${collision.stale ? ' (out of date: it rebuilds by itself shortly)' : ''}.`)
  if (floor) parts.push(`Floor at y=${floor.y} m, ${floor.tilt < 0.5 ? 'level' : `tilted ${floor.tilt.toFixed(1)}°`}; ${floor.top.toFixed(1)} m of room above it${floor.levels.length ? `; flat levels at ${floor.levels.map((l) => `${l.height} m`).join(', ')}` : ''}.`)
  if (bounds) parts.push(`World box ${bounds.min.join(', ')} to ${bounds.max.join(', ')}.`)
  parts.push(`${edits.ops.length} edit${edits.ops.length === 1 ? '' : 's'}.`)
  return { summary: parts.join(' '), floor, collision, bounds, edits: edits.ops.length }
}

/** World-frame shapes of the AI's ops into the file's frame. */
function opsToFile(id: string, ops: EditOp[]): EditOp[] {
  const shape = (s: EditShape) => {
    const f = worldShapeToFile(id, s)
    if (!f) throw new Error('The splat object is not in the viewport yet; try again in a moment.')
    return f
  }
  return ops.map((op) => (op.op === 'keep' || op.op === 'delete' ? { ...op, shapes: op.shapes.map(shape) } : op))
}

async function view(id: string, size = 900): Promise<SplatWorldInfo> {
  const base = await info(id)
  const handle = getViewportHandle()
  if (!handle || !base.bounds) return { ...base, summary: base.summary + ' (No picture: no collision or no viewport.)' }
  const had = splatWorldStore.getState().overlay.includes(id)
  setCollisionOverlay(id, true)
  const [a, b] = [base.bounds.min, base.bounds.max]
  const center: [number, number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  const radius = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2
  handle.frameAround(center, radius)
  await new Promise((r) => setTimeout(r, 300))
  const shot = await handle.capture(size)
  if (!had) setCollisionOverlay(id, false)
  return { ...base, picture: { ...shot, note: 'The collision overlay: teal is ground a character can walk on, amber blocks.' } }
}

export const splatWorldHandlers = {
  'splat.world': async (p: Params): Promise<SplatWorldInfo> => {
    const id = p.entity
    splatOf(id)
    switch (p.action) {
      case 'info':
        return info(id)
      case 'view':
        return view(id, p.size)
      case 'make_level': {
        const r = await makeSplatLevel(id, { clean: p.clean, player: p.player })
        const i = await info(id)
        if (!r) return { ...i, player: null, summary: `The level was not finished: its collision build was stopped before it ended. Call make_level again. ${i.summary}` }
        return { ...i, player: r?.player ?? null, summary: `Made a level in ${((r?.ms ?? 0) / 1000).toFixed(1)} s${r?.cleaned ? ', cleaned up' : ''}${r && r.tilt > 0.3 ? `, straightened ${r.tilt}°` : ''}${r?.scaled ? `, scaled ×${r.scaled}` : ''}${r?.player ? `, player ${r.player} on the floor` : ''}. ${i.summary}` }
      }
      case 'collision': {
        const s = p.settings ?? {}
        const { c } = splatOf(id)
        const patch: Record<string, unknown> = {}
        for (const k of ['detail', 'ignoreAbove', 'solidity', 'holes'] as const) if (s[k] !== undefined) patch[k] = s[k]
        const toFile = (center: [number, number, number], size?: [number, number, number]) => {
          const shape = worldShapeToFile(id, size ? { kind: 'box', center, size } : { kind: 'sphere', center, radius: 1 })
          if (!shape) throw new Error('The splat object is not in the viewport yet; try again in a moment.')
          return shape
        }
        if (s.blockers) patch.blockers = s.blockers.map((b) => {
          const f = toFile(b.center, b.size)
          return f.kind === 'box' ? { center: f.center, size: f.size, ...(b.turn ? { turn: b.turn } : {}) } : null
        }).filter(Boolean)
        if (s.surfaces) patch.surfaces = s.surfaces.map((r) => {
          const f = toFile(r.center, r.size)
          return f.kind === 'box' ? { surface: r.surface, center: f.center, size: f.size } : null
        }).filter(Boolean)
        if (s.removed) patch.removed = s.removed.map((r) => {
          const f = worldShapeToFile(id, { kind: 'sphere', center: r.center, radius: r.radius })
          return f?.kind === 'sphere' ? { center: f.center, radius: f.radius } : null
        }).filter(Boolean)
        if (s.up) {
          await setSplatUp(id, s.up)
          return info(id)
        }
        if (Object.keys(patch).length) {
          const current = await readCollisionSettings(c.file)
          await setCollisionSettings(id, { ...current, ...patch }, 'Change collision (AI)')
        }
        await buildSplatCollision(id, { quiet: true })
        return info(id)
      }
      case 'edit': {
        const ops = opsToFile(id, p.ops ?? [])
        await changeEdits(id, 'Edit the splat (AI)', (edits) => {
          if (p.clear) edits.ops = []
          edits.ops.push(...ops)
          return edits
        })
        return info(id)
      }
      case 'straighten': {
        await straightenSplat(id)
        return info(id)
      }
      case 'size': {
        if (!p.points || !p.metres) throw new Error('size needs "points" (two world points) and "metres" (their real distance).')
        setSplatRealSize(id, p.points[0], p.points[1], p.metres)
        return info(id)
      }
    }
  },
}

export const splatWorldSchemas = splatWorldRpcSchemas
