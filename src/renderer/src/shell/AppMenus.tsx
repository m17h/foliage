/**
 * Title-bar application menus (File, Edit, View, Help). Every item maps to a
 * command in `commands.ts`, so labels and shortcuts match the keyboard
 * handler. Menus are non-modal so hovering across triggers switches menus,
 * like a native menu bar.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Ban,
  Box,
  Clock,
  Copy,
  FolderOpen,
  FolderPlus,
  FolderX,
  Info,
  Keyboard,
  LayoutPanelLeft,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  RotateCw,
  ScanSearch,
  Sparkles,
  Square,
  SquareDashed,
  SquareTerminal,
  StepForward,
  Trash,
  Undo2,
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
import { usePlayStore } from '@/store/play'
import { useProjectStore } from '@/store/project'
import { selectCanRedo, selectCanUndo, useSceneStore } from '@/store/scene'
import { canRun, getCommand, runCommand, shortcutOf, type CommandId } from './commands'
import { PathText } from './PathText'
import { fileManagerName, useAppInfo } from './platform'
import { shellStore } from './shell-store'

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
        Open Recent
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
      {editor ? (
        <>
          <DropdownMenuSeparator />
          <CommandItem id="file.reveal" inset label={`Reveal in ${fileManagerName(platform)}`} />
          <DropdownMenuSeparator />
          <CommandItem id="file.closeProject" icon={FolderX} />
        </>
      ) : null}
    </>
  )
}

function EditMenu() {
  const undoLabel = useSceneStore((s) => s.past[s.past.length - 1]?.label ?? null)
  const redoLabel = useSceneStore((s) => s.future[s.future.length - 1]?.label ?? null)
  const canUndo = useSceneStore(selectCanUndo)
  const canRedo = useSceneStore(selectCanRedo)
  return (
    <>
      <CommandItem id="edit.undo" icon={Undo2} disabled={!canUndo} label={undoLabel ? `Undo ${undoLabel}` : 'Undo'} />
      <CommandItem id="edit.redo" icon={Redo2} disabled={!canRedo} label={redoLabel ? `Redo ${redoLabel}` : 'Redo'} />
      <DropdownMenuSeparator />
      <CommandItem id="edit.duplicate" icon={Copy} />
      <CommandItem id="edit.delete" icon={Trash} />
      <DropdownMenuSeparator />
      <CommandItem id="edit.deselect" icon={SquareDashed} />
    </>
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
  const panels = useEditorStore((s) => s.panels)
  const bottomTab = useEditorStore((s) => s.bottomTab)
  const playing = usePlayStore((s) => s.status !== 'stopped')
  const showGrid = useEditorStore((s) => s.showGrid)
  const snapEnabled = useEditorStore((s) => s.snapEnabled)
  const projection = useEditorStore((s) => s.projection)
  const setShowGrid = useEditorStore((s) => s.setShowGrid)
  const setSnapEnabled = useEditorStore((s) => s.setSnapEnabled)
  const setProjection = useEditorStore((s) => s.setProjection)
  return (
    <>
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
      <CommandItem id="agent.focus" icon={Sparkles} />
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
        Show Grid
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem
        checked={snapEnabled}
        disabled={playing}
        onCheckedChange={setSnapEnabled}
        onSelect={(event) => event.preventDefault()}
      >
        Snapping
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup value={projection} onValueChange={(value) => setProjection(value as ViewProjection)}>
        <DropdownMenuRadioItem value="perspective" disabled={playing}>
          Perspective
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="orthographic" disabled={playing}>
          Orthographic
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
      <DropdownMenuSeparator />
      <CommandItem id="panel.console.show" icon={SquareTerminal} label="Show Console" />
      <CommandItem id="play.clearConsole" icon={Ban} disabled={!hasConsole} />
    </>
  )
}

function HelpMenu() {
  const dev = useAppInfo((s) => s.info?.dev ?? false)
  return (
    <>
      <CommandItem id="help.shortcuts" icon={Keyboard} />
      {dev ? (
        <DropdownMenuItem icon={Box} onSelect={() => (window.location.hash = '#gallery')}>
          Component Gallery
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem icon={Info} onSelect={() => shellStore.getState().setAboutOpen(true)}>
        About Agentic Game Engine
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
