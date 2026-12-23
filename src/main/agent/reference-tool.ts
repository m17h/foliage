/**
 * `engine_reference(topic)`: the parts of the engine reference an agent reads
 * when it needs them, instead of carrying them in every turn's instructions
 * or every tool's description. Guide topics are the sections of
 * `.foliage/ENGINE_GUIDE.md`; tool topics are the exact input fields of the
 * tools with large inputs, generated from the same zod schemas the tools
 * validate with (so they never drift).
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { GUIDE_TOPICS } from '../../shared/agent-guide'
import { DrawOrFixOpSchema, StructureOpSchemas } from '../../shared/pixel/ops-schema'
import { pixelCraftSchemas } from '../../shared/pixel/craft-schema'
import { partInput, rigEditInput } from '../../shared/rig/tool-schemas'
import { referenceText } from './compact-tools'
import { terrainReference } from './terrain-tools'
import { tilemapReference } from './tilemap-tools'
import { materialsReference } from './surface-tools'
import { boardEditInput } from './board-tools'
import { bakeSettingsInput } from './bake-tools'
import { PIXEL_ANIMATE_NOTES, PIXEL_GENERATE_NOTES, PIXEL_SCRIPT_API } from './pixel-tools'
import { MOTION_INFO } from '../../shared/rig/motions'
import { RIG_MOTION_REFERENCE } from '../../shared/rig/guide'
import { soundAsCodeReference, soundHelpersReference, soundRecordingsReference } from '../../shared/program/guide'
import { SLIDERS_REFERENCE } from '../../shared/sliders/reference'
import { FILTERS_REFERENCE } from '../../shared/filters/reference'
import { kit2dReference } from '../../shared/kit2d/reference'
import { GAMEPLAY_BEHAVIORS_REFERENCE, GAMEPLAY_REFERENCE, GAME_RULES_REFERENCE } from '../../shared/gameplay/reference'
import { PATHS_REFERENCE } from '../../shared/path/reference'
import { JOINTS_REFERENCE } from '../../shared/joint/reference'
import { NAVIGATION_REFERENCE } from '../../shared/nav/reference'
import { TWEENS_REFERENCE } from '../../shared/tween/reference'
import { SEQUENCES_REFERENCE } from '../../shared/sequence/reference'
import { UI_REFERENCE } from '../../shared/ui-doc/reference'
import { DATA_REFERENCE } from '../../shared/game-data/reference'
import { GEAR_REFERENCE } from '../../shared/gear/reference'
import { PAUSE_REFERENCE } from '../../shared/pause-reference'
import { musicCodeReference } from '../../shared/music/code/guide'
import { musicCraftReference } from '../../shared/music/craft'
import { musicReference } from '../../shared/music/guide'
import { realInstrumentsReference } from '../../shared/music/real-instruments'
import { withoutCredited } from '../../shared/music/sources'
import { Effect, SynthInstrument } from '../../shared/music/engine/spec/schema'
import { MAKING_GUIDE, SYSTEMS_GUIDE } from '../../shared/agent-core'
import { creditFreeOnly } from '../music/credit-free'
import { lookUpApi } from '../game/type-report'
import { answerQuestion, sectionsOf, type Section } from './reference-search'

/** Tool topics: name -> text (built on first use). */
const TOOL_TOPICS: Record<string, () => string> = {
  'pixel-ops': () => referenceText('pixel_draw draw and fix ops: {op, ...fields}; every op also takes layer?, frames? (structure ops: "pixel-structure")', z.array(DrawOrFixOpSchema), { discriminator: 'op', omit: ['layer', 'frames', 'size', 'shape', 'mirror', 'lockAlpha', 'behind', 'within'], intro: 'Every op also takes layer? (id or name) and frames? (index, list, "all", {from,to}, "2-5" or an animation name). Drawing ops (pixels..replace, grid) take paint options: size? (brush), shape? "square"|"round", mirror? "x"|"y"|"xy" (across the canvas center), lockAlpha? (only over drawn pixels), behind? (only into empty pixels), within? {rect?, colors?}. Colors: palette index, color name, grid key or exact hex; 0 / "." / "transparent" erases. Points are [x, y], x right, y down from the top-left.' }),
  'pixel-structure': () => referenceText('pixel_draw structure ops (layers, frames, palette): {op, ...fields}', z.array(z.discriminatedUnion('op', [...StructureOpSchemas])), { discriminator: 'op' }),
  'pixel-script': () => `## Paint scripts (pixel_script)\n${PIXEL_SCRIPT_API}`,
  'pixel-animate': () => referenceText('pixel_animate input', pixelCraftSchemas['pixel.animate'], { intro: PIXEL_ANIMATE_NOTES }),
  'pixel-generate': () => referenceText('pixel_generate input (fields by kind)', pixelCraftSchemas['pixel.generate'], { intro: PIXEL_GENERATE_NOTES }),
  'character-parts': () => referenceText('Character parts (create_character parts[], edit_character addParts/updateParts)', partInput),
  'character-edit': () => `${referenceText('edit_character edit', rigEditInput)}
Starter motions (fitted to the character): ${Object.entries(MOTION_INFO).map(([name, info]) => `${name} (${info})`).join('; ')}`,
  'character-motion': () => RIG_MOTION_REFERENCE,
  'board-edit': () => referenceText('Board edit (edit_board edit, create_board edit)', boardEditInput),
  terrain: () => terrainReference(),
  tilemaps: () => tilemapReference(),
  materials: () => materialsReference(),
  sliders: () => SLIDERS_REFERENCE,
  filters: () => FILTERS_REFERENCE,
  kit2d: () => kit2dReference(),
  gameplay: () => GAMEPLAY_REFERENCE,
  'gameplay-behaviors': () => GAMEPLAY_BEHAVIORS_REFERENCE,
  'game-rules': () => GAME_RULES_REFERENCE,
  paths: () => PATHS_REFERENCE,
  joints: () => JOINTS_REFERENCE,
  navigation: () => NAVIGATION_REFERENCE,
  tweens: () => TWEENS_REFERENCE,
  sequences: () => SEQUENCES_REFERENCE,
  ui: () => UI_REFERENCE,
  data: () => DATA_REFERENCE,
  gear: () => GEAR_REFERENCE,
  pause: () => PAUSE_REFERENCE,
  'sound-as-code': () => soundAsCodeReference(),
  'sound-helpers': () => soundHelpersReference(),
  'sound-recordings': () => soundRecordingsReference(),
  music: () => `${musicReference()}\n${realInstrumentsReference()}`,
  'music-craft': () => musicCraftReference(),
  'music-code': () => musicCodeReference(),
  'music-fields': () => `${referenceText('A song\'s own instrument: instruments {"mine": {type: "synth", ...}}', SynthInstrument)}\n\n${referenceText('Effects of tracks, buses and the master (list of {type, ...})', z.array(Effect), { discriminator: 'type' })}`,
  'bake-settings': () => referenceText('Pixel art bake settings (model_to_pixel_art settings; with recipe, null restores the default)', bakeSettingsInput),
}

export const REFERENCE_TOPICS = [...Object.keys(GUIDE_TOPICS), ...Object.keys(TOOL_TOPICS)]

export function referenceFor(topic: string): string | null {
  if (Object.hasOwn(GUIDE_TOPICS, topic)) return GUIDE_TOPICS[topic]!
  if (Object.hasOwn(TOOL_TOPICS, topic)) return TOOL_TOPICS[topic]!()
  return null
}

let sections: Section[] | null = null
/** Every section of every topic, plus what the instructions say about making a game (built on first use). */
export function referenceSections(): Section[] {
  sections ??= [...sectionsOf('instructions', `${MAKING_GUIDE}\n\n${SYSTEMS_GUIDE}`), ...REFERENCE_TOPICS.flatMap((t) => sectionsOf(t, referenceFor(t) ?? ''))]
  return sections
}

/** The answer to a plain question: the best sections, each under its topic and heading. */
export function referenceAnswer(question: string, supplied?: ReadonlySet<string>): string {
  const hits = answerQuestion(question, referenceSections())
  if (!hits.length) return `Nothing in the reference matches "${question}". Topics: ${REFERENCE_TOPICS.join(', ')}.`
  // Keep the ranked pointers even if this call already returns the entire
  // topic. A later call still gets the full text after a context reset.
  return hits.map((h) => {
    const heading = `[${h.topic} > ${h.heading}]`
    return supplied?.has(h.topic) ? heading : `${heading}\n${h.text}`
  }).join('\n\n')
}

/** A longer answer is moved to a file by Claude Code and read again in pieces, which costs a second reading. */
const ANSWER_MAX = 48_000

/** The topics that fit one answer, in the order asked, and the names of those left for another call. */
export function topicsInOneAnswer(topics: Iterable<string>, max = ANSWER_MAX): { parts: string[]; later: string[] } {
  const parts: string[] = []
  const later: string[] = []
  let size = 0
  for (const topic of topics) {
    const text = referenceFor(topic) ?? ''
    if (parts.length && size + text.length > max) later.push(topic)
    else {
      parts.push(text)
      size += text.length
    }
  }
  return { parts, later }
}

/** Names that are no topic: what the engine's types say, else what the reference says about them. */
async function namesAnswer(names: readonly string[], supplied: ReadonlySet<string>): Promise<string[]> {
  const api = await lookUpApi(names)
  let size = 0
  return names.map((name) => {
    const text = api?.found.get(name) ?? `"${name}" is not in the engine's API${api?.near.get(name)?.length ? ` (near: ${api.near.get(name)!.join(', ')})` : ''}. The reference says:\n${referenceAnswer(name, supplied)}`
    size += text.length
    return size > ANSWER_MAX && size > text.length ? `Not in this answer, which was getting long: ${name}. Ask for it when you need it.` : text
  })
}

export function referenceTool() {
  const topics = REFERENCE_TOPICS
  return tool(
    'engine_reference',
    'Read the engine reference: topics by name (the index in your instructions; tools with large inputs name theirs, e.g. pixel-ops), the exact types of anything in the engine\'s API ("Mover", "Entity.data", "game.sound.play"), several in one call, or a question in plain words ("how do I make a top-down character attack?") answered with the sections that cover it.',
    { topics: z.array(z.string().max(200)).max(30).optional().describe('Topic or API names'), question: z.string().min(3).max(800).optional() },
    async ({ topics: asked, question }) => {
      const wanted = (asked ?? []).map((t) => t.trim()).filter(Boolean)
      const topicOf = (name: string) => topics.find((t) => t === name || t === name.toLowerCase().replaceAll(/[\s_]+/g, '-'))
      const unique = new Set(wanted.flatMap((t) => topicOf(t) ?? []))
      const { parts, later } = topicsInOneAnswer(unique)
      for (const topic of later) unique.delete(topic)
      const names = [...new Set(wanted.filter((t) => !topicOf(t)))]
      if (names.length) parts.push(...(await namesAnswer(names, unique)))
      if (question) parts.push(referenceAnswer(question, unique))
      if (later.length) parts.push(`Not in this answer, which was getting long: ${later.join(', ')}. Ask for them when you need them.`)
      const all = parts.join('\n\n')
      const text = (all && (await creditFreeOnly()) ? withoutCredited(all) : all) || `Give topics or a question. Topics: ${topics.join(', ')}.`
      return { content: [{ type: 'text' as const, text }] }
    },
    // The instructions send the agent here before most work: listed up front even when tool search defers the rest.
    { alwaysLoad: true, annotations: { readOnlyHint: true } },
  )
}
