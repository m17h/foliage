// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Objective analysis of a rendered buffer. Designed to be read by a model that cannot
 * listen: every number maps to something audible (loudness, punch, balance, width, tail).
 */
import type { Stereo } from '../types';
import type { Analysis, BandEnergy } from './index';
import { measureLoudness, samplePeakDb, truePeakDb } from './loudness';
import { framePower } from './fft';
import { midiToName, freqToMidi } from '../spec/notes';

const BANDS: [BandEnergy['band'], number, number][] = [
  ['sub', 20, 60],
  ['bass', 60, 250],
  ['low-mid', 250, 500],
  ['mid', 500, 2000],
  ['high-mid', 2000, 4000],
  ['presence', 4000, 8000],
  ['air', 8000, 20000],
];

const db = (p: number) => (p <= 1e-20 ? -200 : 10 * Math.log10(p));
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r1 = (x: number) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : x);

function mid(buf: Stereo): Float32Array {
  const m = new Float32Array(buf.L.length);
  for (let i = 0; i < m.length; i++) m[i] = 0.5 * (buf.L[i] + buf.R[i]);
  return m;
}

function averageSpectrum(x: Float32Array, n: number): Float64Array {
  const acc = new Float64Array(n / 2 + 1);
  const frame = new Float64Array(n / 2 + 1);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  // Power uses the squared window, and Hann² sums to a constant only at 75 % overlap; frames start
  // three hops before t=0 (framePower zero-pads). Every sample is then weighted equally. Otherwise
  // the first ~20 ms (where SFX transients live) is attenuated 15–30 dB and band balance is biased
  // toward the later, sustained layers.
  const hop = n / 4;
  const first = -3;
  const last = Math.max(0, Math.ceil(x.length / hop) - 1);
  const frames = last - first + 1;
  // Cap the number of frames for long files by striding (keeps analysis fast).
  const stride = Math.max(1, Math.floor(frames / 1500));
  let count = 0;
  for (let f = first; f <= last; f += stride) {
    framePower(x, f * hop, n, frame, re, im);
    for (let k = 0; k < acc.length; k++) acc[k] += frame[k];
    count++;
  }
  for (let k = 0; k < acc.length; k++) acc[k] /= count;
  return acc;
}

function spectralStats(spec: Float64Array, sr: number, n: number): Analysis['spectrum'] {
  const binHz = sr / n;
  let total = 0;
  let weighted = 0;
  for (let k = 1; k < spec.length; k++) {
    const f = k * binHz;
    if (f < 20) continue;
    total += spec[k];
    weighted += spec[k] * f;
  }
  const centroid = total > 0 ? weighted / total : 0;
  let cum = 0;
  let rolloff = 0;
  for (let k = 1; k < spec.length; k++) {
    if (k * binHz < 20) continue;
    cum += spec[k];
    if (cum >= 0.85 * total) {
      rolloff = k * binHz;
      break;
    }
  }
  // Flatness over 50 Hz .. 16 kHz
  let logSum = 0;
  let linSum = 0;
  let cnt = 0;
  for (let k = 1; k < spec.length; k++) {
    const f = k * binHz;
    if (f < 50 || f > 16000) continue;
    const p = spec[k] + 1e-20;
    logSum += Math.log(p);
    linSum += p;
    cnt++;
  }
  const flatness = cnt && linSum > 0 ? Math.exp(logSum / cnt) / (linSum / cnt) : 0;
  const bandPow = BANDS.map(([band, lo, hi]) => {
    let p = 0;
    for (let k = Math.max(1, Math.floor(lo / binHz)); k <= Math.min(spec.length - 1, Math.ceil(hi / binHz)); k++) {
      const f = k * binHz;
      if (f >= lo && f < hi) p += spec[k];
    }
    return { band, lo, hi, p };
  });
  const bandTotal = bandPow.reduce((a, b) => a + b.p, 0) || 1;
  const bandMax = Math.max(...bandPow.map((b) => b.p)) || 1;
  const bands: BandEnergy[] = bandPow.map((b) => ({
    band: b.band,
    lo: b.lo,
    hi: b.hi,
    relDb: r1(db(b.p) - db(bandMax)),
    percent: r1((100 * b.p) / bandTotal),
  }));
  // Spectral peaks: local maxima ≥ 10 dB above a smoothed floor, parabolic interpolation.
  const dbs = new Float64Array(spec.length);
  for (let k = 0; k < spec.length; k++) dbs[k] = db(spec[k]);
  let globalMax = -Infinity;
  for (let k = 1; k < spec.length; k++) if (k * binHz >= 20 && dbs[k] > globalMax) globalMax = dbs[k];
  const cands: { freq: number; db: number }[] = [];
  const W = 12;
  for (let k = 2; k < spec.length - 2; k++) {
    const f = k * binHz;
    if (f < 25 || f > 18000) continue;
    if (!(dbs[k] > dbs[k - 1] && dbs[k] >= dbs[k + 1])) continue;
    if (dbs[k] < globalMax - 40) continue;
    let floor = 0;
    let c = 0;
    for (let j = Math.max(1, k - W); j <= Math.min(spec.length - 1, k + W); j++) {
      floor += dbs[j];
      c++;
    }
    floor /= c;
    if (dbs[k] - floor < 8) continue;
    const a = dbs[k - 1];
    const b = dbs[k];
    const g = dbs[k + 1];
    const denom = a - 2 * b + g;
    const off = denom !== 0 ? (0.5 * (a - g)) / denom : 0;
    cands.push({ freq: (k + off) * binHz, db: b - globalMax });
  }
  cands.sort((x, y) => y.db - x.db);
  const peaks: Analysis['spectrum']['peaks'] = [];
  for (const c of cands) {
    if (peaks.some((p) => Math.abs(12 * Math.log2(p.freq / c.freq)) < 0.5)) continue;
    peaks.push({ freq: r1(c.freq), db: r1(c.db), note: midiToName(freqToMidi(c.freq)) });
    if (peaks.length >= 6) break;
  }
  // Energy concentrated on the two strongest peaks (±1/4 tone, at least ±3 bins for the Hann main lobe).
  let onPeaks = 0;
  if (total > 0) {
    const used = new Uint8Array(spec.length);
    for (const p of cands.length ? peaks.slice(0, 2) : []) {
      const k0 = p.freq / binHz;
      const span = Math.max(3, k0 * (Math.pow(2, 1 / 24) - 1));
      for (let k = Math.max(1, Math.floor(k0 - span)); k <= Math.min(spec.length - 1, Math.ceil(k0 + span)); k++) {
        if (used[k] || k * binHz < 20) continue;
        used[k] = 1;
        onPeaks += spec[k];
      }
    }
  }
  const tonalEnergy = total > 0 ? Math.min(1, onPeaks / total) : 0;
  return { centroid: Math.round(centroid), rolloff85: Math.round(rolloff), flatness: r3(flatness), bands, peaks, tonalEnergy: r3(tonalEnergy) };
}

/** The average spectrum of the whole buffer: the slow half of an analysis, which can be worked out elsewhere. */
export const spectrumOf = (buf: Stereo): Analysis['spectrum'] => spectralStats(averageSpectrum(mid(buf), 8192), buf.sampleRate, 8192);

/** `known`: what has been worked out before (`power`: kPower). */
export function analyzeAudio(buf: Stereo, known: { power?: Float64Array; spectrum?: Analysis['spectrum'] } = {}): Analysis {
  const sr = buf.sampleRate;
  const n = buf.L.length;
  const duration = n / sr;
  const loud = measureLoudness(buf, known.power);
  const peakSample = samplePeakDb(buf);
  const peakTrue = truePeakDb(buf);

  let sumL = 0;
  let sumR = 0;
  let sumLR = 0;
  let sumM = 0;
  let sumS = 0;
  let dc = 0;
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const l = buf.L[i];
    const r = buf.R[i];
    sumL += l * l;
    sumR += r * r;
    sumLR += l * r;
    const m = 0.5 * (l + r);
    const s = 0.5 * (l - r);
    sumM += m * m;
    sumS += s * s;
    dc += m;
    if (Math.abs(l) >= 0.9999 || Math.abs(r) >= 0.9999) clipped++;
  }
  const rms = Math.sqrt((sumL + sumR) / (2 * Math.max(1, n)));
  const rmsDb = rms > 1e-12 ? 20 * Math.log10(rms) : -240;
  const corr = sumL > 0 && sumR > 0 ? sumLR / Math.sqrt(sumL * sumR) : 1;
  const mRms = Math.sqrt(sumM);
  const sRms = Math.sqrt(sumS);
  const width = mRms + sRms > 0 ? sRms / (mRms + sRms) : 0;
  const balanceDb = sumL > 0 && sumR > 0 ? 10 * Math.log10(sumL / sumR) : 0;

  // Envelope (RMS over 10 ms windows of the louder channel), adaptive resolution for long files.
  const envRate = duration <= 20 ? 100 : Math.max(2, Math.floor(2000 / duration));
  const win = Math.max(1, Math.round(sr / envRate));
  const frames = Math.max(1, Math.ceil(n / win));
  const envDb = new Array<number>(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const a = f * win;
    const b = Math.min(n, a + win);
    for (let i = a; i < b; i++) s += Math.max(buf.L[i] * buf.L[i], buf.R[i] * buf.R[i]);
    envDb[f] = b > a ? r1(db(s / (b - a))) : -200;
  }
  let peakFrame = 0;
  for (let f = 1; f < frames; f++) if (envDb[f] > envDb[peakFrame]) peakFrame = f;
  const envPeak = envDb[peakFrame];

  // Sample-level onset/peak for attack time.
  let absPeak = 0;
  let absPeakIdx = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(Math.abs(buf.L[i]), Math.abs(buf.R[i]));
    if (a > absPeak) {
      absPeak = a;
      absPeakIdx = i;
    }
  }
  const silenceAmp = Math.max(Math.pow(10, -70 / 20), absPeak * Math.pow(10, -60 / 20));
  let first = 0;
  while (first < n && Math.max(Math.abs(buf.L[first]), Math.abs(buf.R[first])) < silenceAmp) first++;
  let last = n - 1;
  while (last > first && Math.max(Math.abs(buf.L[last]), Math.abs(buf.R[last])) < silenceAmp) last--;
  const leadingSilence = first / sr;
  const trailingSilence = (n - 1 - last) / sr;
  // Attack: onset (−40 dB re peak) to the envelope peak.
  const onsetAmp = absPeak * 0.01;
  let onset = 0;
  while (onset < n && Math.max(Math.abs(buf.L[onset]), Math.abs(buf.R[onset])) < onsetAmp) onset++;
  const peakTime = (peakFrame + 0.5) / envRate;
  const attack = Math.max(0, Math.min(peakTime, absPeakIdx / sr) - onset / sr);
  // Decay to −60 dB relative to the envelope peak (stays below).
  let decay60: number | null = null;
  for (let f = frames - 1; f > peakFrame; f--) {
    if (envDb[f] > envPeak - 60) {
      decay60 = f + 1 < frames ? (f + 1 - peakFrame) / envRate : null;
      break;
    }
  }
  if (decay60 === null && peakFrame < frames - 1 && envDb[frames - 1] <= envPeak - 60) decay60 = 1 / envRate;
  // Abrupt end: final 10 ms still within 30 dB of the peak.
  const tailN = Math.min(n, Math.round(0.01 * sr));
  let tailE = 0;
  for (let i = n - tailN; i < n; i++) tailE += Math.max(buf.L[i] * buf.L[i], buf.R[i] * buf.R[i]);
  const tailDb = tailN ? db(tailE / tailN) : -200;
  const endsAbruptly = tailDb > envPeak - 30 && tailDb > -50;
  // Onsets: envelope rises of ≥ 6 dB over ≤ 30 ms above (peak − 35 dB), 50 ms min gap.
  const onsets: number[] = [];
  const look = Math.max(1, Math.round(0.03 * envRate));
  let lastOnset = -1;
  for (let f = look; f < frames && onsets.length < 64; f++) {
    if (envDb[f] < envPeak - 35) continue;
    if (envDb[f] - envDb[f - look] >= 6 && (lastOnset < 0 || (f - lastOnset) / envRate >= 0.05)) {
      onsets.push(r3((f - look) / envRate));
      lastOnset = f;
    }
  }
  if (!onsets.length && absPeak > 0) onsets.push(r3(onset / sr));

  const spectrum = known.spectrum ?? spectrumOf(buf);

  return {
    duration: r3(duration),
    sampleRate: sr,
    loudness: { integrated: r1(loud.integrated), momentaryMax: r1(loud.momentaryMax), shortTermMax: r1(loud.shortTermMax), range: r1(loud.range) },
    peak: { sample: r1(peakSample), true: r1(peakTrue) },
    rmsDb: r1(rmsDb),
    crestDb: r1(peakSample - rmsDb),
    dcOffset: Math.round((dc / Math.max(1, n)) * 1e5) / 1e5,
    clippedSamples: clipped,
    spectrum,
    stereo: { correlation: r3(corr), width: r3(width), balanceDb: r1(balanceDb) },
    envelope: {
      attack: r3(attack),
      peakTime: r3(peakTime),
      decay60: decay60 === null ? null : r3(decay60),
      leadingSilence: r3(leadingSilence),
      trailingSilence: r3(trailingSilence),
      endsAbruptly,
      onsets,
    },
    envelopeDb: envDb,
    envelopeRate: envRate,
  };
}

/**
 * Loop seam check: ratio of the end→start sample jump to the 99th percentile of normal
 * adjacent-sample differences. > ~2.5 means an audible click when the file loops.
 */
export function measureLoopSeam(buf: Stereo): number {
  const n = buf.L.length;
  if (n < 4) return 0;
  let worst = 0;
  for (const ch of [buf.L, buf.R]) {
    const stride = Math.max(1, Math.floor(n / 200000));
    const diffs = new Float64Array(Math.ceil((n - 1) / stride));
    for (let i = 1, k = 0; i < n; i += stride) diffs[k++] = Math.abs(ch[i] - ch[i - 1]);
    diffs.sort();
    const p99 = diffs[Math.floor(0.99 * (diffs.length - 1))] || 1e-9;
    const seam = Math.abs(ch[0] - ch[n - 1]);
    worst = Math.max(worst, seam / Math.max(p99, 1e-6));
  }
  return Math.round(worst * 100) / 100;
}
