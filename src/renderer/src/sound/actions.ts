/**
 * What people do with sounds by hand: add a sound object in the world (Add >
 * Sound, or an audio file dropped on the ground), give an object a sound (a
 * file dropped onto it, or the inspector's Add), copy a built-in into the
 * project to make their own, and turn a scene's sound on.
 */
import { stringifyPretty, type Vec3 } from '@shared/scene'
import { isBuiltinSound, SOUND_FILE_SUFFIX, SoundComponentSchema, soundRef } from '@shared/sound/format'
import { builtinSound, builtinSoundSource } from '@shared/sound/library'
import { SceneSoundSchema } from '@shared/sound/scene'
import { bridge } from '@/lib/bridge'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { toast } from '@/components/ui'

export const SOUNDS_DIR = 'sounds'

/** A sound's name in plain words: the built-in's, or the file's. */
export function soundName(ref: string): string {
  if (isBuiltinSound(ref)) return builtinSound(ref.slice(8))?.name ?? ref.slice(8)
  const file = ref.split('/').pop() ?? ref
  return file.replace(/\.sound\.json$/i, '').replace(/\.[^.]+$/, '')
}

const round = (v: number) => Math.round(v * 100) / 100

/** Adds an object playing `ref` (at `position`, else the middle of the view), selected, as one undo step. */
export function addSoundObject(ref: string, position?: Vec3): string | null {
  const store = sceneStore.getState()
  if (!store.doc) return null
  const at = position ?? getViewportHandle()?.groundAtViewCenter() ?? [0, 0, 0]
  // A little above the ground, where a sound would come from.
  const lift = store.doc.mode === '3d' && !position ? 0.5 : 0
  const component = SoundComponentSchema.parse({ sound: soundRef(ref) })
  return store.createFromPreset('empty', { name: soundName(ref), position: [round(at[0]), round(at[1] + lift), round(at[2])], components: { sound: component }, select: true })
}

/** Gives objects a sound (replacing the one they have), one undo step. */
export function attachSound(ids: readonly string[], ref: string): void {
  const store = sceneStore.getState()
  store.commit(ids.length === 1 ? `Give a sound to ${store.doc?.entities.find((e) => e.id === ids[0])?.name ?? 'the object'}` : 'Give the objects a sound', (doc) => ({
    ...doc,
    entities: doc.entities.map((e) => {
      if (!ids.includes(e.id)) return e
      const current = (e.components as { sound?: unknown }).sound
      const base = current && typeof current === 'object' ? current : {}
      return { ...e, components: { ...e.components, sound: SoundComponentSchema.parse({ ...base, sound: soundRef(ref) }) } }
    }),
  }))
}

async function exists(path: string): Promise<boolean> {
  try {
    const response = await fetch(projectFileUrl(path), { cache: 'no-store' })
    return response.ok
  } catch {
    return false
  }
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sound'
}

export async function freeSoundPath(name: string): Promise<string> {
  const base = `${SOUNDS_DIR}/${slug(name)}`
  for (let i = 1; i < 1000; i++) {
    const path = `${base}${i === 1 ? '' : `-${i}`}${SOUND_FILE_SUFFIX}`
    if (!(await exists(path))) return path
  }
  throw new Error('Too many sound files with this name.')
}

/** Copies a built-in recipe into the project and points the objects at the copy (one undo step). */
export async function makeOwnSound(ids: readonly string[], ref: string): Promise<string | null> {
  if (!isBuiltinSound(ref)) return null
  const id = ref.slice(8)
  const source = builtinSoundSource(id)
  if (!source) return null
  const name = `My ${String(source.name ?? id).toLowerCase()}`
  const path = await freeSoundPath(name)
  const result = await bridge.invoke('project:writeFile', path, stringifyPretty({ ...source, name }))
  if (!result.ok) {
    toast.error('Could not copy the sound', { description: result.error })
    return null
  }
  if (ids.length) attachSound(ids, path)
  toast.success('Your own copy is in the project', { description: `${path}: ask the AI to change how it sounds, or edit the recipe.` })
  return path
}

/** Turns a scene's sound on (scenes made before sound existed are silent until then), one undo step. */
export function turnSceneSoundOn(): void {
  sceneStore.getState().commit('Turn on scene sound', (doc) => ({ ...doc, environment: { ...doc.environment, sound: SceneSoundSchema.parse({}) } }))
}

/** Changes the scene's sound settings, one undo step. */
export function patchSceneSound(label: string, patch: Partial<ReturnType<typeof SceneSoundSchema.parse>>): void {
  sceneStore.getState().commit(label, (doc) => {
    const current = (doc.environment as { sound?: unknown }).sound
    const next = SceneSoundSchema.safeParse({ ...(current && typeof current === 'object' ? current : {}), ...patch })
    return next.success ? { ...doc, environment: { ...doc.environment, sound: next.data } } : doc
  })
}
