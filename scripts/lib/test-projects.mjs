/**
 * Small projects the tests play (src/test-projects/): never part of the app, unlike the demos.
 */
import { cpSync } from 'node:fs'
import { join, resolve } from 'node:path'

const source = resolve(import.meta.dirname, '../../src/test-projects')

/** Copies a test project into `parentDir` as `name`; returns the copy's folder, free to change. */
export function copyTestProject(id, parentDir, name = id) {
  const folder = join(parentDir, name)
  cpSync(join(source, id), folder, { recursive: true, force: false, errorOnExist: true })
  return folder
}
