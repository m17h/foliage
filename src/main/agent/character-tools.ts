/**
 * Agent tool `set_up_character`: an entity showing a character model
 * becomes playable in one call (animations filled in from the installed
 * packs, body, capsule, the engine behavior, the camera), and the same call
 * changes what plays in a situation. Detail lives in engine_reference
 * "characters".
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { CHARACTER_KINDS, type CharacterSetupResult } from '../../shared/animator/rpc'
import type { EngineInvoker } from './types'

export const characterToolSchemas = {
  set_up_character: {
    entity: z.string().min(1).describe('Entity id showing a character model or a sprite (2D)'),
    as: z.enum(CHARACTER_KINDS).optional().describe('3D default third-person; 2D default by gravity (platformer/top-down); npc: an Enemy with Health (patrols, chases, fights); none: animations only'),
    fill: z.boolean().optional().describe('Copy missing animations from installed packs (default true)'),
    camera: z.union([z.boolean(), z.literal('angled')]).optional().describe('Third-person: the scene camera follows it (default true: from behind; "angled": fixed angle above, 2.5D)'),
    params: z.record(z.string(), z.unknown()).optional().describe('Behavior parameters, e.g. {"runSpeed":6}'),
    clips: z.record(z.string(), z.string().max(700)).optional().describe('Situation -> clip name, pack clip, or words to search ("heavy sword swing"); 2D: sheet animation; "" none'),
    eject: z.boolean().optional().describe('Copy the behavior code into behaviors/ to change it'),
    preview: z.boolean().optional().describe('Also return a contact sheet: stand, walk, run, sprint, jump, attack, hit, stop'),
  },
}

export function characterSetupText(r: CharacterSetupResult, angled = false): string {
  const lines = [`${r.entity} (${r.model})${r.behavior ? ` uses ${r.behavior}` : ''}${r.camera ? `; camera ${r.camera} follows it (${/2D|Platformer|TopDown|Patroller/.test(r.behavior ?? '') ? 'FollowCamera2D' : angled ? 'AngleCamera' : 'ThirdPersonCamera'})` : ''}. ${r.seconds} s.`]
  if (r.copied.length) lines.push(`copied from packs: ${r.copied.join(', ')}`)
  lines.push(`plays: ${r.clips.map((c) => `${c.situation} ${c.clips.length ? c.clips.join('/') : c.how === 'off' ? 'off' : `none${c.fallback ? ` (uses ${c.fallback})` : ''}`}`).join('; ')}`)
  if (r.changed.length) lines.push(`changed: ${r.changed.join('; ')}`)
  if (r.animatorFile) lines.push(`choices in ${r.animatorFile}`)
  for (const w of r.warnings) lines.push(`warning: ${w}`)
  if (r.preview) lines.push(`sheet: ${r.preview.frames.map((f, i) => `${i + 1} ${f.label}: ${f.state}${f.action ? `+${f.action}` : ''} [${f.clips}]`).join('; ')}`)
  lines.push('Test in one call: play_game with input steps (move, sprint, jump, primary, dodge...) and watch: positions and animations after each step.')
  return lines.join('\n')
}

export function characterTools(invoke: EngineInvoker) {
  return [
    tool(
      'set_up_character',
      'Make an entity with a character model playable in one call: copies the animations it lacks from installed packs, adds a kinematic body, a fitted capsule and the engine behavior (third-person run/jump/attack/dodge + following camera; first-person; npc), and reports the clip of each situation. A sprite gets PlatformerCharacter/TopDownCharacter/Patroller and FollowCamera2D. Call again with clips to change choices. engine_reference("characters") has the animator API and 2D.',
      characterToolSchemas.set_up_character,
      async (p) => {
        try {
          const r = (await invoke('character.setup', p)) as CharacterSetupResult
          const content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] = [{ type: 'text', text: characterSetupText(r, p.camera === 'angled') }]
          if (r.preview) content.push({ type: 'image', data: r.preview.png, mimeType: 'image/png' })
          return { content }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}

export function characterToolLabels(p: Record<string, unknown>): Record<string, string> {
  return { set_up_character: `Set up character ${JSON.stringify(typeof p.entity === 'string' ? p.entity : '')}` }
}
