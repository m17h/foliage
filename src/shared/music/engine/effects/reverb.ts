// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { ReverbFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { makeStereo } from '../types';
import { Biquad, clamp } from '../dsp/biquad';
import { fftConvolveStereo } from '../dsp/fftconv';
import { blend, mixValue, scalar } from './common';

type PresetName=NonNullable<ReverbFx['preset']>;
interface Character { decay:number; size:number; preDelay:number; damping:number; build:number; early:number; density:number }
/** Physical character as well as RT60 changes with preset; all explicit spec fields override these values. */
export const reverbPresets: Record<PresetName,Character>={
  'small-room':{decay:.35,size:.15,preDelay:.004,damping:.65,build:.003,early:1.2,density:1},
  room:{decay:1.2,size:.4,preDelay:.012,damping:.5,build:.012,early:1,density:1},
  studio:{decay:.65,size:.3,preDelay:.008,damping:.7,build:.006,early:.7,density:1},
  chamber:{decay:1.5,size:.5,preDelay:.018,damping:.4,build:.015,early:1,density:1},
  hall:{decay:2.8,size:.75,preDelay:.025,damping:.5,build:.035,early:.75,density:1},
  cathedral:{decay:5.5,size:1,preDelay:.04,damping:.6,build:.065,early:1,density:1},
  plate:{decay:1.8,size:.6,preDelay:.005,damping:.2,build:.002,early:.1,density:1},
  spring:{decay:1.5,size:.35,preDelay:.008,damping:.3,build:.006,early:.25,density:.8},
  cave:{decay:4,size:.9,preDelay:.035,damping:.7,build:.055,early:1.4,density:.75},
  forest:{decay:1.8,size:.85,preDelay:.015,damping:.85,build:.045,early:.05,density:.12},
  canyon:{decay:4.5,size:1,preDelay:.06,damping:.55,build:.09,early:1.8,density:.25},
  space:{decay:8,size:1,preDelay:.05,damping:.25,build:.12,early:.2,density:1},
};
interface ReverbSettings extends Character { preset: PresetName }
export function reverbSettings(fx: ReverbFx, ctx: RenderContext): ReverbSettings {
  const preset=fx.preset??'room',p=reverbPresets[preset];
  return {...p,preset,
    decay:scalar(fx.decay,p.decay,.03,30,ctx,'reverb.decay'),size:scalar(fx.size,p.size,0,1,ctx,'reverb.size'),
    preDelay:scalar(fx.preDelay,p.preDelay,0,2,ctx,'reverb.preDelay'),damping:scalar(fx.damping,p.damping,0,1,ctx,'reverb.damping')};
}

// Bounded LRU, not an unbounded global cache; buffers are never modified by the processor.
const cache=new Map<string,Stereo>();let cachedSamples=0;
const MAX_CACHE_SAMPLES=8_000_000;
export function clearReverbCache(): void {cache.clear();cachedSamples=0;}

/** Seeded, decorrelated stereo room response with five frequency-dependent RTs.
 * The longest RT is the requested decay; higher bands decay faster, never globally lowpassed static noise.
 * No shared random stream is consumed, so render order and cache hits cannot change a sound. */
export function generateReverbIR(fx: ReverbFx, ctx: RenderContext): Stereo {
  const s=reverbSettings(fx,ctx),sr=ctx.sampleRate,key=JSON.stringify([sr,ctx.rng.seed,s]);
  const existing=cache.get(key);if(existing){cache.delete(key);cache.set(key,existing);return existing;}
  const n=Math.max(2,Math.ceil(s.decay*1.2*sr)),ir=makeStereo(n,sr);
  const rng=ctx.rng.fork(`reverb:${key}`),bounds=[350,1200,3500,8000].map(f=>Math.min(f,sr*.42));
  const bandWeights=[1.25,1.15,1,.8,.65],rt=[1,1-.06*s.damping,1-.16*s.damping,1-.33*s.damping,1-.5*s.damping];
  for(let ch=0;ch<2;ch++){
    const out=ch===0?ir.L:ir.R,r=rng.fork(ch);
    const lower=[0,...bounds],upper=[...bounds,sr/2];
    const weights=bandWeights.map((w,i)=>w*Math.sqrt(sr/Math.max(100,2*(upper[i]-lower[i]))));
    // Fourth-order band edges matter: one-pole splits leak enough long-decay bass
    // into the treble to mask the intended frequency-dependent RT at -30..-60 dB.
    const bands=Array.from({length:5},(_,b)=>{
      const filters:Biquad[]=[];
      for(const q of [.5411961,1.306563]){
        if(b>0)filters.push(new Biquad(sr,'highpass',lower[b],q));
        if(b<4)filters.push(new Biquad(sr,'lowpass',upper[b],q));
      }
      return filters;
    });
    const factors=rt.map(f=>Math.exp(-Math.log(1000)/(s.decay*f*sr))),env=new Float64Array(5).fill(1);
    const norm=Math.sqrt(13.8155/(sr*s.decay)),build=s.build*(.4+s.size);
    for(let i=0;i<n;i++){
      let noise=r.range(-Math.sqrt(3),Math.sqrt(3));
      // Sparse, diffuse outdoor field: impulses get spectrally spread by the crossover filters.
      if(s.density<1)noise=r.next()<s.density?noise/Math.sqrt(s.density):0;
      let y=0;
      for(let b=0;b<5;b++){
        let band=noise;for(let k=0;k<bands[b].length;k++)band=bands[b][k].process(band);
        y+=band*weights[b]*env[b];env[b]*=factors[b];
      }
      const t=i/sr,onset=1-Math.exp(-t/Math.max(.0005,build));
      out[i]=y*norm*onset;
    }
    const times=[.009,.016,.023,.034,.049,.067,.091,.127,.163];
    for(let j=0;j<times.length;j++){
      const t=times[j]*(.3+2.5*s.size)*(1+r.range(-.07,.07));
      const pos=Math.round(t*sr);if(pos>=n || t>s.decay*.6)continue;
      const amp=s.early*(.5-.035*j)*Math.exp(-3*t/s.decay)*r.range(.7,1)*(j%3===0?-1:1);
      // Small reflection clusters, not one-sample metallic clicks.
      for(let k=0;k<8 && pos+k<n;k++)out[pos+k]+=amp*Math.exp(-k*.65)*Math.cos(k*.6+ch*.3);
    }
    if(s.preset==='spring'){
      // Dispersive down-chirping wave packets with irregular bounces.
      for(let bounce=0;bounce<12;bounce++){
        const start=Math.round((.025+bounce*.047)*sr*(.6+s.size)),len=Math.round(.045*sr);
        for(let k=0;k<len && start+k<n;k++){
          const t=k/sr,f0=1800+bounce*95,chirp=2*Math.PI*(f0*t+(.5*-24000)*t*t);
          out[start+k]+=.055*Math.sin(chirp+ch*.7)*Math.sin(Math.PI*k/len)**2*Math.exp(-6.9078*(start+k)/(sr*s.decay));
        }
      }
    }
    if(s.preset==='canyon'){
      // Long, discrete wall returns, each broadened and slightly de-correlated.
      for(let echo=1;echo<=8;echo++){
        const start=Math.round(echo*(.19+.16*s.size)*sr+ch*.007*sr),len=Math.round(.018*sr);
        for(let k=0;k<len && start+k<n;k++)out[start+k]+=.7*r.range(-1,1)*Math.sin(Math.PI*k/len)**2*Math.exp(-6.9078*(start+k)/(sr*s.decay));
      }
    }
    // Fade after every component, including chirps and discrete echoes, so even a
    // deliberately tiny RT override cannot truncate a wave packet discontinuously.
    const fadeSamples=Math.max(.005,s.decay*.025)*sr;
    for(let i=Math.max(0,n-Math.ceil(fadeSamples));i<n;i++)out[i]*=clamp((n-1-i)/fadeSamples,0,1);
    out[n-1]=0;
  }
  let energy=0;for(let i=0;i<n;i++)energy+=(ir.L[i]*ir.L[i]+ir.R[i]*ir.R[i])*.5;
  const scale=1/Math.sqrt(Math.max(1e-12,energy));for(let i=0;i<n;i++){ir.L[i]*=scale;ir.R[i]*=scale;}
  if(n*2<=MAX_CACHE_SAMPLES){
    while(cachedSamples+n*2>MAX_CACHE_SAMPLES && cache.size){const first=cache.keys().next().value!;cachedSamples-=cache.get(first)!.L.length*2;cache.delete(first);}
    cache.set(key,ir);cachedSamples+=n*2;
  }
  return ir;
}

export function reverbTail(fx: ReverbFx, ctx: RenderContext): number {
  const s=reverbSettings(fx,ctx);
  // Wet-path biquads ring briefly beyond the IR, especially for short external IRs.
  return s.preDelay+s.decay*1.2+.05;
}

export function applyReverb(buf: Stereo, fx: ReverbFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx,.25);if(!mix || !buf.L.length)return;
  const s=reverbSettings(fx,ctx),sr=ctx.sampleRate,n=buf.L.length;
  const ir=generateReverbIR(fx,ctx);
  const low=scalar(fx.lowCut,200,0,sr*.49,ctx,'reverb.lowCut'),high=scalar(fx.highCut,9000,20,sr*.49,ctx,'reverb.highCut'),width=scalar(fx.width,1,0,1,ctx,'reverb.width');
  // Put predelay and wet-path EQ in the short IR, not in the long input buffer.
  const offset=s.preDelay*sr,whole=Math.floor(offset),frac=offset-whole;
  const wetIR=makeStereo(ir.L.length+whole+Math.ceil(.05*sr)+2,sr);
  for(let ch=0;ch<2;ch++){
    const src=ch===0?ir.L:ir.R,dst=ch===0?wetIR.L:wetIR.R,hp=new Biquad(sr,'highpass',Math.max(1,low)),lp=new Biquad(sr,'lowpass',high);
    for(let i=0;i<src.length;i++){dst[i+whole]+=src[i]*(1-frac);dst[i+whole+1]+=src[i]*frac;}
    for(let i=0;i<dst.length;i++)dst[i]=lp.process(low>0?hp.process(dst[i]):dst[i]);
  }
  // Each input channel excites a different room response; crossfeed maintains reverb width for panned sources.
  const inL=new Float32Array(n),inR=new Float32Array(n);
  for(let i=0;i<n;i++){inL[i]=.75*buf.L[i]+.25*buf.R[i];inR[i]=.75*buf.R[i]+.25*buf.L[i];}
  // Offline whole-buffer convolution: large-block FFT overlap-add, both channels per transform.
  const [L,R]=fftConvolveStereo(inL,inR,wetIR.L,wetIR.R,n);
  for(let i=0;i<n;i++){const m=(L[i]+R[i])*.5,side=(L[i]-R[i])*.5*width;L[i]=m+side;R[i]=m-side;}
  blend(buf,L,R,mix);
}
