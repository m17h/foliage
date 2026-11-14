/**
 * Reviewing a character made by splitting one sprite: what was found, where
 * pixels were invented (striped on the stage), the joints to check (yellow
 * dots in the rest pose), and repainting which pixels belong to which part
 * before splitting again.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { capturePointer } from './model/capture'
import { Brush, Check, Scissors } from 'lucide-react'
import { Button, Dialog, DialogContent } from '@/components/ui'
import { cn } from '@/lib/cn'
import { characterStore } from './character-store'
import { lastSplit, resplit, splitLabels, type SplitMemory } from './split-flow'
import type { Session } from './session'

const COLORS = ['#f25468', '#7fd04a', '#4c8dff', '#f2b441', '#b46eff', '#3fcf8e', '#ff8a3d', '#4fd6ff', '#f055c8', '#c6d84a', '#8490ff', '#ff6e9c', '#57e0b0', '#d9a066', '#9ab0ff', '#e8e05c']

export function SplitReviewBanner({ s, image }: { s: Session; image: string }) {
  const memory = lastSplit(s.path)
  const [painting, setPainting] = useState(false)
  const invented = s.doc.parts.reduce((n, p) => n + (p.filled?.reduce((m, r) => m + r[2] * r[3], 0) ?? 0), 0)
  return (
    <div role="status" data-testid="split-review" className="flex min-h-9 shrink-0 items-center gap-2 border-b border-line bg-info-soft px-3 py-1.5 text-xs">
      <Scissors size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-info" />
      <span className="min-w-0 flex-1 text-fg-muted">
        Made from <b className="font-medium text-fg">{image}</b>: {s.doc.parts.length} parts.{' '}
        {invented ? <>Striped areas ({invented} px) were invented to fill hidden places. </> : null}Check the joints (yellow dots) and drag any that sit wrong.
      </span>
      <Button size="sm" variant="ghost" icon={Brush} disabled={!memory} title={memory ? undefined : 'Available right after splitting'} onClick={() => setPainting(true)}>
        Fix which pixels go where…
      </Button>
      <Button size="sm" variant="secondary" icon={Check} onClick={() => characterStore.getState().endReview()}>
        Looks good
      </Button>
      {memory ? <RegionPainter open={painting} onOpenChange={setPainting} path={s.path} memory={memory} /> : null}
    </div>
  )
}

function RegionPainter({ open, onOpenChange, path, memory }: { open: boolean; onOpenChange(open: boolean): void; path: string; memory: SplitMemory }) {
  const { sprite, split } = memory
  const names = split.parts.map((p) => p.name)
  const [labels, setLabels] = useState<Int16Array>(() => splitLabels(split, sprite.width, sprite.height))
  const [active, setActive] = useState(1)
  const [busy, setBusy] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const painting = useRef(false)
  useEffect(() => {
    if (open) setLabels(splitLabels(split, sprite.width, sprite.height))
  }, [open, split, sprite])
  const zoom = Math.max(4, Math.min(16, Math.floor(420 / Math.max(sprite.width, sprite.height))))
  const counts = useMemo(() => {
    const c = new Array(names.length + 1).fill(0)
    for (const l of labels) c[l]++
    return c
  }, [labels, names.length])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !open) return
    canvas.width = sprite.width * zoom
    canvas.height = sprite.height * zoom
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    for (let y = 0; y < sprite.height; y++) for (let x = 0; x < sprite.width; x++) {
      const i = y * sprite.width + x
      const a = sprite.data[i * 4 + 3]!
      if (!a) continue
      ctx.fillStyle = `rgba(${sprite.data[i * 4]},${sprite.data[i * 4 + 1]},${sprite.data[i * 4 + 2]},${a / 255})`
      ctx.fillRect(x * zoom, y * zoom, zoom, zoom)
      const l = labels[i]!
      if (l) {
        ctx.fillStyle = COLORS[(l - 1) % COLORS.length]! + (l === active ? '99' : '55')
        ctx.fillRect(x * zoom, y * zoom, zoom, zoom)
      }
    }
  }, [labels, sprite, zoom, active, open])

  const paint = (clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    const x = Math.floor(((clientX - rect.left) / rect.width) * sprite.width)
    const y = Math.floor(((clientY - rect.top) / rect.height) * sprite.height)
    if (x < 0 || y < 0 || x >= sprite.width || y >= sprite.height) return
    setLabels((prev) => {
      let changed = false
      const next = new Int16Array(prev)
      for (let dy = 0; dy <= 0; dy++) for (let dx = 0; dx <= 0; dx++) {
        const i = (y + dy) * sprite.width + (x + dx)
        if (sprite.data[i * 4 + 3]! && next[i] !== active) {
          next[i] = active
          changed = true
        }
      }
      return changed ? next : prev
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        title="Which pixels belong to which part"
        description="Pick a part, then paint over the sprite to give it those pixels. Splitting again keeps your animations."
        size="lg"
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              icon={Scissors}
              loading={busy}
              onClick={async () => {
                setBusy(true)
                const ok = await resplit(path, labels, names)
                setBusy(false)
                if (ok) onOpenChange(false)
              }}
            >
              Split again
            </Button>
          </>
        }
      >
        <div className="flex gap-4">
          <div className="sprite-checker flex min-h-64 flex-1 items-center justify-center overflow-auto rounded-md border border-line p-3">
            <canvas
              ref={canvasRef}
              className="sprite-pixelated cursor-crosshair"
              style={{ width: sprite.width * zoom, height: sprite.height * zoom }}
              onPointerDown={(e) => {
                painting.current = true
                capturePointer(e.currentTarget, e.pointerId)
                paint(e.clientX, e.clientY)
              }}
              onPointerMove={(e) => painting.current && paint(e.clientX, e.clientY)}
              onPointerUp={() => (painting.current = false)}
              aria-label="Sprite: paint to assign pixels to the chosen part"
              role="img"
            />
          </div>
          <div className="flex w-48 flex-col gap-0.5" role="radiogroup" aria-label="Part to paint">
            {names.map((n, i) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={active === i + 1}
                onClick={() => setActive(i + 1)}
                className={cn('flex items-center gap-2 rounded-md px-2 py-1 text-left text-xs', active === i + 1 ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg')}
              >
                <span className="size-3 shrink-0 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{n}</span>
                <span className="text-2xs text-fg-subtle tabular">{counts[i + 1]}</span>
              </button>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
