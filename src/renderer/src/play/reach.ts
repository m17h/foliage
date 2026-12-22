/**
 * What can't be changed by hand yet (shared/reach.ts): puts together the
 * scene, the project's code and what the running game tells, for the quiet
 * line under the Objects panel and for play_game's report. Looked at a few
 * seconds into Play, when it is paused and when an agent tests; the scene's
 * own part also while nothing runs.
 */
import { Box3, Matrix4, Vector3 } from 'three'
import { create } from 'zustand'
import type { SceneDoc } from '@shared/scene'
import type { FileNode } from '@shared/project'
import { reachFindings, type ReachFacts, type ReachFinding, type ReachLevel } from '@shared/reach'
import { fitBounds, modelFit } from '@runtime/render/models/fit'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'
import { playStore } from '@/store/play'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { countPieces, type FoundPiece } from '@/world/split-pieces'
import { worldMatrix } from '@/world/transforms'
import { reachFacts } from './controller'
import { madeAt } from './edit/actions'

interface ReachState {
  /** What to show: found, not said to be fine. */
  findings: ReachFinding[]
}
export const useReach = create<ReachState>(() => ({ findings: [] }))

/** A model covering less of the scene than this is a thing in it, not the level. */
const LEVEL_SHARE = 0.5
/** So many separate things (more than the scene has objects) make one model a level in one piece. */
const LEVEL_THINGS = 6
/** Bigger models are left alone (looking would take long). */
const MAX_TRIANGLES = 400_000

// --- the scene's part ---------------------------------------------------------------------------

const counted = new Map<string, Promise<number>>()

/** A sheet lying there (water glints, painted lines, decals) is no thing a person wants to pick up. */
const flat = (p: FoundPiece) => p.max[1] - p.min[1] < 0.02 * Math.max(p.max[0] - p.min[0], p.max[2] - p.min[2])

/** Things standing apart in a model (or a part of it), the ground and flat marks on it not counted. */
function thingsInModel(file: string, part: string): Promise<number> {
  const asset = editorModelAssets().get(file)
  const key = `${file}\n${part}\n${asset.version}`
  let count = counted.get(key)
  if (!count) {
    const template = asset.data?.part(part)
    count = template ? (async () => {
      const { vertices, indices } = template.collisionTriangles()
      return (await countPieces(vertices, indices)).filter((p) => !p.ground && !flat(p)).length
    })() : Promise.resolve(0)
    if (counted.size > 40) counted.clear()
    counted.set(key, count)
  }
  return count
}

/** The objects whose one model is the level: it covers most of the scene and holds more separate things than the scene has objects. */
export async function levelsInOnePiece(doc: SceneDoc): Promise<ReachLevel[]> {
  if (doc.mode === '2d' || doc.entities.some((e) => e.enabled && (e.components.terrain || e.components.tilemap))) return []
  const byId = new Map(doc.entities.map((e) => [e.id, e]))
  const shown = doc.entities.filter((e) => e.enabled && (e.components.mesh || e.components.model?.file) && !(e.components as Record<string, unknown>).backdrop)
  if (shown.length > 200) return []
  const assets = editorModelAssets()
  await assets.whenSettled(new Set(shown.flatMap((e) => (e.components.model?.file ? [e.components.model.file] : []))))
  const all = new Box3()
  const candidates: { id: string; name: string; file: string; part: string; box: Box3 }[] = []
  for (const e of shown) {
    const box = new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5))
    const model = e.components.model
    if (model?.file) {
      const asset = assets.get(model.file)
      const template = asset.data?.part(model.part ?? '')
      if (!template) continue
      const b = fitBounds(modelFit(template.bounds, model.height ?? 0, model.anchor ?? 'file'), template.bounds)
      box.set(new Vector3(...b.min), new Vector3(...b.max))
      box.applyMatrix4(worldMatrix(doc, e.id, byId, new Matrix4()))
      const moves = (e.components.body && e.components.body.kind !== 'static') || !!(e.components as Record<string, unknown>).copyOf
      if (!template.skinned && !asset.data!.ownClipInfo.length && !moves && !model.file.startsWith('builtin:') && (asset.info?.triangles ?? 0) <= MAX_TRIANGLES) {
        candidates.push({ id: e.id, name: e.name, file: model.file, part: model.part ?? '', box })
      }
    } else box.applyMatrix4(worldMatrix(doc, e.id, byId, new Matrix4()))
    all.union(box)
  }
  const area = (b: Box3) => Math.max(0, b.max.x - b.min.x) * Math.max(0, b.max.z - b.min.z)
  const out: ReachLevel[] = []
  for (const c of candidates) {
    if (area(c.box) < area(all) * LEVEL_SHARE) continue
    const things = await thingsInModel(c.file, c.part)
    if (things >= LEVEL_THINGS && things >= shown.length) out.push({ entityId: c.id, name: c.name, file: c.file, things })
  }
  return out
}

// --- all of it ------------------------------------------------------------------------------------

/** The project's code, without the scripts in art/ that paint and model for it: the game never runs those. */
function codeFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.path === 'art') continue
    if (n.kind === 'directory') codeFiles(n.children ?? [], out)
    else if (/\.[cm]?[jt]sx?$/i.test(n.path) && !/\.d\.[cm]?ts$/i.test(n.path)) out.push(n.path)
  }
  return out
}

const fineKey = () => `reach.fine:${projectStore.getState().project?.path ?? ''}`
function fine(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(fineKey()) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

/** The person says one is fine as it is: neither they nor an agent hear of it again in this project. */
export function sayFine(key: string): void {
  try {
    localStorage.setItem(fineKey(), JSON.stringify([...fine(), key].slice(-200)))
  } catch {
    // Storage is full or off: hidden until the next look.
  }
  useReach.setState((s) => ({ findings: s.findings.filter((f) => f.key !== key) }))
}

/** What the last Play showed; the scene's part is looked at again whenever the scene changes. */
let played: ReachFinding[] = []
let run = 0

async function fromFacts(facts: ReachFacts): Promise<ReachFinding[]> {
  const files = facts.places.length >= 3 ? codeFiles(projectStore.getState().files) : []
  const tables = files.length ? await bridge.invoke('live:tables', files).catch(() => []) : []
  const code = await Promise.all(facts.things.map((t) => madeAt(t.origin).catch(() => null)))
  return reachFindings({ facts, levels: [], tables, code })
}

/** Looks now. `fresh`: a new run of the game started, so what an earlier one showed no longer counts. */
export async function lookForReach(fresh = false): Promise<ReachFinding[]> {
  const mine = ++run
  const at = projectStore.getState().project?.path
  const doc = sceneStore.getState().doc
  if (!doc || !at) {
    useReach.setState({ findings: [] })
    return []
  }
  const facts = await reachFacts()
  const [now, levels] = await Promise.all([facts ? fromFacts(facts) : null, levelsInOnePiece(doc).catch(() => [])])
  if (at !== projectStore.getState().project?.path) return []
  if (now) played = fresh ? now : [...now, ...played.filter((p) => !now.some((f) => f.key === p.key))]
  const ok = fine()
  const findings = [...reachFindings({ facts: null, levels, tables: [], code: [] }), ...played].filter((f) => !ok.has(f.key))
  if (mine === run) useReach.setState({ findings })
  return findings
}

// --- for agents ------------------------------------------------------------------------------------

/** Findings already told, and when: an agent testing again and again hears each once in a while, not every time. */
const told = new Map<string, number>()
const TELL_AGAIN_MS = 30 * 60_000

export async function reachForAgent(): Promise<ReachFinding[]> {
  const now = Date.now()
  const project = projectStore.getState().project?.path ?? ''
  const news = (await lookForReach()).filter((f) => now - (told.get(`${project}|${f.key}`) ?? -Infinity) > TELL_AGAIN_MS)
  for (const f of news) told.set(`${project}|${f.key}`, now)
  return news
}

// --- when to look ---------------------------------------------------------------------------------

/** Starts looking (once per window): seconds into Play, at a pause, and when the scene changed. */
export function startReach(): () => void {
  let timers: ReturnType<typeof setTimeout>[] = []
  let sceneTimer: ReturnType<typeof setTimeout> | undefined
  const look = (fresh = false) => void lookForReach(fresh).catch(() => undefined)
  const offPlay = playStore.subscribe((s, before) => {
    if (s.status === before.status) return
    if (s.status === 'playing' && before.status !== 'paused') {
      timers.forEach(clearTimeout)
      timers = [setTimeout(() => look(true), 4000), ...[20_000, 60_000, 180_000].map((ms) => setTimeout(() => look(), ms))]
    } else if (s.status === 'paused') look()
    else if (s.status === 'stopped') timers.forEach(clearTimeout)
  })
  const offScene = sceneStore.subscribe((s, before) => {
    if (s.doc === before.doc) return
    if (s.path !== before.path) {
      played = []
      useReach.setState({ findings: [] })
    }
    clearTimeout(sceneTimer)
    sceneTimer = setTimeout(() => {
      if (playStore.getState().status === 'stopped') look()
    }, 1500)
  })
  return () => {
    offPlay()
    offScene()
    timers.forEach(clearTimeout)
    clearTimeout(sceneTimer)
  }
}
