/**
 * Editing a material's fields from the interface. Material files are edited
 * in place (the viewport and a running game reload them); a built-in or
 * ready-made material is first copied to `assets/materials/<name>.material.json`
 * (the same thing "New material from this…" does) and the object switched to
 * the copy, so the built-in stays as it is for everything else.
 */
import { useEffect, useState } from 'react'
import { builtinName, isMaterialPath, materialFileText, parseMaterialFile, type MaterialFields } from '@shared/material'
import { PRESET_INFO, presetName } from '@shared/surface/presets'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { toast } from '@/components/ui'
import { createMaterialFile } from '@/panels/inspector/material-files'
import { materialLabel } from '@/panels/inspector/MaterialField'
import { commitWithFile } from '@/world/file-undo'

/** The fields a reference stands for (sync for built-ins; null while a file loads or for images). */
export function builtinFields(ref: string): MaterialFields | null {
  const builtin = builtinName(ref)
  if (builtin) return { base: builtin }
  const preset = presetName(ref)
  if (preset) return structuredClone(PRESET_INFO[preset].fields)
  return null
}

export interface EditableMaterial {
  fields: MaterialFields | null
  /** A file that is edited in place (otherwise the first change makes a copy). */
  file: string | null
  error: string | null
}

/** Live fields of a material reference, following its file on disk. */
export function useMaterialFields(ref: string | undefined): EditableMaterial {
  const [state, setState] = useState<EditableMaterial>({ fields: null, file: null, error: null })
  useEffect(() => {
    if (!ref) {
      setState({ fields: null, file: null, error: null })
      return
    }
    const known = builtinFields(ref)
    if (known) {
      setState({ fields: known, file: null, error: null })
      return
    }
    if (!isMaterialPath(ref)) {
      // An image used as a material: its layers start a new file.
      setState({ fields: { map: ref, mapping: 'world', tileSize: [1, 1], roughness: 0.8 }, file: null, error: null })
      return
    }
    let alive = true
    const load = async () => {
      const text = await readProjectText(ref)
      if (!alive) return
      const parsed = text ? parseMaterialFile(text) : null
      if (parsed?.ok) setState({ fields: parsed.fields, file: ref, error: null })
      else setState({ fields: null, file: ref, error: text === null ? 'File not found' : 'This material file has an error; fix it in a text editor or ask the AI.' })
    }
    void load()
    const off = bridge.on('project:fileChanged', (event) => {
      if (event.path === ref) void load()
    })
    return () => {
      alive = false
      off()
    }
  }, [ref])
  return state
}

/** File text before the gesture now changing it (live writes during a drag; the step at its end). */
const gestureBefore = new Map<string, string | null>()
const liveTimers = new Map<string, { timer: number; text: string }>()

/**
 * While a slider is dragged: writes the file a few times a second so the
 * viewport follows, without an undo step (the gesture's end makes one).
 */
export function previewMaterialFields(current: EditableMaterial, next: MaterialFields): void {
  const file = current.file
  if (!file) return
  if (!gestureBefore.has(file)) {
    gestureBefore.set(file, null)
    void readProjectText(file).then((text) => {
      if (gestureBefore.get(file) === null) gestureBefore.set(file, text)
    })
  }
  const pending = liveTimers.get(file)
  if (pending) {
    pending.text = materialFileText(next)
    return
  }
  const entry = { text: materialFileText(next), timer: 0 }
  entry.timer = window.setTimeout(() => {
    liveTimers.delete(file)
    void bridge.invoke('project:writeFile', file, entry.text)
  }, 120)
  liveTimers.set(file, entry)
}

/**
 * Saves changed fields: into the file, or into a new copy that the object
 * then uses (`retarget`). A change to a file is one step of the world's
 * undo (undoing writes the file back as it was). Returns the file written.
 */
export async function saveMaterialFields(ref: string, current: EditableMaterial, next: MaterialFields, retarget: (path: string) => void): Promise<string | null> {
  if (current.file) {
    const file = current.file
    const live = liveTimers.get(file)
    if (live) {
      window.clearTimeout(live.timer)
      liveTimers.delete(file)
    }
    const before = gestureBefore.has(file) ? (gestureBefore.get(file) ?? null) : await readProjectText(file)
    gestureBefore.delete(file)
    const after = materialFileText(next)
    const result = await bridge.invoke('project:writeFile', file, after)
    if (!result.ok) {
      toast.error('The material could not be saved', { description: result.error })
      return null
    }
    if (before !== after) commitWithFile(`Change ${materialLabel(file)}`, (doc) => doc, { path: file, before, after })
    return file
  }
  const path = await createMaterialFile(materialLabel(ref), next)
  if (!path) return null
  retarget(path)
  toast(`Made ${path.slice(path.lastIndexOf('/') + 1)}`, { description: 'Your own copy, so the built-in stays as it was.' })
  return path
}
