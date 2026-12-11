/**
 * The game palette in the editor (shared/kit2d/palette.ts): read from the
 * project's `art/palette.json` when a project opens and whenever the file
 * changes (by hand in the Palette dialog, by Claude, in another editor), and
 * made the active palette, so the viewport's tiles and 2D kit things show
 * the game's colors. The dialog previews colors live (`preview`) and writes
 * the file only on Save; Cancel brings back what the file says.
 */
import { create } from 'zustand'
import { bridge } from '@/lib/bridge'
import { projectFileUrl } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { activePalette, applyPaletteFile, mergePaletteInput, PALETTE_FILE, PaletteDocSchema, paletteSummary, setActivePalette, type PaletteDoc, type PaletteInputValue } from '@shared/kit2d/palette'

interface PaletteState {
  /** What the file says (null: no file, the kit's own colors). */
  saved: PaletteDoc | null
  /** The file could not be read as a palette. */
  problem: string | null
  /** Loaded for the open project. */
  ready: boolean
  /** The Palette dialog is open. */
  dialogOpen: boolean
}

export const paletteStore = create<PaletteState>(() => ({ saved: null, problem: null, ready: false, dialogOpen: false }))

async function readFile(path: string): Promise<string | null> {
  try {
    const r = await fetch(projectFileUrl(path, Date.now()), { cache: 'no-store' })
    return r.ok ? await r.text() : null
  } catch {
    return null
  }
}

/** Reads the file again and makes it the active palette (unless the dialog is previewing other colors). */
export async function reloadPalette(): Promise<void> {
  if (!projectStore.getState().project) {
    setActivePalette(null)
    paletteStore.setState({ saved: null, problem: null, ready: false })
    return
  }
  const previewing = paletteStore.getState().dialogOpen
  const before = activePalette()
  const problem = await applyPaletteFile(readFile)
  const saved = problem ? paletteStore.getState().saved : activePalette()
  // While the dialog shows other colors, the file's colors wait until it closes.
  if (previewing) setActivePalette(before)
  paletteStore.setState({ saved, problem, ready: true })
}

/** Shows colors in the viewport without saving them (the dialog, while choosing). */
export function previewPalette(doc: PaletteDoc | null): void {
  setActivePalette(doc)
}

/** Back to what the file says (Cancel). */
export function cancelPalettePreview(): void {
  setActivePalette(paletteStore.getState().saved)
}

/** Writes the palette file and makes it the active palette. */
export async function savePalette(doc: PaletteDoc): Promise<boolean> {
  const clean = PaletteDocSchema.parse(doc)
  const text = `${JSON.stringify(clean, null, 2)}\n`
  const result = await bridge.invoke('project:writeFile', PALETTE_FILE, text)
  if (!result.ok) return false
  setActivePalette(clean)
  paletteStore.setState({ saved: clean, problem: null })
  return true
}

export function openPaletteDialog(): void {
  paletteStore.setState({ dialogOpen: true })
}

export function closePaletteDialog(): void {
  paletteStore.setState({ dialogOpen: false })
}

/** Keeps the active palette in step with the open project's file. */
export function startPaletteSync(): () => void {
  void reloadPalette()
  const unsubscribe = projectStore.subscribe((state, prev) => {
    if (state.project?.path !== prev.project?.path) void reloadPalette()
  })
  const off = bridge.on('project:fileChanged', (event) => {
    if (event.isDirectory) return
    if (event.path.replaceAll('\\', '/') === PALETTE_FILE) void reloadPalette()
  })
  return () => {
    unsubscribe()
    off()
  }
}

/** Claude's change (set_environment / tilemap_create `palette`): merged over the file, saved, said in one line. Throws when it is not valid. */
export async function applyPaletteInput(input: PaletteInputValue): Promise<string> {
  await reloadPalette()
  const { doc, error } = mergePaletteInput(paletteStore.getState().saved, input)
  if (!doc) throw new Error(error ?? 'palette: not valid')
  if (!(await savePalette(doc))) throw new Error(`${PALETTE_FILE} could not be written.`)
  return paletteSummary(doc)
}
