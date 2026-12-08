/**
 * Vitest global setup (vitest.config.ts): every test run gets its own temp folder,
 * <temp>/foliage-vitest-XXXXXX, which the OS temp variables point at while the tests run (the
 * test workers and any program a test starts inherit it), and which is removed when the run
 * ends, whether the tests passed or not. Tests still remove their own temp folders; this catches
 * whatever a failing or interrupted test leaves behind. A run killed outright leaves the folder;
 * `npm run clean` removes it later.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanupOnExit, removeTree } from './housekeeping.mjs'

const NAMES = ['TEMP', 'TMP', 'TMPDIR']

export default function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'foliage-vitest-'))
  const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]))
  for (const name of NAMES) process.env[name] = dir
  const teardown = cleanupOnExit(() => {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    }
    const left = removeTree(dir)
    if (left.failed.length) console.warn(`Could not remove ${left.failed.length} test temp file(s) in ${dir} (still in use?).`)
  })
  return teardown
}
