// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** RBJ audio EQ cookbook. Coefficients use a0 = 1; transposed direct form II. */
export type FilterMode = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peak' | 'lowshelf' | 'highshelf' | 'allpass';
export interface BiquadCoefficients { b0: number; b1: number; b2: number; a1: number; a2: number }
export const clean = (x: number): number => Number.isFinite(x) && Math.abs(x) > 1e-30 ? x : 0;
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo));

export function biquadCoefficients(mode: FilterMode, freq: number, q: number, gain: number, sampleRate: number): BiquadCoefficients {
  const w = 2 * Math.PI * clamp(freq, 1e-3, sampleRate * 0.49) / sampleRate;
  const c = Math.cos(w), s = Math.sin(w), a = s / (2 * clamp(q, 0.05, 100));
  const A = Math.pow(10, clamp(gain, -60, 60) / 40), b = 2 * Math.sqrt(A) * a;
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  switch (mode) {
    case 'lowpass': b0 = (1-c)/2; b1=1-c; b2=b0; a0=1+a; a1=-2*c; a2=1-a; break;
    case 'highpass': b0=(1+c)/2; b1=-(1+c); b2=b0; a0=1+a; a1=-2*c; a2=1-a; break;
    case 'bandpass': b0=a; b2=-a; a0=1+a; a1=-2*c; a2=1-a; break;
    case 'notch': b0=1; b1=-2*c; b2=1; a0=1+a; a1=-2*c; a2=1-a; break;
    case 'allpass': b0=1-a; b1=-2*c; b2=1+a; a0=1+a; a1=-2*c; a2=1-a; break;
    case 'peak': b0=1+a*A; b1=-2*c; b2=1-a*A; a0=1+a/A; a1=-2*c; a2=1-a/A; break;
    case 'lowshelf':
      b0=A*((A+1)-(A-1)*c+b); b1=2*A*((A-1)-(A+1)*c); b2=A*((A+1)-(A-1)*c-b);
      a0=(A+1)+(A-1)*c+b; a1=-2*((A-1)+(A+1)*c); a2=(A+1)+(A-1)*c-b; break;
    case 'highshelf':
      b0=A*((A+1)+(A-1)*c+b); b1=-2*A*((A-1)+(A+1)*c); b2=A*((A+1)+(A-1)*c-b);
      a0=(A+1)-(A-1)*c+b; a1=2*((A-1)-(A+1)*c); a2=(A+1)-(A-1)*c-b; break;
  }
  return { b0:b0/a0, b1:b1/a0, b2:b2/a0, a1:a1/a0, a2:a2/a0 };
}

export class Biquad {
  coefficients: BiquadCoefficients;
  private z1 = 0; private z2 = 0;
  constructor(readonly sampleRate: number, mode: FilterMode = 'lowpass', freq = 1000, q = Math.SQRT1_2, gain = 0) {
    this.coefficients = biquadCoefficients(mode, freq, q, gain, sampleRate);
  }
  set(mode: FilterMode, freq: number, q = Math.SQRT1_2, gain = 0): void { this.coefficients = biquadCoefficients(mode, freq, q, gain, this.sampleRate); }
  process(x: number): number {
    const c = this.coefficients, y = c.b0 * clean(x) + this.z1;
    this.z1 = clean(c.b1*x - c.a1*y + this.z2); this.z2 = clean(c.b2*x - c.a2*y);
    return clean(y);
  }
  /** Same arithmetic as process() per sample (bit-identical), with coefficients/state in locals. */
  processBuffer(buffer: Float32Array | Float64Array): void {
    const { b0, b1, b2, a1, a2 } = this.coefficients;
    let z1 = this.z1, z2 = this.z2;
    for (let i=0;i<buffer.length;i++) {
      const x = buffer[i], y = b0 * clean(x) + z1;
      z1 = clean(b1*x - a1*y + z2); z2 = clean(b2*x - a2*y);
      buffer[i] = clean(y);
    }
    this.z1 = z1; this.z2 = z2;
  }
  reset(): void { this.z1 = this.z2 = 0; }
}

/** Qs for a 2/4/8-pole Butterworth cascade, ascending Q. */
export function butterworthQs(slope: 12 | 24 | 48 = 12): number[] {
  const n = slope / 6;
  return Array.from({ length: n/2 }, (_, i) => 1/(2*Math.cos(Math.PI*(2*i+1)/(2*n))));
}

/** Linear magnitude response at frequency Hz. */
export function biquadMagnitude(c: BiquadCoefficients, freq: number, sampleRate: number): number {
  const w=2*Math.PI*freq/sampleRate, re=Math.cos(w), im=-Math.sin(w), r2=Math.cos(2*w), i2=-Math.sin(2*w);
  return Math.hypot(c.b0+c.b1*re+c.b2*r2, c.b1*im+c.b2*i2) / Math.hypot(1+c.a1*re+c.a2*r2,c.a1*im+c.a2*i2);
}
