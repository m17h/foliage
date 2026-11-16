/**
 * Splat worlds by hand (and for the AI's tools): build a splat's collision
 * in a worker with progress and Cancel, change its settings (one undo step
 * each, written to `<name>.collision.json`), show the overlay, and rebuild
 * by itself when the splat's edits or the settings make the collision stale.
 */
import { create } from 'zustand'
import { findEntity } from '@shared/scene-ops'
import { normalizeSplat, splatFixMatrix, type SplatComponent } from '@shared/splat/component'
import { editsKey, parseEdits } from '@shared/splat/edit-ops'
import {
  CollisionFileSchema,
  CollisionSettingsSchema,
  collisionBinPathFor,
  colliderGlbPathFor,
  collisionPathFor,
  decodeCollisionBin,
  parseCollisionFile,
  serializeCollisionFile,
  type CollisionFile,
  type CollisionSettingsFile,
} from '@shared/splat/collision/format'
import { collisionData } from '@runtime/splats/assets'
import { editsPathFor } from '@runtime/render/splats/system'
import { bytesToBase64 } from '@shared/pixel/base64'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { projectFileUrl, readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { commitWithFile } from '@/world/file-undo'
import { BuildCancelledError, runCollisionBuild } from './collision-client'
import { parseSplatCameras, splatCamerasPath } from '@shared/splat/cameras'
import type { EditorSplatWorlds } from './editor-worlds'

export interface BuildState {
  stage: string
  fraction: number
  startedAt: number
}

interface SplatWorldStore {
  /** Builds running, by object id. */
  builds: Record<string, BuildState>
  /** Splats whose collision overlay is shown. */
  overlay: string[]
  /** Last problem per object (shown in its section). */
  errors: Record<string, string>
  /** Bumped when a collision file was written (sections re-read it). */
  version: number
}

export const splatWorldStore = create<SplatWorldStore>(() => ({ builds: {}, overlay: [], errors: {}, version: 0 }))

const aborts = new Map<string, AbortController>()
/** Splats with a build that someone asked for and is waiting on: a scheduled rebuild never replaces one. */
const asked = new Set<string>()

/** The viewport's splat worlds, when a viewport is open. */
export function editorSplatWorlds(): EditorSplatWorlds | null {
  const handle = getViewportHandle() as unknown as { sync?: { splatWorlds?: EditorSplatWorlds } } | null
  return handle?.sync?.splatWorlds ?? null
}

function splatOf(id: string): SplatComponent | null {
  const doc = sceneStore.getState().doc
  const e = doc ? findEntity(doc, id) : undefined
  return e ? normalizeSplat((e.components as { splat?: unknown }).splat) : null
}

/** The collision json of a splat file as saved (null when none). */
export async function readCollisionFile(file: string): Promise<CollisionFile | null> {
  const text = await readProjectText(collisionPathFor(file))
  if (text === null) return null
  const parsed = parseCollisionFile(text)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed.file
}

/** The settings of a splat's collision (defaults when it has none yet). */
export async function readCollisionSettings(file: string): Promise<CollisionSettingsFile> {
  try {
    return (await readCollisionFile(file))?.settings ?? CollisionSettingsSchema.parse({})
  } catch {
    return CollisionSettingsSchema.parse({})
  }
}

/** A stable short key of the settings that change the meshes (not blockers or footstep regions). */
export function meshSettingsKey(s: CollisionSettingsFile): string {
  return JSON.stringify([s.detail, s.ignoreAbove, s.solidity, s.holes, s.removed, s.up ?? null])
}

async function currentEditsKey(component: SplatComponent): Promise<string> {
  const text = await readProjectText(editsPathFor(component))
  if (text === null) return 'none'
  const parsed = parseEdits(text)
  return 'error' in parsed ? 'none' : editsKey(parsed.edits)
}

async function writeText(path: string, text: string): Promise<void> {
  const r = await bridge.invoke('project:writeFile', path, text)
  if (!r.ok) throw new Error(r.error)
}

export interface BuildOptions {
  /** Settings to build with (saved with the result); default: the saved ones. */
  settings?: CollisionSettingsFile
  /** No toast at the end (the AI's path and Make this a level report themselves). */
  quiet?: boolean
  /** Started by scheduleRebuild, not by a person or the AI (nobody waits for its result). */
  scheduled?: boolean
}

export interface BuiltCollision {
  file: CollisionFile
  stats: Record<string, unknown>
}

/** Builds the collision of splat object `id`, writes its files and shows it. Resolves null when cancelled. */
/** The average "up" of the photos a splat was trained from (file frame), or null when it has none or they disagree. */
async function photosUp(file: string): Promise<[number, number, number] | null> {
  const text = await readProjectText(splatCamerasPath(file)).catch(() => null)
  const poses = text ? parseSplatCameras(text) : null
  if (!poses?.length) return null
  let x = 0, y = 0, z = 0
  for (const c of poses) { x += c.up[0]; y += c.up[1]; z += c.up[2] }
  const l = Math.hypot(x, y, z)
  if (l < poses.length * 0.5) return null
  return [Math.round((x / l) * 1e4) / 1e4, Math.round((y / l) * 1e4) / 1e4, Math.round((z / l) * 1e4) / 1e4]
}

export async function buildSplatCollision(id: string, options: BuildOptions = {}): Promise<BuiltCollision | null> {
  const component = splatOf(id)
  if (!component) throw new Error('That object has no splat.')
  // This build covers whatever a pending scheduled rebuild was for.
  clearTimeout(timers.get(id))
  timers.delete(id)
  aborts.get(id)?.abort()
  const abort = new AbortController()
  aborts.set(id, abort)
  if (options.scheduled) asked.delete(id)
  else asked.add(id)
  let settings = options.settings ?? (await readCollisionSettings(component.file))
  // A splat trained from photos knows its up: the photos were held upright. A floor guessed in a noisy
  // capture can be the underside of a layer of floaters, which would cut the real place out of the collision.
  if (!settings.up) {
    const up = await photosUp(component.file)
    if (up) settings = { ...settings, up }
  }
  const binPath = collisionBinPathFor(component.file)
  const binName = binPath.slice(binPath.lastIndexOf('/') + 1)
  const startedAt = performance.now()
  splatWorldStore.setState((s) => ({ builds: { ...s.builds, [id]: { stage: 'Starting', fraction: 0, startedAt } }, errors: { ...s.errors, [id]: '' } }))
  const editsPath = editsPathFor(component)
  try {
    const done = await runCollisionBuild(
      {
        file: component.file,
        url: projectFileUrl(component.file),
        editsUrl: projectFileUrl(editsPath),
        colliderUrl: projectFileUrl(colliderGlbPathFor(component.file)),
        fix: splatFixMatrix(component),
        settings,
        binName,
      },
      (stage, fraction) => splatWorldStore.setState((s) => (s.builds[id] ? { builds: { ...s.builds, [id]: { stage, fraction, startedAt } } } : s)),
      abort.signal,
    )
    const file = CollisionFileSchema.parse(JSON.parse(done.json))
    file.built = { ...(file.built ?? { edits: done.editsKey, from: 'built' }), edits: done.editsKey }
    ;(file.stats as Record<string, unknown>).settings = meshSettingsKey(settings)
    // The settings may have changed while it built (another change, an undo): keep what is on disk now,
    // and build again when they no longer match what this build used.
    let changed = false
    if (!options.settings) {
      const now = await readCollisionFile(component.file).catch(() => null)
      if (now && JSON.stringify(now.settings) !== JSON.stringify(settings)) {
        file.settings = now.settings
        changed = meshSettingsKey(now.settings) !== meshSettingsKey(settings)
      }
    }
    const json = serializeCollisionFile(file)
    const r = await bridge.invoke('project:writeBytes', binPath, bytesToBase64(done.bin))
    if (!r.ok) throw new Error(r.error)
    await writeText(collisionPathFor(component.file), json)
    // Show it at once (the file watcher would reload it too).
    const meshes = decodeCollisionBin(done.bin)
    editorSplatWorlds()?.assets.set(component.file, collisionData(file, meshes.player, meshes.camera, meshes.probeSH, 'built'))
    splatWorldStore.setState((s) => ({ version: s.version + 1 }))
    if (changed) scheduleRebuild(id, 200)
    if (!options.quiet) {
      const tris = Number(done.stats.triangles ?? 0)
      const ms = Number(done.stats.ms ?? 0)
      toast.success('Collision ready', { description: `${tris.toLocaleString()} triangles, made in ${(ms / 1000).toFixed(1)} s. Press Play to walk on it.` })
    }
    return { file, stats: done.stats }
  } catch (e) {
    if (e instanceof BuildCancelledError) return null
    const message = (e as Error).message
    splatWorldStore.setState((s) => ({ errors: { ...s.errors, [id]: message } }))
    if (!options.quiet) toast.error('Could not make the collision', { description: message })
    throw e
  } finally {
    if (aborts.get(id) === abort) {
      aborts.delete(id)
      asked.delete(id)
    }
    splatWorldStore.setState((s) => {
      const builds = { ...s.builds }
      delete builds[id]
      return { builds }
    })
  }
}

export function cancelSplatCollision(id: string): void {
  aborts.get(id)?.abort()
}

/**
 * Changes a splat's collision settings: one undo step (the json is written
 * back on undo), then a rebuild when the change affects the meshes; blockers
 * and footstep regions only reload.
 */
export async function setCollisionSettings(id: string, patch: Partial<CollisionSettingsFile>, label = 'Change collision'): Promise<void> {
  const component = splatOf(id)
  if (!component) return
  const path = collisionPathFor(component.file)
  const beforeText = await readProjectText(path)
  let current: CollisionFile
  try {
    current = beforeText ? CollisionFileSchema.parse(JSON.parse(beforeText)) : CollisionFileSchema.parse({})
  } catch {
    current = CollisionFileSchema.parse({})
  }
  const settings = CollisionSettingsSchema.parse({ ...current.settings, ...patch })
  const next: CollisionFile = { ...current, settings }
  const afterText = serializeCollisionFile(next)
  await writeText(path, afterText)
  commitWithFile(label, (doc) => doc, { path, before: beforeText, after: afterText })
  editorSplatWorlds()?.assets.invalidate(path)
  splatWorldStore.setState((s) => ({ version: s.version + 1 }))
  if (meshSettingsKey(settings) !== meshSettingsKey(current.settings) && (current.mesh || beforeText === null)) {
    scheduleRebuild(id, 300)
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

/** Rebuilds a splat's collision soon (several changes in a row make one build). */
export function scheduleRebuild(id: string, ms = 1200): void {
  clearTimeout(timers.get(id))
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id)
      // A build someone is waiting for (Make this a level, the AI) is running: rebuild after it, not instead of it.
      if (asked.has(id)) return scheduleRebuild(id, ms)
      void buildSplatCollision(id, { quiet: true, scheduled: true }).catch(() => {})
    }, ms),
  )
}

/**
 * Is a splat's collision out of date (its edits or mesh settings changed
 * since it was built)? Missing collision is not stale: nothing to update.
 */
export async function collisionStale(id: string): Promise<boolean> {
  const component = splatOf(id)
  if (!component) return false
  let file: CollisionFile | null = null
  try {
    file = await readCollisionFile(component.file)
  } catch {
    return false
  }
  if (!file?.mesh) return false
  const key = await currentEditsKey(component)
  if ((file.built?.edits ?? 'none') !== key) return true
  const built = (file.stats as { settings?: string } | undefined)?.settings
  return built !== undefined && built !== meshSettingsKey(file.settings)
}

/** Shows or hides a splat's collision overlay. */
export function setCollisionOverlay(id: string, on: boolean): void {
  const list = splatWorldStore.getState().overlay.filter((x) => x !== id)
  if (on) list.push(id)
  splatWorldStore.setState({ overlay: list })
  editorSplatWorlds()?.setOverlay(list)
}

// Keep the viewport's overlay in step with the store (a new viewport, a reopened project).
splatWorldStore.subscribe((s, prev) => {
  if (s.overlay !== prev.overlay) editorSplatWorlds()?.setOverlay(s.overlay)
})

/**
 * The collision follows the splat: when a splat's edits change (the shaping
 * tools, the AI, an undo), splats that have collision are rebuilt soon.
 */
function watchEdits(): void {
  if (typeof window === 'undefined' || !(window as { bridge?: unknown }).bridge) return
  bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory || !(event.path.endsWith('.edits.json') || event.path.endsWith('.collider.glb'))) return
    const doc = sceneStore.getState().doc
    for (const e of doc?.entities ?? []) {
      const c = normalizeSplat((e.components as { splat?: unknown }).splat)
      if (!c || (editsPathFor(c) !== event.path && colliderGlbPathFor(c.file) !== event.path)) continue
      if (event.path.endsWith('.collider.glb')) {
        scheduleRebuild(e.id)
        continue
      }
      void collisionStale(e.id).then((stale) => {
        if (stale) scheduleRebuild(e.id)
      })
    }
  })
}
watchEdits()
