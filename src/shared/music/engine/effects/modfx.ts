// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import type { ModFx } from '../spec/schema';
import type { RenderContext, Stereo } from '../types';
import { rateToHz } from '../render/params';
import { FractionalDelay } from '../dsp/delay';
import { clean } from '../dsp/biquad';
import { bounded, mixValue, scalar } from './common';

export function applyModFx(buf: Stereo, fx: ModFx, ctx: RenderContext): void {
  const chorus=fx.type==='chorus',flanger=fx.type==='flanger',mix=mixValue(fx,ctx,chorus?.5:1);if(!mix)return;
  const sr=ctx.sampleRate,rate=bounded(rateToHz(fx.rate,ctx.tempo,chorus?.8:flanger?.25:.4),.001,30,ctx,`${fx.type}.rate`);
  const depth=scalar(fx.depth,.5,0,1,ctx,`${fx.type}.depth`),feedback=scalar(fx.feedback,chorus?0:.35,-.95,.95,ctx,`${fx.type}.feedback`);
  const delays=[new FractionalDelay(sr*.06),new FractionalDelay(sr*.06)];
  const xp=[new Float64Array(6),new Float64Array(6)],yp=[new Float64Array(6),new Float64Array(6)];let lastL=0,lastR=0;
  let phase=ctx.rng.fork(`${fx.type}.phase`).next()*2*Math.PI;
  // Chorus LFO: sin/cos of the phase exactly every 64 samples, rotated in between (error ≤ ~1e-14);
  // the 3 taps' sin(φ + v·2π/3) and the right side's sin(φ + v·2π/3 + π/2) follow by angle addition.
  const dPh=2*Math.PI*rate/sr,rc=Math.cos(dPh),rs=Math.sin(dPh);
  const tc=[1,Math.cos(2*Math.PI/3),Math.cos(4*Math.PI/3)],ts=[0,Math.sin(2*Math.PI/3),Math.sin(4*Math.PI/3)];
  let ps=0,pc=1;
  const phaserK=[0,1,2,3,4,5].map(s=>Math.pow(1.25,s-2.5));
  for(let i=0;i<buf.L.length;i++){
    const x=buf.L[i],y=buf.R[i];let l=0,r=0;
    if(chorus){
      if((i&63)===0){ps=Math.sin(phase);pc=Math.cos(phase);}
      // Three independently phased taps per side, avoiding a recognisable single vibrato.
      for(let v=0;v<3;v++){
        const sv=ps*tc[v]+pc*ts[v],cv=pc*tc[v]-ps*ts[v];
        l+=delays[0].read(sr*(.018+v*.003+.008*depth*sv))/3;
        r+=delays[1].read(sr*(.018+v*.003+.008*depth*cv))/3;
      }
      delays[0].push(x+l*feedback);delays[1].push(y+r*feedback);
      const nps=ps*rc+pc*rs;pc=pc*rc-ps*rs;ps=nps;
    }else if(flanger){
      l=delays[0].read(Math.max(1,sr*(.002+.0018*depth*Math.sin(phase))));
      r=delays[1].read(Math.max(1,sr*(.002+.0018*depth*Math.sin(phase+Math.PI/2))));
      delays[0].push(x+l*feedback);delays[1].push(y+r*feedback);
      // The classic comb includes both the direct and swept tap even at 100% effect mix.
      l=(x+l)*.5;r=(y+r)*.5;
    }else{
      for(let ch=0;ch<2;ch++){
        let z=(ch===0?x:y)+feedback*(ch===0?lastL:lastR);
        const f=700*Math.pow(2,2.5*depth*Math.sin(phase+ch*Math.PI/2));
        for(let s=0;s<6;s++){
          const g=Math.tan(Math.PI*Math.min(sr*.45,f*phaserK[s])/sr),a=(g-1)/(g+1);
          const out=clean(a*z+xp[ch][s]-a*yp[ch][s]);xp[ch][s]=z;yp[ch][s]=out;z=out;
        }
        if(ch===0)l=z;else r=z;
      }
      lastL=l;lastR=r;l=(x+l)*.5;r=(y+r)*.5;
    }
    buf.L[i]=x+(l-x)*mix;buf.R[i]=y+(r-y)*mix;
    phase+=2*Math.PI*rate/sr;if(phase>=2*Math.PI)phase-=2*Math.PI;
  }
}
