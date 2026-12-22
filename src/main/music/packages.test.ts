import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { gatherProgram, readProgram } from '@shared/program/code'
import { isPackage, packagesIn, packageSources } from '@shared/program/packages'
import { creditsText } from '@shared/music/sources'
import { readPackage } from './packages'
import { bundleProgram } from './program-bundle'

let root = ''
const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-packages-'))
  await put('node_modules/scales/package.json', JSON.stringify({ name: 'scales', version: '1.2.0', license: 'MIT', author: 'Ada <a@b.c>', module: 'index.js', dependencies: { tiny: '1' } }))
  await put('node_modules/scales/index.js', "import two from 'tiny'\nexport const fifth = (hz) => hz * 3 / two\nexport default { name: 'scales' }")
  await put('node_modules/tiny/package.json', JSON.stringify({ name: 'tiny', version: '1.0.0', license: 'ISC', main: 'main.js' }))
  await put('node_modules/tiny/main.js', 'module.exports = 2')
  await put('node_modules/@me/old/package.json', JSON.stringify({ name: '@me/old', version: '0.1.0', main: 'old.js' }))
  await put('node_modules/@me/old/old.js', 'exports.gain = 0.5')
  await put('node_modules/disk/package.json', JSON.stringify({ name: 'disk', version: '1.0.0', main: 'd.js' }))
  await put('node_modules/disk/d.js', "module.exports = require('fs').readFileSync")
})
afterEach(() => rm(root, { recursive: true, force: true }))

const files = (code: string) => readProgram('music/a.js', (file) => (isPackage(file) ? readPackage(root, file) : file === 'music/a.js' ? code : null))
const run = (code: string): unknown => new Function(`${code}\nreturn __foliageProgram.default()`)()

it('a program uses packages installed in the project, new and old style, and names them', async () => {
  const all = await files("import { fifth } from 'scales'\nimport names from 'scales'\nimport { gain } from '@me/old'\nexport default () => [fifth(200), names.name, gain]")
  expect(Object.keys(all)).toEqual(['music/a.js', 'npm:scales', 'npm:@me/old'].sort((a, b) => Object.keys(all).indexOf(a) - Object.keys(all).indexOf(b)))
  const { code } = await bundleProgram('music/a.js', all)
  expect(run(code)).toEqual([300, 'scales', 0.5])
  expect(packagesIn(all).map((p) => `${p.name} ${p.licence}`).sort()).toEqual(['@me/old ', 'scales MIT', 'tiny ISC'])
  const credits = creditsText('My game', [{ name: 'Theme', sources: packageSources(all) }])!
  expect(credits).toContain('scales 1.2.0, by Ada\nLicence: MIT')
  expect(credits).toContain('Heard in: Theme')
})

it('says what to do about one that is not installed, and why one cannot be used', async () => {
  await expect(files("import x from 'tonal'\nexport default x").then((all) => bundleProgram('music/a.js', all))).rejects.toThrow(/npm install tonal/)
  const all = await files("import read from 'disk'\nexport default () => read")
  const { code } = await bundleProgram('music/a.js', all)
  expect(() => run(code)).toThrow(/"disk" cannot be used in a sound program.*fs/)
  expect(await readPackage(root, 'npm:../../secrets')).toBeNull()
  // A package is looked for only after the project's own files.
  expect(gatherProgram('a.js', (file) => (file === 'a.js' ? "import 'b'" : file === 'b.js' ? '1' : null)).files).toEqual({ 'a.js': "import 'b'", 'b.js': '1' })
})
