/**
 * "Numbers in its code" on a behavior card: the values written in the
 * behavior's file (its own and the file's top-level ones), as controls that
 * look like its settings. The first few show; the rest, and the less obvious
 * ones (a factor in a formula), go in the card's one More.
 */
import { useEffect, useMemo } from 'react'
import { CodeXml } from 'lucide-react'
import type { LiveNumber } from '@shared/live-numbers/format'
import { openCodeView } from '@/panels/code/code-store'
import { groupLiveRows, LiveRow, LiveVectorRow } from './LiveControls'
import { isLiveCodeFile, loadLiveScan, useLiveNumbers } from './store'

/** Rows shown before More. */
export const SHOWN_ROWS = 6

export interface CodeNumbers {
  file: string | null
  rows: LiveNumber[][]
  extra: LiveNumber[][]
}

const NONE: CodeNumbers = { file: null, rows: [], extra: [] }

/** The values of a behavior's file that belong to it (project behaviors only; the engine's have settings). */
export function useCodeNumbers(source: string | undefined, behavior: string): CodeNumbers {
  const file = source && !source.startsWith('engine:') && isLiveCodeFile(source) ? source : null
  useEffect(() => {
    if (file) void loadLiveScan(file)
  }, [file])
  const scan = useLiveNumbers((s) => (file ? s.scans[file] : undefined))
  return useMemo(() => {
    if (!file || !scan) return NONE
    const mine = scan.numbers.filter((n) => n.section === behavior || n.section === '')
    const main = groupLiveRows(mine.filter((n) => !n.minor))
    const minor = groupLiveRows(mine.filter((n) => n.minor))
    return { file, rows: main.slice(0, SHOWN_ROWS), extra: [...main.slice(SHOWN_ROWS), ...minor] }
  }, [file, scan, behavior])
}

function Rows({ rows }: { rows: LiveNumber[][] }) {
  return (
    <>
      {rows.map((row) => (row.length > 1 ? <LiveVectorRow key={row[0]!.id} parts={row} /> : <LiveRow key={row[0]!.id} n={row[0]!} />))}
    </>
  )
}

function Heading({ title, file, line }: { title: string; file: string; line?: number }) {
  return (
    <div className="flex items-center gap-1.5 pt-2 pb-0.5">
      <h4 className="min-w-0 flex-1 truncate text-2xs font-semibold tracking-wide text-fg-subtle uppercase select-none">{title}</h4>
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
export function CodeNumbersBlock({ numbers }: { numbers: CodeNumbers }) {
  if (!numbers.file || !numbers.rows.length) return null
  return (
    <div role="group" aria-label="Numbers in its code" className="flex flex-col gap-1" data-testid="code-numbers">
      <Heading title="Numbers in its code" file={numbers.file} line={numbers.rows[0]?.[0]?.line} />
      <Rows rows={numbers.rows} />
    </div>
  )
}

/** The rest, inside the card's More. */
export function CodeNumbersMore({ numbers }: { numbers: CodeNumbers }) {
  if (!numbers.file || !numbers.extra.length) return null
  return (
    <div role="group" aria-label="More numbers in its code" className="flex flex-col gap-1 pt-1">
      <Heading title={numbers.rows.length ? 'More in its code' : 'Numbers in its code'} file={numbers.file} line={numbers.extra[0]?.[0]?.line} />
      <Rows rows={numbers.extra} />
    </div>
  )
}
