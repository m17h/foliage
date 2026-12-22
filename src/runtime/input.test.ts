/**
 * Input actions: binding evaluation, dead zones, combination rules, controls
 * swaps while held, controllers (several, switching, prompts, rumble),
 * synthetic actions, warnings, and loading controls.json.
 */
import { Vector2 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONTROLS, validateControls, type Action, type ControlsDoc } from '@shared/controls'
import { defineBehavior } from './behaviors'
import { applyDeadzone } from './bindings'
import { loadControls } from './controls'
import { InputState, type GamepadLike } from './input'

/** Controls with the defaults' settings plus the given actions (inputs to the schema). */
function controls(actions: unknown[], settings: Record<string, unknown> = {}): ControlsDoc {
  const result = validateControls({ settings, actions })
  if (!result.ok) throw new Error(result.error)
  return result.doc
}

function stateWith(actions: unknown[], settings: Record<string, unknown> = {}) {
  const input = new InputState()
  const warnings: string[] = []
  input.warn = (message) => warnings.push(message)
  input.setControls(controls(actions, settings))
  return { input, warnings }
}

function defaults() {
  const input = new InputState()
  const warnings: string[] = []
  input.warn = (message) => warnings.push(message)
  return { input, warnings }
}

/** A standard-mapping controller with every button up and sticks centered. */
function fakePad(id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index = 0) {
  const pad = {
    id,
    index,
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    vibrationActuator: { playEffect: vi.fn(() => Promise.resolve('complete')) },
  }
  const press = (i: number, value = 1) => {
    pad.buttons[i] = { pressed: value > 0.1, value }
  }
  return { pad: pad as GamepadLike & typeof pad, press }
}

/** One frame: begin, read in "update", end. */
function frame(input: InputState, read: () => void = () => {}, dt = 1 / 60) {
  input.beginFrame(dt)
  read()
  input.endFrame()
}

describe('dead zone', () => {
  it('is radial, rescaled so there is no jump at the edge, and keeps the direction', () => {
    const v = new Vector2()
    expect(applyDeadzone(0.14, 0, v, 0.15).length()).toBe(0)
    expect(applyDeadzone(0.1, 0.1, v, 0.15).length()).toBe(0) // 0.141 < 0.15
    expect(applyDeadzone(0.1501, 0, v, 0.15).length()).toBeLessThan(0.001) // continuous at the edge
    expect(applyDeadzone(0.575, 0, v, 0.15).x).toBeCloseTo(0.5) // halfway between the zone and the rim
    expect(applyDeadzone(1, 0, v, 0.15).x).toBeCloseTo(1)
    expect(applyDeadzone(1, 1, v, 0.15).length()).toBeCloseTo(1) // corners are clamped to 1
    applyDeadzone(0.6, 0.3, v, 0.15)
    expect(Math.atan2(v.y, v.x)).toBeCloseTo(Math.atan2(0.3, 0.6))
  })

  it('follows the stickDeadzone setting, live', () => {
    const { input } = defaults()
    const { pad } = fakePad()
    pad.axes[0] = 0.3
    input.updateGamepads([pad])
    frame(input, () => expect(input.move.x).toBeCloseTo((0.3 - 0.15) / 0.85))
    input.setControls({ ...DEFAULT_CONTROLS, settings: { ...DEFAULT_CONTROLS.settings, stickDeadzone: 0.4 } })
    input.updateGamepads([pad])
    frame(input, () => expect(input.move.x).toBe(0))
  })
})

describe('button actions', () => {
  it('are held while any binding is held, from keys, mouse, controller and synthetic codes', () => {
    const { input } = defaults()
    frame(input, () => expect(input.down('jump')).toBe(false))
    input.setReal('Space', true)
    frame(input, () => expect([input.down('jump'), input.pressed('jump')]).toEqual([true, true]))
    // A second binding going down while the first is held is not a new press.
    const { pad, press } = fakePad()
    press(0)
    input.updateGamepads([pad])
    frame(input, () => expect([input.down('jump'), input.pressed('jump')]).toEqual([true, false]))
    input.setReal('Space', false)
    frame(input, () => expect([input.down('jump'), input.released('jump')]).toEqual([true, false]))
    press(0, 0)
    input.updateGamepads([pad])
    frame(input, () => expect([input.down('jump'), input.released('jump')]).toEqual([false, true]))
    input.setReal('Mouse0', true)
    frame(input, () => expect(input.pressed('primary')).toBe(true))
    input.applySynthetic([{ kind: 'key', code: 'KeyE', down: true }])
    frame(input, () => expect(input.down('interact')).toBe(true))
  })

  it('still accept raw codes', () => {
    const { input, warnings } = defaults()
    input.setReal('KeyQ', true)
    frame(input, () => expect([input.down('KeyQ'), input.pressed('KeyQ')]).toEqual([true, true]))
    expect(warnings).toEqual([])
  })

  it('take the names people write for keys and buttons, and say so when there is none', () => {
    const { input, warnings } = defaults()
    input.setReal('Mouse0', true)
    input.setReal('KeyE', true)
    frame(input, () => expect([input.pressed('MouseLeft'), input.down('e'), input.down('MouseWrong')]).toEqual([true, true, false]))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('no key or button is called that')
  })

  it('count analog triggers as pressed past a threshold, with hysteresis, and give partial amounts', () => {
    const { input } = stateWith([
      { kind: 'button', id: 'fire', bindings: ['GamepadRT'] },
      { kind: 'amount', id: 'throttle', bindings: [{ type: 'keys', positive: 'GamepadRT', negative: 'GamepadLT' }] },
    ])
    const { pad, press } = fakePad()
    const at = (rt: number, lt = 0) => {
      press(7, rt)
      press(6, lt)
      input.updateGamepads([pad])
      let result: [boolean, number] = [false, 0]
      frame(input, () => (result = [input.down('fire'), input.amount('throttle')]))
      return result
    }
    expect(at(0.3)).toEqual([false, 0.3])
    expect(at(0.55)).toEqual([true, 0.55])
    expect(at(0.45)[0]).toBe(true) // stays pressed until below the release threshold
    expect(at(0.35)[0]).toBe(false)
    expect(at(0.2, 0.7)[1]).toBeCloseTo(-0.5)
    expect(input.amount('GamepadRT')).toBeCloseTo(0.2) // raw code: analog value
  })
})

describe('direction actions', () => {
  it('combine keys, sticks and the D-pad, clamped to length 1', () => {
    const { input } = defaults()
    input.setReal('KeyW', true)
    input.setReal('KeyD', true)
    frame(input, () => {
      expect(input.move.x).toBeCloseTo(Math.SQRT1_2)
      expect(input.move.y).toBeCloseTo(Math.SQRT1_2)
    })
    // Two bindings pushing the same way do not exceed 1.
    input.setReal('KeyD', false)
    input.setReal('ArrowUp', true)
    frame(input, () => expect(input.move.toArray()).toEqual([0, 1]))
    input.setReal('KeyW', false)
    input.setReal('ArrowUp', false)
    // Stick: up is negative in the browser, positive (forward) here.
    const { pad, press } = fakePad()
    pad.axes[0] = 0.5
    pad.axes[1] = -0.5
    input.updateGamepads([pad])
    frame(input, () => {
      expect(input.move.x).toBeGreaterThan(0.4)
      expect(input.move.y).toBeGreaterThan(0.4)
      expect(input.move.length()).toBeLessThanOrEqual(1)
    })
    pad.axes[0] = 0
    pad.axes[1] = 0
    press(15) // D-pad right
    press(13) // D-pad down
    input.updateGamepads([pad])
    frame(input, () => {
      expect(input.move.x).toBeCloseTo(Math.SQRT1_2)
      expect(input.move.y).toBeCloseTo(-Math.SQRT1_2)
    })
  })

  it('with a mouse binding are screen pixels (y down): mouse × sensitivity plus sticks at stickLookSpeed, not clamped', () => {
    const { input } = stateWith([{ kind: 'direction', id: 'look', bindings: [{ type: 'mouse' }, { type: 'stick', stick: 'right' }] }], {
      mouseSensitivity: 2,
      stickLookSpeed: 600,
    })
    input.pointerLocked = true
    input.mouseMove(30, 10) // right and down
    frame(input, () => expect(input.look.toArray()).toEqual([60, 20]))
    const { pad: up } = fakePad()
    up.axes[3] = -1 // right stick up looks up, like moving the mouse up
    input.updateGamepads([up])
    frame(input, () => expect(input.look.y).toBeCloseTo(-600 * 0.5), 0.5)
    const { pad } = fakePad()
    pad.axes[2] = 1
    input.updateGamepads([pad])
    frame(input, () => expect(input.look.x).toBeCloseTo(600 * 0.5), 0.5)
    input.mouseMove(100, 0)
    frame(input, () => expect(input.look.x).toBeCloseTo(200 + 600 * 0.1), 0.1)
  })

  it('flip up/down for look-style directions when invertLookY is on', () => {
    const { input } = stateWith(
      [
        { kind: 'direction', id: 'look', bindings: [{ type: 'mouse' }, { type: 'stick', stick: 'right' }] },
        { kind: 'direction', id: 'move', bindings: [{ type: 'keys', up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' }] },
      ],
      { invertLookY: true },
    )
    input.pointerLocked = true
    input.mouseMove(0, -10) // mouse up
    input.setReal('KeyW', true)
    frame(input, () => {
      expect(input.look.y).toBe(10) // normally -10
      expect(input.move.y).toBe(1) // no mouse binding: not inverted
    })
    const { pad } = fakePad()
    pad.axes[3] = -1 // right stick up
    input.updateGamepads([pad])
    frame(input, () => expect(input.look.y).toBeCloseTo(900 / 60), 1 / 60)
  })

  it('ignore mouse movement unless the pointer is locked; synthetic look always counts', () => {
    const { input } = defaults()
    input.mouseMove(50, 0)
    frame(input, () => expect(input.look.x).toBe(0))
    input.applySynthetic([{ kind: 'look', dx: 50, dy: 20 }])
    frame(input, () => expect(input.look.toArray()).toEqual([50, 20]))
  })
})

describe('amount actions', () => {
  it('read keys (one or two sides), stick axes and the wheel', () => {
    const { input } = stateWith([
      { kind: 'amount', id: 'throttle', bindings: [{ type: 'keys', positive: 'KeyW', negative: 'KeyS' }, { type: 'stick', stick: 'left', axis: 'y' }] },
      { kind: 'amount', id: 'brake', bindings: [{ type: 'keys', positive: 'Space' }] },
      { kind: 'amount', id: 'zoom', bindings: [{ type: 'wheel' }, { type: 'keys', positive: 'Equal', negative: 'Minus' }] },
    ])
    input.setReal('KeyS', true)
    input.setReal('Space', true)
    frame(input, () => expect([input.amount('throttle'), input.amount('brake')]).toEqual([-1, 1]))
    input.setReal('KeyS', false)
    const { pad } = fakePad()
    pad.axes[1] = -1 // stick up
    input.updateGamepads([pad])
    input.setReal('KeyW', true)
    frame(input, () => expect(input.amount('throttle')).toBe(1)) // clamped
    input.addWheel(-200) // two notches up
    input.setReal('Equal', true)
    frame(input, () => expect(input.amount('zoom')).toBeCloseTo(3)) // keys 1 + wheel 2, wheel not clamped
    frame(input, () => expect(input.amount('zoom')).toBe(1))
  })
})

describe('edges in fixed steps', () => {
  it('reports an action tap between frames once to fixed steps and once to frame code', () => {
    const { input } = defaults()
    input.setReal('Space', true)
    input.setReal('Space', false)
    input.beginFrame(1 / 240)
    // Two fixed steps in this frame: only the first sees the tap.
    const fixed: boolean[] = []
    for (let i = 0; i < 2; i++) {
      input.beginFixedStep()
      fixed.push(input.pressed('jump') && input.released('jump'))
      input.endFixedStep()
    }
    expect(fixed).toEqual([true, false])
    expect(input.pressed('jump')).toBe(true)
    expect(input.down('jump')).toBe(false)
    input.endFrame()
    expect(input.pressed('jump')).toBe(false)
  })

  it('accumulates look pixels until a fixed step consumes them', () => {
    const { input } = defaults()
    const { pad } = fakePad()
    pad.axes[2] = 1
    input.updateGamepads([pad])
    for (let i = 0; i < 4; i++) frame(input, () => {}, 1 / 240)
    input.beginFrame(1 / 240)
    input.beginFixedStep()
    expect(input.look.x).toBeCloseTo((900 * 5) / 240)
    input.endFixedStep()
    expect(input.look.x).toBeCloseTo(900 / 240)
    input.endFrame()
  })
})

describe('controls swaps', () => {
  it('releases actions whose new bindings are not held and presses ones that are, so nothing sticks', () => {
    const { input } = defaults()
    input.setReal('Space', true)
    input.setReal('KeyJ', true)
    frame(input, () => expect(input.down('jump')).toBe(true))
    const rebound = controls([{ kind: 'button', id: 'jump', bindings: ['KeyJ'] }, { kind: 'button', id: 'crouch', bindings: ['Space'] }])
    input.setControls(rebound)
    frame(input, () => {
      expect(input.down('jump')).toBe(true) // KeyJ is held
      expect(input.pressed('crouch')).toBe(true) // Space now means crouch
    })
    input.setControls(controls([{ kind: 'button', id: 'jump', bindings: ['KeyK'] }]))
    frame(input, () => expect([input.down('jump'), input.released('jump')]).toEqual([false, true]))
    // Releasing keys after the swap leaves nothing held.
    input.setReal('Space', false)
    input.setReal('KeyJ', false)
    input.setControls(DEFAULT_CONTROLS)
    frame(input, () => expect(input.down('jump')).toBe(false))
  })

  it('keeps the same direction vectors, so code holding input.move keeps working', () => {
    const { input } = defaults()
    frame(input)
    const move = input.move
    input.setControls(controls([{ kind: 'direction', id: 'move', bindings: [{ type: 'keys', up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL' }] }]))
    input.setReal('KeyI', true)
    frame(input)
    expect(move.y).toBe(1)
    expect(input.move).toBe(move)
  })

  it('drops actions that no longer exist and warns when they are read', () => {
    const { input, warnings } = defaults()
    input.setReal('KeyE', true)
    frame(input)
    input.setControls(controls([{ kind: 'button', id: 'jump', bindings: ['Space'] }]))
    frame(input, () => expect(input.down('interact')).toBe(false))
    expect(warnings[0]).toContain('no input action named "interact"')
    expect(warnings[0]).toContain('The project\'s actions are: jump')
  })

  it('applies validated controls from the editor and rejects invalid ones', () => {
    const { input } = defaults()
    expect(input.setControlsFrom({ actions: [{ kind: 'button', id: 'Jump' }] })).toMatch(/camelCase/)
    expect(input.controlsDoc).toBe(DEFAULT_CONTROLS)
    expect(input.setControlsFrom({ actions: [{ kind: 'button', id: 'dash', bindings: ['KeyQ'] }] })).toBeNull()
    input.setReal('KeyQ', true)
    frame(input, () => expect(input.pressed('dash')).toBe(true))
  })
})

describe('warnings', () => {
  it('warn once about unknown actions, wrong kinds and key-like mistakes, without throwing', () => {
    const { input, warnings } = defaults()
    for (let i = 0; i < 3; i++) {
      frame(input, () => {
        expect(input.pressed('jmup')).toBe(false)
        expect(input.direction('jump').length()).toBe(0)
        expect(input.down('move')).toBe(false)
        expect(input.down('space')).toBe(false)
        expect(input.direction('KeyW').length()).toBe(0)
        expect(input.amount('nope')).toBe(0)
      })
    }
    expect(warnings).toHaveLength(6)
    expect(warnings[0]).toMatch(/no input action named "jmup".*move, look, jump, sprint, interact, primary, secondary, crouch, dodge, pause/)
    expect(warnings[1]).toContain('"jump" is a button action; read it with input.down / input.pressed / input.released("jump")')
    expect(warnings[2]).toContain('"move" is a direction action; read it with input.direction("move")')
    expect(warnings[3]).toContain('Raw key codes start with a capital letter, like "Space"')
    expect(warnings[4]).toContain('is a key code')
  })

  it('warn when the project has no move action but input.move is read', () => {
    const { input, warnings } = stateWith([{ kind: 'button', id: 'jump', bindings: ['Space'] }])
    frame(input, () => expect(input.move.length()).toBe(0))
    expect(warnings[0]).toContain('input.direction("move")')
  })
})

describe('controllers', () => {
  it('follow the most recently used controller, and handle connect and disconnect', () => {
    const { input } = defaults()
    const xbox = fakePad(undefined, 0)
    const ps = fakePad('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 1)
    input.updateGamepads([xbox.pad, null])
    expect(input.gamepad).toBe(xbox.pad)
    expect(input.device).toBe('keyboard') // connected but not used yet
    // The second controller connects and its player presses a button.
    ps.press(0)
    input.updateGamepads([xbox.pad, ps.pad])
    frame(input, () => expect(input.pressed('jump')).toBe(true))
    expect(input.gamepad).toBe(ps.pad)
    expect(input.device).toBe('gamepad')
    expect(input.gamepadLayout).toBe('playstation')
    // Switching to the first one releases the second one's buttons.
    xbox.pad.axes[0] = 0.9
    input.updateGamepads([xbox.pad, ps.pad])
    frame(input, () => {
      expect(input.released('jump')).toBe(true)
      expect(input.move.x).toBeGreaterThan(0.8)
    })
    expect(input.gamepadLayout).toBe('xbox')
    // Small drift on the idle controller does not steal control.
    ps.press(0, 0)
    ps.pad.axes[0] = 0.2
    input.updateGamepads([xbox.pad, ps.pad])
    expect(input.gamepad).toBe(xbox.pad)
    // Unplugging the controller in use falls back to the other one; unplugging all goes back to the keyboard.
    input.updateGamepads([null, ps.pad])
    frame(input, () => expect(input.move.x).toBeCloseTo((0.2 - 0.15) / 0.85))
    expect(input.gamepad).toBe(ps.pad)
    input.updateGamepads([])
    frame(input, () => expect(input.move.x).toBe(0))
    expect([input.gamepad, input.device, input.gamepadLayout]).toEqual([null, 'keyboard', null])
  })

  it('switch the device back to the keyboard on key presses, clicks, wheel and real mouse movement', () => {
    const { input } = defaults()
    const { pad, press } = fakePad()
    const usePad = () => {
      press(1)
      input.updateGamepads([pad])
      press(1, 0)
      input.updateGamepads([pad])
      expect(input.device).toBe('gamepad')
    }
    usePad()
    input.setReal('KeyW', true)
    expect(input.device).toBe('keyboard')
    usePad()
    input.pointerLocked = true
    input.mouseMove(1, 1) // a nudge of the desk is not a switch
    expect(input.device).toBe('gamepad')
    input.mouseMove(12, 0)
    expect(input.device).toBe('keyboard')
    usePad()
    input.addWheel(100)
    expect(input.device).toBe('keyboard')
  })

  it('rumble the controller in use, respecting the vibration setting, and never throw', () => {
    const { input } = defaults()
    const { pad, press } = fakePad()
    input.vibrate() // no controller: nothing happens
    press(0)
    input.updateGamepads([pad])
    input.vibrate(0.8, 0.3)
    expect(pad.vibrationActuator.playEffect).toHaveBeenCalledWith('dual-rumble', { startDelay: 0, duration: 300, strongMagnitude: 0.8, weakMagnitude: 0.8 })
    input.vibrate(5, 99)
    expect(pad.vibrationActuator.playEffect).toHaveBeenLastCalledWith('dual-rumble', expect.objectContaining({ duration: 5000, strongMagnitude: 1 }))
    const calls = pad.vibrationActuator.playEffect.mock.calls.length
    input.setControls({ ...DEFAULT_CONTROLS, settings: { ...DEFAULT_CONTROLS.settings, vibration: false } })
    input.vibrate()
    expect(pad.vibrationActuator.playEffect.mock.calls.length).toBe(calls)
    input.setControls(DEFAULT_CONTROLS)
    input.setReal('KeyW', true) // the player is on the keyboard now
    input.vibrate()
    expect(pad.vibrationActuator.playEffect.mock.calls.length).toBe(calls)
    // Unsupported, throwing or rejecting actuators are ignored.
    const odd = [
      { ...pad, vibrationActuator: null },
      { ...pad, vibrationActuator: { playEffect: () => { throw new Error('nope') } } },
      { ...pad, vibrationActuator: { playEffect: () => Promise.reject(new Error('nope')) } },
    ]
    for (const other of odd) {
      const state = new InputState()
      other.buttons = pad.buttons.map((_, i) => (i === 3 ? { pressed: true, value: 1 } : { pressed: false, value: 0 }))
      state.updateGamepads([other])
      expect(() => state.vibrate()).not.toThrow()
    }
  })
})

describe('hints', () => {
  it('name what triggers an action on the device in use, with the controller family\'s labels', () => {
    const { input } = defaults()
    expect(['jump', 'move', 'look', 'sprint', 'interact', 'primary', 'pause'].map((id) => input.hint(id))).toEqual([
      'Space', 'WASD', 'Mouse', 'Left Shift', 'E', 'Left mouse button', 'Esc',
    ])
    const ps = fakePad('DualSense Wireless Controller (Vendor: 054c Product: 0ce6)')
    ps.press(0)
    input.updateGamepads([ps.pad])
    expect(['jump', 'move', 'look', 'interact', 'primary', 'pause'].map((id) => input.hint(id))).toEqual([
      'Cross', 'Left stick', 'Right stick', 'Square', 'R2', 'Options',
    ])
    expect(input.hint('jump', 'keyboard')).toBe('Space')
    const sw = fakePad('Nintendo Switch Pro Controller (Vendor: 057e Product: 2009)', 1)
    sw.press(1)
    input.updateGamepads([ps.pad, sw.pad])
    expect([input.hint('jump'), input.hint('GamepadB')]).toEqual(['B', 'A']) // labels follow the button's position
    input.setReal('KeyW', true)
    expect([input.hint('jump', 'gamepad'), input.hint('Mouse2')]).toEqual(['B', 'Right mouse button'])
  })

  it('describe every binding shape and fall back sensibly', () => {
    const { input, warnings } = stateWith([
      { kind: 'direction', id: 'steer', bindings: [{ type: 'keys', up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL' }, { type: 'dpad' }] },
      { kind: 'direction', id: 'arrows', bindings: [{ type: 'keys', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }] },
      { kind: 'direction', id: 'odd', bindings: [{ type: 'keys', up: 'Space', down: 'KeyS', left: 'KeyA', right: 'KeyD' }] },
      { kind: 'amount', id: 'throttle', bindings: [{ type: 'keys', positive: 'KeyW', negative: 'KeyS' }, { type: 'stick', stick: 'left', axis: 'y' }] },
      { kind: 'amount', id: 'zoom', bindings: [{ type: 'wheel' }] },
      { kind: 'button', id: 'padOnly', bindings: ['GamepadY'] },
      { kind: 'button', id: 'nothing', bindings: [] },
    ])
    expect(['steer', 'arrows', 'odd', 'throttle', 'zoom', 'padOnly', 'nothing'].map((id) => input.hint(id))).toEqual([
      'IJKL', 'Arrow keys', 'Space / A / S / D', 'W / S', 'Mouse wheel', 'Y', 'Unbound',
    ])
    expect(['steer', 'throttle', 'zoom'].map((id) => input.hint(id, 'gamepad'))).toEqual(['D-pad', 'Left stick', 'Mouse wheel'])
    expect(input.hint('missing')).toBe('missing')
    expect(warnings).toHaveLength(1)
  })
})

describe('synthetic actions', () => {
  it('drive actions whatever they are bound to, until changed or released', () => {
    const { input, warnings } = defaults()
    input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 1] }, { kind: 'action', id: 'sprint', value: true }])
    frame(input, () => {
      expect(input.move.toArray()).toEqual([0, 1])
      expect([input.down('sprint'), input.pressed('sprint')]).toEqual([true, true])
    })
    frame(input, () => expect(input.move.y).toBe(1))
    // A tap delivered in one message is still seen.
    input.applySynthetic([{ kind: 'action', id: 'jump', value: true }, { kind: 'action', id: 'jump', value: false }])
    frame(input, () => expect([input.pressed('jump'), input.released('jump'), input.down('jump')]).toEqual([true, true, false]))
    // Synthetic and real input combine.
    input.setReal('KeyD', true)
    frame(input, () => expect(input.move.x).toBeCloseTo(Math.SQRT1_2))
    input.setReal('KeyD', false)
    // Looking with a direction value turns like a stick.
    input.applySynthetic([{ kind: 'action', id: 'look', value: [1, 0] }])
    frame(input, () => expect(input.look.x).toBeCloseTo(900 / 60))
    input.applySynthetic([{ kind: 'release-all' }])
    frame(input, () => {
      expect(input.move.length()).toBe(0)
      expect(input.look.length()).toBe(0)
      expect(input.released('sprint')).toBe(true)
    })
    expect(warnings).toEqual([])
  })

  it('set amounts, ignore bad values and warn about unknown actions', () => {
    const { input, warnings } = stateWith([{ kind: 'amount', id: 'throttle', bindings: [] }])
    input.applySynthetic([{ kind: 'action', id: 'throttle', value: 0.25 }])
    frame(input, () => expect(input.amount('throttle')).toBe(0.25))
    input.applySynthetic([{ kind: 'action', id: 'throttle', value: 4 }])
    frame(input, () => expect(input.amount('throttle')).toBe(1))
    input.applySynthetic([
      { kind: 'action', id: 'throttle', value: 'full' as never },
      { kind: 'action', id: 'Jump', value: true },
      { kind: 'action', id: 'fly', value: true },
    ])
    frame(input, () => expect(input.amount('throttle')).toBe(1))
    expect(warnings).toHaveLength(3)
    expect(warnings[2]).toContain('no input action named "fly"')
  })
})

describe('action parameters', () => {
  it('are typed by kind so a button cannot be read as a direction', () => {
    const Probe = defineBehavior({
      name: 'Probe',
      params: {
        jumpAction: { type: 'action', kind: 'button', default: 'jump', label: 'Jump' },
        moveAction: { type: 'action', kind: 'direction', default: 'move', label: 'Move' },
        anyAction: { type: 'action', default: 'jump', label: 'Any' },
      },
      setup({ params, game }) {
        return {
          update() {
            game.input.pressed(params.jumpAction)
            game.input.direction(params.moveAction)
            game.input.hint(params.anyAction)
            game.input.hint(params.moveAction)
            // @ts-expect-error a button action is not a direction
            game.input.direction(params.jumpAction)
            // @ts-expect-error a direction action is not a button
            game.input.down(params.moveAction)
          },
        }
      },
    })
    expect(Probe.params.jumpAction.kind).toBe('button')
  })
})

describe('loading controls.json', () => {
  const respond = (status: number, body = '') => (async () => new Response(body, { status })) as unknown as typeof fetch

  it('uses the defaults without complaint when the file does not exist', async () => {
    const missing = new Response('Not found', { status: 404 })
    expect(await loadControls('x', async () => missing)).toEqual({ doc: DEFAULT_CONTROLS })
    expect(missing.bodyUsed).toBe(true)
  })

  it('uses a valid file', async () => {
    const text = JSON.stringify({ actions: [{ kind: 'button', id: 'jump', bindings: ['KeyJ'] }] })
    const loaded = await loadControls('x', respond(200, text))
    expect(loaded.error).toBeUndefined()
    expect((loaded.doc.actions[0] as Action & { bindings: string[] }).bindings).toEqual(['KeyJ'])
  })

  it('falls back to the defaults with one clear error for invalid files', async () => {
    const broken = await loadControls('x', respond(200, '{ "actions": [ '))
    expect(broken.doc).toBe(DEFAULT_CONTROLS)
    expect(broken.error).toMatch(/^controls\.json is not valid.*\nInvalid JSON/s)
    const wrong = await loadControls('x', respond(200, JSON.stringify({ actions: [{ kind: 'button', id: 'jump' }, { kind: 'button', id: 'jump' }] })))
    expect(wrong.error).toContain('Duplicate action "jump"')
    const shape = await loadControls('x', respond(200, JSON.stringify({ actions: [{ kind: 'direction', id: 'move', bindings: [{ type: 'joystick' }] }] })))
    expect(shape.error).toContain('actions.0.bindings.0')
    const failed = await loadControls('x', (async () => { throw new Error('offline') }) as unknown as typeof fetch)
    expect(failed.error).toContain('could not be read (offline)')
  })
})
