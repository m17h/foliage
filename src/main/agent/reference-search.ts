/**
 * `engine_reference({ question })`: a plain question ("how do I make a
 * top-down character attack?") answered with the sections of the reference
 * that answer it, not only a whole topic by name. Sections are the headed
 * parts of every topic and the playbooks; scoring is word overlap (light
 * stemming, synonyms of game words) with headings counting more.
 */
export interface Section {
  topic: string
  heading: string
  text: string
}

const STOP = new Set('a an the to of in on for and or with how do i my me make can is are it be this that what which when where use using get add want should does into from at by as so like any some there their you your we our'.split(' '))

/** Words that mean the same thing in a question and in the reference. */
const SYNONYMS: Record<string, string[]> = {
  attack: ['primary', 'swing', 'hit', 'combat', 'sword'], hurt: ['damage', 'hit', 'health'], damage: ['hurt', 'health'], health: ['hurt', 'damage', 'die'],
  jump: ['platformer'], walk: ['move', 'movement', 'run'], move: ['movement', 'walk', 'velocity'], player: ['character', 'hero'], hero: ['character', 'player'],
  enemy: ['patroller', 'wanderer', 'chase', 'npc'], chase: ['enemy', 'wanderer', 'patroller'], topdown: ['top-down', 'rpg'], rpg: ['topdown', 'top-down'],
  tile: ['tilemap', 'tiles', 'autotile'], map: ['tilemap', 'terrain', 'tiles'], ground: ['terrain', 'tile', 'floor'], sprite: ['sprites', 'sheet'],
  animation: ['animations', 'clip', 'clips', 'motion'], animations: ['animation', 'clip', 'motion'], sound: ['audio', 'music', 'ambience'], music: ['sound', 'song'], song: ['music', 'melody'], soundtrack: ['music', 'song'], sfx: ['sound', 'effect'], noise: ['sound'],
  light: ['lighting', 'mood', 'look'], look: ['mood', 'sky', 'fog', 'grade'], prettier: ['look', 'mood', 'materials'], better: ['look', 'mood'],
  camera: ['follow', 'followcamera2d'], pickup: ['coin', 'trigger', 'collect'], coin: ['pickup', 'trigger'], door: ['trigger', 'interact'],
  model: ['models', 'blender', 'glb'], blender: ['model', 'builder'], pixel: ['pixel-art', 'sprite'], bake: ['pixel-art-from-3d', 'model_to_pixel_art'],
  place: ['place_objects', 'scatter'], scatter: ['place_objects', 'place'], prop: ['props', 'objects', 'place_objects'], props: ['prop', 'objects'],
  slider: ['sliders', 'tuning'], tuning: ['sliders'], toggle: ['sliders'], knob: ['sliders'], tweak: ['sliders'], filter: ['filters', 'shader'], shader: ['filters'], postprocess: ['filters'], glsl: ['filters'], weather: ['rain', 'snow', 'effects'], fire: ['effects', 'campfire'], particle: ['effects'], ui: ['hud', 'addui'], hud: ['ui', 'addui'],
  roll: ['dodge'], dodge: ['roll'], test: ['play_game', 'input', 'watch'],
  wind: ['weather', 'effects', 'wind'], grass: ['terrain', 'scatter', 'grass'], tree: ['terrain', 'scatter', 'plants'],
  rain: ['weather', 'effects'], snow: ['weather', 'effects'], fog: ['look', 'mood', 'mist'], footstep: ['sound', 'steps'],
  water: ['reflection', 'waves', 'splash'], reflection: ['water', 'reflect'], pond: ['water'], lake: ['water'], waves: ['water', 'splash'], swim: ['water'],
}

function stem(word: string): string {
  return word.replace(/(ing|ed|es|s)$/, '').replace(/-/g, '')
}

export function questionWords(question: string): string[] {
  const words = question.toLowerCase().replace(/top[\s-]down/g, 'topdown').split(/[^a-z0-9_-]+/).filter((w) => w.length > 1 && !STOP.has(w))
  const out = new Set<string>()
  for (const w of words) {
    out.add(stem(w))
    for (const s of SYNONYMS[w] ?? SYNONYMS[stem(w)] ?? []) out.add(stem(s))
  }
  return [...out]
}

/** The headed parts of a topic (## and ### headings; a playbook's bold first words count as a heading). */
export function sectionsOf(topic: string, text: string): Section[] {
  const out: Section[] = []
  for (const part of text.split(/\n(?=#{2,3} )|\n\n(?=\*\*[^*]+\*\*)/)) {
    const first = part.split('\n')[0] ?? ''
    const heading = first.startsWith('#') ? first.replace(/^#+\s*/, '') : /^\*\*([^*]+)\*\*/.exec(first)?.[1] ?? topic
    if (part.trim().length > 40) out.push({ topic, heading, text: part.trim() })
  }
  return out
}

function score(section: Section, words: readonly string[]): number {
  const heading = section.heading.toLowerCase().replace(/top[\s-]down/g, 'topdown')
  const body = section.text.toLowerCase().replace(/top[\s-]down/g, 'topdown')
  let total = 0
  for (const w of words) {
    if (!w) continue
    if (heading.includes(w)) total += 4
    if (section.topic.includes(w)) total += 2
    const hits = body.split(w).length - 1
    if (hits) total += Math.min(4, 1 + Math.log2(hits))
  }
  // Long sections match everything a little: prefer focused ones.
  return total / Math.pow(Math.max(400, section.text.length) / 400, 0.25)
}

/** The best sections for a question, at most `budget` characters, best first. */
export function answerQuestion(question: string, sections: readonly Section[], budget = 7000): Section[] {
  const words = questionWords(question)
  if (!words.length) return []
  const ranked = sections.map((s) => ({ s, v: score(s, words) })).filter((r) => r.v > 0).sort((a, b) => b.v - a.v)
  const out: Section[] = []
  let used = 0
  for (const { s, v } of ranked) {
    if (out.length && (v < ranked[0]!.v * 0.45 || out.length >= 3)) break
    if (used + s.text.length > budget && out.length) continue
    out.push(s)
    used += s.text.length
  }
  return out
}
