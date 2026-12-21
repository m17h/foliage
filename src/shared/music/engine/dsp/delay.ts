// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import { clamp, clean } from './biquad';
export type DelayInterpolation = 'linear' | 'cubic' | 'allpass';

/** Delay in samples. Read before push: an integer delay N returns the input from N samples ago. */
export class FractionalDelay {
  private data: Float32Array; private write=0; private ap=0;
  constructor(maxDelaySamples: number, readonly interpolation: DelayInterpolation='cubic') { this.data=new Float32Array(Math.max(8,Math.ceil(maxDelaySamples)+4)); }
  /** Ring read for i in (−n, n) (all callers): same index as ((i%n)+n)%n without the divisions. */
  private at(i: number): number { return this.data[i<0?i+this.data.length:i]; }
  read(delaySamples: number): number {
    // clamp(delaySamples, 1, n−3) without the helper calls (same results incl. NaN/±Infinity → 1).
    const hi=this.data.length-3,x=delaySamples;
    const d=x>=1&&x<=hi?x:x>hi&&x!==Infinity?hi:1, k=Math.floor(d), f=d-k;
    const a=this.at(this.write-k), b=this.at(this.write-k-1);
    // A centred cubic needs the sample preceding a. At delays <2 that sample has not
    // been pushed yet; use causal linear interpolation rather than reading stale ring data.
    if(this.interpolation==='linear' || (this.interpolation==='cubic' && k<2)) return a+(b-a)*f;
    if(this.interpolation==='allpass') { const y=f<1e-8?a:b+(1-f)/(1+f)*(a-this.ap); this.ap=clean(y); return this.ap; }
    const p=this.at(this.write-k+1), c=this.at(this.write-k-2);
    return a+.5*f*(b-p+f*(2*p-5*a+4*b-c+f*(3*(a-b)+c-p)));
  }
  push(x: number): void { this.data[this.write]=clean(x); if(++this.write===this.data.length)this.write=0; }
  process(x: number, delaySamples: number): number { const y=this.read(delaySamples); this.push(x); return y; }
  reset(): void { this.data.fill(0); this.write=0; this.ap=0; }
}
