// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
import { RealFFT, type RealSpectrum } from './fft';

/** Uniformly partitioned overlap-add. processBlock consumes B samples and returns B samples, no signal latency.
 * Memory O(IR length), independent of input length. Silent partitions skip transforms and complex MACs. */
export class PartitionedConvolver {
  private fft: RealFFT;
  private impulses: RealSpectrum[]=[]; private history: RealSpectrum[]=[];
  private active: boolean[]=[]; private cursor=0;
  private sum: RealSpectrum; private scratch: Float64Array; private overlap: Float64Array;
  constructor(ir: ArrayLike<number>, readonly blockSize=1024) {
    this.fft=new RealFFT(blockSize*2);
    const bins=blockSize+1, count=Math.max(1,Math.ceil(ir.length/blockSize));
    const spectrum=():RealSpectrum=>({real:new Float64Array(bins),imag:new Float64Array(bins)});
    this.sum=spectrum();this.scratch=new Float64Array(blockSize*2);this.overlap=new Float64Array(blockSize);
    for(let p=0;p<count;p++){
      this.scratch.fill(0);for(let i=0;i<blockSize && p*blockSize+i<ir.length;i++)this.scratch[i]=ir[p*blockSize+i];
      this.impulses.push(this.fft.forward(this.scratch));this.history.push(spectrum());this.active.push(false);
    }
  }
  processBlock(input: ArrayLike<number>, output=new Float32Array(this.blockSize)): Float32Array {
    const B=this.blockSize, P=this.history.length;
    let nonzero=false;this.scratch.fill(0);
    for(let i=0;i<Math.min(B,input.length);i++){const x=input[i];this.scratch[i]=Number.isFinite(x)?x:0;nonzero ||= x!==0;}
    this.active[this.cursor]=nonzero;
    if(nonzero)this.fft.forward(this.scratch,this.history[this.cursor]);
    const sr=this.sum.real,si=this.sum.imag;sr.fill(0);si.fill(0);
    let any=false;
    for(let p=0;p<P;p++){
      const j=(this.cursor-p+P)%P;if(!this.active[j])continue;any=true;
      const x=this.history[j],h=this.impulses[p],xr=x.real,xi=x.imag,hr=h.real,hi=h.imag;
      for(let k=0;k<=B;k++){sr[k]+=xr[k]*hr[k]-xi[k]*hi[k];si[k]+=xr[k]*hi[k]+xi[k]*hr[k];}
    }
    if(any)this.fft.inverse(this.sum,this.scratch);else this.scratch.fill(0);
    for(let i=0;i<B;i++){output[i]=this.scratch[i]+this.overlap[i];this.overlap[i]=this.scratch[i+B];}
    this.cursor=(this.cursor+1)%P;return output;
  }
  reset(): void { this.active.fill(false);this.overlap.fill(0);this.cursor=0; }
}

export function partitionedConvolve(input: Float32Array, ir: Float32Array, outputLength=input.length+ir.length-1, blockSize=1024): Float32Array {
  const out=new Float32Array(Math.max(0,outputLength));
  if(!input.length || !ir.length)return out;
  const convolver=new PartitionedConvolver(ir,blockSize), block=new Float32Array(blockSize), zero=new Float32Array(0);
  for(let i=0;i<out.length;i+=blockSize){
    convolver.processBlock(i<input.length?input.subarray(i,Math.min(input.length,i+blockSize)):zero,block);
    out.set(block.subarray(0,Math.min(blockSize,out.length-i)),i);
  }
  return out;
}
