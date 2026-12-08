import { describe, expect, it } from 'vitest'
import { createEmptyScene } from '@shared/scene'
import { lockedIds, savedText } from './session'

describe('the paused game session', () => {
  it('says what a step made while paused kept', () => {
    expect(savedText('Move Crate')).toEqual({ text: 'Crate starts here now', undo: true })
    expect(savedText('Rotate Crate')?.text).toBe('Crate starts turned like this now')
    expect(savedText('Scale 3 entities')?.text).toBe('3 objects start this size now')
    expect(savedText('Move 2 objects')?.text).toBe('2 objects start here now')
    expect(savedText('Use stone on Crate')?.text).toBe('Saved: Use stone on Crate')
    // Moving in the Objects panel is another parent, not a place.
    expect(savedText('Move object')?.text).toBe('Saved: Move object')
    expect(savedText('Agent: Add a lamp')).toBeNull()
    expect(savedText('External change')).toBeNull()
  })

  it('lists the objects locked in the editor', () => {
    const doc = createEmptyScene()
    doc.entities = [
      { id: 'a', name: 'A', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { locked: true } as never },
      { id: 'b', name: 'B', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: {} },
    ]
    expect(lockedIds(doc)).toEqual(['a'])
    expect(lockedIds(null)).toEqual([])
  })
})
