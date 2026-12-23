/**
 * The character animator in the editor: which clip a character uses in each
 * situation (from its own clips and, when something is missing, from the
 * installed animation packs), getting the missing ones (copying just those
 * clips into the project, like "Add animations…"), and writing the choices
 * someone made into `<model>.animator.json`. Shared by the Model section's
 * Animator area and the agent's `set_up_character`.
 */
import {
  animatorFileText,
  animatorPathFor,
  assignClips,
  parseAnimatorFile,
  type AnimatorFile,
  type Assignment,
  type ClipCandidate,
  type SituationId,
} from '@shared/animator'
import { packClipRef, preferInPlace, searchMotion, wantsRootMotion, type MotionPackInfo, type MotionSearchItem } from '@shared/motion'
import { CharacterAnimator, type ModelTemplate } from '@runtime/render/models'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'
import { readProjectText } from '@/lib/project-files'

/** Situations each kind of character uses (what "get the missing animations" fills). */
export const KIND_SITUATIONS: Record<'third-person' | 'first-person' | 'npc' | 'all', readonly SituationId[]> = {
  'third-person': ['idle', 'walk', 'run', 'sprint', 'jump', 'fall', 'land', 'attack', 'hit', 'death', 'roll', 'crouch', 'sneak', 'interact'],
  'first-person': ['idle', 'walk', 'run', 'sprint', 'jump', 'fall', 'land', 'attack', 'hit', 'death'],
  npc: ['idle', 'walk', 'run', 'attack', 'hit', 'death'],
  all: ['idle', 'walk', 'run', 'sprint', 'jump', 'fall', 'land', 'attack', 'hit', 'death', 'roll', 'crouch', 'sneak', 'cast', 'interact', 'swimIdle', 'swim', 'walkBack', 'strafeLeft', 'strafeRight'],
}

/** Clips the model has now, with facts where its libraries know them. */
export function modelCandidates(template: ModelTemplate): ClipCandidate[] {
  const facts = new Map<string, ClipCandidate>()
  for (const lib of template.motion?.libraries ?? []) {
    if (!lib.source) continue
    try {
      for (const f of lib.facts()) if (template.motion!.sourceOf(f.name) === lib) facts.set(f.name, { ...f, available: true, source: lib.path })
    } catch {
      // Names still work.
    }
  }
  return template.clipInfo.map((c) => facts.get(c.name) ?? { name: c.name, duration: c.duration, available: true })
}

/** Clips the installed packs offer (not in the project yet). */
export function packCandidates(packs: readonly MotionPackInfo[]): ClipCandidate[] {
  const out: ClipCandidate[] = []
  for (const pack of packs) for (const c of pack.index?.clips ?? []) out.push({ ...c, available: false, source: packClipRef(pack.manifest.id, c.file, c.name) })
  return out
}

export async function readAnimatorFile(model: string): Promise<{ file: AnimatorFile; exists: boolean; error: string | null }> {
  const text = await readProjectText(animatorPathFor(model))
  if (text === null) return { file: {}, exists: false, error: null }
  const parsed = parseAnimatorFile(text)
  return parsed.ok ? { file: parsed.file, exists: true, error: null } : { file: {}, exists: true, error: parsed.error }
}

export async function writeAnimatorFile(model: string, file: AnimatorFile): Promise<void> {
  const result = await bridge.invoke('project:writeFile', animatorPathFor(model), animatorFileText(file))
  if (!result.ok) throw new Error(result.error)
}

export interface AnimatorPlan {
  /** With the clips the character has now (what plays). */
  now: Assignment
  /** With the packs' clips too (what it would get). */
  full: Assignment
  /** Situations of `wanted` that have nothing now but a pack has: the clips to copy. */
  missing: { situation: SituationId; clips: ClipCandidate[] }[]
  file: AnimatorFile
}

/** What plays now, and what the packs could add for the situations a kind of character uses. */
export async function planAnimator(model: string, template: ModelTemplate, wanted: readonly SituationId[] = KIND_SITUATIONS.all, packs?: readonly MotionPackInfo[]): Promise<AnimatorPlan> {
  const { file } = await readAnimatorFile(model)
  const own = modelCandidates(template)
  const now = assignClips(own, file, wanted)
  const installed = packs ?? (window.bridge ? await bridge.invoke('motion:listPacks') : [])
  // Situations with nothing to play get the packs' choice; the character keeps what it has for the others.
  const fillable = { ...file, clips: { ...(file.clips ?? {}) } }
  for (const id of Object.keys(now.clips) as SituationId[]) if (now.clips[id].length && now.how[id] !== 'off') fillable.clips[id] = now.clips[id]
  const full = assignClips([...own, ...(template.skinned ? packCandidates(installed) : [])], fillable, wanted)
  const missing: AnimatorPlan['missing'] = []
  for (const id of wanted) {
    if (now.clips[id].length || now.how[id] === 'off') continue
    const clips = full.clips[id].map((n) => full.picked[n]).filter((c): c is ClipCandidate => !!c && !c.available)
    if (clips.length) missing.push({ situation: id, clips })
  }
  return { now, full, missing, file }
}

/**
 * Copies pack clips into the project (each into `assets/motion/<pack>.glb`,
 * listed in the model's sidecar) and waits until the model can play them all.
 */
export async function copyPackClips(model: string, clips: readonly ClipCandidate[], timeoutMs = 20000): Promise<string[]> {
  const copied: string[] = []
  const names: string[] = []
  const libraries = new Set<string>()
  for (const c of clips) {
    if (!c.source?.startsWith('pack:')) continue
    const result = await bridge.invoke('motion:useClip', { ref: c.source, model })
    if (!result.ok) throw new Error(result.error)
    names.push(result.value.clip)
    libraries.add(result.value.library)
    if (result.value.added) copied.push(result.value.clip)
  }
  if (names.length) await clipsLoaded(model, names, [...libraries], timeoutMs)
  return copied
}

/**
 * Waits until a model can play clips just written to its libraries. It reads the files again itself: the word of a
 * changed file can come late (a busy disk) or arrive before the file was whole, and the wait was then for nothing.
 */
export async function clipsLoaded(model: string, names: readonly string[], libraries: readonly string[], timeoutMs = 20000): Promise<void> {
  const assets = editorModelAssets()
  const deadline = Date.now() + timeoutMs
  const missing = () => names.filter((n) => !assets.get(model).data?.hasClip(n))
  await assets.whenSettled([model])
  for (let round = 0; missing().length; round++) {
    if (Date.now() > deadline) {
      const { error } = assets.get(model)
      throw new Error(`The clips are in the project (${libraries.join(', ')}), but "${model}" does not show ${missing().join(', ')} yet${error ? `: ${error}` : '. They come with its next reload: go on, and check with inspect_model later'}.`)
    }
    if (round % 10 === 0) {
      for (const path of libraries) assets.invalidate(path)
      assets.invalidate(model)
      await assets.whenSettled([model])
    } else await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** A situation's choice by description: a clip the model or a pack has by name, a pack reference, or words to search for. */
export function resolveChoice(value: string, candidates: readonly ClipCandidate[]): ClipCandidate | null {
  if (!value) return null
  const lower = value.toLowerCase()
  const exact = candidates.find((c) => c.name.toLowerCase() === lower && c.available) ?? candidates.find((c) => c.name.toLowerCase() === lower || c.source === value)
  if (exact) return exact
  const items: (MotionSearchItem & { candidate: ClipCandidate })[] = candidates.map((c) => ({
    source: c.source ?? '',
    candidate: c,
    facts: {
      name: c.name,
      duration: c.duration ?? 0,
      category: c.category ?? 'other',
      tags: c.tags ?? [],
      direction: c.direction ?? 'none',
      loops: c.loops ?? false,
      rootMotion: c.rootMotion ?? false,
      travel: c.travel ?? 0,
      speed: c.speed ?? 0,
      stride: c.stride ?? 0,
      handsFree: c.handsFree ?? 'both',
      airborne: c.airborne ?? false,
      lowest: c.lowest ?? 1,
      summary: c.summary ?? '',
    },
  }))
  const hits = searchMotion(preferInPlace(items, wantsRootMotion(value)), value, { limit: 1 })
  return hits[0]?.item.candidate ?? null
}

/** The situations shown for a character, with what plays (for the inspector and tool results). */
export function describeAssignment(a: Assignment, ids: readonly SituationId[]): { situation: SituationId; clips: string[]; how: string; fallback: SituationId | null }[] {
  return ids.map((id) => ({ situation: id, clips: a.clips[id], how: a.how[id], fallback: a.fallbacks[id] ?? null }))
}

export { CharacterAnimator }
