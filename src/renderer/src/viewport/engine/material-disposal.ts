import type { Material, WebGLRenderer } from 'three'

// Three's compileAsync checks only the current program of each material.
// A different variant (e.g. instancing, or a helper drawn into another target)
// may still be linking when the scene goes away. Chromium can keep polling
// those programs even after deleteProgram, causing GL_INVALID_VALUE.
type Program = { usedTimes: number; program?: unknown; isReady?(): boolean }

/** Retire only the last owner of a program that is still linking. The scene
 * and editor can change immediately. One timer per viewport, bounded even
 * if a driver never reports completion. */
export class MaterialDisposal {
  private readonly waiting = new Map<Material, number>()
  private timer?: ReturnType<typeof setTimeout>

  constructor(private readonly renderer: WebGLRenderer) {}

  private linking(material: Material): boolean {
    const properties = this.renderer.properties
    if (!properties.has(material)) return false
    const { programs } = properties.get(material) as { programs?: Map<string, Program> }
    if (programs) for (const program of programs.values()) {
      if (program.usedTimes === 1 && program.program && program.isReady?.() === false) return true
    }
    return false
  }

  readonly retire = (material: Material): void => {
    if (this.waiting.has(material)) return
    if (!this.linking(material)) return material.dispose()
    this.waiting.set(material, performance.now() + 2000)
    if (!this.timer) this.timer = setTimeout(this.poll, 20)
  }

  private readonly poll = (): void => {
    const now = performance.now()
    for (const [material, deadline] of this.waiting) {
      if (now < deadline && this.linking(material)) continue
      this.waiting.delete(material)
      material.dispose()
    }
    this.timer = this.waiting.size ? setTimeout(this.poll, 20) : undefined
  }

  flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    for (const material of this.waiting.keys()) material.dispose()
    this.waiting.clear()
  }
}
