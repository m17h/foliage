/**
 * The layered-character editor screen (`character` in `shell/screens.tsx`):
 * build a character from parts and animate it, beside the agent panel so the
 * AI can work on the same character in view.
 *
 * Layout: header (name, rest pose / animate, Ask AI, undo, close); the parts
 * tree on the left; the stage in the middle with its toolbar; the timeline
 * under the stage while animating (a slim note in the rest pose); on the
 * right the game-size preview and the inspector (the selected part's values,
 * its setup, the animation's settings, motion checks, the character).
 * Narrow windows fold the parts tree, then the inspector, into overlays.
 *
 * Edits autosave through the rig store (sprites in the scene and a running
 * game update at once); undo and redo are the store's, per character.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { CircleAlert, Clapperboard, FolderOpen, Info, PersonStanding, Plus, Redo2, Shirt, Sparkles, TriangleAlert, Undo2, X } from 'lucide-react'
import { Button, EmptyState, ICON_STROKE, IconButton, SegmentedControl, Spinner, Tooltip, toast, Collapse } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { shortcutOf } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { useProjectStore } from '@/store/project'
import { rigsStore, useRigsStore } from '@/store/rig'
import { characterStore, useCharacter, type EditMode } from './character-store'
import { AskAiMenu } from './AskAiMenu'
import { changeSummary, useChangeFlash } from './hooks'
import { fixFileRequest } from './model/requests'
import { characterStem } from './model/paths'
import { SessionContext, useSessionValue, type Session } from './session'
import { usePlayback } from './Playback'
import { Stage } from './stage/Stage'
import { StageToolbar } from './stage/StageToolbar'
import { PartsPanel } from './parts/PartsPanel'
import { Inspector } from './inspector/Inspector'
import { Timeline, RestBar } from './timeline/Timeline'
import { openNewCharacterDialog } from './character-store'
import { SplitReviewBanner } from './SplitReview'
import { screenKeyDown } from './keyboard'
import { PlaceInSceneButton } from '@/shell/PlaceInScene'
import { GearView } from './gear/GearView'
import { useGear } from './gear/state'
import './character.css'

export function CharacterScreen() {
  const rootRef = useRef<HTMLDivElement>(null)
  const target = useCharacter((s) => s.target)
  const connected = useRigsStore((s) => s.connected)

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
    const focus = shellStore.getState().screenFocus
    const current = characterStore.getState().target
    if (focus && focus.toLowerCase().endsWith('.rig.json') && current?.path !== focus) characterStore.getState().open(focus)
  }, [])

  useEffect(() => {
    if (target && connected) void rigsStore.getState().open(target.path).catch(() => {})
  }, [target, connected])

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="region"
      aria-label={target ? `Character editor: ${characterStem(target.path)}` : 'Character editor'}
      className="@container/char flex h-full min-h-0 flex-col border-r border-line bg-panel outline-none"
      data-testid="character-screen"
    >
      {!connected ? (
        <>
          <PlainHeader />
          <EmptyState icon={PersonStanding} title="No project open" description="Open or create a project to build and animate layered characters." />
        </>
      ) : !target ? (
        <>
          <PlainHeader />
          <NoCharacter />
        </>
      ) : (
        <Loaded key={target.path} path={target.path} />
      )}
    </div>
  )
}

function PlainHeader() {
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
      <PersonStanding size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-success" />
      <h2 className="shrink-0 text-md font-semibold text-fg">Character</h2>
      <span className="flex-1" />
      <IconButton label="Back to the world" icon={X} onClick={() => shellStore.getState().setScreen('world')} />
    </header>
  )
}

function NoCharacter() {
  const files = useProjectStore((s) => s.files)
  const characters = useMemo(() => {
    const out: string[] = []
    const walk = (nodes: typeof files) => {
      for (const n of nodes ?? []) {
        if (n.kind === 'directory') walk(n.children ?? [])
        else if (n.path.toLowerCase().endsWith('.rig.json')) out.push(n.path)
      }
    }
    walk(files)
    return out.sort()
  }, [files])
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
      <EmptyState
        icon={PersonStanding}
        title="Build a character from parts"
        description="A layered character is drawn once as parts (head, arms, legs, a sword) and animated by posing them, so new animations need no redrawing."
        action={
          <Button variant="primary" size="sm" icon={Plus} onClick={() => openNewCharacterDialog()}>
            New layered character…
          </Button>
        }
      />
      {characters.length ? (
        <div className="flex w-72 flex-col gap-1">
          <p className="text-xs text-fg-subtle">Or open one of this project’s characters</p>
          {characters.slice(0, 8).map((path) => (
            <button key={path} type="button" onClick={() => characterStore.getState().open(path)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-fg-muted hover:bg-hover hover:text-fg">
              <PersonStanding size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-success" />
              <span className="truncate">{characterStem(path)}</span>
              <span className="ml-auto truncate text-xs text-fg-faint">{path.slice(0, path.lastIndexOf('/'))}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function Loaded({ path }: { path: string }) {
  const value = useSessionValue(path)
  const file = useRigsStore((s) => s.files[path])
  useChangeFlash(path)
  if (value === 'loading') {
    return (
      <>
        <Header s={null} path={path} />
        <div className="flex flex-1 items-center justify-center">
          <Spinner label="Opening the character" />
        </div>
      </>
    )
  }
  if (!value) {
    const error = file?.error ?? 'The file could not be read.'
    return (
      <>
        <Header s={null} path={path} />
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="flex max-w-md flex-col items-center gap-3 text-center">
            <TriangleAlert size={24} strokeWidth={1.5} aria-hidden className="text-warning" />
            <p className="text-md font-semibold text-fg">{error === 'file not found' || error === 'the file was removed' ? 'This character file is gone' : 'This character file cannot be read'}</p>
            <p className="text-sm whitespace-pre-wrap text-fg-muted selectable">{path}: {error}</p>
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="accent" icon={Sparkles} onClick={() => draftAgentRequest(fixFileRequest(path, error))}>
                Fix with AI
              </Button>
              <Button size="sm" variant="secondary" icon={FolderOpen} onClick={() => void bridge.invoke('project:reveal', path)}>
                Show the file
              </Button>
              <Button size="sm" variant="ghost" onClick={() => shellStore.getState().setScreen('world')}>
                Close
              </Button>
            </div>
          </div>
        </div>
      </>
    )
  }
  return (
    <SessionContext.Provider value={value}>
      <Editor s={value} />
    </SessionContext.Provider>
  )
}

function Editor({ s }: { s: Session }) {
  usePlayback()
  const hostRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1200)
  const gear = useGear((st) => st.on)
  const partsOpen = useCharacter((st) => st.partsOpen)
  const inspectorOpen = useCharacter((st) => st.inspectorOpen)
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    return () => observer.disconnect()
  }, [])
  const narrow = width < 980
  const tight = width < 860

  return (
    <div ref={hostRef} className="flex min-h-0 flex-1 flex-col" onKeyDown={(e: ReactKeyboardEvent) => (gear ? gearKeyDown(e) : screenKeyDown(e, s))}>
      <Header s={s} path={s.path} compact={tight} />
      <Banners s={s} />
      {gear ? <GearView key="gear" /> : null}
      <div className={cn('relative min-h-0 flex-1', gear ? 'hidden' : 'flex')}>
        <Collapse open={!narrow || partsOpen} axis="x" anchor="end" className={narrow ? 'absolute inset-y-0 left-0 z-20 shadow-dialog' : undefined}>
          <PartsPanel onClose={narrow ? () => characterStore.getState().set({ partsOpen: false }) : undefined} />
        </Collapse>
        <div className="flex min-w-0 flex-1 flex-col">
          <StageToolbar narrow={narrow} tight={tight} />
          <div className="relative flex min-h-0 flex-1">
            <Stage />
            <ModeChip s={s} />
          </div>
          {s.mode === 'animate' ? <Timeline /> : <RestBar />}
        </div>
        <Collapse open={!tight || inspectorOpen} axis="x" className={tight ? 'absolute inset-y-0 right-0 z-20 shadow-dialog' : undefined}>
          <Inspector onClose={tight ? () => characterStore.getState().set({ inspectorOpen: false }) : undefined} />
        </Collapse>
      </div>
    </div>
  )
}

/** Big, plain statement of what posing changes right now, over the stage. */
function ModeChip({ s }: { s: Session }) {
  const autoKey = useCharacter((st) => st.autoKey)
  const preview = useCharacter((st) => st.preview)
  if (preview) return null
  if (s.mode === 'rest') {
    return (
      <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning-soft px-2 py-1 text-xs text-warning" data-testid="mode-chip">
        <PersonStanding size={13} strokeWidth={2} aria-hidden />
        <span className="font-semibold">Rest pose</span>
        <span className="text-fg-muted">· changes move this part in every animation</span>
      </div>
    )
  }
  if (!s.anim) return null
  return (
    <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5 rounded-md border border-line bg-overlay/90 px-2 py-1 text-xs text-fg-muted" data-testid="mode-chip">
      <Clapperboard size={13} strokeWidth={2} aria-hidden className="text-accent-hover" />
      <span className="font-semibold text-fg">{s.target?.key ?? s.animation}</span>
      <span className="tabular">
        · frame {s.frame} of {s.anim.frames}
      </span>
      {autoKey ? (
        <span className="ml-1 flex items-center gap-1 text-danger">
          <span className="size-1.5 rounded-full bg-danger" aria-hidden />
          Auto-key
        </span>
      ) : (
        <span className="ml-1 text-fg-subtle">· Auto-key off</span>
      )}
    </div>
  )
}

function Header({ s, path, compact }: { s: Session | null; path: string; compact?: boolean }) {
  const mode = useCharacter((st) => st.mode)
  const gear = useGear((st) => st.on)
  const canUndo = useRigsStore((st) => !!st.files[path]?.past.length)
  const canRedo = useRigsStore((st) => !!st.files[path]?.future.length)
  const undoLabel = useRigsStore((st) => st.files[path]?.past.at(-1)?.label ?? null)
  const redoLabel = useRigsStore((st) => st.files[path]?.future.at(-1)?.label ?? null)
  const name = s?.doc.name?.trim() || characterStem(path)
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
      <PersonStanding size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-success" />
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="truncate text-md font-semibold text-fg">{name}</h2>
        <HelpButton topic="place.character" quiet={false} />
        <span className="hidden truncate text-xs text-fg-subtle @min-[1050px]/char:inline">{path}</span>
      </div>
      {s ? (
        <SegmentedControl<EditMode | 'gear'>
          className="ml-2 shrink-0"
          value={gear ? 'gear' : mode}
          onValueChange={(m) => {
            useGear.getState().setOn(m === 'gear')
            if (m !== 'gear') characterStore.getState().setMode(m)
            else characterStore.getState().set({ playing: false, playTick: null })
          }}
          aria-label="What dragging changes"
          options={[
            { value: 'rest', label: compact ? 'Rest' : 'Rest pose', icon: PersonStanding, tooltip: 'Build the character: place parts and joints. Changes show in every animation' },
            { value: 'animate', label: 'Animate', icon: Clapperboard, tooltip: 'Pose the character on frames of an animation' },
            { value: 'gear', label: 'Gear', icon: Shirt, tooltip: 'Try armor, clothes and weapons on: see them in every facing and animation, and fit them' },
          ]}
        />
      ) : null}
      <span className="flex-1" />
      {s?.file.saveError ? (
        <Tooltip content={s.file.saveError}>
          <span className="flex items-center gap-1 text-xs text-danger">
            <CircleAlert size={13} strokeWidth={2} aria-hidden /> Not saved
          </span>
        </Tooltip>
      ) : null}
      {s ? <PlaceInSceneButton path={path} /> : null}
      {s ? <AskAiMenu s={s} compact={compact} /> : null}
      <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      <IconButton label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'} icon={Undo2} shortcut={shortcutOf('edit.undo')} disabled={!canUndo} onClick={() => rigsStore.getState().undo(path)} />
      <IconButton label={redoLabel ? `Redo ${redoLabel}` : 'Nothing to redo'} icon={Redo2} shortcut={shortcutOf('edit.redo')} disabled={!canRedo} onClick={() => rigsStore.getState().redo(path)} />
      <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      <Tooltip content="Back to the world (your changes are saved as you go)" shortcut="Esc">
        <Button size="sm" variant="ghost" onClick={() => shellStore.getState().setScreen('world')}>
          Close
        </Button>
      </Tooltip>
    </header>
  )
}

function BannerRow({ tone, icon, children, actions, onDismiss, testId }: { tone: 'info' | 'warning' | 'accent' | 'danger'; icon: typeof Info; children: ReactNode; actions?: ReactNode; onDismiss?: () => void; testId?: string }) {
  const Icon = icon
  return (
    <div
      role="status"
      data-testid={testId}
      className={cn(
        'flex min-h-9 shrink-0 items-center gap-2 border-b border-line px-3 py-1.5 text-xs',
        tone === 'warning' ? 'bg-warning-soft text-warning' : tone === 'danger' ? 'bg-danger-soft text-danger' : tone === 'accent' ? 'char-flash-banner bg-accent-soft text-accent-hover' : 'bg-info-soft text-info',
      )}
    >
      <Icon size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1 text-fg-muted">{children}</span>
      {actions}
      {onDismiss ? <IconButton label="Dismiss" icon={X} onClick={onDismiss} /> : null}
    </div>
  )
}

function Banners({ s }: { s: Session }) {
  const flash = useCharacter((st) => (st.flash?.path === s.path ? st.flash : null))
  const preview = useCharacter((st) => st.preview)
  const review = useCharacter((st) => st.target?.review ?? null)
  const [warningsOpen, setWarningsOpen] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const warnings = [...s.file.warnings, ...s.assetWarnings]
  const warnKey = warnings.join('\n')
  return (
    <>
      {preview ? (
        <BannerRow
          tone="accent"
          icon={Sparkles}
          testId="preview-banner"
          actions={
            <>
              <Button size="sm" variant="ghost" onClick={() => characterStore.getState().set({ preview: null })}>
                Close preview
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  preview.apply()
                  characterStore.getState().set({ preview: null })
                }}
              >
                {preview.label}
              </Button>
            </>
          }
        >
          Previewing <b className="font-medium text-fg">{preview.name}</b> on this character. Nothing is changed until you apply it.
        </BannerRow>
      ) : null}
      {review ? <SplitReviewBanner s={s} image={review.image} /> : null}
      {flash ? (
        <BannerRow
          tone="accent"
          icon={Sparkles}
          testId="ai-change-banner"
          actions={
            rigsStore.getState().files[s.path]?.past.at(-1)?.label === flash.label ? (
              <Button size="sm" variant="ghost" onClick={() => rigsStore.getState().undo(s.path)}>
                Undo
              </Button>
            ) : null
          }
          onDismiss={() => characterStore.getState().set({ flash: null })}
        >
          {flash.source === 'ai' ? 'The AI changed ' : 'The file changed: '}
          <b className="font-medium text-fg">{changeSummary(flash)}</b>
          {flash.source === 'ai' ? '. It is one undo step.' : ', merged with your work.'}
        </BannerRow>
      ) : null}
      {warnings.length && dismissed !== warnKey ? (
        <BannerRow
          tone="warning"
          icon={TriangleAlert}
          testId="warnings-banner"
          actions={
            <>
              <Button size="sm" variant="ghost" onClick={() => setWarningsOpen((v) => !v)}>
                {warningsOpen ? 'Hide details' : 'Details'}
              </Button>
              <Button size="sm" variant="ghost" icon={Sparkles} onClick={() => draftAgentRequest(`Fix these problems in the layered character ${s.path} so it reads cleanly:\n${warnings.slice(0, 20).map((w) => `- ${w}`).join('\n')}`)}>
                Fix with AI
              </Button>
            </>
          }
          onDismiss={() => setDismissed(warnKey)}
        >
          {warnings.length === 1 ? 'One thing in this character was' : `${warnings.length} things in this character were`} repaired or could not be found when it was read.
          {warningsOpen ? (
            <ul className="mt-1 flex flex-col gap-0.5 text-fg-muted selectable">
              {warnings.slice(0, 12).map((w, i) => (
                <li key={i}>• {w}</li>
              ))}
            </ul>
          ) : null}
        </BannerRow>
      ) : null}
      {s.file.error && s.doc ? (
        <BannerRow tone="danger" icon={CircleAlert} actions={<Button size="sm" variant="ghost" icon={Sparkles} onClick={() => draftAgentRequest(fixFileRequest(s.path, s.file.error!))}>Fix with AI</Button>}>
          The file on disk cannot be read right now ({s.file.error}). You are seeing the last good version; edits wait until it is fixed.
        </BannerRow>
      ) : null}
    </>
  )
}

/** Keys in the Gear view: Escape goes back to the world; the view handles its own (arrows, Space). */
function gearKeyDown(event: ReactKeyboardEvent): void {
  if (event.defaultPrevented || event.key !== 'Escape') return
  const target = event.target as HTMLElement
  if (target.closest('input, textarea, [contenteditable=true]')) return
  event.preventDefault()
  shellStore.getState().setScreen('world')
}
