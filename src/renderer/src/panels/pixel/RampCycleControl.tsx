/**
 * "Cycle colors" on a palette ramp (color cycling, shared/color-cycle.ts):
 * the ramp's colors move along it over time in the game, so pixels drawn in
 * its colors in order flow like water, churn like lava or pulse like runes.
 * The button beside a ramp opens its settings: on/off, the order the colors
 * flow in (reverse, or click them in order), speed, loop or back-and-forth,
 * and under More unevenness and blending. The canvas previews it live.
 * Every change is a document operation (`cycleRamp`, `setRamp`), so it is
 * undoable and the same path Claude uses.
 */
import { useRef, useState } from 'react'
import { ArrowLeftRight, ArrowRight, ListOrdered, Pause, Play, Repeat } from 'lucide-react'
import { toHex } from '@shared/pixel/color'
import { rampCycle, type PaletteColor, type Ramp, type RampCycle } from '@shared/pixel/format'
import { Button, Checkbox, Field, IconButton, More, Popover, PopoverContent, PopoverTrigger, SegmentedControl, Slider, Switch } from '@/components/ui'
import { cn } from '@/lib/cn'
import { beginPixelGesture } from '@/store/pixel'
import { userApply } from './actions'
import { useCyclePreview } from './cycle-preview'

export function RampCycleControl({ path, ramp, palette }: { path: string; ramp: Ramp; palette: readonly PaletteColor[] }) {
  const [open, setOpen] = useState(false)
  const cycle = ramp.cycle ?? null
  const on = !!cycle?.on
  const playing = useCyclePreview((s) => !!s.playing[path])
  const setPlaying = useCyclePreview((s) => s.setPlaying)
  const [picking, setPicking] = useState<number[] | null>(null)
  const gesture = useRef<ReturnType<typeof beginPixelGesture> | null>(null)
  const current = rampCycle(cycle ?? {})
  const canCycle = ramp.colors.length >= 2

  const set = (patch: Partial<RampCycle>, label: string) => userApply(path, [{ op: 'cycleRamp', name: ramp.name, cycle: patch }], label)
  const live = {
    start: (label: string) => {
      gesture.current = beginPixelGesture(path, label, 'user')
    },
    change: (patch: Partial<RampCycle>) => {
      try {
        gesture.current?.apply([{ op: 'cycleRamp', name: ramp.name, cycle: patch }])
      } catch {
        /* out of range while dragging */
      }
    },
    end: () => {
      gesture.current?.end()
      gesture.current = null
    },
  }

  const turn = (next: boolean) => {
    if (next) {
      if (set({ on: true }, 'Cycle colors')) setPlaying(path, true)
    } else set({ on: false }, 'Stop cycling colors')
  }

  // Colors in the order they flow.
  const flow = cycle?.reverse ? [...ramp.colors].reverse() : ramp.colors
  const pickColor = (value: number) => {
    if (!picking) return
    if (picking.includes(value)) return
    const next = [...picking, value]
    if (next.length < ramp.colors.length) return setPicking(next)
    setPicking(null)
    // The ramp takes the picked order; the cycle flows forward along it.
    userApply(path, [{ op: 'setRamp', name: ramp.name, colors: next }, ...(cycle?.reverse ? [{ op: 'cycleRamp' as const, name: ramp.name, cycle: { reverse: false } }] : [])], 'Set the flow order')
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setPicking(null)
      }}
    >
      <PopoverTrigger asChild>
        <IconButton
          label={on ? `“${ramp.name}” cycles its colors` : `Cycle the colors of “${ramp.name}”`}
          icon={Repeat}
          size="sm"
          pressed={on}
          className={cn('shrink-0', !on && 'opacity-60 hover:opacity-100')}
        />
      </PopoverTrigger>
      <PopoverContent padded side="left" align="start" className="w-72" onKeyDown={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg">Cycle colors</span>
            <Switch checked={on} disabled={!canCycle} onCheckedChange={turn} aria-label="Cycle colors" />
          </div>
          <p className="text-2xs leading-4 text-fg-subtle">
            {canCycle
              ? 'Pixels drawn in these colors, in this order, flow along them in the game: water, lava, glowing runes.'
              : 'A ramp needs two or more colors to cycle.'}
          </p>

          {canCycle ? (
            <>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-0.5 rounded-sm bg-app p-1" role={picking ? 'listbox' : undefined} aria-label={picking ? 'Click the colors in the order they flow' : 'Flow order'}>
                  {(picking ? ramp.colors : flow).map((v, i) => {
                    const c = palette[v - 1]
                    if (!c) return null
                    const order = picking ? picking.indexOf(v) : -1
                    return (
                      <span key={`${v}-${i}`} className="flex items-center gap-0.5">
                        {i > 0 && !picking ? <ArrowRight aria-hidden className="size-2.5 text-fg-faint" /> : null}
                        <button
                          type="button"
                          disabled={!picking}
                          title={`${c.name} ${toHex(c.color)}`}
                          aria-label={c.name}
                          onClick={() => pickColor(v)}
                          className={cn(
                            'relative size-[18px] rounded-[2px] border border-line-strong',
                            picking && 'cursor-pointer hover:ring-2 hover:ring-accent',
                            order >= 0 && 'ring-2 ring-accent',
                          )}
                          style={{ background: toHex(c.color) }}
                        >
                          {order >= 0 ? <span className="absolute inset-0 grid place-items-center text-[10px] font-semibold text-white mix-blend-difference">{order + 1}</span> : null}
                        </button>
                      </span>
                    )
                  })}
                </div>
                {picking ? (
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-2xs text-fg-muted">Click the colors in the order they flow ({picking.length} of {ramp.colors.length})</span>
                    <Button size="sm" variant="ghost" onClick={() => setPicking(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="secondary" icon={ArrowLeftRight} onClick={() => set({ reverse: !current.reverse }, 'Reverse the flow')}>
                      Reverse
                    </Button>
                    <Button size="sm" variant="secondary" icon={ListOrdered} onClick={() => setPicking([])}>
                      Pick order
                    </Button>
                  </div>
                )}
              </div>

              <Field label="Speed" hint="Steps per second: how fast the colors move along the ramp">
                <Slider
                  value={current.speed}
                  min={0.5}
                  max={30}
                  step={0.5}
                  withInput
                  unit="/s"
                  inputClassName="w-14"
                  dimmed={!on}
                  onChangeStart={() => live.start('Cycle speed')}
                  onChange={(speed) => live.change({ speed })}
                  onChangeEnd={live.end}
                  onCommit={(speed) => set({ speed }, 'Cycle speed')}
                />
              </Field>
              <SegmentedControl
                size="sm"
                fullWidth
                aria-label="How the colors move"
                value={current.mode}
                onValueChange={(mode) => set({ mode }, 'Cycle mode')}
                options={[
                  { value: 'loop', label: 'Loop', tooltip: 'Round and round: water, conveyor belts' },
                  { value: 'back-and-forth', label: 'Back and forth', tooltip: 'To the end and back: pulsing runes, breathing lava' },
                ]}
                                />
              <More id="pixel.ramp-cycle" changed={current.unevenness > 0 || current.smooth}>
                <Field label="Unevenness" hint="Some steps last longer than others, so fire and flicker never look mechanical">
                  <Slider
                    value={current.unevenness}
                    min={0}
                    max={1}
                    step={0.05}
                    withInput
                    inputClassName="w-14"
                    dimmed={!on}
                    onChangeStart={() => live.start('Cycle unevenness')}
                    onChange={(unevenness) => live.change({ unevenness })}
                    onChangeEnd={live.end}
                    onCommit={(unevenness) => set({ unevenness }, 'Cycle unevenness')}
                  />
                </Field>
                <Field label="Blend" hint="Fade between steps instead of swapping whole colors (for painted art; pixel art looks best without)">
                  <Checkbox checked={current.smooth} onCheckedChange={(smooth) => set({ smooth: smooth === true }, 'Cycle blending')} label="Fade between steps" />
                </Field>
              </More>
              <div className="flex items-center gap-2 border-t border-line pt-2">
                <Button size="sm" variant="secondary" icon={playing ? Pause : Play} onClick={() => setPlaying(path, !playing)}>
                  {playing ? 'Pause preview' : 'Preview on canvas'}
                </Button>
                {playing && !on ? <span className="text-2xs text-fg-subtle">This ramp is off</span> : null}
              </div>
            </>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
