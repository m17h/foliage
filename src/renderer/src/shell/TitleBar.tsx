/**
 * Custom 40px title bar. The whole bar is a window drag region; interactive
 * children opt out with `app-no-drag`. Native window controls overlay the
 * top-right on Windows/Linux (reserved, kept draggable) and the traffic
 * lights sit top-left on macOS (padded).
 */
import {
  BotMessageSquare,
  CircleAlert,
  FlaskConical,
  MessageSquareDashed,
  PanelBottom,
  PanelBottomDashed,
  PanelLeft,
  PanelLeftDashed,
  PanelRight,
  PanelRightDashed,
  Search,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ICON_STROKE, Tooltip, formatShortcut } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useEditorStore, type PanelId } from '@/store/editor'
import { useProjectStore } from '@/store/project'
import { selectIsDirty, useSceneStore } from '@/store/scene'
import { AppMenus } from './AppMenus'
import { getCommand, shortcutOf, type CommandId } from './commands'
import { useAppInfo } from './platform'
import { SCREENS } from './screens'
import { useShellStore } from './shell-store'
import { ProductMark } from './ProductMark'
import { ExperimentSwitch, ThrowAwayDialog } from '@/experiments/ui'
import { useExperiments } from '@/store/experiments'

/** Width of the native caption buttons on Windows (3 x 46px) plus a little air. */
const WINDOW_CONTROLS_WIDTH = 140
/** Traffic lights on macOS (position 14,13 in main) plus their width. */
const TRAFFIC_LIGHTS_WIDTH = 78

export function sceneDisplayName(path: string | null): string | null {
  if (!path) return null
  const base = path.split('/').pop() ?? path
  return base.replace(/\.scene\.json$/i, '').replace(/\.json$/i, '')
}

function SceneTitle() {
  const projectName = useProjectStore((s) => s.project?.name ?? null)
  const scenePath = useSceneStore((s) => s.path)
  const dirty = useSceneStore(selectIsDirty)
  const fileError = useSceneStore((s) => s.fileError !== null)
  // An experiment in view is named for what it is (experiments/ui.tsx).
  const experiment = useExperiments((s) => s.list.find((e) => e.id === s.viewing)?.name ?? null)

  if (!projectName) {
    return null
  }

  const sceneName = sceneDisplayName(scenePath)
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-sm">
      {experiment ? (
        <span className="flex min-w-0 items-center gap-1 font-medium text-accent">
          <FlaskConical size={13} strokeWidth={2} aria-hidden className="shrink-0" />
          <span className="truncate">{experiment}</span>
        </span>
      ) : <span className="truncate font-medium text-fg-muted">{projectName}</span>}
      {sceneName ? (
        <>
          <span className="text-fg-faint" aria-hidden>
            /
          </span>
          <span className="truncate text-fg-subtle" title={scenePath ?? undefined}>
            {sceneName}
          </span>
          <span className="app-no-drag flex w-3 shrink-0 items-center justify-center">
            {fileError ? (
              <Tooltip content="The scene file on disk is invalid. See the status bar." side="bottom">
                <span className="flex text-danger" role="img" aria-label="Scene file error">
                  <CircleAlert size={12} strokeWidth={2} />
                </span>
              </Tooltip>
            ) : dirty ? (
              <Tooltip content="Unsaved changes" side="bottom">
                <span className="size-1.5 rounded-full bg-fg-subtle" role="img" aria-label="Unsaved changes" />
              </Tooltip>
            ) : null}
          </span>
        </>
      ) : null}
    </div>
  )
}

const TOGGLES: { id: PanelId; command: CommandId; icon: LucideIcon; hiddenIcon: LucideIcon; label?: string }[] = [
  { id: 'hierarchy', command: 'panel.hierarchy', icon: PanelLeft, hiddenIcon: PanelLeftDashed },
  // The bottom dock holds the Assets and Console tabs; this button shows or hides the whole dock.
  { id: 'bottom', command: 'panel.bottom', icon: PanelBottom, hiddenIcon: PanelBottomDashed, label: 'Assets and Console' },
  { id: 'inspector', command: 'panel.inspector', icon: PanelRight, hiddenIcon: PanelRightDashed },
  { id: 'agent', command: 'panel.agent', icon: BotMessageSquare, hiddenIcon: MessageSquareDashed },
]

/** Quiet panel toggle: solid icon while the panel is shown, dashed and dimmed while hidden. */
function PanelToggle({ id, command, icon: ShownIcon, hiddenIcon: HiddenIcon, label: customLabel }: (typeof TOGGLES)[number]) {
  const visible = useEditorStore((s) => s.panels[id])
  const togglePanel = useEditorStore((s) => s.togglePanel)
  const label = customLabel ?? getCommand(command).label
  const Icon = visible ? ShownIcon : HiddenIcon
  return (
    <Tooltip
      content={visible ? `Hide ${label}` : `Show ${label}`}
      shortcut={customLabel ? undefined : shortcutOf(command)}
      side="bottom"
    >
      <button
        type="button"
        aria-label={label}
        aria-pressed={visible}
        onClick={() => togglePanel(id)}
        className={cn(
          'inline-flex size-7 items-center justify-center rounded-md transition-colors duration-100 ease-out',
          'hover:bg-hover hover:text-fg active:bg-active',
          visible ? 'text-fg-muted' : 'text-fg-faint',
        )}
      >
        <Icon size={16} strokeWidth={ICON_STROKE} aria-hidden />
      </button>
    </Tooltip>
  )
}

/**
 * Switches between the full-size screens (World, Plan, Controls...). Labels
 * show when the window is wide enough; icons and tooltips always do.
 */
function ScreenSwitcher() {
  const screen = useShellStore((s) => s.screen)
  const setScreen = useShellStore((s) => s.setScreen)
  return (
    <nav aria-label="Screens" className="flex h-7 items-center gap-0.5 rounded-md border border-line bg-raised p-0.5">
      {SCREENS.filter((spec) => spec.inSwitcher).map((spec) => {
        const active = screen === spec.id
        const Icon = spec.icon
        return (
          <Tooltip key={spec.id} content={spec.description} shortcut={spec.command && shortcutOf(spec.command)} side="bottom">
            <button
              type="button"
              aria-label={spec.label}
              aria-current={active ? 'page' : undefined}
              onClick={() => setScreen(spec.id)}
              className={cn(
                'inline-flex h-full items-center gap-1.5 rounded-sm px-1.5 text-sm transition-colors duration-100 ease-out min-[1280px]:px-2',
                active ? 'bg-active text-fg' : 'text-fg-subtle hover:text-fg',
              )}
            >
              <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className={active && spec.id !== 'world' ? 'text-accent' : undefined} />
              <span className="hidden min-[1280px]:inline">{spec.label}</span>
            </button>
          </Tooltip>
        )
      })}
    </nav>
  )
}

/**
 * The way in to everything: a search over every command, thing to add and
 * screen (Mod+K). The only always-visible addition of the simplicity pass;
 * it replaces hunting through menus for anyone who knows what they want.
 */
function FindButton() {
  const setOpen = useShellStore((s) => s.setPaletteOpen)
  return (
    <Tooltip content="Find anything: commands, things to add, screens" shortcut={shortcutOf('help.palette')} side="bottom">
      <button
        type="button"
        aria-label="Find anything"
        onClick={() => setOpen(true)}
        className={cn(
          'inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-raised pr-1.5 pl-2 text-sm text-fg-subtle',
          'transition-colors duration-100 ease-out hover:border-line-strong hover:text-fg',
        )}
      >
        <Search size={14} strokeWidth={ICON_STROKE} aria-hidden />
        <span className="hidden min-[1380px]:inline">Find</span>
        <kbd className="hidden font-sans text-2xs text-fg-faint tabular min-[1380px]:inline">{formatShortcut(shortcutOf('help.palette') ?? '')}</kbd>
      </button>
    </Tooltip>
  )
}

export function TitleBar() {
  const platform = useAppInfo((s) => s.platform)
  const editor = useProjectStore((s) => s.project !== null)
  const mac = platform === 'darwin'
  // An experiment in view: a line of its color under the title bar, so it is never taken for the game.
  const inExperiment = useExperiments((s) => s.viewing !== null)

  return (
    <header
      data-experiment-view={inExperiment || undefined}
      className={cn('app-drag relative flex h-(--titlebar-height) shrink-0 items-center border-b bg-panel select-none transition-[border-color,box-shadow] duration-200', inExperiment ? 'border-accent/70 shadow-[inset_0_-1px_0_var(--color-accent)]' : 'border-line')}
      style={mac ? { paddingLeft: TRAFFIC_LIGHTS_WIDTH } : { paddingRight: WINDOW_CONTROLS_WIDTH }}
    >
      <div className={cn('flex h-full shrink-0 items-center gap-1', mac ? 'pl-1' : 'pl-2.5')}>
        <div className="flex size-7 items-center justify-center" aria-hidden>
          <ProductMark size={17} />
        </div>
        <AppMenus editor={editor} />
        {editor ? <div className="ml-2 flex min-w-0 items-center"><ExperimentSwitch /></div> : null}
      </div>

      {/* Centered title; never overlaps the side groups because they are wider than its gutters. */}
      <div className="pointer-events-none absolute inset-y-0 left-1/2 flex max-w-[40%] -translate-x-1/2 items-center">
        <div className="pointer-events-auto min-w-0">
          <SceneTitle />
        </div>
      </div>

      <div className="ml-auto flex h-full shrink-0 items-center gap-0.5 pr-2">
        <div className="app-no-drag mr-1.5 flex items-center">
          <FindButton />
        </div>
        {editor ? (
          <div className="app-no-drag flex items-center gap-0.5">
            <ScreenSwitcher />
            <div className="mx-1 h-4 w-px bg-line" aria-hidden />
            {TOGGLES.map((toggle) => (
              <PanelToggle key={toggle.id} {...toggle} />
            ))}
          </div>
        ) : null}
        <ThrowAwayDialog />
      </div>
    </header>
  )
}
