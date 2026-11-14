/**
 * Playing the shown animation at real speed (frames held for their holds,
 * as in the game), and the real-size preview: the character at 1× and 2×
 * playing on its own, so what the game shows is always in view.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { characterStore, useCharacter } from './character-store'
import { imageCanvas } from './stage/draw'
import { useSession } from './session'

/** Advances the shown frame while playing. Mount once in the screen. */
export function usePlayback(): void {
  const s = useSession()
  const playing = useCharacter((st) => st.playing)
  const ref = useRef(s)
  ref.current = s
  useEffect(() => {
    if (!playing) {
      characterStore.getState().set({ playTick: null })
      return
    }
    const start = ref.current
    if (!start.anim || !start.animation) {
      characterStore.getState().set({ playing: false })
      return
    }
    let tick = start.tick
    let last = performance.now()
    let carry = 0
    let raf = 0
    const step = (now: number) => {
      const cur = ref.current
      const anim = cur.anim
      if (!anim || !cur.animation) return
      const ticks = cur.frames.ticksOf(anim, cur.view, cur.animation)
      carry += now - last
      last = now
      const per = 1000 / anim.fps
      let moved = false
      while (carry >= per) {
        carry -= per
        tick++
        moved = true
        if (tick >= ticks.poses.length) {
          if (anim.loop) tick = 0
          else {
            characterStore.getState().set({ playing: false, playTick: null })
            characterStore.getState().patchUi(cur.path, { frame: anim.frames - 1 })
            return
          }
        }
      }
      if (moved) {
        const frame = ticks.frameOfTick[tick] ?? 0
        characterStore.getState().set({ playTick: tick })
        if (frame !== cur.ui.frame) characterStore.getState().patchUi(cur.path, { frame })
      }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing])
}

/** The character at game size, always playing the shown animation (or standing at rest). */
export function RealSizePreview({ className }: { className?: string }) {
  const s = useSession()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [tick, setTick] = useState(0)
  const anim = s.anim
  const name = s.animation ?? ''
  const ticks = useMemo(() => (anim ? s.frames.ticksOf(anim, s.view, name) : null), [anim, s.frames, s.view, name])

  useEffect(() => {
    if (!anim || !ticks) return
    let t = 0
    const id = window.setInterval(() => {
      t = (t + 1) % ticks.poses.length
      if (!anim.loop && t === 0) t = 0
      setTick(t)
    }, 1000 / anim.fps)
    return () => window.clearInterval(id)
  }, [anim, ticks])

  const [fw, fh] = s.doc.size
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const frame = s.frames.frame(s.view, anim, name, ticks ? tick % ticks.poses.length : 0)
    const gap = 8
    canvas.width = fw + gap + fw * 2
    canvas.height = fh * 2
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const img = imageCanvas(frame.color)
    ctx.drawImage(img, 0, fh, fw, fh)
    ctx.drawImage(img, fw + gap, 0, fw * 2, fh * 2)
  }, [tick, s.frames, s.view, anim, name, ticks, fw, fh])

  return (
    <div className={cn('flex items-end gap-3', className)}>
      <canvas
        ref={canvasRef}
        className="sprite-pixelated shrink-0"
        style={{ width: fw * 3 + 8, height: fh * 2 }}
        aria-label={`Game size preview of ${s.doc.name || 'the character'}${anim ? ` playing ${name}` : ' at rest'}: 1× and 2×`}
        role="img"
      />
      <div className="min-w-0 pb-0.5 text-2xs leading-4 text-fg-subtle">
        <div>Game size</div>
        <div className="tabular">1× · 2×</div>
      </div>
    </div>
  )
}
