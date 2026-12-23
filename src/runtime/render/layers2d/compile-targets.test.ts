import { expect, it } from 'vitest'
import { Mesh, Object3D, Scene, type WebGLRenderer } from 'three'
import { defaultLayer } from '@shared/layers2d/format'
import { Flat2DRenderer } from './compositor'

it('asks for shaders where each 2D layer is really drawn', () => {
  const flat = new Flat2DRenderer({} as WebGLRenderer, new Scene())
  flat.setScene({ layers: [defaultLayer({ id: 'world', name: 'World' }), defaultLayer({ id: 'light', name: 'Light' }), defaultLayer({ id: 'front', name: 'Front' })] } as never)
  const drawn = (flat as unknown as { drawnApart: Map<string, boolean> }).drawnApart
  drawn.set('world', false)
  drawn.set('light', true)
  const on = (layer: string) => {
    const parent = new Object3D()
    parent.userData.layer2d = layer
    const mesh = new Mesh()
    parent.add(mesh)
    return mesh
  }
  const [world, light, front] = [on('world'), on('light'), on('front')]
  const asked = (which: 'now' | 'other') => flat.compileTargets([world, light, front], 64, 32, which).map((t) => [t.target ? 'apart' : 'canvas', t.objects])
  // Nothing was drawn on the front layer yet: either way.
  expect(asked('now')).toEqual([['canvas', [world, front]], ['apart', [light, front]]])
  expect(asked('other')).toEqual([['canvas', [light]], ['apart', [world]]])
})
