// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { GainFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { dbToGain } from '../types';
import { OnePoleSmoother } from '../dsp/envelope';
import { at, control, mixValue } from './common';
export function applyGain(buf: Stereo, fx: GainFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx),g=control(fx.gain,buf.L.length,ctx,0,-120,48,'gain.gain');if(!mix)return;
  if(typeof g==='number'){const v=1+mix*(dbToGain(g)-1);for(let i=0;i<buf.L.length;i++){buf.L[i]*=v;buf.R[i]*=v;}return;}
  const smooth=new OnePoleSmoother(ctx.sampleRate,.001,at(g,0));
  for(let i=0;i<buf.L.length;i++){const v=1+mix*(dbToGain(smooth.process(g[i]))-1);buf.L[i]*=v;buf.R[i]*=v;}
}
