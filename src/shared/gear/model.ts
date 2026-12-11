/**
 * Gear on 3D characters: an item's `wornModel` is attached to a bone of the
 * character's model. Where each slot goes is the model's (its motion sidecar,
 * `<model>.motion.json`, `gear`), else a guess from the slot's `shows` through
 * the humanoid mapping (head -> Head, hand -> hand_r, ...):
 *
 *   "gear": {
 *     "main-hand": { "bone": "hand_r", "at": [0, 0.08, 0.02], "rot": [0, 0, 90],
 *                    "fits": { "weapons/great-axe": { "scale": 1.2 } } },
 *     "head": { "bone": "Head", "hides": ["Hair"] }
 *   }
 *
 * `at` is meters from the bone (in the bone's frame), `rot` degrees (x, y, z),
 * `scale` a factor on the item's own size.
 */

export type Vec3 = [number, number, number]

export interface ModelGearFit {
  at?: Vec3
  rot?: Vec3
  scale?: number
}

export interface ModelGearMount extends ModelGearFit {
  /** Bone(s) it rides on: humanoid slot names (Head, hand_r) or the model's own bone names. */
  bone: string[]
  /** Names of meshes hidden while something is worn (hair under a helmet). */
  hides?: string[]
  show?: false
  fits?: Record<string, ModelGearFit>
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const vec3 = (v: unknown): Vec3 | undefined => (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [v[0], v[1], v[2]] : undefined)
const names = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string' && !!n.trim()) : [])

function fit(raw: Record<string, unknown>): ModelGearFit {
  const out: ModelGearFit = {}
  const at = vec3(raw.at)
  const rot = vec3(raw.rot)
  if (at) out.at = at
  if (rot) out.rot = rot
  if (typeof raw.scale === 'number' && Number.isFinite(raw.scale) && raw.scale > 0) out.scale = Math.min(100, raw.scale)
  return out
}

/** Reads a model's `gear` (lenient: bad entries are left out). */
export function readModelGear(raw: unknown): Record<string, ModelGearMount> {
  if (!isObject(raw)) return {}
  const out: Record<string, ModelGearMount> = {}
  for (const [slot, value] of Object.entries(raw)) {
    if (!isObject(value)) continue
    const mount: ModelGearMount = { bone: names(value.bone), ...fit(value) }
    const hides = names(value.hides)
    if (hides.length) mount.hides = hides
    if (value.show === false) mount.show = false
    if (isObject(value.fits)) {
      const fits: Record<string, ModelGearFit> = {}
      for (const [item, f] of Object.entries(value.fits)) if (isObject(f)) fits[item] = fit(f)
      if (Object.keys(fits).length) mount.fits = fits
    }
    out[slot] = mount
  }
  return out
}

/** Humanoid slots (the engine's skeleton names, see shared/motion) for a slot's `shows` hint. */
/** Held things are modeled upright (+Y, the grip at the origin); the engine's hands hold blades along their +Z. */
const HELD: Vec3 = [90, 0, 0]
const HINTS: [RegExp, string[], Vec3?][] = [
  [/^(head|helmet|hat|helm|hood|crown|face|mask|hair|ears?)$/i, ['Head']],
  [/^(hand|main|mainhand|main-hand|weapon|right-?hand|hand-?right|hand-?r|held|tool)$/i, ['hand_r'], HELD],
  [/^(offhand|off-hand|shield|left-?hand|hand-?left|hand-?l|second)$/i, ['hand_l'], HELD],
  [/^(body|chest|torso|armor|armour|shirt|top|coat|robe|clothes|back|cape|cloak|wings?|quiver|backpack)$/i, ['spine_03']],
  [/^(feet|boots?|shoes?)$/i, ['foot_l', 'foot_r']],
  [/^(legs|pants|trousers|skirt)$/i, ['thigh_l', 'thigh_r']],
  [/^(hands|gloves?|gauntlets?)$/i, ['hand_l', 'hand_r']],
  [/^(waist|belt|hips?)$/i, ['pelvis']],
  [/^(neck|necklace|amulet|scarf)$/i, ['neck_01']],
]

/** A mount from a hint (null when the hint names nothing known: the bone of that name is tried). */
export function guessModelMount(slot: string, hint: string): ModelGearMount | null {
  for (const key of [hint, slot]) {
    const rule = HINTS.find(([re]) => re.test(key.trim()))
    if (rule) return { bone: rule[1], ...(rule[2] ? { rot: rule[2] } : {}) }
  }
  return hint.trim() ? { bone: [hint.trim()] } : null
}

/** Bone names to try for a humanoid slot when a model has no mapping (common spellings). */
export function boneSpellings(slot: string): RegExp[] {
  const side = slot.endsWith('_r') ? '(r|right)' : slot.endsWith('_l') ? '(l|left)' : ''
  const base = slot.replace(/_0?\d+$/, '').replace(/_(l|r)$/, '').toLowerCase()
  const word = base === 'spine' ? '(spine|chest)' : base === 'pelvis' ? '(pelvis|hips)' : base === 'thigh' ? '(thigh|upleg|upperleg)' : base
  return side ? [new RegExp(`${word}[._ -]?${side}$`, 'i'), new RegExp(`${side}[._ -]?${word}$`, 'i'), new RegExp(`${side}.*${word}|${word}.*${side}`, 'i')] : [new RegExp(`^${word}$`, 'i'), new RegExp(word, 'i')]
}

/** The mount of a slot from a model's `gear` (else the guess from `shows`) with only `item`'s fit; null when not shown. */
export function mountForItem(gear: unknown, slot: string, hint: string, item: string): { mount: ModelGearMount; guessed: boolean } | null {
  const own = readModelGear(gear)[slot]
  if (own?.show === false) return null
  const mount = own ?? guessModelMount(slot, hint || slot)
  if (!mount || !mount.bone.length) return null
  const fit = mount.fits?.[item]
  const { fits: _fits, ...rest } = mount
  void _fits
  return { mount: fit ? { ...rest, fits: { [item]: fit } } : rest, guessed: !own }
}

/**
 * A model's `gear` with one item's fit in a slot (null or empty: the fit removed). A guessed place is written
 * too, so the fit has a bone; everything else in `gear` is kept.
 */
export function gearWithFit(gear: unknown, slot: string, item: string, mount: ModelGearMount, fit: ModelGearFit | null): Record<string, unknown> {
  const out = { ...(isObject(gear) ? gear : {}) } as Record<string, unknown>
  const had = out[slot]
  const own: Record<string, unknown> = isObject(had) ? { ...had } : { bone: mount.bone.length === 1 ? mount.bone[0] : mount.bone, ...(mount.at ? { at: mount.at } : {}), ...(mount.rot ? { rot: mount.rot } : {}), ...(mount.scale ? { scale: mount.scale } : {}) }
  const fits = { ...(isObject(own.fits) ? own.fits : {}) } as Record<string, unknown>
  if (fit && (fit.at || fit.rot || fit.scale !== undefined)) fits[item] = fit
  else delete fits[item]
  if (Object.keys(fits).length) own.fits = fits
  else delete own.fits
  out[slot] = own
  return out
}
