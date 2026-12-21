// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { TransientFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { dbToGain } from '../types';
import { EnvelopeFollower, OnePoleSmoother } from '../dsp/envelope';
import { mixValue, scalar } from './common';
export function applyTransient(buf: Stereo, fx: TransientFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx);if(!mix)return;
  const attack=scalar(fx.attack,0,-36,24,ctx,'transient.attack'),sustain=scalar(fx.sustain,0,-36,24,ctx,'transient.sustain');
  const fast=new EnvelopeFollower(ctx.sampleRate,.001,.025),slow=new EnvelopeFollower(ctx.sampleRate,.025,.18),smooth=new OnePoleSmoother(ctx.sampleRate,.0005,0);
  for(let i=0;i<buf.L.length;i++){
    const x=Math.max(Math.abs(buf.L[i]),Math.abs(buf.R[i])),f=fast.process(x),s=slow.process(x);
    const onset=Math.max(0,f-s)/Math.max(1e-7,f),activity=Math.min(1,Math.max(f,s)*1e5);
    const g=1+mix*(dbToGain(smooth.process(activity*(attack*onset+sustain*(1-onset))))-1);
    buf.L[i]*=g;buf.R[i]*=g;
  }
}
