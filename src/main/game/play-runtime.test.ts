import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { splitPhysics } from './play-runtime'

it('streams the installed Rapier binary unchanged from an immutable Play path', async () => {
  const dir = resolve(import.meta.dirname, '../../../node_modules/@dimforge/rapier3d-compat/dist')
  const source = await readFile(resolve(dir, 'rapier.mjs'), 'utf8')
  const split = splitPhysics(source)
  expect(split?.name).toMatch(/^play-physics-[0-9a-f]{16}\.wasm$/)
  expect(split?.code).toContain('module_or_path:new URL("./' + split!.name + '",import.meta.url)')
  expect(split?.code).not.toContain('AGFzbQ')
  const original = await readFile(resolve(dir, 'rapier_wasm3d_bg.wasm'))
  expect(original.equals(Buffer.from(await split!.bytes.arrayBuffer()))).toBe(true)
})

it('leaves unrecognized, damaged and ambiguous initializers embedded', () => {
  const code = 'init({module_or_path:compat.toByteArray("AGFzbQEAAAA=").buffer})'
  expect(splitPhysics(code)).toBeDefined()
  for (const other of [code + code, code.replace('compat.', ''), code.replace('EAAAA=', '%'), 'init({})']) {
    expect(splitPhysics(other)).toBeUndefined()
  }
})
