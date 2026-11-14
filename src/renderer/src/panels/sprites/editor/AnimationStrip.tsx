/**
 * The frames of the active animation in playback order. Drag a frame to
 * reorder it (or Alt + arrow keys), Delete or its × removes it, arrow keys
 * move between frames.
 */
import { useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import type { FrameRect } from '@shared/sprite'
import { cn } from '@/lib/cn'
import { FrameView } from '../FrameView'

const CHIP = 72
const STRIP_TYPE = 'application/x-foliage-strip'

export function AnimationStrip({
  image,
  frames,
  sequence,
  pixelArt,
  selected,
  onSelect,
  onMove,
  onRemove,
}: {
  image: ImageBitmap
  frames: readonly FrameRect[]
  /** Frame index per position; -1 for references that do not exist. */
  sequence: readonly number[]
  pixelArt: boolean
  selected: number | null
  onSelect: (position: number | null) => void
  onMove: (from: number, to: number) => void
  onRemove: (position: number) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)

  const focusAt = (position: number) =>
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-position="${position}"]`)?.focus())

  const onKeyDown = (event: KeyboardEvent, position: number) => {
    const last = sequence.length - 1
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const to = Math.max(0, Math.min(last, position + (event.key === 'ArrowLeft' ? -1 : 1)))
      if (event.altKey) {
        if (to !== position) onMove(position, to)
      }
      onSelect(to)
      focusAt(to)
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onRemove(position)
      const next = Math.min(position, last - 1)
      onSelect(next >= 0 ? next : null)
      if (next >= 0) focusAt(next)
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const to = event.key === 'Home' ? 0 : last
      onSelect(to)
      focusAt(to)
    }
  }

  const insertionAt = (event: DragEvent, position: number) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    return event.clientX < rect.left + rect.width / 2 ? position : position + 1
  }

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Frames of the animation, in order"
      aria-orientation="horizontal"
      className="flex min-h-0 min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden px-3 pb-2"
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropAt(null)
      }}
    >
      {sequence.map((index, position) => {
        const frame = frames[index]
        const isSelected = selected === position
        return (
          <div key={position} className="relative flex shrink-0 items-center">
            {dropAt === position && dragFrom !== null ? <span aria-hidden className="absolute -left-1 h-full w-0.5 rounded-full bg-accent" /> : null}
            <div
              role="option"
              data-position={position}
              aria-selected={isSelected}
              aria-label={frame ? `Position ${position + 1}: frame ${index}` : `Position ${position + 1}: missing frame`}
              tabIndex={isSelected || (selected === null && position === 0) ? 0 : -1}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData(STRIP_TYPE, String(position))
                event.dataTransfer.effectAllowed = 'move'
                setDragFrom(position)
              }}
              onDragEnd={() => {
                setDragFrom(null)
                setDropAt(null)
              }}
              onDragOver={(event) => {
                if (dragFrom === null) return
                event.preventDefault()
                setDropAt(insertionAt(event, position))
              }}
              onDrop={(event) => {
                if (dragFrom === null) return
                event.preventDefault()
                const at = insertionAt(event, position)
                const to = at > dragFrom ? at - 1 : at
                if (to !== dragFrom) onMove(dragFrom, to)
                onSelect(to)
                setDragFrom(null)
                setDropAt(null)
              }}
              onClick={() => onSelect(isSelected ? null : position)}
              onKeyDown={(event) => onKeyDown(event, position)}
              className={cn(
                'group/chip sprite-checker sprite-checker-sm relative flex flex-col items-center justify-center rounded-md border outline-offset-1',
                isSelected ? 'border-accent ring-1 ring-accent-line' : 'border-line hover:border-line-strong',
                dragFrom === position && 'opacity-40',
                !frame && 'border-danger',
              )}
              style={{ width: CHIP, height: CHIP + 14 }}
            >
              {frame ? (
                <FrameView image={image} rect={frame} width={CHIP - 8} height={CHIP - 8} pixelArt={pixelArt} />
              ) : (
                <span className="text-2xs text-danger">missing</span>
              )}
              <span className="absolute inset-x-0 bottom-0 flex h-3.5 items-center justify-between rounded-b-md bg-black/55 px-1 text-2xs leading-3 text-fg-muted tabular">
                <span>{position + 1}</span>
                <span className="text-fg-subtle">#{index}</span>
              </span>
              <button
                type="button"
                tabIndex={-1}
                aria-label={`Remove position ${position + 1}`}
                onClick={(event) => {
                  event.stopPropagation()
                  onRemove(position)
                }}
                className="absolute -top-1.5 -right-1.5 hidden size-4 items-center justify-center rounded-full border border-line-strong bg-overlay text-fg-muted group-hover/chip:flex hover:text-fg"
              >
                <X size={10} strokeWidth={2.25} aria-hidden />
              </button>
            </div>
          </div>
        )
      })}
      {dropAt === sequence.length && dragFrom !== null ? <span aria-hidden className="h-[86px] w-0.5 shrink-0 rounded-full bg-accent" /> : null}
    </div>
  )
}
