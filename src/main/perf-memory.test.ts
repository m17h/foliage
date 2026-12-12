import { describe, expect, it } from 'vitest'
import { describeSeries, footprint, memoryPlan, privateByRole, processHistory } from '../../scripts/perf/memory.mjs'

describe('opt-in sustained memory benchmark', () => {
  it('keeps an hour of samples separate from warm-up, short checks and other stress runs', () => {
    expect(memoryPlan({ stress: true })).toBeNull()
    expect(memoryPlan({ memory: true })).toEqual({ mode: 'hour', warmup: 3, durationMs: 3_600_000 })
    expect(memoryPlan({ 'memory-smoke': true })).toEqual({ mode: 'smoke', warmup: 1, cycles: 2 })
    for (const control of ['idle', 'play', 'switch', 'mixed']) {
      expect(memoryPlan({ 'memory-control': control })).toEqual({ mode: 'control', control, warmup: 3, cycles: 40 })
      expect(() => memoryPlan({ memory: true, 'memory-control': control })).toThrow()
    }
    expect(() => memoryPlan({ 'memory-control': 'unknown' })).toThrow()
    for (const key of ['stress', 'trace', 'memory-smoke']) expect(() => memoryPlan({ memory: true, [key]: true })).toThrow()
  })

  it('only changes collection frequency and length for explicit controls', () => {
    const opts = { 'memory-control': 'mixed', cycles: '80', 'gc-every': '8' }
    expect(memoryPlan(opts)).toMatchObject({ cycles: 80, gc: 8 })
    for (const n of ['0', '-1', '1.5', 'NaN', '2001']) {
      expect(() => memoryPlan({ ...opts, cycles: n })).toThrow()
      expect(() => memoryPlan({ ...opts, 'gc-every': n })).toThrow()
    }
    expect(() => memoryPlan({ memory: true, 'gc-every': '10' })).toThrow()
    expect(() => memoryPlan({ ...opts, 'no-editor-gc': true })).toThrow()
    expect(() => memoryPlan({ memory: true, 'no-editor-gc': true })).toThrow()
    expect(memoryPlan({ 'memory-control': 'play', 'no-editor-gc': true })).toMatchObject({ passive: true, control: 'play' })
  })

  it('identifies a game while running and tracks stopped memory independently of PID reuse or collection', () => {
    const history = processHistory()
    const editor = { type: 'Tab', pid: 1, creationTime: 9, privateKiB: 4096 }
    const game = { type: 'Tab', pid: 7, creationTime: 10.4, privateKiB: 2048 }
    history.observe({ editorPid: 1, playPids: [7], processes: [editor, game] }, false)
    for (let i = 1; i <= 9; i++) {
      history.observe({ editorPid: 1, processes: [editor, { ...game, privateKiB: i * 1024 }] }, true)
    }
    history.observe({ editorPid: 1, inspectPids: [7], processes: [{ ...game, creationTime: 10.9, privateKiB: null }] }, true)
    expect(history.report()).toEqual([
      expect.objectContaining({ pid: 1, creationTime: 9, roles: ['editor'], stoppedSamples: 9 }),
      expect.objectContaining({ pid: 7, creationTime: 10.4, roles: ['play'], stoppedSamples: 9, stoppedPrivateMiB: { first: 1, last: 9, peak: 9, thirds: [2, 5, 8], increasing: true } }),
      expect.objectContaining({ pid: 7, creationTime: 10.9, roles: ['inspect'], stoppedSamples: 1, stoppedPrivateMiB: null }),
    ])
  })

  it('keeps missing GPU or private data distinct from a real zero', () => {
    const browser = { type: 'Browser', workingSetKiB: 5120, privateKiB: 2048 }
    const tab = { type: 'Tab', workingSetKiB: 8192 }
    const gpu = { type: 'GPU', workingSetKiB: 0, privateKiB: 0 }
    expect(footprint([browser, tab])).toEqual({ processes: 2, workingSetMiB: 13, privateMiB: null, gpuProcessWorkingSetMiB: null })
    expect(footprint([browser, gpu])).toEqual({ processes: 2, workingSetMiB: 5, privateMiB: 2, gpuProcessWorkingSetMiB: 0 })
    expect(() => footprint([])).toThrow()
  })

  it('accounts for spare game renderers separately from the editor and GPU', () => {
    const editorPid = 8
    const processes = [
      { type: 'Tab', pid: editorPid, privateKiB: 999 },
      { type: 'Browser', pid: 2, privateKiB: 2048 },
      { type: 'GPU', pid: 3, privateKiB: 1024 },
    ]
    expect(privateByRole({ editorPid, processes })).toEqual({
      browserPrivateMiB: 2, gpuPrivateMiB: 1, utilityPrivateMiB: null, otherRenderers: 0, otherRendererPrivateMiB: 0,
    })
    processes.push({ type: 'Tab', pid: 9, privateKiB: 512 }, { type: 'Tab', pid: 10, privateKiB: 2048 })
    expect(privateByRole({ editorPid, processes })).toMatchObject({ otherRenderers: 2, otherRendererPrivateMiB: 2.5 })
    expect(privateByRole({ editorPid, processes: [...processes, { type: 'Tab', pid: 11 }] }).otherRendererPrivateMiB).toBeNull()
  })

  it('reports bounds for short runs and only flags sustained growth across three medians', () => {
    expect(describeSeries([10, 5])).toEqual({ first: 10, last: 5, peak: 10 })
    expect(describeSeries([4, null, 5])).toBeNull()
    expect(describeSeries([1, 1, 100, 2, 2, 2, 3, 3, 3])).toMatchObject({ thirds: [1, 2, 3], increasing: true, peak: 100 })
    expect(describeSeries([1, 1, 1, 10, 2, 2, 1, 1, 1, 5])).toMatchObject({ increasing: false })
  })
})
