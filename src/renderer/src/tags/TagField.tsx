/**
 * The message box with tags in it. It stays a plain text field; the layer over it paints a chip over
 * each tag's stretch of the text (tokens.ts). To the keyboard a tag is one character: the arrows step
 * over it, Backspace removes it, undo brings it back.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent, RefObject } from 'react'
import { TriangleAlert, X } from 'lucide-react'
import { parseTags, type AgentTag } from '@shared/agent-tags'
import { ICON_STROKE, Textarea, Tooltip } from '@/components/ui'
import { useAgentUi } from '@/panels/agent/lib/ui-store'
import { TagTip, useTagHighlight } from './TagChip'
import { connectField, noteCaret } from './draft'
import { openTag, tagIcon, useTagState } from './registry'
import { TOKEN_LEAD, draftText, outsideTags, plainText, tagKey, tagSpans, usedTags, type TagSpan } from './tokens'

const CLIP = 'application/x-foliage-tags'
const PAD = 'px-2.5 py-2'
const NO_TAGS: AgentTag[] = []

export interface TagFieldProps {
  threadId: string
  fieldRef: RefObject<HTMLTextAreaElement | null>
  placeholder: string
  label: string
  /** Keys the message box handles itself (Enter, the menu of names); true: done with it. */
  onKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean
  /** The caret or the text moved. */
  onCaret?(field: HTMLTextAreaElement): void
  'aria-controls'?: string
  'aria-activedescendant'?: string
}

export function TagField({ threadId, fieldRef, placeholder, label, onKey, onCaret, ...aria }: TagFieldProps) {
  const draft = useAgentUi((s) => s.drafts[threadId] ?? '')
  const tags = useAgentUi((s) => s.tags[threadId]) ?? NO_TAGS
  const setDraft = useAgentUi((s) => s.setDraft)
  const spans = tagSpans(draft, tags)
  const [picked, setPicked] = useState<[number, number]>([0, 0])

  /** Replaces a stretch of the text as typing would, so undo takes it back. */
  const replace = useCallback((start: number, end: number, text: string): boolean => {
    const el = fieldRef.current
    if (!el) return false
    el.focus()
    if (document.activeElement !== el) return false
    el.setSelectionRange(start, end)
    return text ? document.execCommand('insertText', false, text) : document.execCommand('delete')
  }, [fieldRef])
  useEffect(() => connectField({ threadId, insert: (text, at) => replace(at, at, text) }), [threadId, replace])

  const remove = (span: TagSpan) => {
    // The space after it goes too, unless that glues two words together.
    const end = draft[span.end] === ' ' && (span.start === 0 || draft[span.start - 1] === ' ') ? span.end + 1 : span.end
    if (!replace(span.start, end, '')) setDraft(threadId, draft.slice(0, span.start) + draft.slice(end))
  }

  const settle = (el: HTMLTextAreaElement) => {
    const out = outsideTags(el.selectionStart, el.selectionEnd, tagSpans(el.value, tags))
    if (out) el.setSelectionRange(out[0], out[1], el.selectionDirection)
    noteCaret(threadId, el.selectionEnd)
    setPicked((p) => (p[0] === el.selectionStart && p[1] === el.selectionEnd ? p : [el.selectionStart, el.selectionEnd]))
    onCaret?.(el)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (onKey(event)) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const el = event.currentTarget
    const step = tagKey(event.key, event.shiftKey, { start: el.selectionStart, end: el.selectionEnd, backward: el.selectionDirection === 'backward' }, spans)
    if (!step) return
    event.preventDefault()
    if ('remove' in step) replace(step.remove[0], step.remove[1], '')
    else {
      const [fixed, free] = step.select
      el.setSelectionRange(Math.min(fixed, free), Math.max(fixed, free), free < fixed ? 'backward' : 'forward')
      settle(el)
    }
  }

  const onCopy = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget
    const text = el.value.slice(el.selectionStart, el.selectionEnd)
    const used = usedTags(text, tags)
    if (!used.length) return
    event.preventDefault()
    // Elsewhere it is words; in a message box the tags come along.
    event.clipboardData.setData('text/plain', plainText(text))
    event.clipboardData.setData(CLIP, JSON.stringify({ text: plainText(text), tags: used }))
    if (event.type === 'cut') replace(el.selectionStart, el.selectionEnd, '')
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const raw = event.clipboardData.getData(CLIP)
    if (!raw) return
    let clip: { text?: unknown; tags?: unknown }
    try { clip = JSON.parse(raw) as typeof clip } catch { return }
    const pasted = parseTags(clip.tags)
    if (typeof clip.text !== 'string' || !pasted.length) return
    const ui = useAgentUi.getState()
    const known = ui.tags[threadId] ?? []
    const fresh = pasted.filter((t) => !known.some((k) => k.id === t.id))
    // Another thing already has that name here: paste the words as they are.
    if (fresh.some((t) => known.some((k) => k.label === t.label))) return
    event.preventDefault()
    if (fresh.length) ui.setTags(threadId, [...known, ...fresh])
    const el = event.currentTarget
    replace(el.selectionStart, el.selectionEnd, draftText(clip.text, pasted))
  }

  return (
    <>
      <Textarea
        ref={fieldRef}
        bare
        minRows={1}
        maxRows={11}
        value={draft}
        onChange={(event) => { setDraft(threadId, event.target.value); settle(event.target) }}
        onSelect={(event) => settle(event.currentTarget)}
        onBlur={() => setPicked([0, 0])}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onCut={onCopy}
        onPaste={onPaste}
        placeholder={placeholder}
        aria-label={label}
        className={PAD}
        {...aria}
      />
      {spans.length ? <TagLayer draft={draft} spans={spans} field={fieldRef} picked={picked} onRemove={remove} /> : null}
    </>
  )
}

function TagLayer({ draft, spans, field, picked, onRemove }: { draft: string; spans: TagSpan[]; field: RefObject<HTMLTextAreaElement | null>; picked: [number, number]; onRemove(span: TagSpan): void }) {
  const layer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = field.current
    const over = layer.current
    if (!el || !over) return
    // Same width (a scrollbar takes some) and scroll as the field, or lines would break elsewhere.
    const follow = () => {
      over.style.width = `${el.clientWidth}px`
      over.style.height = `${el.clientHeight}px`
      over.scrollTop = el.scrollTop
    }
    follow()
    el.addEventListener('scroll', follow, { passive: true })
    const sizes = new ResizeObserver(follow)
    sizes.observe(el)
    return () => {
      el.removeEventListener('scroll', follow)
      sizes.disconnect()
    }
  }, [draft, field])
  let from = 0
  const parts = spans.map((span) => {
    const before = draft.slice(from, span.start)
    from = span.end
    return (
      <span key={span.start}>
        {before}
        <FieldChip span={span} text={draft.slice(span.start, span.end)} picked={picked[0] <= span.start && picked[1] >= span.end} onRemove={() => onRemove(span)} />
      </span>
    )
  })
  return (
    <div ref={layer} className={`${PAD} pointer-events-none absolute top-0 left-0 overflow-hidden text-sm break-words whitespace-pre-wrap text-transparent select-none`} data-testid="tag-layer">
      {parts}
      {/* A line break at the very end needs something after it to take its line. */}
      {`${draft.slice(from)}\u200b`}
    </div>
  )
}

function FieldChip({ span: { tag }, text, picked, onRemove }: { span: TagSpan; text: string; picked: boolean; onRemove(): void }) {
  const state = useTagState(tag)
  const highlight = useTagHighlight(tag)
  const Icon = state.now === 'gone' ? TriangleAlert : tagIcon(tag)
  return (
    <Tooltip content={<TagTip tag={tag} state={state} />}>
      <span role="button" data-testid="draft-tag" data-label={tag.label} data-now={state.now} data-picked={picked || undefined} className="tag-chip group/tag pointer-events-auto py-px" {...highlight}
        onMouseDown={(event) => event.preventDefault()} onClick={() => openTag(tag)}>
        <span className="text-transparent">{text.slice(0, TOKEN_LEAD)}</span>
        <span className="absolute top-0 left-0 flex h-full w-[17px] items-center justify-center group-hover/tag:invisible"><Icon size={11} strokeWidth={ICON_STROKE} aria-hidden /></span>
        <span role="button" aria-label={`Remove ${tag.label}`} data-testid="draft-tag-remove" className="absolute top-0 left-0 hidden h-full w-[17px] items-center justify-center rounded-sm hover:text-fg group-hover/tag:flex"
          onClick={(event) => { event.stopPropagation(); onRemove() }}>
          <X size={11} strokeWidth={2.25} aria-hidden />
        </span>
        {text.slice(TOKEN_LEAD, -1)}
        <span className="text-transparent">{text.slice(-1)}</span>
      </span>
    </Tooltip>
  )
}
