/**
 * Editing one Tuning control by hand (its menu: Edit…): name, group and
 * description; its kind; for a number its range, step, unit and an optional
 * switch on its row; for a choice its options; "Show while playing"; and what
 * it drives, each setting with how it follows (set, times, plus, from–to,
 * hue...) and the shape of the travel behind its own disclosure. An accent
 * "Ask the AI to change this…" hands anything else to the AI. Each change is
 * one undo step.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, RotateCcw, Sparkles, Trash, Undo2, X } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Field, IconButton, Input, NumberField, Select, Switch, toast, Tooltip, Collapse } from '@/components/ui'
import { worldUndoTarget } from '@/terrain/store'
import { cn } from '@/lib/cn'
import { SLIDER_CURVES, SLIDER_KINDS, sliderDefault, sliderRange, type Slider, type SliderTarget } from '@shared/sliders/format'
import { useSceneStore } from '@/store/scene'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { sliderContext, useSlidersStore } from './store'
import {
  removeSlider,
  removeTarget,
  renameSlider,
  resetSlider,
  setChoiceOptions,
  setSliderDescription,
  setSliderGroup,
  setSliderHasSwitch,
  setSliderInPlay,
  setSliderKind,
  setSliderRange,
  setTargetCurve,
  setTargetEnds,
  setTargetMap,
  setToggleOffValue,
} from './actions'
import { qualityLimitNote, targetWords, valueText } from './describe'

const NONE: string[] = []

const KIND_WORDS: Record<Slider['kind'], string> = { number: 'Slider', switch: 'Switch', choice: 'Choice', color: 'Color', text: 'Text', button: 'Button' }

const MAP_WORDS: Record<SliderTarget['map'], string> = {
  set: 'Becomes the value',
  blend: 'From – to',
  multiply: 'Times the value',
  add: 'Plus the value',
  hue: 'Takes the hue',
  hueShift: 'Hue turns by it',
  saturation: 'Saturation times it',
  brightness: 'Brightness times it',
}
const CURVE_WORDS: Record<NonNullable<SliderTarget['curve']>, string> = { linear: 'Even', smooth: 'Smooth', easeIn: 'Slow start', easeOut: 'Slow end' }

/** Ways a target can follow a control of this kind. */
function mapsFor(kind: Slider['kind'], target: SliderTarget): SliderTarget['map'][] {
  if (kind === 'number') return ['set', 'blend', 'multiply', 'add', 'hue', 'hueShift', 'saturation', 'brightness']
  if (kind === 'color') return ['set', 'multiply']
  if (kind === 'choice') return target.to && !Array.isArray(target.to) ? ['set', 'multiply', 'add'] : ['set']
  if (kind === 'text') return ['set']
  return ['set', 'blend']
}

export function SliderEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const sliders = useSlidersStore((s) => s.doc.sliders)
  const slider = sliders.find((x) => x.id === id)
  const groups = useMemo(() => [...new Set(sliders.map((x) => x.group).filter((g): g is string => !!g))], [sliders])
  const problems = useSlidersStore((s) => s.problems[id]) ?? NONE
  const doc = useSceneStore((s) => s.doc)
  if (!slider) return null
  const [min, max] = sliderRange(slider)
  const remove = (putBack: boolean) => {
    onClose()
    removeSlider(id, putBack)
    toast(`Removed ${slider.label}${putBack ? ', and put back what it drove' : ''}`, { action: { label: 'Undo', onClick: () => worldUndoTarget().undo() } })
  }
  const enter = (event: React.KeyboardEvent<HTMLInputElement>) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()
  return (
    <div className="flex max-h-[min(640px,calc(100vh-48px))] flex-col [--field-label-width:68px]" data-testid="slider-editor">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pr-1.5 pl-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">Edit {slider.label}</span>
        <IconButton label="Close" icon={X} onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-col gap-1.5 overflow-y-auto px-3 py-2.5">
        <Field label="Name">
          <Input size="sm" defaultValue={slider.label} key={`l${slider.label}`} aria-label="Name" onBlur={(e) => renameSlider(id, e.target.value)} onKeyDown={enter} />
        </Field>
        <Field label="Group">
          <Input
            size="sm"
            defaultValue={slider.group ?? ''}
            key={`g${slider.group ?? ''}`}
            placeholder="None"
            aria-label="Group"
            onBlur={(e) => setSliderGroup(id, e.target.value)}
            onKeyDown={enter}
            trailing={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label="Pick a group" icon={ChevronDown} size="sm" variant="ghost" tooltip={false} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {[...new Set([...groups, 'Player', 'World', 'Look', 'Game'])].map((g) => (
                    <DropdownMenuItem key={g} onSelect={() => setSliderGroup(id, g)}>
                      {g}
                    </DropdownMenuItem>
                  ))}
                  {slider.group ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => setSliderGroup(id, '')}>No group</DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            }
          />
        </Field>
        <Field label="About">
          <Input size="sm" defaultValue={slider.description ?? ''} key={`d${slider.description ?? ''}`} placeholder="What it changes" aria-label="Description" onBlur={(e) => setSliderDescription(id, e.target.value)} onKeyDown={enter} />
        </Field>
        <Field label="Kind">
          <Select<Slider['kind']>
            value={slider.kind}
            onValueChange={(kind) => setSliderKind(id, kind)}
            options={SLIDER_KINDS.map((k) => ({ value: k, label: KIND_WORDS[k] }))}
            size="sm"
            className="flex-1"
            aria-label="Kind"
          />
        </Field>
        {slider.kind === 'number' ? (
          <>
            <Field label="Range">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <NumberField value={min} aria-label="Minimum" className="min-w-0 flex-1" onCommit={(v) => setSliderRange(id, { min: v })} />
                <span className="text-xs text-fg-subtle">to</span>
                <NumberField value={max} aria-label="Maximum" className="min-w-0 flex-1" onCommit={(v) => setSliderRange(id, { max: v })} />
              </div>
            </Field>
            {(() => {
              const note = qualityLimitNote({ ...slider, value: max, toggle: undefined }, sliderContext())
              return note ? <p className="-mt-0.5 pl-[calc(var(--field-label-width)+8px)] text-[11px] leading-4 text-fg-subtle" data-testid="slider-range-limit">{note}; Quality is in the scene's Look.</p> : null
            })()}
            <Field label="Step">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <NumberField value={slider.step ?? 0} min={0} aria-label="Step" className="min-w-0 flex-1" onCommit={(v) => setSliderRange(id, { step: v > 0 ? v : null })} />
                <Input size="sm" defaultValue={slider.unit ?? ''} key={`u${slider.unit ?? ''}`} placeholder="Unit" aria-label="Unit" className="w-16" onBlur={(e) => setSliderRange(id, { unit: e.target.value })} onKeyDown={enter} />
              </div>
            </Field>
            <Field label="Switch" hint="A switch on the row: off gives what it drives the off value (Glow on/off + strength)">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Switch checked={!!slider.toggle} onCheckedChange={(on) => setSliderHasSwitch(id, on)} aria-label="Switch on the row" />
                {slider.toggle ? (
                  <>
                    <span className="text-xs text-fg-subtle">off gives</span>
                    <NumberField
                      value={slider.toggle.offValue ?? min}
                      aria-label="Value when off"
                      className="min-w-0 flex-1"
                      onCommit={(v) => setToggleOffValue(id, v)}
                    />
                  </>
                ) : null}
              </div>
            </Field>
          </>
        ) : null}
        {slider.kind === 'choice' ? <ChoiceOptions slider={slider} /> : null}
        <Field label="In Play" hint="When some controls have it, only those show while the game runs (everything shows while paused)">
          <Switch checked={!!slider.inPlay} onCheckedChange={(on) => setSliderInPlay(id, on)} label="Show while playing" />
        </Field>
        {slider.kind === 'button' ? (
          <div className="mt-1 rounded-md bg-raised px-2.5 py-2 text-xs leading-[18px] text-fg-muted">
            Game code runs when it is pressed:
            <code className="mt-1 block truncate font-mono text-[11px] text-fg">game.sliders.onPress('{slider.id}', () =&gt; …)</code>
          </div>
        ) : (
          <div className="mt-1 border-t border-line pt-2">
            <div className="pb-1 text-xs font-medium text-fg-muted">What it drives</div>
            {slider.targets.length ? (
              <ul className="flex flex-col gap-0.5">
                {slider.targets.map((t, i) => (
                  <TargetRow key={`${t.on}|${t.field}|${i}`} slider={slider} target={t} index={i} words={targetWords(t, doc)} />
                ))}
              </ul>
            ) : (
              <p className="text-xs leading-[18px] text-fg-subtle">Nothing yet: game code reads it as game.sliders.get("{slider.id}").</p>
            )}
            {problems.length ? <p className="pt-1 text-xs text-warning">{problems[0]}</p> : null}
            <p className="pt-1.5 text-[11px] leading-4 text-fg-subtle">To add more, right-click a setting and choose Add to slider.</p>
          </div>
        )}
        <Button
          size="sm"
          variant="accent"
          icon={Sparkles}
          fullWidth
          className="mt-1"
          onClick={() => {
            onClose()
            draftAgentRequest(`Change the Tuning control "${slider.label}" (${slider.id}) so that `)
          }}
        >
          Ask the AI to change this…
        </Button>
      </div>
      <div className="flex shrink-0 items-center gap-1 border-t border-line px-2 py-1.5">
        {slider.kind === 'button' ? null : (
          <Button size="sm" variant="ghost" icon={RotateCcw} disabled={sliderDefault(slider) === slider.value} title={`Move it back to ${valueText({ ...slider, value: sliderDefault(slider), toggle: undefined })}`} onClick={() => resetSlider(id)}>
            Reset to {valueText({ ...slider, value: sliderDefault(slider), toggle: undefined })}
          </Button>
        )}
        <span className="flex-1" />
        {/* Removing is quiet (a menu, then an Undo in the toast): the two ways differ in what happens to the settings it drove. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" icon={Trash} trailingIcon={ChevronDown}>
              Remove
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem icon={Trash} danger onSelect={() => remove(false)}>
              {slider.targets.length ? 'Remove, keep how it looks now' : `Remove ${slider.label}`}
            </DropdownMenuItem>
            {slider.targets.length ? (
              <DropdownMenuItem icon={Undo2} danger onSelect={() => remove(true)}>
                Remove and put back how it was
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/** A setting the control drives: its words, and (opened) how it follows and the shape of the travel. */
function TargetRow({ slider, target, index, words }: { slider: Slider; target: SliderTarget; index: number; words: string }) {
  const [open, setOpen] = useState(false)
  const maps = mapsFor(slider.kind, target)
  const ends = Array.isArray(target.to) && typeof target.to[0] === 'number' && typeof target.to[1] === 'number' ? (target.to as [number, number]) : null
  return (
    <li className="group/t flex flex-col rounded px-1 text-xs text-fg hover:bg-hover/60" data-testid="slider-target">
      <div className="flex min-h-6 items-center gap-1 py-0.5">
        <Tooltip content={`${words}${target.scene === '*' ? ', in every scene' : ''}`}>
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 flex-1 items-start gap-1 text-left">
            <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('mt-0.5 shrink-0 text-fg-subtle transition-transform duration-150', open && 'rotate-90')} />
            {/* Whole words, wrapped: "PlatformerCharacter · run speed" must never be cut to "· r…". */}
            <span className="min-w-0 flex-1 leading-4 [overflow-wrap:anywhere]">
              {words}
              {target.scene === '*' ? <span className="ml-1 text-[10px] whitespace-nowrap text-fg-subtle">every scene</span> : null}
            </span>
          </button>
        </Tooltip>
        <IconButton label="Stop driving this" icon={X} size="sm" className="opacity-0 group-hover/t:opacity-100 focus-visible:opacity-100" onClick={() => removeTarget(slider.id, index)} />
      </div>
      <Collapse open={open}>
        <div className="flex flex-col gap-1 pb-1.5 pl-4 [--field-label-width:44px]">
          {maps.length > 1 ? (
            <Field label="How">
              <Select<SliderTarget['map']> value={target.map} onValueChange={(map) => setTargetMap(slider.id, index, map)} options={maps.map((m) => ({ value: m, label: MAP_WORDS[m] }))} size="sm" className="flex-1" aria-label="How it follows" />
            </Field>
          ) : null}
          {slider.kind === 'number' ? (
            <Field label="Curve">
              <Select<NonNullable<SliderTarget['curve']>> value={target.curve ?? 'linear'} onValueChange={(curve) => setTargetCurve(slider.id, index, curve)} options={SLIDER_CURVES.map((c) => ({ value: c, label: CURVE_WORDS[c] }))} size="sm" className="flex-1" aria-label="Curve" />
            </Field>
          ) : null}
          {ends ? (
            <Field label={target.map === 'add' ? 'By' : 'From'}>
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <NumberField value={ends[0]} aria-label="At the slider's start" className="min-w-0 flex-1" onCommit={(v) => setTargetEnds(slider.id, index, [v, ends[1]])} />
                <span className="text-fg-subtle">to</span>
                <NumberField value={ends[1]} aria-label="At the slider's end" className="min-w-0 flex-1" onCommit={(v) => setTargetEnds(slider.id, index, [ends[0], v])} />
              </div>
            </Field>
          ) : null}
        </div>
      </Collapse>
    </li>
  )
}

/** A choice's options: rename in place, remove (two at least), add. */
function ChoiceOptions({ slider }: { slider: Slider }) {
  const options = slider.options ?? []
  const [adding, setAdding] = useState('')
  return (
    <Field label="Options" alignTop>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {options.map((o, i) => (
          <div key={`${o}|${i}`} className="group/o flex items-center gap-1">
            <Input
              size="sm"
              defaultValue={o}
              aria-label={`Option ${i + 1}`}
              className="min-w-0 flex-1"
              onBlur={(e) => {
                const next = options.slice()
                next[i] = e.target.value
                if (e.target.value.trim() && e.target.value !== o) setChoiceOptions(slider.id, next)
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            <IconButton label={`Remove ${o}`} icon={X} size="sm" disabled={options.length <= 2} onClick={() => setChoiceOptions(slider.id, options.filter((_, j) => j !== i))} />
          </div>
        ))}
        {options.length < 12 ? (
          <div className="flex items-center gap-1">
            <Input
              size="sm"
              value={adding}
              placeholder="Add an option"
              aria-label="New option"
              className="min-w-0 flex-1"
              onChange={(e) => setAdding(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && adding.trim()) {
                  setChoiceOptions(slider.id, [...options, adding])
                  setAdding('')
                }
              }}
            />
            <IconButton label="Add option" icon={Plus} size="sm" disabled={!adding.trim()} onClick={() => {
              setChoiceOptions(slider.id, [...options, adding])
              setAdding('')
            }} />
          </div>
        ) : null}
      </div>
    </Field>
  )
}
