/**
 * The two binding columns of an action row: chips for what triggers the
 * action on keyboard & mouse and on a controller. Click a chip (or "+")
 * and press the key / button, or pick one of the natural choices for
 * directions and amounts.
 */
import { memo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Check, Gamepad2, Joystick, Keyboard, Mouse, MousePointer2, MoveHorizontal, MoveVertical, Plus, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  Button,
  ICON_STROKE,
  Kbd,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  isMac,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import {
  gamepadButtonLabel,
  isGamepadCode,
  type Action,
  type AmountBinding,
  type DirectionBinding,
  type GamepadButton,
  type GamepadLayout,
} from '@shared/controls'
import { controlsStore } from '@/store/controls'
import type { CaptureResult } from './input-model'
import {
  addBinding,
  amountPresets,
  bindingSources,
  columnBindings,
  describeBinding,
  directionPresets,
  inputName,
  removeBinding,
  replaceBinding,
  sameBinding,
  type AnyBinding,
  type Device,
} from './model'
import { useControlsUi } from './ui-store'
import { useCapture } from './use-capture'

const platform = isMac ? 'mac' : 'other'

function edit(label: string, fn: (doc: ReturnType<typeof controlsStore.getState>['doc']) => ReturnType<typeof controlsStore.getState>['doc']) {
  const state = controlsStore.getState()
  const next = fn(state.doc)
  if (next !== state.doc) state.setDoc(next, label)
}

const actionName = (action: Action) => action.label || action.id

// --- glyphs ---------------------------------------------------------------------------

const FACE = new Set<GamepadButton>(['GamepadA', 'GamepadB', 'GamepadX', 'GamepadY'])

/** Small round face-button badge (letter, or the PlayStation symbol). */
export function PadButtonGlyph({ code, layout, size = 16 }: { code: GamepadButton; layout: GamepadLayout; size?: number }) {
  if (!FACE.has(code)) return <Gamepad2 size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />
  const c = size / 2
  const s = size * 0.22
  let glyph: ReactNode
  if (layout === 'playstation') {
    const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
    glyph =
      code === 'GamepadA' ? (
        <path {...stroke} d={`M${c - s} ${c - s}L${c + s} ${c + s}M${c + s} ${c - s}L${c - s} ${c + s}`} />
      ) : code === 'GamepadB' ? (
        <circle {...stroke} cx={c} cy={c} r={s * 1.1} />
      ) : code === 'GamepadX' ? (
        <rect {...stroke} x={c - s} y={c - s} width={s * 2} height={s * 2} />
      ) : (
        <path {...stroke} d={`M${c} ${c - s * 1.2}L${c + s * 1.2} ${c + s * 0.9}L${c - s * 1.2} ${c + s * 0.9}Z`} />
      )
  } else {
    glyph = (
      <text x={c} y={c + size * 0.21} textAnchor="middle" fontSize={size * 0.6} fontWeight={700} fill="currentColor">
        {gamepadButtonLabel(code, layout)}
      </text>
    )
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0 text-fg-muted">
      <circle cx={c} cy={c} r={c - 0.5} fill="var(--color-active)" stroke="var(--color-line-strong)" />
      {glyph}
    </svg>
  )
}

function DpadGlyph() {
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden className="shrink-0 text-fg-subtle">
      <path
        d="M5 1h4v4h4v4H9v4H5V9H1V5h4z"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
    </svg>
  )
}

const icon = (Icon: LucideIcon) => <Icon size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-subtle" />

function codeGlyph(code: string, layout: GamepadLayout): ReactNode {
  if (isGamepadCode(code)) return <PadButtonGlyph code={code} layout={layout} />
  return icon(/^Mouse\d$/.test(code) ? Mouse : Keyboard)
}

function bindingGlyph(kind: Action['kind'], binding: AnyBinding, layout: GamepadLayout): ReactNode {
  if (kind === 'button') return codeGlyph(binding as string, layout)
  if (kind === 'direction') {
    const b = binding as DirectionBinding
    if (b.type === 'stick') return icon(Joystick)
    if (b.type === 'dpad') return <DpadGlyph />
    if (b.type === 'mouse') return icon(MousePointer2)
    return isGamepadCode(b.up) ? icon(Gamepad2) : icon(Keyboard)
  }
  const b = binding as AmountBinding
  if (b.type === 'stick') return icon(b.axis === 'x' ? MoveHorizontal : MoveVertical)
  if (b.type === 'wheel') return icon(Mouse)
  return isGamepadCode(b.positive) ? codeGlyph(b.positive, layout) : icon(Keyboard)
}

// --- chips --------------------------------------------------------------------------

const chipClass =
  'controls-chip group/chip relative inline-flex h-6 max-w-full min-w-0 items-center rounded-md border border-line bg-raised text-sm ' +
  'transition-colors duration-100 ease-out hover:border-line-strong'

/** Space must not re-open a slot right after binding Space; Enter (or a click) opens it. */
function blockSpace(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === ' ') event.preventDefault()
}

interface ChipProps {
  glyph: ReactNode
  label: string
  /** Accessible name of the main button. */
  ariaLabel: string
  title?: string
  onActivate?: () => void
  onRemove?: () => void
  removeLabel?: string
  conflict?: string | null
  highlighted?: boolean
  /** Render the main button through a Popover trigger. */
  wrapTrigger?: (button: ReactNode) => ReactNode
}

function Chip({ glyph, label, ariaLabel, title, onActivate, onRemove, removeLabel, conflict, highlighted, wrapTrigger }: ChipProps) {
  const button = (
    <button
      type="button"
      aria-label={ariaLabel}
      title={conflict ? `${title ?? label}. ${conflict}` : title}
      onClick={onActivate}
      onKeyDown={blockSpace}
      className={cn('flex h-full min-w-0 items-center gap-1.5 rounded-md pl-1.5 text-left select-none', onRemove ? 'pr-1' : 'pr-2')}
    >
      {glyph}
      <span className="min-w-0 truncate text-fg">{label}</span>
      {conflict ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" /> : null}
    </button>
  )
  return (
    <span
      className={cn(chipClass, conflict && 'border-[color-mix(in_srgb,var(--color-warning)_45%,var(--color-line))]')}
      data-hl={highlighted ? '' : undefined}
    >
      {wrapTrigger ? wrapTrigger(button) : button}
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel ?? `Remove ${label}`}
          title="Remove"
          onClick={onRemove}
          className={cn(
            'mr-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-faint',
            'opacity-0 transition-opacity duration-100 group-hover/chip:opacity-100 focus-visible:opacity-100',
            'hover:bg-hover hover:text-fg',
          )}
        >
          <X size={12} strokeWidth={2} aria-hidden />
        </button>
      ) : null}
    </span>
  )
}

function ListeningChip({ device, onCancel, text, compact }: { device: Device; onCancel: () => void; text?: string; compact?: boolean }) {
  return (
    <span className={cn(chipClass, 'border-accent bg-accent-soft hover:border-accent')} role="status" aria-live="polite">
      <span className="flex min-w-0 items-center gap-1.5 pr-1 pl-2">
        <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent" />
        <span className="truncate text-accent-hover">
          {text ?? (device === 'keyboard' ? 'Press a key or click…' : 'Press a button…')}
        </span>
      </span>
      {compact ? null : (
        <button
          type="button"
          onClick={onCancel}
          aria-label="Stop listening"
          className="mr-0.5 flex h-5 items-center rounded-sm px-1 hover:bg-hover"
        >
          <Kbd keys="Esc" />
        </button>
      )}
    </span>
  )
}

/** A slot that listens for one input; shows `children` (a chip) when idle. */
function CaptureSlot({
  slot,
  device,
  onCapture,
  children,
  listeningText,
  compact,
}: {
  slot: string
  device: Device
  onCapture: (code: string) => void
  children: (start: () => void) => ReactNode
  listeningText?: string
  /** Small slots (custom editors): no Esc hint. */
  compact?: boolean
}) {
  const listening = useControlsUi((s) => s.listening === slot)
  const setListening = useControlsUi((s) => s.setListening)
  useCapture(listening, device, (result: CaptureResult) => {
    setListening(null)
    if (result.type === 'code') onCapture(result.code)
  })
  if (listening) return <ListeningChip device={device} text={listeningText} compact={compact} onCancel={() => setListening(null)} />
  return <>{children(() => setListening(slot))}</>
}

function AddButton({ label, onClick, empty, wrapTrigger }: { label: string; onClick?: () => void; empty: boolean; wrapTrigger?: (b: ReactNode) => ReactNode }) {
  const wrap = (b: ReactNode) => (wrapTrigger ? wrapTrigger(b) : b)
  // The popover trigger must sit directly on the button (inside the tooltip), or it loses its props.
  return empty ? (
    wrap(
    <button
      type="button"
      onClick={onClick}
      onKeyDown={blockSpace}
      className={cn(
        'inline-flex h-6 items-center gap-1 rounded-md border border-dashed border-line-strong px-2 text-sm text-fg-subtle select-none',
        'transition-colors duration-100 ease-out hover:border-fg-faint hover:bg-hover hover:text-fg data-[state=open]:border-accent',
      )}
    >
      <Plus size={12} strokeWidth={2} aria-hidden />
      {label}
    </button>,
    )
  ) : (
    <Tooltip content={label}>
      {wrap(
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        onKeyDown={blockSpace}
        className={cn(
          'inline-flex size-6 items-center justify-center rounded-md text-fg-faint select-none',
          'transition-colors duration-100 ease-out hover:bg-hover hover:text-fg data-[state=open]:bg-active data-[state=open]:text-fg',
          // Revealed with the row; always reachable by keyboard.
          'opacity-0 group-hover/row:opacity-100 group-data-[selected]/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100',
        )}
      >
        <Plus size={14} strokeWidth={ICON_STROKE} aria-hidden />
      </button>,
      )}
    </Tooltip>
  )
}

// --- cells --------------------------------------------------------------------------

export interface BindingCellProps {
  action: Action
  device: Device
  layout: GamepadLayout
  /** Binding index → plain sentence about the conflict. */
  conflicts: ReadonlyMap<number, string>
  /** Physical inputs to outline (hover on the diagram). */
  highlight: ReadonlySet<string> | null
}

export const BindingCell = memo(function BindingCell(props: BindingCellProps) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {props.action.kind === 'button' ? <ButtonBindings {...props} /> : <PickerBindings {...props} />}
    </div>
  )
})

const lit = (kind: Action['kind'], binding: AnyBinding, highlight: ReadonlySet<string> | null) =>
  !!highlight && bindingSources(kind, binding).some((s) => highlight.has(s))

function ButtonBindings({ action, device, layout, conflicts, highlight }: BindingCellProps) {
  const items = columnBindings(action, device)
  const name = actionName(action)
  const what = device === 'keyboard' ? 'key' : 'button'
  return (
    <>
      {items.map(({ binding, index }) => {
        const code = binding as string
        const label = inputName(code, { layout, platform })
        return (
          <CaptureSlot
            key={`${index}:${code}`}
            slot={`${action.id}:${index}`}
            device={device}
            onCapture={(next) => edit(`Change ${name}`, (doc) => replaceBinding(doc, action.id, index, next))}
          >
            {(start) => (
              <Chip
                glyph={codeGlyph(code, layout)}
                label={label}
                ariaLabel={`${name}: ${label}. Press Enter to change.`}
                title={`Click, then press the new ${what}`}
                onActivate={start}
                onRemove={() => edit(`Remove ${label} from ${name}`, (doc) => removeBinding(doc, action.id, index))}
                removeLabel={`Remove ${label} from ${name}`}
                conflict={conflicts.get(index)}
                highlighted={lit('button', code, highlight)}
              />
            )}
          </CaptureSlot>
        )
      })}
      <CaptureSlot
        slot={`${action.id}:${device}:add`}
        device={device}
        onCapture={(code) => edit(`Bind ${name}`, (doc) => addBinding(doc, action.id, code))}
      >
        {(start) => (
          <AddButton
            empty={items.length === 0}
            label={items.length ? `Add another ${what}` : device === 'keyboard' ? 'Set key' : 'Set button'}
            onClick={start}
          />
        )}
      </CaptureSlot>
    </>
  )
}

/** Directions and amounts: each chip opens a picker of natural choices. */
function PickerBindings({ action, device, layout, conflicts, highlight }: BindingCellProps) {
  const items = columnBindings(action, device)
  const name = actionName(action)
  return (
    <>
      {items.map(({ binding, index }) => {
        const label = describeBinding(action.kind, binding, { layout, platform })
        return (
          <BindingPopover
            key={`${index}:${JSON.stringify(binding)}`}
            action={action}
            device={device}
            layout={layout}
            current={binding}
            onPick={(next) => edit(`Change ${name}`, (doc) => replaceBinding(doc, action.id, index, next))}
            onRemove={() => edit(`Remove ${label} from ${name}`, (doc) => removeBinding(doc, action.id, index))}
          >
            {(wrap) => (
              <Chip
                glyph={bindingGlyph(action.kind, binding, layout)}
                label={label}
                ariaLabel={`${name}: ${label}. Press Enter to change.`}
                title="Click to change"
                onRemove={() => edit(`Remove ${label} from ${name}`, (doc) => removeBinding(doc, action.id, index))}
                removeLabel={`Remove ${label} from ${name}`}
                conflict={conflicts.get(index)}
                highlighted={lit(action.kind, binding, highlight)}
                wrapTrigger={wrap}
              />
            )}
          </BindingPopover>
        )
      })}
      <BindingPopover
        action={action}
        device={device}
        layout={layout}
        current={null}
        onPick={(next) => edit(`Bind ${name}`, (doc) => addBinding(doc, action.id, next))}
      >
        {(wrap) => (
          <AddButton
            empty={items.length === 0}
            label={items.length ? 'Add another' : device === 'keyboard' ? 'Choose keys' : 'Choose'}
            wrapTrigger={wrap}
          />
        )}
      </BindingPopover>
    </>
  )
}

// --- pickers ------------------------------------------------------------------------

interface PickerProps {
  action: Action
  device: Device
  layout: GamepadLayout
  /** Binding being changed, or null when adding one. */
  current: AnyBinding | null
  onPick: (binding: AnyBinding) => void
  onRemove?: () => void
}

function BindingPopover({ children, ...props }: PickerProps & { children: (wrap: (trigger: ReactNode) => ReactNode) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {children((trigger) => (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      ))}
      <PopoverContent padded={false} align="start" className="w-72">
        {open ? (
          <BindingPicker
            {...props}
            onPick={(binding) => {
              setOpen(false)
              props.onPick(binding)
            }}
            onRemove={
              props.onRemove
                ? () => {
                    setOpen(false)
                    props.onRemove?.()
                  }
                : undefined
            }
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

const pickerItem =
  'mx-1 flex min-h-7 items-center gap-2 rounded-sm px-2 py-1 text-sm text-fg outline-none select-none ' +
  'hover:bg-active focus-visible:bg-active disabled:pointer-events-none disabled:opacity-40'

const CUSTOM_DEFAULT_DIRECTION = { keyboard: { up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL' }, controller: { up: 'GamepadY', down: 'GamepadA', left: 'GamepadX', right: 'GamepadB' } }

function BindingPicker({ action, device, layout, current, onPick, onRemove }: PickerProps) {
  const kind = action.kind
  const presets: { id: string; label: string; hint?: string; binding: AnyBinding }[] =
    kind === 'direction' ? directionPresets(device) : amountPresets(device, layout)
  const customCurrent =
    current && typeof current === 'object' && current.type === 'keys' && !presets.some((p) => sameBinding(p.binding, current))
  const [custom, setCustom] = useState<boolean>(!!customCurrent)
  const taken = (binding: AnyBinding) =>
    (action.bindings as AnyBinding[]).some((b) => sameBinding(b, binding) && (!current || !sameBinding(b, current)))

  // Controllers: moving a stick (or pressing the D-pad / a trigger) picks it directly.
  useCapture(
    device === 'controller' && !custom,
    'controller',
    (result) => {
      if (kind === 'direction') {
        if (result.type === 'stick') onPick({ type: 'stick', stick: result.stick })
        else if (result.type === 'dpad') onPick({ type: 'dpad' })
      } else if (result.type === 'stick') onPick({ type: 'stick', stick: result.stick, axis: result.axis })
      else if (result.type === 'code') onPick({ type: 'keys', positive: result.code })
    },
    { passive: true, sticks: true, dpadAsWhole: kind === 'direction' },
  )

  if (custom) {
    const initial = customCurrent ? (current as DirectionBinding | AmountBinding) : null
    return kind === 'direction' ? (
      <FourKeysEditor
        device={device}
        layout={layout}
        initial={initial?.type === 'keys' && 'up' in initial ? initial : { type: 'keys', ...CUSTOM_DEFAULT_DIRECTION[device] }}
        onBack={() => setCustom(false)}
        onDone={onPick}
      />
    ) : (
      <TwoKeysEditor
        device={device}
        layout={layout}
        initial={
          initial?.type === 'keys' && 'positive' in initial
            ? initial
            : device === 'keyboard'
              ? { type: 'keys', positive: 'KeyE', negative: 'KeyQ' }
              : { type: 'keys', positive: 'GamepadRB', negative: 'GamepadLB' }
        }
        onBack={() => setCustom(false)}
        onDone={onPick}
      />
    )
  }

  return (
    <div className="flex flex-col py-1" role="group" aria-label={`${device === 'keyboard' ? 'Keyboard & mouse' : 'Controller'} choices for ${actionName(action)}`}>
      {device === 'controller' ? (
        <p className="flex items-center gap-1.5 px-3 pt-1.5 pb-2 text-xs text-fg-subtle">
          <span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent" />
          {kind === 'direction' ? 'Move a stick or press the D-pad to choose it.' : 'Move a stick or pull a trigger to choose it.'}
        </p>
      ) : null}
      {presets.map((preset) => {
        const selected = !!current && sameBinding(preset.binding, current)
        const used = taken(preset.binding)
        return (
          <button
            key={preset.id}
            type="button"
            aria-pressed={selected}
            disabled={used}
            onClick={() => onPick(preset.binding)}
            className={pickerItem}
          >
            <span className="flex w-4 shrink-0 justify-center">{selected ? <Check size={14} strokeWidth={2} aria-hidden className="text-accent" /> : null}</span>
            <span className="flex min-w-0 flex-1 flex-col text-left">
              <span className="truncate">{preset.label}</span>
              {preset.hint ? <span className="truncate text-xs text-fg-subtle">{preset.hint}</span> : null}
            </span>
            {used ? <span className="shrink-0 text-xs text-fg-faint">Added</span> : null}
          </button>
        )
      })}
      <div className="mx-2 my-1 h-px bg-line" />
      <button type="button" onClick={() => setCustom(true)} className={pickerItem}>
        <span className="flex w-4 shrink-0 justify-center">{customCurrent ? <Check size={14} strokeWidth={2} aria-hidden className="text-accent" /> : null}</span>
        <span className="flex-1 text-left">
          {kind === 'direction'
            ? device === 'keyboard'
              ? 'Four keys of your choice…'
              : 'Four buttons of your choice…'
            : device === 'keyboard'
              ? 'Keys of your choice…'
              : 'Buttons of your choice…'}
        </span>
      </button>
      {onRemove ? (
        <>
          <div className="mx-2 my-1 h-px bg-line" />
          <button type="button" onClick={onRemove} className={cn(pickerItem, 'text-danger hover:bg-danger-soft focus-visible:bg-danger-soft')}>
            <span className="flex w-4 shrink-0 justify-center">
              <X size={14} strokeWidth={ICON_STROKE} aria-hidden />
            </span>
            <span className="flex-1 text-left">Remove</span>
          </button>
        </>
      ) : null}
    </div>
  )
}

/** One capture slot inside a custom editor: label + chip that listens when clicked. */
function EditorSlot({
  slot,
  label,
  device,
  layout,
  value,
  onChange,
  onClear,
}: {
  slot: string
  label: string
  device: Device
  layout: GamepadLayout
  value: string | undefined
  onChange: (code: string) => void
  onClear?: () => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-2xs font-medium tracking-wide text-fg-subtle uppercase">{label}</span>
      <CaptureSlot slot={slot} device={device} onCapture={onChange} listeningText="Press…" compact>
        {(start) =>
          value ? (
            <Chip
              glyph={codeGlyph(value, layout)}
              label={inputName(value, { layout, platform })}
              ariaLabel={`${label}: ${inputName(value, { layout, platform })}. Press Enter to change.`}
              title="Click, then press the new one"
              onActivate={start}
              onRemove={onClear}
              removeLabel={`Clear ${label}`}
            />
          ) : (
            <AddButton empty label="Set" onClick={start} />
          )
        }
      </CaptureSlot>
    </div>
  )
}

function EditorFrame({ title, onBack, onDone, canDone, children }: { title: string; onBack: () => void; onDone: () => void; canDone: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <p className="border-b border-line px-3 py-2 text-sm font-medium text-fg">{title}</p>
      <div className="px-3 py-3">{children}</div>
      <div className="flex items-center justify-end gap-2 border-t border-line px-3 py-2">
        <Button size="sm" variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button size="sm" variant="primary" disabled={!canDone} onClick={onDone}>
          Use these
        </Button>
      </div>
    </div>
  )
}

function FourKeysEditor({
  device,
  layout,
  initial,
  onBack,
  onDone,
}: {
  device: Device
  layout: GamepadLayout
  initial: Extract<DirectionBinding, { type: 'keys' }>
  onBack: () => void
  onDone: (binding: DirectionBinding) => void
}) {
  const [draft, setDraft] = useState(initial)
  const slot = (dir: 'up' | 'down' | 'left' | 'right', label: string) => (
    <EditorSlot
      slot={`custom:${dir}`}
      label={label}
      device={device}
      layout={layout}
      value={draft[dir]}
      onChange={(code) => setDraft((d) => ({ ...d, [dir]: code }))}
    />
  )
  return (
    <EditorFrame title={device === 'keyboard' ? 'Four keys' : 'Four buttons'} onBack={onBack} onDone={() => onDone(draft)} canDone>
      <div className="grid grid-cols-3 gap-x-2 gap-y-2">
        <div />
        {slot('up', 'Up')}
        <div />
        {slot('left', 'Left')}
        {slot('down', 'Down')}
        {slot('right', 'Right')}
      </div>
    </EditorFrame>
  )
}

function TwoKeysEditor({
  device,
  layout,
  initial,
  onBack,
  onDone,
}: {
  device: Device
  layout: GamepadLayout
  initial: Extract<AmountBinding, { type: 'keys' }>
  onBack: () => void
  onDone: (binding: AmountBinding) => void
}) {
  const [draft, setDraft] = useState(initial)
  return (
    <EditorFrame title={device === 'keyboard' ? 'Keys' : 'Buttons'} onBack={onBack} onDone={() => onDone(draft)} canDone={!!draft.positive}>
      <div className="grid grid-cols-2 gap-2">
        <EditorSlot
          slot="custom:positive"
          label="More"
          device={device}
          layout={layout}
          value={draft.positive}
          onChange={(code) => setDraft((d) => ({ ...d, positive: code }))}
        />
        <EditorSlot
          slot="custom:negative"
          label="Less (optional)"
          device={device}
          layout={layout}
          value={draft.negative}
          onChange={(code) => setDraft((d) => ({ ...d, negative: code }))}
          onClear={() => setDraft(({ negative: _, ...rest }) => rest)}
        />
      </div>
      <p className="mt-2.5 text-xs text-fg-subtle">
        {device === 'controller' ? 'Triggers give partial amounts when pressed lightly.' : 'Holding “More” counts as full, “Less” as full the other way.'}
      </p>
    </EditorFrame>
  )
}
