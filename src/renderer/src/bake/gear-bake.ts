/**
 * Baking a character's gear layers (docs/design/2026-12-10-baked-gear.md):
 * which items a recipe bakes, their fingerprints (re-bake only what changed),
 * the files and the index. Runs inside the bake controller's queue, after the
 * character's own sheet is current.
 */
import { hashBytes, type ModelTemplate } from '@runtime/render/models'
export { gearDependsOn, sidecarHashText } from '@shared/bake'
import {
  BAKED_GEAR_VERSION,
  GEAR_PIPELINE_VERSION,
  bakeOutputPaths,
  dirOf,
  gearIndexPath,
  gearLayerFiles,
  parseBakedGearIndex,
  recipeGearEntries,
  recipeWantsGear,
  relativeToRecipe,
  serializeBakedGearIndex,
  type BakeRecipe,
  type BakedGearLayer,
} from '@shared/bake'
import { rowTitle, splitItemRef, type InventoryKind } from '@shared/game-data/format'
import { mountForItem, type ModelGearMount } from '@shared/gear/model'
import { encodePng } from '@shared/pixel/png'
import { inventoryEntries, tablesById } from '@/game-data/store'
import { editorModelAssets } from '@/lib/model-assets'
import { projectFileUrl } from '@/lib/project-files'
import { gearSlots, slotItems } from '@/panels/character/gear/model'
import type { GearLayerStatus } from '@/store/bake'
import type { BakeEngine, PreparedBake } from './engine'
import type { GearPiece } from './gear-template'

/** A planned layer: an item in a slot, its worn model and where it sits. */
export interface PlannedGear {
  slot: string
  item: string
  name: string
  modelPath: string
  /** The slot's mount with only this item's fit (what its pixels depend on). */
  mount: ModelGearMount
  /** True when the place came from the slot's `shows` (no entry in the model's `gear`). */
  guessed: boolean
}

const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.?\//, '')

/** The layers a recipe bakes: its `gear` list, else every item with a worn model that a showing slot takes. */
export function gearPlan(recipe: Pick<BakeRecipe, 'gear'>, base: Pick<ModelTemplate, 'motion' | 'skinned'>): PlannedGear[] {
  if (!recipeWantsGear(recipe, base.skinned)) return []
  const tables = tablesById()
  const slots = gearSlots(inventoryEntries().map((e) => ({ id: e.id, doc: e.doc as InventoryKind | null })), {})
  const entries: { slot: string; item: string; hint: string }[] = []
  if (Array.isArray(recipe.gear)) {
    for (const e of recipeGearEntries(recipe.gear)) entries.push({ ...e, hint: slots.find((s) => s.id === e.slot)?.hint ?? e.slot })
  } else {
    for (const slot of slots) {
      if (!slot.hint) continue
      for (const item of slotItems(slot, tables)) entries.push({ slot: slot.id, item: item.ref, hint: slot.hint })
    }
  }
  const out: PlannedGear[] = []
  const seen = new Set<string>()
  for (const e of entries) {
    const { table, id } = splitItemRef(e.item)
    const t = tables[table]
    const row = t?.rows.find((r) => r.id === id)
    const modelPath = row && typeof row.wornModel === 'string' ? norm(row.wornModel.trim()) : ''
    if (!t || !row || !modelPath) continue
    const key = `${e.slot}=${table}/${id}`
    if (seen.has(key)) continue
    seen.add(key)
    const at = mountForItem((base.motion?.sidecar as { gear?: unknown } | null | undefined)?.gear, e.slot, e.hint, `${table}/${id}`)
    if (!at) continue
    out.push({ slot: e.slot, item: `${table}/${id}`, name: rowTitle(t, row), modelPath, mount: at.mount, guessed: at.guessed })
  }
  return out
}

async function fileHash(path: string): Promise<string> {
  const r = await fetch(projectFileUrl(path), { cache: 'no-store' }).catch(() => null)
  return r?.ok ? hashBytes(new Uint8Array(await r.arrayBuffer())) : 'missing'
}

const textHash = (text: string) => hashBytes(new TextEncoder().encode(text))

/** What a layer is made from: the character's fingerprint, the item, its model's bytes, where it sits, the pipeline. */
async function layerFingerprint(character: string, g: PlannedGear): Promise<string> {
  return textHash(JSON.stringify([character, g.slot, g.item, await fileHash(g.modelPath), g.mount, GEAR_PIPELINE_VERSION])).slice(0, 40)
}

/**
 * Whether a recipe's gear layers are all current (nothing to bake or remove), checked without
 * preparing the character: on opening a project and after data changes, most checks end here.
 */
export async function gearUpToDate(recipePath: string, recipe: BakeRecipe, base: Pick<ModelTemplate, 'motion' | 'skinned'>, readText: (path: string) => Promise<string | null>, files: ReadonlySet<string>): Promise<boolean> {
  const sheetPath = bakeOutputPaths(recipePath, recipe).sheet
  const indexPath = gearIndexPath(recipePath, recipe, sheetPath)
  const plan = gearPlan(recipe, base)
  const text = await readText(indexPath)
  if (!text) return plan.length === 0
  const parsed = parseBakedGearIndex(text)
  if (!parsed.ok) return false
  const layers = parsed.index.layers
  if (layers.length !== plan.length) return false
  const at = (rel: string) => norm(`${dirOf(indexPath) ? dirOf(indexPath) + '/' : ''}${rel}`)
  for (const g of plan) {
    const had = layers.find((l) => l.slot === g.slot && l.item === g.item)
    if (!had || had.baked !== (await layerFingerprint(recipe.baked ?? '', g)) || ![had.image, had.normalMap, had.depth].every((f) => files.has(at(f)))) return false
  }
  return true
}

export interface GearBakeIo {
  engine: BakeEngine
  recipePath: string
  recipe: BakeRecipe
  prepared: PreparedBake
  cancel: { cancelled: boolean }
  /** The character's fingerprint (its sheet is current with it). */
  fingerprint: string
  readText(path: string): Promise<string | null>
  writeBytes(path: string, bytes: Uint8Array): Promise<boolean>
  writeText(path: string, text: string): Promise<boolean>
  remove(path: string): Promise<void>
  listFiles(): Promise<Set<string>>
  progress(label: string, done: number, total: number, layers?: GearLayerStatus[]): void
  layers(layers: GearLayerStatus[]): void
}

export interface GearBakeResult {
  written: string[]
  warnings: string[]
  /** Worn models the layers were baked from (their changes re-bake the layers). */
  models: string[]
  /** More room the frame needs (the caller saves it and bakes everything again), or null. */
  room: { side: number; top: number; bottom: number } | null
}

/** Bakes the layers whose fingerprint changed and writes the index (see the file comment). */
export async function bakeGearLayers(o: GearBakeIo): Promise<GearBakeResult> {
  const p = o.prepared
  const sheetPath = bakeOutputPaths(o.recipePath, o.recipe).sheet
  const indexPath = gearIndexPath(o.recipePath, o.recipe, sheetPath)
  const plan = gearPlan(o.recipe, p.base)
  const warnings: string[] = []
  const written: string[] = []
  const existingText = await o.readText(indexPath)
  const existing = existingText ? parseBakedGearIndex(existingText) : null
  const before = existing?.ok ? existing.index.layers : []
  if (!plan.length && !existingText) return { written, warnings, models: [], room: null }

  const status: GearLayerStatus[] = plan.map((g) => ({ slot: g.slot, item: g.item, state: 'waiting' }))
  o.layers(status.map((x) => ({ ...x })))
  const assets = editorModelAssets()
  await assets.whenSettled(plan.map((g) => g.modelPath))
  const pieces: { plan: PlannedGear; piece: GearPiece }[] = []
  plan.forEach((g, i) => {
    const asset = assets.get(g.modelPath)
    if (asset.state === 'error' || !asset.data) {
      status[i] = { ...status[i]!, state: 'error', error: `The worn model ${g.modelPath} can't be loaded${asset.error ? ` (${asset.error})` : ''}.` }
      warnings.push(`Gear: ${g.name}: the worn model ${g.modelPath} can't be loaded.`)
      return
    }
    pieces.push({ plan: g, piece: { slot: g.slot, item: g.item, modelPath: g.modelPath, model: asset.data, modelVersion: asset.version, mount: g.mount } })
  })

  // Room: every item fits the shared frame in every pose, or the frame grows once.
  if (pieces.length) {
    const need = o.engine.roomFor(p, pieces.map((x) => x.piece))
    const have = o.recipe.room ?? { side: 0, top: 0, bottom: 0 }
    if (need.side > have.side || need.top > have.top || need.bottom > have.bottom) {
      return { written, warnings, models: plan.map((g) => g.modelPath), room: { side: Math.max(need.side, have.side), top: Math.max(need.top, have.top), bottom: Math.max(need.bottom, have.bottom) } }
    }
  }

  const files = await o.listFiles()
  const at = (rel: string) => norm(`${dirOf(indexPath) ? dirOf(indexPath) + '/' : ''}${rel}`)
  const layers: BakedGearLayer[] = []
  // Items that look the same on this character (a gold sword recolored from the iron one: same model, same place) bake once.
  const same = new Map<string, { pngs: [Uint8Array, Uint8Array, Uint8Array]; shown: number; drawings: number }>()
  let n = 0
  for (const { plan: g, piece } of pieces) {
    const i = plan.indexOf(g)
    n++
    const fp = await layerFingerprint(o.fingerprint, g)
    const rel = gearLayerFiles(indexPath, g.slot, g.item)
    const had = before.find((l) => l.slot === g.slot && l.item === g.item)
    if (had && had.baked === fp && [had.image, had.normalMap, had.depth].every((f) => files.has(at(f)))) {
      layers.push(had)
      status[i] = { ...status[i]!, state: 'ready', shown: had.shown, drawings: had.drawings }
      continue
    }
    const shape = JSON.stringify([o.fingerprint, await fileHash(g.modelPath), { ...g.mount, fits: g.mount.fits?.[g.item] ?? null }, GEAR_PIPELINE_VERSION])
    const twin = same.get(shape)
    if (twin) {
      for (const [file, png] of [[rel.image, twin.pngs[0]], [rel.normalMap, twin.pngs[1]], [rel.depth, twin.pngs[2]]] as const) if (await o.writeBytes(at(file), png)) written.push(at(file))
      layers.push({ slot: g.slot, item: g.item, model: g.modelPath, ...rel, baked: fp, shown: twin.shown, drawings: twin.drawings })
      status[i] = { ...status[i]!, state: 'ready', shown: twin.shown, drawings: twin.drawings }
      o.layers(status.map((x) => ({ ...x })))
      continue
    }
    status[i] = { ...status[i]!, state: 'baking' }
    o.progress(`Gear: ${g.name} (${n} of ${pieces.length})`, 0, 1, status.map((x) => ({ ...x })))
    try {
      const gear = await o.engine.prepareGear(p, piece)
      const seqs = await o.engine.gearAll(p, gear, { signal: o.cancel, onProgress: (x) => o.progress(`Gear: ${g.name} (${n} of ${pieces.length}) · ${x.label}`, x.done, x.total) })
      const packed = o.engine.packGear(p, seqs)
      const shown = seqs.filter((s) => !s.mirrorOf).reduce((k, s) => k + s.shown, 0)
      const drawings = seqs.filter((s) => !s.mirrorOf).reduce((k, s) => k + s.frames.length, 0)
      const pngs = [packed.image, packed.normal, packed.depth].map((data) => encodePng({ width: packed.width, height: packed.height, data }, { level: 6 })) as [Uint8Array, Uint8Array, Uint8Array]
      same.set(shape, { pngs, shown, drawings })
      for (const [file, png] of [[rel.image, pngs[0]], [rel.normalMap, pngs[1]], [rel.depth, pngs[2]]] as const) {
        if (await o.writeBytes(at(file), png)) written.push(at(file))
      }
      layers.push({ slot: g.slot, item: g.item, model: g.modelPath, ...rel, baked: fp, shown, drawings })
      for (const problem of gear.problems) warnings.push(`Gear: ${g.name}: ${problem}.`)
      if (!shown) warnings.push(`Gear: ${g.name} doesn't show in any drawing (hidden by the body or outside the frame); check its place on the bone "${g.mount.bone.join(', ')}".`)
      status[i] = { ...status[i]!, state: 'ready', shown, drawings }
    } catch (error) {
      if (error instanceof Error && error.message === 'Bake cancelled') throw error
      const message = error instanceof Error ? error.message : String(error)
      status[i] = { ...status[i]!, state: 'error', error: message }
      warnings.push(`Gear: ${g.name}: ${message}`)
      if (had) layers.push(had)
    }
    o.layers(status.map((x) => ({ ...x })))
  }

  // Layers no longer wanted: their files go (only files this index recorded).
  for (const old of before) {
    if (layers.some((l) => l.slot === old.slot && l.item === old.item)) continue
    for (const f of [old.image, old.normalMap, old.depth]) if (files.has(at(f))) await o.remove(at(f))
  }
  const index = { format: 'foliage.bakedGear' as const, version: BAKED_GEAR_VERSION as 1, sheet: relativeToRecipe(indexPath, sheetPath), frameWidth: p.canvas.width, frameHeight: p.canvas.height, layers }
  if (layers.length || existingText) {
    if (await o.writeText(indexPath, serializeBakedGearIndex(index))) written.push(indexPath)
  }
  o.layers(status)
  return { written, warnings, models: plan.map((g) => g.modelPath), room: null }
}
