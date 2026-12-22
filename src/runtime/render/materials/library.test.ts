import { afterEach, describe, expect, it, vi } from 'vitest'
import { Texture, TextureLoader } from 'three'
import { MaterialLibrary } from './library'

afterEach(() => vi.restoreAllMocks())

describe('waiting for materials before their shaders are made', () => {
  it('waits for the file and then its picture, so only the finished material is compiled', async () => {
    let loaded: (() => void) | undefined
    vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(((_url: string, onLoad: () => void) => {
      loaded = onLoad
      return new Texture()
    }) as never)
    let read: ((text: string) => void) | undefined
    const library = new MaterialLibrary({ url: (p) => p, read: () => new Promise((resolve) => { read = resolve }) })
    const material = library.get('assets/wall.material.json')
    expect(material.userData.loading).toBe(true)
    let settled = false
    const waiting = library.whenSettled().then(() => { settled = true })
    read!(JSON.stringify({ map: 'assets/wall.png' }))
    await vi.waitFor(() => expect(loaded).toBeDefined())
    expect(settled).toBe(false)
    expect(material.map).toBeNull()
    expect(material.userData.loading).toBe(true)
    loaded!()
    await waiting
    expect(material.map).not.toBeNull()
    expect(material.userData.loading).toBe(false)
  })

  it('does not wait for a picture that cannot be loaded, for built-in materials, or for ever', async () => {
    let fail: (() => void) | undefined
    vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(((_url: string, _l: unknown, _p: unknown, onError: () => void) => {
      fail = onError
      return new Texture()
    }) as never)
    const library = new MaterialLibrary({ url: (p) => p, read: async () => JSON.stringify({ map: 'assets/gone.png' }), onError: () => {} })
    const material = library.get('assets/wall.material.json')
    await vi.waitFor(() => expect(fail).toBeDefined())
    const early = await library.whenSettled(20)
    expect(early).toBeUndefined()
    expect(material.userData.loading).toBe(true)
    fail!()
    expect(material.userData.loading).toBe(false)
    const slow = new MaterialLibrary({ url: (p) => p, read: () => new Promise(() => {}) })
    slow.get('assets/slow.material.json')
    slow.release('assets/slow.material.json', false, 'none')
    await slow.whenSettled(10)
  })
})
