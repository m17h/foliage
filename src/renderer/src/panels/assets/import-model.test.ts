import { describe, expect, it } from 'vitest'
import type { ImportResult } from '@shared/project'
import { importDestination, isOsFileDrag, summarizeImport, TEST_PATHS_TYPE } from './import-model'

const copied = (name: string, path = `assets/${name}`) => ({ source: `C:/Downloads/${name}`, name, ok: true as const, path })
const existing = (name: string, path: string) => ({ source: `C:/Game/${path}`, name, ok: true as const, path, alreadyInProject: true })
const failed = (name: string, error: string) => ({ source: `C:/Downloads/${name}`, name, ok: false as const, error })
const result = (files: ImportResult['files'], folder = 'assets'): ImportResult => ({ folder, files })

describe('import destination', () => {
  it('goes to assets/ at the project root, otherwise to the folder shown', () => {
    expect(importDestination('')).toBe('assets')
    expect(importDestination('assets/tiles')).toBe('assets/tiles')
    expect(importDestination('behaviors')).toBe('behaviors')
  })
})

describe('drags from the file manager', () => {
  it('are recognized by their Files type; test paths only with dev hooks', () => {
    expect(isOsFileDrag(['Files'], false)).toBe(true)
    expect(isOsFileDrag(['application/x-foliage-asset'], true)).toBe(false)
    expect(isOsFileDrag(['text/plain'], false)).toBe(false)
    expect(isOsFileDrag([TEST_PATHS_TYPE], true)).toBe(true)
    expect(isOsFileDrag([TEST_PATHS_TYPE], false)).toBe(false)
    expect(isOsFileDrag(null, true)).toBe(false)
  })
})

describe('import summary', () => {
  it('names a single file and the folder', () => {
    expect(summarizeImport(result([copied('hero.png')]))).toEqual({
      kind: 'success',
      title: 'Imported hero.png',
      description: 'Copied into assets.',
      paths: ['assets/hero.png'],
    })
  })

  it('counts several files and mentions ones already in the project', () => {
    const summary = summarizeImport(result([copied('a.png'), copied('b.png'), existing('c.png', 'art/c.png')], 'assets/tiles'))
    expect(summary.kind).toBe('success')
    expect(summary.title).toBe('Imported 2 files')
    expect(summary.description).toBe('Copied into assets/tiles. 1 file already in the project stayed where it was.')
    expect(summary.paths).toEqual(['assets/a.png', 'assets/b.png', 'art/c.png'])
  })

  it('says when nothing was copied because the files are already there', () => {
    expect(summarizeImport(result([existing('c.png', 'art/c.png')]))).toMatchObject({ kind: 'info', title: 'c.png is already in the project', paths: ['art/c.png'] })
  })

  it('lists what failed and why, alongside what worked', () => {
    const summary = summarizeImport(result([copied('a.png'), failed('Sprites', 'Folders can’t be imported yet.')]))
    expect(summary).toEqual({
      kind: 'warning',
      title: 'Imported 1 of 2 files',
      description: 'Sprites: Folders can’t be imported yet.',
      paths: ['assets/a.png'],
    })
  })

  it('reports a total failure as an error, listing at most three reasons', () => {
    const one = summarizeImport(result([failed('big.psd', 'Too large (300 MB).')]))
    expect(one).toEqual({ kind: 'error', title: 'Could not import big.psd', description: 'Too large (300 MB).', paths: [] })
    const many = summarizeImport(result(['a', 'b', 'c', 'd', 'e'].map((n) => failed(`${n}.png`, 'The file no longer exists.'))))
    expect(many.title).toBe('Could not import 5 files')
    expect(many.description!.split('\n')).toEqual([
      'a.png: The file no longer exists.',
      'b.png: The file no longer exists.',
      'c.png: The file no longer exists.',
      'and 2 more files',
    ])
  })
})
