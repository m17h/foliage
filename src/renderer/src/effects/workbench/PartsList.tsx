/**
 * The workbench's left column: the effect itself (its own settings), then its
 * parts in file order. Click a part to edit it; double-click or F2 renames;
 * drag to reorder; the eye hides it on the stage, the target shows only it
 * (solo); the menu (right click or ⋯) duplicates, moves, removes. Parts that
 * another part starts (chains) are indented and say by which. "Add part"
 * adds a blank part or one copied from a built-in effect (with the parts it
 * starts). Removing a part that starts others asks whether those go too;
 * removing a part another part starts says that its chain goes with it.
 */
import { useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, CornerDownRight, Crosshair, Eye, EyeOff, Grid2x2, Layers, MoreHorizontal, Pencil, Plus, Sparkles, Trash2, Waves, Wind, Zap } from 'lucide-react'
import type { EffectDoc, Emitter } from '@shared/effects/format'
import { BUILTIN_EFFECTS, builtinEffect, builtinEffectSource } from '@shared/effects/library'
import { gradientToStops } from '@shared/effects/edit'
import { addPart, addParts, blankBeam, blankBend, blankPart, blankPictureBreak, blankTrail, chainedOnlyBy, duplicatePart, MAX_PARTS, movePart, partNameProblem, partWithChain, removePart, renamePart, descendants, startedBy } from '@shared/effects/parts'
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ICON_STROKE,
  InlineText,
  SearchList,
  toast,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { changeWorkbenchEffect, type WorkbenchEffect } from './edit'
import { useWorkbench, workbenchStore } from './store'

/** What a bending part shows as its swatch (it draws no color of its own). */
const BEND_SWATCH = 'repeating-conic-gradient(#9aa1ad 0% 25%, #4a505c 0% 50%) 50% / 6px 6px'

/** The part's colors over life as a small CSS gradient (its swatch). */
function swatch(e: Emitter): string {
  // A bend draws no color: a small checker it would bend.
  if (e.distort) return BEND_SWATCH
  const stops = gradientToStops(e.color)
  if (stops.length === 1) return stops[0]!.color
  return `linear-gradient(90deg, ${stops.map((s) => `${s.color} ${Math.round(s.t * 100)}%`).join(', ')})`
}

const CHAIN_EVENT_WORDS = { death: 'ends', collide: 'hits the ground', birth: 'starts' } as const

/** "Starts when a particle of rocket ends", for a part another part starts. */
function startedLine(doc: EffectDoc, name: string): string | null {
  const parent = doc.emitters.find((p) => p.subEmitters.some((s) => s.emitter === name))
  if (!parent) return null
  const on = parent.subEmitters.find((s) => s.emitter === name)!.on
  return `Starts when a particle of ${parent.name} ${CHAIN_EVENT_WORDS[on]}`
}

export function PartsList({ effect }: { effect: WorkbenchEffect }) {
  const doc = effect.doc!
  const selected = useWorkbench((s) => s.part)
  const hidden = useWorkbench((s) => s.hidden)
  const solo = useWorkbench((s) => s.solo)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Removing | null>(null)
  const [fromBuiltin, setFromBuiltin] = useState(false)
  const [drop, setDrop] = useState<{ name: string; where: 'above' | 'below' } | null>(null)
  const names = doc.emitters.map((e) => e.name)
  const full = names.length >= MAX_PARTS
  const select = (part: string | null) => workbenchStore.getState().set({ part })

  const add = (kind: 'particles' | 'beam' | 'trail' | 'bend' | 'pieces' = 'particles') => {
    let added = ''
    const part = kind === 'beam' ? blankBeam('beam', doc.color) : kind === 'trail' ? blankTrail('trail', doc.color) : kind === 'bend' ? blankBend('bend') : kind === 'pieces' ? blankPictureBreak('pieces') : blankPart('part', doc.color)
    const label = { particles: 'Add a part', beam: 'Add a beam', trail: 'Add a trail of its path', bend: 'Add a part that bends the picture', pieces: "Add a part that breaks the object's picture" }[kind]
    const ok = changeWorkbenchEffect(label, (raw) => {
      const result = addPart(raw, part, selected)
      added = result.name
      return result.raw
    })
    if (ok) {
      select(added)
      setRenaming(added)
    }
  }

  const duplicate = (name: string) => {
    let added = ''
    if (changeWorkbenchEffect(`Duplicate the ${name} part`, (raw) => {
      const result = duplicatePart(raw, name)
      added = result?.name ?? ''
      return result?.raw ?? null
    })) select(added)
  }

  const rename = (from: string, to: string) => {
    const name = to.trim()
    if (name === from) return
    const problem = effect.raw ? partNameProblem(effect.raw, from, name) : null
    if (problem) {
      toast.error('That name cannot be used', { description: problem })
      return
    }
    if (changeWorkbenchEffect(`Rename the ${from} part to ${name}`, (raw) => renamePart(raw, from, name))) workbenchStore.getState().renamed(from, name)
  }

  const move = (name: string, to: number) => {
    changeWorkbenchEffect(`Move the ${name} part`, (raw) => movePart(raw, name, to))
  }

  const remove = (name: string, withChained: boolean) => {
    const going = withChained && effect.raw ? [name, ...chainedOnlyBy(effect.raw, name)] : [name]
    const ok = changeWorkbenchEffect(going.length > 1 ? `Remove the ${name} part and the parts it starts` : `Remove the ${name} part`, (raw) => removePart(raw, name, { withChained }))
    if (ok && going.includes(selected ?? '')) select(null)
  }

  const askRemove = (name: string) => {
    if (names.length <= 1) return
    const raw = effect.raw
    const chained = raw ? chainedOnlyBy(raw, name) : []
    // Parts it starts that would go with it (not when that would leave nothing), and parts that start it (their chain to it goes).
    const going = chained.length && chained.length < names.length - 1 ? chained : []
    const starters = raw ? startedBy(raw, name).filter((n) => n !== name) : []
    if (going.length || starters.length) setRemoving({ name, chained: going, starters })
    else remove(name, false)
  }

  const toggleHidden = (name: string) => {
    const s = workbenchStore.getState()
    s.set({ hidden: s.hidden.includes(name) ? s.hidden.filter((n) => n !== name) : [...s.hidden, name] })
  }
  const toggleSolo = (name: string) => {
    const s = workbenchStore.getState()
    s.set({ solo: s.solo === name ? null : name })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (renaming || e.defaultPrevented) return
    const at = selected === null ? -1 : names.indexOf(selected)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      select(names[Math.min(names.length - 1, at + 1)] ?? null)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      select(at <= 0 ? null : names[at - 1]!)
    } else if (e.key === 'F2' && selected) {
      e.preventDefault()
      setRenaming(selected)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
      e.preventDefault()
      askRemove(selected)
    }
  }

  return (
    <aside aria-label="Parts" className="flex w-60 shrink-0 flex-col border-r border-line bg-panel" data-testid="workbench-parts">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line pr-1 pl-3">
        <Layers size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
        <h3 className="text-sm font-semibold text-fg">Parts</h3>
        <span className="text-xs text-fg-subtle tabular">{names.length}</span>
        <span className="flex-1" />
        <DropdownMenu>
          <Tooltip content={full ? `An effect has at most ${MAX_PARTS} parts` : 'Add a part: particles of their own (flames, smoke, sparks…), a beam, a trail, a bend of the picture, or the object’s own picture in pieces'}>
            <DropdownMenuTrigger asChild disabled={full}>
              <Button size="sm" variant="ghost" icon={Plus} disabled={full} data-testid="workbench-add-part">
                Add part
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          {/* The new part's name field keeps the focus (not the menu's button). */}
          <DropdownMenuContent align="end" className="min-w-56" onCloseAutoFocus={(event) => event.preventDefault()}>
            <DropdownMenuItem icon={Plus} onSelect={() => add()}>
              Blank part
            </DropdownMenuItem>
            <DropdownMenuItem icon={Zap} onSelect={() => add('beam')} data-testid="workbench-add-beam">
              Beam to a target
            </DropdownMenuItem>
            <DropdownMenuItem icon={Wind} onSelect={() => add('trail')} data-testid="workbench-add-trail">
              Trail of its path
            </DropdownMenuItem>
            <DropdownMenuItem icon={Waves} onSelect={() => add('bend')} data-testid="workbench-add-bend">
              Bend the picture
            </DropdownMenuItem>
            <DropdownMenuItem icon={Grid2x2} onSelect={() => add('pieces')} data-testid="workbench-add-pieces">
              Break the object into pixels
            </DropdownMenuItem>
            <DropdownMenuItem icon={Sparkles} onSelect={() => setFromBuiltin(true)}>
              From a built-in effect…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div role="tree" aria-label="Parts of the effect" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto py-1 outline-none" onKeyDown={onKeyDown}>
        <div
          role="treeitem"
          aria-selected={selected === null}
          data-part="@effect"
          onClick={() => select(null)}
          className={cn('mx-1 flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm', selected === null ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg')}
        >
          <Sparkles size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate">The whole effect</span>
          <span className="text-2xs text-fg-subtle">{doc.loop ? 'repeats' : 'once'}</span>
        </div>
        <div className="mx-3 my-1 h-px bg-line" aria-hidden />
        {doc.emitters.map((e, i) => {
          const started = startedLine(doc, e.name)
          const isHidden = solo ? solo !== e.name : hidden.includes(e.name)
          const isSolo = solo === e.name
          return (
            <ContextMenu key={e.name}>
              <ContextMenuTrigger asChild>
                <div
                  role="treeitem"
                  aria-selected={selected === e.name}
                  data-part={e.name}
                  draggable={renaming !== e.name}
                  onDragStart={(ev) => {
                    ev.dataTransfer.setData('application/x-foliage-effect-part', e.name)
                    ev.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(ev) => {
                    if (!ev.dataTransfer.types.includes('application/x-foliage-effect-part')) return
                    ev.preventDefault()
                    const r = ev.currentTarget.getBoundingClientRect()
                    setDrop({ name: e.name, where: ev.clientY < r.top + r.height / 2 ? 'above' : 'below' })
                  }}
                  onDragLeave={() => setDrop(null)}
                  onDrop={(ev) => {
                    const from = ev.dataTransfer.getData('application/x-foliage-effect-part')
                    const where = drop?.where ?? 'below'
                    setDrop(null)
                    if (!from || from === e.name) return
                    const fromIndex = names.indexOf(from)
                    let to = i + (where === 'below' ? 1 : 0)
                    if (fromIndex < to) to--
                    move(from, to)
                  }}
                  onDragEnd={() => setDrop(null)}
                  onClick={() => select(e.name)}
                  onDoubleClick={() => setRenaming(e.name)}
                  title={started ?? undefined}
                  className={cn(
                    'group relative mx-1 flex h-8 cursor-default items-center gap-2 rounded-md pr-1 text-sm',
                    selected === e.name ? 'bg-accent-soft text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg',
                    isHidden && 'opacity-50',
                  )}
                  style={{ paddingLeft: started ? 22 : 8 }}
                >
                  {drop?.name === e.name ? <span aria-hidden className={cn('absolute inset-x-1 h-0.5 rounded-full bg-accent', drop.where === 'above' ? 'top-0' : 'bottom-0')} /> : null}
                  {started ? <CornerDownRight size={12} strokeWidth={2} aria-label={started} className="absolute left-2 shrink-0 text-fg-faint" /> : null}
                  <span aria-hidden className="size-3.5 shrink-0 rounded-sm border border-black/30" style={{ background: swatch(e) }} />
                  {renaming === e.name ? (
                    <InlineText
                      value={e.name}
                      autoEdit
                      required
                      maxLength={60}
                      aria-label="Part name"
                      className="min-w-0 flex-1 text-sm"
                      onCommit={(v) => rename(e.name, v)}
                      onEditingChange={(editing) => !editing && setRenaming(null)}
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  )}
                  <RowToggle label={isSolo ? 'Show every part' : 'Show only this part'} on={isSolo} onClick={() => toggleSolo(e.name)} testId={`part-solo-${e.name}`}>
                    <Crosshair size={12} strokeWidth={2} />
                  </RowToggle>
                  <RowToggle label={hidden.includes(e.name) ? `Show ${e.name} on the stage` : `Hide ${e.name} on the stage`} on={hidden.includes(e.name)} onClick={() => toggleHidden(e.name)} testId={`part-hide-${e.name}`}>
                    {hidden.includes(e.name) ? <EyeOff size={12} strokeWidth={2} /> : <Eye size={12} strokeWidth={2} />}
                  </RowToggle>
                  <PartMenu
                    name={e.name}
                    index={i}
                    count={names.length}
                    full={full}
                    onRename={() => setRenaming(e.name)}
                    onDuplicate={() => duplicate(e.name)}
                    onMove={(to) => move(e.name, to)}
                    onRemove={() => askRemove(e.name)}
                    trigger="dots"
                  />
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="min-w-52" onCloseAutoFocus={(event) => event.preventDefault()}>
                <ContextMenuItem icon={Pencil} shortcut="F2" onSelect={() => setRenaming(e.name)}>
                  Rename
                </ContextMenuItem>
                <ContextMenuItem icon={Copy} disabled={full} onSelect={() => duplicate(e.name)}>
                  Duplicate
                </ContextMenuItem>
                <ContextMenuItem icon={ArrowUp} disabled={i === 0} onSelect={() => move(e.name, i - 1)}>
                  Move up
                </ContextMenuItem>
                <ContextMenuItem icon={ArrowDown} disabled={i === names.length - 1} onSelect={() => move(e.name, i + 1)}>
                  Move down
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem icon={Trash2} danger disabled={names.length <= 1} shortcut="Delete" onSelect={() => askRemove(e.name)}>
                  Remove
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
      </div>
      <p className="shrink-0 border-t border-line px-3 py-2 text-2xs leading-snug text-fg-subtle">Hiding and showing only one part change the stage only, not the effect.</p>
      <RemoveDialog removing={removing} onClose={() => setRemoving(null)} onRemove={remove} />
      <BuiltinPartDialog open={fromBuiltin} onOpenChange={setFromBuiltin} full={full} onAdded={(name) => select(name)} />
    </aside>
  )
}

function RowToggle({ label, on, onClick, testId, children }: { label: string; on: boolean; onClick: () => void; testId: string; children: ReactNode }) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        data-testid={testId}
        className={cn('flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-active hover:text-fg', on ? 'text-accent' : 'text-fg-subtle opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
        onClick={(ev) => {
          ev.stopPropagation()
          onClick()
        }}
      >
        {children}
      </button>
    </Tooltip>
  )
}

function PartMenu({ name, index, count, full, onRename, onDuplicate, onMove, onRemove }: { name: string; index: number; count: number; full: boolean; onRename: () => void; onDuplicate: () => void; onMove: (to: number) => void; onRemove: () => void; trigger: 'dots' }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`More for ${name}`}
          className="flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-subtle opacity-0 group-hover:opacity-100 hover:bg-active hover:text-fg focus-visible:opacity-100 data-[state=open]:opacity-100"
          onClick={(ev) => ev.stopPropagation()}
        >
          <MoreHorizontal size={12} strokeWidth={2} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52" onCloseAutoFocus={(event) => event.preventDefault()}>
        <DropdownMenuItem icon={Pencil} shortcut="F2" onSelect={onRename}>
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem icon={Copy} disabled={full} onSelect={onDuplicate}>
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem icon={ArrowUp} disabled={index === 0} onSelect={() => onMove(index - 1)}>
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem icon={ArrowDown} disabled={index === count - 1} onSelect={() => onMove(index + 1)}>
          Move down
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={Trash2} danger disabled={count <= 1} shortcut="Delete" onSelect={onRemove}>
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface Removing {
  name: string
  /** Parts only it starts: they can go too, or stay. */
  chained: string[]
  /** Parts that start it: their chain to it goes with it. */
  starters: string[]
}

const listWords = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

/**
 * Removing a part that is chained to others says what happens: the parts that start it lose that
 * chain; the parts it starts can go too or stay (named on the buttons: "Keep glitter").
 */
function RemoveDialog({ removing, onClose, onRemove }: { removing: Removing | null; onClose: () => void; onRemove: (name: string, withChained: boolean) => void }) {
  const chained = removing?.chained ?? []
  const starters = removing?.starters ?? []
  const them = listWords(chained)
  const lines: string[] = []
  if (removing && starters.length) lines.push(`Removing it also removes the ${starters.length > 1 ? 'chains' : 'chain'} from ${listWords(starters)} to it.`)
  if (removing && chained.length) lines.push(`It is the only part that starts ${them}. Kept, ${chained.length > 1 ? 'they come' : 'it comes'} out on ${chained.length > 1 ? 'their' : 'its'} own settings (a part with nothing per second and no bursts shows nothing).`)
  const done = (withChained: boolean) => {
    if (removing) onRemove(removing.name, withChained)
    onClose()
  }
  return (
    <Dialog open={!!removing} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={removing ? `Remove ${removing.name}?` : ''}
        description={lines[0] ?? ''}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            {chained.length ? (
              <>
                <Button variant="secondary" size="sm" data-testid="workbench-remove-keep" onClick={() => done(false)}>
                  Keep {them}
                </Button>
                <Button variant="danger" size="sm" data-testid="workbench-remove-chained" onClick={() => done(true)}>
                  Remove {them} too
                </Button>
              </>
            ) : (
              <Button variant="danger" size="sm" data-testid="workbench-remove-part" onClick={() => done(false)}>
                Remove {removing?.name}
              </Button>
            )}
          </>
        }
      >
        {lines[1] ? <p className="text-sm text-fg-muted">{lines[1]}</p> : null}
      </DialogContent>
    </Dialog>
  )
}

/** Every part of every built-in effect, searchable; picking one copies it (and the parts it starts) into this effect. */
function BuiltinPartDialog({ open, onOpenChange, full, onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; full: boolean; onAdded: (name: string) => void }) {
  const items = useMemo(
    () =>
      BUILTIN_EFFECTS.flatMap((b) => {
        const source = builtinEffectSource(b.id)
        const doc = builtinEffect(b.id)
        if (!source || !doc) return []
        return doc.emitters.map((e) => {
          const more = descendants(source, e.name)
          return {
            value: `${b.id}#${e.name}`,
            label: e.name,
            description: more.length ? `with ${more.join(', ')}` : undefined,
            group: doc.name,
            keywords: `${doc.name} ${doc.category}`,
          }
        })
      }),
    [],
  )
  const pick = (value: string) => {
    const [id, name] = value.split('#') as [string, string]
    const source = builtinEffectSource(id)
    const effectName = builtinEffect(id)?.name ?? id
    if (!source || full) return
    let added = ''
    const ok = changeWorkbenchEffect(`Add the ${name} part of ${effectName}`, (raw) => {
      const incoming = partWithChain(source, name)
      if (((raw.emitters as unknown[] | undefined)?.length ?? 0) + incoming.length > MAX_PARTS) {
        toast.error('Too many parts', { description: `An effect has at most ${MAX_PARTS} parts; ${name} comes with ${incoming.length - 1} more.` })
        return null
      }
      const result = addParts(raw, incoming)
      added = result.names[0] ?? ''
      return result.raw
    })
    onOpenChange(false)
    if (ok && added) onAdded(added)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add a part from a built-in effect" description="A copy of the part comes into this effect, with the parts it starts. The built-in stays as it is." size="md">
        <SearchList items={items} onSelect={pick} placeholder="Search parts and effects" aria-label="Parts of built-in effects" autoFocus maxHeight={360} empty="No part matches." />
      </DialogContent>
    </Dialog>
  )
}
