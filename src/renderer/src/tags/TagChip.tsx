/** What a tag says about itself (its tooltip), and its chip in a sent or waiting message. */
import { useEffect, useRef, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { AgentTag } from '@shared/agent-tags'
import { ICON_STROKE, Tooltip } from '@/components/ui'
import { highlightTag, openTag, renamedTo, tagIcon, tagWord, useTagState, type TagState } from './registry'
import { textParts } from './tokens'
import './tags.css'

export function tagNote(tag: AgentTag, state: TagState): string | null {
  if (state.now === 'gone') return `${state.why ?? 'It was deleted'}. The AI is told so.`
  const name = renamedTo(tag, state)
  return name ? `Now called ${name}` : null
}

export function TagTip({ tag, state }: { tag: AgentTag; state: TagState }) {
  const note = tagNote(tag, state)
  const { picture } = tag
  const place = tag.facts.file ?? tag.facts.scene
  return (
    <span className="flex max-w-56 flex-col gap-1.5 py-0.5" data-testid="tag-tip">
      {picture ? <img alt="" src={`data:${picture.mimeType};base64,${picture.base64}`} className="max-h-32 w-full rounded-sm object-contain" /> : null}
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-fg">{typeof tag.facts.name === 'string' && tag.facts.name ? tag.facts.name : tag.label}</span>
        <span className="truncate text-fg-subtle">{tagWord(tag)}{typeof place === 'string' && place !== tag.facts.name ? ` · ${place.split('/').pop()}` : ''}</span>
        {note ? <span className="text-warning">{note}</span> : null}
      </span>
    </span>
  )
}

/** Outlines the thing while the pointer or the keyboard is on its chip. */
export function useTagHighlight(tag: AgentTag) {
  const end = useRef<(() => void) | null>(null)
  const stop = () => { end.current?.(); end.current = null }
  useEffect(() => stop, [])
  const start = () => { stop(); end.current = highlightTag(tag) }
  return { onPointerEnter: start, onPointerLeave: stop, onFocus: start, onBlur: stop }
}

export function TagChip({ tag }: { tag: AgentTag }) {
  const state = useTagState(tag)
  const highlight = useTagHighlight(tag)
  const Icon = state.now === 'gone' ? TriangleAlert : tagIcon(tag)
  return (
    <Tooltip content={<TagTip tag={tag} state={state} />}>
      <button type="button" data-testid="tag-chip" data-now={state.now} onClick={() => openTag(tag)} {...highlight}
        className="tag-chip mx-px inline-flex max-w-full items-center gap-1 px-1 align-bottom leading-[inherit] font-medium">
        <Icon size={11} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0" />
        <span className="min-w-0 truncate">{tag.label}</span>
      </button>
    </Tooltip>
  )
}

/** A message's words with its tags as chips. */
export function TaggedText({ text, tags }: { text: string; tags?: readonly AgentTag[] }): ReactNode {
  if (!tags?.length) return text
  return textParts(text, tags).map((part, i) => (part.tag ? <TagChip key={i} tag={part.tag} /> : <span key={i}>{part.text}</span>))
}
