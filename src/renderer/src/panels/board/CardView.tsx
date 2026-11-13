/**
 * One card on the canvas. Pointer and keyboard handling live in the canvas
 * (event delegation via `data-*` attributes); a card only draws itself and,
 * while edited, its in-place editor. Memoized: dragging or panning other
 * cards does not re-render it.
 */
import { memo, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent } from 'react'
import { Link2, MessageSquareWarning, Sparkles } from 'lucide-react'
import { STATUS_INFO, type BoardCard, type BoardDirection } from '@shared/board'
import { CARD_HEIGHT, CARD_WIDTH } from '@shared/board-layout'
import { parseCardList } from '@shared/board-list'
import { CONSUME_ESCAPE_ATTR } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { FlashKind } from '@/store/boards'
import { StatusPill, colorVar } from './status'

export interface CardViewProps {
  card: BoardCard
  x: number
  y: number
  selected: boolean
  dim: boolean
  flash: FlashKind | undefined
  editing: 'title' | 'text' | null
  dropTarget: boolean
  dragging: boolean
  direction: BoardDirection
  /** Find text to highlight. */
  query: string
  onTitleDone(id: string, text: string, next: 'next' | 'branch' | null): void
  onTextDone(id: string, text: string): void
  onEditCancel(id: string): void
}

const HANDLES = ['right', 'bottom', 'left', 'top'] as const

const HANDLE_POS: Record<(typeof HANDLES)[number], { left: number; top: number }> = {
  right: { left: CARD_WIDTH, top: CARD_HEIGHT / 2 },
  bottom: { left: CARD_WIDTH / 2, top: CARD_HEIGHT },
  left: { left: 0, top: CARD_HEIGHT / 2 },
  top: { left: CARD_WIDTH / 2, top: 0 },
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase()
  if (!q) return <>{text}</>
  const index = text.toLowerCase().indexOf(q)
  if (index < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, index)}
      <mark className="rounded-sm bg-warning-soft text-fg">{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  )
}

/** Auto-growing textarea used for in-place editing. */
function CardEditor({
  initial,
  field,
  onDone,
}: {
  initial: string
  field: 'title' | 'text'
  onDone(text: string, next: 'next' | 'branch' | null): void
}) {
  const [draft, setDraft] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  const finished = useRef(false)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    element.focus({ preventScroll: true })
    element.setSelectionRange(element.value.length, element.value.length)
    if (field === 'title') element.select()
  }, [field])

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    element.style.height = '0px'
    element.style.height = `${element.scrollHeight}px`
  }, [draft])

  const finish = (text: string, next: 'next' | 'branch' | null) => {
    if (finished.current) return
    finished.current = true
    onDone(text, next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (field === 'title') {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        finish(draft, event.metaKey || event.ctrlKey || event.altKey ? null : 'next')
      } else if (event.key === 'Enter' && event.shiftKey) {
        event.preventDefault()
        finish(draft, null)
      } else if (event.key === 'Tab') {
        event.preventDefault()
        finish(draft, event.shiftKey ? null : 'branch')
      } else if (event.key === 'Escape') {
        event.preventDefault()
        finish(draft, null)
      }
    } else if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
      event.preventDefault()
      finish(draft, null)
    }
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (field !== 'title') return
    const text = event.clipboardData.getData('text/plain')
    // A pasted list becomes a chain of cards right away.
    if (parseCardList(text)) {
      event.preventDefault()
      finish(text, null)
    }
  }

  return (
    <textarea
      ref={ref}
      value={draft}
      rows={1}
      maxLength={field === 'title' ? 2000 : 20_000}
      aria-label={field === 'title' ? 'Card title' : 'Card text'}
      placeholder={field === 'title' ? 'What happens here?' : 'Details, how it should feel…'}
      {...{ [CONSUME_ESCAPE_ATTR]: '' }}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onBlur={() => finish(draft, null)}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className={cn(
        'block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-fg-faint',
        field === 'title' ? 'text-base leading-[18px] font-medium text-fg' : 'text-xs leading-4 text-fg-muted',
      )}
      style={{ maxHeight: field === 'title' ? 54 : 64, overflowY: 'auto' }}
    />
  )
}

function CardViewImpl({
  card,
  x,
  y,
  selected,
  dim,
  flash,
  editing,
  dropTarget,
  dragging,
  query,
  onTitleDone,
  onTextDone,
  onEditCancel,
}: CardViewProps) {
  const aiMarked = !!card.note || !!card.links?.length
  const longTitle = card.title.length > 30
  const statusLabel = STATUS_INFO[card.status].label
  return (
    <div
      id={`board-card-${card.id}`}
      data-card-id={card.id}
      data-selected={selected ? '' : undefined}
      data-dim={dim ? '' : undefined}
      data-flash={flash}
      data-drop={dropTarget ? '' : undefined}
      data-dragging={dragging ? '' : undefined}
      role="group"
      aria-roledescription="card"
      aria-label={`${card.title || 'Untitled card'}. ${statusLabel}.${card.kind ? ` ${card.kind}.` : ''}${aiMarked ? ' Has notes from the AI.' : ''}`}
      aria-selected={selected}
      data-status={card.status}
      className="board-card overflow-visible rounded-lg border border-line-strong bg-raised"
      style={
        {
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
          '--x': `${x}px`,
          '--y': `${y}px`,
          transform: 'translate(var(--x), var(--y))',
          zIndex: dragging ? 3 : selected ? 2 : undefined,
        } as React.CSSProperties
      }
    >
      {card.color ? (
        <span aria-hidden className="absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r-full" style={{ background: colorVar(card.color) }} />
      ) : null}
      <div className="flex h-full flex-col px-3 pt-2.5 pb-2">
        <div className="min-h-0 flex-1 overflow-hidden" data-card-part="body">
          <div data-card-part="title" className="board-card-title">
            {editing === 'title' ? (
              <CardEditor
                initial={card.title}
                field="title"
                onDone={(text, next) => onTitleDone(card.id, text, next)}
              />
            ) : (
              <p className={cn('line-clamp-2 text-base leading-[18px] font-medium break-words', card.title ? 'text-fg' : 'text-fg-faint italic')}>
                {card.title ? <Highlight text={card.title} query={query} /> : 'Untitled'}
              </p>
            )}
          </div>
          <div data-card-part="text" className="board-card-text mt-0.5">
            {editing === 'text' ? (
              <CardEditor initial={card.text} field="text" onDone={(text) => onTextDone(card.id, text)} />
            ) : card.text ? (
              <p className={cn('text-sm leading-4 break-words whitespace-pre-line text-fg-muted', longTitle ? 'line-clamp-2' : 'line-clamp-3')}>
                <Highlight text={card.text} query={query} />
              </p>
            ) : null}
          </div>
        </div>
        <div className="board-card-footer mt-1 flex h-[18px] shrink-0 items-center gap-1.5">
          <StatusPill status={card.status} size="xs" />
          <span className="min-w-0 flex-1 truncate text-right text-2xs text-fg-subtle">{card.kind ?? ''}</span>
          {card.status === 'changes' && card.feedback ? (
            <MessageSquareWarning size={12} strokeWidth={2} aria-hidden className="shrink-0 text-warning" />
          ) : null}
          {card.links?.length ? (
            <span className="flex shrink-0 items-center gap-0.5 text-2xs text-fg-subtle tabular">
              <Link2 size={12} strokeWidth={2} aria-hidden />
              {card.links.length}
            </span>
          ) : null}
          {aiMarked ? <Sparkles size={12} strokeWidth={2} aria-hidden className="shrink-0 text-accent" /> : null}
        </div>
      </div>
      {editing ? null : HANDLES.map((side) => (
        <span key={side} data-handle={side} aria-hidden className="board-handle" style={HANDLE_POS[side]} />
      ))}
    </div>
  )
}

export const CardView = memo(CardViewImpl)
