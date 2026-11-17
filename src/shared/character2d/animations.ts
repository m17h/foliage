/**
 * Which animation of a sprite sheet (or layered character) plays in each
 * situation of a 2D character: standing, walking, jumping, climbing...
 * Picked from the names the art already has, generously ("walk", "Walking",
 * "move_down", "walk-s", "run@left", "WalkUp"...), with the user's choices
 * (behavior parameters) on top. Pure; the engine's 2D behaviors and the
 * inspector's "Which animation plays when" list both use it.
 *
 * Directions: a sheet that declares `directions` (the engine's convention,
 * "walk@down") is turned by `sprite.face()` and only needs the plain name.
 * Other sheets often name their directions themselves ("walk_down",
 * "walk-up", "walk_side", "walkLeft"): those are found here, a missing left
 * or right is the other one mirrored, and "side" art faces right unless its
 * name says left.
 */

/** Situations of a 2D character, in the order the card lists them. */
export const SITUATIONS_2D = ['idle', 'walk', 'run', 'jump', 'fall', 'land', 'climb', 'wallSlide', 'dash', 'hurt', 'interact', 'die', 'attack', 'shoot', 'block'] as const
export type Situation2D = (typeof SITUATIONS_2D)[number]

/** How the card names each situation. */
export const SITUATION_LABELS: Record<Situation2D, string> = {
  idle: 'Standing',
  walk: 'Walking',
  run: 'Running',
  jump: 'Jumping up',
  fall: 'Falling',
  land: 'Landing',
  climb: 'Climbing',
  wallSlide: 'Sliding down a wall',
  dash: 'Dashing',
  hurt: 'Getting hurt',
  interact: 'Using things',
  die: 'Defeated',
  attack: 'Attacking',
  shoot: 'Shooting',
  block: 'Blocking',
}

/** Words that name each situation in animation names (the first is the conventional name). */
const WORDS: Record<Situation2D, readonly string[]> = {
  idle: ['idle', 'stand', 'standing', 'idling', 'breathe', 'breathing', 'rest', 'wait', 'waiting', 'still', 'default'],
  walk: ['walk', 'walking', 'move', 'moving', 'step', 'stroll', 'go'],
  run: ['run', 'running', 'sprint', 'sprinting', 'jog', 'jogging'],
  jump: ['jump', 'jumping', 'rise', 'rising', 'jumpup', 'leap', 'hop', 'takeoff'],
  fall: ['fall', 'falling', 'drop', 'dropping', 'descend', 'descending', 'airborne', 'air', 'midair'],
  land: ['land', 'landing', 'touchdown'],
  climb: ['climb', 'climbing', 'ladder', 'clamber'],
  wallSlide: ['wallslide', 'wall', 'slide', 'sliding', 'cling', 'wallgrab', 'grab'],
  dash: ['dash', 'dashing', 'roll', 'rolling', 'dodge', 'evade'],
  hurt: ['hurt', 'hit', 'damage', 'damaged', 'ouch', 'pain', 'flinch', 'knockback', 'stagger'],
  interact: ['interact', 'use', 'action', 'pickup', 'talk', 'open'],
  die: ['die', 'death', 'dead', 'dying', 'defeat', 'defeated', 'ko'],
  attack: ['attack', 'slash', 'swing', 'strike', 'melee', 'sword', 'punch', 'combo', 'stab', 'chop', 'bite', 'claw'],
  shoot: ['shoot', 'shot', 'fire', 'bow', 'throw', 'cast', 'spell', 'ranged', 'spit'],
  block: ['block', 'guard', 'shield', 'parry', 'defend', 'defense'],
}

/** What a situation uses when the art has nothing for it ('' = keep what plays). */
const FALLBACKS: Record<Situation2D, readonly Situation2D[]> = {
  idle: [],
  walk: ['run', 'idle'],
  run: ['walk', 'idle'],
  jump: ['fall', 'idle'],
  fall: ['jump', 'idle'],
  land: ['idle'],
  climb: ['walk', 'idle'],
  wallSlide: ['fall', 'jump', 'idle'],
  dash: ['run', 'walk', 'idle'],
  hurt: ['idle'],
  interact: ['idle'],
  die: ['hurt', 'idle'],
  attack: ['idle'],
  shoot: ['attack', 'idle'],
  block: ['idle'],
}

/** Direction words in names, to the engine's direction names. */
const DIRECTION_WORDS: Record<string, string> = {
  down: 'down', front: 'down', south: 'down', s: 'down', d: 'down', bottom: 'down', toward: 'down', towards: 'down',
  up: 'up', back: 'up', north: 'up', n: 'up', u: 'up', top: 'up', away: 'up', rear: 'up',
  left: 'left', west: 'left', w: 'left', l: 'left',
  right: 'right', east: 'right', e: 'right', r: 'right',
  side: 'side', sideways: 'side', profile: 'side',
  downleft: 'down-left', southwest: 'down-left', sw: 'down-left', dl: 'down-left',
  downright: 'down-right', southeast: 'down-right', se: 'down-right', dr: 'down-right',
  upleft: 'up-left', northwest: 'up-left', nw: 'up-left', ul: 'up-left',
  upright: 'up-right', northeast: 'up-right', ne: 'up-right', ur: 'up-right',
}
/** Single-letter direction words only count at the very end of a name ("walk-s", not "s_walk"). */
const SHORT = new Set(['s', 'd', 'n', 'u', 'w', 'l', 'e', 'r', 'sw', 'se', 'nw', 'ne', 'dl', 'dr', 'ul', 'ur'])

/** "WalkDown_02" -> ["walk", "down", "02"]. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_\-@.:/|()[\]]+/)
    .filter(Boolean)
}

export interface ParsedName {
  /** The animation as named in the sheet. */
  name: string
  /** Words that are not a direction or a number. */
  words: string[]
  /** Direction the name says ("down", "left", "side", "down-left"...), or null. */
  direction: string | null
}

/** Splits an animation name into its words and the direction it names. */
export function parseAnimationName(name: string): ParsedName {
  const all = nameWords(name)
  const at = name.lastIndexOf('@')
  let direction: string | null = null
  const words: string[] = []
  // Two words naming a diagonal ("down left", "up_right").
  for (let i = 0; i < all.length; i++) {
    const w = all[i]!
    const next = all[i + 1]
    if (next && (w === 'down' || w === 'up') && (next === 'left' || next === 'right')) {
      direction = `${w}-${next}`
      i++
      continue
    }
    const d = DIRECTION_WORDS[w]
    const last = i === all.length - 1 || all.slice(i + 1).every((x) => /^\d+$/.test(x))
    if (d && (!SHORT.has(w) || (last && i > 0) || (at > 0 && i > 0))) {
      direction = d
      continue
    }
    if (/^\d+$/.test(w)) continue
    words.push(w)
  }
  return { name, words, direction }
}

/** How well an animation name names a situation: 0 none; higher is better. */
function score(parsed: ParsedName, situation: Situation2D): number {
  const list = WORDS[situation]
  if (!parsed.words.length) return 0
  const joined = parsed.words.join('')
  let best = 0
  for (const [rank, word] of list.entries()) {
    const weight = 100 - rank
    if (parsed.words.length === 1 && parsed.words[0] === word) best = Math.max(best, weight + 50)
    else if (joined === word) best = Math.max(best, weight + 40)
    else if (parsed.words[0] === word) best = Math.max(best, weight + 10 - parsed.words.length)
    else if (parsed.words.includes(word)) best = Math.max(best, weight - parsed.words.length)
  }
  // "wall slide" is a slide on a wall, not walking; "jump fall" is falling.
  if (situation === 'wallSlide' && parsed.words.includes('wall') && parsed.words.some((w) => w === 'slide' || w === 'sliding' || w === 'cling' || w === 'grab')) best += 60
  if (situation === 'walk' && parsed.words.includes('wall')) best = 0
  if (situation === 'fall' && parsed.words.includes('jump') && parsed.words.some((w) => w === 'fall' || w === 'down' || w === 'falling')) best += 20
  if (situation === 'jump' && parsed.words.some((w) => w === 'fall' || w === 'falling' || w === 'land')) best = 0
  if (situation === 'land' && parsed.words.includes('jump')) best -= 20
  return Math.max(0, best)
}

/** One clip to show: its name in the sheet, mirrored or not. */
export interface ClipChoice {
  clip: string
  flip: boolean
}

/** What plays in a situation. */
export interface SituationPlan {
  situation: Situation2D
  /** The animation chosen (its base name; '' when nothing fits). */
  animation: string
  /**
   * Clips per facing, when the sheet names its own directions ("walk_down",
   * "walk_side"): 'down', 'up', 'left', 'right' and diagonals that exist. Null
   * when one clip serves every facing (or the sheet's own `directions` turn it).
   */
  facings: Record<string, ClipChoice> | null
  /** auto: found by name; set: the user's choice; fallback: another situation's; off: the user chose none; missing: nothing at all. */
  how: 'auto' | 'set' | 'fallback' | 'off' | 'missing'
  /** The situation whose animation a fallback uses. */
  from: Situation2D | null
}

export type AnimationPlan = Record<Situation2D, SituationPlan>

export interface PlanOptions {
  /** The sheet's own facing directions (`sheet.directions` and mirrors); its "walk@down" clips are folded into "walk". */
  directions?: readonly string[]
  /** The user's choices: situation -> animation name ('-' or 'none' for none, '' or missing for automatic). */
  choices?: Partial<Record<Situation2D, string>>
}

export const NONE_CHOICE = '-'

/** Animation names with the sheet's own direction clips ("walk@down") folded into one and internal clips ("_rest") left out. */
export function baseAnimationNames(names: readonly string[], directions: readonly string[] = []): string[] {
  const out = new Set<string>()
  for (const key of names) {
    if (key.startsWith('_')) continue
    const at = key.lastIndexOf('@')
    out.add(at > 0 && (directions.includes(key.slice(at + 1)) || !directions.length) ? key.slice(0, at) : key)
  }
  return [...out]
}

interface Group {
  /** The words without the direction, joined: animations of one group differ only by direction. */
  key: string
  parsed: ParsedName[]
}

function groupByWords(names: readonly string[]): Group[] {
  const groups = new Map<string, Group>()
  for (const name of names) {
    const parsed = parseAnimationName(name)
    const key = parsed.words.join(' ')
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, parsed: [] }))
    group.parsed.push(parsed)
  }
  return [...groups.values()]
}

/** Facing clips of a group whose names carry directions; null when no name does. */
function facingsOf(group: Group): Record<string, ClipChoice> | null {
  const named = group.parsed.filter((p) => p.direction)
  if (!named.length) return null
  const out: Record<string, ClipChoice> = {}
  for (const p of named) {
    if (p.direction === 'side') out.right ??= { clip: p.name, flip: false }
    else out[p.direction!] = { clip: p.name, flip: false }
  }
  const side = named.find((p) => p.direction === 'side')
  if (side) out.left ??= { clip: side.name, flip: true }
  if (out.right && !out.left) out.left = { clip: out.right.clip, flip: true }
  if (out.left && !out.right) out.right = { clip: out.left.clip, flip: true }
  const mirror = (a: string, b: string) => {
    if (out[a] && !out[b]) out[b] = { clip: out[a]!.clip, flip: !out[a]!.flip }
  }
  mirror('down-right', 'down-left')
  mirror('down-left', 'down-right')
  mirror('up-right', 'up-left')
  mirror('up-left', 'up-right')
  const plain = group.parsed.find((p) => !p.direction)
  if (plain) out[''] = { clip: plain.name, flip: false }
  return out
}

/** The best animation group for a situation, by name. */
function bestGroup(groups: readonly Group[], situation: Situation2D): Group | null {
  let best: Group | null = null
  let bestScore = 0
  for (const group of groups) {
    const s = Math.max(...group.parsed.map((p) => score(p, situation)))
    if (s > bestScore) {
      bestScore = s
      best = group
    }
  }
  return best
}

/** A group's display name: the plain clip, else the first direction's. */
function groupName(group: Group): string {
  return group.parsed.find((p) => !p.direction)?.name ?? group.parsed[0]!.name
}

/**
 * What plays in every situation, from the sheet's animation names and the
 * user's choices. Never throws; an empty sheet plans `missing` everywhere.
 */
export function planAnimations(names: readonly string[], options: PlanOptions = {}): AnimationPlan {
  const own = options.directions ?? []
  const bases = own.length ? baseAnimationNames(names, own) : names.filter((n) => !n.startsWith('_'))
  const groups = groupByWords(bases)
  const byName = new Map<string, Group>()
  for (const g of groups) for (const p of g.parsed) byName.set(p.name.toLowerCase(), g)

  const plan = {} as AnimationPlan
  const found = {} as Record<Situation2D, Group | null>
  for (const situation of SITUATIONS_2D) {
    const choice = options.choices?.[situation]?.trim()
    if (choice === NONE_CHOICE || choice?.toLowerCase() === 'none') {
      found[situation] = null
      plan[situation] = { situation, animation: '', facings: null, how: 'off', from: null }
      continue
    }
    if (choice) {
      const group = byName.get(choice.toLowerCase()) ?? null
      // A choice the art doesn't have (yet) is kept as typed: it plays once the art has it.
      found[situation] = group
      plan[situation] = group
        ? { situation, animation: choice, facings: facingsOf(group), how: 'set', from: null }
        : { situation, animation: choice, facings: null, how: 'set', from: null }
      continue
    }
    const group = bestGroup(groups, situation)
    found[situation] = group
    plan[situation] = group ? { situation, animation: groupName(group), facings: facingsOf(group), how: 'auto', from: null } : { situation, animation: '', facings: null, how: 'missing', from: null }
  }
  // Two situations should not share one animation by name when a better one exists ("run" for walk when "walk" is there).
  for (const situation of SITUATIONS_2D) {
    const p = plan[situation]
    if (p.how !== 'missing') continue
    for (const other of FALLBACKS[situation]) {
      const o = plan[other]
      if (o.animation && (o.how === 'auto' || o.how === 'set')) {
        plan[situation] = { situation, animation: o.animation, facings: o.facings, how: 'fallback', from: other }
        break
      }
    }
  }
  return plan
}

/** A frame of another animation held still: the animation of `from`, stopped at phase `at` (0..1). */
export interface HeldPose {
  from: Situation2D
  at: number
}

/**
 * What a character shows in the air when its art has neither a jump nor a
 * fall animation: a run (else walk) frame held still instead of the standing
 * pose. Rising holds a quarter into the cycle (the stride: legs apart, body
 * leaning on); falling holds half way (one knee up, the other leg reaching
 * down). Null when the art has a jump or fall, when the user turned the
 * situation off, or when there is no run or walk either.
 */
export function airPose(plan: AnimationPlan, situation: 'jump' | 'fall' | 'wallSlide'): HeldPose | null {
  // Art of its own (found by name or chosen by the user), or turned off: shown as it is.
  const own = (s: Situation2D) => plan[s].how === 'auto' || plan[s].how === 'set'
  if (plan[situation].how === 'off' || own(situation) || own('jump') || own('fall')) return null
  // A run or walk the art really has (not one standing in for the other, nor the standing pose).
  for (const from of ['run', 'walk'] as const) if (own(from) && plan[from].animation) return { from, at: situation === 'jump' ? 0.25 : 0.5 }
  return null
}

/**
 * The clips of a combo: the animation chosen for a situation and its numbered
 * siblings ("attack", "attack2", "attack_3"...), in order. One clip when it has none.
 */
export function comboClips(names: readonly string[], animation: string, directions: readonly string[] = []): string[] {
  if (!animation) return []
  const bases = directions.length ? baseAnimationNames(names, directions) : names.filter((n) => !n.startsWith('_'))
  const stem = (n: string) => n.replace(/[\s_-]*\d+$/, '').toLowerCase()
  const num = (n: string) => Number(/(\d+)$/.exec(n)?.[1] ?? 1)
  const want = stem(animation)
  const list = bases.filter((n) => stem(n) === want).sort((a, b) => num(a) - num(b))
  return list.length ? list : [animation]
}

/** Facing names (x right, y up), nearest first: a direction of 4 or 8. */
export function facingFromVector(x: number, y: number, eight: boolean): string {
  if (Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6) return 'down'
  const angle = Math.atan2(y, x) // 0 = right, counter-clockwise
  const sector = eight ? Math.round(angle / (Math.PI / 4)) : Math.round(angle / (Math.PI / 2)) * 2
  const names = ['right', 'up-right', 'up', 'up-left', 'left', 'down-left', 'down', 'down-right']
  return names[((sector % 8) + 8) % 8]!
}

/**
 * The clip for a facing from a situation's facings: the facing's own, else
 * the nearest one the art has (a diagonal falls back to its side, then to
 * up or down).
 */
export function clipForFacing(facings: Record<string, ClipChoice>, facing: string): ClipChoice | null {
  if (facings[facing]) return facings[facing]!
  const [vertical, horizontal] = facing.includes('-') ? facing.split('-') : [facing, '']
  const order = horizontal ? [horizontal, vertical!] : facing === 'left' || facing === 'right' ? [`down-${facing}`, `up-${facing}`, 'down'] : [`${facing}-right`, `${facing}-left`, 'down']
  for (const f of order) if (facings[f!]) return facings[f!]!
  return facings[''] ?? facings.down ?? facings.right ?? Object.values(facings)[0] ?? null
}

/** A line per situation for messages ("Standing idle; Walking walk (from run)..."). */
export function describePlan(plan: AnimationPlan, situations: readonly Situation2D[] = SITUATIONS_2D): string {
  return situations
    .map((s) => {
      const p = plan[s]
      const what = p.how === 'off' ? 'none (off)' : p.how === 'missing' ? 'nothing' : p.how === 'fallback' ? `${p.animation} (as ${p.from})` : p.animation
      return `${s} ${what}${p.facings ? ` [${Object.keys(p.facings).filter(Boolean).join('/')}]` : ''}`
    })
    .join('; ')
}
