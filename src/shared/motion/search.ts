/**
 * Finds clips by description ("heavy two-handed swing", "walk left",
 * "idle that loops") over clip names and facts. Words are expanded with
 * synonyms, matched against name words, tags, category and direction, and
 * facts in the query ("loops", "once", "in place", "fast", "short") filter
 * or rank. Deterministic; no network, no model.
 */
import { MOTION_CATEGORIES, type ClipFacts, type MotionCategory } from './facts'

export interface MotionSearchItem {
  facts: ClipFacts
  /** Where the clip lives (library path or pack id), for display and grouping. */
  source: string
}

export interface MotionSearchHit<T extends MotionSearchItem = MotionSearchItem> {
  item: T
  score: number
  /** Why it matched (for people and the agent). */
  why: string[]
}

const SYNONYMS: Record<string, string[]> = {
  attack: ['attack', 'swing', 'slash', 'strike', 'hit', 'combo', 'stab', 'punch', 'kick', 'chop', 'sword', 'melee'],
  swing: ['swing', 'slash', 'attack', 'strike', 'chop', 'combo', 'sword'],
  slash: ['slash', 'swing', 'sword', 'attack'],
  strike: ['strike', 'attack', 'swing', 'punch'],
  heavy: ['heavy', 'power', 'strong', 'big', 'two-handed', 'overhead', 'slam'],
  power: ['power', 'heavy', 'strong'],
  hit: ['hit', 'hurt', 'damage', 'knockback', 'stagger'],
  hurt: ['hurt', 'hit', 'damage', 'stagger'],
  die: ['die', 'death', 'dead'],
  death: ['death', 'die', 'dead'],
  walk: ['walk', 'stroll', 'step'],
  run: ['run', 'jog', 'sprint'],
  jog: ['jog', 'run'],
  sprint: ['sprint', 'run'],
  idle: ['idle', 'stand', 'breathe', 'wait', 'rest'],
  stand: ['stand', 'idle'],
  jump: ['jump', 'leap', 'hop'],
  sword: ['sword', 'blade'],
  gun: ['gun', 'pistol', 'rifle', 'shoot'],
  shoot: ['shoot', 'pistol', 'rifle', 'gun', 'fire'],
  magic: ['spell', 'cast', 'magic'],
  spell: ['spell', 'cast', 'magic'],
  cast: ['cast', 'spell'],
  punch: ['punch', 'jab', 'cross', 'hook'],
  block: ['block', 'parry', 'shield'],
  dodge: ['dodge', 'roll', 'dash'],
  crouch: ['crouch', 'sneak', 'low'],
  sneak: ['crouch', 'sneak'],
  sit: ['sit', 'sitting', 'seated'],
  wave: ['wave', 'greet', 'hello'],
  dance: ['dance'],
  pick: ['pick', 'pickup', 'grab', 'take'],
  pickup: ['pickup', 'pick'],
  swim: ['swim'],
  climb: ['climb', 'ledge', 'vault'],
  talk: ['talk', 'talking'],
  'two-handed': ['two-handed', 'heavy'],
  zombie: ['zombie'],
  push: ['push'],
  carry: ['carry', 'hold'],
}

const DIRECTION_WORDS: Record<string, string[]> = {
  forward: ['forward', 'forwards', 'ahead', 'fwd'],
  backward: ['backward', 'backwards', 'back', 'bwd', 'reverse'],
  left: ['left', 'strafe-left'],
  right: ['right', 'strafe-right'],
}

const STOP = new Set(['a', 'an', 'the', 'for', 'with', 'of', 'to', 'and', 'that', 'my', 'his', 'her', 'their', 'give', 'make', 'some', 'clip', 'animation', 'motion', 'move', 'please', 'character', 'knight', 'hero', 'player', 'enemy', 'like', 'is', 'it', 'on', 'in'])

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/two[\s_-]?hand(ed)?/g, 'two-handed')
    .replace(/in[\s-]place/g, 'in-place')
    .split(/[^a-z0-9-]+/)
    .filter((t) => t && !STOP.has(t))
}

function nameWords(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function stem(word: string): string {
  return word.replace(/(ing|ed|es|s)$/, '')
}

/** Ranks `items` for `query`; best first. Items without any match are left out unless the query is empty. */
export function searchMotion<T extends MotionSearchItem>(items: readonly T[], query: string, options: { limit?: number; category?: MotionCategory | null } = {}): MotionSearchHit<T>[] {
  const words = tokens(query)
  const wantLoop = words.includes('loop') || words.includes('looping') || words.includes('loops') || words.includes('cycle') || words.includes('repeat')
  const wantOnce = words.includes('once') || words.includes('one-shot') || words.includes('oneshot')
  const wantPlace = words.includes('in-place') || words.includes('stationary')
  const wantFast = words.includes('fast') || words.includes('quick')
  const wantSlow = words.includes('slow')
  const wantFree = words.includes('unarmed') || words.includes('empty-handed')
  const categoryWord = words.find((w) => (MOTION_CATEGORIES as readonly string[]).includes(w)) as MotionCategory | undefined
  const directions = Object.entries(DIRECTION_WORDS)
    .filter(([, list]) => list.some((w) => words.includes(w)))
    .map(([d]) => d)
  const terms = words.filter((w) => !['loop', 'looping', 'loops', 'cycle', 'repeat', 'once', 'one-shot', 'oneshot', 'in-place', 'stationary', 'fast', 'quick', 'slow'].includes(w) && !Object.values(DIRECTION_WORDS).flat().includes(w))
  const hits: MotionSearchHit<T>[] = []
  for (const item of items) {
    const f = item.facts
    if (options.category && f.category !== options.category) continue
    const nw = nameWords(f.name)
    const nameSet = new Set([...nw, ...nw.map(stem)])
    const tagSet = new Set([...f.tags, ...f.tags.map(stem)])
    let score = 0
    const why: string[] = []
    let matchedTerms = 0
    for (const term of terms) {
      const alts = SYNONYMS[term] ?? SYNONYMS[stem(term)] ?? [term]
      let best = 0
      let reason = ''
      for (const [k, alt] of [term, ...alts].entries()) {
        const exact = k === 0 ? 1 : 0.7
        const s = stem(alt)
        if (nameSet.has(alt) || nameSet.has(s)) {
          if (3 * exact > best) {
            best = 3 * exact
            reason = `name has "${alt}"`
          }
        } else if (tagSet.has(alt) || tagSet.has(s)) {
          if (2.5 * exact > best) {
            best = 2.5 * exact
            reason = alt === 'two-handed' ? 'both hands work together' : `tagged ${alt}`
          }
        } else if (f.category === alt || stem(f.category) === s) {
          if (2 * exact > best) {
            best = 2 * exact
            reason = `${f.category} motion`
          }
        } else if (f.name.toLowerCase().includes(alt) && alt.length >= 4) {
          if (1.5 * exact > best) {
            best = 1.5 * exact
            reason = `name contains "${alt}"`
          }
        }
      }
      if (best > 0) {
        matchedTerms++
        score += best
        why.push(reason)
      }
    }
    if (categoryWord && f.category === categoryWord) {
      score += 2
      why.push(`${f.category} motion`)
    }
    for (const d of directions) {
      if (f.direction === d || f.direction.endsWith(`-${d}`) || f.direction.startsWith(`${d}-`)) {
        score += f.direction === d ? 2 : 1
        why.push(`goes ${f.direction}`)
      } else if (f.direction !== 'none') score -= 1.5
    }
    if (wantLoop) score += f.loops ? 1.5 : -2
    if (wantOnce) score += f.loops ? -2 : 1.5
    if (wantPlace) score += f.rootMotion ? -1 : 0.5
    if (wantFast) score += Math.min(2, f.speed / 2.5)
    if (wantSlow) score += f.speed > 0 && f.speed < 1.6 ? 1 : 0
    if (wantFree) score += f.handsFree === 'both' ? 1 : -1
    // Phrases with several words prefer clips matching all of them.
    if (terms.length > 1) score += (matchedTerms / terms.length) * 1.5
    if (terms.length && matchedTerms === 0 && !categoryWord && directions.length === 0) continue
    if (!words.length) score = 0
    hits.push({ item, score: Math.round(score * 100) / 100, why: [...new Set(why)] })
  }
  hits.sort((a, b) => b.score - a.score || a.item.facts.name.localeCompare(b.item.facts.name))
  return hits.slice(0, options.limit ?? hits.length)
}

/**
 * Packs often ship each clip twice: in place and with root motion (a file
 * named like `*_RM.glb`, tagged `root-motion` by the pack index). Keeps one
 * of each pair: the in-place one, or the root-motion one when `rootMotion`.
 */
export function preferInPlace<T extends MotionSearchItem>(items: readonly T[], rootMotion = false): T[] {
  const group = (item: T) => `${item.source.replace(/\/[^/]*$/, '')}\u0000${item.facts.name}`
  const tagged = new Map<string, { root: boolean; other: boolean }>()
  for (const item of items) {
    const key = group(item)
    const entry = tagged.get(key) ?? { root: false, other: false }
    if (item.facts.tags.includes('root-motion')) entry.root = true
    else entry.other = true
    tagged.set(key, entry)
  }
  return items.filter((item) => {
    const entry = tagged.get(group(item))!
    if (!entry.root || !entry.other) return true
    return item.facts.tags.includes('root-motion') === rootMotion
  })
}

/** The query asks for root motion ("walk with root motion"). */
export function wantsRootMotion(query: string): boolean {
  return /root[\s-]?motion/i.test(query)
}
