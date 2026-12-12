import { create } from 'zustand'
import { GUIDE_FILE, changedGuideFields, parseGuide, patchGuide, serializeGuide, type ArtGuide, type GuidePatch } from '@shared/art-guide'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'

export const useDirectionDialog = create<{ open: boolean }>(() => ({ open: false }))
export const openDirectionDialog = () => useDirectionDialog.setState({ open: true })

export interface SavedDirection {
  project: string
  text: string | null
  guide: ArtGuide
}

function checkProject(project?: string) {
  if (!project || projectStore.getState().project?.path !== project) throw new Error('The project changed. Open Art direction again.')
  return project
}

export async function loadDirection(): Promise<SavedDirection> {
  const project = checkProject(projectStore.getState().project?.path)
  const text = await readProjectText(GUIDE_FILE)
  checkProject(project)
  return { project, text, guide: parseGuide(text) }
}

/** Exact-text compare on replacement and exclusive creation on first save.
 * A failed read can never authorize replacing an existing file. */
export async function saveDirection(original: SavedDirection, guide: ArtGuide): Promise<void> {
  const projectPath = checkProject(original.project)
  const text = serializeGuide(guide)
  const result = original.text === null
    ? await bridge.invoke('project:makeFiles', [{ path: GUIDE_FILE, text }])
    : await bridge.invoke('project:writeFile', GUIDE_FILE, text, undefined, { projectPath, text: original.text })
  if (!result.ok) throw new Error(result.error)
  checkProject(projectPath)
}

export async function applyDirection(input: GuidePatch) {
  const original = await loadDirection()
  const guide = patchGuide(original.guide, input)
  const changed = changedGuideFields(original.guide, guide)
  const saved = !!changed.length && !input.preview
  if (saved) await saveDirection(original, guide)
  return { guide, changed, saved, ...(input.preview ? { before: original.guide } : {}) }
}
