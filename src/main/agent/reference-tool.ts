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
import { SLIDERS_REFERENCE } from '../../shared/sliders/reference'
import { kit2dReference } from '../../shared/kit2d/reference'
import { GAMEPLAY_REFERENCE } from '../../shared/gameplay/reference'
import { PATHS_REFERENCE } from '../../shared/path/reference'
import { JOINTS_REFERENCE } from '../../shared/joint/reference'
import { NAVIGATION_REFERENCE } from '../../shared/nav/reference'
import { TWEENS_REFERENCE } from '../../shared/tween/reference'
import { SEQUENCES_REFERENCE } from '../../shared/sequence/reference'
import { SPLATS_REFERENCE } from '../../shared/splat/reference'
import { splatWorldRpcSchemas } from '../../shared/splat/world-rpc'
import { PLAYBOOKS_GUIDE, SPLAT_PLAYBOOK } from '../../shared/agent-core'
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
  'board-edit': () => referenceText('Board edit (edit_board edit, create_board edit)', boardEditInput),
  terrain: () => terrainReference(),
  tilemaps: () => tilemapReference(),
  materials: () => materialsReference(),
  sliders: () => SLIDERS_REFERENCE,
  kit2d: () => kit2dReference(),
  gameplay: () => GAMEPLAY_REFERENCE,
  paths: () => PATHS_REFERENCE,
  joints: () => JOINTS_REFERENCE,
  navigation: () => NAVIGATION_REFERENCE,
  tweens: () => TWEENS_REFERENCE,
  sequences: () => SEQUENCES_REFERENCE,
  splats: () => `${SPLATS_REFERENCE}
${referenceText('splat_world options (besides entity and action)', splatWorldRpcSchemas['splat.world'].omit({ entity: true, action: true }))}`,
  'bake-settings': () => referenceText('Pixel art bake settings (model_to_pixel_art settings; with recipe, null restores the default)', bakeSettingsInput),
}

/** Every topic, experimental ones included (tests, the project's guide file). */
export const REFERENCE_TOPICS = [...Object.keys(GUIDE_TOPICS), ...Object.keys(TOOL_TOPICS)]

/** Topics of experimental features: offered only while the user has them switched on (Settings › Experimental). */
const EXPERIMENTAL_TOPICS: Record<string, keyof ReferenceOptions> = { splats: 'splats' }

export interface ReferenceOptions {
  /** Gaussian splats are switched on: the "splats" topic and playbook are served. */
  splats?: boolean
}

/** The topics this session can read. */
export function referenceTopics(options: ReferenceOptions = {}): string[] {
  return REFERENCE_TOPICS.filter((t) => !EXPERIMENTAL_TOPICS[t] || options[EXPERIMENTAL_TOPICS[t]!])
}

export function referenceFor(topic: string): string | null {
  if (Object.hasOwn(GUIDE_TOPICS, topic)) return GUIDE_TOPICS[topic]!
  if (Object.hasOwn(TOOL_TOPICS, topic)) return TOOL_TOPICS[topic]!()
  return null
}

const sections = new Map<string, Section[]>()
/** Every section of every topic this session can read, plus the playbooks (built on first use). */
export function referenceSections(options: ReferenceOptions = {}): Section[] {
  const key = JSON.stringify(options)
  let found = sections.get(key)
  if (!found) {
    found = [...sectionsOf('playbooks', PLAYBOOKS_GUIDE), ...(options.splats ? sectionsOf('playbooks', SPLAT_PLAYBOOK) : []), ...referenceTopics(options).flatMap((t) => sectionsOf(t, referenceFor(t) ?? ''))]
    sections.set(key, found)
  }
  return found
}

/** The answer to a plain question: the best sections, each under its topic and heading. */
export function referenceAnswer(question: string, options: ReferenceOptions = {}): string {
  const hits = answerQuestion(question, referenceSections(options))
  if (!hits.length) return `Nothing in the reference matches "${question}". Topics: ${referenceTopics(options).join(', ')}.`
  return hits.map((h) => `[${h.topic} > ${h.heading}]\n${h.text}`).join('\n\n')
}

export function referenceTool(options: ReferenceOptions = {}) {
  const topics = referenceTopics(options)
  return tool(
    'engine_reference',
    'Read the engine reference: topics by name (the index in your instructions; tools with large inputs name theirs, e.g. pixel-ops), several in one call, or a question in plain words ("how do I make a top-down character attack?") answered with the sections that cover it.',
    { topics: z.array(z.enum(topics as [string, ...string[]])).max(6).optional(), question: z.string().min(3).max(300).optional() },
    async ({ topics: asked, question }) => ({ content: [{ type: 'text' as const, text: [...(asked ?? []).map((t) => referenceFor(t)), ...(question ? [referenceAnswer(question, options)] : [])].join('\n\n') || `Give topics or a question. Topics: ${topics.join(', ')}.` }] }),
    // The instructions send the agent here before most work: listed up front even when tool search defers the rest.
    { alwaysLoad: true, annotations: { readOnlyHint: true } },
  )
}
