// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { RingModFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { at, control, mixValue } from './common';
export function applyRingMod(buf: Stereo, fx: RingModFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx);if(!mix)return;
  const freq=control(fx.freq,buf.L.length,ctx,440,0,ctx.sampleRate*.49,'ringmod.freq','hz');let phase=0;
  for(let i=0;i<buf.L.length;i++){
    const g=1-mix+mix*Math.sin(phase);buf.L[i]*=g;buf.R[i]*=g;
    phase+=2*Math.PI*at(freq,i)/ctx.sampleRate;phase%=2*Math.PI;
  }
}
