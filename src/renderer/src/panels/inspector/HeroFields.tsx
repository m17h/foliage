/**
 * The built-in hero's part of the Model section (`builtin:hero`, made by the
 * engine's code, shared/hero3d): what it is, "Use my own model…" (the
 * section's model picker; the behavior and everything else stay), its
 * colors, and under the section's More its cloak, sword, hair and the rest
 * of its colors. Colors live in the model path, so they are undoable like
 * any field and survive in the scene file.
 */
import { Box } from 'lucide-react'
import { HERO_COLOR_FIELDS, HERO_DEFAULT_COLORS, heroPath, parseHeroPath, type HeroOptions } from '@shared/hero3d'
import type { Entity } from '@shared/scene'
import { Button, Field } from '@/components/ui'
import type { SelectOptionEntry } from '@/components/ui'
import { BoundCheckbox, BoundColor, BoundSelect, type Apply } from './bound-fields'

type Key = (typeof HERO_COLOR_FIELDS)[number]['key']

const optionsOf = (e: Entity): HeroOptions | null => (e.components.model?.file ? parseHeroPath(e.components.model.file) : null)

/** Changes one option of the hero's path (nothing for objects that do not show the hero). */
function applyHero(change: (o: HeroOptions) => HeroOptions): (entity: Entity) => ReturnType<Apply<unknown>> {
  return (entity) => {
    const o = optionsOf(entity)
    const model = entity.components.model
    if (!o || !model) return null
    const file = heroPath(change(o))
    return file === model.file ? null : { components: { model: { ...model, file } } }
  }
}

const colorApply = (key: Key): Apply<string> => (e, v) => applyHero((o) => ({ ...o, colors: { ...o.colors, [key]: v } }))(e)
const flagApply = (key: 'cape' | 'sword'): Apply<boolean> => (e, v) => applyHero((o) => ({ ...o, [key]: v }))(e)
const hairApply: Apply<HeroOptions['hairstyle']> = (e, v) => applyHero((o) => ({ ...o, hairstyle: v }))(e)
const HAIR_OPTIONS: SelectOptionEntry<HeroOptions['hairstyle']>[] = [
  { value: 'short', label: 'Short' }, { value: 'long', label: 'Long' }, { value: 'none', label: 'None' },
]

export function isHeroModel(file: string): boolean {
  return parseHeroPath(file) !== null
}

/** Shown near the top of the Model section. */
export function HeroLook({ ids, files, label, onUseOwn }: { ids: readonly string[]; files: readonly string[]; label: () => string; onUseOwn: () => void }) {
  const opts = files.map((f) => parseHeroPath(f) ?? { colors: HERO_DEFAULT_COLORS, cape: true, sword: true, hairstyle: 'short' as const })
  return (
    <>
      <Field label="Character" hint="The built-in hero: made by the engine, with its animations, so it runs, jumps and fights before you have a model">
        <Button size="sm" variant="secondary" icon={Box} className="min-w-0 flex-1" onClick={onUseOwn}>
          Use my own model…
        </Button>
      </Field>
      {HERO_COLOR_FIELDS.slice(0, 4).map(({ key, label: text }) => (
        <Field key={key} label={text}>
          <BoundColor ids={ids} values={opts.map((o) => o.colors[key])} label={label} apply={colorApply(key)} aria-label={`${text} color`} />
        </Field>
      ))}
    </>
  )
}

/** Under the section's More: the rest of the colors, cloak, sword and hair. */
export function HeroMore({ ids, files, label }: { ids: readonly string[]; files: readonly string[]; label: () => string }) {
  const opts = files.map((f) => parseHeroPath(f) ?? { colors: HERO_DEFAULT_COLORS, cape: true, sword: true, hairstyle: 'short' as const })
  return (
    <>
      {HERO_COLOR_FIELDS.slice(4).map(({ key, label: text }) => (
        <Field key={key} label={text}>
          <BoundColor ids={ids} values={opts.map((o) => o.colors[key])} label={label} apply={colorApply(key)} aria-label={`${text} color`} />
        </Field>
      ))}
      <Field label="Gear">
        <div className="flex flex-1 items-center gap-4">
          <BoundCheckbox ids={ids} values={opts.map((o) => o.cape)} label={label} apply={flagApply('cape')} text="Cloak" aria-label="Cloak" />
          <BoundCheckbox ids={ids} values={opts.map((o) => o.sword)} label={label} apply={flagApply('sword')} text="Sword" aria-label="Sword" />
        </div>
      </Field>
      <Field label="Hair">
        <BoundSelect ids={ids} values={opts.map((o) => o.hairstyle)} label={label} apply={hairApply} options={HAIR_OPTIONS} aria-label="Hair style" />
      </Field>
    </>
  )
}
