/**
 * Smart helpers as one-click actions: the same document operations the AI
 * uses (outline, shade from the light, clean-up, soft-edge removal), on the
 * active layer and selected frames, inside the selection when there is one.
 * Also the normal map (lighting in the game) with a small lit preview whose
 * light can be dragged, and turning any picture into pixel art on its own
 * layer, mapped to this palette.
 */
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ArrowDown, ArrowDownLeft, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUp, ArrowUpLeft, ArrowUpRight, Brush, Eraser, ImagePlus, PenLine, PersonStanding, Sparkles, Sun, Wand } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { flattenFrame } from '@shared/pixel/compose'
import { normalMap } from '@shared/pixel/normal'
import { untaggedLayers } from '@shared/pixel/parts'
import { imageToPixelArt } from '@shared/pixel/quantize'
import { Button, Popover, PopoverContent, PopoverTrigger, Section, Switch, Tooltip, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { file as pixelFile, onPixelChange, setPixelView, usePixelStore } from '@/store/pixel'
import { loadProjectImage } from '@/store/pixel-images'
import { ImagePicker } from '../sprites/ImagePicker'
import { activeFrame, userApply, userReplace } from './actions'
import { makeCharacterFromParts, runHelper, scopeOf } from './edit-commands'
import { openPolish } from './PolishDialog'
import { useDocField, usePixelView } from './hooks'
import { applyPixelOps, setCels } from '@shared/pixel/ops'

const DIRECTIONS: { light: [number, number]; icon: LucideIcon; label: string }[] = [
  { light: [-1, -1], icon: ArrowDownRight, label: 'top left' },
  { light: [0, -1], icon: ArrowDown, label: 'above' },
  { light: [1, -1], icon: ArrowDownLeft, label: 'top right' },
  { light: [-1, 0], icon: ArrowRight, label: 'the left' },
  { light: [0, 0], icon: Sun, label: 'the front' },
  { light: [1, 0], icon: ArrowLeft, label: 'the right' },
  { light: [-1, 1], icon: ArrowUpRight, label: 'bottom left' },
  { light: [0, 1], icon: ArrowUp, label: 'below' },
  { light: [1, 1], icon: ArrowUpLeft, label: 'bottom right' },
]

const sign = (v: number) => (v > 0.3 ? 1 : v < -0.3 ? -1 : 0)

export function HelpersPanel({ path }: { path: string }) {
  const light = useDocField(path, (d) => d.light) ?? [-1, -1]
  const view = usePixelView(path)
  const frame = usePixelStore((s) => s.views[path]?.frame ?? 0)
  const [scope, setScope] = useState(() => scopeOf(path)?.describe ?? '')
  useEffect(() => setScope(scopeOf(path)?.describe ?? ''), [path, view, frame])

  const lightName = DIRECTIONS.find((d) => d.light[0] === sign(light[0]) && d.light[1] === sign(light[1]))?.label ?? 'top left'

  return (
    <Section title="Helpers" icon={Sparkles} storageKey="pixel.helpers" contentClassName="flex flex-col gap-2 px-3 pb-3">
      <p className="text-2xs text-fg-subtle">
        One click, same tools the AI uses. Applies to {scope || 'the layer'}.
      </p>
      <div className="grid grid-cols-2 gap-1">
        <HelperButton icon={PenLine} label="Outline" tip="Draws a dark edge around the shape (darkest shade of each color's ramp), so it reads at game size" onClick={() => runHelper(path, { op: 'outline', color: 'auto' }, 'Outline')} />
        <HelperButton icon={PenLine} label="Soft outline" tip="Outline that is softer on the side facing the light (selective outline)" onClick={() => runHelper(path, { op: 'outline', color: 'selective' }, 'Soft outline')} />
        <HelperButton icon={Eraser} label="Clean up" tip="Removes stray pixels and smooths doubled corners on lines" onClick={() => runHelper(path, { op: 'removeStrays', mode: 'noise' }, 'Clean up') && runHelper(path, { op: 'fixJaggies' }, 'Smooth lines')} />
        <HelperButton icon={Wand} label="Crisp edges" tip="Removes soft in-between edge colors (anti-aliasing) so edges are crisp" onClick={() => runHelper(path, { op: 'removeAntiAliasing' }, 'Crisp edges')} />
      </div>
      <div className="flex items-start gap-2 rounded-md border border-line bg-raised p-2">
        <div className="grid shrink-0 grid-cols-3 gap-px" role="radiogroup" aria-label="Where the light comes from">
          {DIRECTIONS.map((d) => {
            const on = d.light[0] === sign(light[0]) && d.light[1] === sign(light[1])
            const Icon = d.icon
            return (
              <Tooltip key={d.label} content={`Light from ${d.label}`}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={`Light from ${d.label}`}
                  onClick={() => userApply(path, [{ op: 'setLight', light: d.light }], 'Light direction')}
                  className={cn('flex size-5 items-center justify-center rounded-[3px]', on ? 'bg-accent text-accent-fg' : 'text-fg-subtle hover:bg-hover hover:text-fg')}
                >
                  <Icon size={11} strokeWidth={2} aria-hidden />
                </button>
              </Tooltip>
            )
          })}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="text-2xs leading-4 text-fg-muted">Light from {lightName}. Shading darkens the side away from it and adds highlights facing it, along each color’s ramp.</p>
          <Button size="sm" icon={Brush} onClick={() => runHelper(path, { op: 'shade', light: [light[0], light[1]] }, 'Shade from the light')}>
            Shade from the light
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1 rounded-md border border-line p-2">
        <Tooltip content="Shows a before and after first; nothing changes until you apply it">
          <Button size="sm" variant="secondary" icon={Sparkles} onClick={() => openPolish(path)}>
            Polish shading…
          </Button>
        </Tooltip>
        <p className="text-2xs leading-4 text-fg-subtle">Re-shades a draft or flat colors from the light: shadows, highlights, clean clusters. Not for art you already shaded by hand.</p>
      </div>
      <PartsToCharacter path={path} />
      <ConvertImage path={path} />
      <NormalMapBox path={path} />
    </Section>
  )
}

function HelperButton({ icon, label, tip, onClick }: { icon: LucideIcon; label: string; tip: string; onClick: () => void }) {
  return (
    <Tooltip content={tip}>
      <Button size="sm" variant="secondary" icon={icon} onClick={onClick} className="justify-start">
        {label}
      </Button>
    </Tooltip>
  )
}

/** Any picture in the project, turned into pixel art on a new layer with this document's palette and size. */
function ConvertImage({ path }: { path: string }) {
  const [open, setOpen] = useState(false)
  const convert = async (image: string | null) => {
    setOpen(false)
    const doc = pixelFile(path)?.doc
    if (!image || !doc) return
    try {
      const rgba = await loadProjectImage(image)
      const scale = Math.min(doc.width / rgba.width, doc.height / rgba.height, 1)
      const w = Math.max(1, Math.round(rgba.width * scale))
      const h = Math.max(1, Math.round(rgba.height * scale))
      const { raster } = imageToPixelArt(rgba, { width: w, height: h, palette: doc.palette.map((p) => p.color) })
      const name = image.split('/').pop()!.replace(/\.[^.]+$/, '')
      let next = applyPixelOps(doc, [{ op: 'addLayer', name }]).doc
      const layer = next.layers[next.layers.length - 1]!
      const data = new Uint8Array(doc.width * doc.height)
      const ox = Math.floor((doc.width - w) / 2)
      const oy = doc.height - h
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[(oy + y) * doc.width + ox + x] = raster.data[y * w + x]!
      const frame = activeFrame(path, doc)
      next = setCels(next, [{ layer: layer.id, frame, data }]).doc
      if (userReplace(path, next, `Turn ${name} into pixel art`)) setPixelView(path, { layer: layer.id })
    } catch (err) {
      toast.error('That picture can’t be converted', { description: err instanceof Error ? err.message : String(err) })
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="Turn a picture (a sketch, a painting, a photo) into pixel art on a new layer, using this palette">
        <PopoverTrigger asChild>
          <Button size="sm" variant="secondary" icon={ImagePlus}>
            Turn a picture into pixel art…
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="start" side="left" className="w-72 p-0">
        <ImagePicker value={null} sheets={false} onPick={(p) => void convert(p)} aria-label="Picture to convert" />
      </PopoverContent>
    </Popover>
  )
}

/**
 * Normal map for lit sprites in the game, generated from the art on every
 * save. The preview lights the current frame with a light that follows the
 * pointer (drag over it).
 */
function NormalMapBox({ path }: { path: string }) {
  const enabled = useDocField(path, (d) => d.export.normalMap !== null) ?? false
  const size = useDocField(path, (d) => `${d.width}x${d.height}`) ?? '1x1'
  const normal = useDocField(path, (d) => d.export.normal)
  const frame = usePixelStore((s) => s.views[path]?.frame ?? 0)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [lamp, setLamp] = useState<[number, number]>([-0.6, -0.6])
  const [w, h] = size.split('x').map(Number) as [number, number]
  const scale = Math.max(1, Math.min(6, Math.floor(240 / Math.max(w, h))))

  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const render = () => {
      const doc = pixelFile(path)?.doc
      const canvas = canvasRef.current
      if (!doc || !canvas) return
      const art = flattenFrame(doc, activeFrame(path, doc), { forExport: true })
      const n = normalMap(art, { bevel: doc.export.normal.bevel, detail: doc.export.normal.detail, strength: doc.export.normal.strength })
      const out = new ImageData(art.width, art.height)
      const lz = 0.7
      const len = Math.hypot(lamp[0], -lamp[1], lz)
      const L = [lamp[0] / len, -lamp[1] / len, lz / len]
      for (let i = 0; i < art.data.length; i += 4) {
        if (!art.data[i + 3]) continue
        const nx = n.data[i]! / 127.5 - 1
        const ny = n.data[i + 1]! / 127.5 - 1
        const nz = n.data[i + 2]! / 127.5 - 1
        const lit = 0.3 + 0.95 * Math.max(0, nx * L[0]! + ny * L[1]! + nz * L[2]!)
        out.data[i] = Math.min(255, art.data[i]! * lit)
        out.data[i + 1] = Math.min(255, art.data[i + 1]! * lit)
        out.data[i + 2] = Math.min(255, art.data[i + 2]! * lit)
        out.data[i + 3] = art.data[i + 3]!
      }
      canvas.width = art.width
      canvas.height = art.height
      canvas.getContext('2d')!.putImageData(out, 0, 0)
    }
    render()
    const off = onPixelChange(path, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(render, 200)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [path, enabled, frame, lamp, normal])

  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.buttons !== 1 && e.type !== 'pointerdown') return
    const r = e.currentTarget.getBoundingClientRect()
    setLamp([((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1])
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-line p-2">
      <Switch
        checked={enabled}
        onCheckedChange={(on) => userApply(path, [{ op: 'setExport', normalMap: on }], on ? 'Make a normal map' : 'No normal map')}
        label="Lit by the game’s lights (normal map)"
      />
      {enabled ? (
        <>
          <canvas
            ref={canvasRef}
            aria-label="Lit preview: drag to move the light"
            className="pixel-crisp mx-auto cursor-crosshair rounded-sm bg-[#101114] touch-none"
            style={{ width: w * scale, height: h * scale }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              move(e)
            }}
            onPointerMove={move}
          />
          <p className="text-center text-2xs text-fg-subtle">Drag on the picture to move the light. Saved next to the sprite sheet on every save.</p>
        </>
      ) : (
        <p className="text-2xs text-fg-subtle">Lets lamps and torches in the game light the sprite with depth. Made from the art automatically.</p>
      )}
    </div>
  )
}

/**
 * Shown when the document has body parts on their own layers: hand them to the layered character editor.
 * Visible layers not tagged as parts are named first, with the choice to include them as one body part.
 */
function PartsToCharacter({ path }: { path: string }) {
  const parts = useDocField(path, (d) => d.layers.filter((l) => l.tags.some((t) => t.startsWith('part:'))).map((l) => l.name).join(', ')) ?? ''
  const others = useDocField(path, (d) => untaggedLayers(d, activeFrame(path, d)).join(', ')) ?? ''
  const [busy, setBusy] = useState(false)
  if (!parts) return null
  const make = async (untagged: 'skip' | 'body') => {
    setBusy(true)
    await makeCharacterFromParts(path, untagged)
    setBusy(false)
  }
  return (
    <div className="flex flex-col gap-1 rounded-md border border-line p-2">
      {others ? (
        <>
          <p className="text-2xs leading-4 text-fg-muted">
            Part layers: {parts}. Not tagged as parts: <span className="text-fg">{others}</span>.
          </p>
          <Button size="sm" variant="secondary" icon={PersonStanding} loading={busy} onClick={() => void make('body')}>
            Make it, with those as one body part
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void make('skip')}>
            Make it from the part layers only
          </Button>
        </>
      ) : (
        <>
          <Button size="sm" variant="secondary" icon={PersonStanding} loading={busy} onClick={() => void make('skip')}>
            Make a layered character
          </Button>
          <p className="text-2xs leading-4 text-fg-subtle">Turns the part layers ({parts}) into a character you animate by moving its parts: walks, attacks and turns without redrawing.</p>
        </>
      )}
    </div>
  )
}
