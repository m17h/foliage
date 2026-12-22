// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Turns analysis numbers into findings a model can act on. Technical faults (clipping, silence, a
 * click) say how to fix them. What only differs from the average song is an observation and asks
 * whether it was meant: a style can be right to be dark, loud or narrow.
 */
import type { Analysis, Finding } from './index';
import type { MusicSpec } from '../spec/schema';

export interface CritiqueContext {
  spec?: MusicSpec;
  loop?: boolean;
  /** measureLoopSeam() result for loops (> 2.5 = audible click). */
  loopSeamJump?: number;
}

const band = (a: Analysis, b: string) => a.spectrum.bands.find((x) => x.band === b)?.percent ?? 0;

export function critique(a: Analysis, ctx: CritiqueContext): Finding[] {
  const out: Finding[] = [];
  const add = (level: Finding['level'], code: string, message: string, fix?: string) => out.push({ level, code, message, fix });

  // ── Hard technical problems ──
  if (a.peak.sample < -60 || !Number.isFinite(a.loudness.momentaryMax)) {
    add('error', 'silent', 'The render is (nearly) silent.', 'Check layer gains (dB, not linear), mute flags, missing samples (see warnings), and envelopes with sustain 0 and a very short decay.');
    return out;
  }
  if (a.clippedSamples > 0) add('error', 'clipping', `${a.clippedSamples} clipped samples.`, 'Lower layer gains or drive amount; let the master normalise level instead of pushing gain.');
  if (a.peak.true > -0.3) add('warn', 'true-peak', `True peak ${a.peak.true} dBTP is above -0.3 dBTP; may distort after MP3/OGG encoding.`, 'Keep master.peak at -1 (default).');
  if (Math.abs(a.dcOffset) > 0.01) add('warn', 'dc-offset', `DC offset ${a.dcOffset}.`, 'Asymmetric drive or a sample with offset: keep master.highpass enabled.');
  // Decorrelated stereo noise (ambience beds) sits near 0; only clearly negative correlation cancels in mono.
  if (a.stereo.correlation < -0.2) add('warn', 'phase', `Stereo correlation ${a.stereo.correlation} (out of phase); it will cancel when summed to mono.`, 'Reduce widener width / unison spread, or keep bassMono on wideners.');

  const low = band(a, 'sub') + band(a, 'bass');
  const high = band(a, 'presence') + band(a, 'air');

  musicRules(a, ctx.spec, add, { low, high, lowMid: band(a, 'low-mid'), mid: band(a, 'mid') });

  if (ctx.loop && ctx.loopSeamJump !== undefined && ctx.loopSeamJump > 2.5) {
    add('warn', 'loop-seam', `Loop seam jump is ${ctx.loopSeamJump.toFixed(1)}x a normal sample step — may click when looped.`, 'Make sure loop:true is set so tails wrap to the start; avoid hard-panned transients exactly at bar 1.');
  }
  return out;
}

type Add = (level: Finding['level'], code: string, message: string, fix?: string) => void;

function musicRules(a: Analysis, spec: MusicSpec | undefined, add: Add, b: { low: number; high: number; lowMid: number; mid: number }) {
  if (a.loudness.range > 15) add('info', 'too-dynamic', `Loudness range ${a.loudness.range} LU: the quiet parts may get lost under the game.`, 'Fine for a scene without other sounds.');
  if (a.crestDb < 7) add('info', 'over-limited', `Crest factor ${a.crestDb} dB: squashed flat.`, 'A wall of sound, or did the drums lose their hit? Less drive and compression brings it back.');
  // Unweighted power below 250 Hz is naturally 50–80 % in music with kick and bass. Mud is a
  // low-mid (250–500 Hz) build-up that masks the mids, so compare those two bands instead.
  if (b.lowMid > 12 && b.lowMid > 1.5 * b.mid) add('info', 'muddy', `More energy at 250 to 500 Hz (${Math.round(b.lowMid)}%) than at 500 Hz to 2 kHz (${Math.round(b.mid)}%).`, 'Warm, or boxy? Pads, keys and low chords usually add up there.');
  else if (b.low > 88) add('info', 'bass-heavy', `${Math.round(b.low)}% of the energy is below 250 Hz, which laptops and phones hardly play.`, 'Is there something up higher to follow on small speakers?');
  if (b.low < 12 && a.duration > 5) add('info', 'no-low-end', 'Very little below 250 Hz.', 'Light on purpose?');
  if (b.high > 40) add('info', 'bright-mix', `Very bright: ${Math.round(b.high)}% above 4 kHz.`, 'Hats, noise and saws add up; tiring in a loop?');
  if (a.stereo.width < 0.05 && a.duration > 5) add('info', 'mono-mix', 'Almost mono.', 'Doubled parts, pads and percussion can go to the sides.');
  if (spec && (!spec.buses || Object.keys(spec.buses).length === 0)) add('info', 'no-buses', 'No track is sent to a room, so nothing shares a space.', 'Dry on purpose, or does it need "sends"?');
}
