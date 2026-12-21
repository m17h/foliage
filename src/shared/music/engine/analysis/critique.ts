// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Rule-based critique: turns analysis numbers (and the spec itself) into findings a model
 * can act on. Every finding should name the audible problem AND a concrete spec-level fix.
 * Rules encode the usual reasons AI-made audio sounds cheap.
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
  if (a.loudness.range < 2 && a.duration > 20) add('info', 'flat-arrangement', `Loudness range ${a.loudness.range} LU — the whole piece sits at one level.`, 'Create sections: drop drums/bass for a breakdown, use part `velocity` multipliers, add or remove tracks over time.');
  if (a.loudness.range > 15) add('warn', 'too-dynamic', `Loudness range ${a.loudness.range} LU — quiet parts will be lost under gameplay.`, 'Even out sections with track gains or a bus compressor.');
  if (a.crestDb < 7) add('warn', 'over-limited', `Crest factor ${a.crestDb} dB — over-compressed/limited.`, 'Lower master loudness target or reduce drive/compression; keep the kick and snare transients.');
  // Unweighted power below 250 Hz is naturally 50–80 % in music with kick and bass. Mud is a
  // low-mid (250–500 Hz) build-up that masks the mids, so compare those two bands instead.
  if (b.lowMid > 12 && b.lowMid > 1.5 * b.mid) add('warn', 'muddy', `Low-mids (250–500 Hz, ${Math.round(b.lowMid)}%) outweigh the mids (500 Hz–2 kHz, ${Math.round(b.mid)}%) — muddy, boxy mix.`, 'Highpass pads/keys at 150–250 Hz, voice chords higher (octave 4+), dip 300–400 Hz by 2–4 dB on pads, keep only bass and kick below 150 Hz.');
  else if (b.low > 88) add('warn', 'bass-heavy', `${Math.round(b.low)}% of energy is below 250 Hz — almost all low end; it will vanish on laptop/phone speakers.`, 'Lower bass/kick gain, add mid-range parts (keys, lead or arp at octave 4–5), or drive the bass lightly for audible harmonics.');
  if (b.low < 12 && a.duration > 5) add('info', 'no-low-end', 'Very little low end.', 'Add a bass track or lower octave; check the bass instrument is not highpassed.');
  if (b.high > 40) add('warn', 'bright-mix', `Mix is very bright (${Math.round(b.high)}% above 4 kHz).`, 'Lowpass hats/noise layers, reduce supersaw brightness, eq highshelf -2 dB.');
  if (a.stereo.width < 0.05 && a.duration > 5) add('info', 'mono-mix', 'Mix is almost mono.', 'Pan secondary tracks (±0.2–0.6), use stereo reverb sends, chorus on pads.');
  if (!spec) return;
  const flatVel = spec.tracks.some((t) => t.parts.some((p) => p.kind === 'notes' && p.notes.length >= 4 && new Set(p.notes.map((n) => n.v ?? 0.8)).size === 1));
  if (flatVel) add('warn', 'flat-velocity', 'Some notes parts use identical velocities — robotic.', 'Vary `v` (accents on strong beats 0.85–1, others 0.55–0.75), or use melody strings with per-note velocity.');
  if (!spec.buses || Object.keys(spec.buses).length === 0) add('info', 'no-buses', 'No shared effect buses; instruments sound like they are in different rooms.', 'Add buses {"verb": {effects:[reverb mix 1]}, "delay": {...}} and track `sends` (-18..-8 dB).');
  const hasKick = spec.tracks.some((t) => t.parts.some((p) => p.kind === 'steps' && Object.keys(p.rows).some((k) => /kick|bd/i.test(k))));
  const hasDuck = JSON.stringify(spec.tracks).includes('"duck"') || JSON.stringify(spec.buses ?? {}).includes('"duck"');
  if (hasKick && !hasDuck && spec.tracks.length >= 3) add('info', 'no-sidechain', 'Kick and bass/pads compete.', 'Add {type:"duck", key:"<kick track>", amount: 4-8} to the bass and pad tracks.');
  if (spec.tracks.length >= 3 && spec.tracks.every((t) => t.gain === undefined || t.gain === 0)) add('info', 'unbalanced', 'All track gains are 0 dB — almost certainly unbalanced.', 'Set track gains: drums/bass as reference, chords -4..-8 dB, pads -8..-12 dB, lead -2..-6 dB.');
  if (!spec.loop) add('info', 'not-loop', 'Not marked as a loop.', 'For in-game background music set loop:true for a seamless loop.');
}
