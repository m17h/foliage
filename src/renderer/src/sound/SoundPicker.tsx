/**
 * Add > Sound, and every "choose a sound" in the editor: the built-in sounds
 * grouped in plain words (Footsteps, Fire, Weather, Water, Nature...), the
 * project's own sounds (recipes and audio files), each with a play button,
 * and a search. Picking adds a sound object in the middle of the view, or
 * gives the choice to whoever asked (an object's Sound section, a behavior
 * card, Scene settings' music).
 */
import { useEffect, useMemo, useState } from 'react'
import { Play, Repeat, Square } from 'lucide-react'
import { create } from 'zustand'
import { isSoundFile } from '@shared/sound/usage'
import { SOUND_CATEGORIES } from '@shared/sound/format'
import { builtinSoundInfos, SOUND_CATEGORY_LABELS } from '@shared/sound/library'
import { Dialog, DialogContent, SearchInput, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import { nameOfSound } from '@/sounds-page/names'
import { useSoundFiles } from '@/sounds-page/store'
import { addSoundObject } from './actions'
import { stopPreview, togglePreview, usePreview } from './preview'

interface PickerState {
  open: boolean
  onPick: ((ref: string) => void) | null
  title: string | null
  /** Only these kinds (music: files and loops). */
  only: 'music' | null
  show(onPick?: (ref: string) => void, options?: { title?: string; only?: 'music' }): void
  hide(): void
}

export const useSoundPicker = create<PickerState>((set) => ({
  open: false,
  onPick: null,
  title: null,
  only: null,
  show: (onPick, options) => set({ open: true, onPick: onPick ?? null, title: options?.title ?? null, only: options?.only ?? null }),
  hide: () => set({ open: false, onPick: null, title: null, only: null }),
}))

/** Opens the picker (Add > Sound…, or to choose a sound for something). */
export function openSoundPicker(onPick?: (ref: string) => void, options?: { title?: string; only?: 'music' }): void {
  useSoundPicker.getState().show(onPick, options)
}

interface Item {
  ref: string
  name: string
  description: string
  group: string
  loop: boolean
}

const OWN = 'Your sounds'
const GROUP_ORDER: string[] = [OWN, ...SOUND_CATEGORIES.map((c) => SOUND_CATEGORY_LABELS[c])]

function useItems(only: 'music' | null): Item[] {
  const files = useProjectStore((s) => s.files)
  const documents = useSoundFiles((s) => s.files)
  return useMemo(() => {
    const own: Item[] = getFileIndex(files)
      .all.filter((n) => n.kind === 'file' && isSoundFile(n.path))
      .map((n) => ({ ref: n.path, name: nameOfSound(n.path, documents), description: n.path, group: OWN, loop: false }))
    if (only === 'music') return own
    const builtins: Item[] = builtinSoundInfos().map((s) => ({ ref: s.ref, name: s.name, description: s.description, group: SOUND_CATEGORY_LABELS[s.category], loop: s.loop }))
    return [...own, ...builtins]
  }, [files, documents, only])
}

export function PlayButton({ sound, label, className }: { sound: string; label?: string; className?: string }) {
  const playing = usePreview((s) => s.playing === sound)
  return (
    <Tooltip content={playing ? 'Stop' : (label ?? 'Listen')}>
      <button
        type="button"
        aria-label={playing ? 'Stop' : (label ?? 'Listen')}
        data-sound-play={sound}
        onClick={(e) => {
          e.stopPropagation()
          togglePreview(sound)
        }}
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-full border border-line text-fg-muted transition-colors duration-100 ease-out hover:border-line-strong hover:text-fg',
          playing && 'border-accent text-accent',
          className,
        )}
      >
        {playing ? <Square size={10} strokeWidth={2.25} fill="currentColor" /> : <Play size={11} strokeWidth={2.25} className="translate-x-px" fill="currentColor" />}
      </button>
    </Tooltip>
  )
}

export function SoundPicker() {
  const open = useSoundPicker((s) => s.open)
  const onPick = useSoundPicker((s) => s.onPick)
  const title = useSoundPicker((s) => s.title)
  const only = useSoundPicker((s) => s.only)
  const hide = useSoundPicker((s) => s.hide)
  const [query, setQuery] = useState('')
  const items = useItems(only)
  useEffect(() => {
    if (open) setQuery('')
    else stopPreview()
  }, [open])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q ? items.filter((i) => `${i.name} ${i.group} ${i.description} ${i.ref}`.toLowerCase().includes(q)) : items
    return GROUP_ORDER.map((group) => ({ group, items: list.filter((i) => i.group === group) })).filter((g) => g.items.length)
  }, [items, query])

  const pick = (item: Item) => {
    hide()
    if (onPick) onPick(item.ref)
    else addSoundObject(item.ref)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : hide())}>
      <DialogContent
        title={title ?? (onPick ? 'Choose a sound' : 'Add a sound')}
        description={onPick ? 'Listen with the play buttons; pick one to use it.' : 'It goes in the middle of the view and plays when the game runs. Listen with the play buttons.'}
        size="lg"
      >
        <SearchInput value={query} onValueChange={setQuery} placeholder={only === 'music' ? 'Search your music' : 'Search sounds'} autoFocus className="mb-3" />
        <div className="-mx-1 max-h-[60vh] overflow-y-auto px-1" data-testid="sound-picker">
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-fg-muted">
              {query ? `No sound matches “${query}”.` : only === 'music' ? 'No music in the project yet: ask the AI to compose a song, or add your own file (wav, mp3, ogg) in Data › Music and sounds.' : 'No sounds.'}
            </p>
          ) : null}
          {shown.map(({ group, items: groupItems }) => (
            <section key={group} className="mb-3">
              <h3 className="pb-1.5 text-2xs font-medium uppercase tracking-wide text-fg-subtle">{group}</h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-1.5">
                {groupItems.map((item) => (
                  <div
                    key={item.ref}
                    role="button"
                    tabIndex={0}
                    title={item.description}
                    data-sound={item.ref}
                    onClick={() => pick(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        pick(item)
                      }
                    }}
                    className="group flex min-w-0 cursor-default items-center gap-2 rounded-md border border-line px-2 py-1.5 text-left transition-colors duration-100 ease-out hover:border-line-strong hover:bg-hover focus-visible:border-accent focus-visible:outline-none"
                  >
                    <PlayButton sound={item.ref} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 text-xs text-fg-muted group-hover:text-fg">
                        <span className="truncate">{item.name}</span>
                        {item.loop ? <Repeat size={10} strokeWidth={2} aria-label="loops" className="shrink-0 text-fg-faint" /> : null}
                      </span>
                      <span className="block truncate text-2xs text-fg-subtle">{item.description}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
