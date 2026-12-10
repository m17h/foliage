/**
 * Notes that show a guess the editor made and change it in one click (BUILD-PLAN 4g, "Rough
 * edges, round 2"):
 *
 *   - after a drop: "Ledge is solid · Make it scenery" (world/art-guess.ts)
 *   - after a click in the paused game that went through a backdrop:
 *     "Ground is background, so clicks pass through · Make it clickable" (play/edit/backdrop-note.ts)
 *
 * The same pieces show in the viewport (a pill in the bottom zone, `ArtGuessPill`) and in the paused
 * game's toolbar notes (`GuessNoteBody` inside `PlayToolbarNotes`).
 */
import { useEffect, useRef, useState } from 'react'
import { Info } from 'lucide-react'
import { Button, Tooltip, floatingSurface, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { useOccupyBottom, useZones } from '@/viewport/use-zones'
import { artGuessHint, artGuessText, flipArtGuess, useArtGuess, type ArtGuessNote } from '../art-guess'

/** How long a note stays (the time stops while the pointer is on it). */
export const NOTE_MS = 8000

/** A note with a time: shown for `NOTE_MS` after it came (a newer one replaces it), held while hovered. */
export function useTimedNote<T extends { at: number }>(note: T | null): { note: T; hold: (on: boolean) => void } | null {
  const [shown, setShown] = useState<T | null>(null)
  const [held, setHeld] = useState(false)
  const left = useRef(NOTE_MS)
  useEffect(() => {
    setShown(note)
    if (note) left.current = Math.max(0, NOTE_MS - (Date.now() - note.at))
  }, [note])
  useEffect(() => {
    if (!shown || held) return
    const started = Date.now()
    const timer = setTimeout(() => setShown(null), left.current)
    return () => {
      clearTimeout(timer)
      left.current = Math.max(0, left.current - (Date.now() - started))
    }
  }, [shown, held])
  return shown ? { note: shown, hold: setHeld } : null
}

/** The art-guess note while its objects are still there. */
export function useArtGuessNote(): { note: ArtGuessNote; hold: (on: boolean) => void } | null {
  const note = useArtGuess((s) => s.note)
  const doc = useSceneStore((s) => s.doc)
  const timed = useTimedNote(note)
  if (!timed || !doc) return null
  const ids = new Set(doc.entities.map((e) => e.id))
  // Undone (or deleted): nothing to change any more.
  if (!timed.note.items.some((i) => ids.has(i.id))) return null
  return timed
}

/** What a guess note says: the guess, why (a tooltip), and the one button that changes it. */
export function GuessNoteBody({ text, why, action, onAction, testId }: { text: string; why: string; action: string; onAction: () => void; testId: string }) {
  return (
    <>
      <Tooltip content={why}>
        <span className="flex min-w-0 items-center gap-1.5" data-testid={`${testId}-text`}>
          <Info size={13} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
          <span className="truncate">{text}</span>
        </span>
      </Tooltip>
      <Button size="sm" variant="ghost" onClick={onAction} className="shrink-0" data-testid={`${testId}-change`}>
        {action}
      </Button>
    </>
  )
}

/** The art-guess note's body (text, why, button). */
export function ArtGuessBody({ note }: { note: ArtGuessNote }) {
  const { text, action } = artGuessText(note.items)
  return <GuessNoteBody text={text} why={artGuessHint(note)} action={action} onAction={flipArtGuess} testId="art-guess" />
}

/** In the viewport (not while the game covers it): a small pill in the bottom zone after a drop. */
export function ArtGuessPill() {
  const shown = useArtGuessNote()
  const covered = usePlayStore((s) => s.status === 'playing' || s.status === 'paused')
  const visible = !!shown && !covered
  useOccupyBottom('art-guess', visible ? 340 : null)
  const zones = useZones()
  if (!visible) return null
  return (
    <div className="pointer-events-none absolute z-20 flex justify-center" style={{ left: zones.bottom.left, right: zones.bottom.right, bottom: zones.stack['art-guess'] ?? 12 }}>
      <div
        role="status"
        ref={motionRef} data-motion="rise" data-testid="art-guess"
        onPointerEnter={() => shown.hold(true)}
        onPointerLeave={() => shown.hold(false)}
        className={cn(floatingSurface, 'pointer-events-auto flex h-8 max-w-full min-w-0 items-center gap-1.5 pr-1 pl-2.5 text-xs whitespace-nowrap text-fg backdrop-blur-sm')}
      >
        <ArtGuessBody note={shown.note} />
      </div>
    </div>
  )
}
