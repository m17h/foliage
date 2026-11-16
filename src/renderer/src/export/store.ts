/**
 * Export game in the editor: the dialog's state, saving the editor's edits
 * before the main process builds (src/main/export), and the answer to an
 * export the AI started (`export:flushRequest`: write the edits, then say so).
 */
import { create } from 'zustand'
import type { ExportDefaults, ExportProgress, ExportResult } from '@shared/export'
import { bridge } from '@/lib/bridge'
import { flushEditorSaves } from '@/store/flush-editor'
import { sceneStore } from '@/store/scene'

export type ExportPhase = 'form' | 'running' | 'done' | 'failed'

interface ExportState {
  open: boolean
  phase: ExportPhase
  defaults: ExportDefaults | null
  progress: ExportProgress | null
  result: ExportResult | null
}

export const useExportStore = create<ExportState>(() => ({ open: false, phase: 'form', defaults: null, progress: null, result: null }))

export function openExportDialog(): void {
  if (useExportStore.getState().phase === 'running') {
    useExportStore.setState({ open: true })
    return
  }
  useExportStore.setState({ open: true, phase: 'form', progress: null, result: null })
  void bridge
    .invoke('export:defaults')
    .then((defaults) => useExportStore.setState({ defaults }))
    .catch(() => useExportStore.setState({ defaults: null }))
}

export function closeExportDialog(): void {
  // Closing while it runs only hides the dialog; the export goes on and the result is there when it opens again.
  useExportStore.setState({ open: false })
}

/** Writes every unsaved edit; false (with why) when the scene's could not be written. */
async function saveEverything(): Promise<string | null> {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  const scene = sceneStore.getState()
  if (scene.gestureBase) scene.endGesture('Edit')
  await flushEditorSaves()
  const after = sceneStore.getState()
  if (after.doc && after.doc !== after.savedDoc) {
    return `The scene has changes that could not be saved${after.fileError ? `: ${after.fileError}` : ''}. Save them, then export again.`
  }
  return null
}

export async function startExport(options: { name: string; folder: string; web: boolean }): Promise<ExportResult> {
  useExportStore.setState({ phase: 'running', progress: { step: 'saving', message: 'Saving your latest changes…', fraction: 0 }, result: null })
  let result: ExportResult
  try {
    const unsaved = await saveEverything()
    result = unsaved ? { ok: false, error: unsaved } : await bridge.invoke('export:run', { name: options.name, folder: options.folder, web: options.web, zip: true })
  } catch (error) {
    result = { ok: false, error: `The export could not be finished: ${error instanceof Error ? error.message : String(error)}` }
  }
  useExportStore.setState({ phase: result.ok ? 'done' : 'failed', result, open: true })
  return result
}

export function backToForm(): void {
  useExportStore.setState({ phase: 'form', progress: null, result: null })
}

let installed = false

/** Progress events and the AI's save requests; call once at start-up. */
export function installExportBridge(): void {
  if (installed || typeof window === 'undefined' || !window.bridge) return
  installed = true
  bridge.on('export:progress', (progress) => {
    // Only the dialog's own export shows its progress (one the AI started reports to the AI).
    if (useExportStore.getState().phase === 'running') useExportStore.setState({ progress })
  })
  bridge.on('export:flushRequest', ({ id }) => {
    void saveEverything()
      .catch(() => undefined)
      .finally(() => bridge.send('export:flushed', { id }))
  })
}
