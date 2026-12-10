/**
 * The Pixel Studio: draw pixel art and animate it, with the AI in the panel
 * beside it drawing into the same document. Layout:
 *
 *   header      document, save state, Ask AI, undo / redo / history, close
 *   tools | options bar        | sidebar: real-size preview, colors,
 *         | canvas             |          checks, helpers, reference,
 *   timeline (layers x frames) |          scripts the AI saved
 *
 * Everything edits through the pixel store, so the AI's changes appear live
 * (highlighted briefly, with an "AI: ..." note and one-step undo) and the
 * user's edits are what the AI reads. Saves are automatic.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import {
  ArrowLeft,
  Brush,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  History,
  Info,
  Pipette,
  Redo2,
  Scissors,
  ShieldCheck,
  Sparkles,
  SquareDashed,
  TriangleAlert,
  Undo2,
  WandSparkles,
  X,
} from 'lucide-react'
import {
  Badge,
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Spinner,
  Tooltip,
  isMac,
  motionRef,
  Collapse,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { projectFileUrl } from '@/lib/project-files'
import { handOff as draftAgentRequest } from './handoff'
import { takePendingFindings } from './pending-findings'
import { shellStore } from '@/shell/shell-store'
import { PlaceInSceneButton } from '@/shell/PlaceInScene'
import { resolveDocRelative } from '@shared/pixel/compose'
import { flushPixelSaves, openPixelDoc, pixelView, setPixelView, usePixelStore } from '@/store/pixel'
import { usePixelScopes } from '@/store/pixel-scope'
import { useAgentStore } from '@/store/agent'
import { activeFrame, activeLayerId, userUndo, userRedo } from './actions'
import { NOTE_MS, useAiActivity, watchExternalChanges } from './ai-activity'
import { ChecksPanel } from './ChecksPanel'
import { mergedValues, valueAt } from './composite'
import {
  addFrame,
  addLayer,
  clearSelection,
  copySelection,
  flipSelection,
  invertSelection,
  pasteClip,
  rotateSelection,
  selectAll,
  stepFrame,
} from './edit-commands'
import { HelpersPanel } from './HelpersPanel'
import { currentTarget, useDocField, useDocUi, usePixelView } from './hooks'
import { PalettePanel } from './PalettePanel'
import { PolishDialog } from './PolishDialog'
import { AnimateDialog } from './AnimateDialog'
import { PixelCanvas, type PixelCanvasHandle } from './PixelCanvas'
import { PreviewPanel } from './PreviewPanel'
import { dropReferences, ReferencePanel } from './ReferencePanel'
import { activeReference, addReferenceImage, saveImageToProject, useReferenceImage } from './references'
import { askAboutText, describeTarget, quickRequestText, requestScope, type QuickRequest } from './requests'
import { ScriptsPanel } from './ScriptsPanel'
import { StudioContext, type StudioContextValue } from './studio-context'
import { useStudio, type StudioReturn, type ToolId } from './studio-store'
import { Timeline } from './Timeline'
import { ToolOptions } from './ToolOptions'
import { ToolRail } from './ToolRail'
import { combineSelection, wandSelection } from './selection'
import { isFileManagerDrag } from '../assets/import'
import './pixel.css'

const TOOL_KEYS: Record<string, ToolId> = { b: 'pencil', e: 'eraser', l: 'line', u: 'rect', g: 'fill', i: 'picker', m: 'select', q: 'lasso', w: 'wand', v: 'move', s: 'shade', d: 'dither' }

/** Leaves the studio: to the screen that opened it, else the world, after pending saves are written. */
export async function leaveStudio(returnTo: StudioReturn | undefined): Promise<void> {
  await flushPixelSaves().catch(() => undefined)
  if (returnTo) shellStore.getState().setScreen(returnTo.screen, returnTo.focus ?? null)
  else shellStore.getState().setScreen('world')
}

export function PixelStudio({ path, returnTo }: { path: string; returnTo?: StudioReturn }) {
  const canvas = useRef<PixelCanvasHandle | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const [findings, setFindingsState] = useState<[number, number][]>([])
  const [usage, setUsage] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [hover, setHover] = useState<{ x: number; y: number; value: number } | null>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const file = usePixelStore((s) => s.files[path])
  const loaded = !!file?.doc
  const error = file?.error ?? loadError
  const references = useDocField(path, (d) => d.references) ?? []
  const frame = usePixelStore((s) => s.views[path]?.frame ?? 0)
  const refView = useStudio((s) => s.view.reference)
  const reference = useReferenceImage(path, activeReference(references, frame))

  // Open the document (once) and watch for changes made by the AI.
  useEffect(() => {
    let live = true
    openPixelDoc(path)
      .then((doc) => {
        if (!live) return
        // Start on a layer that can be drawn on, and pick view guides from the document's style notes.
        if (!pixelView(path).layer) setPixelView(path, { layer: activeLayerId(path, doc) })
        if (/View isometric/i.test(doc.notes)) useStudio.getState().patchView({ guides: 'iso' })
        else if (/View topdown/i.test(doc.notes)) useStudio.getState().patchView({ guides: 'topdown' })
      })
      .catch((err) => live && setLoadError(err instanceof Error ? err.message : String(err)))
    const stop = watchExternalChanges(path)
    return () => {
      live = false
      stop()
    }
  }, [path])

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
    requestAnimationFrame(() => canvas.current?.focus())
  }, [loaded])

  const notify = useCallback((text: string) => {
    setNotice(text)
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(null), 3500)
  }, [])
  const setFindings = useCallback((points: [number, number][]) => setFindingsState(points), [])
  // Pixels a flow left to check on this document (e.g. the doubtful pixels of a recovered sprite).
  useEffect(() => {
    if (!loaded) return
    const points = takePendingFindings(path)
    if (points) setFindingsState(points)
  }, [path, loaded])

  const context: StudioContextValue = { path, canvas, notify, setFindings, usage, setUsage, reference }

  // Pasting an image from the clipboard adds it as a reference; pixels copied in the studio paste as pixels.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!rootRef.current?.contains(document.activeElement) || (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement)) return
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'))
      const blob = item?.getAsFile()
      if (!blob) return
      e.preventDefault()
      void blob.arrayBuffer().then(async (buffer) => {
        const saved = await saveImageToProject(path, `pasted-${Date.now().toString(36)}.png`, new Uint8Array(buffer))
        if (saved && (await addReferenceImage(path, saved))) notify('Added the pasted picture as a reference.')
      })
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [path, notify])

  const close = () => void leaveStudio(returnTo)

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    const target = event.target as HTMLElement
    const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable
    if (typing) return
    const mod = isMac ? event.metaKey : event.ctrlKey
    const key = event.key.toLowerCase()
    const studio = useStudio.getState()
    const handled = () => event.preventDefault()
    if (mod) {
      if (key === 'z') {
        handled()
        if (event.shiftKey) userRedo(path)
        else userUndo(path)
      } else if (key === 'y') {
        handled()
        userRedo(path)
      } else if (key === 'a') {
        handled()
        selectAll(path)
      } else if (key === 'd') {
        handled()
        setPixelView(path, { selection: null })
      } else if (key === 'i' && event.shiftKey) {
        handled()
        invertSelection(path)
      } else if (key === 'c') {
        if (copySelection(path)) handled()
      } else if (key === 'x') {
        if (copySelection(path, true)) handled()
      } else if (key === 'v') {
        if (pasteClip(path)) handled()
      } else if (key === "'") {
        handled()
        studio.patchView({ grid: !studio.view.grid })
      }
      return
    }
    if (event.altKey) {
      if (key === 'n') {
        handled()
        addFrame(path, false)
      } else if (key === 'd') {
        handled()
        addFrame(path, true)
      }
      return
    }
    if (event.shiftKey) {
      if (key === 'u') {
        handled()
        studio.setTool('ellipse')
      } else if (key === 'h') {
        handled()
        flipSelection(path, 'x')
      } else if (key === 'v') {
        handled()
        flipSelection(path, 'y')
      } else if (key === 'r') {
        handled()
        rotateSelection(path, 90)
      } else if (key === 'n') {
        handled()
        addLayer(path)
      }
      return
    }
    if (TOOL_KEYS[key]) {
      handled()
      studio.setTool(TOOL_KEYS[key]!)
    } else if (key === 'x') {
      handled()
      studio.patchDoc(path, (u) => ({ primary: u.secondary, secondary: u.primary }))
    } else if (key === '[' || key === ']') {
      handled()
      studio.patchSettings({ size: Math.max(1, Math.min(64, studio.settings.size + (key === ']' ? 1 : -1))) })
    } else if (key === ',' || key === '.') {
      handled()
      stepFrame(path, key === ',' ? -1 : 1)
    } else if (key === 'enter') {
      handled()
      studio.patchDoc(path, (u) => ({ playing: !u.playing }))
    } else if (key === 'o') {
      handled()
      studio.patchView({ onion: !studio.view.onion })
    } else if (key === '+' || key === '=') {
      handled()
      canvas.current?.zoomBy(1)
    } else if (key === '-') {
      handled()
      canvas.current?.zoomBy(-1)
    } else if (key === '0') {
      handled()
      canvas.current?.fit()
    } else if (key === '1') {
      handled()
      canvas.current?.actualSize()
    } else if (key === 'delete' || key === 'backspace') {
      if (pixelView(path).selection) {
        handled()
        clearSelection(path)
      }
    } else if (key === 'escape' && !document.querySelector('[data-radix-popper-content-wrapper]')) {
      handled()
      if (useStudio.getState().docs[path]?.playing) studio.patchDoc(path, { playing: false })
      else if (findings.length) setFindingsState([])
      else if (pixelView(path).selection) setPixelView(path, { selection: null })
      else close()
    }
  }

  const header = <Header path={path} returnTo={returnTo} onClose={close} />

  if (!loaded) {
    return (
      <div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} className="@container flex h-full flex-col bg-panel outline-none">
        {header}
        <div className="flex flex-1 items-center justify-center p-8">
          {error ? (
            <div className="flex max-w-md flex-col items-center gap-3 text-center">
              <TriangleAlert size={24} strokeWidth={1.5} aria-hidden className="text-warning" />
              <p className="text-md font-semibold text-fg">{path.split('/').pop()} can’t be opened</p>
              <p className="selectable text-sm whitespace-pre-wrap text-fg-muted">{error}</p>
              <p className="text-xs text-fg-subtle">Nothing was changed. The AI can usually repair the file.</p>
              <div className="flex gap-2 pt-1">
                <Button size="sm" variant="accent" icon={WandSparkles} onClick={() => draftAgentRequest(`The pixel art document ${path} can’t be opened: ${error.split('\n')[0]}. Please repair it so it opens again, keeping its art.`)}>
                  Fix with AI
                </Button>
                <Button size="sm" variant="secondary" onClick={close}>
                  {returnTo ? `Back to ${returnTo.label}` : 'Close'}
                </Button>
              </div>
            </div>
          ) : (
            <Spinner size={16} label="Opening the picture" />
          )}
        </div>
      </div>
    )
  }

  const pickHere = (secondary: boolean) => {
    const doc = usePixelStore.getState().files[path]?.doc
    if (!doc || !menuAt) return
    const v = valueAt(doc, activeFrame(path, doc), menuAt.x, menuAt.y)
    useStudio.getState().patchDoc(path, secondary ? { secondary: v } : { primary: v })
  }

  return (
    <StudioContext.Provider value={context}>
      <div
        ref={rootRef}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="@container flex h-full min-h-0 flex-col bg-panel outline-none"
        onDragOver={(e) => {
          if (isFileManagerDrag(e.dataTransfer)) e.preventDefault()
        }}
        onDrop={(e) => {
          if (!isFileManagerDrag(e.dataTransfer)) return
          e.preventDefault()
          void dropReferences(path, e.dataTransfer)
        }}
      >
        {header}
        <FileBanner path={path} />
        <PolishDialog />
        <AnimateDialog />
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1">
              <ToolRail path={path} />
              <div className="flex min-w-0 flex-1 flex-col">
                <ToolOptions path={path} />
                <div className="relative flex min-h-0 flex-1">
                  <ContextMenu onOpenChange={(open) => !open && setMenuAt(null)}>
                    <ContextMenuTrigger asChild>
                      <div className="flex min-h-0 min-w-0 flex-1">
                        <PixelCanvas ref={canvas} path={path} reference={reference?.draw ?? null} findings={findings} usage={usage} onNotice={notify} onHover={setHover} onContextMenu={setMenuAt} />
                      </div>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-60">
                      <ContextMenuItem icon={WandSparkles} onSelect={() => {
                        const t = currentTarget(path)
                        if (t) draftAgentRequest(askAboutText(t), requestScope(t))
                      }}>
                        {pixelView(path).selection ? 'Ask AI about the selected area…' : 'Ask AI about this picture…'}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem icon={Pipette} disabled={!menuAt} onSelect={() => pickHere(false)}>
                        Use this pixel’s color
                      </ContextMenuItem>
                      <ContextMenuItem icon={SquareDashed} disabled={!menuAt} onSelect={() => {
                        const doc = usePixelStore.getState().files[path]?.doc
                        if (!doc || !menuAt) return
                        setPixelView(path, { selection: combineSelection(null, wandSelection(mergedValues(doc, activeFrame(path, doc)), doc.width, doc.height, menuAt.x, menuAt.y, true), 'replace') })
                      }}>
                        Select this area of color
                      </ContextMenuItem>
                      <ContextMenuItem icon={X} disabled={!pixelView(path).selection} onSelect={() => setPixelView(path, { selection: null })}>
                        Deselect
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem icon={Copy} shortcut="Mod+C" onSelect={() => copySelection(path)}>
                        Copy
                      </ContextMenuItem>
                      <ContextMenuItem icon={Scissors} shortcut="Mod+X" onSelect={() => copySelection(path, true)}>
                        Cut
                      </ContextMenuItem>
                      <ContextMenuItem icon={ClipboardPaste} shortcut="Mod+V" onSelect={() => pasteClip(path)}>
                        Paste
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                  <Collapse open={refView === 'beside' && !!reference} axis="x" className="max-w-[34%]">
                    {reference ? <ReferenceBeside src={reference} /> : null}
                  </Collapse>
                  <CanvasStatus path={path} hover={hover} />
                  <AiNote path={path} />
                  <LeftAloneNote path={path} />
                  {notice ? (
                    <div role="status" ref={motionRef} data-motion="drop" className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-md border border-line-strong bg-overlay px-3 py-1.5 text-xs text-fg shadow-popover">
                      {notice}
                    </div>
                  ) : null}
                  <EmptyHint path={path} />
                </div>
              </div>
            </div>
            <Timeline path={path} />
          </div>
          <aside aria-label="Pixel art tools" className="relative z-10 flex w-[300px] shrink-0 flex-col border-l border-line bg-panel @max-[1180px]:w-[264px] @max-[860px]:w-[236px] [--field-label-width:76px]">
            <PreviewPanel path={path} />
            <div className="min-h-0 flex-1 overflow-y-auto">
              <PalettePanel path={path} />
              <ChecksPanel path={path} />
              <HelpersPanel path={path} />
              <ReferencePanel path={path} />
              <ScriptsPanel path={path} />
            </div>
          </aside>
        </div>
      </div>
    </StudioContext.Provider>
  )
}

function Header({ path, returnTo, onClose }: { path: string; returnTo?: StudioReturn; onClose: () => void }) {
  const file = usePixelStore((s) => s.files[path])
  const size = useDocField(path, (d) => `${d.width} × ${d.height}`)
  const frames = useDocField(path, (d) => d.frames.length) ?? 1
  const past = file?.past ?? []
  const future = file?.future ?? []
  const name = path.split('/').pop()!
  const references = useDocField(path, (d) => d.references.length) ?? 0
  const status: ReactNode = !file?.doc ? null : file.saveError ? (
    <Tooltip content={file.saveError}>
      <Badge variant="danger" size="sm" dot>Not saved</Badge>
    </Tooltip>
  ) : file.exportError ? (
    <Tooltip content={`The sprite sheet couldn’t be updated: ${file.exportError}`}>
      <Badge variant="warning" size="sm" dot>Sheet not updated</Badge>
    </Tooltip>
  ) : file.dirty ? (
    <span className="flex items-center gap-1 text-xs text-fg-subtle">
      <Spinner size={10} label="Saving" /> Saving
    </span>
  ) : (
    <Tooltip content="Saved automatically. The sprite sheet the game uses is updated too.">
      <span className="flex items-center gap-1 text-xs text-fg-subtle">
        <Check size={12} strokeWidth={2} aria-hidden className="text-success" /> Saved
      </span>
    </Tooltip>
  )

  // What the scene uses: the exported sprite sheet (or image), written when the picture saves.
  const exp = file?.doc?.export
  const placePath = exp ? (exp.enabled && exp.sheet ? resolveDocRelative(path, exp.sheet) : resolveDocRelative(path, exp.image)) : null
  const ask = (kind: QuickRequest | 'about') => {
    const target = currentTarget(path)
    if (!target) return
    const doc = usePixelStore.getState().files[path]?.doc
    draftAgentRequest(kind === 'about' ? askAboutText(target) : quickRequestText(kind, target, { reference: doc?.references[doc.references.length - 1]?.image ?? null }), requestScope(target))
  }
  const view = usePixelView(path)
  const ui = useDocUi(path)
  const what = view.selection ? 'the selected area' : ui.frames.length > 1 ? 'the selected frames' : frames > 1 ? 'this frame' : 'this picture'

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
      {returnTo ? (
        <Tooltip content={`Save and go back to ${returnTo.label}`} shortcut="Esc">
          <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onClose}>
            Back to {returnTo.label}
          </Button>
        </Tooltip>
      ) : null}
      <Brush size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-success" />
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="truncate text-md font-semibold text-fg">{name.replace(/\.pixel\.json$/i, '')}</h2>
        <HelpButton topic="place.pixel" quiet={false} />
        {size ? <span className="shrink-0 text-xs text-fg-subtle tabular">{size}</span> : null}
        <span className="hidden truncate text-xs text-fg-faint @min-[1000px]:inline">{path}</span>
      </div>
      {status}
      <span className="flex-1" />
      <AiWorking />
      {returnTo?.noPlace ? null : <PlaceInSceneButton path={placePath} before={() => flushPixelSaves()} disabled={!file?.doc} />}
      <DropdownMenu>
        <Tooltip content="Ask the AI for help with this picture (fills the chat, you send it)">
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="accent" icon={WandSparkles} trailingIcon={ChevronDown} disabled={!file?.doc}>
              Ask AI
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="end" className="min-w-64">
          <DropdownMenuItem icon={WandSparkles} onSelect={() => ask('about')}>
            Ask about {what}…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => ask('animate')}>Animate this</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => ask('variations')}>Make variations</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => ask('clean-up')}>Polish it (clean up, outline, shade)</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => ask('fix-checks')}>Fix what the checks found</DropdownMenuItem>
          <DropdownMenuItem disabled={!references} onSelect={() => ask('redraw-reference')}>
            Redraw from the reference
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      <IconButton label={past.length ? `Undo ${past[past.length - 1]!.label}` : 'Undo'} shortcut="Mod+Z" icon={Undo2} disabled={!past.length} onClick={() => userUndo(path)} />
      <IconButton label={future.length ? `Redo ${future[future.length - 1]!.label}` : 'Redo'} shortcut="Mod+Shift+Z" icon={Redo2} disabled={!future.length} onClick={() => userRedo(path)} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="History: go back to an earlier step" icon={History} disabled={!past.length} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-96 min-w-64 overflow-y-auto">
          <DropdownMenuLabel>Go back to before…</DropdownMenuLabel>
          {past
            .slice(-25)
            .reverse()
            .map((entry, i) => (
              <DropdownMenuItem key={past.length - i} icon={entry.source === 'ai' ? Sparkles : entry.source === 'file' ? Info : undefined} inset={entry.source === 'user'} onSelect={() => {
                for (let k = 0; k <= i; k++) userUndo(path)
              }}>
                <span className={cn(entry.source !== 'user' && 'text-accent-hover')}>{entry.label}</span>
              </DropdownMenuItem>
            ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      <Tooltip content={returnTo ? `Go back to ${returnTo.label}` : 'Close and go back to the world (saved automatically)'} shortcut="Esc">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </Tooltip>
    </header>
  )
}

/** "The AI is working" while an agent turn runs. */
function AiWorking() {
  const running = useAgentStore((s) => s.threads.some((t) => t.running))
  if (!running) return null
  return (
    <span className="flex items-center gap-1.5 text-xs text-accent-hover" role="status">
      <Spinner size={10} label="The AI is working" />
      <span className="hidden @min-[1000px]:inline">AI is working</span>
    </span>
  )
}

/**
 * "Kept as you asked: frame 0 is outside the request" when Claude tried to change something protected
 * (the request's limit, an approval, a lock) and it was left alone; quiet, for a few seconds.
 */
function LeftAloneNote({ path }: { path: string }) {
  const refused = usePixelScopes((s) => s.refused)
  const [now, setNow] = useState(() => Date.now())
  const recent = refused.filter((r) => r.path === path && now - r.at < NOTE_MS)
  const last = refused.filter((r) => r.path === path).at(-1)
  useEffect(() => {
    if (!last) return
    setNow(Date.now())
    const t = setTimeout(() => setNow(Date.now()), NOTE_MS + 50)
    return () => clearTimeout(t)
  }, [last])
  if (!recent.length) return null
  const text = recent[recent.length - 1]!.text.split(';')[0]!.replace(/\.$/, '')
  return (
    <div role="status" ref={motionRef} data-motion="rise" data-testid="pixel-left-alone" className="absolute bottom-12 left-3 z-10 flex max-w-[28rem] items-center gap-2 rounded-md border border-line bg-overlay py-1.5 pr-2.5 pl-2.5 text-xs shadow-popover">
      <ShieldCheck size={13} strokeWidth={1.75} aria-hidden className="shrink-0 text-success" />
      <span className="min-w-0 text-fg-muted">
        <span className="text-fg">Kept as you asked:</span> {text}{recent.length > 1 ? <span className="text-fg-subtle"> (and {recent.length - 1} more)</span> : null}
      </span>
    </div>
  )
}

/** "AI: outline · Undo" after a change the AI made, for a few seconds. */
function AiNote({ path }: { path: string }) {
  const note = useAiActivity((s) => s.note)
  const dismiss = useAiActivity((s) => s.dismiss)
  const depth = usePixelStore((s) => s.files[path]?.past.length ?? 0)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => {
      dismiss()
      tick((n) => n + 1)
    }, NOTE_MS)
    return () => clearTimeout(t)
  }, [note, dismiss])
  if (!note) return null
  const canUndo = depth === note.depth && depth > 0
  return (
    <div role="status" ref={motionRef} data-motion="rise" className="absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-md border border-accent-line bg-overlay py-1 pr-1 pl-2.5 text-xs shadow-popover">
      <Sparkles size={13} strokeWidth={1.75} aria-hidden className="text-accent-hover" />
      <span className="max-w-72 truncate text-fg">
        {/^Changes (by the AI|from the file)$/.test(note.label) ? (note.source === 'ai' ? 'The AI changed the picture' : 'The file changed on disk') : `${note.source === 'ai' ? 'AI' : 'From the file'}: ${note.label}`}
        {note.structure ? <span className="text-fg-subtle"> · layers or frames changed</span> : null}
      </span>
      {canUndo ? (
        <Button size="sm" variant="ghost" onClick={() => {
          userUndo(path)
          dismiss()
        }}>
          Undo
        </Button>
      ) : null}
      <IconButton label="Dismiss" icon={X} onClick={dismiss} />
    </div>
  )
}

function CanvasStatus({ path, hover }: { path: string; hover: { x: number; y: number; value: number } | null }) {
  const palette = useDocField(path, (d) => d.palette)
  const view = usePixelView(path)
  const sel = useDocField(path, (d) => d.width)
  let selection = ''
  if (view.selection && sel) {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1
    for (let i = 0; i < view.selection.length; i++) {
      if (!view.selection[i]) continue
      const x = i % sel
      const y = (i - x) / sel
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    }
    if (x1 >= 0) selection = `selection ${x1 - x0 + 1} × ${y1 - y0 + 1} at ${x0}, ${y0}`
  }
  if (!hover && !selection) return null
  const color = hover?.value ? palette?.[hover.value - 1] : null
  return (
    <div className="pointer-events-none absolute right-3 bottom-3 z-10 flex items-center gap-2 rounded-sm bg-black/55 px-1.5 text-2xs leading-5 text-fg-muted tabular">
      {hover ? <span>{hover.x}, {hover.y}</span> : null}
      {color ? <span>{color.name}</span> : null}
      {selection ? <span>{selection}</span> : null}
    </div>
  )
}

function EmptyHint({ path }: { path: string }) {
  const empty = usePixelStore((s) => {
    const d = s.files[path]?.doc
    return !!d && Object.values(d.cels).every((list) => list.every((c) => !c))
  })
  if (!empty) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-14 z-10 flex justify-center">
      <div ref={motionRef} data-motion="rise" className="pointer-events-auto flex max-w-md flex-col items-center gap-2 rounded-lg border border-line bg-overlay/95 px-4 py-3 text-center shadow-popover">
        <p className="text-sm font-medium text-fg">An empty canvas</p>
        <p className="text-xs text-fg-muted">Pick a color on the right and draw with the pencil (B), or let the AI make a first version you can change.</p>
        <Button
          size="sm"
          variant="accent"
          icon={WandSparkles}
          onClick={() => {
            const t = currentTarget(path)
            if (t) draftAgentRequest(`Draw ${describeTarget({ ...t, area: null, layer: null })}: `)
          }}
        >
          Ask AI to draw it…
        </Button>
      </div>
    </div>
  )
}

function ReferenceBeside({ src }: { src: { path: string } }) {
  return (
    <div className="flex w-80 max-w-full min-w-40 flex-col border-l border-line bg-app">
      <p className="truncate px-2 py-1 text-2xs text-fg-subtle">Reference · {src.path.split('/').pop()}</p>
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        <img src={projectFileUrl(src.path)} alt="Reference" className="max-h-full max-w-full object-contain" />
      </div>
    </div>
  )
}

/** Notes about the file: repairs made while reading it, the AI and the user changing the same frame, disk problems. */
function FileBanner({ path }: { path: string }) {
  const warnings = usePixelStore((s) => s.files[path]?.warnings ?? NONE)
  const conflicts = usePixelStore((s) => s.files[path]?.conflicts ?? NONE)
  const [dismissed, setDismissed] = useState<string>('')
  const text = conflicts.length
    ? `You and someone else (likely the AI) changed the same ${conflicts.length === 1 ? 'frame' : 'frames'} at once (${conflicts.slice(0, 3).join(', ')}). Your version was kept; Undo shows theirs.`
    : warnings[0] ?? ''
  return (
    <Collapse open={!!text && text !== dismissed}>
    <div role="status" className="flex min-h-9 shrink-0 items-center gap-2 border-b border-line bg-warning-soft px-3 py-1.5 text-xs text-warning">
      <TriangleAlert size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1 text-fg-muted">{text}{warnings.length > 1 && !conflicts.length ? ` (and ${warnings.length - 1} more)` : ''}</span>
      <IconButton label="Dismiss" icon={X} onClick={() => setDismissed(text)} />
    </div>
    </Collapse>
  )
}

const NONE: string[] = []
