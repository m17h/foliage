/**
 * Message composer pinned to the bottom of the panel: auto-growing input,
 * send / stop, permission mode and model, and the editor context that will be
 * attached to the message.
 */
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowUp, Boxes, FileBox, FilePen, FileText, Hand, MousePointer2, ShieldCheck, Square, X, Zap } from 'lucide-react'
import type { AgentPermissionMode, AgentProviderStatus } from '@shared/agent'
import { findEntity } from '@shared/scene-ops'
import { scopeParts } from '@shared/pixel/protect'
import { setDraftScope, usePixelScopes } from '@/store/pixel-scope'
import { Button, Icon, Textarea, Tooltip, isMac } from '@/components/ui'
import { cn } from '@/lib/cn'
import { agentStore, useAgentStore } from '@/store/agent'
import type { AgentThread } from '@/store/agent'
import { useSceneStore } from '@/store/scene'
import { findBehavior, usePlayStore } from '@/store/play'
import { usePauseEdit } from '@/play/edit/store'
import { ConnectionsChip } from '@/panels/connections/ConnectionsChip'
import { OptionMenu } from './OptionMenu'
import type { MenuOption } from './OptionMenu'
import { prettyModel } from './lib/format'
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

const DEFAULT_MODEL = '__default__'

function ContextChip({ icon, label, tooltip }: { icon: typeof FileBox; label: string; tooltip: string }) {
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
  if (!scope) return null
  const file = scope.path.split('/').pop() ?? scope.path
  const parts = scopeParts(scope).map((p) => p.replace(/[“”]/g, ''))
  const shown = parts.length ? parts : [`${file} only`]
  return (
    <div className="flex min-w-0 px-2 pt-2">
      <div data-testid="pixel-limit-chip" className="flex max-w-full min-w-0 items-start gap-1 rounded-md border border-accent/40 bg-accent-soft/50 py-0.5 pr-0.5 pl-1.5 text-2xs leading-4 text-fg-muted select-none">
        <Tooltip content={`Claude’s reply may change only this in ${scope.path}. Everything else stays as it is; new frames may still be added.`}>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1">
            <Icon icon={ShieldCheck} size={12} className="shrink-0 text-accent" />
            <span className="text-fg-subtle">Claude may change:</span>
            {shown.map((part, i) => (
              <span key={part} className="font-medium whitespace-nowrap text-fg">
                {part}
                {i < shown.length - 1 ? <span className="font-normal text-fg-faint"> ·</span> : null}
              </span>
            ))}
          </span>
        </Tooltip>
        <Tooltip content="Remove the limit (Claude may change anything)">
          <button type="button" aria-label="Remove the limit" onClick={() => setDraftScope(threadId, null)} className="flex size-4 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg">
            <X size={12} strokeWidth={2} aria-hidden />
          </button>
        </Tooltip>
      </div>
    </div>
  )
}

function ContextChips() {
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
  if (!file && !selection && !ui) return null
  const fileName = file ? (file.split(/[\\/]/).pop() ?? file) : null
  const uiName = ui ? (ui.text && ui.kind !== 'node' ? `“${ui.text}”` : ui.label) : null
  return (
    <div className="flex min-w-0 flex-wrap gap-1 px-2 pt-2" aria-label="Attached editor context">
      {fileName ? <ContextChip icon={file === path ? FileBox : FileText} label={fileName} tooltip={file === path ? `Open scene: ${path}` : `The file of the selected UI: ${file}`} /> : null}
      {uiName ? (
        <ContextChip icon={MousePointer2} label={uiName} tooltip="The UI piece selected in the paused game is sent with your message" />
      ) : selection ? (
        <ContextChip
          icon={multiple ? Boxes : MousePointer2}
          label={selection}
          tooltip="The current selection is sent with your message"
        />
      ) : null}
    </div>
  )
}

export function Composer({ thread, provider }: { thread: AgentThread; provider: AgentProviderStatus | null }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const draft = useAgentUi((s) => s.drafts[thread.id] ?? '')
  const setDraft = useAgentUi((s) => s.setDraft)
  const permissionMode = useAgentStore((s) => s.permissionMode)
  const setPermissionMode = useAgentStore((s) => s.setPermissionMode)
  const model = useAgentStore((s) => s.model)
  const setModel = useAgentStore((s) => s.setModel)
  const send = useAgentStore((s) => s.send)
  const interrupt = useAgentStore((s) => s.interrupt)
  const running = thread.running
  // One reply changes the project at a time: another conversation working (or saving its reply) holds this one.
  const elsewhere = useAgentStore((s) => s.threads.some((t) => t.id !== thread.id && t.running))
  const canSend = !running && !thread.finishing && !elsewhere && draft.trim().length > 0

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

  const submit = async () => {
    const text = draft.trim()
    if (!text || running || elsewhere) return
    const before = thread.items.length
    setDraft(thread.id, '')
    textareaRef.current?.focus()
    const accepted = await send(text)
    if (!accepted) {
      // Put the text back if the message never made it into the conversation (a notice may say why).
      const now = agentStore.getState().threads.find((t) => t.id === thread.id)
      if (now && !now.items.slice(before).some((i) => i.kind === 'user') && !useAgentUi.getState().drafts[thread.id]) setDraft(thread.id, text)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      const mod = isMac ? event.metaKey : event.ctrlKey
      // Mod+Enter answers a pending approval (handled by the panel) instead of sending.
      if (mod && running) return
      event.preventDefault()
      void submit()
    } else if (event.key === 'Escape' && running) {
      event.preventDefault()
      void interrupt()
    }
  }

  const models = provider?.models.filter((m) => m.id !== 'default') ?? []
  const modelOptions: MenuOption<string>[] = [
    { value: DEFAULT_MODEL, label: 'Default', description: 'Use your Claude Code default model.' },
    ...models.map((m) => ({ value: m.id, label: m.label, description: m.description })),
  ]
  const modelValue = model ?? DEFAULT_MODEL
  if (model && !models.some((m) => m.id === model)) modelOptions.push({ value: model, label: prettyModel(model) })

  return (
    <div className="shrink-0 px-2.5 pt-1 pb-2.5">
      <div
        className={cn(
          'rounded-lg border border-line bg-raised transition-colors duration-100 ease-out',
          'focus-within:border-line-strong',
        )}
        onMouseDown={(event) => {
          // Clicking the composer's padding focuses the input.
          if (event.target === event.currentTarget) {
            event.preventDefault()
            textareaRef.current?.focus()
          }
        }}
      >
        <ContextChips />
        <LimitChip threadId={thread.id} />
        <Textarea
          ref={textareaRef}
          bare
          minRows={1}
          maxRows={11}
          value={draft}
          onChange={(event) => setDraft(thread.id, event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={running ? 'Claude Code is working…' : elsewhere ? 'Claude is working in another conversation…' : 'Describe what to build or change'}
          aria-label="Message Claude Code"
          className="px-2.5 py-2"
        />
        {/* Wraps rather than cutting the labels short in a narrow panel (an empty chat's panel is narrow). */}
        <div className="flex min-w-0 flex-wrap items-center gap-0.5 px-1 pb-1">
          <OptionMenu
            label="Permission mode"
            heading="When Claude Code wants to act"
            value={permissionMode}
            options={PERMISSION_MODE_OPTIONS}
            onValueChange={setPermissionMode}
            footer="Scene and viewport changes never ask. The mode applies to your next message."
          />
          <OptionMenu
            label="Model"
            heading="Model"
            value={modelValue}
            options={modelOptions}
            onValueChange={(value) => setModel(value === DEFAULT_MODEL ? null : value)}
          />
          <ConnectionsChip />
          <span className="min-w-2 flex-1" />
          {running ? (
            <Tooltip content="Stop" shortcut="Esc">
              <Button
                size="sm"
                icon={<Square size={9} fill="currentColor" strokeWidth={0} aria-hidden />}
                onClick={() => void interrupt()}
              >
                Stop
              </Button>
            </Tooltip>
          ) : (
            <Tooltip content={elsewhere ? 'Claude is working in another conversation. Wait for it to finish, or stop it there.' : 'Send'} shortcut={elsewhere ? undefined : 'Enter'}>
              <Button
                variant="primary"
                size="sm"
                icon={ArrowUp}
                aria-label="Send message"
                disabled={!canSend}
                onClick={() => void submit()}
              />
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  )
}
