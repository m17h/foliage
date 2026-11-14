/**
 * Cost of character animation: 1, 20 and 100 characters on the bundled pack
 * (UAL clips retargeted onto the stocky test character), each blending
 * locomotion by speed with an upper-body attack and flinches now and then.
 * Prints ms per frame for all of them (animator + stack + writing bones;
 * not rendering or skinning, which the GPU does).
 */
import { describe, expect, it } from 'vitest'
import { ModelComponentSchema } from '@shared/scene'
import { buildStocky } from '../../../../../scripts/test-models.mjs'
import { ModelAssets, ModelView } from '../index'
import { CharacterAnimator } from './character'

type Fs = { readFileSync(path: URL): Uint8Array; existsSync(path: URL): boolean }
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as Fs
const UAL = new URL('../../../../../resources/motion-packs/quaternius-ual1/UAL1_Standard.glb', import.meta.url)

describe.skipIf(!fs.existsSync(UAL))('animation cost', () => {
  it('measures 1, 20 and 100 animated characters', async () => {
    const files: Record<string, Uint8Array | string> = {
      'assets/k.glb': buildStocky(),
      'assets/k.motion.json': JSON.stringify({ libraries: ['assets/ual.glb'] }),
      'assets/ual.glb': fs.readFileSync(UAL),
    }
    const assets = new ModelAssets({
      url: (p) => p,
      io: {
        async fetchBinary(url: string) {
          const data = files[url.split('?')[0]!]
          if (data === undefined) throw new Error('file not found')
          const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        },
      },
    })
    await assets.whenSettled(['assets/k.glb'])
    const component = ModelComponentSchema.parse({ file: 'assets/k.glb', anchor: 'bottom', height: 1.8 })
    const results: Record<number, number> = {}
    let warm = 0
    for (const n of [1, 20, 100]) {
      const chars = Array.from({ length: n }, (_, i) => {
        const view = new ModelView(assets)
        view.apply(component)
        const anim = new CharacterAnimator(view)
        return { view, anim, phase: i * 0.37 }
      })
      const t0 = performance.now()
      for (const c of chars) c.anim.setup // assignment, clip analysis and retargeting happen once per model file
      warm = Math.max(warm, performance.now() - t0)
      const frame = (f: number) => {
        for (const c of chars) {
          const s = 3 + 3 * Math.sin(f / 60 + c.phase)
          c.anim.move(s, 0)
          if (f % 90 === Math.floor(c.phase * 10) % 90) c.anim.do('attack')
          if (f % 150 === 7) c.anim.hit()
          c.view.update(1 / 60)
        }
      }
      for (let f = 0; f < 120; f++) frame(f)
      const frames = 300
      const start = performance.now()
      for (let f = 0; f < frames; f++) frame(f)
      results[n] = (performance.now() - start) / frames
      for (const c of chars) c.view.dispose()
    }
    console.log(`animation cost (ms per frame, all characters): 1 → ${results[1]!.toFixed(3)}, 20 → ${results[20]!.toFixed(3)}, 100 → ${results[100]!.toFixed(3)}; first setup ${warm.toFixed(0)} ms`)
    expect(results[100]!).toBeLessThan(40)
  }, 120000)
})
