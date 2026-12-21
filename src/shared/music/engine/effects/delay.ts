// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { DelayFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { timeValToSeconds } from '../render/params';
import { Biquad } from '../dsp/biquad';
import { FractionalDelay } from '../dsp/delay';
import { bounded, mixValue, scalar } from './common';

export function delayTail(fx: DelayFx, ctx: RenderContext): number {
  const time=bounded(timeValToSeconds(fx.time,ctx.tempo,.25),1/ctx.sampleRate,10,ctx,'delay.time');
  const feedback=scalar(fx.feedback,.35,0,.95,ctx,'delay.feedback');
  return Math.min(10,time*(feedback>0?1+Math.ceil(Math.log(.001)/Math.log(feedback)):1));
}
export function applyDelay(buf: Stereo, fx: DelayFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx,.3);if(!mix)return;
  const sr=ctx.sampleRate,time=bounded(timeValToSeconds(fx.time,ctx.tempo,.25),1/sr,10,ctx,'delay.time'),d=time*sr;
  const feedback=scalar(fx.feedback,.35,0,.95,ctx,'delay.feedback');
  const lo=scalar(fx.lowCut,150,0,sr*.49,ctx,'delay.lowCut'),hi=scalar(fx.highCut,6000,20,sr*.49,ctx,'delay.highCut');
  const delays=[new FractionalDelay(d+8,'linear'),new FractionalDelay(d+8,'linear')];
  const hp=[new Biquad(sr,'highpass',Math.max(1,lo)),new Biquad(sr,'highpass',Math.max(1,lo))],lp=[new Biquad(sr,'lowpass',hi),new Biquad(sr,'lowpass',hi)];
  const phase=ctx.rng.fork('delay.modulation').next()*Math.PI*2;
  // Wow LFO: exact sin every 64 samples, phasor rotation in between (≤ ~1e-14 off).
  const wInc=2*Math.PI*.37/sr,wc=Math.cos(wInc),ws=Math.sin(wInc);let s=0,c=1;
  for(let i=0;i<buf.L.length;i++){
    if((i&63)===0){const a=2*Math.PI*.37*i/sr+phase;s=Math.sin(a);c=Math.cos(a);}
    // The first repeat is exact (sync stays tight); wow/flutter is confined to the recirculating path.
    const l=delays[0].read(d),r=delays[1].read(d),w=.35*s;
    {const ns=s*wc+c*ws;c=c*wc-s*ws;s=ns;}
    let fl=delays[0].read(Math.max(1,d+w)),fr=delays[1].read(Math.max(1,d-w));
    if(lo>0){fl=hp[0].process(fl);fr=hp[1].process(fr);}fl=lp[0].process(fl);fr=lp[1].process(fr);
    const x=buf.L[i],y=buf.R[i];
    if(fx.pingpong){delays[0].push((x+y)*.5+fr*feedback);delays[1].push(fl*feedback);}
    else{delays[0].push(x+fl*feedback);delays[1].push(y+fr*feedback);}
    buf.L[i]=x*(1-mix)+l*mix;buf.R[i]=y*(1-mix)+r*mix;
  }
}
