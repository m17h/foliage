/**
 * The project upgrade table (shared/project-upgrades.ts) against the engine's
 * behaviors: every default it keeps for older games is a real setting of that
 * behavior, and differs from its default now (else there is nothing to keep).
 */
import { describe, expect, it } from 'vitest'
import { PROJECT_UPGRADES } from '@shared/project-upgrades'
import { buildRegistry } from './behaviors'
import { BUILTIN_MODULES } from './builtin'

describe('project upgrades', () => {
  it('each kept default is a setting of that engine behavior, and differs from its default now', () => {
    const registry = buildRegistry(BUILTIN_MODULES)
    for (const upgrade of PROJECT_UPGRADES) {
      for (const [behavior, values] of Object.entries(upgrade.defaultsBefore)) {
        const params = (registry.byName.get(behavior)?.info as { params?: Record<string, { default?: unknown }> } | undefined)?.params
        expect(params, behavior).toBeTruthy()
        for (const [key, old] of Object.entries(values)) {
          expect(params![key], `${behavior}.${key}`).toBeTruthy()
          expect(params![key]!.default, `${behavior}.${key}`).not.toEqual(old)
        }
      }
    }
  })
})
