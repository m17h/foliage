/**
 * Live parameter objects. A behavior receives one `params` object for its
 * whole life; when the user tunes a value in the editor while playing, the
 * same object changes in place, so code that reads `params.speed` every frame
 * sees the new value immediately.
 *
 *   number, boolean, string, select, color, key -> plain values
 *   vec3                                          -> one THREE.Vector3, updated with .set()
 *   entity                                        -> the Entity with the stored id (or null), looked up on read
 */
import { Vector3 } from 'three'
import { resolveParam, type BehaviorInfo } from '@shared/behavior'
import type { Entity } from './api'

export interface LiveParams {
  /** The object handed to the behavior. */
  readonly values: Record<string, unknown>
  /** Re-resolves every parameter from a full stored override map. */
  update(stored: Record<string, unknown> | undefined): void
}

export function createLiveParams(
  info: BehaviorInfo,
  stored: Record<string, unknown> | undefined,
  lookupEntity: (id: string) => Entity | null,
  /** A project slider's value, for parameters declared with `slider` (null: no such slider). */
  sliderValue?: (id: string) => unknown,
): LiveParams {
  const values: Record<string, unknown> = {}
  const entityIds: Record<string, string | null> = {}

  for (const [key, spec] of Object.entries(info.params)) {
    if (spec.type === 'vec3') {
      values[key] = new Vector3()
    } else if (spec.type === 'entity') {
      entityIds[key] = null
      Object.defineProperty(values, key, {
        enumerable: true,
        get: () => {
          const id = entityIds[key]
          return id ? lookupEntity(id) : null
        },
      })
    }
  }

  const update = (next: Record<string, unknown> | undefined) => {
    for (const [key, spec] of Object.entries(info.params)) {
      // A parameter that follows a slider takes the slider's value while the slider exists.
      const follow = spec.slider && sliderValue ? sliderValue(spec.slider) : null
      const value = resolveParam(spec, follow ?? next?.[key])
      if (spec.type === 'vec3') {
        const [x, y, z] = value as [number, number, number]
        ;(values[key] as Vector3).set(x, y, z)
      } else if (spec.type === 'entity') {
        entityIds[key] = value as string | null
      } else {
        values[key] = value
      }
    }
  }
  update(stored)
  return { values, update }
}
