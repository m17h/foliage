/**
 * "This looks like pixel art drawn big": shown when an image that an image
 * generator (or a resize) drew as big blurry blocks is opened as pixel art
 * or used as a reference. It shows the picture and the real sprite side by
 * side, lets the person correct the pixel size (bigger / smaller pixels,
 * live), keep or drop the backdrop, and see the pixels worth checking. When
 * the image does not look like pixel art it says so and offers the plain
 * shrink instead (or a pixel size, if the person knows better).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { Minus, Plus } from 'lucide-react'
import { Button, Checkbox, Dialog, DialogContent, IconButton, SegmentedControl, Slider, Spinner } from '@/components/ui'
import type { PixelArtRecovery } from '@shared/pixel/reference'
import { latestRecovery } from '@/store/pixel-grid'
import type { RgbaImage } from '@shared/pixel/png'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export interface PixelArtAsk {
  imagePath: string
  image: RgbaImage
  /**
   * The automatic recovery (null: the image did not look like pixel art
   * drawn big), worked out off the main thread: the dialog shows a calm
   * "looking" state until it arrives.
   */
  recovery: Promise<PixelArtRecovery | null>
  /** `open`: a new sprite from the image; `reference`: draw it into an existing canvas of this size. */
  mode: 'open' | 'reference'
  canvas?: { width: number; height: number }
}

export type PixelArtChoice =
  | { kind: 'sprite'; pixelSize: number | undefined; removeBackground: boolean; resizeCanvas: { width: number; height: number } | null; recovery: PixelArtRecovery }
  | { kind: 'picture'; width: number; height: number }
  | null

interface State {
  ask: (PixelArtAsk & { resolve: (choice: PixelArtChoice) => void }) | null
}

const usePixelArtAsk = create<State>(() => ({ ask: null }))

/** Asks how to turn a big image into pixel art; resolves when the person chooses (null: cancelled). */
export function askPixelArt(ask: PixelArtAsk): Promise<PixelArtChoice> {
  usePixelArtAsk.getState().ask?.resolve(null)
  return new Promise((resolve) => usePixelArtAsk.setState({ ask: { ...ask, resolve } }))
}

function answer(choice: PixelArtChoice) {
  const ask = usePixelArtAsk.getState().ask
  usePixelArtAsk.setState({ ask: null })
  ask?.resolve(choice)
}

const BOX = 236

/** The picture as it is, fitted into the box. */
/** The picture as a bitmap, made once per image (asynchronously: big pictures don't stall the editor). */
const BITMAPS = new WeakMap<RgbaImage, Promise<ImageBitmap>>()
function bitmapOf(image: RgbaImage): Promise<ImageBitmap> {
  let b = BITMAPS.get(image)
  if (!b) {
    b = createImageBitmap(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height))
    BITMAPS.set(image, b)
  }
  return b
}

function Before({ image }: { image: RgbaImage }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let live = true
    void bitmapOf(image).then((bitmap) => {
      const canvas = ref.current
      if (!live || !canvas) return
      const s = Math.min(BOX / image.width, BOX / image.height)
      canvas.width = Math.max(1, Math.round(image.width * s))
      canvas.height = Math.max(1, Math.round(image.height * s))
      const g = canvas.getContext('2d')!
      g.imageSmoothingQuality = 'medium'
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    })
    return () => {
      live = false
    }
  }, [image])
  return <canvas ref={ref} className="max-h-full max-w-full" />
}

/** The sprite at a crisp whole-number zoom, the pixels to check ringed. */
function After({ sprite, marks }: { sprite: RgbaImage; marks: { x: number; y: number }[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const zoom = Math.max(1, Math.floor(Math.min(BOX / sprite.width, BOX / sprite.height)))
    canvas.width = sprite.width * zoom
    canvas.height = sprite.height * zoom
    const source = document.createElement('canvas')
    source.width = sprite.width
    source.height = sprite.height
    source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(sprite.data), sprite.width, sprite.height), 0, 0)
    const g = canvas.getContext('2d')!
    g.imageSmoothingEnabled = false
    g.clearRect(0, 0, canvas.width, canvas.height)
    g.drawImage(source, 0, 0, canvas.width, canvas.height)
    if (zoom >= 3) {
      g.lineWidth = Math.max(1, Math.floor(zoom / 4))
      for (const m of marks) {
        g.strokeStyle = 'rgba(0, 0, 0, 0.9)'
        g.strokeRect(m.x * zoom + 0.5, m.y * zoom + 0.5, zoom - 1, zoom - 1)
        g.strokeStyle = 'rgba(250, 204, 21, 1)'
        g.strokeRect(m.x * zoom + 1.5, m.y * zoom + 1.5, zoom - 3, zoom - 3)
      }
    }
  }, [sprite, marks])
  return <canvas ref={ref} data-testid="pixel-art-after" style={{ imageRendering: 'pixelated' }} className="max-h-full max-w-full" />
}

function Frame({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <figure className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex h-[252px] items-center justify-center rounded-md border border-line bg-[repeating-conic-gradient(#2a2d35_0%_25%,#22252c_0%_50%)] bg-[length:16px_16px] p-2">{children}</div>
      <figcaption className="text-center text-2xs text-fg-subtle">{label}</figcaption>
    </figure>
  )
}

/** A plain shrink to `long` pixels on the long side (what happens without pixel art). */
function shrinkSize(image: RgbaImage, long: number): { width: number; height: number } {
  const s = long / Math.max(image.width, image.height)
  return { width: Math.max(1, Math.round(image.width * s)), height: Math.max(1, Math.round(image.height * s)) }
}

export function PixelArtDialog() {
  const ask = usePixelArtAsk((s) => s.ask)
  return <Dialog open={!!ask} onOpenChange={(open) => !open && answer(null)}>{ask ? <Body key={ask.imagePath + ask.mode} ask={ask} /> : null}</Dialog>
}

/** Waits for the automatic look at the picture (the editor keeps running meanwhile). */
function Body({ ask }: { ask: PixelArtAsk }) {
  const [guess, setGuess] = useState<PixelArtRecovery | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    ask.recovery.then((r) => live && setGuess(r)).catch(() => live && setGuess(null))
    return () => {
      live = false
    }
  }, [ask.recovery])
  if (guess === undefined) return <Looking ask={ask} />
  return <Chooser ask={ask} guess={guess} />
}

function Looking({ ask }: { ask: PixelArtAsk }) {
  const name = ask.imagePath.split('/').pop() ?? ''
  return (
    <DialogContent
      size="lg"
      title="Looking at the picture…"
      description={`${name} is a ${ask.image.width} × ${ask.image.height} picture. Checking whether it is pixel art drawn big; this takes a moment.`}
      footer={(
        <>
          <Button variant="ghost" onClick={() => answer(null)}>Cancel</Button>
          <Button variant="primary" data-testid="pixel-art-make" disabled>Make sprite</Button>
        </>
      )}
    >
      <div className="flex gap-3" data-testid="pixel-art-looking">
        <Frame label="The picture"><Before image={ask.image} /></Frame>
        <Frame label="Looking for its pixels…"><Spinner size={16} label="Looking for its pixels" /></Frame>
      </div>
    </DialogContent>
  )
}

function Chooser({ ask, guess }: { ask: PixelArtAsk; guess: PixelArtRecovery | null }) {
  const { image } = ask
  const name = ask.imagePath.split('/').pop() ?? ''
  // How to read it: as pixel art (with a pixel size) or as a picture to shrink.
  const [as, setAs] = useState<'pixels' | 'shrink'>(guess ? 'pixels' : 'shrink')
  const ratio = guess ? guess.grid.cellH / guess.grid.cellW : 1
  const auto = guess?.grid.cellW ?? Math.max(2, Math.round(Math.max(image.width, image.height) / 64))
  const [size, setSize] = useState(auto)
  const [removeBackground, setRemoveBackground] = useState(guess ? guess.background.removed > 0 : true)
  const [showMarks, setShowMarks] = useState(true)
  const [shrinkTo, setShrinkTo] = useState(64)
  const [current, setCurrent] = useState<PixelArtRecovery | null>(guess)
  const [working, setWorking] = useState(false)
  const changed = Math.abs(size - auto) > 0.05
  const maxSize = Math.max(4, Math.floor(Math.min(image.width, image.height) / 6))

  // Live recovery when the pixel size or the backdrop choice changes (the first one is the guess),
  // off the main thread: only the newest request is worked on, older answers are dropped.
  const previewer = useMemo(() => latestRecovery(
    image,
    (r) => {
      setCurrent(r)
      setWorking(false)
    },
    () => {
      setCurrent(null)
      setWorking(false)
    },
  ), [image])
  useEffect(() => () => previewer.dispose(), [previewer])
  useEffect(() => {
    if (as !== 'pixels') return
    if (!changed && guess && removeBackground === guess.background.removed > 0) {
      previewer.cancel()
      setCurrent(guess)
      setWorking(false)
      return
    }
    setWorking(true)
    const t = setTimeout(() => previewer.request({ cell: changed || !guess ? [size, size * ratio] : undefined, removeBackground }), 60)
    return () => clearTimeout(t)
  }, [as, size, removeBackground, changed, guess, ratio, previewer])

  const sprite = as === 'pixels' ? current : null
  const marks = useMemo(() => (sprite && showMarks ? sprite.doubtful : []), [sprite, showMarks])
  const fits = !ask.canvas || !sprite || (sprite.image.width <= ask.canvas.width && sprite.image.height <= ask.canvas.height)
  const [resize, setResize] = useState(true)
  const shrink = shrinkSize(image, shrinkTo)

  const title = guess ? 'This looks like pixel art drawn big' : 'This doesn’t look like pixel art drawn big'
  const description = guess
    ? `${name} is a ${image.width} × ${image.height} picture, but each of its pixels is drawn about ${Math.round(guess.grid.cellW)} times bigger. As a real sprite it is ${guess.image.width} × ${guess.image.height} pixels. Make it one?`
    : `${name} is a ${image.width} × ${image.height} picture with no even grid of big pixels, so it can be shrunk to a sprite. If it is pixel art drawn big after all, choose “Pixel art drawn big” and set the size of one pixel.`

  const make = () => {
    if (as === 'shrink') return answer({ kind: 'picture', ...shrink })
    if (!sprite) return
    const resizeCanvas = !fits && resize ? { width: sprite.image.width + 2, height: sprite.image.height + 1 } : null
    answer({ kind: 'sprite', pixelSize: changed || !guess ? size : undefined, removeBackground, resizeCanvas, recovery: sprite })
  }

  return (
    <DialogContent
      size="lg"
      // The main button takes the focus (Enter makes the sprite), not the pixel size field: a
      // focused field keeps showing its typed text while the buttons change the size.
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-testid=pixel-art-make]')?.focus())
      }}
      title={title}
      description={description}
      footer={(
        <>
          <Button variant="ghost" onClick={() => answer(null)}>Cancel</Button>
          {ask.mode === 'open' && as === 'pixels' ? (
            <Button variant="secondary" data-testid="pixel-art-picture" onClick={() => answer({ kind: 'picture', ...shrink })}>
              {`Just shrink it (${shrink.width} × ${shrink.height})`}
            </Button>
          ) : null}
          <Button variant="primary" data-testid="pixel-art-make" disabled={as === 'pixels' && (!sprite || working)} onClick={make}>
            {as === 'shrink' ? `Shrink to ${shrink.width} × ${shrink.height}` : sprite ? `Make a ${sprite.image.width} × ${sprite.image.height} sprite` : 'Make sprite'}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        {!guess ? (
          <SegmentedControl
            size="sm"
            aria-label="How to read the picture"
            value={as}
            onValueChange={(v) => setAs(v as 'pixels' | 'shrink')}
            options={[
              { value: 'shrink', label: 'A picture: shrink it', tooltip: 'A smaller copy, simplified to pixel art' },
              { value: 'pixels', label: 'Pixel art drawn big', tooltip: 'Each pixel is a block of the same color: read the blocks back' },
            ]}
          />
        ) : null}
        <div className="flex gap-3">
          <Frame label="The picture"><Before image={image} /></Frame>
          <Frame label={as === 'shrink' ? `Shrunk to ${shrink.width} × ${shrink.height}` : working ? 'Updating…' : sprite ? `The sprite, ${sprite.image.width} × ${sprite.image.height} pixels` : 'No sprite at this pixel size'}>
            {as === 'shrink' ? <ShrinkPreview image={image} size={shrink} /> : sprite ? <After sprite={sprite.image} marks={marks} /> : <span className="px-4 text-center text-2xs text-fg-subtle">Try another pixel size.</span>}
          </Frame>
        </div>
        {as === 'pixels' ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-xs text-fg">Pixel size</span>
              <IconButton label="Smaller pixels (more of them)" icon={Minus} data-testid="pixel-art-smaller" onClick={() => setSize((s) => Math.max(2, Math.round(s * 0.92 * 10) / 10))} />
              <Slider aria-label="Pixel size" value={size} min={2} max={maxSize} step={0.1} onChange={setSize} withInput precision={1} unit="px" className="flex-1" />
              <IconButton label="Bigger pixels (fewer of them)" icon={Plus} data-testid="pixel-art-bigger" onClick={() => setSize((s) => Math.min(maxSize, Math.round(s * 1.08 * 10) / 10))} />
              {changed && guess ? (
                <Button size="sm" variant="ghost" onClick={() => setSize(auto)}>Use the guess</Button>
              ) : null}
            </div>
            <p className="text-2xs leading-4 text-fg-subtle">
              How many picture pixels make one sprite pixel. If the sprite looks squashed or doubled, nudge it until every block becomes one pixel.
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <Checkbox checked={removeBackground} onCheckedChange={setRemoveBackground} label="Remove the background" />
              {sprite && sprite.doubtful.length ? (
                <Checkbox checked={showMarks} onCheckedChange={setShowMarks} label={`Show pixels to check (${sprite.doubtful.length})`} />
              ) : null}
              {!fits && sprite && ask.canvas ? (
                <Checkbox checked={resize} onCheckedChange={setResize} label={`Make the canvas ${sprite.image.width + 2} × ${sprite.image.height + 1} so every pixel fits`} />
              ) : null}
            </div>
            {sprite && sprite.doubtful.length && showMarks ? (
              <p className="text-2xs leading-4 text-fg-subtle">
                Ringed in yellow: pixels where the picture mixed two colors (a detail smaller than a pixel). They stay ringed on the canvas so you, or the AI, can fix just those.
              </p>
            ) : null}
            {sprite && sprite.background.kept.length ? (
              <p className="text-2xs leading-4 text-fg-subtle">
                {`Kept ${sprite.background.kept.length} area${sprite.background.kept.length === 1 ? '' : 's'} in the background color inside the subject (like a face in shadow). Erase any that should be see-through.`}
              </p>
            ) : null}
            {!fits && !resize && ask.canvas ? (
              <p className="text-2xs leading-4 text-warning">{`Your canvas is ${ask.canvas.width} × ${ask.canvas.height}, so the sprite will be shrunk to fit and lose detail.`}</p>
            ) : null}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-xs text-fg">Sprite size</span>
            <Slider aria-label="Sprite size (long side)" value={shrinkTo} min={8} max={256} step={1} onChange={(v) => setShrinkTo(Math.round(v))} withInput precision={0} unit="px" className="flex-1" />
          </div>
        )}
      </div>
    </DialogContent>
  )
}

/** A quick look at the plain shrink (area average; the real one also simplifies colors). */
function ShrinkPreview({ image, size }: { image: RgbaImage; size: { width: number; height: number } }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let live = true
    void bitmapOf(image).then((bitmap) => {
      const canvas = ref.current
      if (!live || !canvas) return
      const small = document.createElement('canvas')
      small.width = size.width
      small.height = size.height
      const sg = small.getContext('2d')!
      sg.imageSmoothingQuality = 'medium'
      sg.drawImage(bitmap, 0, 0, size.width, size.height)
      const zoom = Math.max(1, Math.floor(Math.min(BOX / size.width, BOX / size.height)))
      canvas.width = size.width * zoom
      canvas.height = size.height * zoom
      const g = canvas.getContext('2d')!
      g.imageSmoothingEnabled = false
      g.drawImage(small, 0, 0, canvas.width, canvas.height)
    })
    return () => {
      live = false
    }
  }, [image, size.width, size.height])
  return <canvas ref={ref} style={{ imageRendering: 'pixelated' }} className="max-h-full max-w-full" />
}

// Scripted checks (shot.mjs) open images in the studio and answer this dialog through the dev hooks.
if (DEV_HOOKS && typeof window !== 'undefined') {
  const hooks = window as unknown as { __foliage?: Record<string, unknown> }
  queueMicrotask(() => {
    if (hooks.__foliage) hooks.__foliage.pixelArt = {
      ask: usePixelArtAsk,
      openImage: (p: string) => import('./studio-store').then((m) => m.openPixelStudio(p)),
      addReference: (doc: string, image: string) => import('./references').then((m) => m.addReferenceImage(doc, image)),
    }
  })
}
