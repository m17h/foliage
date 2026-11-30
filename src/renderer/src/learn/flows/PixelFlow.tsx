/**
 * "Pixel character from a 3D model", guided: Model › Animations › Look ›
 * Bake › Play it. Every step is a place Foliage already has (Assets, the
 * animation packs, the pixel-art screen, the 2D character behaviors); the
 * flow joins them and keeps each one's full screen a click away ("Open the
 * full screen…"). Started from Add, a character's "Use my own art…", a
 * model's menu, Find and the Make place.
 */
import { useEffect, useMemo, useReducer, useState } from 'react'
import { Box, Check, ChevronLeft, ExternalLink, FileUp, Library, Play, Sparkles, UserRoundPlus } from 'lucide-react'
import { ADVENTURER_CLIPS, buildAdventurer } from '@shared/bake/adventurer'
import { BakeRecipeSchema, builtinLooks, type BakeRecipe } from '@shared/bake'
import { Badge, Button, Checkbox, Dialog, DialogContent, Field, Select, SegmentedControl, Slider, Spinner, toast } from '@/components/ui'
import { bakeController } from '@/bake/controller'
import type { PreparedBake, SequenceOut } from '@/bake/engine'
import { bridge } from '@/lib/bridge'
import { useSpriteSource } from '@/panels/sprites/sprite-assets'
import { cn } from '@/lib/cn'
import { Preview, type PreviewFrames } from '@/panels/bake/Preview'
import { draftFor, placeSprite } from '@/panels/bake/session'
import { ModelThumb } from '@/panels/assets/ModelThumb'
import { getFileIndex } from '@/panels/assets/file-index'
import { importWithPicker } from '@/panels/assets/import'
import { useMotionBrowser } from '@/panels/motion/motion-store'
import { addPlayable2DByHand } from '@/characters2d/actions'
import { swapArt } from '@/characters2d/art'
import { kindForGravity } from '@/characters2d/playable'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { runCommand } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { useBakeStore, bakeStore } from '@/store/bake'
import { editorStore } from '@/store/editor'
import { useProjectStore } from '@/store/project'
import { sceneStore, useSceneStore } from '@/store/scene'
import { learnMemory } from '../memory'
import { PIXEL_STEPS, STEP_TITLES, canGo, initialPixelFlow, isDone, pixelFlow, usualClips, type PixelFlowState, type PixelStep } from './pixel-flow'
import { useFlows } from './store'

const ADVENTURER_PATH = 'assets/models/adventurer.glb'
const MODEL_FILE = /\.(glb|gltf)$/i

const toBase64 = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** The kind of game the open scene is (what look to start from). */
function sceneKind(): 'platformer' | 'top-down' | '3d' {
  const doc = sceneStore.getState().doc
  if (!doc || doc.mode !== '2d') return '3d'
  return kindForGravity(doc.gravity)
}

const PLAYERS = ['PlatformerCharacter', 'TopDownCharacter']
const playerIn = () => sceneStore.getState().doc?.entities.find((e) => PLAYERS.some((p) => (e.components.behaviors as Record<string, unknown> | undefined)?.[p]))

/** The recipe the flow's choices make. */
function recipeOf(state: PixelFlowState): BakeRecipe | null {
  if (!state.model) return null
  const base = draftFor(state.model)
  return BakeRecipeSchema.parse({
    ...base,
    view: state.look.view,
    directions: state.look.directions,
    height: state.look.height,
    ...(state.look.style ? { style: state.look.style } : {}),
    ...(state.clips ? { clips: state.clips.map((clip) => ({ clip })) } : {}),
  })
}

export function PixelFlow() {
  const open = useFlows((s) => s.open === 'pixel-from-3d')
  const request = useFlows((s) => s.request)
  const close = useFlows((s) => s.close)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent title="Pixel character from a 3D model" description="A 3D character baked into pixel art in every direction, then made playable." size="lg" bodyClassName="px-0 pb-0">
        {open ? <Flow key={request} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function Flow() {
  const context = useFlows((s) => s.context)
  const [state, dispatch] = useReducer(pixelFlow, null, () => initialPixelFlow(sceneKind(), context.model ?? null, context.model ? 'project' : null))
  const [prepared, setPrepared] = useState<{ prepared: PreparedBake; sequence: SequenceOut | null } | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [libraryTick, setLibraryTick] = useState(0)
  const motionOpen = useMotionBrowser((s) => s.open)
  // Animations added from the packs: read the model again when the browser closes.
  useEffect(() => {
    if (!motionOpen) setLibraryTick((n) => n + 1)
  }, [motionOpen])

  const recipe = useMemo(() => recipeOf(state), [state])
  const animation = useMemo(() => {
    const names = prepared?.prepared.animations ?? []
    return names.find((a) => /walk/i.test(a)) ?? names.find((a) => /idle/i.test(a)) ?? names[0] ?? null
  }, [prepared])

  // The model read and baked for the preview, whenever a choice changes (debounced).
  useEffect(() => {
    if (!recipe || (state.step !== 'animations' && state.step !== 'look')) return
    let live = true
    setPreparing(true)
    const timer = setTimeout(async () => {
      try {
        const c = bakeController()
        // Animations are listed from the whole model; the look shows only the chosen ones.
        const forList = state.step === 'animations' ? { ...recipe, clips: undefined } : recipe
        const { prepared: p } = await c.prepare(null, forList, state.model!)
        const names = p.animations
        const anim = names.find((a) => /walk/i.test(a)) ?? names.find((a) => /idle/i.test(a)) ?? names[0]
        const direction = p.directions.find((d) => d.name === 'down') ?? p.directions[0]
        const sequence = state.step === 'look' && anim && direction ? await c.engine.sequence(p, anim, direction) : null
        if (!live) return
        setPrepared({ prepared: p, sequence })
        setError(null)
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (live) setPreparing(false)
      }
    }, 160)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [recipe, state.step, state.model, libraryTick])

  const step = state.step
  return (
    <div className="flex flex-col">
      <Steps state={state} onGo={(s) => dispatch({ type: 'go', step: s })} />
      <div className="min-h-[300px] px-5 py-4">
        {step === 'model' ? <ModelStep state={state} onModel={(path, source) => dispatch({ type: 'model', path, source })} /> : null}
        {step === 'animations' ? <AnimationsStep state={state} prepared={prepared?.prepared ?? null} busy={preparing} error={error} onClips={(clips) => dispatch({ type: 'clips', clips })} /> : null}
        {step === 'look' ? <LookStep state={state} prepared={prepared} busy={preparing} error={error} onLook={(patch) => dispatch({ type: 'look', patch })} recipe={recipe} /> : null}
        {step === 'bake' ? <BakeStep state={state} recipe={recipe} onBaked={(r, sheet) => dispatch({ type: 'baked', recipe: r, sheet })} /> : null}
        {step === 'place' ? <PlaceStep state={state} onPlaced={(id) => dispatch({ type: 'placed', id })} /> : null}
      </div>
      <footer className="flex items-center gap-2 border-t border-line px-5 py-3">
        {step !== 'model' && !state.placed ? (
          <Button size="sm" variant="ghost" icon={ChevronLeft} onClick={() => dispatch({ type: 'back' })} disabled={step === 'place' && !!state.sheet && false}>
            Back
          </Button>
        ) : null}
        <span className="flex-1" />
        <DeepLink state={state} recipe={recipe} animation={animation} />
        {step === 'model' || step === 'animations' ? (
          <Button size="sm" variant="primary" disabled={!canGo(state, PIXEL_STEPS[PIXEL_STEPS.indexOf(step) + 1]!) || (step === 'animations' && state.clips?.length === 0)} onClick={() => dispatch({ type: 'next' })}>
            Next
          </Button>
        ) : step === 'look' ? (
          <Button size="sm" variant="primary" disabled={!prepared || !!error} onClick={() => dispatch({ type: 'next' })}>
            Bake it
          </Button>
        ) : step === 'place' && state.placed ? (
          <Button size="sm" variant="primary" icon={Play} onClick={() => { useFlows.getState().close(); requestAnimationFrame(() => runCommand('play.toggle')) }}>
            Play
          </Button>
        ) : null}
      </footer>
    </div>
  )
}

function Steps({ state, onGo }: { state: PixelFlowState; onGo(step: PixelStep): void }) {
  return (
    <nav aria-label="Steps" className="flex items-center gap-1 border-b border-line px-5 pb-3">
      {PIXEL_STEPS.map((s, i) => {
        const active = s === state.step
        const done = isDone(state, s)
        const reachable = canGo(state, s) && !(s === 'bake' && !state.sheet && state.step !== 'bake')
        return (
          <div key={s} className="flex items-center gap-1">
            {i ? <span className="h-px w-3 bg-line" aria-hidden /> : null}
            <button
              type="button"
              disabled={!reachable || !!state.placed}
              aria-current={active ? 'step' : undefined}
              onClick={() => onGo(s)}
              className={cn('flex h-6 items-center gap-1.5 rounded-full px-2 text-xs transition-colors', active ? 'bg-accent-soft text-fg ring-1 ring-accent-line' : done ? 'text-fg-muted hover:bg-hover' : 'text-fg-subtle disabled:opacity-60')}
            >
              <span className={cn('flex size-4 items-center justify-center rounded-full text-2xs tabular', done && !active ? 'bg-success/20 text-success' : 'border border-line-strong')}>{done && !active ? <Check size={10} strokeWidth={2.5} /> : i + 1}</span>
              {STEP_TITLES[s]}
            </button>
          </div>
        )
      })}
    </nav>
  )
}

// --- 1. Model -----------------------------------------------------------------------------------------

function ModelStep({ state, onModel }: { state: PixelFlowState; onModel(path: string, source: 'project' | 'import' | 'builtin'): void }) {
  const files = useProjectStore((s) => s.files)
  const models = useMemo(() => getFileIndex(files).all.filter((n) => n.kind === 'file' && MODEL_FILE.test(n.path)).map((n) => n.path), [files])
  const [busy, setBusy] = useState<'import' | 'builtin' | null>(null)

  const useBuiltin = async () => {
    setBusy('builtin')
    try {
      if (!models.includes(ADVENTURER_PATH)) {
        const result = await bridge.invoke('project:writeBytes', ADVENTURER_PATH, toBase64(buildAdventurer()))
        if (!result.ok) throw new Error(result.error)
        await useProjectStore.getState().refreshFiles()
      }
      onModel(ADVENTURER_PATH, 'builtin')
    } catch (e) {
      toast.error('The built-in adventurer could not be written', { description: String(e) })
    } finally {
      setBusy(null)
    }
  }
  const importOne = async () => {
    setBusy('import')
    try {
      const paths = await importWithPicker('assets/models')
      const model = paths.find((p) => MODEL_FILE.test(p))
      if (model) onModel(model, 'import')
      else if (paths.length) toast('That was not a 3D model', { description: 'Choose a .glb or .gltf file (a humanoid with a skeleton works best).' })
    } finally {
      setBusy(null)
    }
  }
  const askAI = () => {
    learnMemory.getState().markTried('character.from-3d')
    useFlows.getState().close()
    draftAgentRequest('Model a humanoid 3D character for my game in Blender, on the engine’s skeleton so the animation packs fit it: a knight with no helmet and a red cloak. Then turn it into pixel art (model_to_pixel_art) with idle, walk, run, attack and hurt, and make it the playable character.')
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">Which 3D character becomes pixel art? Any humanoid works; the bake turns it into sprites in every direction.</p>
      <div className="grid grid-cols-3 gap-2">
        {/* oxlint-disable-next-line react/rules-of-hooks -- not a React hook: a plain function whose name starts with "use" */}
        <Choice icon={UserRoundPlus} title="Built-in adventurer" line="Sword, cape and 12 animations, made by Foliage." busy={busy === 'builtin'} selected={state.source === 'builtin'} onClick={() => void useBuiltin()} testid="flow-builtin" />
        <Choice icon={FileUp} title="Import a model…" line=".glb or .gltf from your computer." busy={busy === 'import'} selected={state.source === 'import'} onClick={() => void importOne()} />
        <Choice icon={Sparkles} title="Ask the AI to model one" line="It models it in Blender, then bakes it." onClick={askAI} accent />
      </div>
      {models.length ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-2xs font-medium text-fg-subtle">Or one already in this project</span>
          <div className="flex flex-wrap gap-2">
            {models.slice(0, 12).map((path) => (
              <button
                key={path}
                type="button"
                onClick={() => onModel(path, path === ADVENTURER_PATH ? 'builtin' : 'project')}
                className={cn('flex w-[92px] flex-col items-center gap-1 rounded-md border p-1.5 text-2xs', state.model === path ? 'border-accent bg-accent-soft text-fg' : 'border-line text-fg-muted hover:border-line-strong')}
                title={path}
              >
                <ModelThumb path={path} box={64} className="size-16" />
                <span className="w-full truncate text-center">{path.split('/').pop()}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Choice({ icon: Icon, title, line, onClick, busy, selected, accent, testid }: { icon: typeof Box; title: string; line: string; onClick(): void; busy?: boolean; selected?: boolean; accent?: boolean; testid?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      data-testid={testid}
      className={cn('flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors', selected ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong hover:bg-hover')}
    >
      <span className={cn('flex size-7 items-center justify-center rounded-md', accent ? 'bg-accent-soft text-accent' : 'bg-raised text-fg-muted')}>{busy ? <Spinner size={14} /> : <Icon size={15} strokeWidth={1.75} />}</span>
      <span className="text-sm font-medium text-fg">{title}</span>
      <span className="text-xs text-fg-subtle">{line}</span>
    </button>
  )
}

// --- 2. Animations ------------------------------------------------------------------------------------

function AnimationsStep({ state, prepared, busy, error, onClips }: { state: PixelFlowState; prepared: PreparedBake | null; busy: boolean; error: string | null; onClips(clips: string[] | null): void }) {
  const all = prepared?.template.clipInfo.map((c) => c.name) ?? []
  const chosen = state.clips ?? all
  const usual = usualClips(all)
  const browse = () => state.model && useMotionBrowser.getState().show({ ids: [], model: state.model })
  // The built-in adventurer starts with its usual set, not all twelve.
  useEffect(() => {
    if (state.clips === null && all.length > 8 && usual.length) onClips(usual)
  }, [all.length]) // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p className="text-sm text-warning">{error}</p>
  if (!prepared) return <Loading text="Reading the model…" />
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">Which animations should the pixel art have? Each one you keep is drawn in every direction.</p>
      {all.length ? (
        <>
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="secondary" disabled={!usual.length} onClick={() => onClips(usual)}>
              The usual set
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onClips(null)}>
              All {all.length}
            </Button>
            {prepared.template.skinned ? (
              <Button size="sm" variant="ghost" icon={Library} onClick={browse} className="ml-auto">
                Add from the animation packs…
              </Button>
            ) : null}
          </div>
          <div className="grid max-h-56 grid-cols-3 gap-x-3 gap-y-1 overflow-y-auto rounded-md border border-line p-2">
            {all.map((name) => (
              <Checkbox key={name} label={name} checked={chosen.includes(name)} onCheckedChange={(on) => onClips(on ? all.filter((n) => n === name || chosen.includes(n)) : chosen.filter((n) => n !== name))} />
            ))}
          </div>
          <p className="text-xs text-fg-subtle">{chosen.length} of {all.length} chosen{busy ? ' · reading…' : ''}. Names with idle, walk, run, jump, attack or hurt are played by the character by themselves.</p>
        </>
      ) : (
        <div className="flex flex-col items-start gap-2 rounded-md border border-line p-3">
          <p className="text-sm text-fg-muted">This model has no animations yet.</p>
          {prepared.template.skinned ? (
            <Button size="sm" variant="secondary" icon={Library} onClick={browse}>
              Add from the animation packs…
            </Button>
          ) : (
            <p className="text-xs text-fg-subtle">It has no skeleton, so it bakes as a still picture (good for props and buildings).</p>
          )}
        </div>
      )}
    </div>
  )
}

// --- 3. Look ------------------------------------------------------------------------------------------

function LookStep({ state, prepared, busy, error, onLook, recipe }: { state: PixelFlowState; prepared: { prepared: PreparedBake; sequence: SequenceOut | null } | null; busy: boolean; error: string | null; onLook(patch: Partial<PixelFlowState['look']>): void; recipe: BakeRecipe | null }) {
  const frames: PreviewFrames | null = useMemo(() => {
    const p = prepared?.prepared
    const s = prepared?.sequence
    return p && s ? { width: p.canvas.width, height: p.canvas.height, rgba: s.rgba, normals: s.result.frames.map((f) => f.normal), repeats: s.plan.repeats, fps: s.plan.fps, loop: s.plan.loop, pivot: p.canvas.pivot } : null
  }, [prepared])
  const looks = useMemo(() => builtinLooks().map((l) => ({ value: l.id, label: l.label })), [])
  void recipe
  return (
    <div className="flex gap-4">
      <div className="relative flex w-[260px] shrink-0 flex-col gap-1.5">
        <div className="relative h-[220px] overflow-hidden rounded-md border border-line">
          <Preview frames={frames} background="grass" light={false} playing drawing={0} className="size-full" />
          {busy ? (
            <span className="absolute top-2 right-2 flex items-center gap-1 rounded-md bg-overlay/90 px-1.5 py-0.5 text-2xs text-fg-muted">
              <Spinner size={10} /> Updating
            </span>
          ) : null}
        </div>
        <SceneArtCompare frames={frames} />
        {error ? <p className="text-xs text-warning">{error}</p> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 [--field-label-width:76px]">
        <Field label="View" hint="How the game sees it">
          <SegmentedControl
            aria-label="View"
            fullWidth
            value={state.look.view}
            onValueChange={(view: 'side' | 'topdown' | 'isometric') => onLook({ view })}
            options={[
              { value: 'side', label: 'Side', tooltip: 'From the side: platformers' },
              { value: 'topdown', label: 'Top', tooltip: 'From above and in front: RPGs' },
              { value: 'isometric', label: 'Iso', tooltip: 'Isometric: strategy and city games' },
            ]}
          />
        </Field>
        <Field label="Directions">
          <SegmentedControl
            aria-label="Directions"
            fullWidth
            value={String(state.look.directions)}
            onValueChange={(v: string) => onLook({ directions: Number(v) as 1 | 4 | 8 })}
            options={[
              { value: '1', label: '1', tooltip: 'One facing (the game flips it)' },
              { value: '4', label: '4' },
              { value: '8', label: '8' },
            ]}
          />
        </Field>
        <Field label="Size" hint="Its height in pixels">
          <Slider aria-label="Size in pixels" value={state.look.height} min={16} max={96} step={2} withInput unit=" px" onCommit={(v) => onLook({ height: Math.round(v) })} onChangeEnd={(v) => onLook({ height: Math.round(v) })} />
        </Field>
        <Field label="Style" hint="Palette and outline">
          <Select aria-label="Style" className="w-full" value={state.look.style ?? looks[0]!.value} options={looks} onValueChange={(style) => onLook({ style })} />
        </Field>
        <p className="mt-1 text-xs text-fg-subtle">
          {frames ? `${frames.width} × ${frames.height} px per drawing, ${state.look.directions === 1 ? 'one facing' : `${state.look.directions} directions`}.` : ''} Outline, shading, colors and touch-ups are on the full pixel-art screen.
        </p>
      </div>
    </div>
  )
}

/** The baked drawing beside the scene's own art, pixel for pixel, so the sizes can be matched. */
function SceneArtCompare({ frames }: { frames: PreviewFrames | null }) {
  // The scene's own art (anything but a player), the engine's built-in ground included.
  const sprite = useSceneStore((s) => s.doc?.entities.find((e) => e.components.sprite?.image && !PLAYERS.some((p) => (e.components.behaviors as Record<string, unknown> | undefined)?.[p]))?.components.sprite?.image ?? '')
  const source = useSpriteSource(sprite)
  const art = source.status === 'ready' ? { bitmap: source.image.bitmap, rect: source.frames[0] } : null
  const [ref, setRef] = useState<HTMLCanvasElement | null>(null)
  useEffect(() => {
    if (!ref || !frames || !art?.rect) return
    const rect = art.rect
    const ctx = ref.getContext('2d')!
    const tallest = Math.max(frames.height, rect.height)
    // Whole pixels, as big as fits.
    const scale = Math.max(1, Math.min(3, Math.floor(104 / tallest)))
    ref.width = 260
    ref.height = tallest * scale + 12
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, ref.width, ref.height)
    const c = document.createElement('canvas')
    c.width = frames.width
    c.height = frames.height
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(frames.rgba[0]!), frames.width, frames.height), 0, 0)
    const floor = ref.height - 6
    ctx.drawImage(c, 8, floor - frames.height * scale, frames.width * scale, frames.height * scale)
    const w = Math.min(rect.width, Math.floor((ref.width - 20 - frames.width * scale) / scale))
    ctx.drawImage(art.bitmap, rect.x, rect.y, w, rect.height, 16 + frames.width * scale, floor - rect.height * scale, w * scale, rect.height * scale)
  }, [ref, frames, art?.bitmap, art?.rect])
  if (!frames || !art?.rect) return null
  return (
    <div className="flex flex-col gap-0.5">
      <canvas ref={setRef} className="w-full rounded-md bg-raised [image-rendering:pixelated]" aria-label="The pixel art beside the scene’s art" />
      <span className="text-2xs text-fg-subtle">Beside your scene’s art, pixel for pixel</span>
    </div>
  )
}

// --- 4. Bake ------------------------------------------------------------------------------------------

function BakeStep({ state, recipe, onBaked }: { state: PixelFlowState; recipe: BakeRecipe | null; onBaked(recipe: string, sheet: string): void }) {
  const [path, setPath] = useState<string | null>(state.recipe)
  const [error, setError] = useState<string | null>(null)
  const status = useBakeStore((s) => (path ? s.statuses[path] : undefined))
  useEffect(() => {
    if (state.recipe || !recipe || !state.model) return
    let live = true
    void (async () => {
      try {
        const c = bakeController()
        const created = await c.createRecipe(state.model!, recipe)
        if (live) setPath(created)
        const report = await c.bakeQueued(created)
        learnMemory.getState().markTried('character.from-3d')
        if (live) onBaked(created, report.outputs.sheet)
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      live = false
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const done = status?.done ?? 0
  const total = status?.total ?? 0
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      {error ? (
        <p className="text-sm text-warning">{error}</p>
      ) : (
        <>
          <Spinner size={18} />
          <p className="text-sm text-fg">Baking {state.look.directions === 1 ? 'one facing' : `${state.look.directions} directions`}{state.clips ? ` of ${state.clips.length} animations` : ''}…</p>
          <div className="h-1.5 w-64 overflow-hidden rounded-full bg-raised">
            <div className="h-full bg-accent transition-[width]" style={{ width: total ? `${Math.round((done / total) * 100)}%` : '8%' }} />
          </div>
          <p className="text-xs text-fg-subtle tabular">{total ? `${done} of ${total}` : 'Getting ready'} · it keeps going if you close this</p>
        </>
      )}
    </div>
  )
}

// --- 5. Play it -----------------------------------------------------------------------------------------

function PlaceStep({ state, onPlaced }: { state: PixelFlowState; onPlaced(id: string): void }) {
  const context = useFlows((s) => s.context)
  const mode = useSceneStore((s) => s.doc?.mode ?? null)
  const [busy, setBusy] = useState(false)
  const existing = context.characterIds?.length ? null : playerIn()
  const targets = context.characterIds?.length ? context.characterIds : null
  const sheet = state.sheet!

  const put = async (ids: string[]) => {
    setBusy(true)
    try {
      await swapArt(ids, sheet)
      sceneStore.getState().select(ids)
      editorStore.getState().setPanelVisible('inspector', true)
      onPlaced(ids[0]!)
    } finally {
      setBusy(false)
    }
  }
  const addNew = async () => {
    const id = addPlayable2DByHand()
    if (id) await put([id])
  }
  const place3d = () => {
    const name = state.model!.split('/').pop()!.replace(MODEL_FILE, '')
    const id = placeSprite(sheet, '', name)
    if (id) onPlaced(id)
  }

  if (state.placed) {
    const kind = mode === '2d' ? sceneKind() : null
    return (
      <div className="flex flex-col gap-2 py-6">
        <p className="flex items-center gap-2 text-md font-semibold text-fg">
          <Check size={16} className="text-success" /> Your pixel character is in the scene
        </p>
        <p className="text-sm text-fg-muted">
          {kind ? (kind === 'platformer' ? 'Press Play: A and D (or the arrows) run, Space jumps.' : 'Press Play: WASD (or the arrows) walk, Shift runs.') : 'It stands where the view looks.'}
        </p>
        <p className="text-sm text-fg-muted">
          How it moves is on its card: <span className="text-fg">Inspector, {kind === 'platformer' ? 'Platformer Character' : 'Top Down Character'}</span>. Its animations are chosen by their names, under “Which animation plays when”.
        </p>
        <p className="text-xs text-fg-subtle">The sprites re-bake by themselves when the model or its recipe ({state.recipe}) changes.</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-center gap-2 text-sm text-fg">
        <Badge variant="success">Baked</Badge> {sheet}
      </p>
      {mode === '2d' ? (
        <div className="flex flex-col items-start gap-2">
          {targets ? (
            <Button variant="primary" loading={busy} onClick={() => void put([...targets])}>
              Use it on the character
            </Button>
          ) : existing ? (
            <>
              <Button variant="primary" loading={busy} onClick={() => void put([existing.id])}>
                Put it on {existing.name}
              </Button>
              <Button variant="ghost" onClick={() => void addNew()}>
                Add a new playable character instead
              </Button>
            </>
          ) : (
            <Button variant="primary" loading={busy} onClick={() => void addNew()} data-testid="flow-make-playable">
              Make it the playable character
            </Button>
          )}
          <p className="text-xs text-fg-subtle">It keeps the engine’s movement and camera; the art and its collision change.</p>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <Button variant="primary" onClick={place3d}>
            Place it in the scene
          </Button>
          <p className="text-xs text-fg-subtle">In a 3D scene it stands as a flat sprite. Pixel characters play best in a 2D scene.</p>
        </div>
      )}
    </div>
  )
}

// --- the way to each step's full screen -------------------------------------------------------------------

function DeepLink({ state, recipe, animation }: { state: PixelFlowState; recipe: BakeRecipe | null; animation: string | null }) {
  const close = useFlows((s) => s.close)
  const openBake = () => {
    if (!state.model || !recipe) return
    close()
    bakeStore.getState().setSession({ request: Date.now(), modelPath: state.model, recipePath: state.recipe, draft: recipe, animation, direction: '', entityIds: [] })
    shellStore.getState().setScreen('bake', state.recipe ?? state.model)
  }
  if (state.step === 'model')
    return (
      <Button size="sm" variant="ghost" trailingIcon={ExternalLink} onClick={() => { close(); editorStore.getState().showBottomTab('assets') }}>
        Assets
      </Button>
    )
  if (state.step === 'look' || state.step === 'bake' || (state.step === 'place' && state.recipe))
    return (
      <Button size="sm" variant="ghost" trailingIcon={ExternalLink} onClick={openBake} disabled={!recipe}>
        Full pixel-art screen
      </Button>
    )
  return null
}

function Loading({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 py-10 text-sm text-fg-subtle">
      <Spinner size={14} /> {text}
    </div>
  )
}

/** For tests and the AI's reference: the built-in body's animation names. */
export const BUILTIN_BODY_CLIPS = ADVENTURER_CLIPS
