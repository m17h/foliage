/**
 * Pixel snapping of sprites and tile maps is a patch of three's own shaders:
 * it must find the chunk it hooks into in the three.js version we ship (it
 * once looked for `<project>`, which three calls `<project_vertex>`, and
 * silently never snapped).
 */
import { DataTexture, ShaderLib } from 'three'
import { describe, expect, it } from 'vitest'
import { createSpriteMaterial } from './assets'
import { tileMaterial } from '../../tilemap/view'

function compiled(material: { onBeforeCompile: (shader: never, renderer: never) => void }, vertexShader: string): string {
  const shader = { vertexShader, fragmentShader: ShaderLib.basic.fragmentShader, uniforms: {} as Record<string, unknown> }
  material.onBeforeCompile(shader as never, null as never)
  return shader.vertexShader
}

describe('pixel snapping hooks into three', () => {
  it('unlit and lit pixel sprites snap their corner', () => {
    expect(compiled(createSpriteMaterial(null, null, false, true), ShaderLib.basic.vertexShader)).toContain('spriteCorner')
    expect(compiled(createSpriteMaterial(null, null, true, true), ShaderLib.standard.vertexShader)).toContain('spriteCorner')
  })

  it('smooth sprites do not snap', () => {
    expect(compiled(createSpriteMaterial(null, null, false, false), ShaderLib.basic.vertexShader)).not.toContain('spriteCorner')
  })

  it('tile maps snap their origin', () => {
    const map = new DataTexture(new Uint8Array(4), 1, 1)
    expect(compiled(tileMaterial(map, 1), ShaderLib.basic.vertexShader)).toContain('tileOrigin')
  })
})
