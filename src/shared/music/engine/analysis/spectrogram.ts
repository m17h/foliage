// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/** Log-frequency spectrogram data for images shown to models and in the UI. */
import type { Stereo } from '../types';
import type { Spectrogram } from './index';
import { framePower } from './fft';

export interface SpectrogramOptions {
  /** Columns (time). Default 800. */
  width?: number;
  /** Rows (log frequency). Default 256. */
  height?: number;
  /** FFT size; default 2048 (4096 for files > 10 s). */
  fftSize?: number;
  minFreq?: number; // default 20
  maxFreq?: number; // default min(20000, sr/2)
  /** Dynamic range shown below the loudest cell. Default 90 dB. */
  range?: number;
}

export function computeSpectrogram(buf: Stereo, opts: SpectrogramOptions = {}): Spectrogram {
  const sr = buf.sampleRate;
  const n = buf.L.length;
  const duration = n / sr;
  const width = Math.max(8, Math.floor(opts.width ?? 800));
  const height = Math.max(8, Math.floor(opts.height ?? 256));
  const N = opts.fftSize ?? (duration > 10 ? 4096 : 2048);
  const minFreq = opts.minFreq ?? 20;
  const maxFreq = Math.min(opts.maxFreq ?? 20000, sr / 2);
  const range = opts.range ?? 90;
  const half = N / 2;
  const binHz = sr / N;

  // Row → bin ranges on a log axis (row 0 = top = maxFreq).
  const rowLo = new Float64Array(height);
  const rowHi = new Float64Array(height);
  const lmin = Math.log(minFreq);
  const lmax = Math.log(maxFreq);
  for (let r = 0; r < height; r++) {
    const y = height - 1 - r; // 0 = bottom
    const f0 = Math.exp(lmin + ((lmax - lmin) * y) / height);
    const f1 = Math.exp(lmin + ((lmax - lmin) * (y + 1)) / height);
    rowLo[r] = f0 / binHz;
    rowHi[r] = f1 / binHz;
  }

  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = 0.5 * (buf.L[i] + buf.R[i]);
  const data = new Float32Array(width * height);
  const pow = new Float64Array(half + 1);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let maxDb = -Infinity;
  for (let c = 0; c < width; c++) {
    const centre = Math.round(((c + 0.5) / width) * n);
    framePower(mono, centre - half, N, pow, re, im);
    for (let r = 0; r < height; r++) {
      const lo = rowLo[r];
      const hi = rowHi[r];
      let p: number;
      if (hi - lo < 1) {
        // Interpolate between bins where rows are denser than bins (low frequencies).
        const x = (lo + hi) / 2;
        const k = Math.floor(x);
        const t = x - k;
        p = (pow[Math.min(half, k)] ?? 0) * (1 - t) + (pow[Math.min(half, k + 1)] ?? 0) * t;
      } else {
        p = 0;
        for (let k = Math.ceil(lo); k <= Math.min(half, Math.floor(hi)); k++) if (pow[k] > p) p = pow[k];
      }
      const d = p > 1e-20 ? 10 * Math.log10(p) : -200;
      data[r * width + c] = d;
      if (d > maxDb) maxDb = d;
    }
  }
  if (!Number.isFinite(maxDb)) maxDb = 0;
  const minDb = maxDb - range;
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(1, (data[i] - minDb) / range));
  return { width, height, data, minFreq, maxFreq, duration, minDb, maxDb };
}
