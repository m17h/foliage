/**
 * Message composer pinned to the bottom of the panel: auto-growing input,
 * send / stop, permission mode, model and reasoning, and the editor context
 * that will be attached to the message.
 *
 * While Claude works a message has two ways to go: Steer (Enter) hands it to
 * the reply in progress, Queue (Alt+Enter) sends it when the reply is done.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { ArrowUp, Boxes, Check, ChevronDown, CornerDownRight, FileBox, FilePen, FileText, FlaskConical, Hand, ListPlus, MousePointer2, Plus, ShieldCheck, Square, X, Zap } from 'lucide-react'
import type { AgentPermissionMode, AgentProviderStatus } from '@shared/agent'
import { findEntity } from '@shared/scene-ops'
import { scopeParts } from '@shared/pixel/protect'
import type { PixelScope } from '@shared/pixel/protect'
import { setDraftScope, usePixelScopes } from '@/store/pixel-scope'
import { Button, Collapse, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, Icon, IconButton, Tooltip, isMac } from '@/components/ui'
import { joinExperiment, sendSeparately } from '@/experiments/actions'
import { experimentOfThread, useExperiments } from '@/store/experiments'
import { cn } from '@/lib/cn'
import { agentStore, useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { useSceneStore } from '@/store/scene'
import { findBehavior, usePlayStore } from '@/store/play'
import { usePauseEdit } from '@/play/edit/store'
import { hasAssetDrag } from '@/lib/asset-drag'
import { MentionMenu, useMentions } from '@/tags/MentionMenu'
import { PointButton } from '@/tags/point/PointButton'
import { TagField } from '@/tags/TagField'
import { assetTag, noteCaret, objectTag, readyTags, tagAll, tagForAi } from '@/tags/draft'
import { droppedTags, hasTagDrag } from '@/tags/drag'
import { mentionAt, type MentionItem } from '@/tags/mention'
import { pointing, startPointing, stopPointing } from '@/tags/point/point-mode'
import { refreshTags } from '@/tags/registry'
import { tagSelection } from '@/tags/selection'
import { plainText, usedTags } from '@/tags/tokens'
import { ConnectionsChip } from '@/panels/connections/ConnectionsChip'
import { ToolsDownloadRow } from '@/panels/connections/ToolsDownloadRow'
import { OptionMenu } from './OptionMenu'
import type { MenuOption } from './OptionMenu'
import { ModelMenu } from './ModelMenu'
import { PendingHandoff, ProviderMenu } from './ProviderMenu'
import { QueueList } from './QueueList'
import { useAgentUi } from './lib/ui-store'

export const PERMISSION_MODE_OPTIONS: readonly MenuOption<AgentPermissionMode>[] = [
  { value: 'ask', label: 'Ask first', description: "Asks before file edits and commands. Foliage's own tools (scene, art, play tests) don't ask.", icon: Hand },
  {
    value: 'accept-edits',
    label: 'Edit automatically',
    description: 'File edits apply on their own; commands still ask.',
    icon: FilePen,
  },
  {
    value: 'auto',
    label: 'Full auto',
    description: 'Nothing asks. Only for tasks you fully trust.',
    icon: Zap,
    tone: 'warning',
  },
]

function ContextChip({ icon, label, tooltip, onTag }: { icon: typeof FileBox; label: string; tooltip: string; /** A click puts it into the message. */ onTag?: () => void }) {
  if (onTag) {
    return (
      <Tooltip content={tooltip}>
        <button type="button" data-testid="tag-selection" onClick={onTag} className="inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-sm border border-line bg-panel px-1.5 text-2xs text-fg-subtle transition-colors duration-100 select-none hover:border-accent-line hover:bg-accent-soft hover:text-fg">
          <Icon icon={icon} size={11} className="shrink-0" />
          <span className="min-w-0 truncate">{label}</span>
          <Icon icon={Plus} size={10} className="shrink-0" />
        </button>
      </Tooltip>
    )
  }
  return (
    <Tooltip content={tooltip}>
      <span className="inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-sm border border-line bg-panel px-1.5 text-2xs text-fg-subtle select-none">
        <Icon icon={icon} size={11} className="shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
      </span>
    </Tooltip>
  )
}

/**
 * "Claude may change: frames 4–11 · area x 10–22, y 3–14 · layer Body": the limit a request about a
 * selection carries. The reply is held to it; × drops it before sending.
 */
function LimitChip({ threadId }: { threadId: string }) {
  const scope = usePixelScopes((s) => s.drafts[threadId] ?? null)
  return <Collapse open={scope !== null}>{scope ? <LimitRow threadId={threadId} scope={scope} /> : null}</Collapse>
}
function LimitRow({ threadId, scope }: { threadId: string; scope: PixelScope }) {
  const file = scope.path.split('/').pop() ?? scope.path
  const parts = scopeParts(scope).map((p) => p.replace(/[“”]/g, ''))
  const shown = parts.length ? parts : [`${file} only`]
  return (
    <div className="flex min-w-0 px-2 pt-2">
      <div data-testid="pixel-limit-chip" className="flex max-w-full min-w-0 items-start gap-1 rounded-md border border-accent/40 bg-accent-soft/50 py-0.5 pr-0.5 pl-1.5 text-2xs leading-4 text-fg-muted select-none">
        <Tooltip content={`This reply may change only the selection in ${scope.path}. New frames may still be added.`}>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1">
            <Icon icon={ShieldCheck} size={12} className="shrink-0 text-accent" />
            <span className="text-fg-subtle">May change</span>
            {shown.map((part, i) => (
              <span key={part} className="font-medium whitespace-nowrap text-fg">
                {part}
                {i < shown.length - 1 ? <span className="font-normal text-fg-faint"> ·</span> : null}
              </span>
            ))}
          </span>
        </Tooltip>
        <Tooltip content="Allow changes outside the selection">
          <button type="button" aria-label="Remove the limit" onClick={() => setDraftScope(threadId, null)} className="flex size-4 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg">
            <X size={12} strokeWidth={2} aria-hidden />
          </button>
        </Tooltip>
      </div>
    </div>
  )
}

/** What is selected goes along anyway; a click names it in the message, where it stays whatever is selected next. */
function ContextChips({ threadId }: { threadId: string }) {
  const draft = useAgentUi((s) => s.drafts[threadId] ?? '')
  const tags = useAgentUi((s) => s.tags[threadId])
  const path = useSceneStore((s) => s.path)
  const selection = useSceneStore((s) => {
    if (!s.doc || !s.selection.length) return null
    if (s.selection.length === 1) return findEntity(s.doc, s.selection[0]!)?.name ?? '1 object'
    return `${s.selection.length} objects`
  })
  const multiple = useSceneStore((s) => s.selection.length > 1)
  // A piece of the paused game's UI: its file (a UI document, or the code that drew it) and its name.
  const ui = usePauseEdit((s) => (s.editing ? s.ui : null))
  const infos = usePlayStore((s) => s.behaviors)
  const uiFile = ui?.doc ?? (ui?.kind === 'code' && ui.behavior ? (findBehavior(infos, ui.behavior)?.source ?? null) : null)
  const file = uiFile && !uiFile.startsWith('engine:') ? uiFile : path
  const ids = useSceneStore((s) => s.selection)
  const named = tags?.length ? usedTags(draft, tags) : []
  const tagged = ui ? named.some((t) => t.kind === 'ui' && t.ref.label === ui.label) : ids.length > 0 && ids.every((id) => named.some((t) => t.kind === 'object' && t.ref.id === id))
  const fileName = file ? (file.split(/[\\/]/).pop() ?? file) : null
  const uiName = ui ? (ui.text && ui.kind !== 'node' ? `“${ui.text}”` : ui.label) : null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 px-2 pt-2" aria-label="Attached editor context">
      <PointButton />
      {fileName ? <ContextChip icon={file === path ? FileBox : FileText} label={fileName} tooltip={file === path ? `Open scene: ${path}` : `The file of the selected UI: ${file}`} /> : null}
      {tagged ? null : uiName ? (
        <ContextChip icon={MousePointer2} label={uiName} tooltip="Selected in the paused game. Click to tag it in your message" onTag={() => void tagSelection()} />
      ) : selection ? (
        <ContextChip
          icon={multiple ? Boxes : MousePointer2}
          label={selection}
          tooltip="Selected now. Click to tag it in your message"
          onTag={() => void tagSelection()}
        />
      ) : null}
    </div>
  )
}

const VERSION_WORDS = ['', 'One version', 'Two versions to compare', 'Three versions to compare']

/**
 * "Try separately": the next message goes to an experiment, a copy of the game kept out of sight
 * (store/experiments.ts); with two or three versions, each is its own copy to compare.
 */
function TrySeparately({ threadId }: { threadId: string }) {
  const versions = useAgentUi((s) => s.separately[threadId] ?? 0)
  const setSeparately = useAgentUi((s) => s.setSeparately)
  const on = versions > 0
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center rounded-md', on && 'bg-accent-soft text-accent')}>
      <Tooltip content={on ? 'Your message goes to a copy of your game. Your game stays as it is until you bring in what you like.' : 'Try changes in a copy of your game and bring in only what you like'}>
        <button type="button" aria-pressed={on} data-testid="try-separately" onClick={() => setSeparately(threadId, on ? 0 : 1)}
          className={cn('inline-flex h-full items-center gap-1 rounded-md px-1.5 text-xs transition-colors duration-100', on ? 'font-medium' : 'text-fg-subtle hover:bg-hover hover:text-fg')}>
          <FlaskConical size={13} strokeWidth={on ? 2 : 1.75} aria-hidden />
          {on && versions > 1 ? `Try ${versions} versions` : 'Try separately'}
        </button>
      </Tooltip>
      {on ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="How many versions" className="inline-flex h-full w-4 items-center justify-center rounded-md hover:bg-accent/15"><ChevronDown size={12} aria-hidden /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Each version is its own copy</DropdownMenuLabel>
            {[1, 2, 3].map((n) => (
              <DropdownMenuItem key={n} icon={versions === n ? Check : undefined} inset={versions !== n} onSelect={() => setSeparately(threadId, n)}>{VERSION_WORDS[n]}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </span>
  )
}

export function Composer({ thread, provider }: { thread: AgentThread; provider: AgentProviderStatus | null }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const draft = useAgentUi((s) => s.drafts[thread.id] ?? '')
  const sending = useRef(false)
  /** Where an "@" list was closed with Escape. */
  const dismissed = useRef<number | null>(null)
  const requestStop = useAgentStore((s) => s.requestStop)
  const limited = usePixelScopes((s) => thread.id in s.drafts)
  const setPermissionMode = useAgentStore((s) => s.setPermissionMode)
  const { running } = thread
  const author = thread.provider === 'codex' ? 'Codex' : 'Claude'
  const written = draft.trim().length > 0
  const inExperiment = useExperiments((s) => experimentOfThread(thread.id, s) !== null)
  const viewingName = useExperiments((s) => s.list.find((e) => e.id === s.viewing)?.name ?? null)
  // A new conversation started while an experiment is in view works in it.
  const joinsViewed = !inExperiment && viewingName !== null && thread.items.length === 0
  const separately = useAgentUi((s) => s.separately[thread.id] ?? 0)
  const canSend = thread.loaded && written
  // A limit holds for a whole reply, so a limited message can't join one in progress.
  const canSteer = canSend && !limited

  useEffect(() => {
    const focus = () =>
      // Wait a frame so a draft set by the same event (example prompts) is rendered first.
      requestAnimationFrame(() => {
        const el = textareaRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(el.value.length, el.value.length)
      })
    window.addEventListener('foliage:focus-agent-input', focus)
    return () => window.removeEventListener('foliage:focus-agent-input', focus)
  }, [])

  /** `queue`: after the reply in progress. Otherwise into it, or as a message when Claude is free. */
  const submit = async (queue = false) => {
    const written = draft.trim()
    if (!written || !thread.loaded || sending.current) return
    if (pointing()) stopPointing()
    // Pictures of what was just pointed at may still be on their way.
    sending.current = true
    const tags = await readyTags(thread.id, draft).finally(() => { sending.current = false })
    const text = plainText(written)
    const clear = () => useAgentUi.getState().restoreDraft(thread.id, '', [])
    const before = thread.items.length
    const store = agentStore.getState()
    textareaRef.current?.focus()
    // After a stop, what the user writes now goes first; what waits follows once Claude has answered it.
    if (running ? queue || limited : thread.finishing) {
      clear()
      store.enqueue(text, thread.id, tags)
      return
    }
    clear()
    let accepted: boolean
    if (!running && separately > 0 && !inExperiment && !joinsViewed) {
      useAgentUi.getState().setSeparately(thread.id, 0)
      accepted = await sendSeparately(thread, text, separately, await refreshTags(tags))
      if (!accepted) useAgentUi.getState().setSeparately(thread.id, separately)
    } else {
      const viewing = useExperiments.getState().viewing
      if (!running && joinsViewed && viewing) await joinExperiment(viewing, thread.id)
      accepted = running ? await store.steer(text, thread.id, tags) : await store.send(text, { threadId: thread.id, tags })
    }
    if (!accepted) {
      // Put the text back if the message never made it into the conversation (a notice may say why).
      const now = agentStore.getState().threads.find((t) => t.id === thread.id)
      if (now && !now.items.slice(before).some((i) => i.kind === 'user') && !useAgentUi.getState().drafts[thread.id]) useAgentUi.getState().restoreDraft(thread.id, draft, tags)
    }
  }

  // "@" lists things to tag by name (tags/mention.ts).
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null)
  const [active, setActive] = useState(0)
  const mentions = useMentions(mention?.query ?? null)
  const menuId = useId()
  const watchMention = (field: HTMLTextAreaElement) => {
    const found = field.selectionStart === field.selectionEnd ? mentionAt(field.value, field.selectionStart) : null
    // Closed with Escape: it stays closed for this word.
    if (found && dismissed.current === found.start) return
    if (!found) dismissed.current = null
    if (found?.start !== mention?.start || found?.query !== mention?.query) {
      setMention(found)
      setActive(0)
    }
  }
  const takeMention = (item: MentionItem | null) => {
    const field = textareaRef.current
    if (!mention || !field) return
    field.focus()
    field.setSelectionRange(mention.start, mention.start + mention.query.length + 1)
    document.execCommand('delete')
    noteCaret(thread.id, mention.start)
    setMention(null)
    if (!item) return startPointing()
    tagForAi((item.kind === 'object' ? objectTag(String(item.ref.id)) : null) ?? assetTag(String(item.ref.path)), { again: true })
  }

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (mention) {
      const count = mentions.length + 1
      const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (move) setActive((i) => (i + move + count) % count)
      else if ((event.key === 'Enter' && !event.shiftKey && !event.altKey) || event.key === 'Tab') takeMention(mentions[active] ?? null)
      else if (event.key === 'Escape') {
        dismissed.current = mention.start
        setMention(null)
      }
      if (move || event.key === 'Enter' || event.key === 'Tab' || event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        return true
      }
    }
    if (event.key === 'Enter' && event.altKey && !event.shiftKey) {
      event.preventDefault()
      void submit(true)
      return true
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      const mod = isMac ? event.metaKey : event.ctrlKey
      // Mod+Enter answers a pending approval (handled by the panel) instead of sending.
      if (mod && running) return true
      event.preventDefault()
      void submit()
      return true
    }
    return false
  }

  // Things dragged here from the Objects panel or Assets become tags.
  const [dropping, setDropping] = useState(false)
  const onDrag = (event: DragEvent<HTMLElement>) => {
    if (!hasTagDrag(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = hasAssetDrag(event.dataTransfer) ? 'copy' : 'move'
    setDropping(true)
  }
  const onDrop = (event: DragEvent<HTMLElement>) => {
    setDropping(false)
    if (!hasTagDrag(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    tagAll(droppedTags(event.dataTransfer))
  }

  return (
    <div className="shrink-0 px-2.5 pt-1 pb-2.5">
      <QueueList thread={thread} />
      <ToolsDownloadRow />
      <div
        data-working={running || undefined}
        className={cn(
          'agent-composer relative rounded-lg border border-line bg-raised transition-colors duration-200 ease-out',
          'focus-within:border-line-strong',
          dropping && 'border-accent-line bg-accent-soft',
        )}
        onDragEnter={onDrag}
        onDragOver={onDrag}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false) }}
        onDrop={onDrop}
        onMouseDown={(event) => {
          // Clicking the composer's padding focuses the input.
          if (event.target === event.currentTarget) {
            event.preventDefault()
            textareaRef.current?.focus()
          }
        }}
      >
        {mention ? <MentionMenu id={menuId} items={mentions} active={active} onActive={setActive} onPick={takeMention} onPoint={() => takeMention(null)} /> : null}
        <ContextChips threadId={thread.id} />
        <PendingHandoff thread={thread} />
        <LimitChip threadId={thread.id} />
        <div className="relative">
          <TagField
            key={thread.id}
            threadId={thread.id}
            fieldRef={textareaRef}
            onKey={onKey}
            onCaret={watchMention}
            aria-controls={mention ? menuId : undefined}
            aria-activedescendant={mention ? `${menuId}-${active}` : undefined}
            placeholder={running ? '' : joinsViewed ? `Describe what to change in ${viewingName}` : separately ? 'Describe the change to try separately' : 'Describe what to build or change'}
            label={running ? `Message ${author} while it works` : `Message ${author}`}
          />
          {running && !draft ? (
            <div aria-hidden className="agent-fade-in pointer-events-none absolute inset-x-2.5 top-2 flex min-w-0 items-baseline gap-2 text-sm select-none">
              <span className="agent-alive shrink-0 font-medium">{author} is working…</span>
              <span className="min-w-0 truncate text-xs text-fg-subtle">write to steer it</span>
            </div>
          ) : null}
        </div>
        {/* Wraps rather than cutting the labels short in a narrow panel (an empty chat's panel is narrow). */}
        <div className="flex min-w-0 flex-wrap items-center gap-0.5 px-1 pb-1">
          <OptionMenu
            label="Permission mode"
            heading={`When ${author} wants to act`}
            value={thread.settings.permissionMode}
            options={PERMISSION_MODE_OPTIONS}
            onValueChange={setPermissionMode}
            footer="Scene and viewport changes never ask. The mode applies to your next message."
          />
          <ProviderMenu thread={thread} />
          <ModelMenu key={thread.provider} settings={thread.settings} provider={provider} />
          {thread.provider === 'claude' && <ConnectionsChip />}
          {!running && !thread.finishing && !inExperiment && !joinsViewed ? <TrySeparately threadId={thread.id} /> : null}
          <span className="ml-auto flex shrink-0 items-center gap-1 pl-1">
            {running ? (
              <IconButton label="Stop" variant="subtle" icon={<Square size={9} fill="currentColor" strokeWidth={0} aria-hidden />} onClick={() => void requestStop(thread.id)} />
            ) : null}
            {running && written ? (
              <Tooltip content={`Send it when ${author} finishes this reply`} shortcut="Alt+Enter">
                <Button size="sm" variant={canSteer ? 'secondary' : 'primary'} icon={ListPlus} className="agent-fade-in" onClick={() => void submit(true)}>Queue</Button>
              </Tooltip>
            ) : null}
            {running && canSteer ? (
              <Tooltip content={`${author} reads it at its next step and adjusts, without starting over`} shortcut="Enter">
                <Button size="sm" variant="primary" icon={CornerDownRight} className="agent-fade-in" onClick={() => void submit()}>Steer</Button>
              </Tooltip>
            ) : null}
            {running ? null : (
              <Tooltip content="Send" shortcut="Enter">
                <Button variant="primary" size="sm" icon={ArrowUp} aria-label="Send message" disabled={!canSend} onClick={() => void submit()} />
              </Tooltip>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}
