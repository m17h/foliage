/**
 * Agent tools for 3D models (`mcp__engine__describe_model`) and shared
 * motion (`search_motion`, `use_motion`): a model's animations with their
 * lengths, bones, size and problems, read from the live editor, so the agent
 * uses exact clip and bone names instead of guessing (glTF files are
 * binary); and finding a clip among hundreds by description, then making a
 * model play it (copying it from an installed motion pack into the project).
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { ModelDescription, ModelRpcMethods } from '../../shared/model-rpc'
import { isConvertibleModelPath, type ModelConversion } from '../../shared/model-convert'
import type { EngineInvoker } from './types'

export const modelToolSchemas = {
  describe_model: { path: z.string().min(1).max(500).describe('Project-relative .glb or .gltf path, e.g. "assets/hero.glb"; an .fbx/.obj/.dae is converted to .glb through Blender first') },
  search_motion: {
    query: z.union([z.string().max(500), z.array(z.string().max(500)).min(1).max(200)]).describe('What the motion should look like, in plain words: "heavy two-handed swing", "walk left", "idle loop", "death fall backward"; or a list (every clip a character needs) searched in one call'),
    model: z.string().min(1).max(500).optional().describe('The character model (project path) the clip is for: its animation libraries are searched too'),
    category: z.enum(['idle', 'locomotion', 'jump', 'combat', 'reaction', 'interaction', 'emote', 'pose', 'other']).optional(),
    limit: z.number().int().min(1).max(50).optional().describe('Most results per query (default 12; 4 for a list)'),
    use: z.boolean().optional().describe('With model: also give the model the best clip of each query now (use_motion), reported with the names to bake or play'),
  },
  use_motion: {
    model: z.string().min(1).max(500).describe('Project path of the character model, e.g. "assets/knight.glb"'),
    clip: z.union([z.string().min(1).max(700), z.array(z.string().min(1).max(700)).min(1).max(200)]).describe('The "clip" value from search_motion (a clip name the model has, or a pack reference pack:<id>/<file>#<clip>), or several at once (walk, run, idle...)'),
    entities: z.array(z.string().min(1)).max(200).optional().describe('Entity ids (showing this model) whose model component should play the (first) clip'),
  },
}

/** Compact text: names exactly as code and scene files use them. */
export function describeModelText(d: ModelDescription): string {
  const lines = [`${d.path}: ${d.ok ? 'loads fine' : `CAN'T BE SHOWN: ${d.error ?? 'unknown error'}`}`]
  if (d.size) lines.push(`size (m, as authored): ${d.size.join(' x ')} (w x h x d), lowest point y=${d.bottom}${d.bottom && Math.abs(d.bottom) > 0.02 ? ' (use anchor "bottom" to stand it on the entity origin)' : ''}`)
  lines.push(`${d.triangles} triangles, ${d.materials} materials, ${d.textures} textures, ${d.skinned ? 'skinned (skeleton)' : 'no skeleton'}`)
  const own = d.clips.filter((c) => !c.source)
  const shared = d.clips.filter((c) => c.source)
  lines.push(own.length ? `animations: ${own.map((c) => `${c.name} (${c.duration.toFixed(2)} s)`).join(', ')}` : 'animations of its own: none')
  if (shared.length) {
    const bySource = new Map<string, string[]>()
    for (const c of shared) bySource.set(c.source!, [...(bySource.get(c.source!) ?? []), c.name])
    for (const [source, names] of bySource) lines.push(`from library ${source} (${names.length}): ${names.length > 40 ? `${names.slice(0, 40).join(', ')}, ... (use search_motion)` : names.join(', ')}`)
  }
  if (d.motion) {
    const m = d.motion
    lines.push(`skeleton: ${m.scheme}${m.humanoid ? ', humanoid' : ', not recognized as a humanoid'}${m.missing.length ? ` (not found: ${m.missing.join(', ')})` : ''}`)
    if (m.libraries.length) lines.push(`animation libraries (${m.sidecar}): ${m.libraries.map((l) => `${l.path} (${l.error ? `PROBLEM: ${l.error}` : `${l.clips} clips`})`).join(', ')}`)
    if (m.summary) lines.push(`retargeting: ${m.summary}`)
    for (const w of [...m.warnings, ...m.problems]) lines.push(`warning: ${w}`)
  }
  if (d.bones.length) lines.push(`bones: ${d.bones.join(', ')}`)
  if (d.nodes.length) lines.push(`other nodes: ${d.nodes.join(', ')}`)
  if (d.externalFiles.length) lines.push(`needs files next to it: ${d.externalFiles.join(', ')}`)
  if (d.notes.length) lines.push(`notes: ${d.notes.join('; ')}`)
  return lines.join('\n')
}

type SearchResult = ModelRpcMethods['motion.search']['result']
type UseResult = ModelRpcMethods['motion.use']['result']

export function searchMotionText(r: SearchResult): string {
  const lines: string[] = []
  if (r.searched.length) lines.push(`searched: ${r.searched.map((s) => `${s.source} (${s.clips})`).join('; ')}`)
  if (r.note) lines.push(`note: ${r.note}`)
  if (!r.results.length) lines.push('no clip matches; try other words or a category')
  for (const [i, h] of r.results.entries()) {
    lines.push(`${i + 1}. ${h.name} — ${h.summary}${h.why.length ? ` [${h.why.join(', ')}]` : ''}\n   clip: ${JSON.stringify(h.clip)}${h.attached ? ' (the model already has it)' : ` (from ${h.source}; use_motion copies it into the project)`}`)
  }
  return lines.join('\n')
}

export function useMotionText(r: UseResult): string {
  const lines = [`${r.model} plays "${r.clip}"${r.library ? ` from ${r.library}` : ''}${r.copied ? ' (copied into the project)' : ''}.`]
  if (r.entities.length) lines.push(`set as the animation of: ${r.entities.join(', ')}`)
  lines.push(`In code: entity.model.play(${JSON.stringify(r.clip)}); in scene files: components.model.animation = ${JSON.stringify(r.clip)}.`)
  if (r.summary) lines.push(`retargeting: ${r.summary}`)
  for (const w of r.warnings) lines.push(`warning: ${w}`)
  return lines.join('\n')
}

/** Words that change what a clip is: picked with use only when the query asks for them ("idle" is not "crouch idle"). */
const MODIFIERS = ['crouch', 'sneak', 'injured', 'hurt', 'drunk', 'zombie', 'female', 'sit', 'sitting', 'prone', 'swim', 'carry', 'ladder', 'pistol', 'rifle', 'gun', 'spell', 'magic', 'backward', 'back', 'left', 'right', 'strafe', 'turn', 'kneel', 'lie', 'lying', 'crawl', 'push', 'climb']

/** The first result whose name adds no modifier the query did not ask for (else the first). */
export function bestMatch<T extends { name: string }>(query: string, results: readonly T[]): T | undefined {
  const asked = new Set(query.toLowerCase().split(/[^a-z]+/))
  const clean = results.slice(0, 6).find((r) => !r.name.toLowerCase().split(/[^a-z]+/).some((w) => MODIFIERS.includes(w) && !asked.has(w)))
  return clean ?? results[0]
}

type SearchParams = { query: string | string[]; model?: string; category?: z.infer<typeof modelToolSchemas.search_motion.category>; limit?: number; use?: boolean }

/** One or several searches; with use, the best clip of each is given to the model in the same call. */
export async function searchMany(invoke: EngineInvoker, p: SearchParams): Promise<string> {
  const queries = Array.isArray(p.query) ? p.query : [p.query]
  const many = queries.length > 1
  if (p.use && !p.model) throw new Error('use needs model (the character the clips are for).')
  const parts: string[] = []
  const chosen: string[] = []
  for (const query of queries) {
    const r = (await invoke('motion.search', { query, ...(p.model ? { model: p.model } : {}), ...(p.category ? { category: p.category } : {}), limit: p.limit ?? (many ? 4 : 12) })) as SearchResult
    let text = searchMotionText(many ? { ...r, searched: [] } : r)
    const best = bestMatch(query, r.results)
    if (p.use && best && p.model) {
      const used = (await invoke('motion.use', { model: p.model, clip: best.clip })) as UseResult
      chosen.push(`"${query}" -> "${used.clip}"`)
      text += `\n   USED #1: the model plays it as "${used.clip}"${used.warnings.length ? ` (warning: ${used.warnings.join('; ')})` : ''}`
    }
    parts.push(many ? `## ${query}\n${text}` : text)
  }
  if (chosen.length) parts.push(`Clips now on ${p.model}: ${chosen.join(', ')}. Bake or play them by these names (model_to_pixel_art settings.clips: [{clip, name: "walk"}...]); swap one with use_motion if a pick is wrong.`)
  return parts.join('\n\n')
}

type Converter = (path: string) => Promise<ModelConversion>
let converter: Converter | null = null

/** Set by the Blender module: converts an .fbx / .obj / .dae of the open project to .glb (main/blender/converter.ts). */
export function setModelConverterForAgent(fn: Converter | null): void {
  converter = fn
}

/** Converts first (or finds the up-to-date .glb); throws a plain reason when it can't. */
async function convertForAgent(path: string): Promise<ModelConversion> {
  if (!converter) throw new Error(`${path} needs converting to .glb through Blender, which isn't available here.`)
  const c = await converter(path)
  if (c.state !== 'done' || !c.glb) throw new Error(`${path} can't be shown until it is converted to .glb: ${c.message}`)
  return c
}

export function conversionText(c: ModelConversion): string {
  return `${c.source} was converted to ${c.glb} through Blender: use the .glb in model components (it is converted again by itself when the source changes).${c.notes.length ? ` Notes: ${c.notes.join(' ')}` : ''}`
}

async function call<T>(fn: () => Promise<T>, text: (value: T) => string) {
  try {
    return { content: [{ type: 'text' as const, text: text(await fn()) }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}

export function modelTools(invoke: EngineInvoker) {
  return [
    tool(
      'describe_model',
      'Describe a 3D model of the project (.glb / .gltf): its animations with lengths (the names for the model component\'s "animation" and entity.model.play), including clips from its animation libraries, bone names (for entity.model.bone / attach), skeleton naming and retargeting warnings, size and lowest point, triangles, and why it cannot be shown if it cannot. Call before using a model.',
      modelToolSchemas.describe_model,
      (p) => call(async () => {
        const conversion = isConvertibleModelPath(p.path) ? await convertForAgent(p.path) : null
        const path = conversion?.glb ?? p.path
        return { conversion, description: (await invoke('model.describe', { path })) as ModelDescription }
      }, ({ conversion, description }) => `${conversion ? `${conversionText(conversion)}\n` : ''}${describeModelText(description)}`),
    ),
    tool(
      'search_motion',
      'Find animation clips by description among the model\'s animation libraries and the motion packs installed on this computer (hundreds of clips): returns ranked candidates with facts (kind, direction, loops or not, duration, speed, stride, hands free or busy, two-handed) and the "clip" value for use_motion. Clips work on any humanoid (retargeted). Every clip a character needs in ONE call: query as a list, plus model and use: true to give it the best of each.',
      modelToolSchemas.search_motion,
      (p) => call(() => searchMany(invoke, p), (text) => text),
    ),
    tool(
      'use_motion',
      'Give a character model clips found with search_motion (one, or several at once): a pack clip is copied into the project (only that clip, into assets/motion/<pack>.glb) and listed in the model\'s <model>.motion.json, so the game keeps working without the pack. Optionally sets the first as the animation of entities. Returns the clip names for entity.model.play and retargeting warnings. Pixel-art bakes of the model (*.bake.json) pick up new clips and re-bake by themselves.',
      modelToolSchemas.use_motion,
      (p) => call(async () => {
        const clips = Array.isArray(p.clip) ? p.clip : [p.clip]
        const results: UseResult[] = []
        for (const [i, clip] of clips.entries()) results.push((await invoke('motion.use', { model: p.model, clip, ...(i === 0 && p.entities ? { entities: p.entities } : {}) })) as UseResult)
        return results
      }, (results) => results.map(useMotionText).join('\n\n')),
    ),
  ]
}

export function modelToolLabels(p: Record<string, unknown>): Record<string, string> {
  const name = (c: unknown) => (typeof c === 'string' ? c.slice(c.lastIndexOf('#') + 1) : '')
  const clip = Array.isArray(p.clip) ? p.clip.map(name).join('", "') : name(p.clip)
  return {
    describe_model: `Describe model ${JSON.stringify(typeof p.path === 'string' ? p.path.split('/').pop() : '')}`,
    search_motion: Array.isArray(p.query) ? `Search motion (${p.query.length} kinds)` : `Search motion ${JSON.stringify(typeof p.query === 'string' ? p.query : '')}`,
    use_motion: `Use motion ${JSON.stringify(clip)}`,
  }
}
