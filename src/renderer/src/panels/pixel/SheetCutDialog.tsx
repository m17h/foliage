/**
 * "Edit as pixel art" on an image that looks like a sprite sheet but has no
 * `*.sprite.json`: shows the cut the sheet editor would make (its automatic
 * grid from the empty space between drawings) and lets the user choose
 * frames, one picture, or nothing.
 */
import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { Button, Dialog, DialogContent } from '@/components/ui'

export interface SheetCut {
  imagePath: string
  image: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
  frames: { x: number; y: number; width: number; height: number }[]
  columns: number
  rows: number
}

export type SheetCutChoice = 'frames' | 'single' | null

interface State {
  ask: (SheetCut & { resolve: (choice: SheetCutChoice) => void }) | null
}

const useSheetCut = create<State>(() => ({ ask: null }))

/** Asks how to bring in a sheet-like image; resolves when the user chooses (null: cancelled). */
export function askSheetCut(cut: SheetCut): Promise<SheetCutChoice> {
  useSheetCut.getState().ask?.resolve(null)
  return new Promise((resolve) => useSheetCut.setState({ ask: { ...cut, resolve } }))
}

function answer(choice: SheetCutChoice) {
  const ask = useSheetCut.getState().ask
  useSheetCut.setState({ ask: null })
  ask?.resolve(choice)
}

const PREVIEW_W = 432
const PREVIEW_H = 260

/** The image at a crisp whole-number zoom with the cut drawn over it. */
function CutPreview({ cut }: { cut: SheetCut }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const { image, frames } = cut
    const zoom = Math.max(1, Math.floor(Math.min(PREVIEW_W / image.width, PREVIEW_H / image.height))) || 1
    const scale = Math.min(zoom, PREVIEW_W / image.width, PREVIEW_H / image.height)
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const source = document.createElement('canvas')
    source.width = image.width
    source.height = image.height
    source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
    const g = canvas.getContext('2d')!
    g.imageSmoothingEnabled = false
    g.drawImage(source, 0, 0, canvas.width, canvas.height)
    g.strokeStyle = 'rgba(56, 189, 248, 0.95)'
    g.lineWidth = 1
    for (const f of frames) g.strokeRect(Math.round(f.x * scale) + 0.5, Math.round(f.y * scale) + 0.5, Math.round(f.width * scale) - 1, Math.round(f.height * scale) - 1)
  }, [cut])
  return (
    <div className="flex items-center justify-center rounded-md border border-border bg-[repeating-conic-gradient(#2a2d35_0%_25%,#22252c_0%_50%)] bg-[length:16px_16px] p-2">
      <canvas ref={ref} data-testid="sheet-cut-preview" style={{ imageRendering: 'pixelated', maxWidth: '100%' }} />
    </div>
  )
}

export function SheetCutDialog() {
  const ask = useSheetCut((s) => s.ask)
  const name = ask?.imagePath.split('/').pop() ?? ''
  const first = ask?.frames[0]
  return (
    <Dialog open={!!ask} onOpenChange={(open) => !open && answer(null)}>
      {ask && first ? (
        <DialogContent
          title={`${name} looks like a sprite sheet`}
          description={`Cut into ${ask.frames.length} frames of ${first.width}×${first.height} px (${ask.columns} across, ${ask.rows} down), along the empty space between the drawings, the way the sheet editor would. Check the cut below.`}
          footer={(
            <>
              <Button variant="ghost" onClick={() => answer(null)}>Cancel</Button>
              <Button variant="secondary" data-testid="sheet-cut-single" onClick={() => answer('single')}>One picture</Button>
              <Button variant="primary" data-testid="sheet-cut-frames" onClick={() => answer('frames')}>{`Import ${ask.frames.length} frames`}</Button>
            </>
          )}
        >
          <CutPreview cut={ask} />
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
