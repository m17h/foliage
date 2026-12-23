/**
 * The inspector's "Screen part" section for a part of a UI document (design
 * §6.4), shown for a piece picked in the paused game and in Preview screens:
 * its words, what it does (a plain picker), when it shows (presets or a
 * condition), its look, and where it is (a top-level part: anchor, shift and
 * size; a part inside a panel: width and its place in the order). Every
 * change is a hand edit of the document (one undo step, marked in `hand`
 * so Claude keeps it).
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'
import { parseCondition, parseTemplate } from '@shared/ui-doc/bind'
import type { NodeSet } from '@shared/ui-doc/edit'
import { FOCUSABLE_TYPES, NODE_FIELDS, UI_DOC_ANCHORS, UI_DOC_BORDERS, UI_DOC_FONTS, UI_DOC_ROUNDINGS, UI_DOC_SHADOWS, actionList, findNode, isUiDocPath, walkNodes, type UiAction, type UiDoc, type UiNode, type UiStyle } from '@shared/ui-doc/format'
import { Button, Checkbox, ColorField, Field, IconButton, Input, More, NumberField, Popover, PopoverContent, PopoverTrigger, Select, Slider, Tooltip } from '@/components/ui'
import { CodeInput } from '@/components/CodeInput'
import { cn } from '@/lib/cn'
import { useProjectStore } from '@/store/project'
import { projectPaths } from './add'
import { applyUiDoc, beginUiGesture, endUiGesture, replaceUiDoc, updateUiGesture, useUiDocs } from './store'
import { WIDTH_TYPES, nodeLabel } from './ui-edit'
import { moveNodeTo } from './reorder'

/** A text field that keeps its draft until Enter or leaving it (Esc goes back). */
function DraftInput({ value, onCommit, placeholder, invalid, mono, label }: { value: string; onCommit: (v: string) => void; placeholder?: string; invalid?: (v: string) => string | null; mono?: boolean; label: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const problem = invalid?.(draft) ?? null
  const commit = () => {
    if (draft === value) return
    if (problem) setDraft(value)
    else onCommit(draft)
  }
  return (
    <Tooltip content={problem ?? ''}>
      <Input
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        invalid={!!problem}
        mono={mono}
        className="w-full"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            setDraft(value)
          }
        }}
        data-ui-consume-escape=""
      />
    </Tooltip>
  )
}

// --- what it does ---------------------------------------------------------------------------------

type DoKind = 'none' | 'start' | 'continue' | 'newGame' | 'resume' | 'restart' | 'next' | 'quit' | 'open' | 'close' | 'back' | 'event' | 'set' | 'toggle' | 'scene' | 'sound' | 'rebind'

const DOES: { value: DoKind; label: string }[] = [
  { value: 'none', label: 'Nothing' },
  { value: 'start', label: 'Start the game' },
  { value: 'continue', label: 'Continue the saved game' },
  { value: 'newGame', label: 'New game' },
  { value: 'resume', label: 'Resume' },
  { value: 'restart', label: 'Restart the level' },
  { value: 'next', label: 'Next level' },
  { value: 'quit', label: 'Quit to the title' },
  { value: 'open', label: 'Open screen…' },
  { value: 'close', label: 'Close this screen' },
  { value: 'back', label: 'Go back' },
  { value: 'event', label: 'Send event…' },
  { value: 'set', label: 'Change a setting…' },
  { value: 'toggle', label: 'Turn a setting on or off…' },
  { value: 'scene', label: 'Go to scene…' },
  { value: 'sound', label: 'Play a sound…' },
  { value: 'rebind', label: 'Change a key…' },
]

function newAction(kind: DoKind, was: UiAction | undefined): UiAction | null {
  switch (kind) {
    case 'none':
      return null
    case 'open':
      return { do: 'open', screen: was?.do === 'open' ? was.screen : 'builtin:settings' }
    case 'event':
      return { do: 'event', name: was?.do === 'event' ? was.name : 'pressed' }
    case 'set':
      return { do: 'set', path: was?.do === 'set' || was?.do === 'toggle' ? was.path : 'data.choice', value: was?.do === 'set' ? was.value : true }
    case 'toggle':
      return { do: 'toggle', path: was?.do === 'set' || was?.do === 'toggle' ? was.path : 'settings.fullscreen' }
    case 'scene':
      return { do: 'scene', path: was?.do === 'scene' ? was.path : 'scenes/main.scene.json', fade: true }
    case 'sound':
      return { do: 'sound', id: was?.do === 'sound' ? was.id : 'builtin:ui-click' }
    case 'rebind':
      return { do: 'rebind', action: was?.do === 'rebind' ? was.action : 'jump' }
    default:
      return { do: kind } as UiAction
  }
}

function DoesField({ node, set }: { node: UiNode; set: (patch: Record<string, unknown>, label: string) => void }) {
  const files = useProjectStore((s) => s.files)
  const actions = actionList(node.action)
  const first = actions[0]
  const kind: DoKind = (first?.do as DoKind | undefined) ?? 'none'
  const write = (next: UiAction | null, label: string) => {
    const rest = actions.slice(1)
    const list = next ? [next, ...rest] : rest
    set({ action: list.length === 0 ? null : list.length === 1 ? list[0] : list }, label)
  }
  const screens = useMemo(() => [...projectPaths(files)].filter(isUiDocPath).sort(), [files])
  let detail: ReactNode = null
  if (first?.do === 'open') {
    detail = (
      <Select
        aria-label="Screen to open"
        value={first.screen}
        onValueChange={(screen) => write({ do: 'open', screen }, 'Change what it opens')}
        options={[{ value: 'builtin:settings', label: 'Settings (built-in)' }, { value: 'builtin:help', label: 'How to play (built-in)' }, ...screens.map((p) => ({ value: p, label: p.replace(/^ui\//, '') })), ...(screens.includes(first.screen) || first.screen.startsWith('builtin:') ? [] : [{ value: first.screen, label: first.screen }])]}
      />
    )
  } else if (first?.do === 'event') {
    detail = <DraftInput label="Event name" value={first.name} mono onCommit={(name) => write({ ...first, name: name.trim() || 'pressed' }, 'Change its event')} />
  } else if (first?.do === 'set' || first?.do === 'toggle') {
    detail = <DraftInput label="Setting" value={first.path} mono placeholder="settings.fullscreen" onCommit={(path) => write({ ...first, path: path.trim() }, 'Change its setting')} />
  } else if (first?.do === 'scene') {
    detail = <DraftInput label="Scene" value={first.path} mono onCommit={(path) => write({ ...first, path: path.trim() }, 'Change its scene')} />
  } else if (first?.do === 'sound') {
    detail = <DraftInput label="Sound" value={first.id} mono onCommit={(id) => write({ ...first, id: id.trim() }, 'Change its sound')} />
  } else if (first?.do === 'rebind') {
    detail = <DraftInput label="Action" value={first.action} mono onCommit={(action) => write({ ...first, action: action.trim() }, 'Change its key action')} />
  }
  return (
    <>
      <Field label="Does">
        <Select<DoKind> aria-label="What it does" className="w-full" value={kind} onValueChange={(k) => write(newAction(k, first), 'Change what it does')} options={DOES} />
      </Field>
      {detail ? <Field label="">{detail}</Field> : null}
      {actions.length > 1 ? <p className="pl-[var(--field-label-width,80px)] text-2xs text-fg-subtle">Then {actions.length - 1} more step{actions.length > 2 ? 's' : ''} (in the file).</p> : null}
    </>
  )
}

// --- when it shows ----------------------------------------------------------------------------------

const SHOWS: { value: string; label: string }[] = [
  { value: '', label: 'Always' },
  { value: 'game.paused', label: 'While the game is paused' },
  { value: 'rules.saved', label: 'When there is a saved game' },
  { value: '!rules.saved', label: 'When there is no saved game' },
  { value: 'rules.next', label: 'When there is a next level' },
]

function ShowsField({ node, set }: { node: UiNode; set: (patch: Record<string, unknown>, label: string) => void }) {
  const value = node.visible ?? ''
  const preset = SHOWS.some((s) => s.value === value)
  const [custom, setCustom] = useState(!preset)
  useEffect(() => setCustom(!SHOWS.some((s) => s.value === (node.visible ?? ''))), [node.visible])
  return (
    <>
      <Field label="Shows">
        <Select
          aria-label="When it shows"
          className="w-full"
          value={custom ? '@custom' : value || '@always'}
          onValueChange={(v) => {
            if (v === '@custom') return setCustom(true)
            setCustom(false)
            set({ visible: v === '@always' ? null : v }, 'Change when it shows')
          }}
          options={[...SHOWS.map((s) => ({ value: s.value || '@always', label: s.label })), 'separator', { value: '@custom', label: 'When…' }]}
        />
      </Field>
      {custom ? (
        <Field label="">
          <DraftInput
            label="Condition"
            value={value}
            mono
            placeholder="inventory.coins >= 5"
            invalid={(v) => {
              if (!v.trim()) return null
              const r = parseCondition(v)
              return r.ok ? null : r.error
            }}
            onCommit={(v) => set({ visible: v.trim() || null }, 'Change when it shows')}
          />
        </Field>
      ) : null}
    </>
  )
}

// --- place ------------------------------------------------------------------------------------------

const ANCHOR_WORDS: Record<string, string> = {
  'top-left': 'Top left',
  top: 'Top',
  'top-right': 'Top right',
  left: 'Left',
  center: 'Middle',
  right: 'Right',
  'bottom-left': 'Bottom left',
  bottom: 'Bottom',
  'bottom-right': 'Bottom right',
}

/** A 3×3 grid of the view's corners, edges and middle. */
export function AnchorPicker({ value, onChange }: { value: string; onChange: (anchor: (typeof UI_DOC_ANCHORS)[number]) => void }) {
  const [open, setOpen] = useState(false)
  const at = value === 'auto' ? 'center' : value
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Anchored: ${ANCHOR_WORDS[at] ?? at}`} className="flex h-6 w-full min-w-0 items-center gap-2 rounded-md border border-line bg-field px-1.5 text-left text-sm text-fg hover:border-line-strong" data-testid="anchor-picker">
          <span aria-hidden className="grid size-4 shrink-0 grid-cols-3 gap-px">
            {UI_DOC_ANCHORS.map((a) => (
              <span key={a} className={cn('rounded-[1px]', a === at ? 'bg-accent' : 'bg-fg-faint/40')} />
            ))}
          </span>
          <span className="truncate">{ANCHOR_WORDS[at] ?? at}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent padded side="bottom" align="start" className="w-44">
        <p className="mb-2 text-2xs text-fg-subtle">Where in the view it stays put when the window changes size.</p>
        <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Anchor">
          {UI_DOC_ANCHORS.map((a) => (
            <Tooltip key={a} content={ANCHOR_WORDS[a]}>
              <button
                type="button"
                role="radio"
                aria-checked={a === at}
                aria-label={ANCHOR_WORDS[a]}
                onClick={() => {
                  onChange(a)
                  setOpen(false)
                }}
                className={cn('flex h-8 items-center justify-center rounded-md border', a === at ? 'border-accent bg-[color-mix(in_srgb,var(--color-accent)_16%,transparent)]' : 'border-line hover:border-line-strong hover:bg-hover')}
              >
                <span className={cn('size-2 rounded-full', a === at ? 'bg-accent' : 'bg-fg-faint')} />
              </button>
            </Tooltip>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

// --- the section ------------------------------------------------------------------------------------

const FONT_WORDS: Record<string, string> = { look: 'As the look', sans: 'Sans', rounded: 'Rounded', serif: 'Serif', mono: 'Mono', display: 'Display', hand: 'Handwritten' }
const ROUND_WORDS: Record<string, string> = { look: 'As the look', none: 'Square', small: 'Small', medium: 'Medium', large: 'Large', round: 'Round' }
const LINE_WORDS: Record<string, string> = { look: 'As the look', none: 'None', thin: 'Thin', thick: 'Thick' }
const SHADOW_WORDS: Record<string, string> = { look: 'As the look', none: 'None', soft: 'Soft', hard: 'Hard' }

/** The node's container and its place in it (for Move up / down). */
function siblingsOf(doc: UiDoc, id: string): { list: UiNode[]; index: number; parent: UiNode | null } | null {
  if (doc.nodes.some((n) => n.id === id)) return { list: doc.nodes, index: doc.nodes.findIndex((n) => n.id === id), parent: null }
  let out: { list: UiNode[]; index: number; parent: UiNode | null } | null = null
  walkNodes(doc.nodes, (n) => {
    if (out || !n.children) return
    const i = n.children.findIndex((c) => c.id === id)
    if (i >= 0) out = { list: n.children, index: i, parent: n }
  })
  return out
}

/** "Screen part": everything a person changes on one part of a UI document. */
/** `saidByCode`: the game's code writes this part's words (they are changed there), so its own empty Text is left out. */
export function NodeSettings({ path, id, saidByCode }: { path: string; id: string; saidByCode?: boolean }) {
  const doc = useUiDocs((s) => s.docs[path]?.doc ?? null)
  const node = doc ? findNode(doc, id) : null
  if (!doc || !node) return <p className="px-3 py-2 text-xs text-fg-subtle">This part is not in {path} anymore.</p>
  return <NodeFields path={path} doc={doc} node={node} saidByCode={saidByCode} />
}

function NodeFields({ path, doc, node, saidByCode }: { path: string; doc: UiDoc; node: UiNode; saidByCode?: boolean }) {
  const totalsId = useId()
  const namesId = useId()
  const fields = new Set<string>(NODE_FIELDS[node.type])
  const top = doc.nodes.some((n) => n.id === node.id)
  const name = nodeLabel(node)
  const set = (patch: Record<string, unknown>, label: string) => applyUiDoc(path, [{ node: node.id, ...patch } as NodeSet], { label: `${label} · ${name}` })
  const setStyle = (key: keyof UiStyle, value: unknown, label: string) => set({ style: { [key]: value ?? null } }, label)
  const style = node.style ?? {}
  const gesture = {
    start: (label: string) => beginUiGesture(path, `${label} · ${name}`),
    live: (patch: Record<string, unknown>) => updateUiGesture([{ node: node.id, ...patch } as NodeSet]),
    end: () => endUiGesture(),
  }
  const place = { at: 'center', x: 0, y: 0, size: 1, ...node.place }
  const sibs = top ? null : siblingsOf(doc, node.id)
  const moveBy = (by: -1 | 1) => {
    if (!sibs) return
    const next = moveNodeTo(doc, node.id, sibs.index + by)
    if (next) replaceUiDoc(path, next, `Move ${name} ${by < 0 ? 'up' : 'down'}`)
  }
  const textColor = /^#[0-9a-f]{6}/i.test(style.textColor ?? '') ? style.textColor!.slice(0, 7) : null
  const background = /^#[0-9a-f]{6}/i.test(style.background ?? '') ? style.background!.slice(0, 7) : null
  const styleChanged = ['accentColor', 'panelColor', 'border', 'shadow', 'align', 'panelOpacity', 'css'].some((k) => (style as Record<string, unknown>)[k] !== undefined)
  return (
    <div className="flex flex-col gap-1 [--field-label-width:84px]" data-testid="node-settings">
      {fields.has('text') && !(saidByCode && !node.text) ? (
        <Field label="Text">
          <DraftInput
            label="Text"
            value={node.text ?? ''}
            invalid={(v) => {
              const r = parseTemplate(v)
              return r.ok ? null : r.error
            }}
            onCommit={(text) => set({ text }, 'Retype')}
          />
        </Field>
      ) : null}
      {fields.has('action') ? <DoesField node={node} set={set} /> : null}
      {fields.has('totals') ? (
        <Field label="Show totals" htmlFor={totalsId} hint="Show the amount held out of the level total when known (3 / 10). Turn off to show just the amount held (3).">
          <Checkbox id={totalsId} checked={node.totals ?? true} onCheckedChange={(totals) => set({ totals }, totals ? 'Show totals' : 'Hide totals')} />
        </Field>
      ) : null}
      {fields.has('showNames') ? (
        <Field label="Show names" htmlFor={namesId} hint="Label each amount with its counter name, such as Letters or Delivered.">
          <Checkbox id={namesId} checked={node.showNames ?? false} onCheckedChange={(showNames) => set({ showNames }, showNames ? 'Show names' : 'Hide names')} />
        </Field>
      ) : null}
      <ShowsField node={node} set={set} />

      <span className="mt-2 text-2xs font-medium tracking-wide text-fg-faint uppercase">Look</span>
      {FOCUSABLE_TYPES.includes(node.type) ? null : (
        <Field label="Text color" accessory={textColor ? <IconButton label="As the look" icon={RotateCcw} size="sm" onClick={() => setStyle('textColor', null, 'Color')} /> : undefined}>
          {textColor ? (
            <ColorField
              aria-label="Text color"
              value={textColor}
              onChangeStart={() => gesture.start('Color')}
              onChange={(v) => gesture.live({ style: { textColor: v } })}
              onChangeEnd={() => gesture.end()}
              onCommit={(v) => setStyle('textColor', v, 'Color')}
            />
          ) : (
            <Button size="sm" variant="ghost" className="-ml-1" onClick={() => setStyle('textColor', '#ffffff', 'Color')}>
              As the look · set one
            </Button>
          )}
        </Field>
      )}
      <Field label="Background" accessory={background ? <IconButton label="No background of its own" icon={RotateCcw} size="sm" onClick={() => setStyle('background', null, 'Background')} /> : undefined}>
        {background ? (
          <ColorField
            aria-label="Background"
            value={background}
            onChangeStart={() => gesture.start('Background')}
            onChange={(v) => gesture.live({ style: { background: v } })}
            onChangeEnd={() => gesture.end()}
            onCommit={(v) => setStyle('background', v, 'Background')}
          />
        ) : (
          <Button size="sm" variant="ghost" className="-ml-1" onClick={() => setStyle('background', '#1b1530', 'Background')}>
            As the look · add one
          </Button>
        )}
      </Field>
      <Field label="Text size">
        <Slider
          aria-label="Text size"
          value={style.textSize ?? 1}
          min={0.5}
          max={Math.max(3, style.textSize ?? 1)}
          step={0.05}
          withInput
          unit="×"
          marks={[1]}
          onReset={() => setStyle('textSize', null, 'Text size')}
          onChangeStart={() => gesture.start('Text size')}
          onChange={(v) => gesture.live({ style: { textSize: v } })}
          onChangeEnd={() => gesture.end()}
          onCommit={(v) => setStyle('textSize', v, 'Text size')}
        />
      </Field>
      <Field label="Font">
        <Select aria-label="Font" className="w-full" value={style.font ?? 'look'} onValueChange={(v) => setStyle('font', v === 'look' ? null : v, 'Font')} options={UI_DOC_FONTS.map((f) => ({ value: f, label: FONT_WORDS[f] ?? f }))} />
      </Field>
      <Field label="Corners">
        <Select aria-label="Corners" className="w-full" value={style.rounding ?? 'look'} onValueChange={(v) => setStyle('rounding', v === 'look' ? null : v, 'Corners')} options={UI_DOC_ROUNDINGS.map((f) => ({ value: f, label: ROUND_WORDS[f] ?? f }))} />
      </Field>
      <More id="ui-doc.node.look" count={6} changed={styleChanged}>
        <Field label="Highlight">
          <ColorField aria-label="Highlight color" value={/^#[0-9a-f]{6}/i.test(style.accentColor ?? '') ? style.accentColor!.slice(0, 7) : '#ffd34a'} onCommit={(v) => setStyle('accentColor', v, 'Highlight color')} onChangeStart={() => gesture.start('Highlight color')} onChange={(v) => gesture.live({ style: { accentColor: v } })} onChangeEnd={() => gesture.end()} />
        </Field>
        <Field label="Panel color">
          <ColorField aria-label="Panel color" value={/^#[0-9a-f]{6}/i.test(style.panelColor ?? '') ? style.panelColor!.slice(0, 7) : '#1b1530'} onCommit={(v) => setStyle('panelColor', v, 'Panel color')} onChangeStart={() => gesture.start('Panel color')} onChange={(v) => gesture.live({ style: { panelColor: v } })} onChangeEnd={() => gesture.end()} />
        </Field>
        <Field label="Border">
          <Select aria-label="Border" className="w-full" value={style.border ?? 'look'} onValueChange={(v) => setStyle('border', v === 'look' ? null : v, 'Border')} options={UI_DOC_BORDERS.map((f) => ({ value: f, label: LINE_WORDS[f] ?? f }))} />
        </Field>
        <Field label="Shadow">
          <Select aria-label="Shadow" className="w-full" value={style.shadow ?? 'look'} onValueChange={(v) => setStyle('shadow', v === 'look' ? null : v, 'Shadow')} options={UI_DOC_SHADOWS.map((f) => ({ value: f, label: SHADOW_WORDS[f] ?? f }))} />
        </Field>
        <Field label="Align text">
          <Select aria-label="Align text" className="w-full" value={style.align ?? 'look'} onValueChange={(v) => setStyle('align', v === 'look' ? null : v, 'Text alignment')} options={[{ value: 'look', label: 'As the look' }, { value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} />
        </Field>
        <Field label="Own CSS" hint="Any CSS for this part: gradients, painted frames, glows, motion. It goes over the settings above.">
          <CodeInput label="Own CSS" placeholder="letter-spacing: 0.1em;" value={style.css ?? ''} onCommit={(v) => setStyle('css', v.trim() || null, 'Own CSS')} />
        </Field>
      </More>

      <span className="mt-2 text-2xs font-medium tracking-wide text-fg-faint uppercase">{top ? 'Place' : 'Size'}</span>
      {top ? (
        <>
          <Field label="Anchor">
            <AnchorPicker value={place.at} onChange={(at) => set({ place: { ...place, at } }, 'Anchor')} />
          </Field>
          <Field label="Shift">
            <div className="flex min-w-0 flex-1 gap-1">
              <NumberField aria-label="Shift right" label="X" value={place.x} min={-200} max={200} step={0.5} unit="%" onScrubStart={() => gesture.start('Place')} onChange={(x) => gesture.live({ place: { ...place, x } })} onScrubEnd={() => gesture.end()} onCommit={(x) => set({ place: { ...place, x } }, 'Place')} />
              <NumberField aria-label="Shift up" label="Y" value={place.y} min={-200} max={200} step={0.5} unit="%" onScrubStart={() => gesture.start('Place')} onChange={(y) => gesture.live({ place: { ...place, y } })} onScrubEnd={() => gesture.end()} onCommit={(y) => set({ place: { ...place, y } }, 'Place')} />
            </div>
          </Field>
          <Field label="Size">
            <Slider aria-label="Size" value={place.size} min={0.05} max={Math.max(3, place.size)} step={0.05} withInput unit="×" marks={[1]} onReset={() => set({ place: { ...place, size: 1 } }, 'Size')} onChangeStart={() => gesture.start('Size')} onChange={(size) => gesture.live({ place: { ...place, size } })} onChangeEnd={() => gesture.end()} onCommit={(size) => set({ place: { ...place, size } }, 'Size')} />
          </Field>
        </>
      ) : null}
      {WIDTH_TYPES.has(node.type) ? (
        <Field label="Width" accessory={node.width !== undefined ? <IconButton label="Fit its contents" icon={RotateCcw} size="sm" onClick={() => set({ width: null }, 'Width')} /> : undefined}>
          {typeof node.width === 'string' && node.width.endsWith('%') ? (
            <NumberField aria-label="Width" value={parseFloat(node.width)} min={2} max={100} step={1} unit="% of the view" onScrubStart={() => gesture.start('Width')} onChange={(w) => gesture.live({ width: `${w}%` })} onScrubEnd={() => gesture.end()} onCommit={(w) => set({ width: `${w}%` }, 'Width')} />
          ) : node.width !== undefined ? (
            <span className="truncate text-sm text-fg">{String(node.width)} (in the file)</span>
          ) : (
            <Button size="sm" variant="ghost" className="-ml-1" onClick={() => set({ width: '30%' }, 'Width')}>
              Fits its contents · set one
            </Button>
          )}
        </Field>
      ) : null}
      {sibs && sibs.list.length > 1 ? (
        <Field label="Order">
          <div className="flex items-center gap-1">
            <IconButton label="Move up (earlier)" icon={ArrowUp} size="sm" variant="subtle" disabled={sibs.index === 0} onClick={() => moveBy(-1)} />
            <IconButton label="Move down (later)" icon={ArrowDown} size="sm" variant="subtle" disabled={sibs.index === sibs.list.length - 1} onClick={() => moveBy(1)} />
            <span className="ml-1 text-xs text-fg-subtle">
              {sibs.index + 1} of {sibs.list.length} in {sibs.parent ? nodeLabel(sibs.parent) : 'the screen'}
            </span>
          </div>
        </Field>
      ) : null}
    </div>
  )
}
