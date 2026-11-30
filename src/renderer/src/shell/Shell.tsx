/**
 * Application shell: title bar, welcome screen or docked editor, status bar,
 * shell dialogs, tooltip provider and toaster. Mounted once by `App`.
 */
import { useEffect } from 'react'
import { Toaster, TooltipProvider, toast } from '@/components/ui'
import { projectStore, useProjectStore } from '@/store/project'
import { SettingsDialog } from '@/panels/connections'
import { SplatDialogs } from '@/splats/make/SplatDialogs'
import { DemoCopyDialog } from './Demos'
import { startLayoutPersistence } from './layout-store'
import { NewProjectDialog } from './NewProjectDialog'
import { loadAppInfo } from './platform'
import { AboutDialog, ShortcutsDialog } from './ShellDialogs'
import { CommandPalette } from './CommandPalette'
import { NewCharacterDialog } from '@/panels/character/NewCharacterDialog'
import { NewPixelArtDialog } from '@/panels/pixel/NewPixelArtDialog'
import { SheetCutDialog } from '@/panels/pixel/SheetCutDialog'
import { PixelArtDialog } from '@/panels/pixel/PixelArtDialog'
import { ExportDialog } from '@/export/ExportDialog'
import { MotionBrowser } from '@/panels/motion/MotionBrowser'
import { PixelFlow } from '@/learn/flows/PixelFlow'
import { TourLayer } from '@/learn/Tour'
import { useGlobalShortcuts } from './shortcuts'
import { bridge } from '@/lib/bridge'
import { useAppSettings } from '@/lib/app-settings'
import { loadAppSettings } from '@/lib/app-settings-sync'
import { shellStore } from './shell-store'
import { StatusBar } from './StatusBar'
import { TitleBar } from './TitleBar'
import { Welcome } from './Welcome'
import { Workspace } from './Workspace'
import './shell.css'

// Restore panel visibility before the first render so the dock never jumps.
startLayoutPersistence()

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
  const editor = useProjectStore((s) => s.project !== null)
  // Settings › Experimental: Gaussian splats (off: no splat dialogs).
  const splats = useAppSettings((s) => s.settings.experimentalSplats)
  useGlobalShortcuts()
  useProjectErrorToasts()

  // Mod+K comes from the main process so it works from every state, the running game included.
  useEffect(
    () =>
      bridge.on('app:shortcut', ({ command }) => {
        if (command !== 'palette') return
        const shell = shellStore.getState()
        shell.setPaletteOpen(!shell.paletteOpen)
      }),
    [],
  )

  useEffect(() => {
    loadAppInfo()
    void loadAppSettings()
    void projectStore.getState().refreshRecent()
  }, [])

  return (
    <TooltipProvider>
      <div className="flex h-full flex-col overflow-hidden bg-app">
        <TitleBar />
        {editor ? <Workspace /> : <Welcome />}
        {editor ? <StatusBar /> : null}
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
      {editor ? <MotionBrowser /> : null}
      {editor ? <ExportDialog /> : null}
      {editor ? <PixelFlow /> : null}
      {editor && splats ? <SplatDialogs /> : null}
      <TourLayer />
      <Toaster />
    </TooltipProvider>
  )
}
