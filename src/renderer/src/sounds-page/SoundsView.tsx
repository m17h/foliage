/**
 * The Sounds page (title bar › Data › Music and sounds): every song and sound the game has or uses,
 * with its length, its waveform and where it plays. Pick one to hear it, rename it, replace it
 * everywhere, or change a song by hand (SoundDetail, SongControls). A file dropped on a row replaces
 * that sound; dropped anywhere else it joins the project.
 */
import { useEffect, useMemo, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { AudioLines, CircleAlert, Music2, Plus, Replace, Sparkles, Upload } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, ICON_STROKE, SearchInput, Select, Spinner } from '@/components/ui'
import { cn } from '@/lib/cn'
import { droppedPaths, isFileManagerDrag } from '@/panels/assets/import'
import { getFileIndex } from '@/panels/assets/file-index'
import { openCodeView } from '@/panels/code/code-store'
import { shellStore } from '@/shell/shell-store'
import { useProjectStore } from '@/store/project'
import { aiTag } from '@/tags/surfaces'
import type { UnclearSound } from '@shared/sound/usage'
import { addSounds, askAboutSound, replaceWithFiles } from './actions'
import { lengthText, useSoundFacts } from './facts'
import { filterSounds, KIND_LABELS, soundItems, usesLine, type SoundFilter, type SoundItem, type SoundKind } from './list'
import { stopPlayer } from './player'
import { RoundPlay } from './RoundPlay'
import { SoundDetail } from './SoundDetail'
import { soundBook, useSoundFiles } from './store'
import { useSoundsUi } from './ui-store'
import { useSoundUses, watchSoundUses } from './uses'
import { useVersions } from './versions'
import { Wave } from './Wave'

const FILTERS: { value: SoundFilter; label: string }[] = [
  { value: 'all', label: 'All sounds' },
  { value: 'music', label: 'Music' },
  { value: 'effect', label: 'Effects' },
  { value: 'ambience', label: 'Ambience' },
  { value: 'voice', label: 'Voices' },
  { value: 'own', label: 'In this project' },
  { value: 'unused', label: 'Not used' },
]
const HEADINGS: Record<SoundKind, string> = { music: 'Music', ambience: 'Ambience', effect: 'Effects', voice: 'Voices' }

export const COMPOSE_REQUEST =
  'Compose original music for this game with compose_song: look at the game first, then write a song that fits its mood and pace, with a real name, a melody with a shape and sections that differ. Set it as the scene’s music and tell me what to listen for.'

export function useSoundItems(): SoundItem[] | null {
  const tree = useProjectStore((s) => s.files)
  const files = useSoundFiles((s) => s.files)
  const uses = useSoundUses((s) => s.uses)
  return useMemo(() => {
    if (!uses) return null
    const paths = getFileIndex(tree).all.filter((n) => n.kind === 'file').map((n) => n.path)
    return soundItems({ paths, files, book: soundBook(files), uses })
  }, [tree, files, uses])
}

export function SoundsView() {
  const items = useSoundItems()
  const { selected, query, filter } = useSoundsUi()
  const unclear = useSoundUses((s) => s.unclear)
  const [dropping, setDropping] = useState(false)
  useEffect(() => {
    const stopWatching = watchSoundUses()
    return () => {
      stopWatching()
      stopPlayer()
    }
  }, [])
  const shown = useMemo(() => filterSounds(items ?? [], filter, query), [items, filter, query])
  const item = shown.find((i) => i.ref === selected) ?? shown[0] ?? null
  const mayPlay = unclear.some((u) => u.why !== 'made')

  const drop = (event: DragEvent): void => {
    if (!isFileManagerDrag(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    setDropping(false)
    void addSounds(droppedPaths(event.dataTransfer)).then((path) => path && useSoundsUi.setState({ selected: path, filter: 'all', query: '' }))
  }

  return (
    <div
      className={cn('flex min-h-0 min-w-0 flex-1 flex-col', dropping && 'bg-accent-soft')}
      data-testid="sounds-view"
      onDragOver={(event) => {
        if (!isFileManagerDrag(event.dataTransfer)) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={drop}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <SearchInput value={query} onValueChange={(q) => useSoundsUi.setState({ query: q })} placeholder="Search by name or place" className="w-56" />
        <Select<SoundFilter> value={filter} onValueChange={(f) => useSoundsUi.setState({ filter: f })} options={FILTERS} aria-label="Show" className="w-36" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" icon={Plus} className="ml-auto">
              Add
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem icon={Upload} description="wav, mp3, ogg, flac or m4a" onSelect={() => void addSounds().then((path) => path && useSoundsUi.setState({ selected: path, filter: 'all', query: '' }))}>
              My own file…
            </DropdownMenuItem>
            <DropdownMenuItem icon={Music2} description="The AI composes it; you change it by hand" onSelect={() => askAboutSound(null, COMPOSE_REQUEST)}>
              A new song
            </DropdownMenuItem>
            <DropdownMenuItem icon={AudioLines} description="The AI makes it from your words" onSelect={() => askAboutSound(null, 'Make a new sound effect for the game: ')}>
              A new sound effect
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!items ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner label="Looking for the game’s sounds" />
        </div>
      ) : !items.length ? (
        <EmptyState
          icon={Music2}
          title="No music or sounds yet"
          description="Ask the AI to compose a song, or drop your own audio files here."
          action={
            <Button variant="accent" icon={Sparkles} onClick={() => askAboutSound(null, COMPOSE_REQUEST)}>
              Compose music with AI
            </Button>
          }
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto py-2">
            {shown.length ? <Rows items={shown} selected={item?.ref ?? null} mayPlay={mayPlay} /> : <p className="px-4 py-8 text-center text-sm text-fg-muted">{query ? `Nothing matches “${query}”.` : 'Nothing here.'}</p>}
            {unclear.length && filter !== 'own' && !query ? <Unclear places={unclear} /> : null}
          </div>
          {item ? <SoundDetail key={item.ref} item={item} mayPlay={mayPlay} /> : null}
        </div>
      )}
    </div>
  )
}

function Rows({ items, selected, mayPlay }: { items: SoundItem[]; selected: string | null; mayPlay: boolean }) {
  const groups = (Object.keys(HEADINGS) as SoundKind[]).map((kind) => ({ kind, items: items.filter((i) => i.kind === kind) })).filter((g) => g.items.length)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-sound-row]')]
    const at = rows.findIndex((row) => row === document.activeElement)
    const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)]
    if (at < 0 || !next) return
    event.preventDefault()
    next.focus()
    next.click()
  }
  return (
    <div onKeyDown={onKeyDown}>
      {groups.map((group) => (
        <section key={group.kind} aria-label={HEADINGS[group.kind]} className="mb-3">
          <h3 className="flex h-7 items-center gap-1.5 px-4 text-2xs font-semibold tracking-wide text-fg-subtle uppercase">
            {HEADINGS[group.kind]}
            <span className="font-normal text-fg-faint tabular-nums">{group.items.length}</span>
          </h3>
          <div className="flex flex-col px-1.5">
            {group.items.map((item) => (
              <Row key={item.ref} item={item} selected={item.ref === selected} mayPlay={mayPlay} />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function Row({ item, selected, mayPlay }: { item: SoundItem; selected: boolean; mayPlay: boolean }) {
  const facts = useSoundFacts(item.swap?.to ?? item.ref)
  const [over, setOver] = useState(false)
  const offered = useVersions((s) => s.entries[item.ref]?.offer?.choices.length ?? 0)
  const line = item.unused ? (mayPlay ? 'No use found' : 'Not used') : usesLine(item)
  return (
    <div
      {...aiTag('sound', { sound: item.ref }, item.name)}
      className={cn('group/sound flex h-12 min-w-0 items-center gap-3 rounded-md px-2.5', over ? 'bg-accent-soft shadow-[inset_0_0_0_1px_var(--color-accent-line)]' : selected ? 'bg-active' : 'hover:bg-hover')}
      onDragOver={(event) => {
        if (!isFileManagerDrag(event.dataTransfer)) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!isFileManagerDrag(event.dataTransfer)) return
        event.preventDefault()
        event.stopPropagation()
        setOver(false)
        useSoundsUi.setState({ selected: item.ref })
        void replaceWithFiles(item.ref, droppedPaths(event.dataTransfer))
      }}
    >
      <RoundPlay sound={item.ref} name={item.name} />
      <button
        type="button"
        data-sound-row={item.ref}
        aria-current={selected ? 'true' : undefined}
        title={`${item.name} · ${KIND_LABELS[item.kind]}`}
        onClick={() => useSoundsUi.setState({ selected: item.ref })}
        className="flex h-full min-w-0 flex-1 items-center gap-3 text-left outline-offset-[-2px]"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-sm', item.unused ? 'text-fg-muted' : 'text-fg')}>{item.name}</span>
          <span className="flex min-w-0 items-center gap-1 text-xs text-fg-subtle">
            {item.error ? (
              <span className="flex min-w-0 items-center gap-1 text-danger">
                <CircleAlert size={11} strokeWidth={2} aria-hidden className="shrink-0" />
                <span className="truncate">{item.error.split('\n')[0]}</span>
              </span>
            ) : over ? (
              <span className="truncate text-accent">Drop to replace it everywhere</span>
            ) : item.swap ? (
              <span className="flex min-w-0 items-center gap-1">
                <Replace size={11} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-accent" />
                <span className="truncate">Plays {item.swapName}</span>
              </span>
            ) : offered ? (
              <span className="truncate text-accent">{offered === 1 ? 'A new version to listen to' : `${offered} versions to choose from`}</span>
            ) : (
              <span className="truncate">{line}</span>
            )}
          </span>
        </span>
        <Wave peaks={facts?.peaks ?? null} seconds={facts?.seconds ?? 0} className="hidden h-6 w-28 shrink-0 @min-[900px]/data:block" />
        <span className="w-11 shrink-0 text-right text-xs text-fg-subtle tabular-nums">{facts ? lengthText(facts.seconds) : facts === null ? '–' : ''}</span>
      </button>
    </div>
  )
}

/** Code this page cannot follow, said plainly instead of left out. */
function Unclear({ places }: { places: UnclearSound[] }) {
  const named = places.filter((p) => p.why === 'name')
  const opens = places.filter((p) => p.why === 'opens')
  const made = places.filter((p) => p.why === 'made')
  const list = (title: string, line: string, rows: UnclearSound[]) =>
    rows.length ? (
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium text-fg-muted">{title}</p>
        <p className="text-xs text-fg-subtle">{line}</p>
        {rows.slice(0, 8).map((p) => (
          <button
            key={`${p.file}:${p.line}`}
            type="button"
            title={p.text}
            onClick={() => {
              shellStore.getState().setScreen('world')
              openCodeView(p.file, { line: p.line })
            }}
            className="w-fit max-w-full truncate rounded-sm text-left font-mono text-xs text-fg-muted hover:text-fg"
          >
            {p.file}, line {p.line}
          </button>
        ))}
        {rows.length > 8 ? <p className="text-xs text-fg-subtle">and {rows.length - 8} more</p> : null}
      </div>
    ) : null
  return (
    <section aria-label="Sounds in code" className="mx-4 mt-2 flex flex-col gap-3 border-t border-line pt-3 pb-4" data-testid="unclear-sounds">
      {list('Chosen while the game runs', 'This code works out which sound to play, so a sound without a known use may still be heard. Replacing it works here too.', named)}
      {list('Opened by code', 'This code opens audio files by itself and works out which one while the game runs. Replacing a sound is not heard there.', opens)}
      {list('Made by code', 'This code makes its own sound, so it is not in the list and cannot be replaced here.', made)}
    </section>
  )
}
