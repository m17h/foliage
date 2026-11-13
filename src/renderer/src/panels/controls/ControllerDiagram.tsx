/**
 * A clean vector drawing of a controller whose buttons, triggers and
 * sticks follow the connected controller live, labelled for its family
 * (Xbox, PlayStation, Switch). Parts linked to the hovered or selected
 * action are outlined; hovering a part reports the inputs it stands for.
 *
 * Live state is written straight into the SVG every frame (attributes and
 * transforms), never through React state.
 */
import { memo, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { GAMEPAD_BUTTONS, gamepadButtonLabel, type GamepadButton, type GamepadLayout } from '@shared/controls'
import { onFrame } from './gamepad'
import { combinePads, PRESS_THRESHOLD } from './input-model'

/** Diagram parts and the physical inputs (`bindingSources`) each stands for. */
export const PART_SOURCES: Record<string, readonly string[]> = {
  ...Object.fromEntries(GAMEPAD_BUTTONS.map((code) => [code, [code]])),
  LeftStick: ['LeftStickX', 'LeftStickY'],
  RightStick: ['RightStickX', 'RightStickY'],
}

const BODY =
  'M122 72C150 64 176 70 200 70C224 70 250 64 278 72C318 80 344 94 358 132C374 180 384 226 360 250C340 270 306 264 294 240' +
  'C284 220 270 204 250 202L150 202C130 204 116 220 106 240C94 264 60 270 40 250C16 226 26 180 42 132C56 94 82 80 122 72Z'

interface Layout {
  leftStick: [number, number]
  rightStick: [number, number]
  dpad: [number, number]
  face: [number, number]
  menus: number
}

const LAYOUTS: Record<GamepadLayout, Layout> = {
  xbox: { leftStick: [120, 120], dpad: [160, 168], rightStick: [240, 168], face: [282, 120], menus: 120 },
  switch: { leftStick: [120, 120], dpad: [160, 168], rightStick: [240, 168], face: [282, 120], menus: 112 },
  playstation: { leftStick: [160, 168], dpad: [118, 120], rightStick: [240, 168], face: [282, 120], menus: 104 },
}

const STICK_TRAVEL = 9

function Part({
  part,
  label,
  highlighted,
  onHover,
  children,
}: {
  part: string
  label: string
  highlighted: boolean
  onHover: (part: string | null) => void
  children: ReactNode
}) {
  return (
    <g
      className="pad-part"
      data-part={part}
      data-hl={highlighted ? '' : undefined}
      onPointerEnter={() => onHover(part)}
      onPointerLeave={() => onHover(null)}
    >
      <title>{label}</title>
      {children}
    </g>
  )
}

/** PlayStation face-button symbols, drawn (no fonts, no logos). */
function FaceGlyph({ code, x, y }: { code: GamepadButton; x: number; y: number }) {
  switch (code) {
    case 'GamepadA':
      return <path className="pad-glyph" d={`M${x - 4} ${y - 4}L${x + 4} ${y + 4}M${x + 4} ${y - 4}L${x - 4} ${y + 4}`} />
    case 'GamepadB':
      return <circle className="pad-glyph" cx={x} cy={y} r={4.5} />
    case 'GamepadX':
      return <rect className="pad-glyph" x={x - 4} y={y - 4} width={8} height={8} rx={0.5} />
    default:
      return <path className="pad-glyph" d={`M${x} ${y - 5}L${x + 5} ${y + 3.5}L${x - 5} ${y + 3.5}Z`} />
  }
}

export interface ControllerDiagramProps {
  layout: GamepadLayout
  /** Physical inputs to outline (see `bindingSources`). */
  highlight: ReadonlySet<string>
  /** Hovered part (a `GamepadButton` code, "LeftStick" or "RightStick"), or null. */
  onHoverPart: (part: string | null) => void
  /** Follow connected controllers live (off in static previews). */
  live?: boolean
  className?: string
}

export const ControllerDiagram = memo(function ControllerDiagram({
  layout,
  highlight,
  onHoverPart,
  live = true,
  className,
}: ControllerDiagramProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const geo = LAYOUTS[layout]
  const label = (code: GamepadButton) => gamepadButtonLabel(code, layout)
  const lit = (part: string) => (PART_SOURCES[part] ?? [part]).some((source) => highlight.has(source))

  useEffect(() => {
    const svg = svgRef.current
    if (!svg || !live) return
    const parts = new Map<string, SVGGElement>()
    for (const element of svg.querySelectorAll<SVGGElement>('[data-part]')) parts.set(element.dataset.part!, element)
    const caps = { left: svg.querySelector<SVGGElement>('[data-cap="left"]'), right: svg.querySelector<SVGGElement>('[data-cap="right"]') }
    const trails = { left: svg.querySelector<SVGLineElement>('[data-trail="left"]'), right: svg.querySelector<SVGLineElement>('[data-trail="right"]') }
    const fills = { GamepadLT: svg.querySelector<SVGRectElement>('[data-fill="GamepadLT"]'), GamepadRT: svg.querySelector<SVGRectElement>('[data-fill="GamepadRT"]') }
    const toggle = (element: Element | null | undefined, name: string, on: boolean) => {
      if (!element) return
      if (element.hasAttribute(name) !== on) on ? element.setAttribute(name, '') : element.removeAttribute(name)
    }
    let previous = ''
    return onFrame((pads) => {
      const pad = combinePads(pads)
      const buttons = pad?.buttons ?? []
      const axes = pad?.axes ?? [0, 0, 0, 0]
      const key = buttons.map((v) => v.toFixed(2)).join() + axes.map((v) => v.toFixed(2)).join()
      if (key === previous) return
      previous = key
      GAMEPAD_BUTTONS.forEach((code, i) => {
        const value = buttons[i] ?? 0
        if (code === 'GamepadLS' || code === 'GamepadRS') return
        toggle(parts.get(code), 'data-on', value >= PRESS_THRESHOLD)
      })
      for (const code of ['GamepadLT', 'GamepadRT'] as const) {
        const value = buttons[GAMEPAD_BUTTONS.indexOf(code)] ?? 0
        fills[code]?.style.setProperty('transform', `scaleY(${value.toFixed(3)})`)
      }
      for (const [side, offset, click] of [
        ['left', 0, 'GamepadLS'],
        ['right', 2, 'GamepadRS'],
      ] as const) {
        const x = axes[offset] ?? 0
        const y = axes[offset + 1] ?? 0
        caps[side]?.setAttribute('transform', `translate(${(x * STICK_TRAVEL).toFixed(2)} ${(y * STICK_TRAVEL).toFixed(2)})`)
        const [cx, cy] = side === 'left' ? geo.leftStick : geo.rightStick
        trails[side]?.setAttribute('x2', String(cx + x * STICK_TRAVEL))
        trails[side]?.setAttribute('y2', String(cy + y * STICK_TRAVEL))
        const group = parts.get(side === 'left' ? 'LeftStick' : 'RightStick')
        toggle(group, 'data-moved', Math.hypot(x, y) > 0.2)
        toggle(group, 'data-on', (buttons[GAMEPAD_BUTTONS.indexOf(click)] ?? 0) >= PRESS_THRESHOLD)
      }
    })
  }, [live, geo])

  const stick = (side: 'left' | 'right') => {
    const [cx, cy] = side === 'left' ? geo.leftStick : geo.rightStick
    const part = side === 'left' ? 'LeftStick' : 'RightStick'
    const click: GamepadButton = side === 'left' ? 'GamepadLS' : 'GamepadRS'
    return (
      <Part part={part} label={`${side === 'left' ? 'Left' : 'Right'} stick (press: ${label(click)})`} highlighted={lit(part) || lit(click)} onHover={onHoverPart}>
        <circle className="pad-shape pad-stick-base" cx={cx} cy={cy} r={24} style={{ fill: 'var(--color-panel)' }} />
        <line className="pad-stick-trail" data-trail={side} x1={cx} y1={cy} x2={cx} y2={cy} />
        <g data-cap={side}>
          <circle className="pad-shape pad-stick-cap" cx={cx} cy={cy} r={16.5} />
          <circle cx={cx} cy={cy} r={11} fill="none" stroke="var(--color-line-strong)" strokeWidth={1} pointerEvents="none" />
        </g>
      </Part>
    )
  }

  const face = () => {
    const [fx, fy] = geo.face
    const spots: [GamepadButton, number, number][] = [
      ['GamepadY', fx, fy - 22],
      ['GamepadA', fx, fy + 22],
      ['GamepadX', fx - 22, fy],
      ['GamepadB', fx + 22, fy],
    ]
    return spots.map(([code, x, y]) => (
      <Part key={code} part={code} label={label(code)} highlighted={lit(code)} onHover={onHoverPart}>
        <circle className="pad-shape" cx={x} cy={y} r={11} />
        {layout === 'playstation' ? (
          <FaceGlyph code={code} x={x} y={y} />
        ) : (
          <text className="pad-label" x={x} y={y + 4} textAnchor="middle" fontSize={11}>
            {label(code)}
          </text>
        )}
      </Part>
    ))
  }

  const dpad = () => {
    const [dx, dy] = geo.dpad
    const arms: [GamepadButton, string][] = [
      ['GamepadUp', `M${dx - 7} ${dy - 7}V${dy - 19}A2 2 0 0 1 ${dx - 5} ${dy - 21}H${dx + 5}A2 2 0 0 1 ${dx + 7} ${dy - 19}V${dy - 7}L${dx} ${dy}Z`],
      ['GamepadDown', `M${dx - 7} ${dy + 7}V${dy + 19}A2 2 0 0 0 ${dx - 5} ${dy + 21}H${dx + 5}A2 2 0 0 0 ${dx + 7} ${dy + 19}V${dy + 7}L${dx} ${dy}Z`],
      ['GamepadLeft', `M${dx - 7} ${dy - 7}H${dx - 19}A2 2 0 0 0 ${dx - 21} ${dy - 5}V${dy + 5}A2 2 0 0 0 ${dx - 19} ${dy + 7}H${dx - 7}L${dx} ${dy}Z`],
      ['GamepadRight', `M${dx + 7} ${dy - 7}H${dx + 19}A2 2 0 0 1 ${dx + 21} ${dy - 5}V${dy + 5}A2 2 0 0 1 ${dx + 19} ${dy + 7}H${dx + 7}L${dx} ${dy}Z`],
    ]
    return (
      <>
        <circle cx={dx} cy={dy} r={26} fill="var(--color-panel)" stroke="var(--color-line)" />
        {arms.map(([code, d]) => (
          <Part key={code} part={code} label={label(code)} highlighted={lit(code)} onHover={onHoverPart}>
            <path className="pad-shape" d={d} strokeLinejoin="round" />
          </Part>
        ))}
      </>
    )
  }

  const shoulder = (side: 'left' | 'right') => {
    const mirror = (x: number) => (side === 'left' ? x : 400 - x)
    const bumper: GamepadButton = side === 'left' ? 'GamepadLB' : 'GamepadRB'
    const trigger: GamepadButton = side === 'left' ? 'GamepadLT' : 'GamepadRT'
    const rotate = side === 'left' ? -7 : 7
    const bx = mirror(side === 'left' ? 86 : 150)
    const tx = mirror(side === 'left' ? 96 : 142)
    const clip = `pad-clip-${trigger}`
    return (
      <>
        <Part part={trigger} label={`${label(trigger)} (trigger)`} highlighted={lit(trigger)} onHover={onHoverPart}>
          <g transform={`rotate(${rotate} ${mirror(119)} 36)`}>
            <clipPath id={clip}>
              <rect x={tx} y={18} width={46} height={26} rx={9} />
            </clipPath>
            <rect className="pad-shape" x={tx} y={18} width={46} height={26} rx={9} />
            <rect
              className="pad-fill"
              data-fill={trigger}
              clipPath={`url(#${clip})`}
              x={tx}
              y={18}
              width={46}
              height={26}
              style={{ transformBox: 'fill-box', transformOrigin: 'bottom', transform: 'scaleY(0)' }}
            />
            <text className="pad-label" x={mirror(119)} y={35} textAnchor="middle" fontSize={10}>
              {label(trigger)}
            </text>
          </g>
        </Part>
        <Part part={bumper} label={`${label(bumper)} (bumper)`} highlighted={lit(bumper)} onHover={onHoverPart}>
          <g transform={`rotate(${rotate} ${mirror(118)} 58)`}>
            <rect className="pad-shape" x={bx} y={51} width={64} height={13} rx={6.5} />
            <text className="pad-label" x={mirror(118)} y={61} textAnchor="middle" fontSize={9}>
              {label(bumper)}
            </text>
          </g>
        </Part>
      </>
    )
  }

  const menuButton = (code: 'GamepadBack' | 'GamepadStart', x: number) => (
    <Part part={code} label={label(code)} highlighted={lit(code)} onHover={onHoverPart}>
      <rect className="pad-shape" x={x - 9} y={geo.menus - 5} width={18} height={10} rx={5} />
    </Part>
  )

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 400 274"
      className={`pad-diagram block h-auto w-full select-none ${className ?? ''}`}
      role="img"
      aria-label={`Controller diagram (${layout === 'playstation' ? 'PlayStation' : layout === 'switch' ? 'Switch' : 'Xbox'} button names)`}
    >
      {shoulder('left')}
      {shoulder('right')}
      <path d={BODY} fill="var(--pad-body)" stroke="var(--color-line-strong)" strokeWidth={1.25} />
      {layout === 'playstation' ? (
        <rect x={164} y={82} width={72} height={40} rx={6} fill="var(--color-panel)" stroke="var(--color-line)" />
      ) : null}
      {stick('left')}
      {stick('right')}
      {dpad()}
      {face()}
      {menuButton('GamepadBack', layout === 'playstation' ? 152 : 176)}
      {menuButton('GamepadStart', layout === 'playstation' ? 248 : 224)}
    </svg>
  )
})
