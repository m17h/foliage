/**
 * The agent's `export_game` tool: makes a standalone copy of the open game
 * that runs on another computer without Foliage (src/main/export), for the
 * system Foliage runs on, the web or both.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { MAX_GAME_NAME, type ExportResult, type ExportSummary } from '../../shared/export'
import type { EngineInvoker } from './types'

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`

export function describeExport(s: ExportSummary): string {
  const target = s.program ? s.webFolder ? `${s.platformLabel} and web` : s.platformLabel : 'web'
  const lines = [
    `Exported "${s.name}" for ${target} in ${(s.durationMs / 1000).toFixed(1)} s.`,
    `${s.projectFiles} project files, ${mb(s.projectBytes)}. Code ${mb(s.codeBytes)}.`,
  ]
  if (s.program) lines.push(`Program: ${s.program} (${mb(s.appBytes)})`)
  if (s.zipPath) lines.push(`To send: ${s.zipPath}${s.zipBytes !== null ? ` (${mb(s.zipBytes)})` : ''}`)
  if (s.webZipPath) lines.push(`Upload as an HTML game: ${s.webZipPath} (${mb(s.webZipBytes ?? 0)})`)
  if (s.webFolder) lines.push(`Web version: ${s.webFolder} (upload the folder's contents to a web host)`)
  for (const note of s.notes) lines.push(`Note: ${note}`)
  return lines.join('\n')
}

export function exportTools(invoke: EngineInvoker) {
  return [
    tool(
      'export_game',
      'Only when asked. Export a desktop game for this system, webOnly for a browser game or web for both. Includes ZIPs unless zip is false. Saves first, stops on code errors. Replaces previous export in Documents/Foliage Exports/<name> (adds " (Web)" for webOnly) or chosen folder. Never publishes.',
      {
        name: z.string().min(1).max(MAX_GAME_NAME).optional(),
        folder: z.string().min(1).max(1000).optional().describe('Absolute folder, outside the project'),
        zip: z.boolean().optional(),
        web: z.boolean().optional(),
        webOnly: z.boolean().optional(),
      },
      async (p) => {
        try {
          const result = (await invoke('game.export', p)) as ExportResult
          if (!result.ok) return { isError: true, content: [{ type: 'text' as const, text: result.error }] }
          return { content: [{ type: 'text' as const, text: describeExport(result.summary) }] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
      { annotations: { openWorldHint: false, destructiveHint: false } },
    ),
  ]
}

export function exportToolLabels(p: Record<string, unknown>): Record<string, string> {
  return { export_game: `Export game${typeof p.name === 'string' && p.name ? ` · ${p.name}` : ''}${p.webOnly ? ' (web only)' : p.web ? ' (and web)' : ''}` }
}
