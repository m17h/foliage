/**
 * Copies the bound picture (the canvas or the current render target) into a texture.
 *
 * Use this instead of `renderer.copyFramebufferToTexture`: three binds the texture to unit 0, but when
 * it is bound there already (it was read by the last draw) three leaves another unit active, and the
 * copy lands in whatever texture that unit holds: the picture read next is an old one, or another
 * texture is written over. Making unit 0 active first keeps the copy in its own texture.
 */
import type { FramebufferTexture, WebGLRenderer } from 'three'

export function copyPictureTo(renderer: WebGLRenderer, texture: FramebufferTexture): void {
  renderer.state.activeTexture(renderer.getContext().TEXTURE0)
  renderer.copyFramebufferToTexture(texture)
}
