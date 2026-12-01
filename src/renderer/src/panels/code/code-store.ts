/**
 * Which file the code view shows. Anything can open it (Assets, a behavior
 * card, a Console error, Find); it shows as the Code tab of the bottom dock,
 * which appears while a file is open, so the world stays in view beside it.
 */
import { create } from 'zustand'
import { editorStore } from '@/store/editor'
import { layoutStore } from '@/shell/layout-store'

/** Height the bottom dock grows to (if lower) when code opens: about a dozen lines; the viewport keeps the rest. */
export const CODE_DOCK_HEIGHT = 320

/** Shows the Code tab, growing a short dock so there is something to read (never shrinks one the user made taller). */
function showCodeTab(): void {
  editorStore.getState().showBottomTab('code')
  const layout = layoutStore.getState()
  if (layout.sizes.bottom < CODE_DOCK_HEIGHT) {
    layout.setSizes({ bottom: CODE_DOCK_HEIGHT })
    layoutStore.setState((state) => ({ revision: state.revision + 1 }))
  }
}

export type CodeTarget =
  /** A file of the open project. */
  | { source: 'project'; path: string; line?: number; request: number }
  /** An engine behavior's built-in code (read from the app; "Customize" copies it into the project). */
  | { source: 'engine'; name: string; path: string; line?: number; request: number }

interface CodeViewState {
  target: CodeTarget | null
  open(path: string, options?: { line?: number }): void
  openEngine(name: string, options?: { line?: number }): void
  close(): void
}

/** Increments on every open request, so opening the same file again jumps to the new line. */
let requests = 0

export const useCodeView = create<CodeViewState>((set) => ({
  target: null,
  open: (path, options) => {
    set({ target: { source: 'project', path: path.replaceAll('\\', '/'), line: options?.line, request: ++requests } })
    showCodeTab()
  },
  openEngine: (name, options) => {
    set({ target: { source: 'engine', name, path: `engine:${name}.ts`, line: options?.line, request: ++requests } })
    showCodeTab()
  },
  close: () => {
    set({ target: null })
    if (editorStore.getState().bottomTab === 'code') editorStore.getState().setBottomTab('assets')
  },
}))

/** Shows a project file in the code view, scrolled to `line` (1-based) when given. */
export function openCodeView(path: string, options?: { line?: number }): void {
  useCodeView.getState().open(path, options)
}

/** Shows the built-in code of an engine behavior. */
export function openEngineCode(name: string): void {
  useCodeView.getState().openEngine(name)
}
