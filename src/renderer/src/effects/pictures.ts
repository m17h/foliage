/**
 * The editor's particle pictures and palettes (runtime/effects/pictures.ts),
 * one store for the viewport, contact sheets and the picker's thumbnails: a
 * picture loads once, and a file change (Pixel Studio saving a repaint, the
 * AI drawing) reloads it everywhere.
 */
import { EffectPictures } from '@runtime/effects/pictures'
import { projectFileUrl } from '@/lib/project-files'

export const editorPictures = new EffectPictures({ url: (path) => projectFileUrl(path), warn: (message) => console.warn(message) })

// Another project: its pictures are other files (only in the app, not in tests).
if (typeof window !== 'undefined')
  void import('@/store/project').then(({ projectStore }) => {
    let project = projectStore.getState().project?.path ?? null
    projectStore.subscribe((state) => {
      const next = state.project?.path ?? null
      if (next === project) return
      project = next
      editorPictures.dispose()
    })
  })
