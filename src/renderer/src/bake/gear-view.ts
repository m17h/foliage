/**
 * A baked character wearing items, for looking at (the pixel-art screen's
 * Gear section, Claude's `baked_pixel_art` with `gear`, dev hooks): the
 * character's drawings with the items' layers composed over them exactly as
 * the game does (`composeGear`, recolors included), straight from the bake
 * engine, so a fit just changed shows before its files are written.
 */
import { composeGear, encodeDepth, recolorBaked, type BakeDirection } from '@shared/bake'
import { colorSwaps, type ColorSwap } from '@shared/gear/look'
import { splitItemRef } from '@shared/game-data/format'
import { tablesById } from '@/game-data/store'
import { editorModelAssets } from '@/lib/model-assets'
import type { BakeEngine, GearSequenceOut, PreparedBake, PreparedGear } from './engine'
import { gearPlan, type PlannedGear } from './gear-bake'

export interface DressedSequence {
  animation: string
  direction: string
  mirrorOf: string | null
  rgba: Uint8Array[]
}

export interface DressedFacts {
  slot: string
  item: string
  name: string
  /** Where it sits came from the slot's `shows` (no entry in the model's `gear`). */
  guessed: boolean
  bone: string[]
  /** Drawings (of those looked at) where some of it shows. */
  shown: number
  drawings: number
  problems: string[]
}

export interface Dressed {
  sequences: DressedSequence[]
  facts: DressedFacts[]
  /** Items that can't be worn by this character (no worn model, unknown item...). */
  missing: string[]
}

/** The planned pieces for slot -> item, and what can't be worn. */
export function plannedFor(prepared: PreparedBake, worn: Record<string, string>): { plan: PlannedGear[]; missing: string[] } {
  const entries = Object.entries(worn).filter(([, item]) => !!item)
  const plan = gearPlan({ gear: entries.map(([slot, item]) => `${slot}=${item}`) }, prepared.base)
  const tables = tablesById()
  const missing: string[] = []
  for (const [slot, item] of entries) {
    if (plan.some((g) => g.slot === slot && g.item === item)) continue
    const { table, id } = splitItemRef(item)
    const row = tables[table]?.rows.find((r) => r.id === id)
    missing.push(!row ? `${slot}: there is no item "${item}" in the game data (use "table/id")` : `${slot}: ${item} has no worn model (its row's wornModel: a .glb made for this skeleton or to sit on one bone)`)
  }
  return { plan, missing }
}

/** Prepares the layers of `plan` (loading their models). */
export async function prepareLayers(engine: BakeEngine, prepared: PreparedBake, plan: readonly PlannedGear[]): Promise<{ layer: PreparedGear | null; plan: PlannedGear; error: string | null }[]> {
  const assets = editorModelAssets()
  await assets.whenSettled(plan.map((g) => g.modelPath))
  const out: { layer: PreparedGear | null; plan: PlannedGear; error: string | null }[] = []
  for (const g of plan) {
    const asset = assets.get(g.modelPath)
    if (!asset.data) {
      out.push({ layer: null, plan: g, error: `the worn model ${g.modelPath} can't be loaded${asset.error ? ` (${asset.error})` : ''}` })
      continue
    }
    try {
      const layer = await engine.prepareGear(prepared, { slot: g.slot, item: g.item, modelPath: g.modelPath, model: asset.data, modelVersion: asset.version, mount: g.mount })
      out.push({ layer, plan: g, error: null })
    } catch (error) {
      out.push({ layer: null, plan: g, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return out
}

function colorsOf(item: string): ColorSwap[] {
  const { table, id } = splitItemRef(item)
  const row = tablesById()[table]?.rows.find((r) => r.id === id)
  return row ? colorSwaps(row.wornColors) : []
}

/** The character wearing `worn` (slot -> "table/id") in the given animations and directions (default all). */
export async function dressedSequences(engine: BakeEngine, prepared: PreparedBake, worn: Record<string, string>, options: { animations?: readonly string[]; directions?: readonly string[]; signal?: { cancelled: boolean } } = {}): Promise<Dressed> {
  const { plan, missing } = plannedFor(prepared, worn)
  const layers = await prepareLayers(engine, prepared, plan)
  const facts: DressedFacts[] = layers.map(({ plan: g, error, layer }) => ({ slot: g.slot, item: g.item, name: g.name, guessed: g.guessed, bone: g.mount.bone, shown: 0, drawings: 0, problems: [...(error ? [error] : []), ...(layer?.problems ?? [])] }))
  const animations = options.animations?.length ? prepared.animations.filter((a) => options.animations!.includes(a)) : prepared.animations
  const directions: BakeDirection[] = options.directions?.length ? prepared.directions.filter((d) => options.directions!.includes(d.name)) : prepared.directions
  const ref = prepared.projection.distance
  const sequences: DressedSequence[] = []
  for (const animation of animations) {
    for (const direction of directions) {
      if (options.signal?.cancelled) throw new Error('cancelled')
      const body = await engine.sequence(prepared, animation, direction)
      const worns: { seq: GearSequenceOut; colors: ColorSwap[] }[] = []
      for (let i = 0; i < layers.length; i++) {
        const l = layers[i]!
        if (!l.layer) continue
        const seq = await engine.gearSequence(prepared, l.layer, animation, direction)
        if (!direction.mirrorOf) {
          facts[i]!.shown += seq.frames.filter((f) => f.kind.some((k) => k)).length
          facts[i]!.drawings += seq.frames.length
        }
        worns.push({ seq, colors: colorsOf(l.plan.item) })
      }
      const rgba = body.rgba.map((frame, t) => {
        const image = frame.slice()
        composeGear(
          image,
          null,
          worns.map(({ seq, colors }) => {
            const colorsCopy = seq.rgba[t]!.slice()
            if (colors.length) recolorBaked(colorsCopy, colors)
            return { rgba: colorsCopy, normal: null, depth: encodeDepth(seq.depth[t]!, ref) }
          }),
        )
        return image
      })
      sequences.push({ animation, direction: direction.name, mirrorOf: direction.mirrorOf, rgba })
    }
  }
  return { sequences, facts, missing }
}

/** Plain words about what was worn, for reports. */
export function describeDressed(d: Dressed): string[] {
  const lines: string[] = []
  for (const f of d.facts) {
    lines.push(`${f.slot}: ${f.name} (${f.item}) on ${f.bone.join(', ')}${f.guessed ? ' (place guessed from the slot; write it in the model sidecar\'s gear to keep it)' : ''}; shows in ${f.shown} of ${f.drawings} drawings${f.shown < f.drawings ? ' (hidden behind the body or outside in the others)' : ''}`)
    for (const p of f.problems) lines.push(`  problem: ${p}`)
  }
  for (const m of d.missing) lines.push(`not worn: ${m}`)
  return lines
}
