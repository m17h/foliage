/**
 * Live parameter objects. A behavior receives one `params` object for its
 * whole life; when the user tunes a value in the editor while playing, the
 * same object changes in place, so code that reads `params.speed` every frame
 * sees the new value immediately.
 *
 *   number, boolean, string, select, color, key -> plain values
 *   vec3                                          -> one THREE.Vector3, updated with .set()
 *   entity                                        -> the Entity with the stored id (or null), looked up on read
 *   list                                          -> one array, changed in place: items as above, records are
 *                                                    objects kept per row (so a row held by the code updates too)
 */
import { Vector3 } from 'three'
import { resolveParam, type BehaviorInfo } from '@shared/behavior'
import type { ListItemSpec } from '@shared/param-list'
import type { Entity } from './api'

export interface LiveParams {
  /** The object handed to the behavior. */
  readonly values: Record<string, unknown>
  /** Re-resolves every parameter from a full stored override map. */
  update(stored: Record<string, unknown> | undefined): void
}

type Lookup = (id: string) => Entity | null

/**
 * Writes one resolved item value into `target[key]` as its live form: vec3 into
 * the Vector3 already there (or a new one), entity ids behind a getter that
 * looks the entity up on read, everything else as is.
 */
function writeLive(target: Record<PropertyKey, unknown>, key: PropertyKey, spec: ListItemSpec, value: unknown, lookup: Lookup, ids: Map<PropertyKey, string | null>): void {
  if (spec.type === 'vec3') {
    const [x, y, z] = value as [number, number, number]
    const current = Object.getOwnPropertyDescriptor(target, key)?.value
    if (current instanceof Vector3) current.set(x, y, z)
    else Object.defineProperty(target, key, { value: new Vector3(x, y, z), enumerable: true, configurable: true, writable: true })
  } else if (spec.type === 'entity') {
    ids.set(key, value as string | null)
    if (!Object.getOwnPropertyDescriptor(target, key)?.get) {
      Object.defineProperty(target, key, {
        enumerable: true,
        configurable: true,
        get: () => {
          const id = ids.get(key)
          return id ? lookup(id) : null
        },
      })
    }
  } else {
    Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true })
  }
}

/** A list's live array: kept for the behavior's life and updated in place (length, items, row objects). */
function liveList(spec: Extract<BehaviorInfo['params'][string], { type: 'list' }>, lookup: Lookup) {
  const array: unknown[] = []
  const itemIds = new Map<PropertyKey, string | null>()
  const rows: { record: Record<string, unknown>; ids: Map<PropertyKey, string | null> }[] = []
  const update = (resolved: unknown[]) => {
    // Shrinking drops the extra items (their accessors are configurable) and their row objects.
    array.length = resolved.length
    rows.length = Math.min(rows.length, resolved.length)
    for (const key of [...itemIds.keys()]) if (Number(key) >= resolved.length) itemIds.delete(key)
    resolved.forEach((value, i) => {
      if (spec.fields) {
        let row = rows[i]
        if (!row) {
          row = { record: {}, ids: new Map() }
          rows[i] = row
        }
        const record = value as Record<string, unknown>
        for (const [field, fieldSpec] of Object.entries(spec.fields)) writeLive(row.record, field, fieldSpec, record[field], lookup, row.ids)
        Object.defineProperty(array, i, { value: row.record, enumerable: true, configurable: true, writable: true })
      } else if (spec.item) {
        writeLive(array as unknown as Record<PropertyKey, unknown>, String(i), spec.item, value, lookup, itemIds)
      }
    })
  }
  return { array, update }
}

export function createLiveParams(
  info: BehaviorInfo,
  stored: Record<string, unknown> | undefined,
  lookupEntity: Lookup,
  /** A project slider's value, for parameters declared with `slider` (null: no such slider). */
  sliderValue?: (id: string) => unknown,
): LiveParams {
  const values: Record<string, unknown> = {}
  const entityIds: Record<string, string | null> = {}
  const lists: Record<string, ReturnType<typeof liveList>> = {}

  for (const [key, spec] of Object.entries(info.params)) {
    if (spec.type === 'vec3') {
      values[key] = new Vector3()
    } else if (spec.type === 'list') {
      lists[key] = liveList(spec, lookupEntity)
      values[key] = lists[key].array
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
      } else if (spec.type === 'list') {
        lists[key]!.update(value as unknown[])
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
