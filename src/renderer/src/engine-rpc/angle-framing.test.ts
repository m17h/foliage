import { expect, it } from 'vitest'
import { createEntity } from '@shared/scene-ops'
import { ModelComponentSchema } from '@shared/scene'
import { angleFraming } from './angle-framing'

it('fits small upright actors to a new pixel-art camera without changing existing camera parameters', () => {
  const actor = createEntity('empty')
  expect(angleFraming(actor, 1.3, 270)).toEqual({ height: 8.5, desired: 8.5, pixels: 29 })
  const custom = { pitch: 50, height: 11.5 }
  expect(angleFraming(actor, 1.3, 270, custom)).toEqual({ height: 11.5, desired: 8, pixels: 20 })
  expect(custom).toEqual({ pitch: 50, height: 11.5 })
  expect(angleFraming(actor, 1.3, 270, {})?.height).toBe(12)
  expect(angleFraming(actor, 0.15, 180)?.height).toBe(6)
  expect(angleFraming(actor, 3, 270)?.height).toBe(12)
})

it('accounts for fitted model height and avoids guessing for custom orientations, hierarchies and ordinary 3D', () => {
  const actor = createEntity('empty')
  actor.components.model = ModelComponentSchema.parse({ file: 'hero.glb', height: 2.6 })
  actor.transform.scale[1] = 0.5
  expect(angleFraming(actor, 4, 270)?.height).toBe(8.5)
  expect(angleFraming(actor, 4, undefined)).toBeUndefined()
  expect(angleFraming(actor, 4, 270, { pitch: 90 })).toBeUndefined()
  expect(angleFraming({ ...actor, parent: 'platform' }, 4, 270)).toBeUndefined()
  actor.transform.rotation[0] = 90
  expect(angleFraming(actor, 4, 270)).toBeUndefined()
})
