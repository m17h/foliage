// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { WidenerFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { Biquad } from '../dsp/biquad';
import { mixValue, scalar } from './common';
export function applyWidener(buf: Stereo, fx: WidenerFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx),width=scalar(fx.width,1,0,4,ctx,'widener.width'),bass=scalar(fx.bassMono,150,0,ctx.sampleRate*.49,ctx,'widener.bassMono');
  if(!mix)return;
  // A true highpass on the side avoids the crossover boost of subtracting a phase-shifted lowpass.
  const high1=new Biquad(ctx.sampleRate,'highpass',Math.max(1,bass),.5411961),high2=new Biquad(ctx.sampleRate,'highpass',Math.max(1,bass),1.306563);
  for(let i=0;i<buf.L.length;i++){
    const mid=(buf.L[i]+buf.R[i])*.5,side=(buf.L[i]-buf.R[i])*.5;
    const s=(bass>0?high2.process(high1.process(side)):side)*width;
    buf.L[i]+=(mid+s-buf.L[i])*mix;buf.R[i]+=(mid-s-buf.R[i])*mix;
  }
}
