/**
 * The Plan screen: boards of cards and arrows that hold the game's plan and
 * memory, shared with the AI. Hosted by the shell (`shell/CoverScreen.tsx`)
 * beside the agent panel.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import {
  BookOpen,
  Check,
  ChevronDown,
  CircleAlert,
  FolderOpen,
  Info,
  LayoutGrid,
  ListChecks,
  Map as MapIcon,
  PanelRight,
  Pencil,
  Plus,
  Redo2,
  ScanSearch,
  Sparkles,
  Swords,
  Trash,
  Undo2,
  Waypoints,
  Wrench,
  X,
} from 'lucide-react'
import { BOARD_STATUSES, STATUS_INFO, statusCounts, titleFromBoardPath, type BoardDoc } from '@shared/board'
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DropdownMenu,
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
  EmptyState,
  ICON_STROKE,
  IconButton,
  Input,
  Kbd,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchInput,
  Spinner,
  Tooltip,
  toast,
  Collapse,
  motionRef,
} from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { shortcutOf } from '@/shell/commands'
import { fileManagerName, useAppInfo } from '@/shell/platform'
import { shellStore } from '@/shell/shell-store'
import { boardsStore, selectCanRedoBoard, selectCanUndoBoard, sortedBoardPaths, useBoardsStore } from '@/store/boards'
import {
  arrange,
  buildWithAi,
  createEmptyBoard,
  createStarterBoard,
  fixWithAi,
  mapOutWithAi,
  newBoardWithAi,
  reviewWithAi,
} from './actions'
import { BoardCanvas } from './BoardCanvas'
import { DetailPanel } from './DetailPanel'
import { getBoardCanvasHandle } from './handle'
import { STATUS_ICONS, STATUS_TEXT } from './status'
import { STARTERS, type StarterId } from './templates'
import './board.css'

const STARTER_ICONS: Record<StarterId, typeof BookOpen> = { story: BookOpen, quest: Swords, systems: ListChecks }

export function BoardScreen() {
  const rootRef = useRef<HTMLDivElement>(null)
  const connected = useBoardsStore((s) => s.connected)
  const activePath = useBoardsStore((s) => s.activePath)
  const file = useBoardsStore((s) => (s.activePath ? s.files[s.activePath] : undefined))
  const hasBoards = useBoardsStore((s) => Object.keys(s.files).length > 0)
  // Wide: the details sit beside the canvas (open by default). Narrow: they float over it when asked for.
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [narrowDetailsOpen, setNarrowDetailsOpen] = useState(false)
  const [narrow, setNarrow] = useState(false)

  useEffect(() => {
    boardsStore.setState({ viewOpen: true })
    const focus = shellStore.getState().screenFocus
    rootRef.current?.focus({ preventScroll: true })
    if (focus) {
      const target = boardsStore.getState().files[focus] ? focus : null
      if (target) boardsStore.getState().setActive(target)
    }
    return () => boardsStore.setState({ viewOpen: false, editing: null })
  }, [])

  useEffect(() => {
    const element = rootRef.current
    if (!element) return
    const observer = new ResizeObserver(() => setNarrow(element.clientWidth < 900))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const doc = file?.doc ?? null
  const readOnly = !!file?.error
  const showDetails = (narrow ? narrowDetailsOpen : detailsOpen) && !!doc
  const toggleDetails = () => (narrow ? setNarrowDetailsOpen((v) => !v) : setDetailsOpen((v) => !v))
  const closeDetails = () => (narrow ? setNarrowDetailsOpen(false) : setDetailsOpen(false))

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="region"
      aria-label="Plan"
      className="board-root @container/plan flex h-full min-h-0 flex-col border-r border-line bg-panel outline-none"
    >
      <Header doc={doc} path={activePath} readOnly={readOnly} detailsOpen={showDetails} onToggleDetails={toggleDetails} narrow={narrow} />
      {!connected ? (
        <EmptyState icon={Waypoints} title="No project open" description="Open or create a project to plan your game on boards." />
      ) : !hasBoards ? (
        <NoBoards />
      ) : !file || (!file.loaded && !file.doc) ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner label="Loading board" />
        </div>
      ) : !doc ? (
        <BrokenBoard path={file.path} error={file.error ?? 'The board could not be read.'} />
      ) : (
        <div className="relative flex min-h-0 flex-1">
          <div className="@container/canvas relative min-w-0 flex-1">
            <BoardCanvas key={file.path} path={file.path} doc={doc} readOnly={readOnly} />
            <Banners path={file.path} error={file.error} warnings={file.warnings} saveError={file.saveError} />
            {doc.cards.length === 0 && !readOnly ? <EmptyBoard /> : null}
            <Legend doc={doc} />
            <EditHint />
          </div>
          <Collapse open={showDetails} axis="x" className={narrow ? 'absolute inset-y-0 right-0 z-20 shadow-dialog' : undefined}>
            <DetailPanel path={file.path} doc={doc} readOnly={readOnly} onClose={closeDetails} />
          </Collapse>
        </div>
      )}
    </div>
  )
}

// --- header ---------------------------------------------------------------------------------

function Header({
  doc,
  path,
  readOnly,
  detailsOpen,
  onToggleDetails,
  narrow,
}: {
  doc: BoardDoc | null
  path: string | null
  readOnly: boolean
  detailsOpen: boolean
  onToggleDetails(): void
  narrow: boolean
}) {
  const canUndo = useBoardsStore(selectCanUndoBoard)
  const canRedo = useBoardsStore(selectCanRedoBoard)
  const undoLabel = useBoardsStore((s) => (s.activePath ? (s.files[s.activePath]?.past.at(-1)?.label ?? null) : null))
  const redoLabel = useBoardsStore((s) => (s.activePath ? (s.files[s.activePath]?.future.at(-1)?.label ?? null) : null))
  const query = useBoardsStore((s) => s.query)
  const selectionCount = useBoardsStore((s) => s.selection.length)
  const connected = useBoardsStore((s) => s.connected)

  const findNext = () => {
    const state = boardsStore.getState()
    const q = state.query.trim().toLowerCase()
    if (!doc || !q) return
    const hits = doc.cards.filter((c) => `${c.title}\n${c.text}\n${c.kind ?? ''}\n${c.id}`.toLowerCase().includes(q)).map((c) => c.id)
    if (!hits.length) {
      toast.info(`No card matches “${state.query.trim()}”`, { id: 'board-find' })
      return
    }
    const current = state.selection.length === 1 ? hits.indexOf(state.selection[0]!) : -1
    const next = hits[(current + 1) % hits.length]!
    state.select([next])
    getBoardCanvasHandle()?.frame([next], { animate: true, maxZoom: 1 })
  }

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
      <Waypoints size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
      <h2 className="shrink-0 text-md font-semibold text-fg">Plan</h2>
        <HelpButton topic="place.plan" quiet={false} />
      {connected ? <BoardPicker doc={doc} path={path} /> : null}
      <div className="ml-auto flex min-w-0 shrink items-center gap-0.5">
        {doc ? (
          <div className="mr-1 hidden w-40 @min-[680px]/plan:block @min-[1000px]/plan:w-52">
            <SearchInput
              value={query}
              onValueChange={(value) => boardsStore.getState().setQuery(value)}
              placeholder="Find a card"
              aria-label="Find a card"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  findNext()
                }
              }}
            />
          </div>
        ) : null}
        <IconButton
          label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'}
          icon={Undo2}
          shortcut={shortcutOf('edit.undo')}
          disabled={!canUndo}
          onClick={() => boardsStore.getState().undo()}
        />
        <IconButton
          label={redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'}
          icon={Redo2}
          shortcut={shortcutOf('edit.redo')}
          disabled={!canRedo}
          onClick={() => boardsStore.getState().redo()}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Arrange the board" icon={LayoutGrid} disabled={!doc || readOnly || !doc.cards.length} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-60">
            <DropdownMenuLabel>Tidy up: every card in a clean flow</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={doc?.layout.direction ?? 'right'} onValueChange={(value) => arrange(value as 'right' | 'down')}>
              <DropdownMenuRadioItem value="right">Arrange left to right</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="down">Arrange top to bottom</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="mx-1.5 h-4 w-px bg-line" aria-hidden />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="accent" size="sm" icon={Sparkles} trailingIcon={ChevronDown} disabled={!connected || readOnly}>
              {narrow ? 'AI' : 'Ask AI'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-64">
            <DropdownMenuLabel>The request opens in the AI panel for you to send</DropdownMenuLabel>
            <DropdownMenuItem icon={Wrench} disabled={!doc || !selectionCount} onSelect={() => buildWithAi()}>
              {selectionCount > 1 ? `Build the ${selectionCount} selected cards` : 'Build the selected card'}
            </DropdownMenuItem>
            <DropdownMenuItem icon={Wrench} disabled={!doc || !doc.cards.length} onSelect={() => buildWithAi([])}>
              Build everything that’s ready
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={MapIcon} disabled={!doc} onSelect={() => mapOutWithAi()}>
              {selectionCount ? 'Map out what comes next' : 'Map out an idea on this board'}
            </DropdownMenuItem>
            <DropdownMenuItem icon={Plus} onSelect={newBoardWithAi}>
              Map out an idea on a new board
            </DropdownMenuItem>
            <DropdownMenuItem icon={ScanSearch} disabled={!doc || !doc.cards.length} onSelect={reviewWithAi}>
              Review this board
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {doc ? (
          <IconButton label={detailsOpen ? 'Hide details' : 'Show details'} icon={PanelRight} pressed={detailsOpen} onClick={onToggleDetails} />
        ) : null}
        <div className="mx-1.5 h-4 w-px bg-line" aria-hidden />
        <IconButton label="Back to the world" icon={X} shortcut={shortcutOf('view.plan')} onClick={() => shellStore.getState().setScreen('world')} />
      </div>
    </header>
  )
}

function BoardPicker({ doc, path }: { doc: BoardDoc | null; path: string | null }) {
  const files = useBoardsStore((s) => s.files)
  const platform = useAppInfo((s) => s.platform)
  const paths = useMemo(() => sortedBoardPaths(files), [files])
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [name, setName] = useState('')
  const title = doc?.title ?? (path ? titleFromBoardPath(path) : 'No boards yet')

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="ml-1 flex h-7 min-w-0 max-w-72 items-center gap-1.5 rounded-md px-2 text-sm text-fg-muted transition-colors duration-100 hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg"
            aria-label={`Board: ${title}. Switch, create or rename boards.`}
          >
            <span className="truncate">{title}</span>
            <ChevronDown size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-72">
          {paths.length ? (
            <>
              <DropdownMenuLabel>Boards in this project</DropdownMenuLabel>
              {paths.map((p) => {
                const f = files[p]!
                const counts = f.doc ? statusCounts(f.doc) : null
                return (
                  <DropdownMenuItem key={p} onSelect={() => boardsStore.getState().setActive(p)}>
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="flex w-3.5 shrink-0 justify-center">{p === path ? <Check size={14} strokeWidth={2} aria-hidden /> : null}</span>
                      <span className="min-w-0 flex-1 truncate">{f.doc?.title ?? p}</span>
                      {f.error ? (
                        <CircleAlert size={13} strokeWidth={2} aria-label="Has a problem" className="shrink-0 text-danger" />
                      ) : counts ? (
                        <span className="shrink-0 text-xs text-fg-subtle tabular">
                          {counts.built}/{f.doc!.cards.length} built
                        </span>
                      ) : null}
                    </span>
                  </DropdownMenuItem>
                )
              })}
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger icon={Plus}>New board</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-56">
              <DropdownMenuItem onSelect={() => createEmptyBoard()}>Empty board</DropdownMenuItem>
              <DropdownMenuSeparator />
              {STARTERS.map((starter) => (
                <DropdownMenuItem key={starter.id} icon={STARTER_ICONS[starter.id]} onSelect={() => createStarterBoard(starter.id)}>
                  {starter.title}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={Sparkles} onSelect={newBoardWithAi}>
                Ask AI to map out my idea…
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {path && doc ? (
            <>
              <DropdownMenuItem
                icon={Pencil}
                onSelect={() => {
                  setName(doc.title)
                  setRenaming(true)
                }}
              >
                Rename board…
              </DropdownMenuItem>
              <DropdownMenuItem icon={FolderOpen} onSelect={() => void bridge.invoke('project:reveal', path)}>
                Show file in {fileManagerName(platform)}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={Trash} danger onSelect={() => setDeleting(true)}>
                Delete board…
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent
          title="Rename board"
          size="sm"
          footer={
            <>
              <Button variant="ghost" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={!name.trim()}
                onClick={() => {
                  if (path && name.trim()) {
                    try {
                      boardsStore.getState().commit(path, 'Rename board', (d) => ({ ...d, title: name.trim() }))
                    } catch {
                      /* refused */
                    }
                  }
                  setRenaming(false)
                }}
              >
                Rename
              </Button>
            </>
          }
        >
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (path && name.trim()) boardsStore.getState().commit(path, 'Rename board', (d) => ({ ...d, title: name.trim() }))
              setRenaming(false)
            }}
          >
            <Input autoFocus size="lg" value={name} maxLength={200} onChange={(event) => setName(event.target.value)} aria-label="Board name" />
            <p className="mt-2 text-xs text-fg-subtle">The file keeps its name ({path}), so links to it keep working.</p>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete “${doc?.title ?? 'this board'}”?`}
        description={`The file ${path ?? ''} moves to the ${platform === 'darwin' ? 'Trash' : 'Recycle Bin'}, where you can still get it back.`}
        confirmLabel="Delete board"
        danger
        onConfirm={async () => {
          if (!path) return
          const ok = await boardsStore.getState().deleteBoard(path)
          if (!ok) toast.error('The board could not be deleted', { description: boardsStore.getState().files[path]?.saveError ?? undefined })
        }}
      />
    </>
  )
}

// --- states -----------------------------------------------------------------------------------

function StarterButtons({ compact }: { compact?: boolean }) {
  return (
    <div className={cn('grid gap-2', compact ? 'grid-cols-3' : 'grid-cols-1 sm:grid-cols-3')}>
      {STARTERS.map((starter) => {
        const Icon = STARTER_ICONS[starter.id]
        return (
          <button
            key={starter.id}
            type="button"
            onClick={() => createStarterBoard(starter.id)}
            className="flex flex-col items-start gap-1.5 rounded-lg border border-line bg-raised p-3 text-left transition-colors duration-100 hover:border-line-strong hover:bg-hover"
          >
            <Icon size={16} strokeWidth={ICON_STROKE} aria-hidden className="text-fg-subtle" />
            <span className="text-sm font-medium text-fg">{starter.title}</span>
            <span className="text-xs text-fg-subtle">{starter.description}</span>
          </button>
        )
      })}
    </div>
  )
}

function NoBoards() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-8">
      <div className="flex w-full max-w-xl flex-col items-center gap-5 text-center">
        <div className="flex size-11 items-center justify-center rounded-xl border border-line bg-raised text-fg-subtle">
          <Waypoints size={20} strokeWidth={ICON_STROKE} aria-hidden />
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className="text-lg font-semibold text-fg">Plan your game on a board</h3>
          <p className="text-sm text-fg-subtle">
            Put each idea on a card, connect them in order and branch where the story or a quest can go different ways. The AI reads your
            boards, builds the cards you pick and marks what it made.
          </p>
        </div>
        <div className="w-full">
          <StarterButtons />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="accent" icon={Sparkles} onClick={newBoardWithAi}>
            Ask AI to map out my idea
          </Button>
          <Button variant="ghost" icon={Plus} onClick={() => createEmptyBoard()}>
            Empty board
          </Button>
        </div>
      </div>
    </div>
  )
}

function EmptyBoard() {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6" data-board-overlay>
      <div ref={motionRef} data-motion="rise" className="pointer-events-auto flex w-full max-w-lg flex-col items-center gap-4 rounded-xl border border-line bg-panel/95 p-6 text-center shadow-popover">
        <div className="flex flex-col gap-1">
          <h3 className="text-md font-semibold text-fg">This board is empty</h3>
          <p className="text-sm text-fg-subtle">
            Double-click anywhere to add a card, then press <Kbd keys="Enter" /> for the next one. You can also paste a numbered list.
          </p>
        </div>
        <Button variant="accent" icon={Sparkles} onClick={() => mapOutWithAi([])}>
          Ask AI to map out my idea
        </Button>
        <div className="flex w-full flex-col gap-2">
          <p className="text-xs text-fg-faint">Or start from an example (as a new board)</p>
          <StarterButtons compact />
        </div>
      </div>
    </div>
  )
}

function BrokenBoard({ path, error }: { path: string; error: string }) {
  return (
    <EmptyState
      icon={CircleAlert}
      title="This board file can’t be read"
      description={`${path}: ${error}`}
      action={
        <Button variant="accent" size="sm" icon={Sparkles} onClick={() => fixWithAi(path, error)}>
          Ask AI to fix it
        </Button>
      }
    />
  )
}

function Banners({ path, error, warnings, saveError }: { path: string; error: string | null; warnings: string[]; saveError: string | null }) {
  const [hiddenWarnings, setHiddenWarnings] = useState<string[] | null>(null)
  const showWarnings = warnings.length > 0 && hiddenWarnings !== warnings
  if (!error && !saveError && !showWarnings) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-center gap-2 p-3" data-board-overlay>
      {error ? (
        <div role="alert" className="pointer-events-auto flex max-w-2xl items-center gap-2 rounded-lg border border-danger/40 bg-overlay px-3 py-2 shadow-popover">
          <CircleAlert size={16} strokeWidth={2} aria-hidden className="shrink-0 text-danger" />
          <p className="min-w-0 flex-1 text-sm text-fg-muted">
            <span className="text-fg">The board file has a problem, so editing is paused.</span> {error}
          </p>
          <Button variant="accent" size="sm" icon={Sparkles} onClick={() => fixWithAi(path, error)}>
            Ask AI to fix it
          </Button>
        </div>
      ) : null}
      {saveError ? (
        <div role="alert" className="pointer-events-auto flex max-w-2xl items-center gap-2 rounded-lg border border-danger/40 bg-overlay px-3 py-2 shadow-popover">
          <CircleAlert size={16} strokeWidth={2} aria-hidden className="shrink-0 text-danger" />
          <p className="min-w-0 flex-1 text-sm text-fg-muted">Your last change could not be saved: {saveError}</p>
        </div>
      ) : null}
      {showWarnings && !error ? (
        <div ref={motionRef} data-motion="drop" className="pointer-events-auto flex max-w-2xl items-center gap-2 rounded-lg border border-line bg-overlay px-3 py-1.5 shadow-popover">
          <Info size={14} strokeWidth={2} aria-hidden className="shrink-0 text-info" />
          <p className="text-xs text-fg-muted">
            {warnings.length === 1 ? 'One thing in this file was' : `${warnings.length} things in this file were`} repaired when it was read.
          </p>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm">
                Details
              </Button>
            </PopoverTrigger>
            <PopoverContent padded className="w-96">
              <ul className="flex max-h-64 list-disc flex-col gap-1 overflow-auto pl-4 text-xs text-fg-muted">
                {warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-fg-subtle">The board is shown repaired; the file is updated the next time you change something.</p>
            </PopoverContent>
          </Popover>
          <IconButton label="Dismiss" icon={X} size="sm" variant="ghost" onClick={() => setHiddenWarnings(warnings)} />
        </div>
      ) : null}
    </div>
  )
}

/** Status legend that doubles as a filter. */
function Legend({ doc }: { doc: BoardDoc }) {
  const filter = useBoardsStore((s) => s.statusFilter)
  const counts = statusCounts(doc)
  if (!doc.cards.length) return null
  return (
    <div
      ref={motionRef} data-motion="fade" className="absolute bottom-3 left-3 z-10 flex items-center gap-0.5 rounded-lg border border-line bg-panel/95 p-0.5 shadow-popover"
      role="group"
      aria-label="Show cards by status"
      data-board-overlay
    >
      {BOARD_STATUSES.map((status) => {
        const Icon = STATUS_ICONS[status]
        const on = filter.includes(status)
        return (
          <Tooltip key={status} content={`${STATUS_INFO[status].description} Click to show only these.`}>
            <button
              type="button"
              aria-pressed={on}
              onClick={() => boardsStore.getState().setStatusFilter(on ? filter.filter((s) => s !== status) : [...filter, status])}
              className={cn(
                'flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs transition-colors duration-100',
                on ? 'bg-active text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
                !counts[status] && !on && 'opacity-50',
              )}
            >
              <Icon size={12} strokeWidth={2} aria-hidden className={STATUS_TEXT[status]} />
              <span className="hidden whitespace-nowrap @min-[620px]/canvas:inline">{STATUS_INFO[status].label}</span>
              <span className="text-fg-subtle tabular">{counts[status]}</span>
            </button>
          </Tooltip>
        )
      })}
      {filter.length ? (
        <IconButton label="Show all cards" icon={X} size="sm" variant="ghost" onClick={() => boardsStore.getState().setStatusFilter([])} />
      ) : null}
    </div>
  )
}

function EditHint() {
  const editing = useBoardsStore((s) => s.editing)
  if (editing?.field !== 'title') return null
  return (
    <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2" data-board-overlay>
      <div ref={motionRef} data-motion="drop" className="flex items-center gap-3 rounded-lg border border-line bg-overlay px-3 py-1.5 text-xs text-fg-muted shadow-popover">
        <span className="flex items-center gap-1.5">
          <Kbd keys="Enter" /> next card
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd keys="Tab" /> another way from the card before
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd keys="Esc" /> done
        </span>
      </div>
    </div>
  )
}
