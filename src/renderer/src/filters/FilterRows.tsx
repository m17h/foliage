/**
 * The project's screen filters in the scene's Look: each on or off, in
 * drawing order (move up/down), its settings (uniforms) under a disclosure,
 * right-click any of them to make a Tuning slider for it. A filter that does
 * not compile says so (icon and words) and is skipped. Without filters, one
 * quiet line hands the idea to the AI. The editing view draws them only with
 * "Show screen filters" on (filters/view.ts); while it is off a quiet line
 * says where they show and turns it on or off.
 */
import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Ellipsis, Sparkles, Trash, TriangleAlert } from 'lucide-react'
import { ColorField, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Field, IconButton, Slider, Switch, Tooltip, Collapse } from '@/components/ui'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { LazySliderSource } from '@/sliders/LazySliderSource'
import { type FilterDoc, type FilterUniform } from '@shared/filters/format'
import { deleteFilter, filterDoc, moveFilter, setFilterDocQuietly, setFilterEnabled, useFiltersStore, type FilterEntry } from './store'
import { SHOW_FILTERS_HINT, useFiltersView } from './view'

const ASK = 'Make me a screen filter that '

export function ScreenFilterRows() {
  const filters = useFiltersStore((s) => s.filters)
  const connected = useFiltersStore((s) => s.connected)
  const shown = useFiltersView((s) => s.show)
  if (!connected) return null
  return (
    <div className="flex flex-col" data-testid="screen-filters">
      <div className="flex items-center pt-2.5 pb-0.5">
        <span className="flex-1 text-2xs font-medium tracking-wide text-fg-subtle uppercase">Screen filters</span>
        <IconButton label="Ask the AI for a screen filter" icon={Sparkles} size="sm" onClick={() => draftAgentRequest(ASK)} />
      </div>
      {filters.length ? (
        <>
          {filters.map((f, i) => <FilterRow key={f.id} entry={f} first={i === 0} last={i === filters.length - 1} />)}
          <div className="flex min-h-6 items-center gap-1 text-xs text-fg-subtle" data-testid="screen-filters-view">
            <span>{shown ? 'Shown in the view and in Play.' : 'Shown in Play.'}</span>
            <Tooltip content={SHOW_FILTERS_HINT}>
              <button type="button" onClick={() => useFiltersView.getState().setShow(!shown)} className="rounded text-fg-muted underline-offset-2 hover:text-fg hover:underline">
                {shown ? 'Hide in the view' : 'Show in the view'}
              </button>
            </Tooltip>
          </div>
        </>
      ) : (
        <button type="button" onClick={() => draftAgentRequest(ASK)} className="h-6 rounded text-left text-xs text-fg-subtle hover:text-fg-muted">
          None yet: ask the AI for one (CRT, pixelate, halftone…)
        </button>
      )}
    </div>
  )
}

function FilterRow({ entry, first, last }: { entry: FilterEntry; first: boolean; last: boolean }) {
  const [open, setOpen] = useState(false)
  const doc = entry.doc
  const problem = entry.error ?? entry.compileError
  const uniforms = doc ? Object.entries(doc.uniforms) : []
  return (
    <div className="group/f -mx-1 rounded px-1 hover:bg-hover/40" data-filter-id={entry.id}>
      <div className="flex h-7 min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          disabled={!uniforms.length}
          className="flex min-w-0 flex-1 items-center gap-1 text-left text-sm text-fg-muted disabled:cursor-default"
        >
          <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 text-fg-subtle transition-transform duration-150', open && 'rotate-90', !uniforms.length && 'invisible')} />
          <span className="min-w-0 truncate">{doc?.label ?? entry.id}</span>
          {problem ? (
            <Tooltip content={problem}>
              <TriangleAlert size={12} strokeWidth={2} aria-label="Not drawn: see why" className="shrink-0 text-warning" />
            </Tooltip>
          ) : null}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={`${doc?.label ?? entry.id} options`} icon={Ellipsis} size="sm" className="opacity-0 group-hover/f:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={ArrowUp} disabled={first} onSelect={() => moveFilter(entry.id, -1)}>
              Draw earlier
            </DropdownMenuItem>
            <DropdownMenuItem icon={ArrowDown} disabled={last} onSelect={() => moveFilter(entry.id, 1)}>
              Draw later
            </DropdownMenuItem>
            <DropdownMenuItem icon={Sparkles} onSelect={() => draftAgentRequest(`Change the screen filter "${doc?.label ?? entry.id}" (${entry.path}) so that `)}>
              Ask the AI to change it…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={Trash} danger onSelect={() => void deleteFilter(entry.id)}>
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <LazySliderSource address={doc ? { on: [`filter:${entry.id}`], field: 'enabled', label: doc.label ?? entry.id } : null} className="flex-none">
          <Switch checked={!!doc?.enabled && !problem} disabled={!doc || !!problem} onCheckedChange={(on) => setFilterEnabled(entry.id, on)} aria-label={`${doc?.label ?? entry.id} on`} />
        </LazySliderSource>
      </div>
      <Collapse open={open && !!doc}>
        <div className="flex flex-col gap-1 pb-1.5 pl-4">
          {doc ? uniforms.map(([name, u]) => <UniformField key={name} id={entry.id} doc={doc} name={name} u={u} />) : null}
        </div>
      </Collapse>
    </div>
  )
}

function UniformField({ id, doc, name, u }: { id: string; doc: FilterDoc; name: string; u: FilterUniform }) {
  const label = u.label ?? name
  const set = (value: number | boolean | string) => {
    const current = filterDoc(id) ?? doc
    const now = current.uniforms[name]
    if (!now) return
    setFilterDocQuietly(id, { ...current, uniforms: { ...current.uniforms, [name]: { ...now, value } } })
  }
  const address = { on: [`filter:${id}`], field: `uniforms.${name}`, label: `${doc.label ?? id} ${label.toLowerCase()}`, ...(u.type === 'number' ? { min: u.min, max: u.max, step: u.step } : {}) }
  return (
    <Field label={label}>
      <LazySliderSource address={address} color={u.type === 'color'}>
        {u.type === 'number' ? (
          <Slider value={typeof u.value === 'number' ? u.value : 0} min={u.min ?? 0} max={u.max ?? 1} step={u.step ?? 0.01} withInput aria-label={label} onChange={set} />
        ) : u.type === 'color' ? (
          <ColorField value={String(u.value)} className="flex-1" aria-label={label} onChange={set} onCommit={set} />
        ) : (
          <Switch checked={u.value === true} onCheckedChange={set} aria-label={label} />
        )}
      </LazySliderSource>
    </Field>
  )
}
