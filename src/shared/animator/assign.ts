/**
 * Automatic clip assignment: which of a character's clips (and, in the
 * editor, clips it could get from installed animation packs) mean idle,
 * walk, run, jump, attack... from their names and facts (category,
 * direction, loops, speed, crouched, airborne; src/shared/motion/facts.ts).
 * "Walk_Loop" is walking, "Jog_Fwd_Loop" running, "Jump_Start" jumping,
 * "Sword_Regular_A/B/C" three attacks in turn. What the animator file sets
 * wins; "" turns a situation off.
 */
import type { ClipFacts } from '../motion/facts'
import { ACTION_SITUATIONS, isSituation, SITUATIONS, type ActionSettings, type AnimatorFile, type SituationId } from './format'

/** A clip the character can use: one it has (`available`) or one an installed pack offers. */
export interface ClipCandidate extends Partial<Omit<ClipFacts, 'name'>> {
  name: string
  /** The model plays it already (its own or its libraries'); false: it would be copied from `source`. */
  available: boolean
  /** Where it comes from (a library path, or a `pack:` reference for clips not in the project yet). */
  source?: string
}

export type AssignHow = 'set' | 'auto' | 'off' | 'missing'

export interface Assignment {
  /** Chosen clip names per situation (several for attacks and hits: played in turn). */
  clips: Record<SituationId, string[]>
  how: Record<SituationId, AssignHow>
  /** The candidate chosen for each clip name (its source and facts). */
  picked: Record<string, ClipCandidate>
  /** Situations with nothing to play and what they use instead. */
  fallbacks: Partial<Record<SituationId, SituationId | null>>
  /** Custom actions from the file (`do('wave')`). */
  actions: Record<string, ActionSettings & { clips: string[] }>
  /** Plain sentences: "No jump animation found: it will use the standing one." */
  warnings: string[]
  /** Chosen clips the model does not have yet (copy them from their packs). */
  needs: ClipCandidate[]
}

const words = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

const HELD = ['torch', 'pistol', 'rifle', 'gun', 'lantern', 'shield', 'carry', 'phone', 'rail', 'zombie', 'formal', 'sitting', 'talking', 'driving', 'ninja', 'drunk', 'injured', 'push', 'farm']
const NEVER = ['tpose', 'pose', 'a', 't']

/** "walking" -> "walk", "running" -> "run", "crouched" -> "crouch", "backwards" -> "backward". */
function stem(word: string): string {
  let w = word
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3)
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2)
  else if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  if (/(bb|dd|gg|mm|nn|pp|rr|tt)$/.test(w)) w = w.slice(0, -1)
  if (w === 'dy' || w === 'di') w = 'die'
  return w
}

interface Info {
  c: ClipCandidate
  w: string[]
  has: (...x: string[]) => boolean
  /** Unknown (no facts, nothing in the name) is undefined. */
  loops: boolean | undefined
  moving: boolean
  low: boolean
  root: boolean
  held: number
}

function info(c: ClipCandidate): Info {
  const w = words(c.name)
  const tags = c.tags ?? []
  const all = new Set([...w, ...w.map(stem), ...tags])
  const has = (...x: string[]) => x.some((v) => all.has(v))
  const loops = c.loops ?? (/loop|cycle/i.test(c.name) ? true : undefined)
  const speed = c.speed ?? 0
  const moving = speed > 0.15 || has('walk', 'run', 'jog', 'sprint', 'fwd', 'forward', 'strafe', 'bwd', 'backward')
  const low = (c.lowest ?? 1) < 0.75 || has('crouch')
  const root = tags.includes('root-motion') || /_rm$/i.test(c.source ?? '') || /_rm\.(glb|gltf)/i.test(c.source ?? '')
  const held = HELD.filter((h) => all.has(h)).length
  return { c, w, has, loops, moving, low, root, held }
}

type Scorer = (i: Info) => number

const NO = -Infinity
/** Shared preferences: in place over root motion, plain over props, short names, the model's own. */
const common = (i: Info, score: number) => (score === NO ? NO : score - i.held * 4 - (i.root ? 2 : 0) - i.w.length * 0.15 + (i.c.available ? 4 : 0))
/** Made to repeat (or not known not to). */
const loopy = (i: Info) => i.loops !== false
const forwardish = (i: Info) => !i.c.direction || i.c.direction === 'forward' || i.c.direction === 'none'

const SCORERS: Record<SituationId, Scorer> = {
  idle: (i) => (i.has('idle') && !i.moving && !i.low && !i.has('swim', 'jump', 'sword', 'spell', 'no', 'fold') && i.c.category !== 'combat' ? 10 + (i.loops ? 3 : i.loops === false ? -4 : 0) + (i.c.category === 'idle' ? 1 : 0) : NO),
  walk: (i) => (i.has('walk') && loopy(i) && forwardish(i) && !i.low && !i.has('back', 'bwd', 'left', 'right', 'strafe') ? 10 + ((i.c.speed ?? 1) <= 2.5 ? 1 : -3) : NO),
  run: (i) => (i.has('run', 'jog') && loopy(i) && forwardish(i) && !i.low && !i.has('sprint', 'back', 'bwd', 'left', 'right', 'strafe') ? 10 + (i.has('run') ? 1 : 0) : NO),
  sprint: (i) => (i.has('sprint') && loopy(i) && !i.low ? 10 : i.has('run') && i.has('fast') && loopy(i) ? 7 : NO),
  jump: (i) => (i.has('jump') && !i.has('land', 'loop', 'idle', 'fall') && !i.loops ? 10 + (i.has('start', 'up', 'begin') ? 3 : 0) : NO),
  fall: (i) => (i.has('fall', 'falling') || (i.has('jump', 'air') && (i.loops || i.has('loop', 'idle'))) ? 10 + (i.loops ? 1 : 0) : NO),
  land: (i) => (i.has('land', 'landing') && !i.has('lay') ? 10 : NO),
  crouch: (i) => (i.has('crouch') && !i.moving && !i.has('swim', 'slide') ? 10 + (i.loops ? 2 : 0) + (i.w.includes('crouch') ? 3 : 0) : NO),
  sneak: (i) => (i.has('crouch', 'sneak') && i.moving && loopy(i) && !i.has('swim', 'slide') ? 10 + (i.w.includes('crouch') || i.w.includes('sneak') ? 3 : 0) : NO),
  swimIdle: (i) => (i.has('swim') && i.has('idle', 'tread', 'float') ? 10 : NO),
  swim: (i) => (i.has('swim') && !i.has('idle', 'tread', 'float') && loopy(i) ? 10 : NO),
  walkBack: (i) => (i.has('walk', 'run', 'jog') && (i.has('back', 'bwd', 'backward', 'backwards') || i.c.direction === 'backward') && loopy(i) ? 10 : NO),
  strafeLeft: (i) => ((i.has('strafe', 'walk', 'step') && (i.has('left') || i.c.direction === 'left') && loopy(i)) ? 10 + (i.has('strafe') ? 1 : 0) : NO),
  strafeRight: (i) => ((i.has('strafe', 'walk', 'step') && (i.has('right') || i.c.direction === 'right') && loopy(i)) ? 10 + (i.has('strafe') ? 1 : 0) : NO),
  roll: (i) => (i.has('roll', 'dodge', 'evade') ? 10 + (i.has('roll') ? 1 : 0) : i.has('dash') && !i.has('sword', 'shield') ? 6 : NO),
  attack: (i) =>
    !i.loops && i.has('attack', 'sword', 'punch', 'jab', 'cross', 'hook', 'slash', 'swing', 'stab', 'strike', 'kick', 'melee', 'axe', 'spear') && !i.has('block', 'idle', 'aim', 'reload', 'rec', 'dash', 'shield', 'pistol', 'spell', 'enter', 'exit', 'break', 'zombie')
      ? 10 - (i.has('combo') ? 3 : 0) - (i.has('heavy') ? 2 : 0) - ((i.c.duration ?? 1) > 1.6 ? 1.5 : 0)
      : NO,
  cast: (i) => (i.has('spell', 'cast', 'magic') && !i.has('idle', 'enter', 'exit') && !i.loops ? 10 + (i.has('shoot', 'cast') ? 1 : 0) : NO),
  interact: (i) => (i.has('interact', 'pick', 'pickup', 'use', 'open', 'grab') && !i.loops && !i.has('table') ? 10 : i.has('pick', 'pickup') ? 8 : NO),
  hit: (i) => (i.has('hit', 'hurt', 'damage', 'flinch', 'impact') && !i.has('death', 'die', 'dead') && !i.loops ? 10 - (i.has('knockback', 'knock') ? 2 : 0) : NO),
  death: (i) => (i.has('death', 'die', 'dying', 'dead') && !i.loops ? 10 + (i.has('death') ? 1 : 0) : NO),
}

/** What a missing situation plays instead (first that has clips), and the sentence that says so. */
const FALLBACKS: Partial<Record<SituationId, { use: SituationId[]; text: (label: string) => string }>> = {
  idle: { use: [], text: () => 'No standing animation found: the character will hold its rest pose.' },
  walk: { use: ['run'], text: () => 'No walking animation found: it will run slowly instead.' },
  run: { use: ['walk'], text: () => 'No running animation found: it will walk faster instead.' },
  sprint: { use: ['run', 'walk'], text: () => '' },
  jump: { use: ['fall', 'idle'], text: () => 'No jump animation found: it will use the standing one.' },
  fall: { use: ['jump', 'idle'], text: () => '' },
  land: { use: [], text: () => '' },
  crouch: { use: ['idle'], text: () => '' },
  sneak: { use: ['walk'], text: () => '' },
  swimIdle: { use: ['idle'], text: () => '' },
  swim: { use: ['walk'], text: () => '' },
  walkBack: { use: [], text: () => '' },
  strafeLeft: { use: [], text: () => '' },
  strafeRight: { use: [], text: () => '' },
  roll: { use: [], text: () => '' },
  attack: { use: [], text: () => 'No attack animation found: attacking does nothing on screen.' },
  cast: { use: ['attack'], text: () => '' },
  interact: { use: [], text: () => '' },
  hit: { use: [], text: () => '' },
  death: { use: [], text: () => 'No death animation found: the character will just stop.' },
}

/** Clips of one family ("Sword_Regular_A", "_B", "_C"): the name without a final letter or number. */
const familyOf = (name: string) => name.replace(/(_?(loop|[a-d]|0?\d+))+$/i, '').toLowerCase()

const VARIANTS: Partial<Record<SituationId, number>> = { attack: 3, hit: 2 }
/** Variants of one family (attack combos) or simply the best few (hit reactions). */
const FAMILY: Partial<Record<SituationId, boolean>> = { attack: true }

/**
 * Assigns clips to every situation. `candidates`: clips the model has
 * (`available`) and, optionally, clips it could get. `wanted`: situations
 * that matter for the warnings (default all with a warning text).
 */
export function assignClips(candidates: readonly ClipCandidate[], file: AnimatorFile | null = null, wanted?: readonly SituationId[]): Assignment {
  const infos = dedupe(candidates).map(info).filter((i) => !i.w.every((x) => NEVER.includes(x)) && !/^a_?t_?pose$/i.test(i.c.name))
  const byName = new Map<string, ClipCandidate>()
  for (const i of infos) if (!byName.has(i.c.name.toLowerCase()) || i.c.available) byName.set(i.c.name.toLowerCase(), i.c)
  const clips = {} as Record<SituationId, string[]>
  const how = {} as Record<SituationId, AssignHow>
  const picked: Record<string, ClipCandidate> = {}
  const warnings: string[] = []
  const used = new Set<string>()
  const pick = (c: ClipCandidate) => {
    picked[c.name] = c
    used.add(c.name)
    return c.name
  }

  for (const { id } of SITUATIONS) {
    const set = file?.clips?.[id]
    if (set !== undefined) {
      const list = (Array.isArray(set) ? set : [set]).filter((n) => n !== '')
      if (list.length === 0) {
        clips[id] = []
        how[id] = 'off'
        continue
      }
      clips[id] = list.map((n) => {
        const c = byName.get(n.toLowerCase())
        if (!c) warnings.push(`"${n}" (set for ${labelOf(id)}) is not one of the character's animations.`)
        return c ? pick(c) : n
      })
      how[id] = 'set'
      continue
    }
    const scored = infos
      .map((i) => ({ i, s: common(i, SCORERS[id](i)) }))
      .filter((x) => x.s !== NO)
      .sort((a, b) => b.s - a.s || a.i.c.name.localeCompare(b.i.c.name))
    // Never the same clip for two movement situations (walk is not also run).
    const fresh = scored.filter((x) => !used.has(x.i.c.name) || ACTION_SITUATIONS.includes(id) || id === 'hit' || id === 'death')
    if (fresh.length === 0) {
      clips[id] = []
      how[id] = 'missing'
      continue
    }
    const variants = VARIANTS[id] ?? 1
    if (variants > 1 && !FAMILY[id]) {
      const top = fresh[0]!.s
      clips[id] = fresh.filter((x) => x.s > top - 1.5).slice(0, variants).map((x) => pick(x.i.c))
    } else if (variants > 1) {
      // The best family: its best clip, plus a little for each sibling. Families are clips named alike
      // ("Sword_Regular_A/B/C"), else clips sharing their first word ("Punch_Jab", "Punch_Cross").
      const bestFamily = (keyOf: (name: string) => string) => {
        const families = new Map<string, { s: number; members: Info[] }>()
        for (const x of fresh) {
          // Pack clips: one family per pack file ("pack:id/file.glb#clip" without the clip).
          const key = keyOf(x.i.c.name) + (x.i.c.available ? '' : `|${(x.i.c.source ?? '').split('#')[0]}`)
          const f = families.get(key) ?? { s: -Infinity, members: [] }
          f.s = Math.max(f.s, x.s)
          f.members.push(x.i)
          families.set(key, f)
        }
        let found: { s: number; members: Info[] } | null = null
        for (const f of families.values()) {
          const score = f.s + Math.min(variants, f.members.length) * 0.75
          if (!found || score > found.s + Math.min(variants, found.members.length) * 0.75) found = f
        }
        return found!
      }
      let best = bestFamily(familyOf)
      if (best.members.length === 1) best = bestFamily((name) => words(name)[0] ?? name)
      const members = best!.members
        .filter((m) => common(m, SCORERS[id](m)) > best!.s - 3)
        .sort((a, b) => a.c.name.localeCompare(b.c.name))
        .slice(0, variants)
      clips[id] = members.map((m) => pick(m.c))
    } else clips[id] = [pick(fresh[0]!.i.c)]
    how[id] = 'auto'
  }

  const fallbacks: Assignment['fallbacks'] = {}
  for (const { id } of SITUATIONS) {
    if (clips[id].length || how[id] === 'off') continue
    const rule = FALLBACKS[id]
    const use = rule?.use.find((u) => clips[u].length > 0) ?? null
    fallbacks[id] = use
    const text = rule?.text(labelOf(id)) ?? ''
    if (text && (!wanted || wanted.includes(id))) warnings.push(id === 'walk' && !use ? 'No walking or running animation found: the character will slide around.' : id === 'run' && !use ? '' : text)
  }

  const actions: Assignment['actions'] = {}
  for (const [name, settings] of Object.entries(file?.actions ?? {})) {
    const own = settings.clips ?? (isSituation(name) ? undefined : file?.clips?.[name])
    const list = own === undefined ? (isSituation(name) ? clips[name] : []) : (Array.isArray(own) ? own : [own]).filter(Boolean)
    for (const n of list) {
      const c = byName.get(n.toLowerCase())
      if (c) pick(c)
      else if (!isSituation(name) || own !== undefined) warnings.push(`"${n}" (set for ${name}) is not one of the character's animations.`)
    }
    actions[name] = { ...settings, clips: list.map((n) => byName.get(n.toLowerCase())?.name ?? n) }
  }
  // Custom actions named only in "clips".
  for (const [name, value] of Object.entries(file?.clips ?? {})) {
    if (isSituation(name) || actions[name]) continue
    const list = (Array.isArray(value) ? value : [value]).filter(Boolean)
    for (const n of list) {
      const c = byName.get(n.toLowerCase())
      if (c) pick(c)
      else warnings.push(`"${n}" (set for ${name}) is not one of the character's animations.`)
    }
    actions[name] = { clips: list.map((n) => byName.get(n.toLowerCase())?.name ?? n) }
  }
  const needs = Object.values(picked).filter((c) => !c.available)
  return { clips, how, picked, fallbacks, actions, warnings: warnings.filter(Boolean), needs }
}

/** Plain label of a situation ("Jumping"). */
export function labelOf(id: SituationId | string): string {
  return SITUATIONS.find((s) => s.id === id)?.label ?? id
}

/** One candidate per name: the model's own first, then in place over root motion. */
function dedupe(candidates: readonly ClipCandidate[]): ClipCandidate[] {
  const best = new Map<string, ClipCandidate>()
  const rank = (c: ClipCandidate) => (c.available ? 0 : 2) + ((c.tags ?? []).includes('root-motion') || /_rm\.(glb|gltf)/i.test(c.source ?? '') ? 1 : 0)
  for (const c of candidates) {
    const key = c.name.toLowerCase()
    const prev = best.get(key)
    if (!prev || rank(c) < rank(prev)) best.set(key, c)
  }
  return [...best.values()]
}
