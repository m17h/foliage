/**
 * Sections for custom (non built-in) components. Primitives and flat objects
 * of primitives get typed rows; anything deeper is shown as read-only JSON
 * with an "Edit as JSON" dialog.
 */
import { LazySliderSource as SliderSource } from '@/sliders/LazySliderSource'
import { memo, useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Braces, Copy, Ellipsis, FileBraces, PencilLine, Trash } from 'lucide-react'
import { stringifyPretty } from '@shared/scene'
import type { Entity } from '@shared/scene'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  IconButton,
  Input,
  NumberField,
  Section,
  Textarea,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { copyText } from '../hierarchy/commands'
import { commitEntities, describeEntities, makeGesture, applyToEntities, useEntitySlice } from './edit'

type Primitive = string | number | boolean | null
type Shape = 'primitive' | 'flat' | 'json'

function isPrimitive(value: unknown): value is Primitive {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function shapeOf(value: unknown): Shape {
  if (isPrimitive(value)) return 'primitive'
  if (isPlainObject(value)) {
    const entries = Object.values(value)
    if (entries.length > 0 && entries.length <= 32 && entries.every(isPrimitive)) return 'flat'
  }
  return 'json'
}

function typeOf(value: unknown): 'string' | 'number' | 'boolean' | 'null' | 'other' {
  if (value === null) return 'null'
  const t = typeof value
  return t === 'string' || t === 'number' || t === 'boolean' ? t : 'other'
}

function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

// --- typed value editors ---------------------------------------------------------------

interface ValueEditorProps {
  ids: readonly string[]
  componentKey: string
  /** Property inside a flat object; undefined edits the component value itself. */
  prop?: string
  values: readonly unknown[]
}

function writeValue(entity: Entity, componentKey: string, prop: string | undefined, value: Primitive) {
  const comp = (entity.components as Record<string, unknown>)[componentKey]
  if (prop === undefined) return comp === value ? null : { components: { [componentKey]: value } }
  if (!isPlainObject(comp) || comp[prop] === value) return null
  return { components: { [componentKey]: { ...comp, [prop]: value } } }
}

function ValueEditor({ ids, componentKey, prop, values }: ValueEditorProps) {
  const primary = values[values.length - 1]
  const kind = typeOf(primary)
  const consistent = values.every((v) => typeOf(v) === kind)
  const mixed = values.some((v) => v !== primary)
  const name = prop ?? componentKey
  const label = () => `Edit ${describeEntities(ids)} ${componentKey}`
  const apply = (value: Primitive) => commitEntities(label, ids, (e) => writeValue(e, componentKey, prop, value))

  const gesture = useMemo(
    () =>
      makeGesture<number>({
        label: () => `Edit ${describeEntities(ids)} ${componentKey}`,
        apply: (doc, value) => applyToEntities(doc, ids, (e) => writeValue(e, componentKey, prop, value)),
      }),
    [ids, componentKey, prop],
  )

  if (!consistent || kind === 'other' || kind === 'null') {
    return (
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-subtle">
        {!consistent ? 'Mixed types' : JSON.stringify(primary ?? null)}
      </span>
    )
  }
  const address = { on: ids.slice(0, 24).map((id) => `object:${id}`), field: prop ? `${componentKey}.${prop}` : componentKey, label: name }
  if (kind === 'boolean') {
    return (
      <SliderSource address={address} className="flex-none">
      <Checkbox
        checked={mixed ? 'indeterminate' : (primary as boolean)}
        aria-label={name}
        onCheckedChange={(next) => apply(mixed ? true : next)}
      />
      </SliderSource>
    )
  }
  if (kind === 'number') {
    const n = primary as number
    const integer = values.every((v) => Number.isInteger(v))
    return (
      <SliderSource address={address}>
      <NumberField
        value={n}
        mixed={mixed}
        step={integer ? 1 : 0.1}
        scrubStep={integer ? 0.25 : 0.01}
        precision={integer ? 0 : 4}
        className="flex-1"
        aria-label={name}
        onScrubStart={gesture.begin}
        onChange={(v) => gesture.live(integer ? Math.round(v) : v)}
        onScrubEnd={(v) => gesture.end(integer ? Math.round(v) : v)}
        onCommit={gesture.commit}
      />
      </SliderSource>
    )
  }
  return <StringEditor value={mixed ? '' : (primary as string)} mixed={mixed} name={name} onCommit={apply} />
}

function StringEditor({ value, mixed, name, onCommit }: { value: string; mixed: boolean; name: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && (draft !== value || mixed)) onCommit(draft)
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(null)
      event.currentTarget.blur()
    }
  }
  return (
    <Input
      value={draft ?? value}
      placeholder={mixed ? 'Mixed' : undefined}
      aria-label={name}
      className="flex-1"
      data-ui-consume-escape={draft !== null ? '' : undefined}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  )
}

// --- JSON dialog -----------------------------------------------------------------------

export function JsonEditDialog({
  open,
  onOpenChange,
  title,
  initial,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  initial: unknown
  onApply: (value: unknown) => void
}) {
  const [text, setText] = useState('')
  useEffect(() => {
    if (open) setText(stringifyPretty(initial).trimEnd())
  }, [open, initial])
  const result = useMemo((): { ok: true; value: unknown } | { ok: false; error: string } => {
    try {
      return { ok: true, value: JSON.parse(text) }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }, [text])
  const apply = () => {
    if (!result.ok) return
    onApply(result.value)
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description="Edit the component value as JSON. It is validated before it is applied."
        size="lg"
        footer={
          <>
            <span className={cn('mr-auto min-w-0 truncate text-xs', result.ok ? 'text-fg-subtle' : 'text-danger')}>
              {result.ok ? 'Valid JSON' : result.error}
            </span>
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" disabled={!result.ok} onClick={apply}>
              Apply
            </Button>
          </>
        }
      >
        <Textarea
          mono
          value={text}
          minRows={10}
          maxRows={22}
          invalid={!result.ok}
          aria-label="Component JSON"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              apply()
            }
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

// --- section -------------------------------------------------------------------------

export const CustomSection = memo(function CustomSection({ componentKey, ids }: { componentKey: string; ids: readonly string[] }) {
  const values = useEntitySlice(ids, (e) => (e.components as Record<string, unknown>)[componentKey])
  const primary = values[values.length - 1]
  const shape = shapeOf(primary)
  const multi = ids.length > 1
  const allSame = values.every((v) => sameJson(v, primary))
  const [editing, setEditing] = useState(false)

  const remove = () =>
    commitEntities(
      () => `Remove ${componentKey} from ${describeEntities(ids)}`,
      ids,
      (e) => (componentKey in e.components ? { components: { [componentKey]: null } } : null),
    )
  const replace = (value: unknown) =>
    commitEntities(
      () => `Edit ${describeEntities(ids)} ${componentKey}`,
      ids,
      (e) => (sameJson((e.components as Record<string, unknown>)[componentKey], value) ? null : { components: { [componentKey]: value } }),
    )

  // Flat objects edit per key; keys come from the primary, missing keys in others read as mixed.
  const flatKeys = shape === 'flat' && isPlainObject(primary) ? Object.keys(primary) : []
  const canEditJson = !multi || allSame

  return (
    <Section
      title={
        <span title="Custom data: a named value that game code and the AI read">
          <span className="font-mono text-xs font-medium">{componentKey}</span>
          <span className="ml-1.5 text-xs font-normal text-fg-faint">custom data</span>
        </span>
      }
      icon={Braces}
      storageKey={`inspector.custom.${componentKey}`}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={`${componentKey} options`} icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={PencilLine} disabled={!canEditJson} onSelect={() => setEditing(true)}>
              Edit as JSON…
            </DropdownMenuItem>
            <DropdownMenuItem icon={Copy} disabled={!allSame} onSelect={() => void copyText(stringifyPretty(primary).trimEnd(), 'JSON')}>
              Copy JSON
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {shape === 'primitive' ? (
        <Field label="Value">
          <ValueEditor ids={ids} componentKey={componentKey} values={values} />
        </Field>
      ) : shape === 'flat' ? (
        flatKeys.map((prop) => (
          <Field key={prop} label={<span className="font-mono text-xs">{prop}</span>} hint={prop}>
            <ValueEditor
              ids={ids}
              componentKey={componentKey}
              prop={prop}
              values={values.map((v) => (isPlainObject(v) ? v[prop] : undefined))}
            />
          </Field>
        ))
      ) : (
        <JsonBlock value={primary} differs={!allSame} count={ids.length} onEdit={canEditJson ? () => setEditing(true) : undefined} />
      )}
      <JsonEditDialog
        open={editing}
        onOpenChange={setEditing}
        title={`Edit ${componentKey}`}
        initial={primary ?? {}}
        onApply={replace}
      />
    </Section>
  )
})

function JsonBlock({ value, differs, count, onEdit }: { value: unknown; differs: boolean; count: number; onEdit?: () => void }) {
  const text = useMemo(() => stringifyPretty(value).trimEnd(), [value])
  if (differs) {
    return <p className="py-1 text-xs text-fg-subtle">Values differ across {count} entities.</p>
  }
  return (
    <div className="flex flex-col gap-1.5">
      <pre className="selectable max-h-48 overflow-auto rounded-md border border-line bg-raised px-2 py-1.5 font-mono text-xs leading-4 text-fg-muted">
        {text}
      </pre>
      {onEdit ? (
        <div>
          <Button size="sm" variant="ghost" icon={FileBraces} onClick={onEdit}>
            Edit as JSON
          </Button>
        </div>
      ) : null}
    </div>
  )
}
