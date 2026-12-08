/**
 * The lines of the code view: line numbers (click to select a line,
 * Shift+click to select several, as the request "Ask AI about this" uses),
 * colored code, search hits, the line an error points at and the lines that
 * just changed. Pure rendering; the panel (CodePanel.tsx) owns the state.
 */
import { memo } from 'react'
import type { MouseEvent } from 'react'
import { cn } from '@/lib/cn'
import type { LiveNumber } from '@shared/live-numbers/format'
import { LiveToken } from '@/live-numbers/CodeToken'
import { liveSegments, segmentLine, type Match, type Token } from './code-model'

export interface LineRange {
  /** 1-based, inclusive. */
  from: number
  to: number
}

export interface CodeLinesProps {
  tokens: readonly (readonly Token[])[]
  wrap: boolean
  matches: readonly Match[]
  /** Index into `matches` of the current hit, or -1. */
  current: number
  selected: LineRange | null
  /** 1-based line pointed at (an error, a jump), or null. */
  target: number | null
  /** Lines that just changed (1-based, inclusive) and a number that grows on every change, to replay the highlight. */
  changed: (LineRange & { generation: number }) | null
  /** Values that can be changed by hand (Live numbers), by 0-based line. */
  live?: ReadonlyMap<number, readonly LiveNumber[]>
  onGutterClick?: (line: number, event: MouseEvent) => void
}

const Line = memo(function Line({
  index,
  tokens,
  ranges,
  gutterWidth,
  wrap,
  selected,
  target,
  changed,
  live,
  onGutterClick,
}: {
  index: number
  tokens: readonly Token[]
  live: readonly LiveNumber[] | undefined
  ranges: ReadonlyArray<readonly [number, number, 1 | 2]>
  gutterWidth: number
  wrap: boolean
  selected: boolean
  target: boolean
  changed: boolean
  onGutterClick?: (line: number, event: MouseEvent) => void
}) {
  const line = index + 1
  const segments = segmentLine(tokens, ranges)
  const parts = live?.length ? liveSegments(segments, live) : null
  return (
    <div
      data-line={line}
      className={cn('code-line flex', selected && 'line-selected', target && 'line-target', changed && 'line-changed')}
    >
      <span
        aria-hidden
        className="sticky left-0 z-[1] shrink-0 cursor-pointer bg-panel pr-3 pl-2 text-right text-fg-faint tabular select-none hover:text-fg-muted"
        style={{ width: `${gutterWidth + 2}ch` }}
        onMouseDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          onGutterClick?.(line, event)
        }}
      >
        {line}
      </span>
      <span className={cn('min-w-0 flex-1 pr-4', wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre')}>
        {segments.length === 0
          ? '​'
          : parts
            ? parts.map((p, i) =>
                'live' in p ? (
                  <LiveToken key={p.live.id} n={p.live}>
                    {p.segments.map((s, j) => (
                      <span key={j} className={cn(`tk-${s.type}`, s.mark === 1 && 'hit', s.mark === 2 && 'hit-current')}>
                        {s.text}
                      </span>
                    ))}
                  </LiveToken>
                ) : (
                  <span key={i} className={cn(`tk-${p.type}`, p.mark === 1 && 'hit', p.mark === 2 && 'hit-current')}>
                    {p.text}
                  </span>
                ),
              )
            : segments.map((s, i) => (
                <span key={i} className={cn(`tk-${s.type}`, s.mark === 1 && 'hit', s.mark === 2 && 'hit-current')}>
                  {s.text}
                </span>
              ))}
      </span>
    </div>
  )
})

const EMPTY: ReadonlyArray<readonly [number, number, 1 | 2]> = []

export function CodeLines({ tokens, wrap, matches, current, selected, target, changed, live, onGutterClick }: CodeLinesProps) {
  const gutterWidth = String(tokens.length).length
  // Search hits per line, as [start, end, mark] (2: the current hit).
  const byLine = new Map<number, Array<readonly [number, number, 1 | 2]>>()
  matches.forEach((m, i) => {
    let list = byLine.get(m.line)
    if (!list) byLine.set(m.line, (list = []))
    list.push([m.start, m.end, i === current ? 2 : 1])
  })
  return (
    <div className={cn('code-view py-1 font-mono text-xs leading-5 selectable', wrap ? 'w-full' : 'w-max min-w-full')} role="presentation">
      {tokens.map((lineTokens, index) => {
        const line = index + 1
        const isChanged = !!changed && line >= changed.from && line <= changed.to
        return (
          <Line
            key={isChanged ? `${index}:${changed.generation}` : index}
            index={index}
            tokens={lineTokens}
            live={live?.get(index)}
            ranges={byLine.get(index) ?? EMPTY}
            gutterWidth={gutterWidth}
            wrap={wrap}
            selected={!!selected && line >= selected.from && line <= selected.to}
            target={target === line}
            changed={isChanged}
            onGutterClick={onGutterClick}
          />
        )
      })}
    </div>
  )
}
