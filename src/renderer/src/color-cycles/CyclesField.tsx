/**
 * "Color cycles" (shared/color-cycle.ts): colors of the art that move along a
 * ramp over time, edited by hand. One field serves sprites (the sprite
 * section's More, for any image, imported PNGs included) and tile maps (the
 * Tilemap section's More). Cycles that come with the art (a sheet's, from
 * Pixel Studio's cycling ramps) are listed first; the object's own are added
 * by clicking the art's colors in the order they flow, then given a speed and
 * a way to move. Every change is one undo step and shows live in the viewport
 * and in Play.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ArrowRight, Pipette, Plus, Trash2, X } from 'lucide-react'
import { colorCycle, cycleHex, cycleName, DEFAULT_CYCLE_SPEED, DEFAULT_CYCLE_TOLERANCE, MAX_CYCLE_COLORS, MAX_CYCLES, type ColorCycle } from '@shared/color-cycle'
import { Button, Checkbox, Field, IconButton, Input, More, Popover, PopoverAnchor, PopoverContent, SegmentedControl, Slider, Switch } from '@/components/ui'
import { cn } from '@/lib/cn'

/** Pixels the eyedropper shows (RGBA, row-major). */
export interface PickerArt {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** How the field changes the object's own list: drags are one undo step (begin, live, end). */
export interface CycleListEdit {
  commit(list: ColorCycle[]): void
  begin(): void
  live(list: ColorCycle[]): void
  end(list: ColorCycle[]): void
}

interface Props {
  /** Cycles that come with the art (read-only here), and where they are changed. */
  fixed: readonly ColorCycle[]
  fixedNote: string
  own: readonly ColorCycle[]
  edit: CycleListEdit
  /** What the eyedropper shows; null while it loads. */
  art: PickerArt | null
  hint: string
}

const NEW = -1

export function CyclesField({ fixed, fixedNote, own, edit, art, hint }: Props) {
  const [editing, setEditing] = useState<number | null>(null)
  const replaced = (index: number, cycle: ColorCycle) => own.map((c, i) => (i === index ? cycle : c))
  const update = (index: number, cycle: ColorCycle) => edit.commit(replaced(index, cycle))
  const editOf = (index: number): CycleEdit => ({
    begin: edit.begin,
    live: (cycle) => edit.live(replaced(index, cycle)),
    end: (cycle) => edit.end(replaced(index, cycle)),
    commit: (cycle) => update(index, cycle),
  })

  return (
    <Field label="Color cycles" hint={hint} alignTop>
      <div className="flex min-w-0 flex-1 flex-col gap-1" data-testid="color-cycles">
        {fixed.map((cycle, i) => (
          <div key={`fixed-${i}`} className="flex min-w-0 items-center gap-1.5" title={fixedNote}>
            <Strip colors={cycle.colors} dimmed={!cycle.on} />
            <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{cycleName(cycle, i)}</span>
            <span className="shrink-0 text-2xs text-fg-faint">from the art</span>
          </div>
        ))}
        {own.map((cycle, i) => (
          <CycleEditor
            key={i}
            open={editing === i}
            onOpenChange={(open) => setEditing(open ? i : null)}
            cycle={cycle}
            art={art}
            edit={editOf(i)}
            onRemove={() => {
              setEditing(null)
              edit.commit(own.filter((_, k) => k !== i))
            }}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEditing(i)}
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm py-0.5 text-left hover:bg-hover"
                aria-label={`Edit ${cycleName(cycle, i)}`}
              >
                <Strip colors={cycle.colors} dimmed={!cycle.on} />
                <span className={cn('min-w-0 flex-1 truncate text-xs', cycle.on ? 'text-fg' : 'text-fg-subtle')}>{cycleName(cycle, i)}</span>
                <span className="shrink-0 text-2xs text-fg-faint tabular">{cycle.speed}/s</span>
              </button>
              <Switch checked={cycle.on} onCheckedChange={(on) => update(i, { ...cycle, on })} aria-label={`${cycleName(cycle, i)} on`} />
            </div>
          </CycleEditor>
        ))}
        {own.length + fixed.length < MAX_CYCLES ? (
          <CycleEditor
            open={editing === NEW}
            onOpenChange={(open) => setEditing(open ? NEW : null)}
            cycle={null}
            art={art}
            edit={{
              begin: () => {},
              live: () => {},
              end: () => {},
              commit: (next) => {
                edit.commit([...own, next])
                setEditing(own.length)
              },
            }}
          >
            <Button size="sm" variant="secondary" icon={Plus} className="self-start" onClick={() => setEditing(NEW)}>
              Add a color cycle
            </Button>
          </CycleEditor>
        ) : null}
      </div>
    </Field>
  )
}

function Strip({ colors, dimmed }: { colors: readonly string[]; dimmed?: boolean }) {
  return (
    <span className={cn('flex h-3.5 shrink-0 overflow-hidden rounded-[2px] border border-line-strong', dimmed && 'opacity-50')}>
      {colors.slice(0, 12).map((c, i) => (
        <span key={i} className="h-full w-2.5" style={{ background: c }} />
      ))}
    </span>
  )
}

interface CycleEdit {
  begin(): void
  live(cycle: ColorCycle): void
  end(cycle: ColorCycle): void
  commit(cycle: ColorCycle): void
}

/**
 * The settings of one cycle in a popover beside its row: colors picked from
 * the art in the order they flow, speed, loop or back-and-forth; under More
 * unevenness, blending and how closely colors must match. A new cycle (no
 * `cycle`) is added once it has two colors.
 */
function CycleEditor(props: {
  open: boolean
  onOpenChange(open: boolean): void
  cycle: ColorCycle | null
  art: PickerArt | null
  edit: CycleEdit
  onRemove?(): void
  children: ReactNode
}) {
  const { cycle, open } = props
  const [draft, setDraft] = useState<string[]>([])
  useEffect(() => {
    if (!open) setDraft([])
  }, [open])
  const colors = cycle ? cycle.colors : draft
  const current = cycle ?? colorCycle({ colors: ['#000000', '#ffffff'], speed: DEFAULT_CYCLE_SPEED })
  const set = (patch: Partial<ColorCycle>) => {
    if (cycle) props.edit.commit({ ...cycle, ...patch })
  }
  const slide = <K extends 'speed' | 'unevenness'>(key: K) => ({
    onChangeStart: props.edit.begin,
    onChange: (v: number) => cycle && props.edit.live({ ...cycle, [key]: v }),
    onChangeEnd: (v: number) => cycle && props.edit.end({ ...cycle, [key]: v }),
    onCommit: (v: number) => set({ [key]: v } as Partial<ColorCycle>),
  })
  const addColor = (hex: string) => {
    if (colors.includes(hex) || colors.length >= MAX_CYCLE_COLORS) return
    if (cycle) return set({ colors: [...colors, hex] })
    const next = [...draft, hex]
    setDraft(next)
    if (next.length >= 2) props.edit.commit(colorCycle({ colors: next }))
  }
  const removeColor = (hex: string) => {
    if (cycle) {
      if (colors.length > 2) set({ colors: colors.filter((c) => c !== hex) })
    } else setDraft(draft.filter((c) => c !== hex))
  }

  return (
    <Popover open={open} onOpenChange={props.onOpenChange}>
      <PopoverAnchor asChild>
        <div>{props.children}</div>
      </PopoverAnchor>
      <PopoverContent padded side="left" align="start" className="w-[296px]" onKeyDown={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg">{cycle ? 'Color cycle' : 'New color cycle'}</span>
            {cycle && props.onRemove ? <IconButton label="Remove this cycle" icon={Trash2} size="sm" onClick={props.onRemove} /> : null}
          </div>
          <ArtPicker art={props.art} picked={colors} onPick={addColor} />
          <div className="flex min-h-[26px] flex-wrap items-center gap-0.5 rounded-sm bg-app p-1" aria-label="Colors in the order they flow">
            {colors.length ? (
              colors.map((c, i) => (
                <span key={c} className="flex items-center gap-0.5">
                  {i > 0 ? <ArrowRight aria-hidden className="size-2.5 text-fg-faint" /> : null}
                  <button
                    type="button"
                    title={`${c}: click to take it out`}
                    aria-label={`Take out ${c}`}
                    disabled={!!cycle && colors.length <= 2}
                    onClick={() => removeColor(c)}
                    className="group relative size-[18px] rounded-[2px] border border-line-strong"
                    style={{ background: c }}
                  >
                    <X aria-hidden className="absolute inset-0 m-auto size-3 text-white opacity-0 mix-blend-difference group-enabled:group-hover:opacity-100" />
                  </button>
                </span>
              ))
            ) : (
              <span className="px-1 text-2xs text-fg-subtle">Click the art above to pick colors, in the order they flow</span>
            )}
          </div>
          {cycle ? (
            <>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="secondary" icon={ArrowLeftRight} onClick={() => set({ colors: [...colors].reverse() })}>
                  Reverse
                </Button>
                <Input
                  size="sm"
                  defaultValue={cycle.name ?? ''}
                  placeholder="Name (e.g. water)"
                  aria-label="Cycle name"
                  className="min-w-0 flex-1"
                  onBlur={(e) => {
                    const name = e.target.value.trim().slice(0, 60)
                    if (name !== (cycle.name ?? '')) set({ name: name || undefined })
                  }}
                />
              </div>
              <Field label="Speed" hint="Steps per second: how fast the colors move along">
                <Slider value={current.speed} min={0.5} max={30} step={0.5} withInput unit="/s" inputClassName="w-14" aria-label="Speed" {...slide('speed')} />
              </Field>
              <SegmentedControl
                size="sm"
                fullWidth
                                  aria-label="How the colors move"
                value={current.mode}
                onValueChange={(mode) => set({ mode })}
                options={[
                  { value: 'loop', label: 'Loop', tooltip: 'Round and round: water, conveyor belts' },
                  { value: 'back-and-forth', label: 'Back and forth', tooltip: 'To the end and back: pulsing runes, breathing lava' },
                ]}
              />
              <More id="inspector.sprite-cycle" changed={current.unevenness > 0 || current.smooth || (current.tolerance ?? DEFAULT_CYCLE_TOLERANCE) !== DEFAULT_CYCLE_TOLERANCE}>
                <Field label="Unevenness" hint="Some steps last longer than others, so fire and flicker never look mechanical">
                  <Slider value={current.unevenness} min={0} max={1} step={0.05} withInput inputClassName="w-14" aria-label="Unevenness" {...slide('unevenness')} />
                </Field>
                <Field label="Blend" hint="Fade between steps instead of swapping whole colors (for painted, smooth art)">
                  <Checkbox checked={current.smooth} onCheckedChange={(smooth) => set({ smooth: smooth === true })} label="Fade between steps" />
                </Field>
                <Field label="Color match" hint="How close a pixel must be to a picked color to move with it. Raise it for photos, painted or compressed images">
                  <Slider
                    value={current.tolerance ?? DEFAULT_CYCLE_TOLERANCE}
                    min={0}
                    max={64}
                    step={1}
                    withInput
                    inputClassName="w-14"
                    marks={[DEFAULT_CYCLE_TOLERANCE]}
                    onReset={() => set({ tolerance: undefined })}
                    aria-label="Color match"
                    onChangeStart={props.edit.begin}
                    onChange={(v) => cycle && props.edit.live({ ...cycle, tolerance: Math.round(v) })}
                    onChangeEnd={(v) => cycle && props.edit.end({ ...cycle, tolerance: Math.round(v) })}
                    onCommit={(tolerance) => set({ tolerance: tolerance === DEFAULT_CYCLE_TOLERANCE ? undefined : Math.round(tolerance) })}
                  />
                </Field>
              </More>
            </>
          ) : (
            <p className="text-2xs leading-4 text-fg-subtle">Pick two or more colors. Pixels of each color then show the next ones in turn, so a pattern drawn in these colors flows along them.</p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The art, big and crisp, as an eyedropper: clicking a pixel picks its color. */
function ArtPicker({ art, picked, onPick }: { art: PickerArt | null; picked: readonly string[]; onPick(hex: string): void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState<string | null>(null)
  const width = art?.width ?? 1
  const height = art?.height ?? 1
  const box = 264
  const scale = Math.min(box / width, 160 / height, width < box ? Math.max(1, Math.floor(Math.min(box / width, 160 / height))) : 1)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !art) return
    canvas.width = art.width
    canvas.height = art.height
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(art.data), art.width, art.height), 0, 0)
  }, [art])

  const colorAt = (e: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }): string | null => {
    if (!art) return null
    const r = e.currentTarget.getBoundingClientRect()
    const x = Math.floor(((e.clientX - r.left) / r.width) * art.width)
    const y = Math.floor(((e.clientY - r.top) / r.height) * art.height)
    if (x < 0 || y < 0 || x >= art.width || y >= art.height) return null
    const i = (y * art.width + x) * 4
    if (art.data[i + 3]! < 8) return null
    return cycleHex(art.data[i]!, art.data[i + 1]!, art.data[i + 2]!)
  }

  if (!art) return <div className="grid h-16 place-items-center rounded-sm border border-line text-2xs text-fg-subtle">Loading the art…</div>
  return (
    <div className="flex flex-col gap-1">
      <div className="pixel-transparent grid place-items-center overflow-hidden rounded-sm border border-line p-1">
        <canvas
          ref={canvasRef}
          aria-label="Pick colors from the art"
          className="pixel-crisp block cursor-crosshair"
          style={{ width: w, height: h }}
          onPointerMove={(e) => setHover(colorAt(e))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            const hex = colorAt(e)
            if (hex) onPick(hex)
          }}
        />
      </div>
      <div className="flex h-4 items-center gap-1.5 text-2xs text-fg-subtle">
        <Pipette aria-hidden className="size-3" />
        {hover ? (
          <>
            <span className="size-3 rounded-[2px] border border-line-strong" style={{ background: hover }} />
            <span className="tabular">{hover}</span>
            <span>{picked.includes(hover) ? 'already in the cycle' : 'click to add'}</span>
          </>
        ) : (
          <span>Click the art to add a color</span>
        )}
      </div>
    </div>
  )
}
