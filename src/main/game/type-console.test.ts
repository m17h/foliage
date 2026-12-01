import { describe, expect, it } from 'vitest'
import type { GameBuildInfo, GameTypesInfo } from '@shared/ipc'
import type { TypeCheckResult } from './type-check'
import { CONSOLE_TYPE_ERRORS, consoleTypes, createConsoleTypeChecker } from './type-console'

const build = (id: number, ok = true, projectPath = '/p'): GameBuildInfo => ({
  projectPath,
  result: { id, ok, errors: ok ? [] : [{ text: 'x' }], warnings: [], durationMs: 1, behaviorFiles: [] },
  hash: ok ? `h${id}` : null,
  latestOkId: ok ? id : null,
  trigger: 'change',
})
const err = (line: number, file = 'behaviors/a.ts') => ({ file, line, column: 1, code: 2339, text: `e${line}` })
const result = (errors: TypeCheckResult['errors'], checked = true): TypeCheckResult => ({ checked, errors, durationMs: 1 })

describe('the Console list from a type check', () => {
  it('caps the list, counts all, drops codes and places the build already warned about', () => {
    const many = Array.from({ length: CONSOLE_TYPE_ERRORS + 7 }, (_, i) => err(i + 1))
    const out = consoleTypes('/p', 3, result(many), [{ text: 'w', file: 'behaviors/a.ts', line: 1 }])
    expect(out.total).toBe(CONSOLE_TYPE_ERRORS + 6)
    expect(out.errors).toHaveLength(CONSOLE_TYPE_ERRORS)
    expect(out.errors[0]).toEqual({ file: 'behaviors/a.ts', line: 2, column: 1, text: 'e2' })
    expect(consoleTypes('/p', 3, result([], false))).toEqual({ projectPath: '/p', buildId: 3, checked: false, errors: [], total: 0 })
  })
})

describe('when the Console type check runs', () => {
  const setup = () => {
    const sent: GameTypesInfo[] = []
    const calls: string[] = []
    const waiters: Array<(r: TypeCheckResult | null) => void> = []
    const checker = createConsoleTypeChecker(
      (path) => {
        calls.push(path)
        return new Promise((resolve) => waiters.push(resolve))
      },
      (info) => sent.push(info),
    )
    const finish = async (r: TypeCheckResult | null) => {
      waiters.shift()!(r)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return { sent, calls, checker, finish }
  }

  it('checks successful builds only, one at a time, and reports the newest build of a burst', async () => {
    const { sent, calls, checker, finish } = setup()
    checker.afterBuild(build(1, false))
    expect(calls).toHaveLength(0)
    checker.afterBuild(build(2))
    checker.afterBuild(build(3))
    checker.afterBuild(build(4))
    expect(calls).toHaveLength(1)
    await finish(result([err(1)]))
    // Build 2's result is stale (4 is waiting): only the check after 4 reports.
    expect(sent).toHaveLength(0)
    expect(calls).toHaveLength(2)
    await finish(result([err(9)]))
    expect(sent).toEqual([{ projectPath: '/p', buildId: 4, checked: true, errors: [{ file: 'behaviors/a.ts', line: 9, column: 1, text: 'e9' }], total: 1 }])
    expect(checker.latest('/p')?.buildId).toBe(4)
    expect(checker.latest('/other')).toBeNull()
  })

  it('a check that cannot run reports nothing, and nothing after dispose', async () => {
    const { sent, checker, finish } = setup()
    checker.afterBuild(build(1))
    await finish(null)
    checker.afterBuild(build(2))
    await finish(result([], false))
    expect(sent).toHaveLength(0)
    checker.afterBuild(build(3))
    checker.dispose()
    await finish(result([err(1)]))
    expect(sent).toHaveLength(0)
  })

  it('a clean check is sent too, so old problems clear', async () => {
    const { sent, checker, finish } = setup()
    checker.afterBuild(build(5))
    await finish(result([]))
    expect(sent).toEqual([{ projectPath: '/p', buildId: 5, checked: true, errors: [], total: 0 }])
  })
})
