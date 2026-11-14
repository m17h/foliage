/**
 * A small picture of a sound: its waveform, drawn once per sound and size
 * and kept for the session (recipes are rendered by the synthesizer, files
 * decoded), in the theme's quiet colors. While the sound previews, a play
 * head crosses it.
 */
import { useEffect, useRef, useState } from 'react'
import { waveform } from '@shared/sound/analysis'
import { cn } from '@/lib/cn'
import { soundSamples, usePreview, whenSoundFileChanges } from './preview'

const cache = new Map<string, Promise<{ peaks: Float32Array; seconds: number; loop: boolean } | null>>()

/** Forgets the picture of a file that changed. */
export function forgetWaveform(path: string): void {
  for (const key of [...cache.keys()]) if (key.startsWith(`${path}|`)) cache.delete(key)
}
whenSoundFileChanges(forgetWaveform)

function peaksOf(sound: string, columns: number) {
  const key = `${sound}|${columns}`
  let entry = cache.get(key)
  if (!entry) {
    entry = soundSamples(sound).then((s) => (s ? { peaks: waveform(s.channels, columns), seconds: s.seconds, loop: s.loop } : null))
    cache.set(key, entry)
  }
  return entry
}

export function Waveform({ sound, className, columns = 96 }: { sound: string; className?: string; columns?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [data, setData] = useState<{ peaks: Float32Array; seconds: number; loop: boolean } | null>(null)
  const [missing, setMissing] = useState(false)
  const playing = usePreview((s) => s.playing === sound)
  const [startedAt, setStartedAt] = useState(0)

  useEffect(() => {
    let alive = true
    setMissing(false)
    void peaksOf(sound, columns).then((d) => {
      if (!alive) return
      setData(d)
      setMissing(!d)
    })
    return () => {
      alive = false
    }
  }, [sound, columns])

  useEffect(() => {
    if (playing) setStartedAt(performance.now())
  }, [playing])

  useEffect(() => {
    const c = canvas.current
    if (!c || !data) return
    const ratio = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(c.clientWidth * ratio))
    const h = Math.max(1, Math.round(c.clientHeight * ratio))
    c.width = w
    c.height = h
    const g = c.getContext('2d')
    if (!g) return
    g.clearRect(0, 0, w, h)
    let max = 1e-6
    for (let i = 0; i < data.peaks.length; i++) max = Math.max(max, Math.abs(data.peaks[i]!))
    const style = getComputedStyle(c)
    g.fillStyle = style.color || '#8a93a6'
    const n = data.peaks.length / 2
    const bar = w / n
    for (let i = 0; i < n; i++) {
      const lo = data.peaks[i * 2]! / max
      const hi = data.peaks[i * 2 + 1]! / max
      const top = h / 2 - hi * (h / 2 - 1)
      const bottom = h / 2 - lo * (h / 2 - 1)
      g.fillRect(i * bar, top, Math.max(1, bar - ratio * 0.5), Math.max(ratio, bottom - top))
    }
  }, [data])

  return (
    <span className={cn('relative block overflow-hidden', className)} aria-hidden>
      {missing ? <span className="absolute inset-x-1 top-1/2 h-px bg-line" /> : <canvas ref={canvas} className="block size-full text-fg-subtle" />}
      {playing && data ? <PlayHead key={startedAt} seconds={data.loop ? 6 : data.seconds} /> : null}
    </span>
  )
}

function PlayHead({ seconds }: { seconds: number }) {
  return (
    <span
      className="absolute inset-y-0 left-0 w-px bg-accent"
      style={{ animation: `foliage-sound-head ${Math.max(0.05, seconds)}s linear forwards` }}
    >
      <style>{'@keyframes foliage-sound-head { from { left: 0% } to { left: 100% } }'}</style>
    </span>
  )
}
