/**
 * Blender for the agent: the `run_blender` and `blender_reference` engine
 * tools, the per-turn guide and the consent rule. Plugged into Connections as
 * a program on this computer (see `src/main/connections/programs.ts`).
 */
import { readFile } from 'node:fs/promises'
import { tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { AgentPermissionMode } from '../../shared/agent'
import { BLENDER_TOOL, blenderScriptStem, blenderToolTitle, type BlenderInstall } from '../../shared/blender'
import { isConvertibleModelPath } from '../../shared/model-convert'
import type { AgentConnectionNotice, ProgramStatus } from '../../shared/connections'
import type { AgentConnectionsTurn, ConnectionVerdict } from '../connections/agent-types'
import { blenderGuide } from './guide'
import { BLENDER_REFERENCE } from './reference'
import { disposeRun, RUN_LIMITS, type BlenderRunRequest, type BlenderRunResult } from './run'

/** Longest purpose shown to the user; a longer one is shortened at a word, never refused. */
export const MAX_PURPOSE = 120
export function shortPurpose(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= MAX_PURPOSE) return line
  const cut = line.slice(0, MAX_PURPOSE - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > MAX_PURPOSE / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`
}

export const blenderSchema = {
  purpose: z.string().min(1).describe('What this run makes or changes, in a few words, shown to the user: "Make sword.glb", "Longer blade", "Add walk cycle".'),
  script_path: z.string().min(1).max(300).describe('Project-relative script file. Convention: "assets/models/<name>.blender.py"; foliage.export_glb() then writes "assets/models/<name>.glb" next to it.'),
  script: z.string().min(1).max(RUN_LIMITS.maxScriptBytes).optional().describe('The full Python script, saved to script_path (replacing the previous version of that script). Omit to run the saved file as it is, e.g. after editing it.'),
  open: z.string().max(300).optional().describe('Project-relative .blend file to start from instead of an empty scene.'),
  imports: z.array(z.string().max(300)).max(RUN_LIMITS.maxImports).optional().describe('Project-relative model files (.glb, .gltf, .fbx, .obj, .stl, .ply, .usd) imported before the script runs; their objects are listed in foliage.inputs.'),
  timeout_seconds: z.number().int().min(5).max(RUN_LIMITS.maxSeconds).optional().describe(`Time limit (default ${RUN_LIMITS.defaultSeconds} s). Typical runs take a few seconds.`),
  previews: z.boolean().optional().describe('Render preview images of the exported models (default true).'),
}

export const BLENDER_TOOL_DESCRIPTION = `Make 3D models with Foliage's 3D tools (Blender, headless): runs a Python script (empty scene, no network); returns files, facts per model (size, triangles, materials, bones, clips), warnings, a readable error with the script line, and previews (4 sides, 4 frames per clip). The foliage helper (mcp__engine__blender_reference) has ready-made builders, one line each: foliage.character, building, tree, bush, rocks, fence, well, barrel, crate, furniture, sign, lamp, and foliage.kit([...]) for many models in one run; plus shapes, a humanoid rig and clips. Meters, faces -Y, base on z = 0. Saved at script_path next to its models; re-run it edited to replace them. Never overwrites files it didn't make. If the tools aren't downloaded yet, the call asks the user first and waits.`

export function toRequest(p: z.infer<z.ZodObject<typeof blenderSchema>>): BlenderRunRequest {
  return { purpose: shortPurpose(p.purpose), scriptPath: p.script_path, script: p.script, open: p.open || undefined, imports: p.imports, timeoutSeconds: p.timeout_seconds, previews: p.previews }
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

export const DESCRIBE_MODEL_TOOL = 'mcp__engine__describe_model'
const DOWNLOAD_KEY = 'blender:download'

export interface BlenderVerdictOptions {
  /** The user said yes to downloading Foliage's 3D tools: start it (the call then waits for it). */
  download?: () => void
  /** An .fbx / .obj / .dae of the open project still needs Blender to become a .glb. */
  needsConversion?: (path: string) => boolean
}

const fileName = (p: string) => p.replace(/\\/g, '/').split('/').pop() ?? p

/**
 * Consent, the same way across modes as other actions outside the engine (see the README of this
 * folder), and the one question before Foliage's own 3D tools are downloaded: a call that needs
 * them (a script, or `describe_model` on a file that must be converted first) asks "Get them" /
 * "Not now" once; "Not now" holds for the rest of the conversation.
 */
export function blenderVerdict(name: string, input: unknown, mode: AgentPermissionMode, status: ProgramStatus, options: BlenderVerdictOptions = {}): ConnectionVerdict | null {
  const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const convertPath = name === DESCRIBE_MODEL_TOOL && typeof p.path === 'string' && isConvertibleModelPath(p.path) ? p.path : null
  if (name !== BLENDER_TOOL && !convertPath) return null
  // Converting the user's files isn't stopped by the switch (it is about Claude's scripts).
  if (!status.enabled) return convertPath ? null : { action: 'deny', reason: 'The user turned off 3D models for you (Settings → 3D tools). Use the engine\'s own shapes.' }
  if (status.state === 'found' && status.install) {
    if (convertPath) return null
    if (mode === 'auto') return { action: 'allow' }
    if (mode === 'accept-edits' && !status.askBeforeRunning) return { action: 'allow' }
    return { action: 'ask', notice: blenderNotice(input, status.install), grantKey: 'blender:run' }
  }
  const builtIn = status.builtIn
  if (!builtIn || builtIn.state === 'unavailable' || builtIn.state === 'ready') {
    return convertPath ? null : { action: 'deny', reason: `3D models can't be made right now: ${status.problem ?? 'Blender isn’t available.'} Tell the user; Settings → 3D tools shows the details.` }
  }
  if (convertPath && options.needsConversion && !options.needsConversion(convertPath)) return null
  // Already on its way (from Settings, Assets or another conversation): the call waits for it.
  if (builtIn.state === 'downloading' || builtIn.state === 'installing') return { action: 'allow' }
  const subject = convertPath ? fileName(convertPath) : typeof p.script_path === 'string' ? `${blenderScriptStem(p.script_path)}.glb` : null
  return {
    action: 'ask',
    grantKey: DOWNLOAD_KEY,
    notice: {
      connection: 'blender', service: 'Foliage’s 3D tools', action: convertPath ? `Open ${subject}` : 'Make a 3D model', subject,
      spends: false, changesLibrary: false, estimate: null,
      download: { purpose: convertPath ? 'convert' : 'model', subject, bytes: builtIn.downloadBytes, diskBytes: builtIn.diskBytes, receivedBytes: builtIn.receivedBytes, problem: builtIn.error },
    },
    decline: {
      key: DOWNLOAD_KEY,
      message: `The user chose not to download Foliage's 3D tools now, so ${convertPath ? `${subject} can't be converted to a .glb` : 'no 3D models can be made'} in this conversation. Don't call run_blender or convert model files again in this conversation, and don't ask about it; use the engine's own shapes. They can get the 3D tools any time in Settings → 3D tools.`,
    },
    ...(options.download ? { onAllow: options.download } : {}),
  }
}

export function blenderNotice(input: unknown, install: Pick<BlenderInstall, 'version'>): AgentConnectionNotice {
  const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const title = blenderToolTitle(p)
  const inputs = [typeof p.open === 'string' ? p.open : '', ...(Array.isArray(p.imports) ? p.imports.filter((x): x is string => typeof x === 'string') : [])].filter(Boolean)
  return {
    connection: 'blender',
    service: 'Blender',
    action: title.replace(/^3D model · /, ''),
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
        return { isError: true, content: [{ type: 'text' as const, text: `The 3D tools didn't run: ${error instanceof Error ? error.message : String(error)}` }] }
      } finally {
        if (result) await disposeRun(result)
      }
    }),
    tool('blender_reference', 'The full reference for run_blender scripts: conventions, every `foliage` helper function, and working examples (prop, character with clips). Read it once before your first Blender script.', {},
      async () => ({ content: [{ type: 'text' as const, text: BLENDER_REFERENCE }] })),
  ]
}

/** Usable now, or once Foliage's own copy is downloaded (the first call asks). */
export function blenderOffered(status: ProgramStatus): boolean {
  if (!status.enabled) return false
  if (status.state === 'found') return true
  const state = status.builtIn?.state
  return !!state && state !== 'unavailable' && state !== 'ready'
}

/**
 * Blender's part of an agent turn: guide always (found or not), tools while it is usable or can
 * be downloaded. Calls are decided on the status at that moment (`live`): a download started or
 * finished during the turn counts.
 */
export function blenderTurn(status: ProgramStatus, mode: AgentPermissionMode, runner: BlenderRunner, signal: AbortSignal | undefined,
  options: BlenderVerdictOptions & { live?: () => ProgramStatus | null } = {}): AgentConnectionsTurn {
  return {
    servers: {},
    guide: blenderGuide(status),
    tools: blenderOffered(status) ? blenderTools(runner, signal) : [],
    verdict: (name, input) => blenderVerdict(name, input, mode, options.live?.() ?? status, options),
  }
}
