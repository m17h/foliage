// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { Num, Param } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { isStatic, num, paramArray, paramAt } from '../render/params';
import { clamp } from '../dsp/biquad';

export type Control = number | Float32Array;
export const at = (control: Control, i: number): number => typeof control==='number'?control:control[i];
export function bounded(x: number, lo: number, hi: number, ctx: RenderContext, name: string): number {
  const v=clamp(x,lo,hi);if(v!==x)ctx.warn(`${name} clamped to ${v} (${lo}..${hi})`);return v;
}
export function scalar(p: Num | undefined, def: number, lo: number, hi: number, ctx: RenderContext, name: string): number {
  return bounded(num(p,def),lo,hi,ctx,name);
}
export function control(p: Param | undefined, n: number, ctx: RenderContext, def: number, lo: number, hi: number, name: string, unit: 'linear'|'hz'='linear'): Control {
  const opts={def,unit,tempo:ctx.tempo,salt:ctx.rng.fork(name).seed};
  if(isStatic(p))return bounded(paramAt(p,0,opts),lo,hi,ctx,name);
  const a=paramArray(p,n,ctx.sampleRate,opts);let warned=false;
  for(let i=0;i<n;i++){const x=a[i],v=clamp(x,lo,hi);if(v!==x && !warned){ctx.warn(`${name} automation clamped (${lo}..${hi})`);warned=true;}a[i]=v;}
  return a;
}
export function mixValue(fx: {mix?: Num}, ctx: RenderContext, def=1): number {return scalar(fx.mix,def,0,1,ctx,'effect.mix');}
export function blend(buf: Stereo, L: Float32Array, R: Float32Array, mix: number): void {
  if(mix===0)return;
  if(mix===1){buf.L.set(L);buf.R.set(R);return;}
  for(let i=0;i<buf.L.length;i++){buf.L[i]+=(L[i]-buf.L[i])*mix;buf.R[i]+=(R[i]-buf.R[i])*mix;}
}
