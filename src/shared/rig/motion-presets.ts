/**
 * One-step setups for self-motion, chosen by feel: chain presets (tail,
 * snake, tentacle, rope, scarf), finding the feet of a creature and grouping
 * them so neighbours take turns. Pure; the editor and agents use them alike.
 */
import { CHAIN_DEFAULTS, type RigChain, type RigDoc, type RigLegs, type Vec2 } from './format'

type ChainMoves = Pick<RigChain, 'follow' | 'wave' | 'hang'>

export const CHAIN_PRESETS = {
  tail: { label: 'Tail', hint: 'Hangs, sways a little and trails behind', moves: { hang: { gravity: 0.6, stiffness: 0.45, damping: 0.35 }, wave: { amplitude: 6, length: 8, speed: 0.6 } } },
  snake: { label: 'Snake', hint: 'Follows the head and slithers', moves: { follow: { maxBend: 30, straighten: 0.05 }, wave: { amplitude: 14, length: 5, speed: 1.2 } } },
  tentacle: { label: 'Tentacle', hint: 'Waves and curls, with a little weight', moves: { wave: { amplitude: 16, length: 6, speed: 0.8 }, hang: { gravity: 0.3, stiffness: 0.55, damping: 0.4 } } },
  rope: { label: 'Rope or hair', hint: 'Hangs limp and swings', moves: { hang: { gravity: 1, stiffness: 0.1, damping: 0.25 } } },
  scarf: { label: 'Scarf', hint: 'Trails behind and flutters', moves: { follow: { maxBend: 25, straighten: 0.3 }, wave: { amplitude: 5, length: 4, speed: 2 } } },
} as const satisfies Record<string, { label: string; hint: string; moves: ChainMoves }>
export type ChainPreset = keyof typeof CHAIN_PRESETS

/** The preset a chain matches (its moves and their values), or null for one set by hand. */
export function chainPreset(chain: RigChain | undefined): ChainPreset | null {
  if (!chain) return null
  for (const [id, p] of Object.entries(CHAIN_PRESETS) as [ChainPreset, (typeof CHAIN_PRESETS)[ChainPreset]][]) {
    const m = p.moves as ChainMoves
    if (JSON.stringify(m.follow ?? null) === JSON.stringify(chain.follow ?? null) && JSON.stringify(m.wave ?? null) === JSON.stringify(chain.wave ?? null) && JSON.stringify(m.hang ?? null) === JSON.stringify(chain.hang ?? null)) return id
  }
  return null
}

/** A chain with a preset's moves (count and pictures kept from `current`). */
export function presetChain(preset: ChainPreset, current?: RigChain, count = 6): RigChain {
  const moves = CHAIN_PRESETS[preset].moves as ChainMoves
  const { follow: _f, wave: _w, hang: _h, ...rest } = current ?? { count }
  return { ...rest, count: current?.count ?? count, ...JSON.parse(JSON.stringify(moves)) }
}

/** Turns one move of a chain on (with its defaults) or off. */
export function toggleMove(chain: RigChain, move: 'follow' | 'wave' | 'hang', on: boolean): RigChain {
  const { [move]: _gone, ...rest } = chain
  return on ? { ...rest, [move]: { ...CHAIN_DEFAULTS[move] } } : rest
}

/**
 * Parts that look like feet: the lower bone of a two-bone limb (it has a
 * parent that is not the root), ending a branch, preferring leg-like names
 * and parts below their parent.
 */
export function footCandidates(doc: Pick<RigDoc, 'parts'>): string[] {
  const byName = new Map(doc.parts.map((p) => [p.name, p]))
  const kids = new Map<string, number>()
  for (const p of doc.parts) if (p.parent) kids.set(p.parent, (kids.get(p.parent) ?? 0) + 1)
  const raw = doc.parts
    .filter((p) => {
      if (p.chain) return false
      const parent = p.parent ? byName.get(p.parent) : undefined
      if (!parent || parent.parent === null) return false
      // The lowest bone of a limb: no children, or only a foot / claw hanging from it.
      const own = doc.parts.filter((c) => c.parent === p.name)
      if (own.length > 1) return false
      return !/arm|hand|head|neck|item|sword|weapon|hair|ear|eye|cape|scarf|tail/i.test(p.name)
    })
    .map((p) => p.name)
  // The deepest bone wins (a shin with a foot under it: the foot).
  const set = new Set(raw)
  return raw.filter((name) => !doc.parts.some((c) => c.parent === name && set.has(c.name)))
}

/** Step groups so feet next to each other take turns: sorted front to back (and side to side), then alternating. */
export function autoGroups(feet: readonly string[], restEnds: (foot: string) => Vec2): number[] {
  const order = feet.map((f, i) => ({ i, at: restEnds(f) })).sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1])
  const groups = new Array<number>(feet.length).fill(0)
  order.forEach((o, k) => (groups[o.i] = k % 2))
  return groups
}

/** Default legs for some feet, scaled to the character's size (frame height). */
export function defaultLegs(feet: string[], frameHeight: number, ground: 'side' | 'top', groups?: number[]): RigLegs {
  const unit = Math.max(1, frameHeight / 32)
  const legs: RigLegs = { feet, stride: Math.round(4 * unit * 2) / 2, lift: Math.round(2 * unit * 2) / 2, stepTime: 0.15, bob: Math.round(unit * 2) / 2, ground }
  if (groups && groups.some((g, i) => g !== i % 2)) legs.groups = groups
  return legs
}
