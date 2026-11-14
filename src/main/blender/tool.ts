/**
 * Blender for the agent: the `run_blender` and `blender_reference` engine
 * tools, the per-turn guide and the consent rule. Plugged into Connections as
 * a program on this computer (see `src/main/connections/programs.ts`).
 */
import { readFile } from 'node:fs/promises'
import { tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { AgentPermissionMode } from '../../shared/agent'
import { BLENDER_TOOL, blenderToolTitle, type BlenderInstall } from '../../shared/blender'
import type { AgentConnectionNotice, ProgramStatus } from '../../shared/connections'
import type { AgentConnectionsTurn, ConnectionVerdict } from '../connections/agent-types'
import { blenderGuide } from './guide'
import { BLENDER_REFERENCE } from './reference'
import { disposeRun, RUN_LIMITS, type BlenderRunRequest, type BlenderRunResult } from './run'

export const blenderSchema = {
  purpose: z.string().min(1).max(120).describe('What this run makes or changes, in a few words, shown to the user: "Make sword.glb", "Longer blade", "Add walk cycle".'),
  script_path: z.string().min(1).max(300).describe('Project-relative script file. Convention: "assets/models/<name>.blender.py"; foliage.export_glb() then writes "assets/models/<name>.glb" next to it.'),
  script: z.string().min(1).max(RUN_LIMITS.maxScriptBytes).optional().describe('The full Python script, saved to script_path (replacing the previous version of that script). Omit to run the saved file as it is, e.g. after editing it.'),
  open: z.string().max(300).optional().describe('Project-relative .blend file to start from instead of an empty scene.'),
  imports: z.array(z.string().max(300)).max(RUN_LIMITS.maxImports).optional().describe('Project-relative model files (.glb, .gltf, .fbx, .obj, .stl, .ply, .usd) imported before the script runs; their objects are listed in foliage.inputs.'),
  timeout_seconds: z.number().int().min(5).max(RUN_LIMITS.maxSeconds).optional().describe(`Time limit (default ${RUN_LIMITS.defaultSeconds} s). Typical runs take a few seconds.`),
  previews: z.boolean().optional().describe('Render preview images of the exported models (default true).'),
}

export const BLENDER_TOOL_DESCRIPTION = `Make 3D models with the Blender installed on this computer: runs a Blender Python script headlessly (empty scene, factory settings, no network) and returns the files written, facts per exported model (size, triangles, materials, bones, clips), warnings, printed output, a readable error with the script line, and preview images (4 sides, 4 frames per clip). Scripts get the \`foliage\` helper (read mcp__engine__blender_reference first): foliage.material / foliage.palette, foliage.box / cylinder / cone / sphere / lathe / rock, foliage.join, foliage.humanoid + foliage.bind + foliage.walk / foliage.idle / foliage.action, foliage.export_glb(). Conventions: meters, model faces -Y in Blender, base on z = 0. The script is saved at script_path next to its model; re-run it (edited) to replace that model's files. Writes only inside the project; never overwrites files it didn't make.`

export function toRequest(p: z.infer<z.ZodObject<typeof blenderSchema>>): BlenderRunRequest {
  return { purpose: p.purpose, scriptPath: p.script_path, script: p.script, open: p.open || undefined, imports: p.imports, timeoutSeconds: p.timeout_seconds, previews: p.previews }
}

const seconds = (ms: number | null) => (ms === null ? '?' : `${(ms / 1000).toFixed(1)} s`)

/** The run as plain text for the agent. */
export function describeRun(result: BlenderRunResult): string {
  const lines: string[] = [result.ok ? result.summary : `Failed. ${result.error}`]
  const t = result.timing
  lines.push(`Blender ${result.blender} · ${seconds(t.totalMs)} in all (start ${seconds(t.startupMs)}, script ${seconds(t.scriptMs)}${t.previewMs !== null ? `, previews ${seconds(t.previewMs)}` : ''}).`)
  const f = result.files
  const files = [
    f.created.length ? `created ${f.created.join(', ')}` : '',
    f.replaced.length ? `replaced ${f.replaced.join(', ')}` : '',
  ].filter(Boolean)
  lines.push(`Script: ${result.scriptPath}.${files.length ? ` Files: ${files.join('; ')}.` : ''}`)
  for (const model of result.models) {
    const m = model.facts
    const mats = m.materials.map((x) => `${x.name}${x.textured ? ' (texture)' : x.color ? ` ${x.color}` : ''}${x.metallic ? ` metal ${x.metallic}` : ''}${x.glow ? ` glow ${x.glow}` : ''}`).join(', ')
    lines.push(`Model ${m.path}: ${m.size[0]} × ${m.size[1]} × ${m.size[2]} m (width × height × depth), base at ${m.base} m, ${m.triangles} triangles, ${m.meshes} mesh${m.meshes === 1 ? '' : 'es'}, materials: ${mats || 'none'}${m.textures ? `, ${m.textures} texture${m.textures === 1 ? '' : 's'}` : ''}, ${m.bones} bones, clips: ${m.clips.length ? m.clips.map((c) => `${c.name} (${c.seconds} s)`).join(', ') : 'none'}, ${Math.max(1, Math.round(m.fileBytes / 1024))} KB.`)
  }
  if (result.warnings.length) lines.push(`Warnings:\n${result.warnings.map((w) => `- ${w}`).join('\n')}`)
  if (result.log.trim()) lines.push(`Output:\n${result.log}`)
  const images = result.models.flatMap((m) => m.previews.map((p) => `${m.facts.path} ${p.kind === 'clip' ? `clip "${p.clip}" (4 frames across it)` : `(${p.label})`}`))
  if (images.length) lines.push(`Images below, in order: ${images.map((x, i) => `${i + 1}) ${x}`).join('; ')}.`)
  return lines.join('\n')
}

export async function toolContent(result: BlenderRunResult) {
  const content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] = [{ type: 'text', text: describeRun(result) }]
  for (const model of result.models) {
    for (const preview of model.previews) {
      try { content.push({ type: 'image', data: (await readFile(preview.file)).toString('base64'), mimeType: 'image/png' }) } catch { /* missing: the text says so */ }
    }
  }
  return content
}

/** Consent, the same way across modes as other actions outside the engine: see the README of this folder. */
export function blenderVerdict(name: string, input: unknown, mode: AgentPermissionMode, status: ProgramStatus): ConnectionVerdict | null {
  if (name !== BLENDER_TOOL) return null
  if (!status.enabled || status.state !== 'found') return { action: 'deny', reason: 'Blender is not available right now. Tell the user; they can check Settings → Connections.' }
  if (mode === 'auto') return { action: 'allow' }
  if (mode === 'accept-edits' && !status.askBeforeRunning) return { action: 'allow' }
  return { action: 'ask', notice: blenderNotice(input, status.install!), grantKey: 'blender:run' }
}

export function blenderNotice(input: unknown, install: Pick<BlenderInstall, 'version'>): AgentConnectionNotice {
  const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const title = blenderToolTitle(p)
  const inputs = [typeof p.open === 'string' ? p.open : '', ...(Array.isArray(p.imports) ? p.imports.filter((x): x is string => typeof x === 'string') : [])].filter(Boolean)
  return {
    connection: 'blender',
    service: 'Blender',
    action: title.replace(/^Blender · /, ''),
    subject: null,
    spends: false,
    changesLibrary: false,
    estimate: null,
    program: {
      runs: `Blender ${install.version}`,
      scriptPath: typeof p.script_path === 'string' ? p.script_path : null,
      script: typeof p.script === 'string' ? p.script : null,
      inputs,
    },
  }
}

export interface BlenderRunner {
  /** Runs one request in the open project with the found installation. */
  run(request: BlenderRunRequest, signal: AbortSignal | undefined): Promise<BlenderRunResult>
}

export function blenderTools(runner: BlenderRunner, signal: AbortSignal | undefined): SdkMcpToolDefinition<any>[] {
  return [
    tool('run_blender', BLENDER_TOOL_DESCRIPTION, blenderSchema, async (p, extra) => {
      const turn = signal
      const call = (extra as { signal?: AbortSignal } | undefined)?.signal
      const both = turn && call ? AbortSignal.any([turn, call]) : turn ?? call
      let result: BlenderRunResult | null = null
      try {
        result = await runner.run(toRequest(p), both)
        return { ...(result.ok ? {} : { isError: true }), content: await toolContent(result) }
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: `The Blender run failed: ${error instanceof Error ? error.message : String(error)}` }] }
      } finally {
        if (result) await disposeRun(result)
      }
    }),
    tool('blender_reference', 'The full reference for run_blender scripts: conventions, every `foliage` helper function, and working examples (prop, character with clips). Read it once before your first Blender script.', {},
      async () => ({ content: [{ type: 'text' as const, text: BLENDER_REFERENCE }] })),
  ]
}

/** Blender's part of an agent turn: guide always (found or not), tools only while it is usable. */
export function blenderTurn(status: ProgramStatus, mode: AgentPermissionMode, runner: BlenderRunner, signal: AbortSignal | undefined): AgentConnectionsTurn {
  const usable = status.enabled && status.state === 'found'
  return {
    servers: {},
    guide: blenderGuide(status),
    tools: usable ? blenderTools(runner, signal) : [],
    verdict: (name, input) => blenderVerdict(name, input, mode, status),
  }
}
