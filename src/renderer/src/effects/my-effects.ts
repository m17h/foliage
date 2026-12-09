/**
 * My effects in the editor: the person's own effects, kept in the app's data
 * (src/main/my-effects) and offered in every project's effect picker. One
 * place does every step, for the picker's card menu, the workbench, the
 * inspector, Assets and Claude (editor_command, engine-rpc/editor-handlers):
 *
 *   - save an effect there (a built-in or a project effect with its pictures
 *     and sound); the same name again asks: replace it or keep both;
 *   - use one: it is copied into the project (`effects/<name>.effect.json`,
 *     its pictures in `effects/<name>/`), so the project stays whole;
 *   - rename, remove (with Undo), show in the folder;
 *   - export an effect as one `.effect` file; import one into My effects
 *     (Assets imports them into the project).
 *
 * Their moving pictures are drawn from the saved files themselves
 * (`myEffectPreview`), never from the open project's.
 */
import { create } from 'zustand'
import { EffectPictures } from '@runtime/effects/pictures'
import { isBuiltinEffect, validateEffect, type EffectDoc } from '@shared/effects/format'
import type { MyEffectClash, MyEffectInfo } from '@shared/effects/my-effects'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { projectStore } from '@/store/project'
import { loadEffectFresh } from './effect-handlers'
import { flushEffectSaves } from './effect-files'
import { EffectStage, thumbnailBackground } from './stage'
import { refreshThumb, registerThumbSource } from './effect-thumbs'

/** Picker refs of saved effects: `mine:<id>`. */
export const MINE_PREFIX = 'mine:'
export const isMineRef = (ref: string) => ref.startsWith(MINE_PREFIX)
export const mineRef = (id: string) => `${MINE_PREFIX}${id}`

interface Asking {
  name: string
  existing: MyEffectInfo
  answer(choice: MyEffectClash | null): void
}

interface MyEffectsState {
  list: MyEffectInfo[]
  loaded: boolean
  /** Saving under a name in use: the question shown (MyEffectsDialogs). */
  asking: Asking | null
  /** Renaming this one (MyEffectsDialogs). */
  renaming: MyEffectInfo | null
}

export const useMyEffects = create<MyEffectsState>(() => ({ list: [], loaded: false, asking: null, renaming: null }))
export const myEffectsStore = useMyEffects

const hasBridge = () => typeof window !== 'undefined' && !!(window as { bridge?: unknown }).bridge
let loading: Promise<MyEffectInfo[]> | null = null

/** Reads the list again (the picker opening, after every change). */
export function refreshMyEffects(): Promise<MyEffectInfo[]> {
  if (!hasBridge()) return Promise.resolve([])
  loading ??= bridge
    .invoke('myEffects:list')
    .then((list) => {
      useMyEffects.setState({ list, loaded: true })
      return list
    }, () => useMyEffects.getState().list)
    .finally(() => (loading = null))
  return loading
}

/** A saved effect's files changed (replaced, removed): its moving picture is drawn again. */
function bump(id: string): void {
  previews.delete(id)
  refreshThumb(mineRef(id))
}

// --- pictures -----------------------------------------------------------------------------------

/** A still of an effect for its folder and its file (PNG data URL). */
function stillOf(doc: EffectDoc, pictures?: EffectPictures): string | null {
  try {
    const stage = new EffectStage(doc, { pixelsPerUnit: 16, ...(pictures ? { pictures } : {}) })
    stage.setBackground(thumbnailBackground(doc))
    stage.advanceTo(doc.loop ? Math.min(6, Math.max(1, doc.duration * 2)) : Math.min(0.35, doc.duration * 0.3 + 0.05))
    const canvas = document.createElement('canvas')
    canvas.width = 264
    canvas.height = 184
    stage.renderTo(canvas.getContext('2d')!, 0, 0, canvas.width, canvas.height)
    stage.dispose()
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

interface Preview {
  doc: EffectDoc
  pictures: EffectPictures
  /** The effect and its files as they decide its picture (the thumbnail kept on disk is keyed by it). */
  content: string
}

/** FNV-1a of bytes, as hex (a file's part of `content`). */
function hashBytes(bytes: Uint8Array): string {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i]!, 0x01000193)
  return (h >>> 0).toString(16)
}
const previews = new Map<string, Promise<Preview>>()

/** A saved effect, ready to draw with its own pictures (for the picker's moving thumbnail). */
export function myEffectPreview(id: string): Promise<Preview> {
  let preview = previews.get(id)
  if (!preview) {
    preview = (async () => {
      const result = await bridge.invoke('myEffects:read', id)
      if (!result.ok) throw new Error(result.error)
      const checked = validateEffect(result.value.effect)
      if (!checked.ok) throw new Error(checked.error)
      const files = new Map(result.value.files.map((f) => [f.path, f.bytes]))
      const pictures = new EffectPictures({ url: () => '', readBytes: async (path) => files.get(path) ?? null })
      await pictures.load(checked.doc)
      // Saved without a still (by Claude, or imported without one): it gets one now.
      const info = useMyEffects.getState().list.find((e) => e.id === id)
      if (info && !info.thumbnail) {
        const still = stillOf(checked.doc, pictures)
        if (still) {
          const bytes = Uint8Array.from(atob(still.split(',')[1] ?? ''), (c) => c.charCodeAt(0))
          void bridge.invoke('myEffects:setThumbnail', id, bytes).then(() => undefined, () => undefined)
        }
      }
      const content = JSON.stringify({ effect: result.value.effect, files: result.value.files.map((f) => [f.path, f.bytes.byteLength, hashBytes(f.bytes)]) })
      return { doc: checked.doc, pictures, content }
    })()
    previews.set(id, preview)
    preview.catch(() => previews.delete(id))
  }
  return preview
}

// --- saving -------------------------------------------------------------------------------------

/** Asks the person what to do with a name in use (null: they cancelled). */
function ask(name: string, existing: MyEffectInfo): Promise<MyEffectClash | null> {
  return new Promise((resolve) => {
    useMyEffects.setState({
      asking: {
        name,
        existing,
        answer: (choice) => {
          useMyEffects.setState({ asking: null })
          resolve(choice)
        },
      },
    })
  })
}

export interface SaveOptions {
  /** Another saved effect has its name: ask the person (default), replace it, or keep both. `fail` throws for Claude to ask. */
  onClash?: MyEffectClash | 'fail'
}

/**
 * Saves an effect (`builtin:<id>` or a project `*.effect.json`) to My effects,
 * with its pictures and sound and a still of it. Returns what was saved
 * (null: the person cancelled, or it failed and said so).
 */
export async function saveToMyEffects(ref: string, options: SaveOptions = {}): Promise<MyEffectInfo | null> {
  if (!ref) return null
  if (!isBuiltinEffect(ref)) await flushEffectSaves(ref)
  let thumbnail: string | null = null
  try {
    thumbnail = stillOf((await loadEffectFresh(ref)).doc)
  } catch {
    thumbnail = null
  }
  let onClash: MyEffectClash = options.onClash === 'fail' ? 'ask' : (options.onClash ?? 'ask')
  for (;;) {
    const result = await bridge.invoke('myEffects:save', { ref, thumbnail, onClash })
    if (!result.ok) {
      if (options.onClash === 'fail') throw new Error(result.error)
      toast.error('Could not save it to my effects', { description: result.error })
      return null
    }
    const value = result.value
    if ('clash' in value) {
      if (options.onClash === 'fail') throw new Error(`There is already “${value.clash.name}” in my effects. Ask the person whether to replace it or keep both, then run again with replace: true or keepBoth: true.`)
      const choice = await ask(value.clash.name, value.clash)
      if (!choice) return null
      onClash = choice
      continue
    }
    await refreshMyEffects()
    if (value.replaced) bump(value.saved.id)
    toast.success(value.replaced ? `“${value.saved.name}” in my effects is replaced` : `“${value.saved.name}” is in my effects`, {
      description: 'It is in the effect picker of every project now.',
      action: { label: 'Show in folder', onClick: () => revealMyEffect(value.saved.id) },
    })
    if (value.missing.length) toast.warning('Some of its files were not found', { description: `Left out: ${value.missing.join(', ')}. The parts that used them show their engine shape.` })
    return value.saved
  }
}

// --- using ----------------------------------------------------------------------------------------

/**
 * Copies a saved effect into the open project (or finds it there, used
 * before) and resolves its project path; null when it failed (said so).
 */
export async function putMyEffectInProject(id: string, options: { quiet?: boolean; throws?: boolean } = {}): Promise<string | null> {
  const result = await bridge.invoke('myEffects:use', id)
  if (!result.ok) {
    if (options.throws) throw new Error(result.error)
    toast.error('Could not use the effect', { description: result.error })
    return null
  }
  await projectStore.getState().refreshFiles()
  if (!options.quiet) {
    toast.success(result.value.reused ? `“${result.value.name}” was in the project already` : `“${result.value.name}” is in the project now`, {
      description: `${result.value.path}${result.value.reused ? '' : ', with its pictures beside it'}. Changes to it stay in this project.`,
    })
  }
  return result.value.path
}

// --- managing -----------------------------------------------------------------------------------

export function startRenameMyEffect(info: MyEffectInfo): void {
  useMyEffects.setState({ renaming: info })
}

export async function renameMyEffect(id: string, name: string): Promise<boolean> {
  const result = await bridge.invoke('myEffects:rename', id, name)
  if (!result.ok) {
    toast.error('Could not rename it', { description: result.error })
    return false
  }
  await refreshMyEffects()
  return true
}

/** Takes one out of My effects, with Undo on the message. */
export async function removeMyEffect(info: MyEffectInfo): Promise<boolean> {
  const result = await bridge.invoke('myEffects:remove', info.id)
  if (!result.ok) {
    toast.error('Could not remove it', { description: result.error })
    return false
  }
  bump(info.id)
  await refreshMyEffects()
  toast(`“${info.name}” is out of my effects`, {
    description: 'Projects that use it keep their own copy.',
    action: {
      label: 'Undo',
      onClick: () =>
        void bridge.invoke('myEffects:restore', result.value.token).then(async (back) => {
          if (!back.ok) toast.error('Could not bring it back', { description: back.error })
          await refreshMyEffects()
        }),
    },
  })
  return true
}

export function revealMyEffect(id?: string): void {
  void bridge.invoke('myEffects:reveal', id ?? null)
}

// --- one file ---------------------------------------------------------------------------------------

/** Exports an effect with its files as one `.effect` file (the person chooses where). */
export async function exportEffectFile(target: { ref: string } | { id: string }): Promise<void> {
  let thumbnail: string | null = null
  if ('ref' in target) {
    if (!isBuiltinEffect(target.ref)) await flushEffectSaves(target.ref)
    try {
      thumbnail = stillOf((await loadEffectFresh(target.ref)).doc)
    } catch {
      thumbnail = null
    }
  }
  const result = await bridge.invoke('myEffects:export', { ...target, thumbnail })
  if (!result.ok) {
    toast.error('Could not export the effect', { description: result.error })
    return
  }
  if (!result.value) return
  toast.success('The effect is saved as one file', { description: `${result.value.path}. Anyone can bring it into Foliage with Import in Assets.` })
  if (result.value.missing.length) toast.warning('Some of its files were not found', { description: `Left out: ${result.value.missing.join(', ')}.` })
}

/** Import… into My effects: a `.effect` file (the person picks it). */
export async function importIntoMyEffects(path?: string): Promise<MyEffectInfo | null> {
  let onClash: MyEffectClash = 'ask'
  let file = path ?? null
  for (;;) {
    const result = await bridge.invoke('myEffects:import', { path: file, into: 'mine', onClash })
    if (!result.ok) {
      toast.error('Could not import the effect', { description: result.error })
      return null
    }
    const value = result.value
    if (!value || value.into !== 'mine') return null
    file = value.file
    if ('clash' in value) {
      const choice = await ask(value.clash.name, value.clash)
      if (!choice) return null
      onClash = choice
      continue
    }
    await refreshMyEffects()
    if (value.replaced) bump(value.saved.id)
    toast.success(`“${value.saved.name}” is in my effects`, { description: 'It is in the effect picker of every project now.' })
    return value.saved
  }
}

// The picker's thumbnails of saved effects: drawn with their own saved pictures, kept on disk by their content.
registerThumbSource(MINE_PREFIX, async (ref) => {
  const preview = await myEffectPreview(ref.slice(MINE_PREFIX.length))
  return { doc: preview.doc, content: preview.content, pictures: preview.pictures }
})
