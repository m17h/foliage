/**
 * Editing one slider by hand (from its menu: Edit…): its name and group,
 * the range, step and unit, what it drives (each with its way of following,
 * removable), reset and remove. Each change is one undo step.
 */
import { useMemo } from 'react'
import { RotateCcw, Trash, Undo2, X } from 'lucide-react'
import { Button, Field, IconButton, Input, NumberField } from '@/components/ui'
import { sliderDefault, sliderRange } from '@shared/sliders/format'
import { useSceneStore } from '@/store/scene'
import { sliderContext, useSlidersStore } from './store'
import { removeSlider, removeTarget, setTargetEnds, renameSlider, resetSlider, setSliderDescription, setSliderGroup, setSliderRange } from './actions'
import { qualityLimitNote, targetWords, valueText } from './describe'

const NONE: string[] = []

export function SliderEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const sliders = useSlidersStore((s) => s.doc.sliders)
  const slider = sliders.find((x) => x.id === id)
  const groups = useMemo(() => [...new Set(sliders.map((x) => x.group).filter((g): g is string => !!g))], [sliders])
  const problems = useSlidersStore((s) => s.problems[id]) ?? NONE
  const doc = useSceneStore((s) => s.doc)
  if (!slider) return null
  const [min, max] = sliderRange(slider)
  return (
    <div className="flex flex-col gap-2 p-3 [--field-label-width:64px]" data-testid="slider-editor">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">Edit slider</span>
        <IconButton label="Close" icon={X} onClick={onClose} />
      </div>
      <Field label="Name">
        <Input size="sm" defaultValue={slider.label} key={`l${slider.label}`} aria-label="Name" onBlur={(e) => renameSlider(id, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </Field>
      <Field label="Group">
        <Input size="sm" defaultValue={slider.group ?? ''} key={`g${slider.group ?? ''}`} placeholder="None" list={`slider-groups-${id}`} aria-label="Group" onBlur={(e) => setSliderGroup(id, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <datalist id={`slider-groups-${id}`}>
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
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
            const note = qualityLimitNote({ ...slider, value: max }, sliderContext())
            return note ? <p className="-mt-1 pl-[var(--field-label-width)] text-[11px] leading-4 text-fg-subtle" data-testid="slider-range-limit">{note}; Quality is in the scene's Look.</p> : null
          })()}
          <Field label="Step">
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <NumberField value={slider.step ?? 0} min={0} aria-label="Step" className="min-w-0 flex-1" onCommit={(v) => setSliderRange(id, { step: v > 0 ? v : null })} />
              <Input size="sm" defaultValue={slider.unit ?? ''} key={`u${slider.unit ?? ''}`} placeholder="Unit" aria-label="Unit" className="w-16" onBlur={(e) => setSliderRange(id, { unit: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            </div>
          </Field>
        </>
      ) : null}
      <Field label="About">
        <Input size="sm" defaultValue={slider.description ?? ''} key={`d${slider.description ?? ''}`} placeholder="What it changes" aria-label="Description" onBlur={(e) => setSliderDescription(id, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </Field>
      <div className="pt-1">
        <div className="pb-1 text-xs font-medium text-fg-muted">What it drives</div>
        {slider.targets.length ? (
          <ul className="flex flex-col gap-0.5">
            {slider.targets.map((t, i) => (
              <li key={`${t.on}|${t.field}|${i}`} className="group/t flex flex-col rounded px-1 text-xs text-fg hover:bg-hover" data-testid="slider-target">
                <div className="flex min-h-6 items-center gap-1">
                  <span className="min-w-0 flex-1 truncate" title={`${t.on} ${t.field}`}>
                    {targetWords(t, doc)}
                  </span>
                  <IconButton label="Stop driving this" icon={X} size="sm" className="opacity-0 group-hover/t:opacity-100 focus-visible:opacity-100" onClick={() => removeTarget(id, i)} />
                </div>
                {Array.isArray(t.to) && typeof t.to[0] === 'number' && typeof t.to[1] === 'number' ? (
                  <div className="flex items-center gap-1.5 pb-1 text-fg-subtle">
                    <span>{t.map === 'add' ? 'Changes by' : 'From'}</span>
                    <NumberField value={t.to[0]} aria-label="At the slider's start" className="min-w-0 flex-1" onCommit={(v) => setTargetEnds(id, i, [v, (t.to as [number, number])[1]])} />
                    <span>to</span>
                    <NumberField value={t.to[1]} aria-label="At the slider's end" className="min-w-0 flex-1" onCommit={(v) => setTargetEnds(id, i, [(t.to as [number, number])[0], v])} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-fg-subtle">Nothing yet: game code reads it as game.sliders.get("{slider.id}").</p>
        )}
        {problems.length ? <p className="pt-1 text-xs text-warning">{problems[0]}</p> : null}
        <p className="pt-1 text-xs text-fg-subtle">To add more, right-click a setting and choose Add to slider.</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
        <Button size="sm" variant="ghost" icon={RotateCcw} disabled={sliderDefault(slider) === slider.value} onClick={() => resetSlider(id)}>
          Reset to {valueText({ ...slider, value: sliderDefault(slider) })}
        </Button>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" icon={Undo2} title="Remove it and put back what it drove" onClick={() => { onClose(); removeSlider(id, true) }}>
          Put back
        </Button>
        <Button size="sm" variant="danger" icon={Trash} onClick={() => { onClose(); removeSlider(id, false) }}>
          Remove
        </Button>
      </div>
    </div>
  )
}
