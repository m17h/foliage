// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { CompressorFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { dbToGain, gainToDb } from '../types';
import { EnvelopeFollower, OnePoleSmoother } from '../dsp/envelope';
import { mixValue, scalar } from './common';

/** Soft-knee feed-forward static curve; returns gain reduction in dB (nonpositive). */
export function compressorReduction(level: number, threshold: number, ratio: number, knee: number): number {
  const x=level-threshold,slope=1/ratio-1;
  if(knee>0 && x>-knee/2 && x<knee/2)return slope*(x+knee/2)*(x+knee/2)/(2*knee);
  return x>knee/2?slope*x:0;
}
export function applyCompressor(buf: Stereo, fx: CompressorFx, ctx: RenderContext): void {
  const mix=mixValue(fx,ctx);if(!mix)return;
  const threshold=scalar(fx.threshold,-18,-80,0,ctx,'compressor.threshold'),ratio=scalar(fx.ratio,3,1,100,ctx,'compressor.ratio');
  const attack=scalar(fx.attack,.01,.00001,2,ctx,'compressor.attack'),release=scalar(fx.release,.12,.001,10,ctx,'compressor.release');
  const knee=scalar(fx.knee,6,0,48,ctx,'compressor.knee');
  const makeup=scalar(fx.makeup,-threshold*(1-1/ratio)*.5,-48,48,ctx,'compressor.makeup');
  const detector=new EnvelopeFollower(ctx.sampleRate,attack,release),smooth=new OnePoleSmoother(ctx.sampleRate,.0005,0);
  // Below the knee the static curve is exactly 0 dB: skip the log there (with a margin so the
  // linear test can never disagree with the dB one). While the smoothed reduction is exactly 0
  // the gain is the constant make-up gain; otherwise exp() replaces pow() (same value to ~1 ulp).
  const below=dbToGain(threshold-knee/2)*(1-1e-9),idle=1+mix*(dbToGain(makeup)-1),dbLn=Math.LN10/20;
  const L=buf.L,R=buf.R;
  for(let i=0;i<L.length;i++){
    const al=Math.abs(L[i]),ar=Math.abs(R[i]);
    const level=detector.process(al>ar?al:ar);
    const reduction=smooth.process(level<below?0:compressorReduction(gainToDb(level),threshold,ratio,knee));
    const g=reduction===0?idle:1+mix*(Math.exp((reduction+makeup)*dbLn)-1);L[i]*=g;R[i]*=g;
  }
}
