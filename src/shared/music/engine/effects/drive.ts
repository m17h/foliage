// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { DriveFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { Biquad, clamp } from '../dsp/biquad';
import { DCBlocker } from '../dsp/envelope';
import { Oversampler } from '../dsp/oversampler';
import { at, blend, control, mixValue, scalar, type Control } from './common';

/** Memoryless transfer functions are public to support offline analysis / custom DSP. */
export function driveShape(x: number, mode: DriveFx['mode']): number {
  switch(mode){
    case 'soft':return Math.tanh(x);
    case 'hard':return clamp(x,-1,1);
    case 'tape':return Math.tanh(x)+.06*(1-Math.exp(-x*x));
    case 'tube':return (Math.tanh(x+.35)-Math.tanh(.35))/.887;
    case 'fold':return 2/Math.PI*Math.asin(Math.sin(Math.PI*x/2));
    case 'fuzz':return Math.sign(x)*(1-Math.exp(-2*Math.abs(x)));
    default:return x;
  }
}

/** Only exact digital silence is skipped (every drive shape maps 0 → 0, filters of zeros are zeros). */
const SILENCE = 0;

/** y = shape(x·g)·c in place, static gain (the per-mode loops keep the transcendental call inlinable). */
function shapeStatic(v: Float64Array, len: number, mode: DriveFx['mode'], g: number, c: number): void {
  switch(mode){
    case 'hard':for(let k=0;k<len;k++){const x=v[k]*g;v[k]=(x>1?1:x<-1?-1:x===x?x:-1)*c;}return;
    case 'soft':for(let k=0;k<len;k++)v[k]=Math.tanh(v[k]*g)*c;return;
    case 'tape':for(let k=0;k<len;k++){const x=v[k]*g,y=(Math.tanh(x)+.06*(1-Math.exp(-x*x)))*c;v[k]=Number.isFinite(y)?y:0;}return;
    case 'tube':{const t=Math.tanh(.35);for(let k=0;k<len;k++){const y=(Math.tanh(v[k]*g+.35)-t)/.887*c;v[k]=Number.isFinite(y)?y:0;}return;}
    default:for(let k=0;k<len;k++){const y=driveShape(v[k]*g,mode)*c;v[k]=Number.isFinite(y)?y:0;}return;
  }
}

/** Shape v[0..len) in place: y = shape(x·gain)·comp, with gain/comp held per base-rate sample
 * (high-rate index `start+k` belongs to base sample floor((start+k)/F), clamped to the buffer). */
function shapeBlock(v: Float64Array, len: number, start: number, F: number, n: number, mode: DriveFx['mode'], gain: Control, comp: Control): void {
  if(typeof gain==='number' && typeof comp==='number')return shapeStatic(v,len,mode,gain,comp);
  const idx=(k: number)=>{const i=Math.floor((start+k)/F);return i<0?0:i>n-1?n-1:i;};
  if(typeof gain!=='number')for(let k=0;k<len;k++)v[k]*=gain[idx(k)];else for(let k=0;k<len;k++)v[k]*=gain;
  shapeStatic(v,len,mode,1,1);
  if(typeof comp!=='number')for(let k=0;k<len;k++)v[k]*=comp[idx(k)];else for(let k=0;k<len;k++)v[k]*=comp;
}

export function applyDrive(buf: Stereo, fx: DriveFx, ctx: RenderContext): void {
  const n=buf.L.length,sr=ctx.sampleRate,mix=mixValue(fx,ctx);if(!mix)return;
  const amount=control(fx.amount,n,ctx,0,0,30,'drive.amount');
  // Convert automation once, never transcendental work per oversampled tap.
  const gain=typeof amount==='number'?Math.pow(10,amount/20):Float32Array.from(amount,v=>Math.pow(10,v/20));
  const comp=typeof gain==='number'?Math.pow(gain,-.65):Float32Array.from(gain,v=>Math.pow(v,-.65));
  const tone=scalar(fx.tone,12000,20,sr*.49,ctx,'drive.tone');
  const bits=scalar(fx.bits,8,1,24,ctx,'drive.bits'),rate=scalar(fx.rate,8000,20,sr,ctx,'drive.rate');
  const loFi=fx.mode==='bitcrush'||fx.mode==='downsample',F=fx.oversample===false||loFi?1:4;
  const os=F===4?new Oversampler(4):undefined;
  const levels=Math.pow(2,bits-1);
  const channels=[buf.L,buf.R].map(input=>{
    let out: Float32Array;
    if(os)out=os.run(input,(v,len,start)=>shapeBlock(v,len,start,F,n,fx.mode,gain,comp),new Float32Array(n),SILENCE);
    else if(fx.mode==='bitcrush'){
      out=new Float32Array(n);
      for(let i=0;i<n;i++)out[i]=Math.round(clamp(input[i]*at(gain,i),-1,1)*levels)/levels*at(comp,i);
    }else if(fx.mode==='downsample'){
      out=new Float32Array(n);let held=0,phase=1;
      for(let i=0;i<n;i++){phase+=rate/sr;if(phase>=1){phase%=1;held=clamp(input[i]*at(gain,i),-1,1);}out[i]=held*at(comp,i);}
    }else{
      const t=new Float64Array(n);for(let i=0;i<n;i++)t[i]=input[i];
      shapeBlock(t,n,0,1,n,fx.mode,gain,comp);out=Float32Array.from(t);
    }
    const dc=new DCBlocker(sr,5),lp=new Biquad(sr,'lowpass',fx.mode==='tape'?Math.min(tone,9500):tone);
    for(let i=0;i<n;i++)out[i]=lp.process(dc.process(out[i]));
    return out;
  });
  blend(buf,channels[0],channels[1],mix);
}
