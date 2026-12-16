/**
 * Title-bar application menus (File, Edit, View, Help). Every item maps to a
 * command in `commands.ts`, so labels and shortcuts match the keyboard
 * handler. Menus are non-modal so hovering across triggers switches menus,
 * like a native menu bar.
 */
import { SlidersMenuItem } from '@/sliders/SlidersPanel'
import { EffectsMenuItem } from '@/effects/EffectsMenuItem'
import { ScreenFiltersMenuItem } from '@/filters/ScreenFiltersMenuItem'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Ban,
  Blocks,
  Box,
  CircleArrowUp,
  Eraser,
  ClipboardPaste,
  ListChecks,
  Clapperboard,
  Clock,
  Copy,
  CopyPlus,
  FolderOpen,
  FolderPlus,
  FolderX,
  Import,
  Palette,
  PersonStanding,
  Brush,
  Info,
  Keyboard,
  LayoutPanelLeft,
  Pause,
  Play,
  Search,
  Redo2,
  Settings,
  RotateCcw,
  RotateCw,
  ScanSearch,
  Scissors,
  Square,
  SquareDashed,
  SquareTerminal,
  StepForward,
  Trash,
  Undo2,
  Package,
  BringToFront,
  SendToBack,
  Wind,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui'
import type { IconSource } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useEditorStore, type ViewProjection } from '@/store/editor'
import { useControlsStore } from '@/store/controls'
import { useBoardsStore } from '@/store/boards'
import { usePlayStore } from '@/store/play'
import { useSavedProgress } from '@/play/saved-progress'
import { useWalkableView } from '@/play/walkable-view'
import { usePlayShaking } from '@/play/shaking'
import { useProjectStore } from '@/store/project'
import { selectCanRedo, selectCanUndo, useSceneStore } from '@/store/scene'
import { sheetEditorHandle } from '@/panels/sprites/editor-store'
import { canRun, getCommand, runCommand, shortcutOf, type CommandId } from './commands'
import { DemoSubmenu } from './Demos'
import { DuplicateItems } from '@/duplicate/DuplicateItems'
import { isWorldFocused, useLayoutStore } from './layout-store'
import { PathText } from './PathText'
import { fileManagerName, useAppInfo } from './platform'
import { SCREENS } from './screens'
import { shellStore, useShellStore, type ScreenId } from './shell-store'

type MenuId = 'file' | 'edit' | 'view' | 'play' | 'help'

function CommandItem({
  id,
  icon,
  label,
  inset,
  disabled,
}: {
  id: CommandId
  icon?: IconSource
  label?: ReactNode
  inset?: boolean
  disabled?: boolean
}) {
  const command = getCommand(id)
  return (
    <DropdownMenuItem
      icon={icon}
      inset={inset}
      shortcut={shortcutOf(id)}
      disabled={disabled ?? !canRun(id)}
      onSelect={() => runCommand(id)}
    >
      {label ?? command.label}
    </DropdownMenuItem>
  )
}

function RecentSubmenu() {
  const recent = useProjectStore((s) => s.recent)
  const current = useProjectStore((s) => s.project?.path ?? null)
  const open = useProjectStore((s) => s.open)
  const items = recent.filter((r) => r.exists && r.path !== current).slice(0, 8)
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={Clock} disabled={items.length === 0}>
        Open recent
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-w-96">
        {items.map((item) => (
          <DropdownMenuItem key={item.path} onSelect={() => void open(item.path)}>
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0">{item.name}</span>
              <PathText path={item.path} className="min-w-0 text-xs text-fg-subtle" />
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function FileMenu({ editor }: { editor: boolean }) {
  const platform = useAppInfo((s) => s.platform)
  return (
    <>
      <CommandItem id="file.newProject" icon={FolderPlus} />
      <CommandItem id="file.openProject" icon={FolderOpen} />
      <RecentSubmenu />
      <DemoSubmenu />
      {editor ? (
        <>
          <DropdownMenuSeparator />
          <CommandItem id="file.import" icon={Import} />
          <CommandItem id="file.newPixelArt" icon={Brush} />
          <CommandItem id="file.newCharacter" icon={PersonStanding} />
          <CommandItem id="file.history" icon={Clock} />
          <CommandItem id="file.packages" icon={Blocks} />
          <CommandItem id="file.reveal" inset label={`Show in ${fileManagerName(platform)}`} />
          <DropdownMenuSeparator />
          <CommandItem id="game.export" icon={Package} />
          <DropdownMenuSeparator />
          <CommandItem id="file.closeProject" icon={FolderX} />
        </>
      ) : null}
      <DropdownMenuSeparator />
      <CommandItem id="app.settings" icon={Settings} />
    </>
  )
}

function EditMenu() {
  // While the Plan, Controls or sprite sheet screen is open, undo / redo act on the board, the controls or the sheet.
  const controls = useShellStore((s) => s.screen === 'controls')
  const plan = useShellStore((s) => s.screen === 'plan')
  const sheet = useShellStore((s) => s.screen === 'sprites')
  const boardUndo = useBoardsStore((s) => (s.activePath ? (s.files[s.activePath]?.past.at(-1)?.label ?? null) : null))
  const boardRedo = useBoardsStore((s) => (s.activePath ? (s.files[s.activePath]?.future.at(-1)?.label ?? null) : null))
  const sceneUndo = useSceneStore((s) => s.past[s.past.length - 1]?.label ?? null)
  const sceneRedo = useSceneStore((s) => s.future[s.future.length - 1]?.label ?? null)
  const controlsUndo = useControlsStore((s) => s.past.at(-1)?.label ?? null)
  const controlsRedo = useControlsStore((s) => s.future.at(-1)?.label ?? null)
  const undoLabel = sheet ? null : plan ? boardUndo : controls ? controlsUndo : sceneUndo
  const redoLabel = sheet ? null : plan ? boardRedo : controls ? controlsRedo : sceneRedo
  const sceneCanUndo = useSceneStore(selectCanUndo)
  const sceneCanRedo = useSceneStore(selectCanRedo)
  // The sheet editor keeps its history to itself; read when the menu opens.
  const canUndo = sheet ? !!sheetEditorHandle.current?.canUndo : plan ? boardUndo !== null : controls ? controlsUndo !== null : sceneCanUndo
  const canRedo = sheet ? !!sheetEditorHandle.current?.canRedo : plan ? boardRedo !== null : controls ? controlsRedo !== null : sceneCanRedo
  return (
    <>
      <CommandItem id="edit.undo" icon={Undo2} disabled={!canUndo} label={undoLabel ? `Undo ${undoLabel}` : 'Undo'} />
      <CommandItem id="edit.redo" icon={Redo2} disabled={!canRedo} label={redoLabel ? `Redo ${redoLabel}` : 'Redo'} />
      <DropdownMenuSeparator />
      <CommandItem id="edit.cut" icon={Scissors} />
      <CommandItem id="edit.copy" icon={Copy} />
      <CommandItem id="edit.paste" icon={ClipboardPaste} />
      <CommandItem id="edit.pasteInPlace" />
      {plan ? <CommandItem id="edit.duplicate" icon={CopyPlus} /> : <DuplicateItems menu="dropdown" />}
      <CommandItem id="edit.delete" icon={Trash} />
      <DropdownMenuSeparator />
      <CommandItem id="edit.deselect" icon={SquareDashed} />
      <DropdownMenuSeparator />
      <ArrangeSubmenu />
      <CommandItem id="sprite.sway" icon={Wind} />
    </>
  )
}

/** Draw order of the selected sprites (also in the viewport's right-click menu). */
function ArrangeSubmenu() {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={BringToFront} disabled={!canRun('arrange.front')}>
        Arrange
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <CommandItem id="arrange.front" icon={BringToFront} />
        <CommandItem id="arrange.forward" inset />
        <CommandItem id="arrange.backward" inset />
        <CommandItem id="arrange.back" icon={SendToBack} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** Panels in the View menu. Assets and Console are the two tabs of the bottom dock. */
const PANEL_ITEMS: { command: CommandId; shown: (s: { panels: Record<string, boolean>; bottomTab: string }) => boolean }[] = [
  { command: 'panel.hierarchy', shown: (s) => s.panels.hierarchy === true },
  { command: 'panel.bottom', shown: (s) => s.panels.bottom === true && s.bottomTab === 'assets' },
  { command: 'panel.console', shown: (s) => s.panels.bottom === true && s.bottomTab === 'console' },
  { command: 'panel.inspector', shown: (s) => s.panels.inspector === true },
  { command: 'panel.agent', shown: (s) => s.panels.agent === true },
]

function ViewMenu() {
  const screen = useShellStore((s) => s.screen)
  const panels = useEditorStore((s) => s.panels)
  const focused = useLayoutStore(isWorldFocused)
  const bottomTab = useEditorStore((s) => s.bottomTab)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const showGrid = useEditorStore((s) => s.showGrid)
  const snapEnabled = useEditorStore((s) => s.snapEnabled)
  const projection = useEditorStore((s) => s.projection)
  const setShowGrid = useEditorStore((s) => s.setShowGrid)
  const setSnapEnabled = useEditorStore((s) => s.setSnapEnabled)
  const setProjection = useEditorStore((s) => s.setProjection)
  const viewMode = useEditorStore((s) => s.viewMode)
  const setViewMode = useEditorStore((s) => s.setViewMode)
  const snap2dEnabled = useEditorStore((s) => s.snap2dEnabled)
  const setSnap2d = useEditorStore((s) => s.setSnap2d)
  return (
    <>
      <DropdownMenuLabel>Screens</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={screen} onValueChange={(value) => shellStore.getState().setScreen(value as ScreenId)}>
        {SCREENS.filter((spec) => spec.inSwitcher).map((spec) => (
          <DropdownMenuRadioItem key={spec.id} value={spec.id} shortcut={spec.command && shortcutOf(spec.command)}>
            {spec.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <CommandItem id="view.artDirection" icon={Brush} />
      <CommandItem id="view.palette" icon={Palette} />
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Panels</DropdownMenuLabel>
      {PANEL_ITEMS.map(({ command, shown }) => (
        <DropdownMenuCheckboxItem
          key={command}
          checked={shown({ panels, bottomTab })}
          shortcut={shortcutOf(command)}
          onCheckedChange={() => runCommand(command)}
          onSelect={(event) => event.preventDefault()}
        >
          {getCommand(command).label}
        </DropdownMenuCheckboxItem>
      ))}
      <SlidersMenuItem />
      <DropdownMenuCheckboxItem
        checked={focused}
        shortcut={shortcutOf('view.hidePanels')}
        disabled={!canRun('view.hidePanels')}
        onCheckedChange={() => runCommand('view.hidePanels')}
      >
        {getCommand('view.hidePanels').label}
      </DropdownMenuCheckboxItem>
      <CommandItem id="view.resetLayout" icon={LayoutPanelLeft} />
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Viewport</DropdownMenuLabel>
      <DropdownMenuCheckboxItem
        checked={showGrid}
        disabled={playing}
        shortcut={shortcutOf('view.toggleGrid')}
        onCheckedChange={setShowGrid}
        onSelect={(event) => event.preventDefault()}
      >
        Show grid
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem
        checked={viewMode === '2d' ? snap2dEnabled : snapEnabled}
        disabled={playing}
        onCheckedChange={(value) => (viewMode === '2d' ? setSnap2d({ snap2dEnabled: value }) : setSnapEnabled(value))}
        onSelect={(event) => event.preventDefault()}
      >
        Snapping
      </DropdownMenuCheckboxItem>
      <EffectsMenuItem disabled={playing} />
      <ScreenFiltersMenuItem disabled={playing} />
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup
        value={viewMode === '2d' ? '2d' : projection}
        onValueChange={(value) => {
          if (value === '2d') return setViewMode('2d')
          setProjection(value as ViewProjection)
          setViewMode('3d')
        }}
      >
        <DropdownMenuRadioItem value="2d" disabled={playing} shortcut={shortcutOf('view.toggle2d')}>
          2D
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="perspective" disabled={playing}>
          3D perspective
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="orthographic" disabled={playing}>
          3D orthographic
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <CommandItem id="view.frameSelection" icon={ScanSearch} />
      <CommandItem id="view.resetCamera" icon={RotateCcw} />
    </>
  )
}

function PlayMenu() {
  const status = usePlayStore((s) => s.status)
  const hasConsole = usePlayStore((s) => s.console.length > 0)
  const hasSave = useSavedProgress((s) => s.has)
  const walkable = useWalkableView((s) => s.shown)
  const lessShaking = usePlayShaking((s) => s.level !== 'full')
  const stopped = status === 'stopped'
  return (
    <>
      <CommandItem
        id="play.toggle"
        icon={stopped ? Play : Square}
        label={stopped ? 'Play' : status === 'starting' ? 'Stop (starting…)' : 'Stop'}
      />
      <CommandItem id="play.pause" icon={Pause} label={status === 'paused' ? 'Resume' : 'Pause'} />
      <CommandItem id="play.step" icon={StepForward} />
      <CommandItem id="play.restart" icon={RotateCw} />
      <CommandItem id="play.checks" icon={ListChecks} />
      <CommandItem id="play.replay" icon={Clapperboard} />
      <CommandItem id="play.clearSave" icon={Eraser} disabled={!hasSave} />
      <DropdownMenuCheckboxItem checked={walkable} onCheckedChange={() => runCommand('play.walkable')}>
        {getCommand('play.walkable').label}
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={lessShaking} onCheckedChange={() => runCommand('play.lessShaking')}>
        {getCommand('play.lessShaking').label}
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <CommandItem id="game.export" icon={Package} />
      <DropdownMenuSeparator />
      <CommandItem id="panel.console.show" icon={SquareTerminal} label="Show console" />
      <CommandItem id="play.clearConsole" icon={Ban} disabled={!hasConsole} />
    </>
  )
}

function HelpMenu() {
  const dev = useAppInfo((s) => s.info?.dev ?? false)
  return (
    <>
      <CommandItem id="help.palette" icon={Search} />
      <CommandItem id="help.shortcuts" icon={Keyboard} />
      {dev ? (
        <DropdownMenuItem icon={Box} onSelect={() => (window.location.hash = '#gallery')}>
          Component gallery
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <CommandItem id="app.updates" icon={CircleArrowUp} />
      <DropdownMenuItem icon={Info} onSelect={() => shellStore.getState().setAboutOpen(true)}>
        About Foliage
      </DropdownMenuItem>
    </>
  )
}

const MENU_LABELS: Record<MenuId, string> = { file: 'File', edit: 'Edit', view: 'View', play: 'Play', help: 'Help' }

export function AppMenus({ editor }: { editor: boolean }) {
  const [open, setOpen] = useState<MenuId | null>(null)
  const menus: MenuId[] = editor ? ['file', 'edit', 'view', 'play', 'help'] : ['file', 'help']

  return (
    <nav className="app-no-drag flex items-center" aria-label="Application menu">
      {menus.map((id) => (
        <DropdownMenu
          key={id}
          modal={false}
          open={open === id}
          onOpenChange={(next) => setOpen((current) => (next ? id : current === id ? null : current))}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              onPointerEnter={() => {
                if (open && open !== id) setOpen(id)
              }}
              className={cn(
                'flex h-7 items-center rounded-md px-2 text-sm text-fg-muted select-none',
                'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg',
                'data-[state=open]:bg-active data-[state=open]:text-fg',
              )}
            >
              {MENU_LABELS[id]}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={2} className="min-w-60">
            {id === 'file' ? <FileMenu editor={editor} /> : null}
            {id === 'edit' ? <EditMenu /> : null}
            {id === 'view' ? <ViewMenu /> : null}
            {id === 'play' ? <PlayMenu /> : null}
            {id === 'help' ? <HelpMenu /> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ))}
    </nav>
  )
}
