/**
 * Project store: the open project, recent projects and the project file
 * tree. Opening a project also loads its main scene into the scene store.
 */
import { create } from 'zustand'
import { demoInfo, type DemoId } from '@shared/demos'
import type { CreateProjectOptions, FileNode, ProjectInfo, RecentProject, Result } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { toast } from '@/components/ui'
import { beginOpening, cancelOpening, finishOpening, openingCovers, openingScene } from './opening'
import { sceneStore } from './scene'

/**
 * Something holding unsaved work that is not written automatically (the
 * sprite sheet editor). Asked before the open project is closed or replaced,
 * and before the window closes.
 */
export interface ProjectLeaveGuard {
  /** There is unsaved work to ask about. */
  pending(): boolean
  /** Asks the user (save, don't save, cancel); resolves false to keep the project open. */
  confirm(): Promise<boolean>
}

const leaveGuards = new Set<ProjectLeaveGuard>()

/** Installs a guard; returns the uninstall function. */
export function guardProjectLeave(guard: ProjectLeaveGuard): () => void {
  leaveGuards.add(guard)
  return () => leaveGuards.delete(guard)
}

/** Some guard will ask the user before the project can close. */
export function projectLeaveNeedsConfirmation(): boolean {
  return [...leaveGuards].some((guard) => guard.pending())
}

/** Asks every guard with unsaved work; false as soon as the user cancels. */
export async function confirmProjectLeave(): Promise<boolean> {
  for (const guard of [...leaveGuards]) if (guard.pending() && !(await guard.confirm())) return false
  return true
}

export interface ProjectState {
  project: ProjectInfo | null
  recent: RecentProject[]
  files: FileNode[]
  /** True while a project is being opened or created. */
  busy: boolean
  /** Last open/create failure, user-presentable. */
  error: string | null

  refreshRecent(): Promise<void>
  removeRecent(path: string): Promise<void>
  refreshFiles(): Promise<void>
  /** Opens the project folder at `path`. Resolves true on success. `name`: what the loading box calls it (an experiment's name). */
  open(path: string, options?: { name?: string }): Promise<boolean>
  /** Shows a folder picker, then opens the chosen project. */
  openWithPicker(): Promise<boolean>
  create(options: CreateProjectOptions): Promise<boolean>
  /** Makes a fresh copy of a demo (in a new folder, never over an existing one) and opens it. */
  copyDemo(demo: DemoId): Promise<boolean>
  close(): Promise<void>
  /** Loads a scene file of the open project into the scene store. */
  openScene(relativePath: string): Promise<boolean>
  clearError(): void
}

export const useProjectStore = create<ProjectState>((set, get) => {
  let sceneRequest = 0
  const flush = async () => {
    sceneStore.getState().endGesture('Edit')
    const { flushPendingSave } = await import('./persistence')
    // Debounced saves of the other editors go to the project they were made in, before it changes.
    const [{ flushControlsSave }, { flushBoardSaves }, { flushRigSaves }, { flushPixelSaves }] = await Promise.all([import('./controls-sync'), import('./boards'), import('./rig'), import('./pixel')])
    await Promise.allSettled([flushControlsSave(), flushBoardSaves(), flushRigSaves(), flushPixelSaves()])
    await flushPendingSave()
    const state = sceneStore.getState()
    if (state.doc !== state.savedDoc) throw new Error(state.fileError ?? 'Could not save pending scene changes.')
  }
  const suspend = () => {
    const previous = sceneStore.getState()
    sceneRequest++
    // No editor commands may modify the old document while IPC changes its project.
    sceneStore.getState().unload()
    return previous
  }
  const loadScene = async (relativePath: string): Promise<boolean> => {
    const project = get().project
    let previous: ReturnType<typeof sceneStore.getState> | null = null
    const request = ++sceneRequest
    try {
      await flush()
      if (request !== sceneRequest || get().project !== project) return false
      previous = sceneStore.getState()
      sceneStore.getState().unload()
      const { readForEditor } = await import('@/world/scene-io')
      const result = await readForEditor(relativePath)
      if (request !== sceneRequest || get().project !== project) return false
      if (!result.ok) throw new Error(`Could not open ${relativePath}:\n${result.error}`)
      sceneStore.getState().load(result.doc, relativePath, result.text)
      return true
    } catch (err) {
      if (request === sceneRequest && get().project === project) {
        if (previous) sceneStore.setState(previous)
        set({ error: String(err) })
      }
      return false
    }
  }
  /** Creates a project in the main process (template or demo copy), then opens it in place of the current one. */
  const replaceWithNew = async (name: string, step: 'making' | 'copying', createInMain: () => Promise<Result<ProjectInfo>>): Promise<boolean> => {
    if (get().busy) return false
    if (!(await confirmProjectLeave())) return false
    set({ busy: true, error: null })
    const opening = beginOpening(name, step)
    let opened = false
    let previous: ReturnType<typeof sceneStore.getState> | null = null
    try {
      await flush()
      if (get().project) await openingCovers()
      previous = suspend()
      const result = await createInMain()
      if (!result.ok) {
        sceneStore.setState(previous)
        set({ error: result.error })
        return false
      }
      openingScene(opening, result.value.name)
      return (opened = await enter(result.value))
    } catch (err) {
      if (previous) sceneStore.setState(previous)
      set({ error: String(err) })
      return false
    } finally {
      set({ busy: false })
      // The box stays until the scene stands there (store/opening.ts).
      if (opened) void finishOpening(opening)
      else cancelOpening(opening)
    }
  }
  const enter = async (project: ProjectInfo): Promise<boolean> => {
    sceneRequest++
    sceneStore.getState().unload()
    // An older game kept as it was (main/project/upgrade.ts): said once, in plain words.
    const { notice, ...info } = project
    if (notice) toast.info('Kept as it was made', { description: notice, duration: 10000 })
    set({ project: info, error: null })
    void get().refreshFiles()
    void get().refreshRecent()
    return loadScene(project.manifest.mainScene)
  }

  return {
    project: null,
    recent: [],
    files: [],
    busy: false,
    error: null,

    async refreshRecent() {
      set({ recent: await bridge.invoke('project:listRecent') })
    },

    async removeRecent(path) {
      set({ recent: await bridge.invoke('project:removeRecent', path) })
    },

    async refreshFiles() {
      const project = get().project
      if (!project) return
      const files = await bridge.invoke('project:listFiles')
      if (get().project === project) set({ files })
    },

    async open(path, options) {
      if (get().busy) return false
      if (!(await confirmProjectLeave())) return false
      set({ busy: true, error: null })
      const opening = beginOpening(options?.name ?? get().recent.find((r) => r.path === path)?.name ?? (path.split(/[\\/]/).filter(Boolean).pop() || 'Project'), 'opening')
      let opened = false
      let previous: ReturnType<typeof sceneStore.getState> | null = null
      try {
        await flush()
        if (get().project) await openingCovers()
        previous = suspend()
        const result = await bridge.invoke('project:open', path)
        if (!result.ok) {
          sceneStore.setState(previous)
          set({ error: result.error })
          void get().refreshRecent()
          return false
        }
        openingScene(opening, result.value.name)
        return (opened = await enter(result.value))
      } catch (err) {
        if (previous) sceneStore.setState(previous)
        set({ error: String(err) })
        return false
      } finally {
        set({ busy: false })
        if (opened) void finishOpening(opening)
        else cancelOpening(opening)
      }
    },

    async openWithPicker() {
      const path = await bridge.invoke('project:pickDirectory', { title: 'Open project folder' })
      return path ? get().open(path) : false
    },

    create(options) {
      return replaceWithNew(options.name, 'making', () => bridge.invoke('project:create', options))
    },

    copyDemo(demo) {
      return replaceWithNew(demoInfo(demo).title, 'copying', () => bridge.invoke('project:copyDemo', demo))
    },

    async close() {
      if (get().busy) return
      if (!(await confirmProjectLeave())) return
      set({ busy: true })
      let previous: ReturnType<typeof sceneStore.getState> | null = null
      try {
        await flush()
        previous = suspend()
        await bridge.invoke('project:close')
        sceneStore.getState().unload()
        set({ project: null, files: [], error: null })
        void get().refreshRecent()
      } catch (err) {
        if (previous) sceneStore.setState(previous)
        set({ error: String(err) })
      } finally {
        set({ busy: false })
      }
    },

    async openScene(relativePath) {
      if (get().busy) return false
      set({ busy: true })
      try {
        return await loadScene(relativePath)
      } finally {
        set({ busy: false })
      }
    },

    clearError() {
      set({ error: null })
    },
  }
})

/** Non-React access to the project store. */
export const projectStore = useProjectStore
