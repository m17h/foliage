// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Offline FFT convolution for whole buffers (reverb IRs etc.).
 *
 * Overlap-add with one large FFT block per ~2-3 IR lengths instead of uniformly partitioned
 * 1-2k blocks (≈5x fewer operations for multi-second IRs), and the two channels of a stereo pair
 * share every transform: z = xL + i·xR is transformed once and, since both signals and both IRs
 * are real, Y[k] = Z[k]·(HL[k]+HR[k])/2 + conj(Z[N−k])·(HL[k]−HR[k])/2 gives
 * IFFT(Y) = (xL∗hL) + i·(xR∗hR). Accumulation is float64; results match direct convolution to
 * float64 rounding (~1e-15 relative).
 */

interface Plan {
  n: number;
  rev: Uint32Array;
  cos: Float64Array;
  sin: Float64Array;
}
const plans = new Map<number, Plan>();
function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 1; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  p = { n, rev, cos, sin };
  if (plans.size > 8) plans.clear();
  plans.set(n, p);
  return p;
}

/**
 * In-place forward complex FFT (e^{-iωt}), unnormalised. Radix-2² decimation in time: pairs of
 * radix-2 stages are fused into one pass over memory (same multiplies, half the passes — ~1.8x
 * faster at the large sizes used for convolution, where it is memory-bound).
 */
export function fftInPlace(re: Float64Array, im: Float64Array, p: Plan = plan(re.length)): void {
  const n = p.n;
  const rev = p.rev;
  const C = p.cos;
  const S = p.sin;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  let h = 1;
  if (Math.round(Math.log2(n)) & 1) {
    for (let a = 0; a < n; a += 2) {
      const b = a + 1;
      const tr = re[b];
      const ti = im[b];
      re[b] = re[a] - tr;
      im[b] = im[a] - ti;
      re[a] += tr;
      im[a] += ti;
    }
    h = 2;
  }
  // Stages of span h and 2h at once: groups p0..p3 = s+j + {0,h,2h,3h}.
  for (; 4 * h <= n; h *= 4) {
    const st4 = n / (4 * h);
    const st2 = 2 * st4;
    for (let s = 0; s < n; s += 4 * h) {
      for (let j = 0; j < h; j++) {
        const wr = C[j * st4];
        const wi = S[j * st4];
        const tr1 = C[j * st2];
        const ti1 = S[j * st2];
        const p0 = s + j;
        const p1 = p0 + h;
        const p2 = p1 + h;
        const p3 = p2 + h;
        let xr = re[p1];
        let xi = im[p1];
        const q1r = tr1 * xr - ti1 * xi;
        const q1i = ti1 * xr + tr1 * xi;
        xr = re[p3];
        xi = im[p3];
        const q3r = tr1 * xr - ti1 * xi;
        const q3i = ti1 * xr + tr1 * xi;
        const a0r = re[p0] + q1r;
        const a0i = im[p0] + q1i;
        const a1r = re[p0] - q1r;
        const a1i = im[p0] - q1i;
        const a2r = re[p2] + q3r;
        const a2i = im[p2] + q3i;
        const a3r = re[p2] - q3r;
        const a3i = im[p2] - q3i;
        const b2r = wr * a2r - wi * a2i;
        const b2i = wi * a2r + wr * a2i;
        // (−i)·W·a3
        const c3r = wr * a3r - wi * a3i;
        const c3i = wi * a3r + wr * a3i;
        re[p0] = a0r + b2r;
        im[p0] = a0i + b2i;
        re[p2] = a0r - b2r;
        im[p2] = a0i - b2i;
        re[p1] = a1r + c3i;
        im[p1] = a1i - c3r;
        re[p3] = a1r - c3i;
        im[p3] = a1i + c3r;
      }
    }
  }
}

const nextPow2 = (x: number): number => {
  let n = 1;
  while (n < x) n <<= 1;
  return n;
};

/** FFT size: one block when the whole job fits, else ≥ 2 IR lengths (block ≥ 1 IR length). */
function chooseSize(inLen: number, irLen: number): number {
  const single = nextPow2(inLen + irLen - 1);
  const blocked = nextPow2(2 * irLen);
  return Math.max(64, Math.min(single, Math.max(blocked, 4096)));
}

/**
 * Convolve the stereo pair (inL∗irL, inR∗irR), returning the first `outLength` samples of each.
 * Silent input blocks are skipped.
 */
export function fftConvolveStereo(
  inL: Float32Array,
  inR: Float32Array,
  irL: ArrayLike<number>,
  irR: ArrayLike<number>,
  outLength = Math.max(inL.length, inR.length) + Math.max(irL.length, irR.length) - 1,
): [Float32Array, Float32Array] {
  const outL = new Float32Array(Math.max(0, outLength));
  const outR = new Float32Array(Math.max(0, outLength));
  const inLen = Math.max(inL.length, inR.length);
  const M = Math.max(irL.length, irR.length);
  if (!inLen || !M || !outLength) return [outL, outR];
  const N = chooseSize(Math.min(inLen, outLength), M);
  const B = N - M + 1;
  const p = plan(N);
  // IR spectra → A = (HL+HR)/2, Bc = (HL−HR)/2 (from the packed transform of hL + i·hR).
  const hr = new Float64Array(N);
  const hi = new Float64Array(N);
  for (let i = 0; i < irL.length; i++) hr[i] = irL[i];
  for (let i = 0; i < irR.length; i++) hi[i] = irR[i];
  fftInPlace(hr, hi, p);
  const Ar = new Float64Array(N);
  const Ai = new Float64Array(N);
  const Br = new Float64Array(N);
  const Bi = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const m = (N - k) & (N - 1);
    // HL = (H[k] + conj(H[N−k]))/2, HR = (H[k] − conj(H[N−k]))/(2i)
    const hLr = 0.5 * (hr[k] + hr[m]);
    const hLi = 0.5 * (hi[k] - hi[m]);
    const hRr = 0.5 * (hi[k] + hi[m]);
    const hRi = -0.5 * (hr[k] - hr[m]);
    Ar[k] = 0.5 * (hLr + hRr);
    Ai[k] = 0.5 * (hLi + hRi);
    Br[k] = 0.5 * (hLr - hRr);
    Bi[k] = 0.5 * (hLi - hRi);
  }
  const zr = hr; // reuse
  const zi = hi;
  const yr = new Float64Array(N);
  const yi = new Float64Array(N);
  const accL = new Float64Array(N);
  const accR = new Float64Array(N);
  const invN = 1 / N;
  const blocks = Math.ceil(Math.min(inLen, outLength) / B);
  for (let b = 0, s = 0; s < outLength; b++, s += B) {
    if (b < blocks) {
      zr.fill(0);
      zi.fill(0);
      let any = false;
      const e = Math.min(inLen, s + B);
      for (let i = s; i < e; i++) {
        const l = i < inL.length ? inL[i] : 0;
        const r = i < inR.length ? inR[i] : 0;
        zr[i - s] = Number.isFinite(l) ? l : 0;
        zi[i - s] = Number.isFinite(r) ? r : 0;
        if (l !== 0 || r !== 0) any = true;
      }
      if (any) {
        fftInPlace(zr, zi, p);
        // Y[k] = Z[k]·A[k] + conj(Z[N−k])·Bc[k]; inverse via conj(FFT(conj(Y)))/N.
        for (let k = 0; k < N; k++) {
          const m = (N - k) & (N - 1);
          const a = zr[k];
          const c = zi[k];
          const d = zr[m];
          const f = 0 - zi[m];
          const re = a * Ar[k] - c * Ai[k] + d * Br[k] - f * Bi[k];
          const im = a * Ai[k] + c * Ar[k] + d * Bi[k] + f * Br[k];
          yr[k] = re;
          yi[k] = -im;
        }
        fftInPlace(yr, yi, p);
        for (let t = 0; t < N; t++) {
          accL[t] += yr[t] * invN;
          accR[t] -= yi[t] * invN;
        }
      }
    }
    // Emit B finished samples, shift the accumulator.
    const e = Math.min(outLength, s + B);
    for (let i = s; i < e; i++) {
      outL[i] = accL[i - s];
      outR[i] = accR[i - s];
    }
    accL.copyWithin(0, B);
    accR.copyWithin(0, B);
    accL.fill(0, N - B);
    accR.fill(0, N - B);
    if (b >= blocks && s + B >= Math.min(outLength, inLen + M - 1)) break;
  }
  return [outL, outR];
}
