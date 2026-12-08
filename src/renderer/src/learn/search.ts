/**
 * Answers questions in Find (Mod+K): "dead cells", "3d to sprite", "make my
 * character attack", "why is it dark". Words are reduced to concepts (small
 * words dropped, plurals and -ing folded, synonyms joined), then each entry
 * is scored by how much of the question it covers and how strongly (its
 * title and the phrases people ask with count most), with a bonus when a
 * whole phrase of the entry appears in the question. Typos of one letter in
 * longer words still match. Pure, so it is tested with a list of real
 * phrasings (search.test.ts).
 */
import { fitsMode, type HowTo, type SceneKind } from './howto'

/** Words that carry no meaning in a question. */
const STOP = new Set(
  `a an the to of in on at for with and or but my me mine i im ive we us our you your yours can could would should will shall do does did doing done how what whats where wheres which who whom why when is are was were be been being it its this that these those there here want wanna need needs like get got gets make makes making made add adding create creating build building put give use using new some any just please let lets so up thing things way ways game games something kind sort into onto from about very really also have has had one ones own`.split(
    ' ',
  ),
)

/**
 * Words that mean the same thing here; the first of each group is the
 * concept. Kept to what people say about making games.
 */
const SYNONYMS: readonly string[][] = [
  ['character', 'player', 'hero', 'protagonist', 'avatar', 'guy', 'person', 'mc', 'knight', 'mage', 'wizard', 'warrior', 'adventurer'],
  ['enemy', 'monster', 'foe', 'baddie', 'baddy', 'mob', 'creature', 'slime', 'goblin', 'bad'],
  ['attack', 'fight', 'combat', 'sword', 'swing', 'slash', 'punch', 'hit', 'strike', 'melee', 'shoot', 'damage'],
  ['rain', 'drizzle', 'downpour', 'rainy', 'raining'],
  ['snow', 'snowy', 'snowing', 'blizzard'],
  ['weather', 'storm', 'stormy', 'climate', 'wind', 'windy'],
  ['big', 'bigger', 'large', 'larger', 'huge', 'enlarge', 'expand', 'extend', 'grow', 'size', 'resize', 'wider', 'longer'],
  ['map', 'level', 'stage', 'area', 'world', 'place', 'zone'],
  ['dark', 'darker', 'darkness', 'dim', 'black', 'gloomy', 'unlit', 'shadowy'],
  ['bright', 'brighter', 'brightness', 'exposure', 'lit'],
  ['light', 'lights', 'lighting', 'lamp', 'torch', 'lantern', 'glow', 'glowing'],
  ['sound', 'sounds', 'audio', 'sfx', 'noise', 'noises', 'footsteps'],
  ['music', 'song', 'songs', 'soundtrack', 'tune'],
  ['tree', 'forest', 'woods', 'bush', 'bushes', 'plant', 'plants', 'foliage', 'vegetation'],
  ['grass', 'grassy'],
  ['ground', 'floor', 'terrain', 'land', 'landscape', 'hills', 'hill', 'mountain', 'mountains', 'island'],
  ['water', 'lake', 'river', 'sea', 'ocean', 'pond'],
  ['fire', 'flame', 'flames', 'campfire', 'burning', 'bonfire'],
  ['animation', 'animate', 'animated', 'anim', 'anims', 'animating', 'mocap', 'motion'],
  ['walk', 'walking', 'run', 'running', 'move', 'moving', 'movement', 'controller'],
  ['jump', 'jumping', 'hop'],
  ['controls', 'control', 'key', 'keys', 'keyboard', 'button', 'buttons', 'gamepad', 'joystick', 'input', 'inputs', 'binding', 'bindings', 'rebind', 'remap', 'wasd'],
  ['slider', 'sliders', 'knob', 'knobs', 'dial', 'tweak', 'tweaks', 'tune', 'tuning', 'adjust', 'toggle', 'toggles'],
  ['mood', 'vibe', 'atmosphere', 'aesthetic', 'ambience', 'ambiance'],
  ['sky', 'sun', 'sunset', 'sunrise', 'dusk', 'dawn', 'daytime', 'day'],
  ['cloud', 'clouds', 'cloudy'],
  ['night', 'nighttime', 'evening', 'midnight', 'moon'],
  ['material', 'materials', 'texture', 'textures', 'surface', 'surfaces', 'shader'],
  ['moss', 'mossy', 'dirt', 'dirty', 'rust', 'rusty', 'wet', 'weathered'],
  ['puddle', 'puddles'],
  ['tile', 'tiles', 'tileset', 'tilesets', 'tilemap', 'tilemaps', 'autotile'],
  ['parallax', 'background', 'backgrounds', 'backdrop', 'foreground', 'depth'],
  ['layer', 'layers'],
  ['plan', 'story', 'quest', 'quests', 'board', 'boards', 'notes', 'outline', 'design', 'storyline', 'plot', 'dialogue'],
  ['behavior', 'behaviors', 'behaviour', 'behaviours', 'script', 'scripts', 'logic'],
  ['pickup', 'coin', 'coins', 'collectible', 'collectibles', 'collect', 'gem', 'gems', 'loot', 'item', 'items', 'powerup'],
  ['camera', 'cam', 'follow', 'following'],
  ['bake', 'baking', 'baked', 'render', 'rendering', 'convert', 'converting', 'turn', 'prerender', 'prerendered'],
  ['import', 'bring', 'upload', 'load', 'drag', 'drop'],
  ['model', 'models', 'mesh', 'meshes', 'glb', 'gltf', 'fbx', 'obj', 'blender', 'rigged', 'rig'],
  ['effect', 'effects', 'particle', 'particles', 'vfx', 'fx', 'smoke', 'sparks', 'magic', 'explosion', 'explosions'],
  ['prop', 'props', 'object', 'objects', 'furniture', 'crate', 'crates', 'barrel', 'barrels', 'decoration', 'decorations', 'decor', 'stuff', 'wall', 'walls'],
  ['reusable', 'prefab', 'prefabs', 'template', 'reuse', 'copies', 'instance', 'instances'],
  ['brush', 'scatter', 'spray', 'sprinkle', 'many', 'lots', 'bunch'],
  ['decal', 'decals', 'sticker', 'stickers', 'stain', 'stains', 'graffiti', 'crack', 'cracks'],
  ['draw', 'drawing', 'sketch', 'redraw'],
  ['sprite', 'sprites', 'spritesheet', 'pixelart', 'pixel', 'pixels', 'pixelated', '8bit', '16bit', 'retro'],
  ['play', 'test', 'playtest', 'try'],
  ['top', 'topdown', 'overhead', 'rpg', 'zelda'],
  ['platformer', 'platform', 'platforming', 'sidescroller', 'side', 'mario', 'metroidvania'],
  ['3d', 'three'],
  ['2d', 'two', 'flat'],
  ['direction', 'directions', 'facing', 'angles', 'eight', 'four'],
  ['image', 'images', 'picture', 'pictures', 'png', 'jpg', 'photo', 'art', 'artwork'],
  ['help', 'learn', 'tutorial', 'guide', 'explain', 'stuck', 'lost'],
  ['problem', 'broken', 'error', 'errors', 'bug', 'wrong', 'crash', 'fix', 'doesnt', 'wont', 'cant', 'not'],
  ['slow', 'lag', 'laggy', 'fps', 'stutter', 'performance', 'framerate'],
  ['health', 'hp', 'hearts', 'lives', 'life', 'die', 'death', 'dying'],
  ['door', 'doors', 'gate', 'gates'],
  ['talk', 'talking', 'npc', 'npcs', 'chat', 'conversation', 'speak', 'shop'],
  ['hud', 'ui', 'interface', 'menu', 'score', 'counter', 'healthbar'],
  ['weapon', 'weapons', 'gun', 'bow', 'staff', 'axe'],
  ['ladder', 'climb', 'climbing'],
  ['dash', 'roll', 'dodge'],
]

/** Plurals and -ing / -ed folded, for words not in the synonym list. */
function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3)
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2)
  if (word.length > 4 && word.endsWith('es') && /(s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

const CONCEPT = new Map<string, string>()
for (const group of SYNONYMS) {
  for (const word of group) if (!CONCEPT.has(word)) CONCEPT.set(word, group[0]!)
  // Their stems too, so "puddle" and "puddles" are one thing whichever is listed.
  for (const word of group) if (!CONCEPT.has(stem(word))) CONCEPT.set(stem(word), group[0]!)
}
/** Known words long enough to forgive a typo in. */
const VOCABULARY = [...CONCEPT.keys()].filter((w) => w.length >= 5)

export function conceptOf(word: string): string {
  const known = CONCEPT.get(word) ?? CONCEPT.get(stem(word))
  if (known) return known
  // A one-letter typo of a known word ("terain", "partcles").
  if (word.length >= 5) {
    const near = VOCABULARY.find((w) => nearlySame(word, w))
    if (near) return CONCEPT.get(near)!
  }
  return stem(word)
}

/** Lowercase words of a text, accents and punctuation gone, "3-d" / "3 d" read as "3d". */
export function rawWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/\b([23])\s*-?\s*d\b/g, '$1d')
    .replace(/\bpixel[\s-]+art\b/g, 'pixelart')
    .replace(/\btop\s*-?\s*down\b/g, 'topdown')
    .replace(/\bside\s*-?\s*scroll(er|ing)?\b/g, 'sidescroller')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** The concepts of a text, small words left out. */
export function concepts(text: string, keep?: ReadonlySet<string>): string[] {
  return rawWords(text)
    .filter((w) => (!STOP.has(w) || !!keep?.has(w)) && (w.length > 1 || /\d/.test(w)))
    .map(conceptOf)
}

/** Small words that carry a question made of nothing else: "what can I make?". */
const META: ReadonlySet<string> = new Set(['make', 'build', 'create', 'new', 'everything', 'things'])

interface Indexed {
  /** Best weight of each concept in the entry. */
  weights: Map<string, number>
  /** The entry's ask phrases as concept lists. */
  phrases: string[][]
  /** The same keeping the META words, for questions made only of them. */
  meta: string[][]
  /** The ask phrases word for word: a question typed exactly as listed wins. */
  exact: Set<string>
}

const WEIGHT = { title: 3, asks: 3, keywords: 2, sentence: 1, where: 0.75 } as const
const MAX_WEIGHT = 3

const indexCache = new WeakMap<HowTo, Indexed>()

function indexOf(entry: HowTo): Indexed {
  const hit = indexCache.get(entry)
  if (hit) return hit
  const weights = new Map<string, number>()
  const put = (text: string | undefined, weight: number) => {
    for (const c of concepts(text ?? '')) weights.set(c, Math.max(weights.get(c) ?? 0, weight))
  }
  put(entry.title, WEIGHT.title)
  for (const ask of entry.asks) put(ask, WEIGHT.asks)
  put(entry.keywords, WEIGHT.keywords)
  put(entry.sentence, WEIGHT.sentence)
  put(entry.where, WEIGHT.where)
  const phrases = entry.asks.map((a) => concepts(a)).filter((p) => p.length >= 1)
  const meta = entry.asks.map((a) => concepts(a, META)).filter((p) => p.length >= 1)
  const exact = new Set(entry.asks.map((a) => rawWords(a).join(' ')))
  const indexed = { weights, phrases, meta, exact }
  indexCache.set(entry, indexed)
  return indexed
}

/** Levenshtein distance, stopping early past 1 (only one-letter typos are forgiven). */
function nearlySame(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++edits > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else if (a[i + 1] === b[j] && a[i] === b[j + 1]) {
      // A swapped pair ("terrian") counts as one typo.
      i += 2
      j += 2
    } else {
      i++
      j++
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

/** How strongly one concept of the question matches the entry (0 = not at all). */
function matchWeight(token: string, index: Indexed, last: boolean): number {
  const exact = index.weights.get(token)
  if (exact) return exact
  let best = 0
  for (const [concept, weight] of index.weights) {
    // While typing: the last word may be the start of a longer one ("rai" for rain).
    if (last && token.length >= 3 && concept.startsWith(token)) best = Math.max(best, weight * 0.7)
    else if (token.length >= 5 && concept.length >= 5 && nearlySame(token, concept)) best = Math.max(best, weight * 0.6)
  }
  return best
}

/** The phrase's concepts appear in the question, in order (other words may sit between them). */
function inOrder(phrase: readonly string[], query: readonly string[]): boolean {
  let at = 0
  for (const token of query) if (token === phrase[at] && ++at === phrase.length) return true
  return false
}

export interface HowToHit {
  entry: HowTo
  /** 0 to about 1.4; 0.5 and up is a confident answer. */
  score: number
}

export interface SearchOptions {
  /** The open scene's kind: entries for it win ties. */
  mode?: SceneKind | null
  limit?: number
}

/** Scores one entry for a question (0 when it does not answer it). */
export function scoreHowTo(entry: HowTo, query: string, mode?: SceneKind | null): number {
  const tokens = concepts(query)
  return tokens.length ? scoreTokens(entry, tokens, rawWords(query).join(' '), mode, false) : scoreTokens(entry, concepts(query, META), rawWords(query).join(' '), mode, true)
}

function scoreTokens(entry: HowTo, tokens: readonly string[], typed: string, mode: SceneKind | null | undefined, loose: boolean): number {
  if (!tokens.length) return 0
  const index = indexOf(entry)
  const word4word = index.exact.has(typed)
  if (loose) {
    // A question of small words only ("what can I make?") is answered by a phrase that is it.
    if (word4word) return 1
    return index.meta.some((p) => p.length === tokens.length && p.every((c, i) => c === tokens[i])) ? 0.6 : 0
  }
  let matched = 0
  let weight = 0
  tokens.forEach((token, i) => {
    const w = matchWeight(token, index, i === tokens.length - 1)
    if (w > 0) {
      matched++
      weight += w
    }
  })
  if (!matched) return 0
  const coverage = matched / tokens.length
  // Most of the question must be about this entry (one word of two is enough for short questions).
  if (coverage < 0.5) return 0
  let score = 0.55 * coverage + 0.45 * (weight / (MAX_WEIGHT * tokens.length))
  let phrase = 0
  for (const p of index.phrases) {
    if (p.length === tokens.length && p.every((c, i) => c === tokens[i])) phrase = Math.max(phrase, 0.4)
    else if (p.length >= 2 && inOrder(p, tokens)) phrase = Math.max(phrase, 0.3)
    else if (tokens.length >= 2 && inOrder(tokens, p)) phrase = Math.max(phrase, 0.15)
  }
  score += word4word ? 0.5 : phrase
  // Things a person can make answer "how do I…" before the help of a section that mentions them.
  if (entry.group) score += 0.02
  if (mode) score += fitsMode(entry, mode) ? 0.03 : -0.06
  return score
}

/** Entries answering a question, best first. Ties keep the given order. */
export function searchHowTos(entries: readonly HowTo[], query: string, options: SearchOptions = {}): HowToHit[] {
  let tokens = concepts(query)
  const loose = !tokens.length
  if (loose) tokens = concepts(query, META)
  if (!tokens.length) return []
  const typed = rawWords(query).join(' ')
  const hits: (HowToHit & { at: number })[] = []
  entries.forEach((entry, at) => {
    const score = scoreTokens(entry, tokens, typed, options.mode, loose)
    if (score > 0) hits.push({ entry, score, at })
  })
  hits.sort((a, b) => b.score - a.score || a.at - b.at)
  return hits.slice(0, options.limit ?? 8).map(({ entry, score }) => ({ entry, score }))
}

/** The question has meaning beyond small words (so Find may show answers for it). */
export function isQuestion(query: string): boolean {
  return concepts(query).length > 0
}
