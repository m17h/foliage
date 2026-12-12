import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MeshStandardMaterial, type WebGLRenderer } from 'three'
import { MaterialDisposal } from './material-disposal'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setup() {
  const material = new MeshStandardMaterial()
  const dispose = vi.spyOn(material, 'dispose')
  const variants = new Map([
    ['screen', { usedTimes: 1, program: {}, isReady: vi.fn(() => true) }],
    ['instanced', { usedTimes: 1, program: {}, isReady: vi.fn(() => false) }],
  ])
  const properties = new WeakMap([[material, { programs: variants }]])
  const queue = new MaterialDisposal({ properties } as unknown as WebGLRenderer)
  return { material, dispose, queue, variant: variants.get('instanced')! }
}

it('finishes an outstanding variant without making the caller wait or polling after disposal', () => {
  const { material, dispose, queue, variant } = setup()
  queue.retire(material)
  vi.advanceTimersByTime(50)
  expect(dispose).not.toHaveBeenCalled()
  variant.isReady.mockReturnValue(true)
  queue.retire(material)
  vi.advanceTimersByTime(20)
  expect(dispose).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('immediately releases references with another owner', () => {
  const { material, dispose, queue, variant } = setup()
  variant.usedTimes = 2
  queue.retire(material)
  expect(dispose).toHaveBeenCalledOnce()
  expect(variant.isReady).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['lost', 'timeout'])('cleans up even when a link never completes (%s)', (reason) => {
  const { material, dispose, queue } = setup()
  queue.retire(material)
  if (reason === 'lost') queue.flush()
  else vi.advanceTimersByTime(2010)
  expect(dispose).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
