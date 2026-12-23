/**
 * "Values in its code" on a behavior card: what is written in the behavior's
 * file, as controls that look like its settings. The few that matter most
 * show; the rest go in the card's one More, in named groups that open one by
 * one (what runs every frame, a list of presets, its words, the files it
 * uses), with a search over all of them.
 */
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { ChevronRight, CodeXml } from 'lucide-react'
import type { LiveNumber } from '@shared/live-numbers/format'
import { Collapse, disclosureMemory, SearchInput } from '@/components/ui'
import { cn } from '@/lib/cn'
import { openCodeView } from '@/panels/code/code-store'
import { codeValues, NO_VALUES, searchValues, usedFiles, type CodeFileGroups, type CodeGroup, type CodeValues } from './groups'
import { LiveRow, LiveVectorRow } from './LiveControls'
import { isLiveCodeFile, loadLiveScan, useLiveNumbers } from './store'
import { LiveWordsRow } from './WordsControls'

/** With more values than this, there is a search over them. */
const SEARCH_FROM = 12
/** Search results shown at once. */
const MOST_FOUND = 40
/** The longer names code values have get more room than a setting's. */
const ROWS = 'flex flex-col gap-1 [--field-label-width:112px] @max-[300px]:[--field-label-width:144px]'

/** The values of a behavior's code (project behaviors only; the engine's have settings). */
export function useCodeNumbers(source: string | undefined, behavior: string): CodeValues {
  const file = source && !source.startsWith('engine:') && isLiveCodeFile(source) ? source : null
  const scans = useLiveNumbers((s) => s.scans)
  // The files it uses are known as they are read, a step at a time.
  const files = file ? [file, ...usedFiles(file, scans)].join('\n') : ''
  useEffect(() => {
    for (const f of files.split('\n')) if (f) void loadLiveScan(f)
  }, [files])
  return useMemo(() => (file ? codeValues(file, behavior, scans) : NO_VALUES), [file, scans, behavior])
}

function Rows({ rows }: { rows: readonly LiveNumber[][] }) {
  return (
    <>
      {rows.map((row) => {
        const n = row[0]!
        return row.length > 1 ? <LiveVectorRow key={n.id} parts={row} /> : n.words ? <LiveWordsRow key={n.id} n={n} /> : <LiveRow key={n.id} n={n} />
      })}
    </>
  )
}

function Heading({ title, hint, file, line }: { title: string; hint?: string; file: string; line?: number }) {
  return (
    <div className="flex items-center gap-1.5 pt-2 pb-0.5">
      <h4 title={hint} className="min-w-0 flex-1 truncate text-2xs font-semibold tracking-wide text-fg-subtle uppercase select-none">
        {title}
      </h4>
      <button
        type="button"
        onClick={() => openCodeView(file, line ? { line } : undefined)}
        className="flex shrink-0 items-center gap-1 rounded-sm px-1 text-2xs text-fg-subtle hover:bg-hover hover:text-fg-muted"
      >
        <CodeXml size={11} strokeWidth={2} aria-hidden />
        View in code
      </button>
    </div>
  )
}

/** The block under a behavior's settings. */
export function CodeNumbersBlock({ numbers }: { numbers: CodeValues }) {
  if (!numbers.file || !numbers.rows.length) return null
  return (
    <div role="group" aria-label="Values in its code" className={ROWS} data-testid="code-numbers">
      <Heading title="Values in its code" file={numbers.file} line={numbers.rows[0]?.[0]?.line} />
      <Rows rows={numbers.rows} />
    </div>
  )
}

/** One group: its name and how many, open or closed (remembered). */
function Group({ group }: { group: CodeGroup }) {
  const id = `code:${group.key}`
  const [open, setOpen] = useState(() => disclosureMemory.read(id))
  useEffect(() => disclosureMemory.subscribe(id, setOpen), [id])
  return (
    <div data-testid="code-group">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => disclosureMemory.write(id, !open)}
        className="flex h-6 w-full min-w-0 items-center gap-1 rounded-sm text-left text-sm text-fg-muted select-none hover:bg-hover hover:text-fg"
      >
        <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 text-fg-subtle transition-transform duration-200 ease-out', open && 'rotate-90')} />
        <span className="min-w-0 truncate">{group.title}</span>
        <span className="shrink-0 pl-0.5 text-2xs text-fg-faint tabular">{group.rows.length}</span>
      </button>
      <Collapse open={open}>
        <div role="group" aria-label={group.title} className={cn(ROWS, 'pt-0.5 pb-1.5 pl-4')}>
          <Rows rows={group.rows} />
        </div>
      </Collapse>
    </div>
  )
}

function FileGroups({ file, own, first }: { file: CodeFileGroups; own: boolean; first: boolean }) {
  return (
    <div role="group" aria-label={own ? 'More in its code' : `From ${file.file}`} className="flex flex-col">
      <Heading
        title={own ? (first ? 'More in its code' : 'Values in its code') : `From ${file.file}`}
        hint={own ? undefined : `${file.file} is used by this behavior. Other behaviors may use it too: a change here is for all of them.`}
        file={file.file}
        line={file.groups[0]?.rows[0]?.[0]?.line}
      />
      {file.groups.map((g) => (
        <Group key={g.key} group={g} />
      ))}
    </div>
  )
}

/** The rest, inside the card's More. */
export function CodeNumbersMore({ numbers }: { numbers: CodeValues }) {
  const [query, setQuery] = useState('')
  const asked = useDeferredValue(query.trim())
  const found = useMemo(() => (asked ? searchValues(numbers, asked) : []), [numbers, asked])
  if (!numbers.file || !numbers.extra) return null
  return (
    <div className="flex flex-col gap-1 pt-1" data-testid="code-values">
      {numbers.extra + numbers.rows.length > SEARCH_FROM ? (
        <SearchInput value={query} onValueChange={setQuery} placeholder="Find a value or words in its code" aria-label="Find a value or words in its code" />
      ) : null}
      {asked ? (
        <div role="group" aria-label="Found in its code" className={cn(ROWS, 'pt-1')} data-testid="code-found">
          <Rows rows={found.slice(0, MOST_FOUND)} />
          {found.length > MOST_FOUND ? <p className="text-2xs text-fg-subtle">{found.length - MOST_FOUND} more. Type more of the name to find one.</p> : null}
          {!found.length ? <p className="text-xs text-fg-subtle">Nothing in its code is called “{asked}”.</p> : null}
        </div>
      ) : (
        numbers.files.map((f) => <FileGroups key={f.file} file={f} own={f.file === numbers.file} first={numbers.rows.length > 0} />)
      )}
    </div>
  )
}
