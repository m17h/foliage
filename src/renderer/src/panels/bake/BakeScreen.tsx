/**
 * The pixel-art screen ("Turn into pixel art…"): a 3D model becomes
 * finished, animated pixel-art sprite sheets in every direction the game
 * needs. A large live preview plays the chosen animation as pixels; a strip
 * switches animation, direction and drawing; a short column of plain
 * choices (Look, View, Directions, Size, Outline, Shading, Detail; more
 * tucked under "More") shows its effect at once. One primary action writes
 * the recipe and the sprites; after that every change saves and re-bakes in
 * the background, and the sprite can be placed in the scene or swapped in
 * for the selected 3D object. Touch-up paints corrections on a frame that
 * survive re-bakes while that frame's pose is unchanged.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import type { ReactNode } from 'react'
import {
  Brush,
  Check,
  CircleAlert,
  Eraser,
  Lightbulb,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Sparkles,
  SquareDashed,
  Undo2,
  Redo2,
  PenTool,
  Search,
  UserRoundPlus,
  Replace,
  X,
  Library,
  Plus,
} from 'lucide-react'
import {
  BAKE_DETAIL,
  BAKE_LIGHTS,
  BAKE_MOTION,
  actionKind,
  bakeOutputPaths,
  builtinLooks,
  type BakeFix,
  type BakeRecipe,
} from '@shared/bake'
import { toHex } from '@shared/pixel/color'
import { PIXEL_STYLE_SUFFIX } from '@shared/pixel/styles'
import {
  Badge,
  Button,
  Checkbox,
  ColorField,
  ConfirmDialog,
  Field,
  IconButton,
  NumberField,
  Section,
  SegmentedControl,
  Select,
  Slider,
  Spinner,
  Switch,
  Tooltip,
  ICON_STROKE,
  toast,
  motionRef,
} from '@/components/ui'
import { bakeController } from '@/bake/controller'
import { takeOverAnimation } from '@/bake/handoff'
import { openPixelStudio } from '@/panels/pixel/studio-store'
import { useMotionBrowser } from '@/panels/motion/motion-store'
import type { PreparedBake, SequenceOut } from '@/bake/engine'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { guardScreen, shellStore, type ScreenId } from '@/shell/shell-store'
import { useBakeStore, type BakeSession } from '@/store/bake'
import { guardProjectLeave, useProjectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { BACKGROUNDS, Preview, type PreviewBackground, type PreviewFrames } from './Preview'
import { placeSprite, selectedModelEntities, swapToSprite } from './session'
import { bakeUndoHandle } from './undo-target'
import { GearSection } from './GearSection'
import { dressedSequences } from '@/bake/gear-view'
import { sidecarPathFor } from '@shared/motion'
import { readProjectText } from '@/lib/project-files'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'

const VIEW_OPTIONS = [
  { value: 'side', label: 'Side', tooltip: 'Side view: platformers. One facing; the game flips it.' },
  { value: 'topdown', label: 'Top', tooltip: 'Seen from above and in front: old-school RPGs' },
  { value: 'isometric', label: 'Iso', tooltip: 'Isometric (2:1 lines): strategy and city games' },
] as const
const OUTLINE_OPTIONS = [
  { value: 'auto', label: 'Color', tooltip: 'Each part outlined in a deep tone of its own color' },
  { value: 'selective', label: 'Soft', tooltip: 'Colored, lighter on the side facing the light' },
  { value: 'dark', label: 'Dark', tooltip: 'One dark outline color everywhere' },
  { value: 'none', label: 'None', tooltip: 'No outline: shapes read by their colors' },
] as const
const SHADING_OPTIONS = [
  { value: 'flat', label: 'Flat', tooltip: 'No light and shadow' },
  { value: 'hard', label: 'Hard', tooltip: 'Two tones per color' },
  { value: 'medium', label: 'Mid', tooltip: 'Three tones per color' },
  { value: 'soft', label: 'Soft', tooltip: 'Four tones per color' },
] as const
const LIGHT_LABELS: Record<(typeof BAKE_LIGHTS)[number], string> = { 'top-left': 'Top left', 'top-right': 'Top right', front: 'Front', top: 'Above', left: 'Left', right: 'Right' }
const DIRECTION_GRID = [
  ['up-left', 'up', 'up-right'],
  ['left', '', 'right'],
  ['down-left', 'down', 'down-right'],
]

type Work = { prepared: PreparedBake | null; sequence: SequenceOut | null; warnings: string[]; error: string | null; busy: boolean; dressed?: Uint8Array[] | null }
/** A step of the screen's history: the recipe, and the model's motion file when a gear fit changed. */
type Step = { recipe: BakeRecipe; sidecar?: { path: string; text: string | null } }

export function BakeScreen() {
  const session = useBakeStore((s) => s.session)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => root.current?.focus(), [])
  return (
    <div ref={root} tabIndex={-1} role="region" aria-label="Pixel art from a 3D model" className="@container/bake flex h-full min-h-0 flex-col border-r border-line bg-panel outline-none">
      {session ? <Workspace key={session.request} session={session} /> : <Nothing />}
    </div>
  )
}

function Nothing() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      <Sparkles size={20} strokeWidth={ICON_STROKE} className="text-fg-subtle" aria-hidden />
      <p className="text-md font-semibold text-fg">Pixel art from a 3D model</p>
      <p className="max-w-sm text-sm text-fg-subtle">Right-click a 3D model in Assets and choose “Turn into pixel art…”.</p>
      <Button size="sm" variant="secondary" onClick={() => shellStore.getState().setScreen('world')}>
        Back to the world
      </Button>
    </div>
  )
}

function Workspace({ session }: { session: BakeSession }) {
  const { draft, recipePath, modelPath } = session
  const patchSession = useBakeStore((s) => s.patchSession)
  const status = useBakeStore((s) => (recipePath ? s.statuses[recipePath] : undefined))
  const [work, setWork] = useState<Work>({ prepared: null, sequence: null, warnings: [], error: null, busy: true })
  const [playing, setPlaying] = useState(true)
  const [drawing, setDrawing] = useState(0)
  const [background, setBackground] = useState<PreviewBackground>('checker')
  const [light, setLight] = useState(false)
  const [touchUp, setTouchUp] = useState(false)
  const [paintColor, setPaintColor] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  /** Bumps when a gear fit was saved and the model reloaded with it (the preview dresses again). */
  const [fitTick, setFitTick] = useState(0)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generation = useRef(0)
  const c = bakeController()
  // Leaving with settings for sprites that were never created asks first (nothing else is unsaved: recipes save as they change).
  const [leaving, setLeaving] = useState<{ screen: ScreenId; focus: string | null } | { resolve(ok: boolean): void } | null>(null)
  const unsaved = useRef(false)
  useEffect(() => guardScreen('bake', (screen, focus) => {
    if (!unsaved.current) return true
    setLeaving({ screen, focus })
    return false
  }), [])
  useEffect(() => guardProjectLeave({ pending: () => unsaved.current, confirm: () => new Promise<boolean>((resolve) => setLeaving({ resolve })) }), [])
  // A recipe change still waiting to be saved is written when the screen closes.
  useEffect(() => () => {
    if (!saveTimer.current) return
    clearTimeout(saveTimer.current)
    saveTimer.current = null
    const path = useBakeStore.getState().session?.recipePath
    if (path) void c.saveRecipe(path, latest.current).catch(() => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Prepare (debounced) whenever the recipe changes, then the shown sequence.
  useEffect(() => {
    const gen = ++generation.current
    setWork((w) => ({ ...w, busy: true }))
    const timer = setTimeout(async () => {
      try {
        const { prepared, warnings } = await c.prepare(recipePath, draft, modelPath)
        if (gen !== generation.current) return
        const animation = session.animation && prepared.animations.includes(session.animation) ? session.animation : (prepared.animations.find((a) => /idle/i.test(a)) ?? prepared.animations[0]!)
        const direction = prepared.directions.find((d) => d.name === session.direction) ?? prepared.directions.find((d) => d.name === 'down') ?? prepared.directions[0]!
        if (animation !== session.animation || direction.name !== session.direction) patchSession({ animation, direction: direction.name })
        const sequence = await c.engine.sequence(prepared, animation, direction)
        if (gen !== generation.current) return
        // Gear tried on: the same drawings wearing it, composed as the game does.
        const wearing = session.wearing ?? {}
        let dressed: Uint8Array[] | null = null
        if (Object.keys(wearing).length && prepared.base.skinned) {
          setWork({ prepared, sequence, warnings, error: null, busy: true, dressed: work.dressed })
          const d = await dressedSequences(c.engine, prepared, wearing, { animations: [animation], directions: [direction.name] })
          if (gen !== generation.current) return
          dressed = d.sequences[0]?.rgba ?? null
        }
        setWork({ prepared, sequence, warnings, error: null, busy: false, dressed })
      } catch (error) {
        if (gen !== generation.current) return
        setWork((w) => ({ ...w, error: error instanceof Error ? error.message : String(error), busy: false }))
      }
    }, 140)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, modelPath, recipePath, session.animation, session.direction, session.wearing, fitTick])

  // Undo / redo of every change on this screen (strokes of one touch-up merge into one step).
  const history = useRef<{ past: Step[]; future: Step[]; label: string; at: number }>({ past: [], future: [], label: '', at: 0 })
  const [, setHistoryTick] = useState(0)
  // The draft as of the last change (strokes paint many pixels between renders).
  const latest = useRef(draft)
  const seen = useRef(draft)
  if (seen.current !== draft) {
    seen.current = draft
    latest.current = draft
  }
  const commit = (next: BakeRecipe) => {
    latest.current = next
    patchSession({ draft: next })
    if (recipePath) {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => void c.saveRecipe(recipePath, next).catch((e) => toast.error('The recipe could not be saved', { description: String(e) })), 450)
    }
  }
  const update = (patch: Partial<BakeRecipe>, label = 'change') => {
    const h = history.current
    const now = Date.now()
    const current = latest.current
    if (!(label === h.label && label === 'paint' && now - h.at < 1200)) h.past.push({ recipe: current })
    if (h.past.length > 100) h.past.shift()
    h.future = []
    h.label = label
    h.at = now
    setHistoryTick((n) => n + 1)
    commit({ ...current, ...patch } as BakeRecipe)
  }
  const restore = (step: Step) => {
    if (step.recipe !== latest.current) commit(step.recipe)
    if (step.sidecar) void writeSidecar(step.sidecar.path, step.sidecar.text ?? '{}\n')
  }
  const undo = () => {
    const h = history.current
    const prev = h.past.pop()
    if (!prev) return
    h.future.push({ recipe: latest.current, ...(prev.sidecar ? { sidecar: { path: prev.sidecar.path, text: sidecarRef.current } } : {}) })
    h.label = ''
    setHistoryTick((n) => n + 1)
    restore(prev)
  }
  const redo = () => {
    const h = history.current
    const next = h.future.pop()
    if (!next) return
    h.past.push({ recipe: latest.current, ...(next.sidecar ? { sidecar: { path: next.sidecar.path, text: sidecarRef.current } } : {}) })
    h.label = ''
    setHistoryTick((n) => n + 1)
    restore(next)
  }
  // The model's motion file (where gear sits on its bones): read once, written by gear fits (one undo step each).
  const sidecarPath = sidecarPathFor(modelPath)
  const [sidecar, setSidecar] = useState<string | null>(null)
  const sidecarRef = useRef<string | null>(null)
  useEffect(() => {
    let live = true
    void readProjectText(sidecarPath).then((text) => {
      if (!live) return
      sidecarRef.current = text
      setSidecar(text)
    })
    return () => {
      live = false
    }
  }, [sidecarPath])
  const writeSidecar = async (path: string, text: string) => {
    sidecarRef.current = text
    setSidecar(text)
    const before = editorModelAssets().peek(modelPath)?.version
    const result = await bridge.invoke('project:writeFile', path, text)
    if (!result.ok) {
      toast.error('The fit could not be saved', { description: result.error })
      return
    }
    // The model reloads with its new motion file; then the preview shows the new fit.
    for (let i = 0; i < 40 && editorModelAssets().peek(modelPath)?.version === before; i++) await new Promise((r) => setTimeout(r, 50))
    await editorModelAssets().whenSettled([modelPath])
    setFitTick((n) => n + 1)
  }
  const changeSidecar = (text: string, label: string) => {
    const h = history.current
    h.past.push({ recipe: latest.current, sidecar: { path: sidecarPath, text: sidecarRef.current } })
    if (h.past.length > 100) h.past.shift()
    h.future = []
    h.label = label
    h.at = Date.now()
    setHistoryTick((n) => n + 1)
    void writeSidecar(sidecarPath, text)
  }
  // Mod+Z / Mod+Shift+Z and the Edit menu reach this history while the screen is in front (see shell/commands.ts).
  const undoRef = useRef({ undo, redo })
  undoRef.current = { undo, redo }
  useEffect(() => {
    bakeUndoHandle.current = {
      canUndo: () => history.current.past.length > 0,
      canRedo: () => history.current.future.length > 0,
      undo: () => undoRef.current.undo(),
      redo: () => undoRef.current.redo(),
    }
    return () => {
      bakeUndoHandle.current = null
    }
  }, [])
  const [takeOver, setTakeOver] = useState(false)
  const continueInStudio = async () => {
    if (!recipePath || !prepared || !sequence) return
    const files = new Set<string>()
    const walk = (nodes: ReturnType<typeof useProjectStore.getState>['files']) => {
      for (const n of nodes) {
        if (n.kind === 'directory') walk(n.children ?? [])
        else files.add(n.path)
      }
    }
    walk(useProjectStore.getState().files)
    const doc = await takeOverAnimation(recipePath, prepared, sequence, files)
    openPixelStudio(doc, { returnTo: { screen: 'bake', label: 'Pixel art' } })
  }

  const prepared = work.prepared
  const sequence = work.sequence
  const frames: PreviewFrames | null = useMemo(
    () =>
      prepared && sequence
        ? { width: prepared.canvas.width, height: prepared.canvas.height, rgba: work.dressed && work.dressed.length === sequence.rgba.length ? work.dressed : sequence.rgba, normals: sequence.result.frames.map((f) => f.normal), repeats: sequence.plan.repeats, fps: sequence.plan.fps, loop: sequence.plan.loop, pivot: prepared.canvas.pivot }
        : null,
    [prepared, sequence, work.dressed],
  )

  const create = async () => {
    setCreating(true)
    try {
      const path = await c.createRecipe(modelPath, draft)
      patchSession({ recipePath: path, draft: await c.readRecipe(path) })
      const report = await c.bakeQueued(path)
      const swap = session.entityIds.length ? session.entityIds : []
      if (swap.length) {
        const n = swapToSprite(swap, report.outputs.sheet, report.prepared.animations)
        toast.success(`Pixel art created and used on ${n === 1 ? 'the selected object' : `${n} objects`}`, { description: report.outputs.sheet })
      } else toast.success('Pixel art created', { description: `${report.outputs.sheet} · ${report.facts.drawings} drawings`, action: useSceneStore.getState().doc ? { label: 'Place in scene', onClick: () => place(report.outputs.sheet, report.prepared.animations) } : undefined })
    } catch (error) {
      toast.error('The pixel art could not be created', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setCreating(false)
    }
  }

  const sheetPath = recipePath ? bakeOutputPaths(recipePath, draft).sheet : null
  const place = (sheet: string, animations: readonly string[]) => {
    const name = modelPath.split('/').pop()!.replace(/\.(glb|gltf)$/i, '')
    const animation = animations.find((a) => /idle/i.test(a)) ?? animations[0] ?? ''
    if (placeSprite(sheet, animation, name)) shellStore.getState().setScreen('world')
  }

  // Touch-ups: paint into the recipe's fixes for this frame (the drawn direction, not a mirror).
  const direction = prepared?.directions.find((d) => d.name === session.direction) ?? null
  const mirrored = !!direction?.mirrorOf
  const paint = touchUp && sequence && !mirrored
    ? {
        color: paintColor,
        onPaint: (x: number, y: number, color: string | null) => {
          const pose = sequence.result.poses[drawing]
          if (!pose) return
          const fixes = [...latest.current.fixes]
          let i = fixes.findIndex((f) => f.animation === sequence.animation && f.direction === sequence.direction && f.frame === drawing && f.pose === pose)
          const base: BakeFix = i >= 0 ? fixes[i]! : { animation: sequence.animation, direction: sequence.direction, frame: drawing, pose, pixels: [] }
          const pixels = base.pixels.filter(([px, py]) => px !== x || py !== y)
          pixels.push([x, y, color ?? ''])
          // Stale fixes of this frame (an older pose) are replaced by the new one.
          const stale = fixes.findIndex((f) => f.animation === sequence.animation && f.direction === sequence.direction && f.frame === drawing && f.pose !== pose)
          if (stale >= 0) fixes.splice(stale, 1)
          i = fixes.findIndex((f) => f.animation === sequence.animation && f.direction === sequence.direction && f.frame === drawing && f.pose === pose)
          if (i >= 0) fixes[i] = { ...base, pixels }
          else fixes.push({ ...base, pixels })
          update({ fixes }, 'paint')
        },
      }
    : null
  const frameFixes = sequence ? draft.fixes.filter((f) => f.animation === sequence.animation && f.direction === sequence.direction && f.frame === drawing) : []

  const palette = useMemo(() => {
    if (!prepared || !sequence) return []
    const used = new Set<number>()
    for (const f of sequence.result.frames) for (const v of f.pixels) if (v) used.add(v)
    return [...used].sort((a, b) => a - b).map((v) => toHex(prepared.palette.colors[v - 1]!))
  }, [prepared, sequence])

  unsaved.current = !recipePath && history.current.past.length > 0
  const modelName = modelPath.split('/').pop() ?? modelPath
  const facts = status?.facts
  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <Sparkles size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
        <h2 className="shrink-0 text-md font-semibold text-fg">Pixel art</h2>
        <HelpButton topic="place.bake" quiet={false} />
        <p className="min-w-0 truncate text-sm text-fg-subtle" title={recipePath ?? modelPath}>
          from {modelName}
        </p>
        <StatusBadge state={recipePath ? (status?.state ?? 'done') : null} label={status?.label} done={status?.done} total={status?.total} />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <span className="hidden @min-[820px]/bake:contents">
            <Button size="sm" variant="ghost" icon={Sparkles} onClick={() => draftAgentRequest(`Help me tune the pixel-art sprites of ${recipePath ?? modelPath}: `)}>
              Ask AI
            </Button>
          </span>
          {recipePath && sheetPath ? (
            <>
              <Button size="sm" variant="secondary" icon={UserRoundPlus} disabled={!useSceneStore.getState().doc || status?.state === 'baking'} onClick={() => place(sheetPath, prepared?.animations ?? [])}>
                <span className="hidden @min-[640px]/bake:inline">Place in scene</span>
              </Button>
              <SwapButton sheet={sheetPath} animations={prepared?.animations ?? []} />
            </>
          ) : (
            <Button size="sm" variant="primary" icon={creating ? undefined : Check} disabled={creating || !!work.error || !prepared} onClick={() => void create()}>
              {creating ? 'Creating…' : session.entityIds.length ? 'Create and use' : 'Create pixel art'}
            </Button>
          )}
          <div className="mx-1 h-4 w-px bg-line" aria-hidden />
          <IconButton label="Undo" icon={Undo2} shortcut="Mod+Z" disabled={!history.current.past.length} onClick={undo} />
          <IconButton label="Redo" icon={Redo2} shortcut="Mod+Shift+Z" disabled={!history.current.future.length} onClick={redo} />
          {recipePath ? (
            <Tooltip content="Make an editable pixel document of this animation and direction, for free-hand work in the Pixel Studio">
              <span className="hidden @min-[700px]/bake:contents">
                <IconButton label="Continue in Pixel Studio…" icon={PenTool} disabled={!sequence || !!direction?.mirrorOf} onClick={() => setTakeOver(true)} />
              </span>
            </Tooltip>
          ) : null}
          <div className="mx-1 h-4 w-px bg-line" aria-hidden />
          <Tooltip content="Close and go back to the world (saved automatically)" shortcut="Esc">
            <Button size="sm" variant="ghost" onClick={() => shellStore.getState().setScreen('world')}>
              Close
            </Button>
          </Tooltip>
        </div>
      </header>
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => {
          if (open) return
          if (leaving && 'resolve' in leaving) leaving.resolve(false)
          setLeaving(null)
        }}
        title="Leave without creating the pixel art?"
        description={`The settings you chose for ${modelName} are kept only once the pixel art is created.`}
        confirmLabel="Leave"
        danger
        onConfirm={() => {
          const target = leaving
          unsaved.current = false
          history.current.past = []
          setLeaving(null)
          if (target && 'resolve' in target) target.resolve(true)
          else if (target) shellStore.getState().setScreen(target.screen, target.focus, { force: true })
        }}
      />
      <ConfirmDialog
        open={takeOver}
        onOpenChange={setTakeOver}
        title="Continue in Pixel Studio?"
        description={`This makes an editable pixel document of “${sequence?.animation ?? ''}”${sequence?.direction ? ` facing ${sequence.direction}` : ''}: the bake's palette, one frame per drawing, its timing. The document is yours to draw on and no longer re-bakes when the model changes. The baked pixel art (${sheetPath?.split('/').pop() ?? ''}) stay as they are and keep updating.`}
        confirmLabel="Make the document"
        onConfirm={() => continueInStudio().catch((e) => toast.error('The document could not be made', { description: String(e) }))}
      />
      {work.error ? <Banner tone="warning" text={work.error} /> : status?.state === 'error' && status.error ? <Banner tone="warning" text={status.error} /> : (status?.warnings.length ? status.warnings : work.warnings).slice(0, 1).map((w) => <Banner key={w} tone="info" text={w} />)}
      <div className="flex min-h-0 flex-1 flex-col @min-[760px]/bake:flex-row">
        <div className="flex min-h-[260px] min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1">
            <Preview frames={frames} background={background} light={light} playing={playing && !touchUp} drawing={drawing} onDrawing={setDrawing} paint={paint} className="flex-1" />
            {work.busy ? (
              <div ref={motionRef} data-motion="fade" className="pointer-events-none absolute top-3 right-3 flex items-center gap-1.5 rounded-md bg-overlay/90 px-2 py-1 text-xs text-fg-muted">
                <Spinner size={12} /> Updating…
              </div>
            ) : null}
            <div className="absolute top-3 left-3 flex items-center gap-1 rounded-md bg-overlay/90 p-1">
              <IconButton label={playing && !touchUp ? 'Pause' : 'Play'} icon={playing && !touchUp ? Pause : Play} disabled={touchUp} onClick={() => setPlaying(!playing)} />
              <Select<PreviewBackground> value={background} onValueChange={setBackground} options={BACKGROUNDS.map((b) => ({ value: b.value, label: b.label }))} aria-label="Background" className="w-[128px]" />
              <Tooltip content="Light the preview with a light that follows the pointer (shows the normal map at work)">
                <Button size="sm" variant={light ? 'secondary' : 'ghost'} icon={Lightbulb} aria-pressed={light} onClick={() => setLight(!light)}>
                  Light
                </Button>
              </Tooltip>
              <Tooltip content={mirrored ? `This direction is the mirror image of “${direction?.mirrorOf}”; touch that one up` : 'Paint corrections on this frame; they stay through re-bakes while the pose is unchanged'}>
                <Button size="sm" variant={touchUp ? 'secondary' : 'ghost'} icon={Brush} aria-pressed={touchUp} disabled={mirrored || !sequence} onClick={() => setTouchUp(!touchUp)}>
                  Touch up
                </Button>
              </Tooltip>
            </div>
            {touchUp ? (
              <div ref={motionRef} data-motion="rise" className="absolute right-3 bottom-3 flex max-w-[60%] flex-wrap items-center gap-1 rounded-md bg-overlay/95 p-1.5">
                <IconButton label="Eraser" icon={Eraser} variant={paintColor === null ? 'subtle' : 'ghost'} onClick={() => setPaintColor(null)} />
                {palette.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    aria-label={`Paint ${hex}`}
                    onClick={() => setPaintColor(hex)}
                    className={cn('size-5 rounded-sm border', paintColor === hex ? 'border-fg ring-1 ring-fg' : 'border-line-strong')}
                    style={{ background: hex }}
                  />
                ))}
                <div className="mx-0.5 h-4 w-px bg-line" aria-hidden />
                <Tooltip content="Remove this frame's touch-ups">
                  <IconButton label="Revert frame" icon={RotateCcw} disabled={!frameFixes.length} onClick={() => update({ fixes: draft.fixes.filter((f) => !frameFixes.includes(f)) })} />
                </Tooltip>
              </div>
            ) : null}
          </div>
          <Strip prepared={prepared} sequence={sequence} dressed={work.dressed} session={session} drawing={drawing} setDrawing={(i) => { setPlaying(false); setDrawing(i) }} onPick={(patch) => { setDrawing(0); patchSession(patch) }} />
        </div>
        <aside className="flex max-h-[45%] min-h-0 w-full shrink-0 flex-col border-t border-line @min-[760px]/bake:max-h-none @min-[760px]/bake:w-[316px] @min-[760px]/bake:border-t-0 @min-[760px]/bake:border-l">
          <div className="min-h-0 flex-1 overflow-y-auto [--field-label-width:72px]">
            {prepared ? <Animations draft={draft} update={update} prepared={prepared} modelPath={modelPath} /> : null}
            {prepared ? <GearSection prepared={prepared} recipePath={recipePath} modelPath={modelPath} wearing={session.wearing ?? {}} onWear={(wearing) => patchSession({ wearing })} sidecar={sidecar} onSidecar={changeSidecar} layers={status?.gear ?? []} /> : null}
            <Choices draft={draft} update={update} prepared={prepared} />
            {facts || prepared ? <Facts prepared={prepared} facts={facts ?? null} sequence={sequence} /> : null}
          </div>
        </aside>
      </div>
    </>
  )
}

function StatusBadge({ state, label, done, total }: { state: string | null; label?: string; done?: number; total?: number }) {
  if (!state) return <Badge variant="neutral">Not created yet</Badge>
  if (state === 'baking' || state === 'queued')
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-subtle tabular">
        <Spinner size={12} />
        {state === 'queued' ? 'Waiting…' : total ? `Baking ${done}/${total}` : label || 'Baking…'}
      </span>
    )
  if (state === 'error') return <Badge variant="danger">Not updated</Badge>
  return <Badge variant="success">Up to date</Badge>
}

function SwapButton({ sheet, animations }: { sheet: string; animations: readonly string[] }) {
  const selection = useSceneStore((s) => s.selection)
  const ids = useMemo(() => selectedModelEntities(), [selection])
  return (
    <Tooltip content={ids.length ? 'Replace the selected 3D object’s model with this pixel art (undoable)' : 'Select a 3D object in the world to swap it for this pixel art'}>
      <Button size="sm" variant="secondary" icon={Replace} disabled={!ids.length} onClick={() => { const n = swapToSprite(ids, sheet, animations); if (n) toast.success(`Swapped ${n === 1 ? 'the selected object' : `${n} objects`} to pixel art`) }}>
        <span className="hidden @min-[640px]/bake:inline">{ids.length > 1 ? `Use on ${ids.length} selected` : 'Use on selected'}</span>
      </Button>
    </Tooltip>
  )
}

function Banner({ tone, text }: { tone: 'info' | 'warning'; text: string }) {
  return (
    <div role="status" className={cn('flex min-h-8 shrink-0 items-center gap-2 border-b border-line px-3 py-1.5 text-xs', tone === 'warning' ? 'bg-warning-soft text-warning' : 'bg-info-soft text-info')}>
      <CircleAlert size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1 text-fg-muted">{text}</span>
    </div>
  )
}

/** Animation chips, direction pad and the drawings of the shown sequence. */
function Strip({ prepared, sequence, dressed, session, drawing, setDrawing, onPick }: { prepared: PreparedBake | null; sequence: SequenceOut | null; dressed?: Uint8Array[] | null; session: BakeSession; drawing: number; setDrawing(i: number): void; onPick(patch: Partial<BakeSession>): void }) {
  const names = new Set(prepared?.directions.map((d) => d.name) ?? [])
  const oneFacing = !prepared || (prepared.directions.length === 1 && prepared.directions[0]!.name === '')
  return (
    <div className="flex h-[132px] shrink-0 gap-3 border-t border-line px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap gap-1" role="tablist" aria-label="Animation">
          {(prepared?.animations ?? []).map((a) => (
            <button
              key={a}
              type="button"
              role="tab"
              aria-selected={a === session.animation}
              onClick={() => onPick({ animation: a })}
              className={cn('h-6 rounded-md px-2 text-xs', a === session.animation ? 'bg-accent-soft text-fg ring-1 ring-accent-line' : 'text-fg-muted hover:bg-hover')}
            >
              {a}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 items-end gap-1 overflow-x-auto pb-0.5" aria-label="Drawings">
          {(dressed && sequence && dressed.length === sequence.rgba.length ? dressed : sequence?.rgba)?.map((rgba, i) => (
            <FrameThumb key={i} rgba={rgba} width={prepared!.canvas.width} height={prepared!.canvas.height} active={i === drawing} hold={(sequence?.plan.repeats[i] ?? 0) > 1 ? sequence!.plan.repeats[i]! : 0} onClick={() => setDrawing(i)} />
          ))}
          {sequence ? (
            <span className="ml-1 shrink-0 self-center text-2xs text-fg-subtle tabular">
              {sequence.rgba.length} drawings · {sequence.plan.loop ? <Repeat size={10} className="inline" aria-label="loops" /> : 'once'} · {Math.round(sequence.plan.repeats.reduce((a, b) => a + b, 0) / sequence.plan.fps * 100) / 100} s
            </span>
          ) : null}
        </div>
      </div>
      {!oneFacing ? (
        <div className="grid shrink-0 grid-cols-3 gap-0.5 self-center" aria-label="Direction">
          {DIRECTION_GRID.flat().map((name, i) =>
            name ? (
              <Tooltip key={name} content={prepared?.directions.find((d) => d.name === name)?.mirrorOf ? `${name} (mirror of ${prepared.directions.find((d) => d.name === name)!.mirrorOf})` : name}>
                <button
                  type="button"
                  aria-label={`Facing ${name}`}
                  aria-pressed={session.direction === name}
                  disabled={!names.has(name)}
                  onClick={() => onPick({ direction: name })}
                  className={cn('size-7 rounded-md text-2xs', session.direction === name ? 'bg-accent text-accent-fg' : names.has(name) ? 'bg-raised text-fg-muted hover:bg-hover' : 'text-fg-faint')}
                >
                  {arrow(name)}
                </button>
              </Tooltip>
            ) : (
              <span key={i} className="flex size-7 items-center justify-center text-fg-faint" aria-hidden>
                <SquareDashed size={12} />
              </span>
            ),
          )}
        </div>
      ) : null}
    </div>
  )
}

const arrow = (name: string) => ({ up: '↑', down: '↓', left: '←', right: '→', 'up-left': '↖', 'up-right': '↗', 'down-left': '↙', 'down-right': '↘' })[name] ?? '•'

function FrameThumb({ rgba, width, height, active, hold, onClick }: { rgba: Uint8Array; width: number; height: number; active: boolean; hold: number; onClick(): void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    c.width = width
    c.height = height
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
  }, [rgba, width, height])
  const scale = Math.max(1, Math.floor(64 / height))
  return (
    <button type="button" onClick={onClick} className={cn('relative shrink-0 rounded-sm bg-raised p-0.5', active ? 'ring-1 ring-accent' : 'hover:bg-hover')} aria-label="Show this drawing">
      <canvas ref={ref} style={{ width: width * scale, height: height * scale, imageRendering: 'pixelated' }} className="block" />
      {hold ? <span className="absolute right-0.5 bottom-0.5 rounded-sm bg-black/50 px-0.5 text-[9px] text-white tabular">×{hold}</span> : null}
    </button>
  )
}

function Choices({ draft, update, prepared }: { draft: BakeRecipe; update(patch: Partial<BakeRecipe>): void; prepared: PreparedBake | null }) {
  const files = useProjectStore((s) => s.files)
  const looks = useMemo(() => {
    const out = builtinLooks().map((l) => ({ value: l.id, label: l.label }))
    const walk = (nodes: typeof files): void => {
      for (const n of nodes) {
        if (n.kind === 'directory') walk(n.children ?? [])
        else if (n.path.endsWith(PIXEL_STYLE_SUFFIX)) out.push({ value: n.path, label: n.name.replace(PIXEL_STYLE_SUFFIX, '') })
      }
    }
    walk(files)
    return out
  }, [files])
  const r = prepared?.resolved
  const view = draft.view ?? r?.view ?? 'side'
  const directions = draft.directions ?? r?.directionCount ?? 1
  const height = draft.height ?? r?.heightPx ?? 32
  const outline = draft.outline ?? r?.outline ?? 'auto'
  return (
    <div className="flex flex-col">
      <Section title="Look" storageKey="bake.look" contentClassName="flex flex-col gap-1.5">
        <Field label="Style" hint="Palette and outline rule; “Model colors” keeps the model's own colors">
          <Select value={draft.style} onValueChange={(style) => update({ style })} options={looks} aria-label="Style" className="w-full" />
        </Field>
        <Field label="View">
          <SegmentedControl value={view} onValueChange={(v) => update({ view: v, directions: v === 'side' ? 1 : directions === 1 ? 4 : (directions as 4 | 8) })} options={VIEW_OPTIONS} fullWidth aria-label="View" />
        </Field>
        <Field label="Directions" hint="Facing directions the sprite has">
          <SegmentedControl
            value={String(directions)}
            onValueChange={(v) => update({ directions: Number(v) as 1 | 4 | 8 })}
            options={[
              { value: '1', label: '1', tooltip: view === 'side' ? 'One facing (the game flips it for left)' : 'One facing' },
              { value: '4', label: '4', tooltip: view === 'isometric' ? 'Four diagonals' : 'Down, left, up, right' },
              { value: '8', label: '8', tooltip: 'All eight directions' },
            ]}
            fullWidth
            aria-label="Directions"
          />
        </Field>
        <Field label="Size" hint="Height of the model in sprite pixels">
          <Slider value={height} min={12} max={128} step={2} withInput unit=" px" onCommit={(v) => update({ height: Math.round(v) })} onChangeEnd={(v) => update({ height: Math.round(v) })} aria-label="Size in pixels" />
        </Field>
        <Field label="Outline">
          <SegmentedControl value={outline} onValueChange={(v) => update({ outline: v })} options={OUTLINE_OPTIONS} fullWidth aria-label="Outline" />
        </Field>
        <Field label="Shading" hint="How many tones light and shadow use per color">
          <SegmentedControl value={draft.shading} onValueChange={(v) => update({ shading: v })} options={SHADING_OPTIONS} fullWidth aria-label="Shading" />
        </Field>
        <Field label="Detail" hint="How many separate colors and creases survive">
          <SegmentedControl value={draft.detail} onValueChange={(v) => update({ detail: v })} options={BAKE_DETAIL.map((d) => ({ value: d, label: d === 'medium' ? 'Mid' : d[0]!.toUpperCase() + d.slice(1) }))} fullWidth aria-label="Detail" />
        </Field>
      </Section>
      <Section title="Colors" storageKey="bake.colors" defaultOpen={false} contentClassName="flex flex-col gap-1">
        {prepared?.classes.map((cls) => {
          const o = draft.colors[cls.key]
          const value = o?.becomes ?? cls.key
          return (
            <Field key={cls.key} label={cls.material && !/^material \d+$/.test(cls.material) ? cls.material : cls.key} hint={`The model's color ${cls.key}${cls.material ? ` (${cls.material})` : ''}: ${Math.round(cls.weight * 100)}% of the model`}>
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <ColorField value={value} onCommit={(hex) => update({ colors: { ...draft.colors, [cls.key]: { ...o, becomes: hex === cls.key ? undefined : hex } } })} onChangeEnd={(hex) => update({ colors: { ...draft.colors, [cls.key]: { ...o, becomes: hex === cls.key ? undefined : hex } } })} />
                <Tooltip content="Glows (ignores light and shadow)">
                  <span>
                    <Checkbox checked={!!o?.emissive} onCheckedChange={(on) => update({ colors: { ...draft.colors, [cls.key]: { ...o, emissive: on || undefined } } })} aria-label="Glows" />
                  </span>
                </Tooltip>
                {o ? <IconButton label="Back to the model's color" icon={Undo2} onClick={() => { const next = { ...draft.colors }; delete next[cls.key]; update({ colors: next }) }} /> : null}
              </div>
            </Field>
          )
        }) ?? <p className="text-xs text-fg-subtle">Loading the model…</p>}
      </Section>
      <Section title="More" storageKey="bake.more" defaultOpen={false} contentClassName="flex flex-col gap-1.5">
        <Field label="Light from">
          <Select value={Array.isArray(draft.light) ? 'top-left' : draft.light} onValueChange={(light) => update({ light })} options={BAKE_LIGHTS.map((l) => ({ value: l, label: LIGHT_LABELS[l] }))} aria-label="Light from" className="w-full" />
        </Field>
        <Field label="Motion" hint="Fewer drawings held longer (snappy) or more drawings (smooth)">
          <SegmentedControl value={draft.motion} onValueChange={(motion) => update({ motion })} options={BAKE_MOTION.map((m) => ({ value: m, label: m[0]!.toUpperCase() + m.slice(1) }))} fullWidth aria-label="Motion" />
        </Field>
        <Field label="Mirroring" hint="Show left-facing directions as mirror images of right-facing ones">
          <SegmentedControl
            value={draft.mirror}
            onValueChange={(mirror) => update({ mirror })}
            options={[
              { value: 'auto', label: 'Auto', tooltip: 'Only when the model is symmetric (a sword hand never swaps sides silently)' },
              { value: 'always', label: 'Always', tooltip: 'Fewer frames; asymmetric details swap sides' },
              { value: 'never', label: 'Never', tooltip: 'Every direction drawn on its own' },
            ]}
            fullWidth
            aria-label="Mirroring"
          />
        </Field>
        <Field label="Turn" hint="Turn the model before baking (props and buildings: pick their best side)">
          <NumberField value={draft.turn} min={-360} max={360} step={15} unit="°" onCommit={(turn) => update({ turn })} aria-label="Turn" />
        </Field>
        <div className="flex flex-col gap-1.5 py-1">
          <Switch label="Highlights on lit edges" checked={draft.highlights} onCheckedChange={(highlights) => update({ highlights })} />
          <Switch label="Lines where parts overlap" checked={draft.innerLines} onCheckedChange={(innerLines) => update({ innerLines })} />
          <Switch label="Bigger head and hands" checked={draft.chunky ?? prepared?.resolved.chunky ?? false} onCheckedChange={(chunky) => update({ chunky })} />
        </div>
      </Section>
    </div>
  )
}

const KIND_LABELS: Record<string, string> = { idle: 'Standing', walk: 'Walking', run: 'Running', jump: 'Jumping', attack: 'Attacks', hurt: 'Hurt', other: 'Other' }

/**
 * The model's animations to bake (its own and those from its animation libraries): searchable and
 * grouped, for models with hundreds of clips; each can get the name game code plays ("walk").
 */
function Animations({ draft, update, prepared, modelPath }: { draft: BakeRecipe; update(patch: Partial<BakeRecipe>): void; prepared: PreparedBake; modelPath: string }) {
  const all = prepared.template.clipInfo
  const [query, setQuery] = useState('')
  const add = prepared.template.skinned ? <IconButton label="Add animations…" icon={Plus} onClick={() => useMotionBrowser.getState().show({ ids: [], model: modelPath })} /> : null
  if (!all.length) {
    return add ? (
      <Section title="Animations" storageKey="bake.animations" actions={add} contentClassName="pb-2">
        <p className="text-xs text-fg-subtle">This model has no animations yet. Add walks, idles and attacks from the animation packs.</p>
      </Section>
    ) : null
  }
  const chosen: NonNullable<BakeRecipe['clips']> = draft.clips ?? all.map((c) => ({ clip: c.name }))
  const set = (clips: BakeRecipe['clips']) => update({ clips: clips && clips.length === all.length && clips.every((c) => !c.frames && !c.name && c.loop === undefined) ? undefined : clips })
  const order = (list: NonNullable<BakeRecipe['clips']>) => [...list].sort((a, b) => all.findIndex((x) => x.name === a.clip) - all.findIndex((x) => x.name === b.clip))
  const needle = query.trim().toLowerCase()
  const shown = all.filter((c) => !needle || c.name.toLowerCase().includes(needle))
  const groups = new Map<string, typeof all[number][]>()
  for (const c of shown) {
    const kind = actionKind(c.name)
    groups.set(kind, [...(groups.get(kind) ?? []), c])
  }
  const many = all.length >= 10
  return (
    <Section title={<>Animations <span className="ml-1 text-2xs font-normal text-fg-subtle tabular">{chosen.length} of {all.length}</span></>} storageKey="bake.animations" actions={add} contentClassName="flex flex-col gap-1 pb-2">
      {many ? (
        <div className="relative">
          <Search size={12} className="pointer-events-none absolute top-1.5 left-1.5 text-fg-subtle" aria-hidden />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an animation" aria-label="Find an animation" className="h-6 w-full rounded-md border border-line bg-raised pr-2 pl-6 text-xs text-fg outline-none focus:border-accent" />
        </div>
      ) : null}
      <div className={cn('flex flex-col gap-0.5', many && 'max-h-72 overflow-y-auto')}>
        {[...groups.entries()].map(([kind, clips]) => (
          <div key={kind} className="flex flex-col">
            {many ? (
              <div className="flex h-6 items-center gap-2">
                <Checkbox
                  checked={clips.every((c) => chosen.some((x) => x.clip === c.name)) ? true : clips.some((c) => chosen.some((x) => x.clip === c.name)) ? 'indeterminate' : false}
                  label={`${KIND_LABELS[kind] ?? kind} (${clips.length})`}
                  onCheckedChange={(on) => set(on ? order([...chosen, ...clips.filter((c) => !chosen.some((x) => x.clip === c.name)).map((c) => ({ clip: c.name }))]) : chosen.filter((x) => !clips.some((c) => c.name === x.clip)))}
                />
              </div>
            ) : null}
            {clips.map((info) => {
              const entry = chosen.find((c) => c.clip === info.name)
              const plan = prepared.plans.get(entry?.name ?? info.name)
              return (
                <div key={info.name} className={cn('flex h-6 items-center gap-2', many && 'pl-4')}>
                  <Checkbox checked={!!entry} label={info.name} onCheckedChange={(on) => set(on ? order([...chosen, { clip: info.name }]) : chosen.filter((c) => c.clip !== info.name))} />
                  <span className="flex-1" />
                  {entry ? (
                    <Tooltip content="Name in the sprite sheet, as game code plays it (empty: the same)">
                      <input
                        key={entry.name ?? ''}
                        defaultValue={entry.name ?? ''}
                        placeholder={info.name.length > 9 ? 'name' : info.name}
                        onBlur={(e) => {
                          const name = e.currentTarget.value.trim()
                          if (name !== (entry.name ?? '')) set(chosen.map((c) => (c.clip === info.name ? { ...c, name: name || undefined } : c)))
                        }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                        aria-label={`${info.name} name in the sheet`}
                        className="h-5 w-[64px] rounded border border-line bg-raised px-1 text-2xs text-fg outline-none placeholder:text-fg-faint focus:border-accent"
                      />
                    </Tooltip>
                  ) : null}
                  {entry ? (
                    <Tooltip content="Drawings (empty: chosen from the key poses)">
                      <span className="w-[72px]">
                        <NumberField value={entry.frames ?? plan?.plan.times.length ?? 0} min={1} max={48} step={1} precision={0} unit=" fr" onCommit={(frames) => set(chosen.map((c) => (c.clip === info.name ? { ...c, frames: Math.round(frames) } : c)))} aria-label={`${info.name} drawings`} />
                      </span>
                    </Tooltip>
                  ) : null}
                </div>
              )
            })}
          </div>
        ))}
        {!shown.length ? <p className="py-2 text-xs text-fg-subtle">No animation matches “{query}”.</p> : null}
      </div>
    </Section>
  )
}

function Facts({ prepared, facts, sequence }: { prepared: PreparedBake | null; facts: import('@/store/bake').BakeFacts | null; sequence: SequenceOut | null }) {
  if (!prepared) return null
  const rows: [string, ReactNode][] = [
    ['Frame', `${prepared.canvas.width} × ${prepared.canvas.height} px`],
    ['Colors', `${prepared.classes.length} ramps${facts ? ` · ${facts.colors} colors used` : ''}`],
    ['Directions', prepared.directions.length === 1 && !prepared.directions[0]!.name ? 'one facing (flips)' : `${prepared.directions.length}${prepared.directions.some((d) => d.mirrorOf) ? `, ${prepared.directions.filter((d) => d.mirrorOf).length} mirrored` : ''}`],
    ['Symmetric', prepared.symmetry.symmetric ? 'yes' : `no (${Math.round(prepared.symmetry.mismatch * 100)}% differs)`],
  ]
  if (sequence) rows.push(['Flicker fixed', `${sequence.result.flicker.repaired} px in this animation`])
  if (prepared.thinNames.length) rows.push(['Kept thin', prepared.thinNames.join(', ')])
  if (facts) rows.push(['Sheet', `${facts.width} × ${facts.height} · baked in ${(facts.ms / 1000).toFixed(1)} s`])
  return (
    <Section title="About this pixel art" storageKey="bake.facts" defaultOpen={false} contentClassName="flex flex-col gap-0.5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-2 text-xs">
          <span className="w-[84px] shrink-0 text-fg-subtle">{k}</span>
          <span className="min-w-0 text-fg-muted tabular">{v}</span>
        </div>
      ))}
    </Section>
  )
}
