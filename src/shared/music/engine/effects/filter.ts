// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { FilterFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { pitchToParam } from '../render/params';
import { Biquad, butterworthQs, clamp, clean } from '../dsp/biquad';
import { svfParams, type SvfParams } from '../dsp/svf';
import { timeCoefficient } from '../dsp/envelope';
import { at, control, mixValue, scalar, type Control } from './common';

/**
 * Samples between exact coefficient computations for moving filters (plus one exact midpoint).
 * In between, the SVF's pre-warped g, damping k and output mix are interpolated quadratically
 * through the block's start, midpoint and end (one division per sample, no pow/tan); the
 * smoothers still run per sample. Coefficients are shared by L/R. Against per-sample exact
 * coefficients the residual is < -100 dB for LFO/envelope sweeps (test/effects.test.ts, bench).
 */
export const FILTER_CONTROL_INTERVAL = 32;

export function applyFilter(buf: Stereo, fx: FilterFx, ctx: RenderContext): void {
  const n=buf.L.length,sr=ctx.sampleRate,mix=mixValue(fx,ctx);if(!mix)return;
  const freq=control(pitchToParam(fx.freq),n,ctx,1000,1,sr*.49,'filter.freq','hz');
  const q=control(fx.q,n,ctx,Math.SQRT1_2,.05,30,'filter.q');
  const gain=control(fx.gain,n,ctx,0,-48,48,'filter.gain');
  const kt=ctx.note?Math.pow(ctx.note.freq/261.63,scalar(fx.keytrack,0,0,1,ctx,'filter.keytrack')):1;
  const env=ctx.note?scalar(fx.envAmount,0,-96,96,ctx,'filter.envAmount'):0;
  const decay=scalar(fx.envDecay,.3,.0001,30,ctx,'filter.envDecay');
  const cascade=['lowpass','highpass','bandpass'].includes(fx.mode),qs=butterworthQs(cascade?(fx.slope??12):12);
  const moving=typeof freq!=='number'||typeof q!=='number'||typeof gain!=='number'||env!==0;
  const initialRaw=at(freq,0)*kt*Math.pow(2,env/12);
  if(!moving && clamp(initialRaw,1,sr*.49)!==initialRaw)ctx.warn('filter keytracked cutoff clamped to the audio range');
  if(moving){movingFilter(buf,fx,ctx,mix,freq,q,gain,kt,env,decay,qs);return;}
  const filters=qs.map(stageQ=>{
    const Q=at(q,0)*stageQ/Math.SQRT1_2,F=clamp(at(freq,0)*kt*Math.pow(2,env/12),1,sr*.49);
    return [new Biquad(sr,fx.mode,F,Q,at(gain,0)),new Biquad(sr,fx.mode,F,Q,at(gain,0))];
  });
  // Stage by stage over the whole buffer: each stage sees the same input sequence as the
  // per-sample cascade, so the result is bit-identical (and the inner loops stay tight).
  const ch=(x: Float32Array,c: 0|1)=>{
    const y=Float64Array.from(x); // float64 between stages, like the per-sample cascade
    for(let s=0;s<filters.length;s++)filters[s][c].processBuffer(y);
    for(let i=0;i<n;i++)x[i]+=(y[i]-x[i])*mix;
  };
  ch(buf.L,0);ch(buf.R,1);
}

/** Time-varying cascade of TPT SVFs (stereo, shared coefficients) with control-rate coefficient updates. */
function movingFilter(buf: Stereo, fx: FilterFx, ctx: RenderContext, mix: number, freq: Control, q: Control, gain: Control, kt: number, env: number, decay: number, qs: number[]): void {
  const n=buf.L.length,sr=ctx.sampleRate,S=qs.length,N=FILTER_CONTROL_INTERVAL,hiF=sr*.49;
  // One-pole smoothers (same recurrences/time constants as OnePoleSmoother), run per sample.
  const cf=timeCoefficient(.0003,sr),cq=timeCoefficient(.001,sr),cg=timeCoefficient(.001,sr);
  let fv=at(freq,0),qv=at(q,0),gv=at(gain,0),done=-1;
  const er=Math.exp(-1/(decay*sr)),envC=env*Math.LN2/12;
  const fStatic=typeof freq==='number',qStatic=typeof q==='number',gStatic=typeof gain==='number';
  let warned=false;
  /** Advance the smoothers to sample `idx` (targets past the end hold the last value). */
  const advance=(idx: number)=>{
    for(let j=done+1;j<=idx;j++){
      const jj=j<n?j:n-1;
      if(!fStatic){const t=(freq as Float32Array)[jj];fv=clean(t+cf*(fv-t));}
      if(!qStatic){const t=(q as Float32Array)[jj];qv=clean(t+cq*(qv-t));}
      if(!gStatic){const t=(gain as Float32Array)[jj];gv=clean(t+cg*(gv-t));}
    }
    if(idx>done)done=idx;
  };
  // Exact parameters (g, k, m0, m1, m2 per stage) at a control sample, into p[5s..5s+5).
  const sp: SvfParams={g:0,k:0,m0:0,m1:0,m2:0};
  const params=(idx: number,p: Float64Array)=>{
    advance(idx);
    const raw=fv*kt*(envC!==0?Math.exp(envC*Math.pow(er,idx)):1),f=clamp(raw,1,hiF);
    if(f!==raw && !warned && idx<n){ctx.warn('filter modulated cutoff clamped to the audio range');warned=true;}
    for(let s=0;s<S;s++){
      if(s===0)svfParams(fx.mode,f,qv*qs[0]/Math.SQRT1_2,gv,sr,sp);
      else{
        // Cascade stages (lowpass/highpass/bandpass) share g; only the damping differs.
        const k=1/clamp(qv*qs[s]/Math.SQRT1_2,.05,100);
        sp.k=k;sp.m1=fx.mode==='bandpass'?k:fx.mode==='highpass'?-k:0;
      }
      p[5*s]=sp.g;p[5*s+1]=sp.k;p[5*s+2]=sp.m0;p[5*s+3]=sp.m1;p[5*s+4]=sp.m2;
    }
  };
  const P=5*S;
  let p0=new Float64Array(P),p1=new Float64Array(P);
  const pm=new Float64Array(P);
  // Quadratic interpolation through the block start, midpoint and end (forward differences).
  const v=new Float64Array(P),d=new Float64Array(P),dd=new Float64Array(P);
  const ic1=new Float64Array(2*S),ic2=new Float64Array(2*S);
  const L=buf.L,R=buf.R,H=N>>1;
  params(0,p0);
  for(let c=0;c<n;c+=N){
    params(c+H,pm);params(c+N,p1);
    for(let j=0;j<P;j++){
      const B=(2*p1[j]+2*p0[j]-4*pm[j])/(N*N),A=(p1[j]-p0[j])/N-B*N;
      v[j]=p0[j];d[j]=A+B;dd[j]=2*B;
    }
    const end=Math.min(n,c+N);
    for(let i=c;i<end;i++){
      let l=clean(L[i]),r=clean(R[i]);
      for(let s=0,o=0;s<S;s++,o+=5){
        const g=v[o],a1=1/(1+g*(g+v[o+1])),a2=g*a1,a3=g*a2,m0=v[o+2],m1=v[o+3],m2=v[o+4];
        const sl=2*s,sr2=sl+1;
        // Left
        let c1=ic1[sl],c2=ic2[sl];
        let v3=l-c2,v1=a1*c1+a2*v3,v2=c2+a2*c1+a3*v3;
        ic1[sl]=clean(2*v1-c1);ic2[sl]=clean(2*v2-c2);
        l=clean(m0*l+m1*v1+m2*v2);
        // Right
        c1=ic1[sr2];c2=ic2[sr2];
        v3=r-c2;v1=a1*c1+a2*v3;v2=c2+a2*c1+a3*v3;
        ic1[sr2]=clean(2*v1-c1);ic2[sr2]=clean(2*v2-c2);
        r=clean(m0*r+m1*v1+m2*v2);
      }
      for(let j=0;j<P;j++){v[j]+=d[j];d[j]+=dd[j];}
      L[i]+=(l-L[i])*mix;R[i]+=(r-R[i])*mix;
    }
    const t=p0;p0=p1;p1=t;
  }
}
