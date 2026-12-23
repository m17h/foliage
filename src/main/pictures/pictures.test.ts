import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readDrawing, type Drawing } from './draw-policy'
import { insidePath, namedFiles, paintPictures, type Draw } from './tool'

const PNG = (tail: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, tail])
let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-pictures-'))
  await mkdir(join(root, 'art'))
  await writeFile(join(root, 'art/ref.png'), PNG(9))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const gives = (tail: number, seen: string[] = []): Draw => async (_file, _code, files) => {
  seen.push(...files.keys())
  return { ok: true, pictures: [{ path: 'sky.png', width: 2, height: 2, bytes: PNG(tail) }, { path: 'assets/ui/card.png', width: 1, height: 1, bytes: PNG(tail) }], sheet: null, logs: [] }
}
const SCRIPT = 'export default async (paint) => { await paint.image("art/ref.png"); paint.save("sky.png", paint.canvas(2)) }'

it('saves the script and its pictures, replaces its own, and never what somebody else made or changed', async () => {
  const seen: string[] = []
  const first = await paintPictures(root, { script_path: 'art/back.draw.js', script: SCRIPT }, gives(1, seen))
  expect(first.text).toContain('art/sky.png 2 × 2')
  expect(first.text).toContain('assets/ui/card.png')
  expect(seen).toEqual(['art/ref.png'])
  await paintPictures(root, { script_path: 'art/back.draw.js' }, gives(2))
  expect((await readFile(join(root, 'art/sky.png')))[7]).toBe(2)
  await writeFile(join(root, 'art/sky.png'), PNG(7))
  const third = await paintPictures(root, { script_path: 'art/back.draw.js' }, gives(3))
  expect(third.text).toMatch(/Left as they are.*art\/sky\.png \(changed since this script made it\)/)
  expect((await readFile(join(root, 'art/sky.png')))[7]).toBe(7)
  expect((await readFile(join(root, 'assets/ui/card.png')))[7]).toBe(3)
  const other = await paintPictures(root, { script_path: 'art/other.draw.js', script: SCRIPT }, gives(4))
  expect(other.text).toContain('not made by this script')
})

it('stays inside the project and checks what comes back', async () => {
  expect(insidePath(root, '../x.png')).toBeNull()
  expect(insidePath(root, '.foliage/x.png')).toBeNull()
  expect(insidePath(root, 'C:/x.png')).toBeNull()
  await expect(paintPictures(root, { script_path: '../x.draw.js', script: SCRIPT }, gives(1))).rejects.toThrow(/in the project/)
  await expect(paintPictures(root, { script_path: 'art/none.draw.js' }, gives(1))).rejects.toThrow(/There is no art\/none/)
  await expect(paintPictures(root, { script_path: 'art/bad.draw.js', script: 'export default (' }, gives(1))).rejects.toThrow(/art\/bad\.draw\.js:1/)
  expect(namedFiles(['paint.image("./a/b.png"); paint.font(\'c.ttf\')'])).toEqual(['a/b.png', 'c.ttf'])
  const where = { code: '', where: (line: number) => ({ file: 'art/a.js', line }) }
  const failed = readDrawing({ ok: false, error: 'boom', at: [{ line: 5, column: 1 }] }, 'art/a.js', where, 1000) as Extract<Drawing, { ok: false }>
  expect(failed.error).toBe('art/a.js:4: boom')
  expect(readDrawing({ ok: true, pictures: [{ path: 'a.png', bytes: new Uint8Array([1]) }] }, 'art/a.js', where, 1000).ok).toBe(false)
})

it('hands over a picture whose name the script puts together, with its folder, and saves beside or above the script', async () => {
  await mkdir(join(root, 'art/world'))
  for (const name of ['a.png', 'b.png']) await writeFile(join(root, 'art/world', name), PNG(1))
  const seen: string[][] = []
  const asks: Draw = async (_file, _code, files) => {
    seen.push([...files.keys()])
    if (!files.has('art/world/b.png')) return { ok: false, error: 'missing', missing: '../world/b.png' }
    return { ok: true, pictures: [{ path: '../ui/title.png', width: 1, height: 1, bytes: PNG(1) }], sheet: null, logs: [] }
  }
  const { text } = await paintPictures(root, { script_path: 'art/src/all.draw.js', script: SCRIPT.replace('"art/ref.png"', '`../world/${"b"}.png`') }, asks)
  expect(seen).toEqual([[], ['art/world/b.png', 'art/world/a.png']])
  expect(text).toContain('art/ui/title.png 1 × 1')
  await expect(paintPictures(root, { script_path: 'art/src/none.draw.js', script: SCRIPT }, async () => ({ ok: false, error: 'There is no x', missing: '../../../x.png' }))).rejects.toThrow('There is no x')
})
