import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { changePackages, gamePackages, installMissing } from './packages'

/** A package archive as npm serves it: `package/<name>` files in a tar.gz. */
function archive(files: Record<string, string>): Buffer {
  const blocks = Object.entries(files).flatMap(([name, text]) => {
    const data = Buffer.from(text)
    const header = Buffer.alloc(512)
    header.write(`package/${name}`)
    header.write('0000644\0' + '0000000\0' + '0000000\0' + data.length.toString(8).padStart(11, '0') + '\0' + '00000000000\0' + ' '.repeat(8) + '0', 100)
    header.write('ustar\0' + '00', 257)
    header.write(header.reduce((sum, b) => sum + b, 0).toString(8).padStart(6, '0') + '\0 ', 148)
    return [header, data, Buffer.alloc((512 - data.length % 512) % 512)]
  })
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

// Stands in for the npm registry: `noise` needs `maths`, and wants three and a package nobody has.
const LIBRARY: Record<string, { version: string; extra?: object }[]> = {
  noise: [{ version: '1.0.0' }, { version: '2.0.0', extra: { license: 'MIT', description: 'Smooth noise', dependencies: { maths: '^1.0.0' }, peerDependencies: { three: '*', react: '*' }, scripts: { postinstall: 'node -e "require(\'fs\').writeFileSync(\'ran.txt\', \'\')"' } } }],
  maths: [{ version: '1.1.0' }],
}
let server: Server
let registry = ''
let root = ''
let dir = ''
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-packages-'))
  const packed = new Map<string, Buffer>()
  server = createServer((req, res) => {
    const path = decodeURIComponent(req.url ?? '').slice(1)
    if (packed.has(path)) return res.end(packed.get(path))
    const versions = LIBRARY[path]
    if (!versions) return res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not found"}')
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      name: path, 'dist-tags': { latest: versions.at(-1)!.version },
      versions: Object.fromEntries(versions.map(({ version, extra }) => {
        const manifest = { name: path, version, main: 'index.js', ...extra }
        const file = archive({ 'package.json': JSON.stringify(manifest), 'index.js': 'export default 1' })
        packed.set(`${path}-${version}.tgz`, file)
        return [version, { ...manifest, dist: { tarball: `${registry}${path}-${version}.tgz`, integrity: `sha512-${createHash('sha512').update(file).digest('base64')}` } }]
      })),
    }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
afterAll(async () => {
  server.close()
  server.closeAllConnections()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})
beforeEach(async () => { dir = await mkdtemp(join(root, 'game-')) })
const options = () => ({ registry, cache: join(root, 'cache') })
const manifest = async () => JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as { dependencies?: object; name?: string }

it('adds a package with what it needs, runs none of its scripts, and says what is missing', async () => {
  const { packages, notes } = await changePackages(dir, { add: ['noise'] }, options())
  expect(packages).toEqual([{ name: 'noise', version: '2.0.0', description: 'Smooth noise', license: 'MIT' }])
  expect(notes).toEqual(['noise also needs "react", which the game doesn\'t have yet.'])
  expect(existsSync(join(dir, 'node_modules', 'maths', 'index.js'))).toBe(true)
  expect(existsSync(join(dir, 'node_modules', 'noise', 'ran.txt'))).toBe(false)
  expect((await manifest()).dependencies).toEqual({ noise: '^2.0.0' })
}, 60_000)

it('takes a version, keeps the rest of package.json, and removes again', async () => {
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'my-game', scripts: { test: 'x' }, devDependencies: { maths: '1' } }))
  expect((await changePackages(dir, { add: ['noise@1.0.0'] }, options())).packages[0]).toMatchObject({ version: '1.0.0' })
  expect(await manifest()).toMatchObject({ name: 'my-game', scripts: { test: 'x' }, devDependencies: { maths: '1' } })
  expect((await changePackages(dir, { remove: ['noise'] }, options())).packages).toEqual([])
  expect(existsSync(join(dir, 'node_modules', 'noise'))).toBe(false)
  // The user's own tools stay.
  expect(existsSync(join(dir, 'node_modules', 'maths'))).toBe(true)
  await expect(changePackages(dir, { remove: ['noise'] }, options())).rejects.toThrow('no package "noise"')
}, 60_000)

it.each([
  ['three', 'already provides'], ['git+https://example.com/x.git', 'not a package name'], ['../outside', 'not a package name'],
  ['noise@npm:maths', 'not a package name'], ['noise@http://127.0.0.1/x.tgz', 'not a package name'], ['--registry=x', 'not a package name'],
  ['unheard-of', 'no package by that name'], ['noise@9', 'version does not exist'],
])('refuses %s', async (name, why) => {
  await expect(changePackages(dir, { add: [name] }, options())).rejects.toThrow(why)
  expect(existsSync(join(dir, 'package.json'))).toBe(false)
}, 60_000)

it('downloads what the game lists when a build misses it, once the user agreed, without touching its list', async () => {
  const text = '{"dependencies":{"noise":"^1.0.0"}}'
  await writeFile(join(dir, 'package.json'), text)
  const missing = (name: string) => [{ text: `Package "${name}" was not found. Add it to the game` }]
  expect(await installMissing(dir, missing('other'), options())).toBe(false)
  expect(await gamePackages(dir)).toMatchObject([{ name: 'noise', version: null }])
  // An AI may have written that list: nothing is downloaded before the user agreed to it.
  const fresh = { ...options(), cache: join(dir, '..', `cache-${Date.now()}`) }
  await expect(installMissing(dir, missing('noise'), fresh)).rejects.toThrow('File › Packages')
  expect(existsSync(join(dir, 'node_modules'))).toBe(false)
  await changePackages(dir, {}, fresh)
  await rm(join(dir, 'node_modules'), { recursive: true })
  expect(await installMissing(dir, missing('noise'), fresh)).toBe(true)
  expect(await gamePackages(dir)).toMatchObject([{ name: 'noise', version: '1.0.0' }])
  expect(await readFile(join(dir, 'package.json'), 'utf8')).toBe(text)
  expect(existsSync(join(dir, 'package-lock.json'))).toBe(false)
}, 60_000)

it('keeps packages put in node_modules by hand', async () => {
  const mine = join(dir, 'node_modules', '@me', 'mylib')
  await mkdir(mine, { recursive: true })
  await writeFile(join(mine, 'package.json'), '{"name":"@me/mylib","version":"1.0.0"}')
  await changePackages(dir, { add: ['noise@1.0.0'] }, options())
  await changePackages(dir, { add: ['maths'] }, options())
  expect((await changePackages(dir, { remove: ['noise'] }, options())).packages).toMatchObject([{ name: 'maths', version: '1.1.0' }])
  expect(existsSync(join(mine, 'package.json'))).toBe(true)
  expect(existsSync(join(dir, 'node_modules', 'noise'))).toBe(false)
}, 60_000)

it('stops when the reply is stopped, and leaves a broken package.json alone', async () => {
  const controller = new AbortController()
  const adding = changePackages(dir, { add: ['noise'] }, { ...options(), signal: controller.signal })
  controller.abort()
  await expect(adding).rejects.toThrow('Stopped')
  await writeFile(join(dir, 'package.json'), '{ oops')
  await expect(changePackages(dir, { add: ['noise'] }, options())).rejects.toThrow('not valid JSON')
  expect(await readFile(join(dir, 'package.json'), 'utf8')).toBe('{ oops')
}, 60_000)
