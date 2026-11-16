import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appSettings, loadAppSettings, resetAppSettings, updateAppSettings } from './app-settings'
import { parseAppSettings } from '../shared/app-settings'

const dirs: string[] = []
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'foliage-settings-')); dirs.push(d); return d }
afterEach(() => {
  resetAppSettings()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('app settings', () => {
  it('start with experimental splats off, and keep a change across restarts', () => {
    const dir = tempDir()
    expect(loadAppSettings(dir)).toEqual({ experimentalSplats: false })
    updateAppSettings({ experimentalSplats: true })
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toEqual({ experimentalSplats: true })
    resetAppSettings()
    expect(appSettings().experimentalSplats).toBe(false)
    expect(loadAppSettings(dir).experimentalSplats).toBe(true)
  })

  it('fall back to the defaults for a broken file or wrong values', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'settings.json'), '{ not json')
    expect(loadAppSettings(dir)).toEqual({ experimentalSplats: false })
    expect(parseAppSettings({ experimentalSplats: 'yes', other: 1 })).toEqual({ experimentalSplats: false })
  })
})
