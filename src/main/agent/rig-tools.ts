/**
 * Agent tools for layered characters (`mcp__engine__*_character*`). They act
 * on the live editor through Engine RPC and the rig store, so changes are
 * saved, undoable and visible at once. Results are a compact text
 * description plus contact sheet images the model can look at.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { compactTool } from './compact-tools'
import type { EngineRpcMethod, EngineRpcParams } from '../../shared/engine-rpc'
import type { RigToolResult } from '../../shared/rig/rpc'
import { rigToolSchemas } from '../../shared/rig/tool-schemas'
import { MOTION_INFO } from '../../shared/rig/motions'
import type { EngineInvoker } from './types'

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

/** Text first, then each picture after a caption line. */
export function renderRigResult(result: RigToolResult): { content: Content[] } {
  const content: Content[] = [{ type: 'text', text: result.text }]
  for (const image of result.images) {
    content.push({ type: 'text', text: `Image: ${image.caption} (${image.width}x${image.height})` })
    content.push({ type: 'image', data: image.base64, mimeType: image.mimeType })
  }
  return { content }
}

async function call<M extends EngineRpcMethod>(invoke: EngineInvoker, method: M, params: EngineRpcParams<M>) {
  try {
    return renderRigResult((await invoke(method, params)) as unknown as RigToolResult)
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}


export function rigTools(invoke: EngineInvoker) {
  const s = rigToolSchemas
  return [
    tool('describe_character', 'Describe a layered character (.rig.json): frame size and origin, the part tree with draw order, image sizes, pivots and rest positions, variants and points, every animation (frames, fps, events, ground speed) and warnings (missing images, pivots outside their part, animations naming parts it does not have, parts that never move). Read it before editing.', s.describe_character,
      (p) => call(invoke, 'rig.describe', p)),
    compactTool('create_character', 'Create a layered character from part images you made: each part drawn once, in a neutral pose (arms and legs hanging straight down, facing right), WITHOUT outlines when outline mode is "character" or "parts" (the composer adds a clean 1 px outline after turning parts). Parts overlap 1-2 px at joints; pivots sit on the joints. Returns the description and contact sheets. Use conventional part names so starter motions and shared animations apply. Part fields: engine_reference("character-parts").', s.create_character, { loose: { parts: 'Body parts, root first', outline: '' }, topic: 'character-parts' },
      (p) => call(invoke, 'rig.create', p)),
    tool('character_from_image', 'Turn ONE finished flat sprite into an animated layered character in one call: splits it into parts for a body template (humanoid, quadruped, blob), strips the outline (the composer draws it back), fills hidden areas (magenta in the parts sheet), puts pivots on the joints so the rest pose recreates the sprite, writes the parts and the .rig.json with fitted starter motions, and returns before/after, parts and contact sheets plus joint warnings. Then fix with regions (re-run) or edit_character.', s.character_from_image,
      (p) => call(invoke, 'rig.fromImage', p)),
    compactTool('edit_character', `Change a layered character in one undoable step: settings, add/update/remove/rename parts (pivots, rest positions, draw order, variants, points), write animations as key poses and per-part tracks (frames at the animation's fps; angles in degrees clockwise; positions in whole art pixels; feet with reach [dx, dy] from their rest position so they stay planted), events, and starter motions fitted to this character (${Object.keys(MOTION_INFO).join(', ')}). Exact fields: engine_reference("character-edit") (parts: "character-parts"). Then look with view_character.`, s.edit_character, { shallow: ['edit'], topic: 'character-edit' },
      (p) => call(invoke, 'rig.edit', p)),
    tool('copy_animations', 'Give a character the animations of another character or an animation set (.anims.json): copied in, or linked so later changes apply too. Animations address parts by name: map different names; rotations carry over to any proportions, offsets and IK reach scale with offsetScale.', s.copy_animations,
      (p) => call(invoke, 'rig.copyAnimations', p)),
    tool('view_character', 'See a layered character: one contact sheet per animation, every composed frame side by side at a crisp whole-number zoom, labelled with its frame number and events, optionally with an onion skin of the previous frame, pivots and bones, equipment variants, and the exploded rest pose. Use after every change: pose, look, fix.', s.view_character,
      (p) => call(invoke, 'rig.view', p)),
  ]
}

/** Titles shown for the tools in the agent panel. */
export function rigToolLabels(p: Record<string, unknown>): Record<string, string> {
  const q = (v: unknown) => JSON.stringify(typeof v === 'string' ? v.split('/').pop() : '')
  return {
    describe_character: `Describe character ${q(p.character)}`,
    create_character: `Create character ${q(p.path)}`,
    character_from_image: `Make a character from ${q(p.image)}`,
    edit_character: `Edit character ${q(p.character)}`,
    copy_animations: `Copy animations to ${q(p.to)}`,
    view_character: `View character ${q(p.character)}`,
  }
}
