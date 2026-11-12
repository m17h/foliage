/**
 * Folder path in the assets header. Segments that do not fit fold, from the
 * root side, into a "…" menu; the current folder always stays readable.
 */
import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, Folder, Package } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui'
import { cn } from '@/lib/cn'
import { folderChain } from './file-index'
import { measureText } from './MiddleTruncate'

interface Segment {
  path: string
  name: string
}

const SEGMENT_PAD = 8 // px-1 on both sides
const CHEVRON = 14 // icon + gap
const OVERFLOW = 24 + CHEVRON

function segmentWidth(segment: Segment, last: boolean): number {
  return measureText(segment.name, 12, last ? 500 : 400) + SEGMENT_PAD
}

/** Index of the first visible segment after folding (0 = everything fits). */
function firstVisible(segments: Segment[], width: number): number {
  const widths = segments.map((s, i) => segmentWidth(s, i === segments.length - 1))
  const total = widths.reduce((a, b) => a + b, 0) + CHEVRON * (segments.length - 1)
  if (total <= width) return 0
  let used = OVERFLOW + (widths[widths.length - 1] ?? 0)
  let start = segments.length - 1
  while (start > 1 && used + widths[start - 1]! + CHEVRON <= width) {
    used += widths[start - 1]! + CHEVRON
    start--
  }
  return start
}

export function Breadcrumb({ rootName, folder, onNavigate }: { rootName: string; folder: string; onNavigate: (path: string) => void }) {
  const ref = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const segments: Segment[] = [
    { path: '', name: rootName },
    ...folderChain(folder).map((path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1) })),
  ]
  const start = width > 0 ? firstVisible(segments, width) : 0
  const hidden = segments.slice(0, start)
  const shown = segments.slice(start)

  return (
    <nav ref={ref} aria-label="Folder path" className="flex w-full min-w-0 items-center gap-0.5 text-sm">
      {hidden.length ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Show parent folders"
                className="flex h-5 w-6 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg data-[state=open]:bg-active"
              >
                …
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {hidden.map((segment) => (
                <DropdownMenuItem key={segment.path || '__root'} icon={segment.path ? Folder : Package} onSelect={() => onNavigate(segment.path)}>
                  {segment.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <ChevronRight size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-faint" />
        </>
      ) : null}
      {shown.map((segment, i) => {
        const last = i === shown.length - 1
        return (
          <Fragment key={segment.path || '__root'}>
            {i > 0 ? <ChevronRight size={12} strokeWidth={2} aria-hidden className="shrink-0 text-fg-faint" /> : null}
            <button
              type="button"
              onClick={() => onNavigate(segment.path)}
              aria-current={last ? 'page' : undefined}
              title={segment.path || rootName}
              className={cn(
                'truncate rounded-sm px-1 leading-5',
                last ? 'min-w-0 font-medium text-fg' : 'shrink-0 text-fg-subtle hover:bg-hover hover:text-fg',
              )}
            >
              {segment.name}
            </button>
          </Fragment>
        )
      })}
    </nav>
  )
}
