// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { EqFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { Biquad } from '../dsp/biquad';
import { blend, mixValue, scalar } from './common';
export function applyEq(buf: Stereo, fx: EqFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx);if(!mix)return;
  const L=buf.L.slice(),R=buf.R.slice();
  for(const b of fx.bands){
    const f=scalar(b.freq,1000,1,ctx.sampleRate*.49,ctx,'eq.freq'),q=scalar(b.q,1,.05,30,ctx,'eq.q'),g=scalar(b.gain,0,-48,48,ctx,'eq.gain');
    new Biquad(ctx.sampleRate,b.type,f,q,g).processBuffer(L);new Biquad(ctx.sampleRate,b.type,f,q,g).processBuffer(R);
  }
  blend(buf,L,R,mix);
}
