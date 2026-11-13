import { describe, expect, it } from 'vitest'
import { DEFAULT_CONTROLS, GAMEPAD_BUTTONS, type GamepadButton } from '@shared/controls'
import {
  applyDeadzone,
  axisWithDeadzone,
  captureKey,
  captureMouseButton,
  capturePad,
  combinePads,
  padDisplayName,
  readActions,
  rebase,
  snapshotPad,
  type GamepadLike,
  type LiveInput,
  type PadSnapshot,
} from './input-model'

function pad(options: { pressed?: GamepadButton[]; values?: Partial<Record<GamepadButton, number>>; axes?: number[]; id?: string } = {}): GamepadLike {
  return {
    id: options.id ?? 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    index: 0,
    connected: true,
    mapping: 'standard',
    buttons: [...GAMEPAD_BUTTONS, 'Home'].map((code) => {
      const value = options.values?.[code as GamepadButton] ?? (options.pressed?.includes(code as GamepadButton) ? 1 : 0)
      return { pressed: value >= 0.5, value }
    }),
    axes: options.axes ?? [0, 0, 0, 0],
  }
}
const snap = (options?: Parameters<typeof pad>[0]): PadSnapshot => snapshotPad(pad(options))
const live = (partial: Partial<LiveInput>): LiveInput => ({ down: new Set(), pad: null, mouseMoving: false, wheel: 0, ...partial })

describe('controller snapshots', () => {
  it('reads names and families', () => {
    expect(padDisplayName('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('Xbox 360 Controller')
    expect(padDisplayName('054c-0ce6-DualSense Wireless Controller')).toBe('DualSense Wireless Controller')
    expect(padDisplayName('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('Wireless Controller')
    expect(padDisplayName('')).toBe('Controller')
    expect(snap().layout).toBe('xbox')
    expect(snap({ id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c)' }).layout).toBe('playstation')
    expect(snap({ id: 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)' }).layout).toBe('switch')
  })

  it('keeps analog trigger values and clamps axes', () => {
    const s = snapshotPad({ ...pad({ values: { GamepadRT: 0.42 } }), axes: [2, -0.5, Number.NaN] })
    expect(s.buttons[7]).toBe(0.42)
    expect(s.axes).toEqual([1, -0.5, 0, 0])
  })

  it('combines several controllers', () => {
    const combined = combinePads([snap({ pressed: ['GamepadA'], axes: [0.2, 0, 0, 0] }), snap({ axes: [-0.9, 0, 0, 0] })])!
    expect(combined.buttons[0]).toBe(1)
    expect(combined.axes[0]).toBe(-0.9)
    expect(combinePads([])).toBeNull()
  })
})

describe('capture rules', () => {
  it('takes keys and mouse buttons, Escape cancels, auto-repeat is ignored', () => {
    expect(captureKey({ code: 'Space', key: ' ' })).toEqual({ type: 'code', code: 'Space' })
    expect(captureKey({ code: 'Escape', key: 'Escape' })).toEqual({ type: 'cancel' })
    expect(captureKey({ code: 'KeyA', key: 'a', repeat: true })).toBeNull()
    expect(captureKey({ code: '', key: 'Unidentified' })).toBeNull()
    expect(captureMouseButton(2)).toEqual({ type: 'code', code: 'Mouse2' })
    expect(captureMouseButton(3)).toBeNull()
  })

  it('takes a newly pressed button, but not one held when listening began', () => {
    const base = snap({ pressed: ['GamepadB'] })
    expect(capturePad(base, snap({ pressed: ['GamepadB'] }))).toBeNull()
    expect(capturePad(base, snap({ pressed: ['GamepadB', 'GamepadY'] }))).toEqual({ type: 'code', code: 'GamepadY' })
    // B is let go, then pressed again: now it counts.
    const released = rebase(base, snap())
    expect(capturePad(released, snap({ pressed: ['GamepadB'] }))).toEqual({ type: 'code', code: 'GamepadB' })
  })

  it('does not disarm a trigger that is pulled slowly', () => {
    let base = snap()
    base = rebase(base, snap({ values: { GamepadRT: 0.4 } }))
    expect(capturePad(base, snap({ values: { GamepadRT: 0.7 } }))).toEqual({ type: 'code', code: 'GamepadRT' })
  })

  it('reads sticks and the D-pad only when asked', () => {
    const base = snap()
    const pushed = snap({ axes: [0.1, -0.8, 0, 0] })
    expect(capturePad(base, pushed)).toBeNull()
    expect(capturePad(base, pushed, { sticks: true })).toEqual({ type: 'stick', stick: 'left', axis: 'y' })
    expect(capturePad(base, snap({ axes: [0, 0, 0.9, 0.3] }), { sticks: true })).toEqual({ type: 'stick', stick: 'right', axis: 'x' })
    expect(capturePad(base, snap({ axes: [0.4, 0, 0, 0] }), { sticks: true })).toBeNull()
    expect(capturePad(base, snap({ pressed: ['GamepadLeft'] }))).toEqual({ type: 'code', code: 'GamepadLeft' })
    expect(capturePad(base, snap({ pressed: ['GamepadLeft'] }), { dpadAsWhole: true })).toEqual({ type: 'dpad' })
    // A stick resting off-center when listening began does not count.
    expect(capturePad(snap({ axes: [0.7, 0, 0, 0] }), snap({ axes: [0.9, 0, 0, 0] }), { sticks: true })).toBeNull()
  })
})

describe('live evaluation', () => {
  it('applies the dead zone radially and per axis', () => {
    expect(applyDeadzone(0.1, 0.1, 0.15)).toEqual([0, 0])
    const [x, y] = applyDeadzone(1, 0, 0.15)
    expect([x, y]).toEqual([1, 0])
    expect(applyDeadzone(0.575, 0, 0.15)[0]).toBeCloseTo(0.5)
    expect(axisWithDeadzone(-0.1, 0.15)).toBe(0)
    expect(axisWithDeadzone(-0.575, 0.15)).toBeCloseTo(-0.5)
  })

  it('lights up actions from keys, mouse and controllers', () => {
    const keys = readActions(DEFAULT_CONTROLS, live({ down: new Set(['Space', 'KeyD', 'Mouse0']) }))
    expect(keys.get('jump')?.active).toBe(true)
    expect(keys.get('primary')?.active).toBe(true)
    expect(keys.get('interact')?.active).toBe(false)
    expect(keys.get('move')).toEqual({ active: true, vector: [1, 0] })

    const both = readActions(DEFAULT_CONTROLS, live({ down: new Set(['KeyW', 'KeyD']) })).get('move')!
    expect(Math.hypot(...both.vector!)).toBeCloseTo(1)

    const padInput = readActions(DEFAULT_CONTROLS, live({ pad: snap({ pressed: ['GamepadA'], values: { GamepadRT: 0.3 }, axes: [0, -1, 0.05, 0] }) }))
    expect(padInput.get('jump')?.active).toBe(true)
    expect(padInput.get('primary')?.active).toBe(false)
    expect(padInput.get('move')?.vector?.[1]).toBeCloseTo(1)
    expect(padInput.get('look')?.active).toBe(false)

    expect(readActions(DEFAULT_CONTROLS, live({ mouseMoving: true })).get('look')?.active).toBe(true)
  })

  it('reads amounts from triggers, axes and the wheel', () => {
    const doc = {
      ...DEFAULT_CONTROLS,
      actions: [
        { kind: 'amount' as const, id: 'throttle', label: 'Throttle', description: '', bindings: [{ type: 'keys' as const, positive: 'GamepadRT', negative: 'GamepadLT' }] },
        { kind: 'amount' as const, id: 'zoom', label: 'Zoom', description: '', bindings: [{ type: 'wheel' as const }] },
        { kind: 'amount' as const, id: 'lean', label: 'Lean', description: '', bindings: [{ type: 'stick' as const, stick: 'left' as const, axis: 'y' as const }] },
      ],
    }
    const readings = readActions(doc, live({ pad: snap({ values: { GamepadRT: 0.8, GamepadLT: 0.2 }, axes: [0, -0.575, 0, 0] }), wheel: -1 }))
    expect(readings.get('throttle')?.amount).toBeCloseTo(0.6)
    expect(readings.get('zoom')).toEqual({ active: true, amount: -1 })
    expect(readings.get('lean')?.amount).toBeCloseTo(0.5)
  })
})
