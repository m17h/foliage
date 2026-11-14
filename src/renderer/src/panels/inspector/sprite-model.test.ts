import { describe, expect, it } from 'vitest'
import { animationNames, directionalClip, sheetDirections, spriteEditAction } from './sprite-model'

describe('sprite inspector model', () => {
  it('sends layered characters to their own editor, sheets and images to the frame editor', () => {
    expect(spriteEditAction('art/hero.rig.json')).toEqual({ label: 'Edit layered character…', rig: true })
    expect(spriteEditAction('art/HERO.RIG.JSON').rig).toBe(true)
    expect(spriteEditAction('art/hero.sprite.json')).toEqual({ label: 'Edit frames and animations…', rig: false })
    expect(spriteEditAction('art/hero.png').rig).toBe(false)
  })

  it('lists one animation per facing set, offers facings, and resolves the clip a facing plays', () => {
    const sheet = {
      directions: ['down', 'up', 'right'],
      mirror: { left: 'right' },
      animations: { 'walk@down': 'wd', 'walk@up': 'wu', 'walk@right': 'wr', walk: 'w', idle: 'i', '_rest@down': 'r', 'combo@2': 'c' },
    }
    expect(sheetDirections(sheet)).toEqual(['down', 'up', 'right', 'left'])
    expect(animationNames(sheet)).toEqual(['walk', 'idle', 'combo@2'])
    expect(directionalClip(sheet, 'walk', 'up')).toBe('wu')
    expect(directionalClip(sheet, 'walk', 'left')).toBe('wr')
    expect(directionalClip(sheet, 'walk', null)).toBe('w')
    expect(directionalClip(sheet, 'idle', 'up')).toBe('i')
    // Only direction clips: any facing's stands in when none is set.
    expect(directionalClip({ animations: { 'run@down': 'rd' } }, 'run', undefined)).toBe('rd')
    expect(directionalClip(sheet, 'swim', 'up')).toBeUndefined()
    expect(sheetDirections({ animations: {} })).toEqual([])
  })
})
