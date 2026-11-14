import { describe, expect, it } from 'vitest'
import { QUALITY } from './settings'
import { LIGHT_BUDGET } from '../crowd'

describe('quality levels', () => {
  it('Low draws fewer pixels and lights; Medium and High stay as they were', () => {
    expect(QUALITY.low.maxPixelRatio).toBe(1)
    expect(QUALITY.low.lightBudget).toBeLessThan(QUALITY.medium.lightBudget)
    expect(QUALITY.medium.maxPixelRatio).toBe(2)
    expect(QUALITY.high.maxPixelRatio).toBe(2)
    expect(QUALITY.medium.lightBudget).toBe(LIGHT_BUDGET)
    expect(QUALITY.high.lightBudget).toBe(LIGHT_BUDGET)
  })
})
