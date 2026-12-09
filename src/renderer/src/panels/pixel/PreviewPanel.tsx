/**
 * Always-visible real-size preview: pixel art has to be judged at 1×, the
 * size the game shows it, not zoomed in. Shows 1× and 2× (and 3× when it
 * fits) of the current frame (the animation while it plays), redrawn from
 * dirty rectangles as the user or the AI draws.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { onPixelChange, file as pixelFile, usePixelStore } from '@/store/pixel'
import { SegmentedControl, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { activeFrame } from './doc-view'
import { FrameComposite } from './composite'
import { watchCycleColors } from './cycle-preview'
import { useDocField } from './hooks'

type Bg = 'dark' | 'light' | 'checker'
const BG: Record<Bg, string> = { dark: 'bg-[#16181c]', light: 'bg-[#e9ebef]', checker: 'pixel-transparent' }

export function PreviewPanel({ path }: { path: string }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(276)
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const update = () => setWidth(Math.max(80, el.clientWidth - 16))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const size = useDocField(path, (d) => `${d.width}x${d.height}`) ?? '0x0'
  const [w, h] = size.split('x').map(Number) as [number, number]
  const frame = usePixelStore((s) => s.views[path]?.frame ?? 0)
  const [bg, setBg] = useState<Bg>('dark')
  const composite = useRef<FrameComposite | null>(null)
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  // Scales that fit side by side (always 1×).
  const scales = [1, 2, 3].filter((k, i) => i === 0 || [1, 2, 3].slice(0, i + 1).reduce((sum, s) => sum + w * s + 8, 0) <= width).slice(0, 3)

  const draw = () => {
    const c = composite.current
    if (!c) return
    for (const canvas of canvases.current) {
      if (!canvas) continue
      if (canvas.width !== c.width || canvas.height !== c.height) {
        canvas.width = c.width
        canvas.height = c.height
      }
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(c.canvas, 0, 0)
    }
  }

  useLayoutEffect(() => {
    const doc = pixelFile(path)?.doc
    if (!doc) return
    composite.current ??= new FrameComposite()
    composite.current.full(doc, activeFrame(path, doc))
    draw()
  }, [path, frame, size, scales.length]) // eslint-disable-line react-hooks/exhaustive-deps

  // Color cycling preview (cycle-preview.ts).
  useEffect(
    () =>
      watchCycleColors(path, (valueMap) => {
        const doc = pixelFile(path)?.doc
        if (!doc) return
        composite.current ??= new FrameComposite()
        composite.current.full(doc, activeFrame(path, doc), { valueMap })
        draw()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path],
  )

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const pending: { x: number; y: number; w: number; h: number }[] = []
    let structure = false
    const off = onPixelChange(path, (change) => {
      const f = activeFrame(path, change.doc)
      if (change.structure) structure = true
      else for (const c of change.cels) if (c.frame === f) pending.push(c.rect)
      if (timer) return
      // At most every 60 ms while drawing.
      timer = setTimeout(() => {
        timer = null
        const doc = pixelFile(path)?.doc
        const c = composite.current
        if (!doc || !c) return
        if (structure || c.current.frame !== activeFrame(path, doc)) c.full(doc, activeFrame(path, doc))
        else c.update(doc, pending)
        pending.length = 0
        structure = false
        draw()
      }, 60)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  const fitted = (cw: number, ch: number) => {
    const f = Math.min(1, (width - 16) / cw, 180 / ch)
    return { width: Math.max(1, Math.floor(cw * f)), height: Math.max(1, Math.floor(ch * f)) }
  }
  return (
    <div className="flex flex-col gap-2 border-b border-line p-3">
      <div className="flex items-center gap-2">
        <Tooltip content="Pixel art is judged at the size the game shows it, not zoomed in"><span className="text-xs font-medium whitespace-nowrap text-fg">Real size</span></Tooltip>
        <span className="flex-1" />
        <SegmentedControl<Bg>
          size="sm"
          aria-label="Preview background"
          value={bg}
          onValueChange={setBg}
          options={[
            { value: 'dark', label: 'Dark', tooltip: 'Dark background' },
            { value: 'light', label: 'Light', tooltip: 'Light background' },
            { value: 'checker', label: '▦', tooltip: 'Show transparency' },
          ]}
        />
      </div>
      <div ref={boxRef} className={cn('flex min-h-12 items-end justify-center gap-2 overflow-hidden rounded-md p-2', BG[bg])} style={{ maxHeight: 220 }}>
        {scales.map((k, i) => (
          <div key={k} className="flex flex-col items-center gap-1">
            <canvas
              ref={(el) => {
                canvases.current[i] = el
              }}
              aria-label={`${k}× preview`}
              className="pixel-crisp block"
              style={fitted(w * k, h * k)}
            />
            <span className={cn('text-2xs tabular', bg === 'light' ? 'text-black/50' : 'text-fg-subtle')}>{w * k > width - 16 || h * k > 180 ? 'shrunk to fit' : `${k}×`}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
