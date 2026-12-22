// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { Effect } from '../spec/schema';
import { makeStereo, type RenderContext, type Stereo } from '../types';
import { applyFilter } from './filter';
import { applyEq } from './eq';
import { applyDrive } from './drive';
import { AMP_TAIL, applyAmp } from './amp';
import { applyCompressor } from './compressor';
import { applyTransient } from './transient';
import { applyDelay, delayTail } from './delay';
import { applyModFx } from './modfx';
import { applyReverb, reverbTail } from './reverb';
import { applyWidener } from './widener';
import { applyGain } from './gain';
import { applyRingMod } from './ringmod';
import { applyLimiter } from './limiter';
import { applyDuck } from './duck';
import { num } from '../render/params';

export { applyFilter } from './filter';
export { applyEq } from './eq';
export { applyDrive } from './drive';
export { applyAmp } from './amp';
export { applyCompressor } from './compressor';
export { applyTransient } from './transient';
export { applyDelay } from './delay';
export { applyModFx } from './modfx';
export { applyReverb } from './reverb';
export { applyWidener } from './widener';
export { applyGain } from './gain';
export { applyRingMod } from './ringmod';
export { applyLimiter } from './limiter';
export { applyDuck } from './duck';

/** Process `buf` in place through the chain. The buffer must already contain room for tails (see effectsTail). */
export function applyEffects(buf: Stereo, effects: Effect[] | undefined, ctx: RenderContext): void {
  for(const fx of effects??[]){
    if(fx.bypass || (fx.type!=='limiter' && num(fx.mix,1)===0))continue;
    switch(fx.type){
      case 'filter':applyFilter(buf,fx,ctx);break;
      case 'eq':applyEq(buf,fx,ctx);break;
      case 'drive':applyDrive(buf,fx,ctx);break;
      case 'amp':applyAmp(buf,fx,ctx);break;
      case 'compressor':applyCompressor(buf,fx,ctx);break;
      case 'transient':applyTransient(buf,fx,ctx);break;
      case 'delay':applyDelay(buf,fx,ctx);break;
      case 'chorus':case 'flanger':case 'phaser':applyModFx(buf,fx,ctx);break;
      case 'reverb':applyReverb(buf,fx,ctx);break;
      case 'widener':applyWidener(buf,fx,ctx);break;
      case 'gain':applyGain(buf,fx,ctx);break;
      case 'ringmod':applyRingMod(buf,fx,ctx);break;
      case 'limiter':applyLimiter(buf,fx,ctx);break;
      case 'duck':applyDuck(buf,fx,ctx);break;
    }
    let warned=false;
    for(let i=0;i<buf.L.length;i++){
      if(!Number.isFinite(buf.L[i]) || !Number.isFinite(buf.R[i])){
        if(!warned){ctx.warn(`${fx.type}: non-finite output silenced`);warned=true;}
        if(!Number.isFinite(buf.L[i]))buf.L[i]=0;if(!Number.isFinite(buf.R[i]))buf.R[i]=0;
      }
    }
  }
}

/** How much of the loop's start is heard again after its end to join the two. */
const JOIN = 0.5;

/**
 * Effects on a loop (`buf` is exactly one round). Echoes and reverb ring on into the start. Everything
 * else (filters, compressors, chorus) keeps some state, so the start is taken from the round after:
 * the effect runs on past the end into the start again, and that fades into the first round.
 */
export function applyLoopEffects(buf: Stereo, effects: Effect[] | undefined, ctx: RenderContext): void {
  const sr=ctx.sampleRate,n=buf.L.length;
  const round=(src: Stereo,length: number): Stereo => {
    const out=makeStereo(length,sr);
    for(let i=0;i<length;i++){out.L[i]=src.L[i%n];out.R[i]=src.R[i%n];}
    return out;
  };
  for(const fx of effects??[]){
    if(fx.bypass)continue;
    if(fx.type==='reverb' || fx.type==='delay'){
      const work=makeStereo(n+Math.ceil(Math.min(30,Math.max(0,effectsTail([fx],ctx)))*sr),sr);
      work.L.set(buf.L);work.R.set(buf.R);
      applyEffects(work,[fx],ctx);
      buf.L.fill(0);buf.R.fill(0);
      for(let i=0;i<work.L.length;i++){buf.L[i%n]+=work.L[i];buf.R[i%n]+=work.R[i];}
      continue;
    }
    const join=Math.min(n,Math.round(JOIN*sr)),work=round(buf,n+join);
    const keyed=(name: string): Stereo | undefined => {const key=ctx.getKey?.(name);return key && key.L.length>=n ? round(key,n+join) : key;};
    applyEffects(work,[fx],fx.type==='duck'?{...ctx,getKey:keyed}:ctx);
    for(let i=0;i<n;i++){
      const w=i<join?i/join:1;
      buf.L[i]=w===1?work.L[i]:work.L[n+i]+(work.L[i]-work.L[n+i])*w;
      buf.R[i]=w===1?work.R[i]:work.R[n+i]+(work.R[i]-work.R[n+i])*w;
    }
  }
}

/** Seconds of tail the chain can add after the input goes silent (reverb decay, delay repeats). */
export function effectsTail(effects: Effect[] | undefined, ctx: RenderContext): number {
  let tail=0;
  for(const fx of effects??[]){
    if(fx.bypass || num(fx.mix,1)===0)continue;
    if(fx.type==='reverb')tail+=reverbTail(fx,ctx);
    else if(fx.type==='delay')tail+=delayTail(fx,ctx);
    // Modulated delays and post-nonlinearity FIRs are short but must not clip a terminal transient.
    else if(fx.type==='amp')tail+=AMP_TAIL;
    else if(fx.type==='chorus')tail+=.06;
    else if(fx.type==='flanger'||fx.type==='phaser'||fx.type==='drive')tail+=.02;
  }
  return tail;
}
