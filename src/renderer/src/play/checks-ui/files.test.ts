import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlayCheck } from '@shared/play-checks'
import { checkFile, loadCheck, newCheckPath, saveCheck } from './files'

const { invoke, read, project } = vi.hoisted(() => ({
  invoke: vi.fn(),
  read: vi.fn(),
  project: { path: '/demo' },
}))

vi.mock('@/lib/bridge', () => ({ bridge: { invoke } }))
vi.mock('@/lib/project-files', () => ({ readProjectText: read }))
vi.mock('@/store/project', () => ({ projectStore: { getState: () => ({ project }) } }))

const check: PlayCheck = { name: 'Market order', steps: [{ kind: 'wait', ms: 500 }, { kind: 'object', id: 'pie', enabled: false }] }
const path = 'tests/market-order.playcheck.json'
const text = JSON.stringify(check)
const original = { check, text, path }

beforeEach(() => {
  invoke.mockReset().mockResolvedValue({ ok: true })
  read.mockReset().mockResolvedValue(text)
})

describe('saved Play checks', () => {
  it('keeps checks under tests and rejects paths that fetch could normalize elsewhere', async () => {
    expect(checkFile(path)).toBe(true)
    for (const bad of ['.bad', 'bad/name', '..\\secrets', 'a:b', 'x'.repeat(250)]) {
      await expect(loadCheck('tests/' + bad + '.playcheck.json')).rejects.toThrow()
    }
    expect(read).not.toHaveBeenCalled()
    expect(newCheckPath('NUL', [])).toBe('tests/check-nul.playcheck.json')
    expect(newCheckPath('Market order', [path.toUpperCase()])).toBe('tests/market-order-2.playcheck.json')
  })

  it('creates a separate file without replacing an existing name, then reads it back', async () => {
    const copy = await saveCheck(project.path, check, [path], null)
    if (copy === 'conflict') throw new Error('Expected a separate file')
    expect(copy.path).toBe('tests/market-order-2.playcheck.json')
    expect(invoke).toHaveBeenCalledWith('project:makeFiles', [{ path: copy.path, text: copy.text }])
    read.mockResolvedValueOnce(copy.text)
    expect(await loadCheck(copy.path)).toEqual(copy)
  })

  it('keeps the original filename across name changes and skips unchanged writes', async () => {
    expect(await saveCheck(project.path, check, [path], original)).toBe(original)
    expect(invoke).not.toHaveBeenCalled()
    const changed = { ...check, name: 'Check the stall' }
    expect(await saveCheck(project.path, changed, [path], original)).toMatchObject({ check: changed, path })
    expect(invoke).toHaveBeenCalledWith('project:writeFile', path, JSON.stringify(changed, null, 2) + '\n', undefined, { projectPath: project.path, text })
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('keeps external edits, removed files, and files in other projects untouched', async () => {
    const changed = { ...check, name: 'Market order again' }
    for (const external of [text + ' ', null]) {
      read.mockResolvedValueOnce(external)
      expect(await saveCheck(project.path, check, [path], original)).toBe('conflict')
    }
    await expect(saveCheck('/other', changed, [path], original)).rejects.toThrow('project changed')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('offers a copy when a staged edit conflicted and reports unrelated failures', async () => {
    const changed = { ...check, name: 'Market order again' }
    invoke.mockResolvedValueOnce({ ok: false, conflict: true, error: 'Changed' })
      .mockResolvedValueOnce({ ok: false, error: 'Disk is full.' })
    expect(await saveCheck(project.path, changed, [path], original)).toBe('conflict')
    await expect(saveCheck(project.path, changed, [path], original)).rejects.toThrow('Disk is full.')
    expect(read).not.toHaveBeenCalled()
  })

  it('reports broken files, invalid edits and write failures', async () => {
    read.mockResolvedValueOnce('{').mockResolvedValueOnce('{}').mockResolvedValueOnce(null)
    for (let n = 0; n < 3; n++) await expect(loadCheck(path)).rejects.toThrow(path)
    await expect(saveCheck(project.path, { ...check, steps: [] }, [path], original)).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
    invoke.mockResolvedValueOnce({ ok: false, error: 'Disk is full.' })
    await expect(saveCheck(project.path, check, [], null)).rejects.toThrow('Disk is full.')
  })
})
