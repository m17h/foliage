import { describe, expect, it } from 'vitest'
import { railItems, stepRadius, terrainTools } from './tools'

describe('terrain tool rail', () => {
  const all = ['pine', 'fir', 'oak', 'birch', 'bush', 'rock', 'boulder', 'grass', 'flowers']

  it('shows the current and most recent items, in the list order, a few in all', () => {
    expect(railItems(all, ['rock', 'grass', 'oak'], ['flowers'], 4)).toEqual(['oak', 'rock', 'grass', 'flowers'])
    // Nothing used yet: the first ones.
    expect(railItems(all, [], [], 4)).toEqual(['pine', 'fir', 'oak', 'birch'])
    // Recent ids the terrain does not have are skipped.
    expect(railItems(all, ['palm', 'bush'], [], 2)).toEqual(['pine', 'bush'])
  })

  it('remembers what was picked last', () => {
    terrainTools.getState().patch('scatter', { types: ['boulder'] })
    terrainTools.getState().patch('scatter', { types: ['reeds', 'grass'] })
    expect(terrainTools.getState().recentScatter.slice(0, 3)).toEqual(['reeds', 'grass', 'boulder'])
    terrainTools.getState().patch('paint', { layer: 6 })
    terrainTools.getState().patch('paint', { layer: 2 })
    expect(terrainTools.getState().recentLayers.slice(0, 2)).toEqual([2, 6])
  })

  it('steps the size like drawing apps', () => {
    expect(stepRadius(10, 1)).toBeCloseTo(11.8)
    expect(stepRadius(10, -1)).toBeCloseTo(8.5)
    expect(stepRadius(0.5, -1)).toBe(0.5)
  })
})
