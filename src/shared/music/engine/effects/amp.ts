import { cabinetResponse, GuitarAmp, type AmpSettings } from '../dsp/amp'
import { partitionedConvolve } from '../dsp/convolution'
import type { AmpFx } from '../spec/schema'
import { dbToGain, type RenderContext, type Stereo } from '../types'
import { blend, mixValue, scalar } from './common'

/** Seconds a cabinet rings on. */
export const AMP_TAIL = 0.06

/** The settings of an amp effect with its defaults filled in. */
export function ampSettings(fx: Partial<AmpSettings> & Pick<AmpSettings, 'model'>): AmpSettings {
  const { model, drive = 5, bass = 5, mid = 5, treble = 5, presence = 5 } = fx
  return { model, drive, bass, mid, treble, presence }
}

/** Left and right are two amplifiers; a sound that is the same in both goes through one. */
export function applyAmp(buf: Stereo, fx: AmpFx, ctx: RenderContext): void {
  const mix = mixValue(fx, ctx)
  if (!mix) return
  const rate = ctx.sampleRate
  const settings = ampSettings(fx)
  const cabinet = fx.cabinet ?? (fx.model === 'clean' ? 'open' : 'closed')
  const response = cabinet === 'none' ? null : cabinetResponse(cabinet, fx.tone ?? 5, rate)
  const level = dbToGain(scalar(fx.level, 0, -60, 24, ctx, 'amp.level'))
  const run = (x: Float32Array): Float32Array => {
    let y = new GuitarAmp(settings, rate).runAll(x)
    if (response) y = partitionedConvolve(y, response, x.length)
    for (let i = 0; i < y.length; i++) y[i] = y[i]! * level
    return y
  }
  const same = buf.L.every((v, i) => v === buf.R[i])
  const L = run(buf.L)
  blend(buf, L, same ? L : run(buf.R), mix)
}
