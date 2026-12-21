// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Iterative radix-2 FFT; reusable bit-reversal and twiddle tables, no per-transform allocation. */
export class FFT {
  private reverse: Uint32Array;
  private cos: Float64Array; private sin: Float64Array;
  constructor(readonly size: number) {
    if(size<2 || !Number.isInteger(Math.log2(size))) throw new Error('FFT size must be a power of two >= 2');
    this.reverse=new Uint32Array(size); this.cos=new Float64Array(size/2); this.sin=new Float64Array(size/2);
    const bits=Math.log2(size);
    for(let i=0;i<size;i++) { let x=i,r=0; for(let b=0;b<bits;b++){r=(r<<1)|(x&1);x>>>=1;} this.reverse[i]=r; }
    for(let i=0;i<size/2;i++){this.cos[i]=Math.cos(2*Math.PI*i/size);this.sin[i]=Math.sin(2*Math.PI*i/size);}
  }
  transform(real: Float64Array | Float32Array, imag: Float64Array | Float32Array, inverse=false): void {
    const n=this.size;
    if(real.length!==n || imag.length!==n) throw new Error('FFT buffer length mismatch');
    for(let i=0;i<n;i++){const j=this.reverse[i];if(j>i){let v=real[i];real[i]=real[j];real[j]=v;v=imag[i];imag[i]=imag[j];imag[j]=v;}}
    for(let len=2;len<=n;len*=2){
      const half=len/2, stride=n/len;
      for(let start=0;start<n;start+=len) for(let j=0;j<half;j++){
        const k=j*stride,c=this.cos[k],s=inverse?this.sin[k]:0-this.sin[k],a=start+j,b=a+half;
        const tr=c*real[b]-s*imag[b],ti=s*real[b]+c*imag[b];
        real[b]=real[a]-tr;imag[b]=imag[a]-ti;real[a]+=tr;imag[a]+=ti;
      }
    }
    if(inverse) for(let i=0;i<n;i++){real[i]/=n;imag[i]/=n;}
  }
  forward(real: Float64Array | Float32Array, imag: Float64Array | Float32Array): void { this.transform(real,imag); }
  inverse(real: Float64Array | Float32Array, imag: Float64Array | Float32Array): void { this.transform(real,imag,true); }
}

export interface RealSpectrum { real: Float64Array; imag: Float64Array }
/** Real transform packs DC..Nyquist only. The scratch buffer and FFT plan are reused. */
export class RealFFT {
  private fft: FFT; private re: Float64Array; private im: Float64Array;
  constructor(readonly size: number) { this.fft=new FFT(size);this.re=new Float64Array(size);this.im=new Float64Array(size); }
  forward(input: ArrayLike<number>, out: RealSpectrum={real:new Float64Array(this.size/2+1),imag:new Float64Array(this.size/2+1)}): RealSpectrum {
    this.re.fill(0);this.im.fill(0);
    for(let i=0;i<Math.min(input.length,this.size);i++)this.re[i]=input[i];
    this.fft.forward(this.re,this.im);out.real.set(this.re.subarray(0,this.size/2+1));out.imag.set(this.im.subarray(0,this.size/2+1));return out;
  }
  inverse(spectrum: RealSpectrum, out: Float32Array | Float64Array=new Float64Array(this.size)): Float32Array | Float64Array {
    const h=this.size/2;
    this.re.set(spectrum.real);this.im.set(spectrum.imag);this.im[0]=this.im[h]=0;
    for(let k=1;k<h;k++){this.re[this.size-k]=spectrum.real[k];this.im[this.size-k]=0-spectrum.imag[k];}
    this.fft.inverse(this.re,this.im);out.set(this.re);return out;
  }
}
export const nextPowerOfTwo = (n: number): number => Math.pow(2,Math.ceil(Math.log2(Math.max(2,n))));
