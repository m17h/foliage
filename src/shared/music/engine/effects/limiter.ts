// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { LimiterFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { dbToGain } from '../types';
import { timeCoefficient } from '../dsp/envelope';
import { scalar } from './common';

/** Offline lookahead (3ms), stereo linked, zero output latency. Mix intentionally ignored.
 * Sliding maximum gives O(N) detection. A final gain constraint guarantees sample-peak ceiling. */
export function applyLimiter(buf: Stereo, fx: LimiterFx, ctx: RenderContext): void {
  const ceiling=dbToGain(scalar(fx.ceiling,-1,-60,0,ctx,'limiter.ceiling'))*(1-1e-7);
  const release=scalar(fx.release,.05,.001,10,ctx,'limiter.release'),n=buf.L.length;
  const ahead=Math.max(1,Math.round(ctx.sampleRate*.003)),peak=new Float32Array(n),future=new Float32Array(n);
  const queue=new Int32Array(n);let head=0,tail=0;
  for(let i=0;i<n;i++)peak[i]=Math.max(Math.abs(buf.L[i]),Math.abs(buf.R[i]));
  for(let i=n-1;i>=0;i--){
    while(tail>head && queue[head]>i+ahead)head++;
    while(tail>head && peak[queue[tail-1]]<=peak[i])tail--;
    queue[tail++]=i;future[i]=peak[queue[head]];
  }
  const a=timeCoefficient(.00025,ctx.sampleRate),r=timeCoefficient(release,ctx.sampleRate);let gain=1;
  for(let i=0;i<n;i++){
    const target=Math.min(1,ceiling/Math.max(1e-30,future[i])),c=target<gain?a:r;
    gain=target+c*(gain-target);gain=Math.min(gain,ceiling/Math.max(1e-30,peak[i]));
    buf.L[i]*=gain;buf.R[i]*=gain;
  }
}
