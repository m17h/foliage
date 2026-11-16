/**
 * The frame rate while playing, and behind it (one click, or Find: "Frame
 * time") where a frame's time goes: CPU and GPU, the slowest part, draw
 * calls, objects and stutters, from the game's frame profiler
 * (runtime/perf). GPU passes are timed only while this is open.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui'
import { cn } from '@/lib/cn'
import { usePlayStore } from '@/store/play'
import { setGameProfiling } from '@/play/controller'
import type { FrameBreakdown } from '@shared/play'

/** Open state, so Find can open it too. */
export const useFrameTime = create<{ open: boolean }>(() => ({ open: false }))
export const openFrameTime = () => useFrameTime.setState({ open: true })

const STAGES: [key: string, label: string][] = [
  ['scripts', 'Game code'],
  ['physics', 'Physics'],
  ['animation', 'Animation'],
  ['prepare', 'Terrain, sprites, effects'],
  ['matrices', 'Moving objects'],
  ['shadowFit', 'Fitting shadows'],
  ['instancing', 'Grouping alike objects'],
  ['look', 'Sky and light'],
  ['draw', 'Drawing'],
  ['shadows', 'Shadows'],
  ['effects', 'Particles'],
  ['post', 'Look (post effects)'],
]

const GPU_PASSES: [key: string, label: string][] = [
  ['shadows', 'Shadows'],
  ['scene', 'Objects'],
  ['effects', 'Particles'],
  ['post', 'Look'],
]

const ms = (v: number | null | undefined) => (v == null ? '–' : v >= 10 ? v.toFixed(0) : v.toFixed(1))
const count = (v: number) => (v >= 10_000 ? `${Math.round(v / 1000)}k` : v.toLocaleString())

export function FrameTime({ fps }: { fps: number }) {
  const open = useFrameTime((s) => s.open)
  const playing = usePlayStore((s) => s.status === 'playing' || s.status === 'paused')
  useEffect(() => {
    setGameProfiling(open)
  }, [open])
  useEffect(() => {
    if (!playing) useFrameTime.setState({ open: false })
  }, [playing])
  return (
    <Popover open={open} onOpenChange={(next) => useFrameTime.setState({ open: next })}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'hidden shrink-0 rounded-sm px-1 text-xs text-fg-subtle tabular outline-none hover:bg-hover hover:text-fg-muted focus-visible:ring-1 focus-visible:ring-accent-line @min-[460px]:inline',
            open && 'bg-hover text-fg-muted',
          )}
          title="Frame time"
        >
          {fps} fps
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72" align="start" onOpenAutoFocus={(e) => e.preventDefault()}>
        <Breakdown />
      </PopoverContent>
    </Popover>
  )
}

function Breakdown() {
  const stats = usePlayStore((s) => s.stats)
  const b = stats?.breakdown
  if (!stats || !b) return <p className="text-fg-subtle">Measuring…</p>
  const frame = stats.fps > 0 ? 1000 / stats.fps : 0
  const stages = STAGES.map(([key, label]) => ({ key, label, v: b.stages[key] ?? 0 })).filter((s) => s.v >= 0.05).sort((x, y) => y.v - x.v)
  const max = Math.max(0.01, ...stages.map((s) => s.v))
  const gpuBound = b.gpuMs != null && b.gpuMs > b.cpuMs
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between">
        <span className="font-medium">Frame time</span>
        <span className="tabular text-fg-muted">
          {ms(frame)} ms <span className="text-fg-subtle">· {Math.round(stats.fps)} fps</span>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Total label="CPU" value={b.cpuMs} hint="Game code, physics and preparing the picture" strong={!gpuBound} />
        <Total label="GPU" value={b.gpuMs} hint={b.gpuMs == null ? 'Not available here' : 'Drawing the picture'} strong={gpuBound} />
      </div>
      <p className="text-xs text-fg-muted">
        Slowest: <span className="text-fg">{gpuBound ? 'drawing on the GPU' : b.slowest}</span>
      </p>
      <div className="flex flex-col gap-1" aria-label="CPU time by part">
        {stages.slice(0, 7).map((s) => (
          <Bar key={s.key} label={s.label} value={s.v} max={max} />
        ))}
      </div>
      {b.gpuPasses ? (
        <div className="flex flex-col gap-1" aria-label="GPU time by pass">
          <span className="text-2xs text-fg-subtle uppercase">GPU</span>
          {GPU_PASSES.map(([key, label]) => ({ key, label, v: b.gpuPasses![key] ?? 0 }))
            .filter((s) => s.v >= 0.05)
            .map((s) => (
              <Bar key={s.key} label={s.label} value={s.v} max={Math.max(0.01, b.gpuMs ?? 0)} />
            ))}
        </div>
      ) : null}
      <Facts b={b} objects={stats.entities} />
    </div>
  )
}

function Total({ label, value, hint, strong }: { label: string; value: number | null; hint: string; strong: boolean }) {
  return (
    <div className="rounded-sm bg-raised px-2 py-1.5" title={hint}>
      <div className="text-2xs text-fg-subtle uppercase">{label}</div>
      <div className={cn('tabular', strong ? 'text-fg' : 'text-fg-muted')}>{value == null ? '–' : `${ms(value)} ms`}</div>
    </div>
  )
}

function Bar({ label, value, max }: { label: string; value: number; max: number }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-36 shrink-0 truncate text-fg-muted">{label}</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
        <span className="block h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, (value / max) * 100)}%` }} />
      </span>
      <span className="w-9 shrink-0 text-right text-fg-subtle tabular">{ms(value)}</span>
    </div>
  )
}

function Facts({ b, objects }: { b: FrameBreakdown; objects: number }) {
  const rows: [string, string][] = [
    ['Draw calls', count(b.drawCalls)],
    ['Triangles', count(b.triangles)],
    ['Objects', count(objects)],
    ['Stutters', b.hitches ? `${b.hitches} (slowest ${ms(b.worstMs)} ms)` : 'None'],
    ['Quality', `${b.quality[0]!.toUpperCase()}${b.quality.slice(1)} · ${b.pixels[0]} × ${b.pixels[1]}`],
    ...(b.splats ? ([['Splats', `${count(b.splats.drawn)} of ${count(b.splats.total)}`], ['Splat memory', `${b.splats.gpuMb} MB on the GPU`]] as [string, string][]) : []),
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 border-t border-line pt-2 text-xs">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-fg-subtle">{k}</dt>
          <dd className="text-right text-fg-muted tabular">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
