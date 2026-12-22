// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
// OWNER: orchestrator. Interface is final; implementation lands in analysis/*.ts.
import type { Stereo } from '../types';

export interface BandEnergy {
  band: 'sub' | 'bass' | 'low-mid' | 'mid' | 'high-mid' | 'presence' | 'air';
  lo: number;
  hi: number;
  /** Share of total energy in dB relative to the loudest band (0 = loudest). */
  relDb: number;
  /** Percent of total spectral energy. */
  percent: number;
}

export interface Analysis {
  duration: number;
  sampleRate: number;
  loudness: { integrated: number; momentaryMax: number; shortTermMax: number; range: number };
  peak: { sample: number; true: number };
  rmsDb: number;
  crestDb: number;
  dcOffset: number;
  clippedSamples: number;
  spectrum: {
    centroid: number;
    rolloff85: number;
    flatness: number; // 0 tonal .. 1 noise-like
    bands: BandEnergy[];
    /** Strongest spectral peaks (Hz) — reveals pitch/resonances. */
    peaks: { freq: number; db: number; note: string }[];
    /** 0..1 share of spectral energy within ±1/4 tone of the two strongest peaks. ~1 = a bare (beep-like) tone. */
    tonalEnergy: number;
  };
  stereo: { correlation: number; width: number; balanceDb: number };
  envelope: {
    attack: number; // seconds from onset to peak
    peakTime: number;
    decay60: number | null; // seconds from peak to -60 dB (null if never)
    leadingSilence: number;
    trailingSilence: number;
    endsAbruptly: boolean; // last 10 ms still loud → probable click/cut
    onsets: number[]; // seconds
  };
  /** Coarse RMS envelope in dBFS (louder channel) for quick shape inspection. */
  envelopeDb: number[];
  /** Frames per second of envelopeDb (100 for files ≤ 20 s, lower for long files). */
  envelopeRate: number;
}

export interface Finding {
  level: 'error' | 'warn' | 'info';
  code: string;
  message: string;
  /** Concrete, spec-level suggestion. */
  fix?: string;
}

export interface Spectrogram {
  width: number;
  height: number;
  /** Row-major, row 0 = highest frequency; values 0..1 (normalised dB). */
  data: Float32Array;
  minFreq: number;
  maxFreq: number;
  duration: number;
  minDb: number;
  maxDb: number;
}

export { analyzeAudio, measureLoopSeam, spectrumOf } from './analyze';
export { critique, type CritiqueContext } from './critique';
export { computeSpectrogram, type SpectrogramOptions } from './spectrogram';
