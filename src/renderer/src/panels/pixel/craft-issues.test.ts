import { describe, expect, it } from 'vitest'
import { createPixelDoc } from '@shared/pixel/format'
import { applyPixelOps } from '@shared/pixel/ops'
import { craftReport } from '@shared/pixel/craft'
import { cleanCraftMessage, craftIssue, sortCraft } from './craft-issues'

const doc = () => applyPixelOps(createPixelDoc({ width: 16, height: 16, palette: [{ name: 'ink', color: '#111111' }, { name: 'red', color: '#cc3333' }], layers: ['Cape'] }), [{ op: 'pixels', points: [[3, 3]], color: 2 }]).doc

describe('craft findings in plain words', () => {
  it('drops tool names, op hints and coordinate lists', () => {
    expect(cleanCraftMessage('3 orphan pixels (matching none of their neighbours) at (1,2) (3,4): they read as noise. Fix: pixel_draw op cleanup (auto).')).toBe('3 orphan pixels (matching none of their neighbours): they read as noise.')
    expect(cleanCraftMessage('Pillow shading: lightness follows the edge. Re-shade from the light: pixel_draw op polish.')).toBe('Pillow shading: lightness follows the edge. Re-shade from the light.')
    expect(cleanCraftMessage('Ramp "skin" is straight. Shift shadows toward cool (pixel_edit op tuneRamp, or addRamp with hueShift).')).toBe('Ramp "skin" is straight. Shift shadows toward cool.')
  })

  it('titles by rule, says where, and offers the safe fix', () => {
    const orphan = craftIssue({ id: 'L1', severity: 'warn', fix: 'auto', message: '1 orphan pixel at (3,3): noise. Fix: pixel_draw op cleanup (auto).', pixels: [[3, 3]] }, doc(), 0)
    expect(orphan.title).toBe('Orphan pixels (1) on the cape')
    expect(orphan.fix).toMatchObject({ kind: 'cleanup', allLayers: true })
    const ramp = craftIssue({ id: 'P4', severity: 'warn', fix: 'suggest', message: 'Ramp "skin" is straight.' }, doc(), 0)
    expect(ramp.fix).toMatchObject({ label: 'Tune “skin”', ops: [{ op: 'tuneRamp', name: 'skin' }] })
    expect(craftIssue({ id: 'L6', severity: 'warn', fix: 'suggest', message: 'Pillow shading.' }, doc(), 0).fix?.kind).toBe('polish')
    expect(craftIssue({ id: 'A1', severity: 'warn', fix: 'auto', message: '"run": the last frame (7) repeats the first; the loop stutters. Drop it.' }, doc(), 0).fix?.ops).toEqual([{ op: 'removeFrames', frames: 7 }])
    expect(craftIssue({ id: 'R4', severity: 'info', fix: 'report', message: 'thin bits' }, doc(), 0).fix).toBeNull()
  })

  it('orders errors, warnings, tips and works on a real report', () => {
    const issues = craftReport(doc()).findings.map((f) => craftIssue(f, doc(), 0))
    expect(issues.length).toBeGreaterThan(0)
    for (const i of issues) expect(i.detail).not.toMatch(/pixel_/)
    const sorted = sortCraft([{ ...issues[0]!, severity: 'info' }, { ...issues[0]!, severity: 'error' }])
    expect(sorted.map((i) => i.severity)).toEqual(['error', 'info'])
  })
})
