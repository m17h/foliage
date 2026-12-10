/**
 * Sprite sheet editor: cuts an image into frames, sets how it sits in the
 * world and builds animations, saving `<name>.sprite.json` next to the image
 * (validated through `@shared/sprite`). Undo / redo cover every edit. When
 * the image or the sheet changes on disk (an agent regenerating the art),
 * the editor reloads; unsaved edits are never replaced without asking.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import {
  Anchor,
  CircleAlert,
  GalleryThumbnails,
  Image as ImageIcon,
  Info,
  Maximize,
  MousePointer2,
  Plus,
  Redo2,
  Repeat,
  Save,
  Trash,
  TriangleAlert,
  Undo2,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { isSpriteSheetPath, sheetFrames } from '@shared/sprite'
import type { SpriteSheet } from '@shared/sprite'
import {
  Badge,
  Button,
  Checkbox,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  Spinner,
  Tooltip,
  isMac,
  toast,
  Collapse,
} from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { projectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { getFileIndex } from '../../assets/file-index'
import { assignSpriteImage } from '../assign'
import { emptyFrames, suggestGrids } from '../sheet-analysis'
import type { AlphaMask, Rect } from '../sheet-analysis'
import { fitView, moveRect, nextZoom, zoomAt } from '../sheet-geometry'
import type { View } from '../sheet-geometry'
import * as H from '../history'
import type { HistoryState } from '../history'
import {
  addAnimation,
  addListFrame,
  basename,
  draftOf,
  gridShape,
  framesMode,
  listFrames,
  moveItem,
  newSheet,
  normalizePath,
  patchAnimation,
  relativeFrom,
  removeAt,
  removeListFrames,
  renameAnimation,
  resolveFrom,
  resolveRefs,
  sameDraft,
  sheetPathForImage,
  sheetProblems,
  sheetText,
  updateListFrame,
} from '../sheet-model'
import type { SheetDraft } from '../sheet-model'
import { fileVersion, loadAlphaMask, loadImage, readSheet, useFileVersion } from '../sprite-assets'
import type { LoadedImage } from '../sprite-assets'
import { AnimationPreview } from './AnimationPreview'
import { AnimationStrip } from './AnimationStrip'
import type { EditorApi } from './editor-api'
import { SheetCanvas } from './SheetCanvas'
import type { CanvasTool } from './SheetCanvas'
import { AnimationsPanel, FramesPanel, LookPanel, RenameInput, refsFor } from './SidebarPanels'

type Banner = { tone: 'info' | 'warning' | 'success'; text: string; actions?: { label: string; run: () => void; primary?: boolean }[] } | null

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; title: string; detail: string; sheetPath?: string; imagePath?: string }
  | { status: 'ready'; sheetPath: string; imagePath: string }

export interface SheetEditorHandle {
  dirty: boolean
  save(): Promise<boolean>
  canUndo: boolean
  canRedo: boolean
  undo(): void
  redo(): void
}

/** Ref-backed history so edits can read the result synchronously (e.g. the name of a new animation). */
function useHistory() {
  const ref = useRef<HistoryState<SheetDraft> | null>(null)
  const [, setTick] = useState(0)
  const set = useCallback((next: HistoryState<SheetDraft>) => {
    if (next === ref.current) return
    ref.current = next
    setTick((t) => t + 1)
  }, [])
  return [ref, set] as const
}

export function SheetEditor({
  path,
  entityIds,
  onClose,
  handleRef,
}: {
  path: string
  entityIds?: readonly string[]
  onClose: () => void
  handleRef: { current: SheetEditorHandle | null }
}) {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [historyRef, setHistory] = useHistory()
  const [image, setImage] = useState<LoadedImage | null>(null)
  const [mask, setMask] = useState<AlphaMask | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [banner, setBanner] = useState<Banner>(null)
  const [activeAnimation, setActiveAnimation] = useState<string | null>(null)
  const [selection, setSelection] = useState<number[]>([])
  const [recording, setRecording] = useState(false)
  const [tool, setTool] = useState<CanvasTool>('frames')
  const [view, setView] = useState<View | null>(null)
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const [stripSelected, setStripSelected] = useState<number | null>(null)
  const [hoverInfo, setHoverInfo] = useState<{ x: number; y: number; frame: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedNewSheet, setSavedNewSheet] = useState(false)
  /** File text as last read from or written to disk; changes that match it are our own. */
  const knownText = useRef<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const history = historyRef.current
  const draft = history?.present ?? null
  const sheetPath = loaded.status === 'ready' ? loaded.sheetPath : null
  const imagePath = loaded.status === 'ready' ? loaded.imagePath : null

  // --- loading -----------------------------------------------------------------------
  useEffect(() => {
    let live = true
    void (async () => {
      const normalized = normalizePath(path)
      let sheet: SpriteSheet | null = null
      let sheetFile: string
      let imageFile: string
      if (isSpriteSheetPath(normalized)) {
        const read = await readSheet(normalized)
        if (!live) return
        if (!read.ok) {
          setLoaded(
            read.missing
              ? { status: 'error', title: `${basename(normalized)} was not found`, detail: 'It may have been moved, renamed or deleted.', sheetPath: normalized }
              : { status: 'error', title: `${basename(normalized)} can’t be read`, detail: read.error, sheetPath: normalized },
          )
          return
        }
        sheet = read.sheet
        knownText.current = read.text
        sheetFile = normalized
        imageFile = resolveFrom(normalized, read.sheet.image)
      } else {
        imageFile = normalized
        const index = getFileIndex(projectStore.getState().files)
        const taken = new Set(index.byPath.keys())
        const existing = sheetPathForImage(normalized)
        if (taken.has(existing)) {
          const read = await readSheet(existing)
          if (!live) return
          if (read.ok && resolveFrom(existing, read.sheet.image) === normalized) {
            sheet = read.sheet
            knownText.current = read.text
            setBanner({ tone: 'info', text: `This image already has a sprite sheet, ${basename(existing)}. It is open now.` })
          }
        }
        sheetFile = sheet ? existing : sheetPathForImage(normalized, taken)
      }
      let img: LoadedImage
      try {
        img = await loadImage(imageFile, fileVersion(imageFile))
      } catch {
        if (!live) return
        setLoaded({
          status: 'error',
          title: `The image ${basename(imageFile)} was not found`,
          detail: sheet ? `${basename(sheetFile)} uses ${imageFile}, which doesn’t exist. Move the image back, or ask the AI to fix the sheet.` : 'It may have been moved, renamed or deleted.',
          sheetPath: sheetFile,
          imagePath: imageFile,
        })
        return
      }
      const m = await loadAlphaMask(imageFile, fileVersion(imageFile)).catch(() => null)
      if (!live) return
      let created = false
      if (!sheet) {
        const best = suggestGrids(img.width, img.height, m)[0]
        sheet = newSheet(relativeFrom(sheetFile, imageFile), img.width, img.height, best?.basis === 'gutters' ? best : null)
        created = true
      }
      setImage(img)
      setMask(m)
      setIsNew(created)
      const initial = H.createHistory(draftOf(sheet))
      setHistory(initial)
      setLoaded({ status: 'ready', sheetPath: sheetFile, imagePath: imageFile })
      if (created && sheet.frames)
        setBanner({ tone: 'success', text: `Cut into ${sheetFrames(sheet, img.width, img.height).length} frames from the empty space between the drawings. Check the grid, then save.` })
    })()
    return () => {
      live = false
    }
  }, [path, setHistory])

  // --- edits --------------------------------------------------------------------------------
  const edit = useCallback(
    (label: string, update: (d: SheetDraft) => SheetDraft) => {
      const h = historyRef.current
      if (!h) return
      setHistory(H.commit(h, update(h.present), label, sameDraft))
    },
    [historyRef, setHistory],
  )
  const begin = useCallback(() => {
    if (historyRef.current) setHistory(H.beginGesture(historyRef.current))
  }, [historyRef, setHistory])
  const live = useCallback(
    (update: (d: SheetDraft) => SheetDraft) => {
      const h = historyRef.current
      if (!h) return
      setHistory(h.gestureBase !== null ? H.updateGesture(h, update(h.present)) : H.commit(h, update(h.present), 'Edit', sameDraft))
    },
    [historyRef, setHistory],
  )
  const end = useCallback(
    (label: string) => {
      if (historyRef.current) setHistory(H.endGesture(historyRef.current, label, sameDraft))
    },
    [historyRef, setHistory],
  )
  const undo = () => {
    if (!historyRef.current) return
    setHistory(H.undo(historyRef.current))
    setSelection([])
    setStripSelected(null)
  }
  const redo = () => {
    if (!historyRef.current) return
    setHistory(H.redo(historyRef.current))
    setSelection([])
    setStripSelected(null)
  }

  const dirty = !!history && (isNew || H.isDirty(history, sameDraft))

  // --- derived ---------------------------------------------------------------------------------
  const frames = useMemo(() => (draft && image ? sheetFrames(draft.sheet, image.width, image.height) : []), [draft, image])
  const empty = useMemo(() => (mask ? emptyFrames(mask, frames) : null), [mask, frames])
  const shape = draft && image ? gridShape(draft.sheet, image.width, image.height) : { columns: 0, rows: 0 }
  const problems = useMemo(() => (draft && image ? sheetProblems(draft.sheet, image.width, image.height) : []), [draft, image])
  const errors = problems.filter((p) => p.level === 'error')
  const clip = draft && activeAnimation ? draft.sheet.animations[activeAnimation] : undefined
  const sequence = clip && draft ? resolveRefs(draft.sheet, clip.frames, frames.length) : []
  const mode = draft ? framesMode(draft.sheet) : 'whole'

  // A renamed / deleted animation (undo, disk reload) clears the active one.
  useEffect(() => {
    if (activeAnimation && draft && !draft.sheet.animations[activeAnimation]) {
      setActiveAnimation(null)
      setRecording(false)
    }
  }, [draft, activeAnimation])
  useEffect(() => setSelection((s) => (s.some((i) => i >= frames.length) ? s.filter((i) => i < frames.length) : s)), [frames.length])

  // --- saving ----------------------------------------------------------------------------------
  const save = useCallback(async (): Promise<boolean> => {
    const h = historyRef.current
    if (!h || !sheetPath || !image) return false
    const current = h.present
    const blocking = sheetProblems(current.sheet, image.width, image.height).filter((p) => p.level === 'error')
    if (blocking.length) {
      toast.error('Fix this before saving', { description: blocking[0]!.message })
      return false
    }
    let text: string
    try {
      text = sheetText(current.sheet)
    } catch (err) {
      toast.error('The sheet is not valid', { description: String(err) })
      return false
    }
    setSaving(true)
    knownText.current = text
    try {
      const result = await bridge.invoke('project:writeFile', sheetPath, text)
      if (!result.ok) {
        toast.error(`Could not save ${basename(sheetPath)}`, { description: result.error })
        return false
      }
    } finally {
      setSaving(false)
    }
    if (historyRef.current) setHistory(H.markSaved(historyRef.current, current))
    // Saving settles earlier notices (and any disk conflict: this version is now the file).
    setBanner(null)
    if (isNew) {
      setIsNew(false)
      setSavedNewSheet(true)
    }
    void projectStore.getState().refreshFiles()
    return true
  }, [historyRef, setHistory, sheetPath, image, isNew])

  useEffect(() => {
    handleRef.current = { dirty, save, canUndo: !!history?.past.length, canRedo: !!history?.future.length, undo, redo }
  })

  // Objects that still show the plain image after a new sheet was saved, and could use the sheet instead.
  const doc = useSceneStore((s) => s.doc)
  const sceneSelection = useSceneStore((s) => s.selection)
  const candidates = useMemo(() => {
    if (!doc || !imagePath || !sheetPath) return []
    const wanted = new Set([...(entityIds ?? []), ...sceneSelection])
    return doc.entities.filter((e) => wanted.has(e.id) && e.components.sprite && normalizePath(e.components.sprite.image) === imagePath)
  }, [doc, imagePath, sheetPath, entityIds, sceneSelection])
  const selectedOthers = useMemo(() => {
    if (!doc || !sheetPath) return []
    const set = new Set(sceneSelection)
    return doc.entities.filter((e) => set.has(e.id) && normalizePath(e.components.sprite?.image ?? '') !== sheetPath)
  }, [doc, sheetPath, sceneSelection])

  // --- disk changes ----------------------------------------------------------------------------------
  const imageVersion = useFileVersion(imagePath)
  const sheetVersion = useFileVersion(sheetPath)
  const firstImageVersion = useRef<string | null>(null)
  const firstSheetVersion = useRef<string | null>(null)

  useEffect(() => {
    if (!imagePath || loaded.status !== 'ready') return
    if (firstImageVersion.current === null) {
      firstImageVersion.current = imageVersion
      return
    }
    if (firstImageVersion.current === imageVersion) return
    firstImageVersion.current = imageVersion
    let live = true
    void (async () => {
      try {
        const img = await loadImage(imagePath, imageVersion)
        const m = await loadAlphaMask(imagePath, imageVersion).catch(() => null)
        if (!live) return
        setImage(img)
        setMask(m)
        setBanner({ tone: 'info', text: `The image ${basename(imagePath)} changed on disk and was reloaded. Your frames and animations are unchanged.` })
      } catch {
        if (live) setBanner({ tone: 'warning', text: `The image ${basename(imagePath)} was removed or can’t be read. The last version stays visible.` })
      }
    })()
    return () => {
      live = false
    }
  }, [imagePath, imageVersion, loaded.status])

  useEffect(() => {
    if (!sheetPath || loaded.status !== 'ready') return
    if (firstSheetVersion.current === null) {
      firstSheetVersion.current = sheetVersion
      return
    }
    if (firstSheetVersion.current === sheetVersion) return
    firstSheetVersion.current = sheetVersion
    let live = true
    void (async () => {
      const read = await readSheet(sheetPath)
      if (!live) return
      if (!read.ok) {
        if (read.missing) {
          if (knownText.current !== null) {
            knownText.current = null
            setIsNew(true)
            setBanner({ tone: 'warning', text: `${basename(sheetPath)} was deleted on disk. Saving creates it again.` })
          }
        } else if (read.text !== knownText.current) {
          knownText.current = read.text
          setBanner({ tone: 'warning', text: `${basename(sheetPath)} was changed on disk and now has a mistake (${read.error.split('\n')[0]}). Your version is kept; saving replaces the file.` })
        }
        return
      }
      if (read.text === knownText.current) return
      knownText.current = read.text
      const h = historyRef.current
      if (!h) return
      const theirs = { ...h.present, sheet: read.sheet }
      const apply = () => {
        const current = historyRef.current
        if (!current) return
        setHistory(H.markSaved(H.commit(current, { ...current.present, sheet: read.sheet }, 'Load changes from disk', sameDraft)))
        setIsNew(false)
        setBanner({ tone: 'info', text: `Loaded the new version of ${basename(sheetPath)} from disk. Undo goes back to the previous one.` })
      }
      if (!(isNew || H.isDirty(h, sameDraft)) || sameDraft(theirs, h.present)) apply()
      else
        setBanner({
          tone: 'warning',
          text: `${basename(sheetPath)} was changed on disk (perhaps by the AI) while you have unsaved changes.`,
          actions: [
            { label: 'Load their version', run: apply, primary: true },
            { label: 'Keep mine', run: () => setBanner(null) },
          ],
        })
    })()
    return () => {
      live = false
    }
  }, [sheetPath, sheetVersion, loaded.status, historyRef, setHistory, isNew])

  // --- actions -------------------------------------------------------------------------------------
  const appendToAnimation = (indices: number[]) => {
    if (!activeAnimation || !draft) return
    const refs = refsFor({ draft }, indices)
    edit(indices.length === 1 ? 'Add frame to animation' : 'Add frames to animation', (d) => {
      const c = d.sheet.animations[activeAnimation]
      return c ? patchAnimation(d, activeAnimation, { frames: [...c.frames, ...refs] }) : d
    })
  }

  const select = (indices: number[], how: 'replace' | 'add' | 'toggle' | 'range') => {
    setSelection((current) => {
      if (how === 'replace') return indices
      if (how === 'add') return [...new Set([...current, ...indices])]
      if (how === 'toggle') return indices.reduce((acc, i) => (acc.includes(i) ? acc.filter((x) => x !== i) : [...acc, i]), current)
      const anchor = current[current.length - 1]
      const target = indices[0]
      if (anchor === undefined || target === undefined) return indices
      const [a, b] = anchor < target ? [anchor, target] : [target, anchor]
      return [...new Set([...current, ...Array.from({ length: b - a + 1 }, (_, k) => a + k)])]
    })
  }

  const rowAnimation = (row: number) => {
    let name: string | null = null
    edit(`Make animation from row ${row + 1}`, (d) => {
      const frameIds = Array.from({ length: shape.columns }, (_, c) => row * shape.columns + c).filter((i) => i < frames.length && !empty?.[i])
      if (!frameIds.length) return d
      const result = addAnimation(d, frameIds, `row-${row + 1}`)
      name = result.name
      return result.draft
    })
    if (name) {
      setActiveAnimation(name)
      setRecording(false)
      toast.success(`Made “${name}” from row ${row + 1}`, { description: 'Rename it in the strip below, e.g. “walk” or “jump”.' })
    }
  }

  const deleteSelection = () => {
    if (mode !== 'list' || !selection.length) return
    edit(selection.length === 1 ? 'Delete frame' : 'Delete frames', (d) => removeListFrames(d, selection))
    setSelection([])
  }

  const nudge = (dx: number, dy: number) => {
    if (!image) return
    edit('Move frame', (d) => {
      let next = d
      for (const i of selection) {
        const f = listFrames(next)[i]
        if (f) next = updateListFrame(next, i, moveRect(f, dx, dy, image))
      }
      return next
    })
  }

  const askAi = async () => {
    if (!sheetPath || !imagePath) return
    if (dirty && !errors.length) await save()
    draftAgentRequest(
      `Sprite sheet: ${sheetPath} (image: ${imagePath}). ${isNew && dirty ? 'It is not saved yet. ' : ''}Keep the sprite sheet format (foliage.sprite).\n\nWhat I’d like: `,
    )
  }

  const useOnSelected = (targets: readonly string[]) => {
    if (!sheetPath || !targets.length) return
    void assignSpriteImage(targets, sheetPath, { addMissing: true }).then(() =>
      toast.success(targets.length === 1 ? `The object now uses ${basename(sheetPath)}` : `${targets.length} objects now use ${basename(sheetPath)}`),
    )
    setSavedNewSheet(false)
  }

  // --- keyboard ------------------------------------------------------------------------------------
  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Keys used here are marked handled (preventDefault); app shortcuts (Play, screens, panels) still work,
    // and the scene editor's own shortcuts are off while a screen covers it.
    const mod = isMac ? event.metaKey : event.ctrlKey
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
    const key = event.key.toLowerCase()
    if (mod && key === 's') {
      event.preventDefault()
      void save()
    } else if (mod && key === 'z' && !typing) {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    } else if (mod && key === 'y' && !typing) {
      event.preventDefault()
      redo()
    } else if (!mod && !typing && (key === '+' || key === '=')) {
      zoomBy(1)
    } else if (!mod && !typing && key === '-') {
      zoomBy(-1)
    } else if (!mod && !typing && key === '0') {
      fit()
    } else if (!mod && !typing && key === '1') {
      actualSize()
    } else if (!mod && !typing && key === 'a' && !event.defaultPrevented) {
      setTool((t) => (t === 'pivot' ? 'frames' : 'pivot'))
    } else if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[data-radix-popper-content-wrapper]')) {
      event.preventDefault()
      if (recording) setRecording(false)
      else if (tool === 'pivot') setTool('frames')
      else if (selection.length) setSelection([])
      else onClose()
    }
  }

  const center = () => ({ x: canvasSize.width / 2, y: canvasSize.height / 2 })
  const zoomBy = (direction: 1 | -1) => view && setView(zoomAt(view, nextZoom(view.zoom, direction), center().x, center().y))
  const fit = () => image && setView(fitView(image.width, image.height, canvasSize.width, canvasSize.height))
  const actualSize = () => view && setView(zoomAt(view, 1, center().x, center().y))

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  // --- render --------------------------------------------------------------------------------------
  const title = sheetPath ? basename(sheetPath) : basename(path)
  const canUndo = !!history?.past.length
  const canRedo = !!history?.future.length
  const undoText = history ? H.undoLabel(history) : null
  const redoText = history ? H.redoLabel(history) : null

  const header = (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
      <GalleryThumbnails size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-success" />
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="truncate text-md font-semibold text-fg">{title}</h2>
        <HelpButton topic="place.sprites" quiet={false} />
        {sheetPath ? <span className="hidden truncate text-xs text-fg-subtle @min-[900px]:inline">{sheetPath}</span> : null}
      </div>
      {isNew ? <Badge variant="accent" size="sm">New, not saved yet</Badge> : dirty ? <Badge variant="neutral" size="sm" dot>Unsaved changes</Badge> : null}
      <span className="flex-1" />
      {problems.length ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="ghost" icon={errors.length ? CircleAlert : TriangleAlert} className={errors.length ? 'text-danger' : 'text-warning'}>
              {problems.length} {problems.length === 1 ? 'problem' : 'problems'}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80">
            <ul className="flex flex-col gap-2">
              {problems.map((p, i) => (
                <li key={i} className={cn('flex gap-1.5 text-xs', p.level === 'error' ? 'text-danger' : 'text-warning')}>
                  {p.level === 'error' ? <CircleAlert size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" /> : <TriangleAlert size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />}
                  <span className="text-fg-muted">{p.message}</span>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
      <Tooltip content={dirty ? 'Saves your changes, then asks the AI (for example “add an attack animation”)' : 'Ask the AI to change this sheet, for example “add an attack animation”'}>
        <Button size="sm" variant="accent" icon={WandSparkles} onClick={() => void askAi()} disabled={loaded.status !== 'ready'}>
          Ask AI
        </Button>
      </Tooltip>
      <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      <IconButton label={undoText ? `Undo ${undoText}` : 'Undo'} shortcut="Mod+Z" icon={Undo2} disabled={!canUndo} onClick={undo} />
      <IconButton label={redoText ? `Redo ${redoText}` : 'Redo'} shortcut="Mod+Shift+Z" icon={Redo2} disabled={!canRedo} onClick={redo} />
      <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
      {!isNew && selectedOthers.length ? (
        <Tooltip content={`Show this sheet on ${selectedOthers.length === 1 ? selectedOthers[0]!.name : `the ${selectedOthers.length} selected objects`}`}>
          {/* oxlint-disable-next-line react/rules-of-hooks -- not a React hook: a plain function whose name starts with "use" */}
          <Button size="sm" variant="ghost" icon={ImageIcon} onClick={() => useOnSelected(selectedOthers.map((e) => e.id))}>
            Use on selected
          </Button>
        </Tooltip>
      ) : null}
      <Tooltip content="Close the sheet and go back to the world" shortcut="Esc">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </Tooltip>
      <Tooltip content={errors.length ? errors[0]!.message : `Save ${title}`} shortcut="Mod+S">
        <span>
          <Button size="sm" variant="primary" icon={Save} loading={saving} disabled={loaded.status !== 'ready' || !!errors.length || (!dirty && !isNew)} onClick={() => void save()}>
            Save
          </Button>
        </span>
      </Tooltip>
    </header>
  )

  if (loaded.status !== 'ready' || !draft || !image || !sheetPath || !imagePath) {
    return (
      <div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} className="@container flex h-full flex-col bg-panel outline-none">
        {header}
        <div className="flex flex-1 items-center justify-center p-8">
          {loaded.status === 'error' ? (
            <div className="flex max-w-md flex-col items-center gap-3 text-center">
              <TriangleAlert size={24} strokeWidth={1.5} aria-hidden className="text-warning" />
              <p className="text-md font-semibold text-fg">{loaded.title}</p>
              <p className="text-sm whitespace-pre-wrap text-fg-muted selectable">{loaded.detail}</p>
              <div className="flex gap-2 pt-1">
                <Button
                  size="sm"
                  variant="accent"
                  icon={WandSparkles}
                  onClick={() => draftAgentRequest(`Please fix the sprite sheet ${loaded.sheetPath ?? path}: ${loaded.title}. ${loaded.detail}`)}
                >
                  Fix with AI
                </Button>
                <Button size="sm" variant="secondary" onClick={onClose}>
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <Spinner size={16} label="Opening the image" />
          )}
        </div>
      </div>
    )
  }

  const api: EditorApi = {
    draft,
    image,
    mask,
    frames,
    empty,
    columns: shape.columns,
    rows: shape.rows,
    sheetPath,
    imagePath,
    edit,
    begin,
    live,
    end,
    activeAnimation,
    setActiveAnimation: (name) => {
      setActiveAnimation(name)
      setStripSelected(null)
      if (!name) setRecording(false)
    },
    selection,
    setSelection,
    recording,
    setRecording,
  }

  const previewSequence = clip ? sequence.filter((i) => i >= 0) : selection.length ? [...selection].sort((a, b) => a - b) : frames.length ? [0] : []
  const previewTitle = clip ? (activeAnimation ?? '') : selection.length > 1 ? `${selection.length} selected frames` : selection.length === 1 ? `Frame ${selection[0]}` : frames.length > 1 ? 'Frame 0' : 'Whole image'

  let hint: ReactNode
  if (tool === 'pivot') hint = 'Click or drag on a frame to place the anchor. Press A or Esc to stop.'
  else if (recording) hint = <>Click frames (or drag across several) to add them to <b className="font-medium text-fg">{activeAnimation}</b>, in order.</>
  else if (mode === 'list') hint = 'Drag on the image to draw a frame. Drag a frame to move it; drag its corners to resize.'
  else if (mode === 'grid') hint = 'Click a frame to select it (Shift for a range), or drag across several. Use a row’s clapperboard to make an animation.'
  else hint = 'The whole image is one frame.'

  const canvas = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-2">
        <SegmentedControl<CanvasTool>
          value={tool}
          onValueChange={setTool}
          aria-label="Tool"
          options={[
            { value: 'frames', icon: MousePointer2, tooltip: 'Select and edit frames' },
            { value: 'pivot', icon: Anchor, tooltip: 'Place the anchor point', shortcut: 'A' },
          ]}
        />
        <p className={cn('min-w-0 flex-1 truncate text-xs', recording ? 'text-accent-hover' : 'text-fg-subtle')}>{hint}</p>
        {recording ? (
          <Button size="sm" variant="secondary" onClick={() => setRecording(false)}>
            Done adding
          </Button>
        ) : null}
        <span className="text-xs text-fg-subtle tabular">
          {hoverInfo ? `${hoverInfo.x}, ${hoverInfo.y}${hoverInfo.frame >= 0 ? ` · frame ${hoverInfo.frame}` : ''}` : `${image.width} × ${image.height} px`}
        </span>
        <span aria-hidden className="h-4 w-px bg-line" />
        <IconButton label="Zoom out" shortcut="-" icon={ZoomOut} onClick={() => zoomBy(-1)} />
        <Tooltip content="Actual size (1 image pixel = 1 screen pixel)" shortcut="1">
          <button type="button" onClick={actualSize} className="h-6 w-12 rounded-sm text-center text-xs text-fg-muted tabular hover:bg-hover hover:text-fg">
            {view ? `${Math.round(view.zoom * 100)}%` : '—'}
          </button>
        </Tooltip>
        <IconButton label="Zoom in" shortcut="+" icon={ZoomIn} onClick={() => zoomBy(1)} />
        <IconButton label="Fit to window" shortcut="0" icon={Maximize} onClick={fit} />
      </div>
      <SheetCanvas
        image={image.bitmap}
        frames={frames}
        mode={mode}
        names={mode === 'list' ? listFrames(draft).map((f) => f.name) : null}
        empty={empty}
        columns={shape.columns}
        rows={shape.rows}
        selection={selection}
        animation={sequence.filter((i) => i >= 0)}
        recording={recording}
        tool={tool}
        view={view}
        onViewChange={setView}
        onSize={(width, height) => setCanvasSize({ width, height })}
        onSelect={select}
        onAppend={appendToAnimation}
        onCreateFrame={(rect: Rect) => {
          const index = listFrames(draft).length
          edit('Draw frame', (d) => addListFrame(d, rect))
          setSelection([index])
        }}
        onFrameRect={(index, rect, phase) => {
          if (phase === 'begin') begin()
          else if (phase === 'live') live((d) => updateListFrame(d, index, rect))
          else end('Edit frame')
        }}
        onPivot={(pivot, phase) => {
          if (phase === 'begin') begin()
          live((d) => (d.sheet.pivot[0] === pivot[0] && d.sheet.pivot[1] === pivot[1] ? d : { ...d, sheet: { ...d.sheet, pivot } }))
          if (phase === 'end') end('Move anchor')
        }}
        onRowAnimation={rowAnimation}
        onHover={setHoverInfo}
        onDeleteSelection={deleteSelection}
        onNudge={nudge}
      />
      <AnimationBar
        api={api}
        sequence={sequence}
        stripSelected={stripSelected}
        setStripSelected={setStripSelected}
      />
    </div>
  )

  return (
    <div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} className="@container flex h-full min-h-0 flex-col bg-panel outline-none">
      {header}
      <Collapse open={!!banner || (savedNewSheet && candidates.length > 0)}>
        {banner ? (
          <BannerRow banner={banner} onDismiss={() => setBanner(null)} />
        ) : savedNewSheet && candidates.length ? (
          <BannerRow
            banner={{
              tone: 'success',
              text: `Saved ${basename(sheetPath)}. ${candidates.length === 1 ? `“${candidates[0]!.name}” still shows` : `${candidates.length} objects still show`} the plain image ${basename(imagePath)}.`,
              // oxlint-disable-next-line react/rules-of-hooks -- not a React hook: a plain function whose name starts with "use"
              actions: [{ label: candidates.length === 1 ? `Use this sheet on “${candidates[0]!.name}”` : `Use this sheet on all ${candidates.length}`, run: () => useOnSelected(candidates.map((e) => e.id)), primary: true }],
            }}
            onDismiss={() => setSavedNewSheet(false)}
          />
        ) : null}
      </Collapse>
      <div className="flex min-h-0 flex-1">
        {canvas}
        <aside aria-label="Sheet settings" className="flex w-[336px] shrink-0 flex-col border-l border-line [--field-label-width:92px]">
          <div className="shrink-0 border-b border-line p-3">
            <AnimationPreview
              image={image.bitmap}
              frames={frames}
              sequence={previewSequence}
              fps={clip?.fps ?? 8}
              loop={clip?.loop ?? true}
              pixelArt={draft.sheet.filter === 'pixel'}
              title={previewTitle}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <AnimationsPanel api={api} />
            <FramesPanel api={api} />
            <LookPanel api={api} />
          </div>
        </aside>
      </div>
    </div>
  )
}

function BannerRow({ banner, onDismiss }: { banner: NonNullable<Banner>; onDismiss: () => void }) {
  const Icon = banner.tone === 'warning' ? TriangleAlert : Info
  return (
    <div
      role="status"
      className={cn(
        'flex min-h-9 shrink-0 items-center gap-2 border-b border-line px-3 py-1.5 text-xs',
        banner.tone === 'warning' ? 'bg-warning-soft text-warning' : banner.tone === 'success' ? 'bg-success-soft text-success' : 'bg-info-soft text-info',
      )}
    >
      <Icon size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1 text-fg-muted">{banner.text}</span>
      {banner.actions?.map((action) => (
        <Button
          key={action.label}
          size="sm"
          variant={action.primary ? 'secondary' : 'ghost'}
          onClick={() => {
            action.run()
            onDismiss()
          }}
        >
          {action.label}
        </Button>
      ))}
      <IconButton label="Dismiss" icon={X} onClick={onDismiss} />
    </div>
  )
}

/** Bottom of the canvas column: the active animation's settings and its frames in order. */
function AnimationBar({
  api,
  sequence,
  stripSelected,
  setStripSelected,
}: {
  api: EditorApi
  sequence: number[]
  stripSelected: number | null
  setStripSelected: (position: number | null) => void
}) {
  const name = api.activeAnimation
  const clip = name ? api.draft.sheet.animations[name] : undefined
  const [renaming, setRenaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setRenaming(false)
    setError(null)
  }, [name])

  if (!name || !clip) {
    return (
      <div className="flex h-[148px] shrink-0 flex-col items-center justify-center gap-2 border-t border-line px-6 text-center">
        <p className="max-w-lg text-xs text-fg-subtle">
          {api.draft.sheet.frames?.type === 'grid'
            ? 'Pick an animation on the right, or make one: click the clapperboard beside a row of the image, or select frames and choose “New from selected”.'
            : 'Pick an animation on the right, or make a new one and click frames on the image to add them.'}
        </p>
        <Button
          size="sm"
          variant="secondary"
          icon={Plus}
          onClick={() => {
            const frames = [...api.selection].sort((a, b) => a - b)
            let created = ''
            api.edit(frames.length ? 'New animation from selection' : 'New animation', (d) => {
              const result = addAnimation(d, refsFor(api, frames))
              created = result.name
              return result.draft
            })
            api.setActiveAnimation(created)
            api.setRecording(frames.length === 0)
            api.setSelection([])
          }}
        >
          {api.selection.length ? `New animation from ${api.selection.length} selected` : 'New animation'}
        </Button>
      </div>
    )
  }

  const setFrames = (label: string, frames: (number | string)[]) => api.edit(label, (d) => patchAnimation(d, name, { frames }))

  return (
    <div className="flex h-[148px] shrink-0 flex-col border-t border-line">
      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        <div className="w-40 shrink-0">
          {renaming ? (
            <RenameInput
              value={name}
              aria-label="Animation name"
              onCancel={() => setRenaming(false)}
              onCommit={(next) => {
                const result = renameAnimation(api.draft, name, next)
                if (typeof result === 'string') {
                  setError(result)
                  return
                }
                setRenaming(false)
                setError(null)
                api.edit('Rename animation', () => result)
                api.setActiveAnimation(next.trim())
              }}
            />
          ) : (
            <Tooltip content="Rename (game code plays animations by this name)">
              <button type="button" onClick={() => setRenaming(true)} className="flex h-6 max-w-full items-center rounded-sm px-1 text-sm font-semibold text-fg hover:bg-hover">
                <span className="truncate">{name}</span>
              </button>
            </Tooltip>
          )}
        </div>
        {error ? <span className="truncate text-xs text-warning">{error}</span> : null}
        <span className="text-xs text-fg-subtle tabular">{clip.frames.length} {clip.frames.length === 1 ? 'frame' : 'frames'}</span>
        <span className="flex-1" />
        <Tooltip content="Frames per second">
          <span className="w-24">
            <NumberField
              value={clip.fps}
              min={0.1}
              max={240}
              step={1}
              scrubStep={0.1}
              precision={2}
              unit=" fps"
              aria-label="Frames per second"
              onScrubStart={api.begin}
              onChange={(v) => api.live((d) => patchAnimation(d, name, { fps: v }))}
              onScrubEnd={(v) => {
                api.live((d) => patchAnimation(d, name, { fps: v }))
                api.end('Change frame rate')
              }}
              onCommit={(v) => api.edit('Change frame rate', (d) => patchAnimation(d, name, { fps: v }))}
            />
          </span>
        </Tooltip>
        <Checkbox checked={clip.loop} label="Loop" onCheckedChange={(loop) => api.edit(loop ? 'Loop animation' : 'Play animation once', (d) => patchAnimation(d, name, { loop }))} />
        <Repeat size={12} strokeWidth={1.75} aria-hidden className={clip.loop ? 'text-fg-subtle' : 'text-fg-faint'} />
        <span aria-hidden className="h-4 w-px bg-line" />
        <Button size="sm" variant={api.recording ? 'primary' : 'secondary'} icon={Plus} aria-pressed={api.recording} onClick={() => api.setRecording(!api.recording)}>
          {api.recording ? 'Adding frames…' : 'Add frames'}
        </Button>
        <IconButton
          label="Remove the selected frame"
          icon={Trash}
          disabled={stripSelected === null}
          onClick={() => {
            if (stripSelected === null) return
            setFrames('Remove frame from animation', removeAt(clip.frames, [stripSelected]))
            setStripSelected(null)
          }}
        />
        <Button size="sm" variant="ghost" disabled={!clip.frames.length} onClick={() => setFrames('Clear animation', [])}>
          Clear
        </Button>
      </div>
      {clip.frames.length ? (
        <AnimationStrip
          image={api.image.bitmap}
          frames={api.frames}
          sequence={sequence}
          pixelArt={api.draft.sheet.filter === 'pixel'}
          selected={stripSelected}
          onSelect={setStripSelected}
          onMove={(from, to) => setFrames('Reorder frames', moveItem(clip.frames, from, to))}
          onRemove={(position) => setFrames('Remove frame from animation', removeAt(clip.frames, [position]))}
        />
      ) : (
        <div className="mx-3 mb-2 flex flex-1 items-center justify-center rounded-md border border-dashed border-line-strong text-xs text-fg-subtle">
          {api.recording ? 'Click frames on the image above to add them here, in order.' : 'No frames yet. Choose “Add frames”, then click frames on the image.'}
        </div>
      )}
    </div>
  )
}

