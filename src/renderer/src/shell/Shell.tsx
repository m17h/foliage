/**
 * Application shell: title bar, welcome screen or docked editor, status bar,
 * shell dialogs, tooltip provider and toaster. Mounted once by `App`.
 */
import { lazy, Suspense, useEffect } from 'react'
import { Appear, Toaster, TooltipProvider, toast } from '@/components/ui'
import { PointLayer } from '@/tags/point/PointLayer'
import { projectStore, useProjectStore } from '@/store/project'
import { SettingsDialog, startUpdates } from '@/panels/connections'
import { StopConfirm } from '@/panels/agent/StopConfirm'
import { DemoCopyDialog } from './Demos'
import { startLayoutPersistence } from './layout-store'
import { NewProjectDialog } from './NewProjectDialog'
import { loadAppInfo } from './platform'
import { AboutDialog, ShortcutsDialog } from './ShellDialogs'
import { CommandPalette } from './CommandPalette'
import { NewCharacterDialog } from '@/panels/character/NewCharacterDialog'
import { useDirectionDialog } from '@/palette/direction'
import { NewPixelArtDialog } from '@/panels/pixel/NewPixelArtDialog'
import { SheetCutDialog } from '@/panels/pixel/SheetCutDialog'
import { PixelArtDialog } from '@/panels/pixel/PixelArtDialog'
import { ExportDialog } from '@/export/ExportDialog'
import { MyEffectsDialogs } from '@/effects/MyEffectsUi'
import { MotionBrowser } from '@/panels/motion/MotionBrowser'
import { PixelFlow } from '@/learn/flows/PixelFlow'
import { TourLayer } from '@/learn/Tour'
import { runForwardedShortcut, useGlobalShortcuts } from './shortcuts'
import { bridge } from '@/lib/bridge'
import { shellStore, useShellStore } from './shell-store'
import { ProjectLoading } from './ProjectLoading'
import { StatusBar } from './StatusBar'
import { TitleBar } from './TitleBar'
import { Welcome } from './Welcome'
import { Workspace } from './Workspace'
import './shell.css'

// Restore panel visibility before the first render so the dock never jumps.
startLayoutPersistence()

const ArtDirectionDialog = lazy(() => import('@/palette/ArtDirectionDialog'))
const PackagesDialog = lazy(() => import('./PackagesDialog'))
const HistoryDialog = lazy(() => import('@/history/HistoryDialog'))
const ReplayDialog = lazy(() => import('@/play/replay/ReplayDialog'))
const PlayChecksDialog = lazy(() => import('@/play/checks-ui/PlayChecksDialog'))

/**
 * Project open/create failures: the welcome screen and the New Project dialog
 * show them inline; with a project open they become toasts.
 */
function useProjectErrorToasts() {
  useEffect(
    () =>
      projectStore.subscribe((state, prev) => {
        if (!state.error || state.error === prev.error || !state.project) return
        toast.error('Could not open the project', { description: state.error, id: 'project-error' })
        state.clearError()
      }),
    [],
  )
}

export function Shell() {
  const projectPath = useProjectStore((s) => s.project?.path)
  const editor = !!projectPath
  const directionOpen = useDirectionDialog((s) => s.open)
  const historyOpen = useShellStore((s) => s.historyOpen)
  const packagesOpen = useShellStore((s) => s.packagesOpen)
  const replayOpen = useShellStore((s) => s.replayOpen)
  const playChecksOpen = useShellStore((s) => s.playChecksOpen)
  useGlobalShortcuts()
  useProjectErrorToasts()

  // Mod+K and the play keys come from the main process so they work from every state, the running game included.
  useEffect(
    () =>
      bridge.on('app:shortcut', ({ command }) => {
        if (command !== 'palette') {
          runForwardedShortcut(command)
          return
        }
        const shell = shellStore.getState()
        shell.setPaletteOpen(!shell.paletteOpen)
      }),
    [],
  )

  useEffect(() => {
    loadAppInfo()
    startUpdates()
    void projectStore.getState().refreshRecent()
  }, [])

  return (
    <TooltipProvider>
      <div className="flex h-full flex-col overflow-hidden bg-app">
        <TitleBar />
        {/* Opening a project: the editor fades in as the welcome screen goes. */}
        <div className="relative min-h-0 flex-1">
          {editor ? (
            <div key="editor" data-motion="fade" className="absolute inset-0 flex flex-col">
              <Workspace />
              <StatusBar />
            </div>
          ) : (
            <Appear key="welcome" motion="screen" className="absolute inset-0 flex flex-col">
              <Welcome />
            </Appear>
          )}
          <ProjectLoading />
        </div>
      </div>
      <NewProjectDialog />
      <DemoCopyDialog />
      <ShortcutsDialog />
      <CommandPalette />
      <AboutDialog />
      <NewCharacterDialog />
      <NewPixelArtDialog />
      <SheetCutDialog />
      <PixelArtDialog />
      <SettingsDialog />
      <StopConfirm />
      {editor ? <MotionBrowser /> : null}
      {editor ? <ExportDialog /> : null}
      {editor && directionOpen && <Suspense fallback={null}><ArtDirectionDialog key={projectPath} /></Suspense>}
      {editor && packagesOpen && <Suspense fallback={null}><PackagesDialog key={projectPath} /></Suspense>}
      {editor && historyOpen && <Suspense fallback={null}><HistoryDialog key={projectPath} home={projectPath} /></Suspense>}
      {editor && replayOpen && <Suspense fallback={null}><ReplayDialog key={projectPath} projectPath={projectPath} /></Suspense>}
      {editor && playChecksOpen && <Suspense fallback={null}><PlayChecksDialog key={projectPath} projectPath={projectPath} /></Suspense>}
      {editor ? <MyEffectsDialogs /> : null}
      {editor ? <PixelFlow /> : null}
      <TourLayer />
      <PointLayer />
      <Toaster />
    </TooltipProvider>
  )
}
