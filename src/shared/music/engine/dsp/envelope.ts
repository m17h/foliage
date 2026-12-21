// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import { clamp, clean } from './biquad';

export const timeCoefficient = (seconds: number, sampleRate: number): number => seconds <= 0 ? 0 : Math.exp(-1/(seconds*sampleRate));

export class OnePoleSmoother {
  value: number;
  private coefficient: number;
  constructor(readonly sampleRate: number, seconds=.005, initial=0) { this.value=initial; this.coefficient=timeCoefficient(seconds,sampleRate); }
  setTime(seconds: number): void { this.coefficient=timeCoefficient(seconds,this.sampleRate); }
  process(target: number): number { this.value=clean(target+this.coefficient*(this.value-target)); return this.value; }
  reset(value=0): void { this.value=value; }
}

/** Peak or exponentially averaged RMS; attack/release are 63% time constants, in seconds. */
export class EnvelopeFollower {
  private state=0; private a: number; private r: number;
  constructor(readonly sampleRate: number, attack=.01, release=.1, readonly mode: 'peak'|'rms'='peak') {
    this.a=timeCoefficient(attack,sampleRate); this.r=timeCoefficient(release,sampleRate);
  }
  setTimes(attack: number, release: number): void { this.a=timeCoefficient(attack,this.sampleRate); this.r=timeCoefficient(release,this.sampleRate); }
  process(x: number): number {
    const v=this.mode==='rms'? x*x: Math.abs(x), c=v>this.state?this.a:this.r;
    this.state=clean(v+c*(this.state-v));
    return this.mode==='rms'?Math.sqrt(Math.max(0,this.state)):this.state;
  }
  reset(): void { this.state=0; }
}

export class DCBlocker {
  private x=0; private y=0; private r: number;
  constructor(sampleRate: number, cutoff=10) { this.r=Math.exp(-2*Math.PI*clamp(cutoff,.01,sampleRate*.49)/sampleRate); }
  process(x: number): number { const y=clean(x-this.x+this.r*this.y); this.x=clean(x); this.y=y; return y; }
  reset(): void { this.x=this.y=0; }
}
