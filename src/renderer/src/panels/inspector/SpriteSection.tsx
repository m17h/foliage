/**
 * Sprite section: a live preview of the flat image, the image (or sprite
 * sheet) it shows, which frame or animation, and how it is drawn. Image and
 * frame fields need the file, so they are shown when every selected sprite
 * uses the same image; the drawing options work for any selection.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent, ReactNode } from 'react'
import { ChevronDown, GalleryThumbnails, ImagePlus, Pause, Play, TriangleAlert, WandSparkles, X, Brush } from 'lucide-react'
import type { SpriteBillboard, SpriteComponent } from '@shared/scene'
import { frameIndex } from '@shared/sprite'
import { builtinSpriteName, isBuiltinSprite } from '@shared/character2d/placeholder'
import type { FrameRect } from '@shared/sprite'
import {
  Button,
  Field,
  IconButton,
  More,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Spinner,
  buttonFieldSurface,
  toast,
} from '@/components/ui'
import type { SelectOptionEntry } from '@/components/ui'
import { getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { useSceneStore } from '@/store/scene'
import { isSpriteSource } from '../assets/file-types'
import { assignSpriteImage } from '../sprites/assign'
import { AssetThumb } from '../sprites/AssetThumb'
import { openSpriteEditor } from '../sprites/editor-store'
import { openCharacterEditor } from '../character/character-store'
import { openPixelStudio } from '../pixel/studio-store'
import { usePixelDocForSprite } from '../pixel/sprite-link'
import { animationNames, directionalClip, sheetDirections, spriteEditAction } from './sprite-model'
import { FrameView, useAnimationClock } from '../sprites/FrameView'
import { ImagePicker } from '../sprites/ImagePicker'
import { metersLabel } from '../sprites/sheet-geometry'
import { basename, resolveRefs } from '../sprites/sheet-model'
import { useSpriteSource } from '../sprites/sprite-assets'
import type { SpriteSource } from '../sprites/sprite-assets'
import { BoundCheckbox, BoundColor, BoundNumber, BoundSelect, BoundSlider, useBoundGesture } from './bound-fields'
import { useEntitySlice } from './edit'
import { SpriteDissolveFields } from './SpriteDissolveFields'
import { SpriteCyclesField } from './SpriteCyclesField'
import { SpriteSwayFields, SpriteSwayMoreFields, swayMoreChanged } from './SpriteSwayFields'
import { ComponentSectionShell, RANGES, SectionNote, changed, labelFor, resetComponent, setField } from './section-kit'

const R = RANGES.sprite
const NONE = '\u0000none'

const BILLBOARD_OPTIONS: SelectOptionEntry<SpriteBillboard>[] = [
  { value: 'none', label: 'Stays as placed' },
  { value: 'camera', label: 'Always faces the camera' },
  { value: 'upright', label: 'Faces the camera, stays upright' },
]

const BILLBOARD_HELP: Record<SpriteBillboard, string> = {
  none: 'Keeps the rotation you give it, like a sign on a wall.',
  camera: 'Turns fully towards the camera, like a particle or a floating icon.',
  upright: 'Turns to face the camera but stays standing, like a character in a 2.5D game.',
}

// --- drag and drop ------------------------------------------------------------------

type DropState = 'none' | 'ok' | 'bad'

/** Accepts images and sprite sheets dragged from Assets; shows whether the file can be used while hovering. */
function useImageDrop(onDrop: (path: string) => void) {
  const [state, setState] = useState<DropState>('none')
  const depth = useRef(0)
  const judge = (event: DragEvent): DropState => {
    if (!hasAssetDrag(event.dataTransfer)) return 'none'
    const peek = peekAssetDrag()
    return !peek || isSpriteSource(peek.path) ? 'ok' : 'bad'
  }
  return {
    state,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        const next = judge(event)
        if (next === 'none') return
        depth.current++
        setState(next)
      },
      onDragOver: (event: DragEvent) => {
        const next = judge(event)
        if (next === 'none') return
        event.preventDefault()
        event.dataTransfer.dropEffect = next === 'ok' ? 'copy' : 'none'
      },
      onDragLeave: () => {
        depth.current = Math.max(0, depth.current - 1)
        if (!depth.current) setState('none')
      },
      onDrop: (event: DragEvent) => {
        depth.current = 0
        setState('none')
        const payload = getAssetDrag(event.dataTransfer)
        if (!payload) return
        event.preventDefault()
        if (!isSpriteSource(payload.path)) {
          toast.warning('That file can’t be shown as a sprite', { description: 'Use a PNG, JPEG, WebP or GIF image, or a sprite sheet.' })
          return
        }
        onDrop(payload.path)
      },
    },
  }
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

// --- preview ----------------------------------------------------------------------------

const PREVIEW_H = 128

function Preview({
  source,
  sprite,
  frames,
  dropState,
  onChoose,
}: {
  source: SpriteSource
  sprite: SpriteComponent | null
  frames: FrameRect[]
  dropState: DropState
  onChoose: () => void
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [playing, setPlaying] = useState(true)
  const ready = source.status === 'ready' ? source : null
  // The clip for the facing direction (or its mirror source), like the game plays it.
  const clip = ready && sprite?.animation ? directionalClip(ready.sheet, sprite.animation, sprite.direction) : undefined
  const clipFrames = clip && ready ? resolveRefs(ready.sheet, clip.frames, frames.length).filter((i) => i >= 0) : []
  const speed = sprite?.speed ?? 1
  const [step] = useAnimationClock(clipFrames.length, (clip?.fps ?? 0) * speed, playing && speed > 0, clip?.loop ?? true, `${sprite?.animation}|${source.status === 'ready' ? source.path : ''}`)
  const still = ready && sprite ? frameIndex(ready.sheet, sprite.frame, frames.length) : -1
  const shown = clip && clipFrames.length ? clipFrames[step]! : still
  const rect = shown >= 0 ? frames[shown] : undefined
  const ppu = ready?.sheet.pixelsPerUnit ?? 100

  let body: ReactNode
  if (source.status === 'empty') {
    body = (
      <button
        type="button"
        onClick={onChoose}
        className="flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-md text-fg-subtle hover:text-fg-muted"
      >
        <ImagePlus size={20} strokeWidth={1.5} aria-hidden />
        <span className="text-xs">Drop an image here, or choose one</span>
      </button>
    )
  } else if (source.status === 'loading') {
    body = (
      <div className="flex h-full items-center justify-center">
        <Spinner size={14} label="Loading image" />
      </div>
    )
  } else if (!ready) {
    body = (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-warning">
        <TriangleAlert size={18} strokeWidth={1.75} aria-hidden />
        <span className="text-xs">{source.status === 'invalid' ? 'This sprite sheet can’t be read' : 'Image not found'}</span>
      </div>
    )
  } else {
    body = (
      <>
        <FrameView
          image={ready.image.bitmap}
          rect={rect ?? null}
          width={Math.max(1, width - 2)}
          height={PREVIEW_H - 2}
          pixelArt={ready.sheet.filter === 'pixel'}
          flipX={sprite?.flipX}
          flipY={sprite?.flipY}
          tint={sprite?.color}
          opacity={sprite?.opacity}
          className="mx-auto"
        />
        <div className="pointer-events-none absolute inset-x-1.5 bottom-1 flex items-end justify-between gap-2 text-2xs text-fg-muted tabular">
          <span className="truncate rounded-sm bg-black/55 px-1 leading-4">
            {clip ? `${sprite?.animation} · ${clipFrames.length ? step + 1 : 0}/${clipFrames.length}` : frames.length > 1 ? `Frame ${shown + 1} of ${frames.length}` : `${ready.image.width} × ${ready.image.height} px`}
          </span>
          {rect ? (
            <span className="shrink-0 rounded-sm bg-black/55 px-1 leading-4" title="Size in the world at scale 1 (pixels ÷ pixels per unit)">
              {metersLabel(rect.width, ppu)} × {metersLabel(rect.height, ppu)}
            </span>
          ) : null}
        </div>
        {clip && clipFrames.length > 1 ? (
          <div className="absolute top-1 right-1">
            <IconButton
              label={playing ? 'Pause preview' : 'Play preview'}
              icon={playing ? Pause : Play}
              variant="subtle"
              onClick={() => setPlaying((p) => !p)}
            />
          </div>
        ) : null}
      </>
    )
  }

  return (
    <div
      ref={ref}
      className={cn(
        'sprite-checker relative mb-1 overflow-hidden rounded-md border',
        source.status === 'empty' ? 'border-dashed border-line-strong' : 'border-line',
        dropState === 'ok' && 'border-accent ring-1 ring-accent-line',
        dropState === 'bad' && 'border-danger',
      )}
      style={{ height: PREVIEW_H }}
    >
      {body}
    </div>
  )
}

// --- image field ---------------------------------------------------------------------------

function sourceSummary(source: SpriteSource): string | null {
  if (source.status !== 'ready') return null
  const count = source.frames.length
  const anims = Object.keys(source.sheet.animations).length
  if (source.kind === 'sheet')
    return `Sprite sheet · ${count} ${count === 1 ? 'frame' : 'frames'}${anims ? ` · ${anims} ${anims === 1 ? 'animation' : 'animations'}` : ''}`
  return `Image · ${source.image.width} × ${source.image.height} px`
}

function ImageField({
  ids,
  image,
  mixed,
  open,
  setOpen,
  dropState,
}: {
  ids: readonly string[]
  image: string
  mixed: boolean
  open: boolean
  setOpen: (open: boolean) => void
  dropState: DropState
}) {
  const pixelDoc = usePixelDocForSprite(image && !mixed ? image : null)
  const pick = (path: string | null) => {
    setOpen(false)
    void assignSpriteImage(ids, path ?? '')
  }
  return (
    <Field label="Image" hint="The picture this object shows: an image file, or a sprite sheet with frames and animations">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={mixed ? 'Image: mixed' : image ? `Image: ${basename(image)}` : 'Image: none'}
            className={cn(
              buttonFieldSurface,
              'flex h-6 min-w-0 flex-1 items-center gap-1.5 pr-1 pl-0.5 text-left text-sm',
              dropState === 'ok' && 'border-accent',
              dropState === 'bad' && 'border-danger',
            )}
          >
            {image && !mixed ? <AssetThumb path={image} box={20} badge={false} /> : <span className="size-5 shrink-0" />}
            <span className={cn('min-w-0 flex-1 truncate', mixed || !image ? 'text-fg-subtle' : 'text-fg')}>
              {mixed ? 'Mixed' : image ? (isBuiltinSprite(image) ? builtinSpriteName(image) : basename(image)) : 'Choose an image…'}
            </span>
            <ChevronDown size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
          </button>
        </PopoverTrigger>
        <PopoverContent padded={false} align="start" className="w-[min(340px,calc(100vw-32px))]">
          {open ? <ImagePicker value={mixed ? null : image} onPick={pick} allowNone aria-label="Images and sprite sheets" /> : null}
        </PopoverContent>
      </Popover>
      {image && !mixed ? (
        <>
          {pixelDoc ? <IconButton label="Edit pixel art…" icon={Brush} onClick={() => openPixelStudio(pixelDoc)} /> : null}
          <IconButton label={spriteEditAction(image).label} icon={GalleryThumbnails} onClick={() => editSprite(image, ids)} />
          <IconButton label="Clear image" icon={X} onClick={() => pick(null)} />
        </>
      ) : null}
    </Field>
  )
}

// --- frame picker ---------------------------------------------------------------------------

const CELL = 36

function FramePicker({
  source,
  value,
  onPick,
}: {
  source: Extract<SpriteSource, { status: 'ready' }>
  value: number
  onPick: (index: number) => void
}) {
  const list = source.sheet.frames?.type === 'list' ? source.sheet.frames.frames : null
  const scrollRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState<ReadonlySet<number>>(() => new Set())
  const [focus, setFocus] = useState(value)
  useEffect(() => setFocus(value), [value])

  // Draw only cells that are scrolled into view (sheets can have thousands of frames).
  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const observer = new IntersectionObserver(
      (entries) =>
        setVisible((prev) => {
          let next: Set<number> | null = null
          for (const entry of entries) {
            const index = Number((entry.target as HTMLElement).dataset.index)
            if (entry.isIntersecting && !prev.has(index)) (next ??= new Set(prev)).add(index)
          }
          return next ?? prev
        }),
      { root, rootMargin: '80px' },
    )
    root.querySelectorAll('[data-index]').forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [source.frames.length])

  const columnsOf = () => Math.max(1, Math.floor(((scrollRef.current?.clientWidth ?? CELL) + 2) / (CELL + 2)))
  const onKeyDown = (event: KeyboardEvent) => {
    const count = source.frames.length
    const deltas: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columnsOf(), ArrowUp: -columnsOf() }
    let next: number | null = null
    if (event.key in deltas) next = Math.max(0, Math.min(count - 1, focus + deltas[event.key]!))
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    if (next === null) return
    event.preventDefault()
    onPick(next)
    setFocus(next)
    scrollRef.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus()
  }

  return (
    <div
      ref={scrollRef}
      role="radiogroup"
      aria-label="Frame"
      onKeyDown={onKeyDown}
      className="flex max-h-[118px] min-w-0 flex-1 flex-wrap gap-0.5 overflow-y-auto rounded-md border border-line bg-raised p-0.5"
    >
      {source.frames.map((rect, index) => {
        const selected = index === value
        const name = list?.[index]?.name
        return (
          <button
            key={index}
            type="button"
            role="radio"
            data-index={index}
            aria-checked={selected}
            aria-label={name ? `Frame ${index}: ${name}` : `Frame ${index}`}
            title={name ? `${index}: ${name}` : `Frame ${index}`}
            tabIndex={index === focus ? 0 : -1}
            onClick={() => onPick(index)}
            className={cn(
              'sprite-checker sprite-checker-sm relative flex shrink-0 items-center justify-center rounded-sm outline-offset-1',
              selected ? 'ring-2 ring-accent' : 'hover:ring-1 hover:ring-line-strong',
            )}
            style={{ width: CELL, height: CELL }}
          >
            {visible.has(index) ? (
              <FrameView image={source.image.bitmap} rect={rect} width={CELL - 4} height={CELL - 4} pixelArt={source.sheet.filter === 'pixel'} />
            ) : null}
            <span className="absolute top-0 left-0.5 text-2xs leading-3 text-fg-subtle tabular [text-shadow:0_0_2px_#000]">{index}</span>
          </button>
        )
      })}
    </div>
  )
}

// --- section ---------------------------------------------------------------------------------

/** Opens the frame editor, or the character editor for a layered character. */
function editSprite(path: string, ids: readonly string[]) {
  if (spriteEditAction(path).rig) openCharacterEditor(path)
  else openSpriteEditor(path, { entityIds: [...ids] })
}

function useSpriteGesture<V>(ids: readonly string[], field: keyof SpriteComponent) {
  return useBoundGesture<V>(ids, labelFor(ids, 'sprite'), setField('sprite', field))
}

export const SpriteSection = memo(function SpriteSection({ ids }: { ids: readonly string[] }) {
  const comps = useEntitySlice(ids, (e) => e.components.sprite).filter((c): c is SpriteComponent => !!c)
  const sceneMode = useSceneStore((s) => s.doc?.mode ?? '3d')
  const standSorted = useSceneStore((s) => s.doc?.mode === '2d' && s.doc?.sort2d === 'feet')
  const label = labelFor(ids, 'sprite')
  const pick = <F extends keyof SpriteComponent>(f: F) => comps.map((c) => c[f])
  const primary = comps[comps.length - 1] ?? null
  const images = pick('image')
  const image = primary?.image ?? ''
  const sameImage = images.every((i) => i === image)
  const source = useSpriteSource(sameImage ? image : '')
  const ready = source.status === 'ready' ? source : null
  const frames = ready?.frames ?? []
  const [pickerOpen, setPickerOpen] = useState(false)
  const drop = useImageDrop((path) => void assignSpriteImage(ids, path))

  // Clips drawn per facing ("walk@up") are one animation here; the Direction field picks the facing.
  const directions = ready ? sheetDirections(ready.sheet) : []
  const animations = ready ? animationNames(ready.sheet, directions) : []
  const clipOf = (name: string) => (ready ? directionalClip(ready.sheet, name, null) : undefined)
  const directionValues = pick('direction').map((d) => d ?? '')
  const direction = directionValues[0] ?? ''
  const sameDirection = directionValues.every((d) => d === direction)
  const directionGesture = useSpriteGesture<string | undefined>(ids, 'direction')
  const animationValues = pick('animation')
  const animation = primary?.animation ?? ''
  const sameAnimation = animationValues.every((a) => a === animation)
  const animationGesture = useSpriteGesture<string>(ids, 'animation')
  const frameGesture = useSpriteGesture<number | string>(ids, 'frame')
  const frameValues = pick('frame')
  const sameFrame = frameValues.every((f) => f === primary?.frame)
  const frameAt = ready && primary ? frameIndex(ready.sheet, primary.frame, frames.length) : -1
  const autoplays = pick('autoplay')
  const animating = sameImage && animation !== '' && sameAnimation
  const showFrame = ready && frames.length > 1 && (!animating || autoplays.some((a) => !a))
  const billboards = pick('billboard')
  const showFacing = sceneMode === '3d' || billboards.some((b) => b !== 'none')
  const facing = billboards[billboards.length - 1]
  const missingAnimation = ready && animating && !animations.includes(animation)

  const fixWithAi = (problem: string) =>
    draftAgentRequest(`The sprite sheet ${image} ${problem} Please fix the file so it follows the sprite sheet format.`)

  return (
    <ComponentSectionShell componentKey="sprite" ids={ids} onReset={() => resetComponent('sprite', ids, 'image')}>
      <div {...drop.handlers} className="flex flex-col gap-1">
        {sameImage ? (
          <Preview source={source} sprite={primary} frames={frames} dropState={drop.state} onChoose={() => setPickerOpen(true)} />
        ) : null}
        <ImageField ids={ids} image={image} mixed={!sameImage} open={pickerOpen} setOpen={setPickerOpen} dropState={drop.state} />
      </div>
      {!sameImage ? <SectionNote>These objects show different images. Frame and animation are set per image.</SectionNote> : null}
      {sameImage && ready ? <SectionNote>{sourceSummary(source)}</SectionNote> : null}
      {source.status === 'missing' ? (
        <SectionNote tone="warning">
          {source.what === 'image'
            ? `The sheet’s image ${source.imagePath ?? ''} is missing. It may have been moved or deleted.`
            : `${basename(source.path)} is missing. It may have been moved, renamed or deleted.`}
        </SectionNote>
      ) : null}
      {source.status === 'unsupported' ? (
        <SectionNote tone="warning">{basename(source.path)} can’t be shown as a sprite. Use a PNG, JPEG, WebP or GIF image, or a sprite sheet.</SectionNote>
      ) : null}
      {source.status === 'invalid' ? (
        <>
          <SectionNote tone="warning">This sprite sheet has a mistake and can’t be read: {source.error.split('\n')[0]}</SectionNote>
          <div className="flex gap-2">
            <span aria-hidden className="w-[var(--field-label-width,80px)] shrink-0" />
            <div className="flex gap-1.5">
              <Button size="sm" variant="accent" icon={WandSparkles} onClick={() => fixWithAi(`can't be read: ${source.error}`)}>
                Fix with AI
              </Button>
              <Button size="sm" variant="secondary" onClick={() => editSprite(image, ids)}>
                {spriteEditAction(image).label}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {ready && (animations.length > 0 || animating) ? (
        <Field label="Animation" hint="Which animation of the sprite sheet plays">
          <Select<string>
            value={sameAnimation ? animation || NONE : undefined}
            mixed={!sameAnimation}
            options={[
              { value: NONE, label: 'None (one frame)' },
              ...(animations.length ? (['separator'] as const) : []),
              ...animations.map((name) => {
                const clip = clipOf(name)!
                return { value: name, label: `${name}  ·  ${clip.frames.length} fr, ${clip.fps} fps` }
              }),
              ...(missingAnimation ? [{ value: animation, label: `${animation} (missing)`, disabled: true }] : []),
            ]}
            className="flex-1"
            aria-label="Animation"
            onValueChange={(next) => animationGesture.commit(next === NONE ? '' : next)}
          />
        </Field>
      ) : null}
      {ready && directions.length ? (
        <Field label="Direction" hint="Which way the character faces; game code can turn it with sprite.direction or sprite.face(x, y)">
          <Select<string>
            value={sameDirection ? direction || NONE : undefined}
            mixed={!sameDirection}
            options={[{ value: NONE, label: 'Default' }, 'separator' as const, ...directions.map((d) => ({ value: d, label: ready.sheet.mirror?.[d] ? `${d} (mirrored)` : d }))]}
            className="flex-1"
            aria-label="Direction"
            onValueChange={(next) => directionGesture.commit(next === NONE ? undefined : next)}
          />
        </Field>
      ) : null}
      {missingAnimation ? <SectionNote tone="warning">The sheet has no animation called “{animation}”, so the frame below is shown.</SectionNote> : null}
      {showFrame && ready ? (
        <Field label="Frame" hint="Frame shown when no animation is playing" alignTop>
          <FramePicker
            source={ready}
            value={sameFrame ? frameAt : -1}
            onPick={(index) => {
              const name = ready.sheet.frames?.type === 'list' ? ready.sheet.frames.frames[index]?.name : undefined
              frameGesture.commit(name ?? index)
            }}
          />
        </Field>
      ) : null}
      {showFrame && sameFrame && frameAt < 0 && primary ? (
        <SectionNote tone="warning">Frame {String(primary.frame)} doesn’t exist in this sheet; the first frame is used.</SectionNote>
      ) : null}

      <SpriteSwayFields ids={ids} comps={comps} label={label} />
      <More id="inspector.sprite" changed={changed('sprite', comps, ['color', 'opacity', 'order', 'lit', 'billboard', 'speed', 'autoplay', 'flipX', 'flipY', 'dissolve', 'cycles']) || swayMoreChanged(comps)}>
      <Field label="Flip" hint="Mirror the image, e.g. to make a character face the other way">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <BoundCheckbox ids={ids} values={pick('flipX')} label={label} apply={setField('sprite', 'flipX')} text="Horizontally" aria-label="Flip horizontally" />
          <BoundCheckbox ids={ids} values={pick('flipY')} label={label} apply={setField('sprite', 'flipY')} text="Vertically" aria-label="Flip vertically" />
        </div>
      </Field>
      {ready && animating && !missingAnimation ? (
        <>
          <Field label="Autoplay" hint="Start this animation as soon as the game starts">
            <BoundCheckbox ids={ids} values={autoplays} label={label} apply={setField('sprite', 'autoplay')} text="Play when the game starts" aria-label="Autoplay" />
          </Field>
          <Field label="Speed" hint="Playback speed: 1 is the speed set in the sheet, 2 is twice as fast, 0 is stopped">
            <BoundNumber ids={ids} values={pick('speed')} label={label} apply={setField('sprite', 'speed')} {...R.speed} step={0.1} scrubStep={0.01} precision={2} unit="×" aria-label="Animation speed" />
          </Field>
        </>
      ) : null}
      <Field label="Tint" hint="Color multiplied with the image. White shows it unchanged.">
        <BoundColor ids={ids} values={pick('color')} label={label} apply={setField('sprite', 'color')} aria-label="Tint" />
      </Field>
      <Field label="Opacity" hint="0 is invisible, 1 is fully solid">
        <BoundSlider ids={ids} values={pick('opacity')} label={label} apply={setField('sprite', 'opacity')} {...R.opacity} aria-label="Opacity" />
      </Field>
      <SpriteDissolveFields ids={ids} comps={comps} label={label} />
      {standSorted ? (
        <>
          <Field label="Stands" hint="In a scene sorted by where things stand: standing things lower on screen draw in front; flat things lie under them">
            <BoundSelect ids={ids} values={pick('sort').map((v) => v ?? 'feet')} label={label} apply={setField('sprite', 'sort')} aria-label="Stands" options={[{ value: 'feet', label: 'Upright (sorted by its feet)' }, { value: 'flat', label: 'Flat on the ground' }, { value: 'none', label: 'Not sorted' }]} />
          </Field>
          <Field label="Stand line" hint="Moves the line it stands on above (+) or below (-) its pivot, in meters (for art whose pivot is not at its feet)">
            <BoundNumber ids={ids} values={pick('sortOffset').map((v) => v ?? 0)} label={label} apply={setField('sprite', 'sortOffset')} step={0.05} scrubStep={0.01} precision={2} unit=" m" aria-label="Stand line" />
          </Field>
        </>
      ) : null}
      {sceneMode === '2d' ? (
        <Field label="In water" hint="Standing at the edge of water seen from above, it shows upside down in it (Water areas and tile maps with living water)">
          <BoundCheckbox ids={ids} values={pick('reflect').map((v) => v !== false)} label={label} apply={setField('sprite', 'reflect')} text="Shows a reflection" aria-label="Shows a reflection in water" />
        </Field>
      ) : null}
      <Field label="Draw order" hint="In front of or behind other sprites at the same depth: higher numbers are drawn in front">
        <BoundNumber ids={ids} values={pick('order')} label={label} apply={setField('sprite', 'order')} {...R.order} step={1} scrubStep={0.2} precision={0} aria-label="Draw order" />
      </Field>
      <Field label="Lighting" hint="Lit sprites are shaded by the scene’s lights; unlit sprites look exactly as drawn">
        <BoundCheckbox ids={ids} values={pick('lit')} label={label} apply={setField('sprite', 'lit')} text="Affected by lights" aria-label="Affected by lights" />
      </Field>
      {showFacing ? (
        <>
          <Field label="Facing" hint="Whether the image turns towards the camera">
            <BillboardSelect ids={ids} values={billboards} />
          </Field>
          {facing && billboards.every((b) => b === facing) ? <SectionNote>{BILLBOARD_HELP[facing]}</SectionNote> : null}
        </>
      ) : null}
      {/* Color cycling: colors of the art that move over time (SpriteCyclesField). */}
      {ready && sameImage && primary ? (
        <SpriteCyclesField ids={ids} sprite={primary} sheetCycles={ready.sheet.cycles ?? []} image={ready.image} frame={frames[frameAt >= 0 ? frameAt : 0] ?? null} />
      ) : null}
      {/* How a swaying sprite moves (Sway is above the More). */}
      <SpriteSwayMoreFields ids={ids} comps={comps} label={label} />
      </More>
    </ComponentSectionShell>
  )
})

function BillboardSelect({ ids, values }: { ids: readonly string[]; values: SpriteBillboard[] }) {
  const gesture = useSpriteGesture<SpriteBillboard>(ids, 'billboard')
  const value = values[values.length - 1]
  return (
    <Select<SpriteBillboard>
      value={value}
      mixed={values.some((v) => v !== value)}
      options={BILLBOARD_OPTIONS}
      className="flex-1"
      aria-label="Facing"
      onValueChange={(next) => gesture.commit(next)}
    />
  )
}

