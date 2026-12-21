/**
 * Export game in the editor: the dialog's state, saving the editor's edits
 * before the main process builds (src/main/export), and the answer to an
 * export the AI started (`export:flushRequest`: write the edits, then say so).
 */
import { create } from 'zustand'
import type { ExportDefaults, ExportOptions, ExportProgress, ExportResult } from '@shared/export'
import { bridge } from '@/lib/bridge'
import { describeUnsaved, flushEditorSaves } from '@/store/flush-editor'
import { sceneStore } from '@/store/scene'
import { songsReady } from '@/music/service'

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

/**
 * Writes every unsaved edit. Null when all is on disk; otherwise why not, in
 * plain words: the game would be exported without what the user sees.
 */
export async function saveEverything(): Promise<string | null> {
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) document.activeElement.blur()
  const scene = sceneStore.getState()
  if (scene.gestureBase) scene.endGesture('Edit')
  const report = await flushEditorSaves()
  if (report.ok) {
    // Songs ship as rendered audio: one that changed just now is finished first.
    await songsReady()
    return null
  }
  return `${describeUnsaved(report)} The game wasn't exported, so it won't miss your latest changes. Fix that, then export again.`
}

export async function startExport(options: ExportOptions): Promise<ExportResult> {
  useExportStore.setState({ phase: 'running', progress: { step: 'saving', message: 'Saving your latest changes…', fraction: 0 }, result: null })
  let result: ExportResult
  try {
    const unsaved = await saveEverything()
    result = unsaved ? { ok: false, error: unsaved } : await bridge.invoke('export:run', { ...options, zip: true })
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
      .catch((error: unknown) => `Your latest changes could not be saved (${error instanceof Error ? error.message : String(error)}).`)
      .then((error) => bridge.send('export:flushed', { id, ...(error ? { error } : {}) }))
  })
}
