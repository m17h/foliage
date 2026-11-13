/**
 * The side area of the Plan screen: everything about the selected card
 * (full text, status, kind, color, section, arrows, what the AI built and
 * where), a summary for several cards, or the board itself when nothing is
 * selected.
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink, FileCode2, Frame, Box, Puzzle, Sparkles, Trash, Wrench, X } from 'lucide-react'
import {
  BOARD_STATUSES,
  CARD_COLORS,
  CARD_KINDS,
  STATUS_INFO,
  describeLink,
  findCard,
  parseLink,
  statusCounts,
  type BoardCard,
  type BoardDoc,
  type BoardLink,
  type BoardStatus,
  type CardColor,
} from '@shared/board'
import { connect, disconnect, updateCard, type CardPatch } from '@shared/board-ops'
import { Button, CONSUME_ESCAPE_ATTR, ICON_STROKE, IconButton, Kbd, ScrollArea, Select, Textarea, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { boardsStore, useBoardsStore } from '@/store/boards'
import { buildWithAi, deleteBoardSelection, groupIntoSection, mapOutWithAi, moveToSection, requestChanges, setStatus } from './actions'
import { getBoardCanvasHandle } from './handle'
import { openLink } from './links'
import { COLOR_LABELS, STATUS_ICONS, STATUS_TEXT, StatusPill, colorVar } from './status'

const LINK_ICONS = { scene: Frame, entity: Box, behavior: Puzzle, file: FileCode2 }
const LINK_KIND_LABELS = { scene: 'Scene', entity: 'Object', behavior: 'Behavior', file: 'File' }

function commitTo(path: string, label: string, change: (doc: BoardDoc) => BoardDoc, merge?: string) {
  try {
    boardsStore.getState().commit(path, label, change, merge ? { merge } : undefined)
  } catch {
    /* refused by validation */
  }
}

/** A text field with its own draft: typing never fights with incoming file changes; it saves on blur. */
function DraftText({
  value,
  onCommit,
  placeholder,
  minRows = 2,
  maxRows = 12,
  label,
  readOnly,
  singleLine,
  className,
}: {
  value: string
  onCommit(value: string): void
  placeholder?: string
  minRows?: number
  maxRows?: number
  label: string
  readOnly?: boolean
  singleLine?: boolean
  className?: string
}) {
  const [draft, setDraft] = useState(value)
  const focused = useRef(false)
  const latest = useRef({ draft, value, onCommit })
  latest.current = { draft, value, onCommit }
  useEffect(() => {
    if (!focused.current) setDraft(value)
  }, [value])
  // Save on unmount (selection changed while typing).
  useEffect(
    () => () => {
      const { draft: d, value: v, onCommit: commit } = latest.current
      if (focused.current && d.trim() !== v.trim()) commit(d)
    },
    [],
  )
  return (
    <Textarea
      value={draft}
      minRows={minRows}
      maxRows={maxRows}
      placeholder={placeholder}
      aria-label={label}
      readOnly={readOnly}
      className={className}
      {...{ [CONSUME_ESCAPE_ATTR]: '' }}
      onFocus={() => {
        focused.current = true
      }}
      onChange={(event) => setDraft(singleLine ? event.target.value.replace(/\n/g, ' ') : event.target.value)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if ((singleLine && event.key === 'Enter') || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
          event.preventDefault()
          event.currentTarget.blur()
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          setDraft(value)
          focused.current = false
          event.currentTarget.blur()
        }
      }}
      onBlur={() => {
        focused.current = false
        if (draft.trim() !== value.trim()) onCommit(draft)
      }}
    />
  )
}

function Heading({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex h-6 items-center justify-between">
      <h3 className="text-2xs font-semibold tracking-wide text-fg-subtle uppercase">{children}</h3>
      {action}
    </div>
  )
}

function LinkRow({ link, onRemove }: { link: BoardLink; onRemove?: () => void }) {
  const Icon = LINK_ICONS[link.kind]
  return (
    <div className="group flex h-7 items-center gap-1 rounded-md pr-0.5 hover:bg-hover">
      <button
        type="button"
        onClick={() => void openLink(link)}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left text-sm text-fg-muted hover:text-fg"
        title={`${LINK_KIND_LABELS[link.kind]}: ${link.target}${link.scene ? ` in ${link.scene}` : ''}`}
      >
        <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
        <span className="truncate">{describeLink(link)}</span>
        <span className="shrink-0 text-2xs text-fg-faint">{LINK_KIND_LABELS[link.kind]}</span>
        <ExternalLink size={12} strokeWidth={ICON_STROKE} aria-hidden className="ml-auto shrink-0 text-fg-faint opacity-0 group-hover:opacity-100" />
      </button>
      {onRemove ? (
        <IconButton label="Remove link" icon={X} size="sm" variant="ghost" onClick={onRemove} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
      ) : null}
    </div>
  )
}

function CardDetails({ path, doc, card, readOnly }: { path: string; doc: BoardDoc; card: BoardCard; readOnly: boolean }) {
  const patch = (label: string, p: CardPatch, merge?: string) => commitTo(path, label, (d) => updateCard(d, card.id, p), merge)
  const outgoing = doc.arrows.filter((a) => a.from === card.id)
  const incoming = doc.arrows.filter((a) => a.to === card.id)
  const links = (card.links ?? []).map(parseLink).filter((l): l is BoardLink => l !== null)
  const kinds = [...new Set([...CARD_KINDS, ...(card.kind ? [card.kind] : [])])]
  const title = (id: string) => findCard(doc, id)?.title || id
  const goTo = (id: string) => {
    boardsStore.getState().select([id])
    getBoardCanvasHandle()?.reveal(id)
  }

  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex flex-col gap-1.5">
        <DraftText
          key={`title-${card.id}`}
          value={card.title}
          label="Title"
          placeholder="What happens here?"
          minRows={1}
          maxRows={4}
          singleLine
          readOnly={readOnly}
          className="text-base! font-medium"
          onCommit={(value) => patch('Rename card', { title: value.trim() })}
        />
        <div className="flex items-center gap-2">
          <Select<BoardStatus>
            aria-label="Status"
            value={card.status}
            disabled={readOnly}
            className="w-44"
            onValueChange={(status) => patch('Change status', { status })}
            options={BOARD_STATUSES.map((status) => ({ value: status, label: STATUS_INFO[status].label, icon: STATUS_ICONS[status] }))}
          />
          <span className="min-w-0 truncate text-xs text-fg-faint">{card.id}</span>
        </div>
        <p className={cn('text-xs', STATUS_TEXT[card.status])}>{STATUS_INFO[card.status].description}</p>
      </div>

      {card.status === 'changes' ? (
        <div className="flex flex-col gap-1.5 rounded-lg border border-warning/30 bg-warning-soft p-2">
          <Heading>What needs to change</Heading>
          <DraftText
            key={`feedback-${card.id}`}
            value={card.feedback ?? ''}
            label="What needs to change"
            placeholder="Describe what is wrong or what should be different"
            readOnly={readOnly}
            onCommit={(value) => patch('Describe changes', { feedback: value.trim() || null })}
          />
          <Button variant="accent" size="sm" icon={Sparkles} disabled={readOnly} onClick={() => requestChanges(card.id)}>
            Ask AI to make these changes
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Heading>Description</Heading>
        <DraftText
          key={`text-${card.id}`}
          value={card.text}
          label="Description"
          placeholder="What happens, how it should look, sound and feel…"
          minRows={4}
          maxRows={16}
          readOnly={readOnly}
          onCommit={(value) => patch('Edit card text', { text: value.trim() })}
        />
      </div>

      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
        <span className="text-xs text-fg-subtle">Kind</span>
        <Select
          aria-label="Kind"
          value={card.kind ?? '__none'}
          disabled={readOnly}
          onValueChange={(value) => patch('Change kind', { kind: value === '__none' ? null : value })}
          options={[{ value: '__none', label: 'None' }, 'separator', ...kinds.map((kind) => ({ value: kind, label: kind[0]!.toUpperCase() + kind.slice(1) }))]}
        />
        <span className="text-xs text-fg-subtle">Section</span>
        <Select
          aria-label="Section"
          value={card.section ?? '__none'}
          disabled={readOnly}
          onValueChange={(value) => {
            if (value === '__new') groupIntoSection([card.id])
            else moveToSection([card.id], value === '__none' ? null : value)
          }}
          options={[
            { value: '__none', label: 'None' },
            ...(doc.sections.length ? (['separator'] as const) : []),
            ...doc.sections.map((s) => ({ value: s.id, label: s.title })),
            'separator',
            { value: '__new', label: 'New section…' },
          ]}
        />
        <span className="text-xs text-fg-subtle">Color</span>
        <div className="flex flex-wrap items-center gap-[5px]" role="radiogroup" aria-label="Color">
          <Tooltip content="No color">
            <button
              type="button"
              role="radio"
              aria-checked={!card.color}
              aria-label="No color"
              disabled={readOnly}
              onClick={() => patch('Change color', { color: null })}
              className={cn('flex size-4 items-center justify-center rounded-full border border-line-strong text-fg-faint', !card.color && 'ring-2 ring-accent ring-offset-1 ring-offset-panel')}
            >
              <X size={10} strokeWidth={2} aria-hidden />
            </button>
          </Tooltip>
          {CARD_COLORS.map((color: CardColor) => (
            <Tooltip key={color} content={COLOR_LABELS[color]}>
              <button
                type="button"
                role="radio"
                aria-checked={card.color === color}
                aria-label={COLOR_LABELS[color]}
                disabled={readOnly}
                onClick={() => patch('Change color', { color })}
                className={cn('size-4 rounded-full', card.color === color && 'ring-2 ring-accent ring-offset-1 ring-offset-panel')}
                style={{ background: colorVar(color) }}
              />
            </Tooltip>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Heading>Leads to</Heading>
        {outgoing.length ? (
          outgoing.map((arrow) => (
            <div key={arrow.to} className="flex flex-col gap-1 rounded-md border border-line p-1.5">
              <div className="flex items-center gap-1">
                <ArrowRight size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-faint" />
                <button type="button" onClick={() => goTo(arrow.to)} className="min-w-0 flex-1 truncate text-left text-sm text-fg-muted hover:text-fg">
                  {title(arrow.to)}
                </button>
                <IconButton
                  label="Remove this arrow"
                  icon={X}
                  size="sm"
                  variant="ghost"
                  disabled={readOnly}
                  onClick={() => commitTo(path, 'Delete arrow', (d) => disconnect(d, [arrow]))}
                />
              </div>
              <DraftText
                key={`label-${card.id}-${arrow.to}`}
                value={arrow.label ?? ''}
                label={`Condition for going to ${title(arrow.to)}`}
                placeholder={outgoing.length > 1 ? 'When does this way happen? (e.g. if the player has the key)' : 'Condition (optional)'}
                minRows={1}
                maxRows={3}
                singleLine
                readOnly={readOnly}
                className="text-xs"
                onCommit={(value) => commitTo(path, value.trim() ? 'Label arrow' : 'Remove arrow label', (d) => connect(d, arrow.from, arrow.to, value.trim() || null))}
              />
            </div>
          ))
        ) : (
          <p className="text-xs text-fg-faint">Nothing yet. Drag from the card’s edge to another card, or select it and press <Kbd keys="Tab" />.</p>
        )}
        {incoming.length ? (
          <>
            <div className="mt-2">
              <Heading>Comes after</Heading>
            </div>
            {incoming.map((arrow) => (
              <button
                key={arrow.from}
                type="button"
                onClick={() => goTo(arrow.from)}
                className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-left text-sm text-fg-muted hover:bg-hover hover:text-fg"
              >
                <ArrowLeft size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-faint" />
                <span className="truncate">{title(arrow.from)}</span>
                {arrow.label ? <span className="ml-auto truncate text-2xs text-fg-faint">{arrow.label}</span> : null}
              </button>
            ))}
          </>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-raised/60 p-2">
        <Heading>
          <span className="inline-flex items-center gap-1">
            <Sparkles size={11} strokeWidth={2} aria-hidden className="text-accent" />
            What was built
          </span>
        </Heading>
        {card.note || links.length ? null : (
          <p className="text-xs text-fg-faint">When the AI builds this card it notes here what it made and where.</p>
        )}
        {card.note !== undefined || !readOnly ? (
          <DraftText
            key={`note-${card.id}`}
            value={card.note ?? ''}
            label="What was built"
            placeholder="Notes about what was made"
            minRows={card.note ? 2 : 1}
            readOnly={readOnly}
            className={card.note ? '' : 'opacity-70 focus:opacity-100'}
            onCommit={(value) => patch('Edit note', { note: value.trim() || null })}
          />
        ) : null}
        {links.length ? (
          <div className="flex flex-col">
            {links.map((link, i) => (
              <LinkRow
                key={`${link.kind}:${link.target}:${i}`}
                link={link}
                onRemove={readOnly ? undefined : () => patch('Remove link', { links: (card.links ?? []).filter((_, j) => j !== i) })}
              />
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Button variant="accent" icon={Wrench} disabled={readOnly} onClick={() => buildWithAi([card.id])}>
          {card.status === 'built' ? 'Ask AI to build it again' : 'Build with AI'}
        </Button>
        <Button variant="ghost" size="sm" icon={Sparkles} disabled={readOnly} onClick={() => mapOutWithAi([card.id])}>
          Ask AI what comes next
        </Button>
      </div>
    </div>
  )
}

function ManyDetails({ doc, ids, readOnly }: { doc: BoardDoc; ids: string[]; readOnly: boolean }) {
  const cards = doc.cards.filter((c) => ids.includes(c.id))
  const statuses = new Set(cards.map((c) => c.status))
  return (
    <div className="flex flex-col gap-4 p-3">
      <div>
        <p className="text-md font-medium text-fg">{cards.length} cards selected</p>
        <p className="text-xs text-fg-subtle">Changes here apply to all of them.</p>
      </div>
      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2">
        <span className="text-xs text-fg-subtle">Status</span>
        <Select<BoardStatus>
          aria-label="Status of the selected cards"
          value={statuses.size === 1 ? [...statuses][0] : undefined}
          mixed={statuses.size > 1}
          disabled={readOnly}
          onValueChange={(status) => setStatus(ids, status)}
          options={BOARD_STATUSES.map((status) => ({ value: status, label: STATUS_INFO[status].label, icon: STATUS_ICONS[status] }))}
        />
      </div>
      <div className="flex max-h-72 flex-col overflow-auto">
        {cards.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => {
              boardsStore.getState().select([card.id])
              getBoardCanvasHandle()?.reveal(card.id)
            }}
            className="flex h-7 items-center gap-2 rounded-md px-1.5 text-left text-sm text-fg-muted hover:bg-hover hover:text-fg"
          >
            <span className="min-w-0 flex-1 truncate">{card.title || 'Untitled'}</span>
            <StatusPill status={card.status} size="xs" />
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <Button variant="accent" icon={Wrench} disabled={readOnly} onClick={() => buildWithAi(ids)}>
          Build {cards.length} cards with AI
        </Button>
        <Button variant="secondary" size="sm" icon={Frame} disabled={readOnly} onClick={() => groupIntoSection(ids)}>
          Group into a section
        </Button>
        <Button variant="ghost" size="sm" icon={Trash} disabled={readOnly} onClick={deleteBoardSelection}>
          Delete {cards.length} cards
        </Button>
      </div>
    </div>
  )
}

function BoardOverview({ path, doc, readOnly }: { path: string; doc: BoardDoc; readOnly: boolean }) {
  const counts = statusCounts(doc)
  const total = doc.cards.length
  const filter = useBoardsStore((s) => s.statusFilter)
  const notBuilt = BOARD_STATUSES.filter((s) => s !== 'built')
  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex flex-col gap-1.5">
        <DraftText
          key={`board-title-${path}`}
          value={doc.title}
          label="Board name"
          minRows={1}
          maxRows={3}
          singleLine
          readOnly={readOnly}
          className="text-base! font-medium"
          onCommit={(value) => value.trim() && commitTo(path, 'Rename board', (d) => ({ ...d, title: value.trim() }))}
        />
        <DraftText
          key={`board-description-${path}`}
          value={doc.description ?? ''}
          label="What this board is for"
          placeholder="What is this board about? (optional)"
          minRows={2}
          readOnly={readOnly}
          onCommit={(value) =>
            commitTo(path, 'Edit board description', (d) => {
              const next = { ...d }
              if (value.trim()) next.description = value.trim()
              else delete next.description
              return next
            })
          }
        />
      </div>
      {total ? (
        <div className="flex flex-col gap-2">
          <Heading>Progress</Heading>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-hover" aria-hidden>
            {BOARD_STATUSES.map((status) =>
              counts[status] ? (
                <span
                  key={status}
                  className={cn('h-full', { idea: 'bg-fg-faint', ready: 'bg-info', building: 'bg-accent', built: 'bg-success', changes: 'bg-warning' }[status])}
                  style={{ width: `${(counts[status] / total) * 100}%` }}
                />
              ) : null,
            )}
          </div>
          <p className="text-xs text-fg-muted">
            {counts.built} of {total} built
            {counts.changes ? `, ${counts.changes} need${counts.changes === 1 ? 's' : ''} changes` : ''}.
          </p>
          <div className="flex flex-col">
            {BOARD_STATUSES.map((status) => {
              const Icon = STATUS_ICONS[status]
              const on = filter.includes(status)
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={on}
                  onClick={() => boardsStore.getState().setStatusFilter(on ? filter.filter((s) => s !== status) : [...filter, status])}
                  className={cn('flex h-7 items-center gap-2 rounded-md px-1.5 text-sm hover:bg-hover', on ? 'bg-active text-fg' : 'text-fg-muted')}
                >
                  <Icon size={14} strokeWidth={2} aria-hidden className={STATUS_TEXT[status]} />
                  <span className="flex-1 text-left">{STATUS_INFO[status].label}</span>
                  <span className="text-xs text-fg-subtle tabular">{counts[status]}</span>
                </button>
              )
            })}
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => boardsStore.getState().setStatusFilter(filter.length === notBuilt.length && notBuilt.every((s) => filter.includes(s)) ? [] : notBuilt)}
          >
            {filter.length ? 'Show all cards' : 'Show only what still needs building'}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Button variant="accent" icon={Wrench} disabled={readOnly || !total} onClick={() => buildWithAi([])}>
          Build what’s ready with AI
        </Button>
        <Button variant="ghost" size="sm" icon={Sparkles} disabled={readOnly} onClick={() => mapOutWithAi([])}>
          Ask AI to add to this board
        </Button>
      </div>
      <div className="flex flex-col gap-1.5 border-t border-line pt-3">
        <Heading>Quick keys</Heading>
        <ul className="flex flex-col gap-1 text-xs text-fg-subtle">
          <li>Double-click empty space to add a card</li>
          <li>
            <Kbd keys="Enter" /> next card · <Kbd keys="Tab" /> another way from the same card
          </li>
          <li>Drag from a card’s edge to connect it</li>
          <li>Paste a numbered list to get connected cards</li>
          <li>
            <Kbd keys="1" />–<Kbd keys="5" /> set status · <Kbd keys="F" /> show all
          </li>
        </ul>
      </div>
    </div>
  )
}

export function DetailPanel({ path, doc, readOnly, onClose }: { path: string; doc: BoardDoc; readOnly: boolean; onClose(): void }) {
  const selection = useBoardsStore((s) => s.selection)
  const card = selection.length === 1 ? findCard(doc, selection[0]!) : undefined
  const title = card ? 'Card' : selection.length > 1 ? 'Selection' : 'Board'
  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-line bg-panel" aria-label={`${title} details`}>
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line pr-1.5 pl-3">
        <span className="text-xs font-medium text-fg-muted">{title}</span>
        <IconButton label="Hide details" icon={X} size="sm" variant="ghost" onClick={onClose} />
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {card ? (
          <CardDetails key={card.id} path={path} doc={doc} card={card} readOnly={readOnly} />
        ) : selection.length > 1 ? (
          <ManyDetails doc={doc} ids={selection} readOnly={readOnly} />
        ) : (
          <BoardOverview path={path} doc={doc} readOnly={readOnly} />
        )}
      </ScrollArea>
    </aside>
  )
}
