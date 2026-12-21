// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { DuckFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { EnvelopeFollower } from '../dsp/envelope';
import { mixValue, scalar } from './common';
export function applyDuck(buf: Stereo, fx: DuckFx, ctx: RenderContext): void {
  const key=ctx.getKey?.(fx.key);if(!key){ctx.warn(`duck: missing sidechain key "${fx.key}"; passing through`);return;}
  const mix=mixValue(fx,ctx);if(!mix)return;
  const amount=scalar(fx.amount,6,0,60,ctx,'duck.amount'),attack=scalar(fx.attack,.005,.00001,2,ctx,'duck.attack'),release=scalar(fx.release,.15,.001,10,ctx,'duck.release');
  const env=new EnvelopeFollower(ctx.sampleRate,attack,release);
  const same=key.sampleRate===ctx.sampleRate,kn=key.L.length,dbLn=Math.LN10/20;
  for(let i=0;i<buf.L.length;i++){
    let l: number,r: number;
    if(same){l=i<kn?key.L[i]:0;r=i<kn?key.R[i]:0;} // f = 0: identical to the interpolation below
    else{
      const pos=i*key.sampleRate/ctx.sampleRate,j=Math.floor(pos),f=pos-j;
      l=(key.L[j]??0)*(1-f)+(key.L[j+1]??0)*f;r=(key.R[j]??0)*(1-f)+(key.R[j+1]??0)*f;
    }
    const e=env.process(Math.max(Math.abs(l),Math.abs(r)));
    // e = 0 → exactly unity gain; otherwise exp() for pow() (same value to ~1 ulp).
    const g=e===0?1:1+mix*(Math.exp(-amount*Math.min(1,e*2)*dbLn)-1);
    buf.L[i]*=g;buf.R[i]*=g;
  }
}
