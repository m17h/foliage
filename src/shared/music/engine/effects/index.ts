// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { Effect } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { applyFilter } from './filter';
import { applyEq } from './eq';
import { applyDrive } from './drive';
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

/** Seconds of tail the chain can add after the input goes silent (reverb decay, delay repeats). */
export function effectsTail(effects: Effect[] | undefined, ctx: RenderContext): number {
  let tail=0;
  for(const fx of effects??[]){
    if(fx.bypass || num(fx.mix,1)===0)continue;
    if(fx.type==='reverb')tail+=reverbTail(fx,ctx);
    else if(fx.type==='delay')tail+=delayTail(fx,ctx);
    // Modulated delays and post-nonlinearity FIRs are short but must not clip a terminal transient.
    else if(fx.type==='chorus')tail+=.06;
    else if(fx.type==='flanger'||fx.type==='phaser'||fx.type==='drive')tail+=.02;
  }
  return tail;
}
