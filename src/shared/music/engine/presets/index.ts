// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Built-in preset registry. Presets are curated, high-quality starting points that models
 * and users copy and adapt. Content files register themselves via the lists below.
 */
import type { Instrument, SfxSpec } from '../spec/schema';
import { instrumentPresets } from './instruments';

export type PresetKind = 'sfx' | 'music' | 'ambience' | 'instrument';

/** A slider of an instrument, in plain words. It turns one or several numbers of its spec. */
export interface PresetKnob {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Places in the spec ("effects/0/drive") and what a step of the slider is there (times `by`, plus `from`). */
  turns: { at: string; by?: number; from?: number }[];
}

export interface Preset {
  name: string; // kebab-case, unique
  kind: PresetKind;
  category: string; // e.g. "ui", "impact", "weapon", "magic", "foley", "drums", "keys", "pad", "bass"
  description: string; // what it sounds like + what to tweak
  tags?: string[];
  /** Still plays in songs that name it, but is not offered: a recorded instrument does the same better. */
  hidden?: boolean;
  /** The few sliders a person gets for it: a song sets them on the track ("knobs": { "drive": 7 }). */
  knobs?: Record<string, PresetKnob>;
  spec: SfxSpec | Instrument;
}

/** The instrument with its sliders set: a copy of the preset's spec, or null when it has none of them. */
export function turnKnobs(name: string, values: Record<string, number>): Instrument | null {
  const preset = getPreset(name);
  const set = Object.entries(values).filter(([knob]) => preset?.knobs?.[knob]);
  if (!preset || !set.length) return null;
  const spec = structuredClone(preset.spec);
  for (const [knob, value] of set) {
    const { min, max, turns } = preset.knobs[knob];
    const v = Math.max(min, Math.min(max, value));
    for (const { at, by = 1, from = 0 } of turns) {
      const steps = at.split('/');
      let place = spec;
      for (const step of steps.slice(0, -1)) place = place[step];
      place[steps.at(-1)] = v * by + from;
    }
  }
  return spec as Instrument;
}

export function allPresets(): Preset[] {
  return instrumentPresets;
}

let index: Map<string, Preset> | undefined;
const byName = () => (index ??= new Map(allPresets().map((p) => [p.name, p])));

export function getPreset(name: string): Preset | undefined {
  return byName().get(name);
}

export function listPresets(filter: { kind?: PresetKind; category?: string; query?: string } = {}): Preset[] {
  const q = filter.query?.toLowerCase();
  return allPresets().filter(
    (p) =>
      (!filter.kind || p.kind === filter.kind) &&
      (!filter.category || p.category === filter.category) &&
      (!q || [p.name, p.description, p.category, ...(p.tags ?? [])].join(' ').toLowerCase().includes(q)),
  );
}

/** The sets of recorded notes an instrument plays (../../recorded.ts). */
export function instrumentRecordings(inst: Instrument | undefined): string[] {
  let found = inst;
  for (let i = 0; i < 5 && found?.type === 'preset'; i++) found = getPreset(found.name)?.spec as Instrument | undefined;
  if (found?.type === 'recorded') return typeof found.recording === 'string' ? [found.recording] : found.recording.map((p) => p.name);
  if (found?.type !== 'kit') return [];
  return [...new Set(Object.values(found.pieces).flatMap((p) => ('recorded' in p ? [p.recorded.split('/')[0]] : [])))];
}
