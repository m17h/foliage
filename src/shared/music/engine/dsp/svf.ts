// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import { clamp, clean, type FilterMode } from './biquad';

/** Pre-warped SVF parameters: integrator gain g, damping k and output mix m0·x + m1·band + m2·low. */
export interface SvfParams { g: number; k: number; m0: number; m1: number; m2: number }

/** SVF parameters for a mode/frequency/Q/gain (the same mapping SVF.set uses). */
export function svfParams(mode: FilterMode, freq: number, q: number, gain: number, sampleRate: number, out: SvfParams = { g: 0, k: 0, m0: 0, m1: 0, m2: 0 }): SvfParams {
  const A=Math.pow(10,clamp(gain,-60,60)/40);
  let g=Math.tan(Math.PI*clamp(freq,1e-3,sampleRate*.49)/sampleRate), k=1/clamp(q,.05,100);
  let m0=0, m1=0, m2=0;
  switch(mode) {
    case 'lowpass': m2=1; break;
    case 'bandpass': m1=k; break;
    case 'highpass': m0=1; m1=-k; m2=-1; break;
    case 'notch': m0=1; m1=-k; break;
    case 'allpass': m0=1; m1=-2*k; break;
    case 'peak': k/=A; m0=1; m1=k*(A*A-1); break;
    case 'lowshelf': g/=Math.sqrt(A); m0=1; m1=k*(A-1); m2=A*A-1; break;
    case 'highshelf': g*=Math.sqrt(A); m0=A*A; m1=k*(1-A)*A; m2=1-A*A; break;
  }
  out.g=g; out.k=k; out.m0=m0; out.m1=m1; out.m2=m2;
  return out;
}

/** Simper/Cytomic trapezoidal-integrator (TPT/ZDF) SVF. Safe for per-sample coefficient updates. */
export class SVF {
  private ic1=0; private ic2=0;
  private a1=1; private a2=0; private a3=0;
  private m0=0; private m1=0; private m2=1;
  private p: SvfParams = { g: 0, k: 0, m0: 0, m1: 0, m2: 0 };
  constructor(readonly sampleRate: number, mode: FilterMode = 'lowpass', freq=1000, q=Math.SQRT1_2, gain=0) { this.set(mode,freq,q,gain); }
  set(mode: FilterMode, freq: number, q=Math.SQRT1_2, gain=0): void {
    const p=svfParams(mode,freq,q,gain,this.sampleRate,this.p);
    this.setParams(p.g,p.k,p.m0,p.m1,p.m2);
  }
  /** Set raw parameters (e.g. interpolated at control rate). */
  setParams(g: number, k: number, m0: number, m1: number, m2: number): void {
    this.m0=m0; this.m1=m1; this.m2=m2;
    this.a1=1/(1+g*(g+k)); this.a2=g*this.a1; this.a3=g*this.a2;
  }
  process(x: number): number {
    x=clean(x);
    const v3=x-this.ic2, v1=this.a1*this.ic1+this.a2*v3, v2=this.ic2+this.a2*this.ic1+this.a3*v3;
    this.ic1=clean(2*v1-this.ic1); this.ic2=clean(2*v2-this.ic2);
    return clean(this.m0*x+this.m1*v1+this.m2*v2);
  }
  reset(): void { this.ic1=this.ic2=0; }
}
export { SVF as StateVariableFilter };
