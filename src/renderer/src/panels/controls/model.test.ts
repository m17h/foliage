import { describe, expect, it } from 'vitest'
import { DEFAULT_CONTROLS, validateControls, type ControlsDoc } from '@shared/controls'
import {
  actionIdProblem,
  addAction,
  addBinding,
  amountPresets,
  bindingDevice,
  columnBindings,
  deriveActionId,
  describeBinding,
  describeColumn,
  describeSources,
  findConflicts,
  idFromLabel,
  moveAction,
  removeAction,
  removeBinding,
  renameActionId,
  replaceBinding,
  summarizeAction,
  uniqueId,
  updateAction,
} from './model'

const action = (doc: ControlsDoc, id: string) => doc.actions.find((a) => a.id === id)!

describe('action ids', () => {
  it('derives camelCase names that pass the contract', () => {
    expect(idFromLabel('Jump')).toBe('jump')
    expect(idFromLabel('Open map')).toBe('openMap')
    expect(idFromLabel('  primary   ACTION ')).toBe('primaryAction')
    expect(idFromLabel('Toggle HUD')).toBe('toggleHud')
    expect(idFromLabel('Crouch / slide!')).toBe('crouchSlide')
    expect(idFromLabel('Café')).toBe('cafe')
    expect(idFromLabel('2nd jump')).toBe('action2ndJump')
    expect(idFromLabel('???')).toBe('action')
    expect(idFromLabel('')).toBe('action')
    expect(idFromLabel('a'.repeat(80))).toHaveLength(40)
    for (const label of ['Jump', 'Open map', '2nd jump', '???', 'Ünïcødé ståff', 'x'.repeat(99)]) {
      expect(idFromLabel(label)).toMatch(/^[a-z][A-Za-z0-9]*$/)
    }
  })

  it('makes ids unique', () => {
    expect(uniqueId('jump', ['jump', 'jump2'])).toBe('jump3')
    expect(uniqueId('jump', [])).toBe('jump')
    expect(uniqueId('a'.repeat(40), ['a'.repeat(40)])).toBe(`${'a'.repeat(39)}2`)
    expect(deriveActionId('Jump', DEFAULT_CONTROLS.actions.map((a) => a.id))).toBe('jump2')
  })

  it('explains invalid code names in plain words', () => {
    expect(actionIdProblem('', DEFAULT_CONTROLS)).toMatch(/Enter/)
    expect(actionIdProblem('Jump', DEFAULT_CONTROLS)).toMatch(/lowercase/)
    expect(actionIdProblem('open-map', DEFAULT_CONTROLS)).toMatch(/letters and digits/)
    expect(actionIdProblem('jump', DEFAULT_CONTROLS)).toMatch(/already/)
    expect(actionIdProblem('jump', DEFAULT_CONTROLS, 'jump')).toBeNull()
    expect(actionIdProblem('hop', DEFAULT_CONTROLS)).toBeNull()
  })
})

describe('edits', () => {
  it('adds actions with derived, unique ids and empty bindings', () => {
    const { doc, id } = addAction(DEFAULT_CONTROLS, { label: ' Interact ', kind: 'button' })
    expect(id).toBe('interact2')
    expect(action(doc, id)).toEqual({ kind: 'button', id, label: 'Interact', description: '', bindings: [] })
    expect(validateControls(doc).ok).toBe(true)
  })

  it('renames labels without touching ids, and ids only on request', () => {
    let doc = updateAction(DEFAULT_CONTROLS, 'jump', { label: 'Hop' })
    expect(action(doc, 'jump').label).toBe('Hop')
    doc = renameActionId(doc, 'jump', 'hop')
    expect(action(doc, 'hop').label).toBe('Hop')
    expect(doc.actions.some((a) => a.id === 'jump')).toBe(false)
  })

  it('reorders and deletes', () => {
    const ids = (doc: ControlsDoc) => doc.actions.map((a) => a.id)
    expect(ids(moveAction(DEFAULT_CONTROLS, 'jump', -1)).slice(0, 3)).toEqual(['move', 'jump', 'look'])
    expect(moveAction(DEFAULT_CONTROLS, 'move', -1)).toBe(DEFAULT_CONTROLS)
    expect(ids(moveAction(DEFAULT_CONTROLS, 'move', 99)).at(-1)).toBe('move')
    expect(ids(removeAction(DEFAULT_CONTROLS, 'jump'))).not.toContain('jump')
  })

  it('adds, replaces and removes bindings without duplicates', () => {
    let doc = addBinding(DEFAULT_CONTROLS, 'jump', 'KeyJ')
    expect(action(doc, 'jump').bindings).toEqual(['Space', 'GamepadA', 'KeyJ'])
    expect(addBinding(doc, 'jump', 'KeyJ')).toEqual(doc)
    doc = replaceBinding(doc, 'jump', 0, 'KeyJ')
    expect(action(doc, 'jump').bindings).toEqual(['KeyJ', 'GamepadA'])
    doc = removeBinding(doc, 'jump', 1)
    expect(action(doc, 'jump').bindings).toEqual(['KeyJ'])
    doc = addBinding(doc, 'move', { type: 'stick', stick: 'left' })
    expect(action(doc, 'move').bindings).toHaveLength(4)
  })
})

describe('columns and descriptions', () => {
  it('sorts bindings into keyboard & mouse and controller', () => {
    const move = action(DEFAULT_CONTROLS, 'move')
    expect(columnBindings(move, 'keyboard').map((b) => b.index)).toEqual([0, 1])
    expect(columnBindings(move, 'controller').map((b) => b.index)).toEqual([2, 3])
    expect(bindingDevice('direction', { type: 'mouse' })).toBe('keyboard')
    expect(bindingDevice('button', 'Mouse0')).toBe('keyboard')
    expect(bindingDevice('button', 'GamepadRT')).toBe('controller')
    expect(bindingDevice('amount', { type: 'keys', positive: 'GamepadRT', negative: 'GamepadLT' })).toBe('controller')
    expect(bindingDevice('amount', { type: 'keys', positive: 'KeyW', negative: 'GamepadLT' })).toBe('keyboard')
    expect(bindingDevice('amount', { type: 'wheel' })).toBe('keyboard')
    expect(
      bindingDevice('direction', { type: 'keys', up: 'GamepadY', down: 'GamepadA', left: 'GamepadX', right: 'GamepadB' }),
    ).toBe('controller')
  })

  it('describes bindings in plain words for each controller family', () => {
    expect(describeBinding('button', 'Space')).toBe('Space')
    expect(describeBinding('button', 'ShiftLeft')).toBe('Left Shift')
    expect(describeBinding('button', 'Mouse0')).toBe('Left mouse button')
    expect(describeBinding('button', 'GamepadA')).toBe('A')
    expect(describeBinding('button', 'GamepadA', { layout: 'playstation' })).toBe('Cross')
    expect(describeBinding('button', 'GamepadA', { layout: 'switch' })).toBe('B')
    expect(describeBinding('direction', { type: 'keys', up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' })).toBe('W A S D')
    expect(
      describeBinding('direction', { type: 'keys', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }),
    ).toBe('Arrow keys')
    expect(describeBinding('direction', { type: 'keys', up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL' })).toBe('I J K L')
    expect(describeBinding('direction', { type: 'stick', stick: 'right' })).toBe('Right stick')
    expect(describeBinding('direction', { type: 'dpad' })).toBe('D-pad')
    expect(describeBinding('direction', { type: 'mouse' })).toBe('Mouse movement')
    expect(describeBinding('amount', { type: 'keys', positive: 'GamepadRT', negative: 'GamepadLT' }, { layout: 'playstation' })).toBe('R2 / L2')
    expect(describeBinding('amount', { type: 'keys', positive: 'KeyE' })).toBe('E')
    expect(describeBinding('amount', { type: 'stick', stick: 'left', axis: 'y' })).toBe('Left stick up/down')
    expect(describeBinding('amount', { type: 'wheel' })).toBe('Mouse wheel')
  })

  it('summarizes an action, keyboard first', () => {
    expect(summarizeAction(action(DEFAULT_CONTROLS, 'jump'))).toBe('Space · A')
    expect(summarizeAction(action(DEFAULT_CONTROLS, 'look'))).toBe('Mouse movement · Right stick')
    expect(describeColumn(action(DEFAULT_CONTROLS, 'move'), 'keyboard')).toBe('W A S D, Arrow keys')
    const { doc, id } = addAction(DEFAULT_CONTROLS, { label: 'Dash', kind: 'button' })
    expect(summarizeAction(action(doc, id))).toBe('Not set')
  })

  it('names controller presets for the family', () => {
    expect(amountPresets('controller', 'switch')[0]!.hint).toBe('ZR for more, ZL for less')
  })
})

describe('conflicts', () => {
  it('finds none in the defaults', () => {
    expect(findConflicts(DEFAULT_CONTROLS).size).toBe(0)
  })

  it('finds a key used by two actions, on both sides', () => {
    const doc = addBinding(DEFAULT_CONTROLS, 'interact', 'Space')
    const conflicts = findConflicts(doc)
    expect(conflicts.get('interact')).toEqual([
      { index: 2, otherId: 'jump', otherIndex: 0, sources: ['Space'], thisIsComposite: false, otherIsComposite: false },
    ])
    expect(conflicts.get('jump')?.[0]).toMatchObject({ otherId: 'interact', otherIndex: 2 })
  })

  it('marks overlaps that would remove more than the shared input', () => {
    const doc = addBinding(DEFAULT_CONTROLS, 'interact', 'KeyW')
    const conflict = findConflicts(doc).get('interact')![0]!
    expect(conflict).toMatchObject({ otherId: 'move', otherIndex: 0, sources: ['KeyW'], otherIsComposite: true, thisIsComposite: false })
  })

  it('understands sticks, axes, the D-pad and the mouse', () => {
    let doc = addBinding(DEFAULT_CONTROLS, 'jump', 'GamepadUp')
    expect(findConflicts(doc).get('jump')?.[0]).toMatchObject({ otherId: 'move', sources: ['GamepadUp'] })

    const added = addAction(DEFAULT_CONTROLS, { label: 'Zoom', kind: 'amount' })
    doc = addBinding(added.doc, added.id, { type: 'stick', stick: 'right', axis: 'y' })
    const zoom = findConflicts(doc).get(added.id)![0]!
    expect(zoom).toMatchObject({ otherId: 'look', sources: ['RightStickY'], otherIsComposite: true, thisIsComposite: false })
    expect(describeSources(zoom.sources)).toBe('Right stick up/down')

    doc = addBinding(DEFAULT_CONTROLS, 'move', { type: 'mouse' })
    expect(findConflicts(doc).get('move')?.[0]).toMatchObject({ otherId: 'look', sources: ['MouseMove'] })
    doc = addBinding(DEFAULT_CONTROLS, 'move', { type: 'stick', stick: 'right' })
    const whole = findConflicts(doc).get('move')![0]!
    expect(whole).toMatchObject({ otherIsComposite: false, thisIsComposite: false })
    expect(describeSources(whole.sources)).toBe('Right stick')
  })

  it('ignores duplicates inside one action', () => {
    const doc: ControlsDoc = {
      ...DEFAULT_CONTROLS,
      actions: [{ kind: 'direction', id: 'move', label: 'Move', description: '', bindings: [{ type: 'dpad' }, { type: 'dpad' }] }],
    }
    expect(findConflicts(doc).size).toBe(0)
  })
})
