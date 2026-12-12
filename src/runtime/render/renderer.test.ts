import { describe, expect, it } from 'vitest'
import { Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshPhysicalMaterial, MeshStandardMaterial, ShaderMaterial } from 'three'
import { needsStudioLight } from './renderer'

describe('studio lighting in a 2D scene', () => {
  it('checks the current materials, including a lit part of a multi-material mesh', () => {
    const mesh = new Mesh()
    const flat = new MeshBasicMaterial()
    mesh.material = [flat, new ShaderMaterial()]
    expect(needsStudioLight(mesh)).toBe(false)
    for (const material of [new MeshStandardMaterial(), new MeshPhysicalMaterial(), new MeshLambertMaterial(), new MeshPhongMaterial()]) {
      mesh.material = material
      expect(needsStudioLight(mesh)).toBe(true)
      mesh.material = [flat, material]
      expect(needsStudioLight(mesh)).toBe(true)
    }
    mesh.material = flat
    expect(needsStudioLight(mesh)).toBe(false)
  })
})
