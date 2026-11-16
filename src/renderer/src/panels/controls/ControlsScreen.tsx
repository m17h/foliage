/**
 * The Controls screen: what players press to play the game.
 *
 * It covers the scene editor (hierarchy, viewport, inspector) while open and
 * leaves the agent panel visible beside it, so "Ask AI" hand-offs and agent
 * edits to `controls.json` happen in view. Open it with the title-bar
 * button, View / Play menus, Mod+6, the status-bar controller hint, or from
 * an `action` parameter in a behavior card.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import {
  CircleAlert,
  FolderOpen,
  Gamepad2,
  Info,
  Keyboard,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
  Ellipsis,
} from 'lucide-react'
import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  ICON_STROKE,
  IconButton,
  Spinner,
} from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { CONTROLS_FILE, type ActionKind } from '@shared/controls'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { fileManagerName, useAppInfo } from '@/shell/platform'
import { shortcutOf } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { controlsStore, selectCanRedoControls, selectCanUndoControls, useControlsStore } from '@/store/controls'
import { ActionRow, revealAction } from './ActionRow'
import { AddActionDialog, ChangeIdDialog } from './dialogs'
import { startLiveInput } from './live'
import { bindingSources, findConflicts, type AnyBinding } from './model'
import { ControllerCard, KeyboardMouseCard, SettingsCard, useActiveLayout } from './SideCards'
import { useControlsUi } from './ui-store'
import './controls.css'

const AI_REQUESTS: { label: string; text: string }[] = [
  {
    label: 'Add controls for a racing game',
    text: 'Set up controls.json for a racing game: steering, throttle, brake, handbrake, look back and camera, with keyboard and controller bindings. Keep existing actions that still make sense.',
  },
  {
    label: 'Add controls for a platformer',
    text: 'Set up controls.json for a platformer: move, jump, dash, crouch, interact and pause, with keyboard and controller bindings. Keep existing actions that still make sense.',
  },
  {
    label: 'Add menu navigation controls',
    text: 'Add actions to controls.json for navigating menus: move between items, confirm, back and switch tabs, with keyboard and controller bindings.',
  },
  {
    label: 'Match the actions to my game code',
    text: 'Compare controls.json with the game code: add any action the code asks for that is missing (with sensible keyboard and controller bindings), and tell me about actions nothing uses.',
  },
  {
    label: 'Check my controls for problems',
    text: 'Review controls.json for problems: actions without a keyboard or controller binding, keys used by two actions by mistake, and unclear names or descriptions. Fix what is clearly wrong and tell me about the rest.',
  },
]

/**
 * The screen's content. The shell hosts it (`shell/CoverScreen.tsx`): it is
 * mounted while Controls is the screen in front, sized up to the agent
 * panel, and closed when the game starts or the project changes.
 */
export function ControlsScreen() {
  return <ControlsView />
}

function ControlsView() {
  const rootRef = useRef<HTMLDivElement>(null)
  const connected = useControlsStore((s) => s.connected)
  const loading = useControlsStore((s) => s.loading)
  const error = useControlsStore((s) => s.error)

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const stop = startLiveInput(root)
    root.focus({ preventScroll: true })
    const focus = shellStore.getState().screenFocus
    if (focus) revealAction(focus)
    return () => {
      stop()
      const ui = useControlsUi.getState()
      ui.setHover(null)
      ui.setListening(null)
    }
  }, [])

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="region"
      aria-label="Controls"
      className="ui-fade @container/controls flex h-full min-h-0 flex-col border-r border-line bg-panel outline-none"
    >
      <Header />
      {!connected ? (
        <EmptyState icon={Gamepad2} title="No project open" description="Open or create a project to set up what players press to play it." />
      ) : loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner label="Loading controls" />
        </div>
      ) : error ? (
        <ErrorState error={error} />
      ) : (
        <Body />
      )}
    </div>
  )
}

// --- header -------------------------------------------------------------------------

function Header() {
  const canUndo = useControlsStore(selectCanUndoControls)
  const canRedo = useControlsStore(selectCanRedoControls)
  const undoLabel = useControlsStore((s) => s.past.at(-1)?.label ?? null)
  const redoLabel = useControlsStore((s) => s.future.at(-1)?.label ?? null)
  const exists = useControlsStore((s) => s.exists)
  const connected = useControlsStore((s) => s.connected)
  const platform = useAppInfo((s) => s.platform)
  const [confirmReset, setConfirmReset] = useState(false)

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
      <Gamepad2 size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
      <h2 className="shrink-0 text-md font-semibold text-fg">Controls</h2>
        <HelpButton topic="place.controls" quiet={false} />
      <p className="hidden min-w-0 truncate text-sm text-fg-subtle @min-[760px]/controls:block">
        What players press to play your game
      </p>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <IconButton
          label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'}
          icon={Undo2}
          shortcut={shortcutOf('edit.undo')}
          disabled={!canUndo}
          onClick={() => controlsStore.getState().undo()}
        />
        <IconButton
          label={redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'}
          icon={Redo2}
          shortcut={shortcutOf('edit.redo')}
          disabled={!canRedo}
          onClick={() => controlsStore.getState().redo()}
        />
        <div className="mx-1.5 h-4 w-px bg-line" aria-hidden />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="accent" size="sm" icon={Sparkles} disabled={!connected}>
              Ask AI
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="min-w-64"
            // The request went to the agent composer: keep the focus there.
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <DropdownMenuLabel>The request opens in the AI panel for you to send</DropdownMenuLabel>
            {AI_REQUESTS.map((request) => (
              <DropdownMenuItem key={request.label} onSelect={() => draftAgentRequest(request.text)}>
                {request.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => draftAgentRequest('About the game controls (controls.json): ')}>
              Write my own request…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More" icon={Ellipsis} disabled={!connected} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuItem icon={RotateCcw} onSelect={() => setConfirmReset(true)}>
              Reset to defaults…
            </DropdownMenuItem>
            <DropdownMenuItem icon={FolderOpen} disabled={!exists} onSelect={() => void bridge.invoke('project:reveal', CONTROLS_FILE)}>
              Show {CONTROLS_FILE} in {fileManagerName(platform)}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="mx-1.5 h-4 w-px bg-line" aria-hidden />
        <IconButton
          label="Back to the world"
          icon={X}
          shortcut={shortcutOf('view.controls')}
          onClick={() => shellStore.getState().setScreen('world')}
        />
      </div>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Reset controls to the defaults?"
        description="Every action goes back to the standard set (move, look, jump, sprint, interact, primary and secondary action, pause) with their usual keys and buttons. You can undo this."
        confirmLabel="Reset"
        danger
        onConfirm={() => controlsStore.getState().reset()}
      />
    </header>
  )
}

// --- states ---------------------------------------------------------------------------

function ErrorState({ error }: { error: string }) {
  const platform = useAppInfo((s) => s.platform)
  const [confirmReset, setConfirmReset] = useState(false)
  return (
    <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto px-6 py-12">
      <div className="flex w-full max-w-120 flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[color-mix(in_srgb,var(--color-danger)_35%,var(--color-line))] bg-danger-soft text-danger">
            <CircleAlert size={16} strokeWidth={ICON_STROKE} aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-md font-semibold text-fg">{CONTROLS_FILE} has a problem</p>
            <p className="mt-1 text-sm text-fg-muted">
              The game uses the default controls until the file is fixed. Fix it yourself, ask the AI, or start over from the defaults.
              Changes to the file show up here as soon as it is saved.
            </p>
          </div>
        </div>
        <pre className="max-h-56 overflow-auto rounded-md border border-line bg-raised px-3 py-2.5 font-mono text-xs whitespace-pre-wrap break-words text-fg-muted selectable">
          {error}
        </pre>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="accent"
            icon={Sparkles}
            onClick={() => draftAgentRequest(`${CONTROLS_FILE} is invalid and the editor cannot load it:\n\n${error}\n\nFix the file so it matches the controls format, keeping the actions it defines.`)}
          >
            Fix with AI
          </Button>
          <Button icon={FolderOpen} onClick={() => void bridge.invoke('project:reveal', CONTROLS_FILE)}>
            Show in {fileManagerName(platform)}
          </Button>
          <Button variant="ghost" icon={RotateCcw} onClick={() => setConfirmReset(true)}>
            Reset to defaults…
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={`Replace ${CONTROLS_FILE} with the defaults?`}
        description="The broken file is overwritten with the default controls. You can undo this from the Controls screen."
        confirmLabel="Replace"
        danger
        onConfirm={() => controlsStore.getState().reset()}
      />
    </div>
  )
}

function Notice() {
  const exists = useControlsStore((s) => s.exists)
  const saveError = useControlsStore((s) => s.saveError)
  if (saveError) {
    return (
      <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-line bg-danger-soft px-4 py-1.5 text-xs text-danger">
        <CircleAlert size={12} strokeWidth={2} aria-hidden className="shrink-0" />
        <span className="min-w-0 truncate">
          Could not save {CONTROLS_FILE}: {saveError}
        </span>
      </div>
    )
  }
  if (exists) return null
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line bg-[color-mix(in_srgb,var(--color-info)_6%,var(--color-panel))] px-4 py-1.5 text-xs text-fg-muted">
      <Info size={12} strokeWidth={2} aria-hidden className="shrink-0 text-info" />
      <span className="min-w-0 truncate">
        Your game uses the default controls. Your first change saves them to <span className="font-mono">{CONTROLS_FILE}</span> in the project.
      </span>
    </div>
  )
}

// --- body -----------------------------------------------------------------------------

function Body() {
  const actions = useControlsStore((s) => s.doc.actions)
  const doc = useControlsStore((s) => s.doc)
  const layout = useActiveLayout()
  const selected = useControlsUi((s) => s.selected)
  const hover = useControlsUi((s) => s.hover)
  const conflicts = useMemo(() => findConflicts(doc), [doc])
  const [adding, setAdding] = useState(false)
  const [changingId, setChangingId] = useState<string | null>(null)

  const inputHover = hover?.type === 'input' ? hover.sources : null
  const highlight = useMemo(() => (inputHover ? new Set(inputHover) : null), [inputHover])
  const linkedIds = useMemo(() => {
    if (!inputHover) return null
    const ids = new Set<string>()
    for (const action of actions) {
      for (const binding of action.bindings) {
        if (bindingSources(action.kind, binding as AnyBinding).some((s) => inputHover.includes(s))) ids.add(action.id)
      }
    }
    return ids
  }, [inputHover, actions])

  const onAdded = useCallback((id: string, kind: ActionKind) => {
    revealAction(id)
    // Buttons: listen for the key right away ("press the key now").
    if (kind === 'button') requestAnimationFrame(() => useControlsUi.getState().setListening(`${id}:keyboard:add`))
  }, [])

  return (
    <>
      <Notice />
      {/* Wide: list and side column scroll separately. Narrow: one column, side cards below the list. */}
      <div className="flex min-h-0 flex-1 @max-[859px]/controls:flex-col @max-[859px]/controls:overflow-y-auto">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col @max-[859px]/controls:flex-none">
          <div role="table" aria-label="Actions" className="flex min-h-0 flex-1 flex-col overflow-y-auto @max-[859px]/controls:overflow-visible">
            <div
              role="row"
              className="controls-grid sticky top-0 z-10 h-8 shrink-0 items-center border-b border-line bg-panel text-2xs font-semibold tracking-wide text-fg-subtle uppercase select-none"
            >
              <div role="columnheader" className="pl-4">
                Action
              </div>
              <div role="columnheader" className="flex items-center gap-1.5">
                <Keyboard size={12} strokeWidth={ICON_STROKE} aria-hidden />
                Keyboard & mouse
              </div>
              <div role="columnheader" className="flex items-center gap-1.5">
                <Gamepad2 size={12} strokeWidth={ICON_STROKE} aria-hidden />
                Controller
              </div>
              <div role="columnheader" aria-label="Actions menu" />
            </div>
            <div role="rowgroup">
              {actions.map((action, index) => (
                <ActionRow
                  key={action.id}
                  action={action}
                  index={index}
                  count={actions.length}
                  conflicts={conflicts.get(action.id)}
                  layout={layout}
                  selected={selected === action.id}
                  highlight={highlight}
                  linked={linkedIds?.has(action.id) ?? false}
                  onChangeId={setChangingId}
                />
              ))}
            </div>
            {actions.length === 0 ? (
              <EmptyState
                icon={Gamepad2}
                title="No actions yet"
                description="Add what the player can do, like Jump or Move, then choose the keys and buttons for it."
                className="h-auto min-h-0 py-10"
              />
            ) : null}
            <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>
                Add action
              </Button>
              <p className="text-xs text-fg-subtle">
                Try it: hold keys or press controller buttons anywhere here and the actions they trigger light up.
              </p>
            </div>
          </div>
        </div>
        <aside
          aria-label="Controller and settings"
          className={cn(
            'flex w-[360px] shrink-0 flex-col overflow-y-auto border-l border-line @max-[1099px]/controls:w-[320px]',
            '@max-[859px]/controls:w-full @max-[859px]/controls:overflow-visible @max-[859px]/controls:border-t @max-[859px]/controls:border-l-0',
          )}
        >
          <ControllerCard />
          <KeyboardMouseCard />
          <SettingsCard />
        </aside>
      </div>
      <AddActionDialog open={adding} onOpenChange={setAdding} onAdded={onAdded} />
      <ChangeIdDialog actionId={changingId} onOpenChange={(open) => !open && setChangingId(null)} />
    </>
  )
}
