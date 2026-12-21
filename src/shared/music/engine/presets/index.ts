// @ts-nocheck -- vendored: see ../README.md (types still flow out; the source is checked with looser index rules)
/**
 * Built-in preset registry. Presets are curated, high-quality starting points that models
 * and users copy and adapt. Content files register themselves via the lists below.
 */
import type { Instrument, SfxSpec } from '../spec/schema';
import { instrumentPresets } from './instruments';

export type PresetKind = 'sfx' | 'music' | 'ambience' | 'instrument';

export interface Preset {
  name: string; // kebab-case, unique
  kind: PresetKind;
  category: string; // e.g. "ui", "impact", "weapon", "magic", "foley", "drums", "keys", "pad", "bass"
  description: string; // what it sounds like + what to tweak
  tags?: string[];
  /** Still plays in songs that name it, but is not offered: a recorded instrument does the same better. */
  hidden?: boolean;
  spec: SfxSpec | Instrument;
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
