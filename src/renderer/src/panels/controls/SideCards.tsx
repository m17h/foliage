/**
 * Right column of the Controls screen: the connected controller with a live
 * diagram, a small keyboard & mouse tester, and the input settings.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Vibrate } from 'lucide-react'
import { Button, SegmentedControl, Slider, Switch, Tooltip, isMac, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { ControlSettings, GamepadLayout } from '@shared/controls'
import { controlsStore, useControlsStore } from '@/store/controls'
import { ControllerDiagram, PART_SOURCES } from './ControllerDiagram'
import { canRumble, onFrame, testRumble, useConnectedPads } from './gamepad'
import { LAYOUT_NAMES, applyDeadzone, combinePads } from './input-model'
import { onLiveFrame } from './live'
import { bindingDevice, bindingSources, describeSources, inputName, type AnyBinding } from './model'
import { useControlsUi } from './ui-store'

const platform = isMac ? 'mac' : 'other'

export function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn('border-b border-line px-4 pt-3 pb-4', className)}>
      <div className="mb-2.5 flex min-h-5 items-center gap-2">
        <h3 className="text-sm font-semibold text-fg">{title}</h3>
        {aside ? <div className="ml-auto flex min-w-0 items-center gap-1.5">{aside}</div> : null}
      </div>
      {children}
    </section>
  )
}

/** The controller family used for names: the connected controller's, else the chosen preview. */
export function useActiveLayout(): GamepadLayout {
  const pad = useConnectedPads((s) => s.pads[0])
  const preview = useControlsUi((s) => s.previewLayout)
  return pad?.layout ?? preview
}

/** Physical inputs linked to what is hovered or selected (for outlines on the diagram and chips). */
export function useLinkedSources(): ReadonlySet<string> {
  const hover = useControlsUi((s) => s.hover)
  const selected = useControlsUi((s) => s.selected)
  const actions = useControlsStore((s) => s.doc.actions)
  return useMemo(() => {
    if (hover?.type === 'input') return new Set(hover.sources)
    const id = hover?.type === 'action' ? hover.id : selected
    const action = id ? actions.find((a) => a.id === id) : undefined
    const out = new Set<string>()
    for (const binding of (action?.bindings ?? []) as AnyBinding[]) {
      for (const source of bindingSources(action!.kind, binding)) out.add(source)
    }
    return out
  }, [hover, selected, actions])
}

// --- controller --------------------------------------------------------------------

const LAYOUT_OPTIONS = [
  { value: 'xbox', label: 'Xbox' },
  { value: 'playstation', label: 'PlayStation' },
  { value: 'switch', label: 'Switch' },
] as const

function PartCaption({ part, layout }: { part: string | null; layout: GamepadLayout }) {
  const actions = useControlsStore((s) => s.doc.actions)
  const selected = useControlsUi((s) => s.selected)
  if (part) {
    const sources = PART_SOURCES[part] ?? [part]
    const users = actions.filter((a) =>
      (a.bindings as AnyBinding[]).some((b) => bindingSources(a.kind, b).some((s) => sources.includes(s))),
    )
    const name = part === 'LeftStick' || part === 'RightStick' ? describeSources(sources) : inputName(part, { layout })
    return (
      <p className="truncate text-xs">
        <span className="font-medium text-fg">{name}</span>
        <span className="text-fg-subtle"> · {users.length ? users.map((a) => a.label || a.id).join(', ') : 'Not used'}</span>
      </p>
    )
  }
  const action = selected ? actions.find((a) => a.id === selected) : undefined
  if (action) {
    const pads = (action.bindings as AnyBinding[]).filter((b) => bindingDevice(action.kind, b) === 'controller')
    return (
      <p className="truncate text-xs">
        <span className="font-medium text-fg">{action.label || action.id}</span>
        <span className="text-fg-subtle"> · {pads.length ? 'outlined above' : 'nothing on the controller yet'}</span>
      </p>
    )
  }
  return <p className="truncate text-xs text-fg-subtle">Point at a button to see what it does.</p>
}

export function ControllerCard() {
  const pads = useConnectedPads((s) => s.pads)
  const preview = useControlsUi((s) => s.previewLayout)
  const setPreview = useControlsUi((s) => s.setPreviewLayout)
  const setHover = useControlsUi((s) => s.setHover)
  const layout = useActiveLayout()
  const linked = useLinkedSources()
  const [part, setPart] = useState<string | null>(null)
  const pad = pads[0]

  const onHoverPart = useMemo(
    () => (next: string | null) => {
      setPart(next)
      setHover(next ? { type: 'input', sources: PART_SOURCES[next] ?? [next] } : null)
    },
    [setHover],
  )

  return (
    <Card
      title="Controller"
      aside={
        pad ? (
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-fg-muted" title={pad.name}>
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
            <span className="truncate">{pads.length > 1 ? `${pads.length} connected` : 'Connected'}</span>
          </span>
        ) : null
      }
    >
      {pad ? (
        <div className="mb-2 flex flex-col">
          <p className="truncate text-sm text-fg" title={pad.name}>
            {pad.name}
          </p>
          <p className="text-xs text-fg-subtle">
            {LAYOUT_NAMES[pad.layout]}
            {pads.length > 1 ? ` · and ${pads.length - 1} more` : ''}
          </p>
          {!pad.standard ? (
            <p className="mt-1 text-xs text-warning">This controller is not fully recognized: some buttons may be in other places.</p>
          ) : null}
        </div>
      ) : (
        <div className="mb-2.5 flex flex-col gap-2">
          <p className="text-xs text-fg-subtle">
            No controller found yet. Connect one and <span className="text-fg-muted">press any button</span>: controllers only show up
            after their first press.
          </p>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-fg-subtle">Show button names for</span>
            <SegmentedControl
              size="sm"
              fullWidth
              value={preview}
              onValueChange={(value) => setPreview(value as GamepadLayout)}
              options={LAYOUT_OPTIONS}
            />
          </div>
        </div>
      )}
      <div className="rounded-lg border border-line bg-app/60 px-3 pt-2 pb-1">
        <ControllerDiagram layout={layout} highlight={linked} onHoverPart={onHoverPart} />
      </div>
      <div className="mt-2 h-4">
        <PartCaption part={part} layout={layout} />
      </div>
    </Card>
  )
}

// --- keyboard & mouse ------------------------------------------------------------------

function MouseGlyph() {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    const left = svg.querySelector('[data-m="0"]')
    const middle = svg.querySelector('[data-m="1"]')
    const right = svg.querySelector('[data-m="2"]')
    const body = svg.querySelector('[data-m="body"]')
    const set = (el: Element | null, on: boolean) => {
      if (el && el.hasAttribute('data-on') !== on) on ? el.setAttribute('data-on', '') : el.removeAttribute('data-on')
    }
    return onLiveFrame(({ input }) => {
      set(left, input.down.has('Mouse0'))
      set(middle, input.down.has('Mouse1') || input.wheel !== 0)
      set(right, input.down.has('Mouse2'))
      set(body, input.mouseMoving)
    })
  }, [])
  const part = 'fill-raised stroke-fg-faint transition-colors duration-75 data-[on]:fill-accent data-[on]:stroke-accent-hover'
  return (
    <svg ref={ref} width={30} height={42} viewBox="0 0 30 42" aria-hidden className="shrink-0">
      <path data-m="body" d="M3 18h24v10a12 12 0 0 1-24 0z" className={cn(part, 'data-[on]:fill-accent-soft')} />
      <path data-m="0" d="M3 17V14A11 11 0 0 1 14.2 3V17z" className={part} />
      <path data-m="2" d="M27 17V14A11 11 0 0 0 15.8 3V17z" className={part} />
      <rect data-m="1" x={13} y={7} width={4} height={7} rx={2} className={part} />
    </svg>
  )
}

function HeldKeys() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    let previous: string | null = null
    return onLiveFrame(({ input }) => {
      const keys = [...input.down].filter((code) => !code.startsWith('Mouse'))
      const key = keys.join()
      if (key === previous) return
      previous = key
      element.replaceChildren(
        ...(keys.length
          ? keys.slice(0, 6).map((code) => {
              const kbd = document.createElement('kbd')
              kbd.className =
                'inline-flex h-5 items-center rounded-sm border border-accent-line bg-accent-soft px-1.5 font-sans text-xs text-fg'
              kbd.textContent = inputName(code, { platform })
              return kbd
            })
          : [Object.assign(document.createElement('span'), { className: 'text-xs text-fg-subtle', textContent: 'Press keys or click to try your controls.' })]),
      )
    })
  }, [])
  return <div ref={ref} aria-hidden className="flex min-h-5 min-w-0 flex-1 flex-wrap items-center gap-1" />
}

export function KeyboardMouseCard() {
  return (
    <Card title="Keyboard & mouse">
      <div className="flex items-center gap-3">
        <MouseGlyph />
        <HeldKeys />
      </div>
    </Card>
  )
}

// --- settings ------------------------------------------------------------------------

function Setting({ label, description, children, htmlFor }: { label: string; description?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-6 items-center gap-3">
        <label htmlFor={htmlFor} className="w-30 shrink-0 text-sm text-fg-muted">
          {label}
        </label>
        <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      </div>
      {description ? <p className="text-xs text-fg-subtle">{description}</p> : null}
    </div>
  )
}

function DeadzonePreview({ deadzone }: { deadzone: number }) {
  const dotRef = useRef<SVGCircleElement>(null)
  const deadzoneRef = useRef(deadzone)
  deadzoneRef.current = deadzone
  useEffect(
    () =>
      onFrame((pads) => {
        const dot = dotRef.current
        const pad = combinePads(pads)
        if (!dot) return
        const x = pad?.axes[0] ?? 0
        const y = pad?.axes[1] ?? 0
        dot.setAttribute('cx', (12 + x * 10).toFixed(2))
        dot.setAttribute('cy', (12 + y * 10).toFixed(2))
        const [ax, ay] = applyDeadzone(x, y, deadzoneRef.current)
        const inside = ax === 0 && ay === 0
        if (dot.hasAttribute('data-inside') !== inside) inside ? dot.setAttribute('data-inside', '') : dot.removeAttribute('data-inside')
      }),
    [],
  )
  return (
    <Tooltip content="Left stick position. Inside the shaded circle it counts as not moved.">
      <svg width={28} height={28} viewBox="0 0 24 24" className="shrink-0" role="img" aria-label="Dead zone preview">
        <circle cx={12} cy={12} r={10.5} fill="var(--color-app)" stroke="var(--color-line-strong)" />
        <circle cx={12} cy={12} r={Math.max(0.5, deadzone * 10)} fill="var(--color-accent-soft)" stroke="var(--color-accent-line)" strokeWidth={0.75} />
        <circle ref={dotRef} className="deadzone-dot" cx={12} cy={12} r={2} fill="var(--color-accent)" data-inside="" />
      </svg>
    </Tooltip>
  )
}

export function SettingsCard() {
  const settings = useControlsStore((s) => s.doc.settings)
  const pads = useConnectedPads((s) => s.pads)
  const rumble = pads.length > 0 && canRumble()
  const update = (patch: Partial<ControlSettings>, label: string) => {
    const doc = controlsStore.getState().doc
    controlsStore.getState().setDoc({ ...doc, settings: { ...doc.settings, ...patch } }, label)
  }
  return (
    <Card title="Settings">
      <div className="flex flex-col gap-3.5">
        <Setting label="Stick dead zone" description="Small stick movements are ignored, so worn sticks don't drift.">
          <Slider
            value={Math.round(settings.stickDeadzone * 100)}
            min={0}
            max={90}
            step={1}
            unit="%"
            withInput
            inputClassName="w-14"
            aria-label="Stick dead zone"
            className="flex-1"
            onChange={(value) => update({ stickDeadzone: Math.min(0.9, Math.max(0, value / 100)) }, 'Change stick dead zone')}
          />
          <DeadzonePreview deadzone={settings.stickDeadzone} />
        </Setting>
        <Setting label="Mouse sensitivity" description="How far the camera turns when the mouse moves.">
          <Slider
            value={settings.mouseSensitivity}
            min={0.1}
            max={5}
            step={0.05}
            precision={2}
            unit="×"
            withInput
            inputClassName="w-14"
            aria-label="Mouse sensitivity"
            className="flex-1"
            onChange={(value) => update({ mouseSensitivity: Math.min(20, Math.max(0.01, value)) }, 'Change mouse sensitivity')}
          />
        </Setting>
        <Setting label="Stick look speed" description="How fast a fully tilted stick turns the camera.">
          <Slider
            value={settings.stickLookSpeed}
            min={100}
            max={3000}
            step={50}
            precision={0}
            withInput
            inputClassName="w-14"
            aria-label="Stick look speed"
            className="flex-1"
            onChange={(value) => update({ stickLookSpeed: Math.min(10000, Math.max(1, value)) }, 'Change stick look speed')}
          />
        </Setting>
        <Setting label="Invert look" description="Push up to look down, like in a flight game.">
          <Switch
            checked={settings.invertLookY}
            aria-label="Invert look up/down"
            onCheckedChange={(invertLookY) => update({ invertLookY }, invertLookY ? 'Invert look' : 'Stop inverting look')}
          />
        </Setting>
        <Setting label="Vibration" description="Lets the game rumble the controller.">
          <Switch
            checked={settings.vibration}
            aria-label="Vibration"
            onCheckedChange={(vibration) => update({ vibration }, vibration ? 'Turn vibration on' : 'Turn vibration off')}
          />
          <Tooltip content={rumble ? 'Rumble the connected controller' : pads.length ? 'This controller does not report rumble support' : 'Connect a controller first'}>
            <span className="ml-auto">
              <Button
                size="sm"
                variant="ghost"
                icon={Vibrate}
                disabled={!rumble}
                onClick={() =>
                  void testRumble().then((ok) => {
                    if (!ok) toast.info('The controller did not rumble', { description: 'It may not support vibration in the editor.' })
                  })
                }
              >
                Test
              </Button>
            </span>
          </Tooltip>
        </Setting>
      </div>
    </Card>
  )
}
