/**
 * Instruments made of real recorded notes (../../../recorded.ts). `standIn` names the synthesized
 * one that plays where the recordings are not loaded; those are no longer offered themselves.
 */
import type { Effect, KitInstrument, RecordedInstrument } from '../../spec/schema';
import type { Preset, PresetKnob } from '../index';

type Options = Partial<Omit<RecordedInstrument, 'type' | 'recording'>> & Pick<RecordedInstrument, 'standIn' | 'gain'>;

function played(name: string, category: string, description: string, recording: RecordedInstrument['recording'], options: Options): Preset {
  return { name, kind: 'instrument', category, description, tags: [category, 'recorded', 'acoustic', 'real'], spec: { type: 'recorded', recording, ...options } };
}

const solo = { legato: true, release: 0.16 };
const lowCut = (freq: number): Effect => ({ type: 'filter', mode: 'highpass', freq });

/** Levels were set so that every instrument at 0 dB, playing its usual part, is about as loud as the others. */
const melodic: Preset[] = [
  played('grand-piano', 'keys', 'A Steinway grand, warm when soft and bright when hard: velocity matters. The whole keyboard. Chords as "broken" or "block"; let the left hand leave room.', 'grand-piano', { standIn: 'felt-hybrid-piano', gain: 4, release: 0.35, velocity: { amp: 0.75, brightness: 0.55 } }),
  played('felt-piano', 'keys', 'The same grand played through felt: close, soft, dark. Lullabies, memories, cozy rooms. C3 to C6.', 'grand-piano', { standIn: 'felt-hybrid-piano', gain: 1.5, release: 0.5, velocity: { amp: 0.6, brightness: 0.7 }, effects: [{ type: 'filter', mode: 'lowpass', freq: 2300, slope: 12 }, { type: 'eq', bands: [{ type: 'peak', freq: 280, gain: 2, q: 0.7 }] }] }),
  played('harpsichord', 'keys', 'A French harpsichord: plucked, brilliant, no loud or soft. Courts, clockwork, sly villains, baroque arpeggios. F1 to C6.', 'harpsichord', { standIn: 'reed-wurli', gain: 1.5, release: 0.12, velocity: { amp: 0.25, brightness: 0.1 } }),
  played('pipe-organ', 'keys', 'A quiet church organ: steady, holy or haunted. Held chords and slow lines. C2 to C7.', 'organ', { standIn: 'drawbar-organ', gain: -0.5, release: 0.25, swell: 0, velocity: { amp: 0.2, brightness: 0 } }),
  played('concert-harp', 'pluck', 'A concert harp that rings out: arpeggios, glissandi, wonder, water. G1 to C7.', 'harp', { standIn: 'silken-harp', gain: 3, ring: true }),
  played('glockenspiel', 'mallet', 'Small bright steel bars: sparkle on top of a tune, coins, snow. Sounds G5 to C8; use few notes.', 'glockenspiel', { standIn: 'celesta-music-box', gain: 3.5, ring: true }),
  played('marimba', 'mallet', 'Warm wooden bars, round when soft, knocking when hard. Busy patterns, jungles, puzzles. F2 to C7.', 'marimba', { standIn: 'glass-marimba', gain: 5, ring: true }),
  played('vibraphone', 'mallet', 'Metal bars with soft mallets, ringing: night, cool jazz, underwater. F3 to E6.', 'vibraphone', { standIn: 'motor-vibraphone', gain: 4, release: 1.4 }),
  played('xylophone', 'mallet', 'Hard dry wooden bars: comic, skeletons, quick runs. G4 to C8.', 'xylophone', { standIn: 'glass-marimba', gain: 4, ring: true }),
  played('tubular-bells', 'mallet', 'Church-like orchestral chimes: a slow toll, dread, triumph. One note at a time, C4 to F5.', 'tubular-bells', { standIn: 'fm-bell', gain: 4, ring: true }),
  played('hand-chimes', 'mallet', 'Pure soft chimes, almost a sine: lullabies, menus, ice, sacred places. C4 to C7.', 'hand-chimes', { standIn: 'fm-bell', gain: 3.5, ring: true }),
  played('kalimba', 'mallet', 'A thumb piano with its own buzz and neighbours ringing along: campfires, islands, curiosity. B3 to C6.', 'kalimba', { standIn: 'thumb-kalimba', gain: 2, ring: true }),
  played('timpani', 'percussion', 'Orchestral kettledrums, tuned: play roots and fifths (F2 to A3) as rolls and hits under big moments.', 'timpani', { standIn: 'copper-timpani', gain: 6, ring: true }),
  played('string-section', 'strings', 'Violins, cellos and basses with vibrato, soft and loud. Pads, themes, slow swells; the whole range E1 to F6. Spread chords widely ("voicing": "open") and move the voices.', 'strings', { standIn: 'string-ensemble-pad', gain: 3, release: 0.4, swell: 0.8, velocity: { amp: 0.7, brightness: 0.4 } }),
  played('string-section-short', 'strings', 'The strings playing short bouncing notes: chases, battles, driving eighths and sixteenths. Accents make it live. C2 to F6.', 'strings-short', { standIn: 'chamber-pizzicato', gain: 5, ring: true }),
  played('string-section-plucked', 'strings', 'The strings plucked (pizzicato): sneaking, playful, light bass lines. C2 to F6.', 'strings-plucked', { standIn: 'chamber-pizzicato', gain: 4.5, ring: true }),
  played('string-section-tremolo', 'strings', 'The strings trembling: fear, suspense, a storm coming. Held notes and clusters. C2 to C6.', 'strings-tremolo', { standIn: 'string-ensemble-pad', gain: 4, release: 0.35, swell: 0.8 }),
  played('solo-violin', 'strings', 'One violin with vibrato, notes run together when they touch: a voice that sings or weeps. G3 to A6.', 'violin', { ...solo, standIn: 'string-ensemble-pad', gain: 5.5 }),
  played('double-bass', 'bass', 'A plucked upright bass: jazz, folk, cozy towns. E1 to G3; short notes and rests make it walk.', 'double-bass-plucked', { standIn: 'upright-plucked-bass', gain: 8, release: 0.14 }),
  played('flute', 'wind', 'A concert flute with vibrato: mornings, birds, open air. C4 to C7, sweetest above C5.', 'flute', { ...solo, standIn: 'breathy-pan-flute', gain: 5.5 }),
  played('oboe', 'wind', 'Plaintive and clear: longing, shepherds, old stories. A#3 to F6.', 'oboe', { ...solo, standIn: 'breathy-pan-flute', gain: 5 }),
  played('clarinet', 'wind', 'Round and woody, dark when low: warmth, wit, quiet towns. D3 to F6.', 'clarinet', { ...solo, standIn: 'breathy-pan-flute', gain: 5.5 }),
  played('bassoon', 'wind', 'Deep double reed: clumsy, wise or sinister low lines. E2 to D5.', 'bassoon', { ...solo, standIn: 'breathy-pan-flute', gain: 5 }),
  played('tenor-saxophone', 'wind', 'A tenor sax with vibrato: city nights, detectives, blues. G#2 to A5.', 'saxophone', { ...solo, standIn: 'reed-wurli', gain: 5.5 }),
  played('ocarina', 'wind', 'A small clay flute: innocent, folk, adventure in green places. G4 to E6.', 'ocarina', { ...solo, standIn: 'breathy-pan-flute', gain: 5.5 }),
  played('recorder', 'wind', 'A baroque alto recorder: villages, medieval dances. F4 to F6.', 'recorder', { ...solo, standIn: 'breathy-pan-flute', gain: 4.5 }),
  played('french-horn', 'brass', 'One horn, mellow when soft and brassy when loud: heroes, distance, forests. C2 to F5.', 'horn', { ...solo, standIn: 'bronze-brass-section', gain: 5.5 }),
  played('horn-section', 'brass', 'Four horns together: big themes, epic held notes. C2 to F5.', 'horn', { players: 4, width: 0.6, release: 0.25, legato: true, standIn: 'bronze-brass-section', gain: 7.5 }),
  played('trumpet', 'brass', 'A bright trumpet: fanfares, victory, bold tunes. F3 to C6.', 'trumpet', { ...solo, standIn: 'bronze-brass-section', gain: 5 }),
  played('trombone', 'brass', 'A tenor trombone: weight under brass chords, menace when loud. D#2 to A4.', 'trombone', { ...solo, standIn: 'bronze-brass-section', gain: 5.5 }),
  played('tuba', 'brass', 'A deep brass bass: boss roots, marches, comedy. F1 to A3.', 'tuba', { ...solo, standIn: 'bronze-brass-section', gain: 8 }),
  played('brass-section', 'brass', 'Tuba, trombones and trumpets by range, three to a line: power chords, stabs, victory. Hard velocities blaze. A#1 to C6.', [{ name: 'tuba', to: 40 }, { name: 'trombone', from: 40, to: 57 }, { name: 'trumpet', from: 57 }], { players: 3, width: 0.55, release: 0.2, standIn: 'bronze-brass-section', gain: 4, velocity: { amp: 0.75, brightness: 0.6 } }),
  played('glass-harmonica', 'texture', 'Wine glasses, rubbed: eerie, frozen, dreamlike held notes. B4 to A6.', 'glass-harmonica', { players: 2, width: 0.7, release: 0.9, standIn: 'tidal-evolving-pad', gain: 5, swell: 0.4, effects: [lowCut(150)] }),
];

type Hit = Extract<KitInstrument['pieces'][string], { recorded: string }>;
const hit = (recorded: string, note: number, gain: number, standIn: string, extra: Partial<Hit> = {}): Hit => ({ recorded, note, gain, standIn, ...extra });
const kit = (name: string, description: string, gain: number, pieces: Record<string, Hit>): Preset => ({ name, kind: 'instrument', category: 'drums', description, tags: ['kit', 'recorded', 'acoustic', 'real'], spec: { type: 'kit', pieces, gain } });

const kits: Preset[] = [
  kit('acoustic-drum-kit', 'A real drum kit: kick, snare soft to hard, side stick, hats, two toms, crash and ride. Ghost notes (o) on the snare make it groove.', 2, {
    kick: hit('drum-kit/kick', 36, 0, 'drum-kick'),
    snare: hit('drum-kit/snare', 38, 0, 'drum-snare'),
    rim: hit('drum-kit/rim', 37, -8, 'drum-rim', { pan: -0.1 }),
    'closed-hat': hit('drum-kit/closed-hat', 42, -14, 'drum-closed-hat', { pan: 0.25, choke: 'hat' }),
    'pedal-hat': hit('drum-kit/pedal-hat', 44, -16, 'drum-closed-hat', { pan: 0.25, choke: 'hat' }),
    'open-hat': hit('drum-kit/open-hat', 46, -12, 'drum-open-hat', { pan: 0.25, choke: 'hat' }),
    'tom-low': hit('drum-kit/tom-low', 45, -3, 'drum-kick', { pan: 0.3 }),
    'tom-high': hit('drum-kit/tom-high', 50, -3, 'drum-kick', { pan: -0.25 }),
    ride: hit('drum-kit/ride', 51, -13, 'drum-open-hat', { pan: -0.3 }),
    'ride-bell': hit('drum-kit/ride-bell', 53, -12, 'drum-open-hat', { pan: -0.3 }),
    crash: hit('drum-kit/crash', 49, -8, 'drum-open-hat', { pan: -0.2 }),
  }),
  kit('orchestral-percussion-kit', 'Real orchestral percussion: bass drum, big war drum (taiko), snare and its roll, clash and swelling cymbals, gong, chimes. The swell peaks 2 seconds in: start it that much before a change.', 1.5, {
    'bass-drum': hit('orchestra-percussion/bass-drum', 36, 0, 'drum-kick'),
    taiko: hit('orchestra-percussion/taiko', 41, -1, 'drum-kick'),
    'taiko-low': hit('orchestra-percussion/taiko', 43, 0, 'drum-kick', { pitch: -5, pan: -0.2 }),
    snare: hit('orchestra-percussion/snare', 38, -4, 'drum-snare', { pan: 0.12 }),
    'snare-roll': hit('orchestra-percussion/snare-roll', 39, -7, 'drum-snare', { pan: 0.12 }),
    crash: hit('orchestra-percussion/crash', 49, -6, 'drum-open-hat', { pan: -0.15 }),
    'cymbal-swell': hit('orchestra-percussion/cymbal-swell', 55, -7, 'drum-open-hat', { pan: 0.15 }),
    gong: hit('orchestra-percussion/gong', 52, -5, 'drum-open-hat'),
    chimes: hit('orchestra-percussion/chimes', 81, -12, 'drum-shaker', { pan: 0.3 }),
    woodblock: hit('hand-percussion/woodblock', 76, -10, 'drum-rim', { pan: -0.3 }),
    triangle: hit('hand-percussion/triangle', 80, -16, 'drum-closed-hat', { pan: 0.35 }),
    tambourine: hit('hand-percussion/tambourine', 54, -12, 'drum-shaker', { pan: 0.25 }),
  }),
  kit('hand-percussion-kit', 'Real congas, bongos, cajon, darbuka, frame drum, shaker, tambourine, claves, claps, triangle, sleigh bells: folk, desert, jungle, campfire. Keep a shaker running and let two drums talk.', 2, {
    'conga-low': hit('hand-percussion/conga-low', 64, -2, 'drum-kick', { pan: -0.2 }),
    'conga-high': hit('hand-percussion/conga-high', 63, -3, 'drum-rim', { pan: 0.05 }),
    'conga-slap': hit('hand-percussion/conga-slap', 62, -6, 'drum-rim', { pan: 0.05 }),
    'bongo-low': hit('hand-percussion/bongo-low', 61, -5, 'drum-rim', { pan: 0.3 }),
    'bongo-high': hit('hand-percussion/bongo-high', 60, -6, 'drum-rim', { pan: 0.35 }),
    'cajon-low': hit('hand-percussion/cajon-low', 36, 0, 'drum-kick'),
    'cajon-high': hit('hand-percussion/cajon-high', 38, -4, 'drum-snare'),
    'darbuka-low': hit('hand-percussion/darbuka-low', 41, -2, 'drum-kick', { pan: -0.1 }),
    'darbuka-high': hit('hand-percussion/darbuka-high', 43, -6, 'drum-rim', { pan: -0.1 }),
    'frame-drum': hit('hand-percussion/frame-drum', 45, 0, 'drum-kick', { pan: -0.25 }),
    shaker: hit('hand-percussion/shaker', 70, -15, 'drum-shaker', { pan: -0.35 }),
    tambourine: hit('hand-percussion/tambourine', 54, -12, 'drum-shaker', { pan: 0.35 }),
    claves: hit('hand-percussion/claves', 75, -12, 'drum-rim', { pan: 0.25 }),
    claps: hit('hand-percussion/claps', 39, -6, 'drum-clap'),
    woodblock: hit('hand-percussion/woodblock', 76, -10, 'drum-rim', { pan: -0.3 }),
    triangle: hit('hand-percussion/triangle', 80, -16, 'drum-closed-hat', { pan: 0.4 }),
    'sleigh-bells': hit('hand-percussion/sleigh-bells', 83, -14, 'drum-shaker', { pan: -0.4 }),
  }),
];

const knob = (label: string, value: number, ...turns: PresetKnob['turns']): PresetKnob => ({ label, value, min: 0, max: 10, step: 0.5, turns });
const HOW = 'It understands "how": mute (palm mute), dead, slide, bend, hammer, pull, vibrato, up, down.';

function guitar(name: string, description: string, options: Options, knobs: Record<string, PresetKnob>): Preset {
  const preset = played(name, 'guitar', description, 'electric-guitar', { fretted: true, ...options });
  return { ...preset, tags: ['guitar', 'electric', 'recorded', 'real', 'amp'], knobs };
}

/** A real electric guitar, recorded dry, into Foliage's own amplifiers. */
const guitars: Preset[] = [
  guitar('clean-guitar', `A real electric guitar through a clean American amp: arpeggios, funk scratches, surf, ballads. It breaks up a little when hit hard. E2 to C6. ${HOW}`, {
    vibrato: 0.25, standIn: 'nylon-pluck', gain: -4.5, release: 0.12, velocity: { amp: 0.6, brightness: 0.5 },
    effects: [
      { type: 'compressor', threshold: -22, ratio: 2.5, attack: 0.018, release: 0.16 },
      { type: 'eq', bands: [{ type: 'highshelf', freq: 3200, gain: 7 }] },
      { type: 'amp', model: 'clean', drive: 4, tone: 6, bass: 4, mid: 5, treble: 6.5, presence: 7 },
      { type: 'reverb', preset: 'spring', decay: 1.6, lowCut: 300, highCut: 5000, mix: 0.12 },
    ],
  }, {
    drive: knob('Drive', 4, { at: 'effects/2/drive' }),
    tone: knob('Tone', 6, { at: 'effects/2/tone' }),
    room: knob('Spring reverb', 2.5, { at: 'effects/3/mix', by: 0.048 }),
  }),
  guitar('crunch-guitar', `A real electric guitar, played twice and panned apart, through a British amp on the edge: rock riffs, open chords, blues, punk. Write power chords (E2+B2+E3) or full chords. ${HOW}`, {
    doubled: true, vibrato: 0.2, standIn: 'supersaw-lead', gain: -1.5, velocity: { amp: 0.5, brightness: 0.4 },
    effects: [
      { type: 'amp', model: 'crunch', drive: 5, tone: 5, bass: 4.5, mid: 6, treble: 5 },
      { type: 'filter', mode: 'highpass', freq: 85 },
      { type: 'eq', bands: [{ type: 'lowshelf', freq: 190, gain: -3 }] },
    ],
  }, {
    drive: knob('Drive', 5, { at: 'effects/0/drive' }),
    tone: knob('Tone', 5, { at: 'effects/0/tone' }),
    mid: knob('Middle', 6, { at: 'effects/0/mid' }),
  }),
  guitar('heavy-guitar', `A real electric guitar, played twice and panned apart, through a tight high-gain amp: arena rock, metal, boss fights. Palm-muted eighths ("E2:0.5:0.8:mute") against ringing power chords (E2+B2+E3) are its language; full chords turn to mud. ${HOW}`, {
    doubled: true, vibrato: 0.2, standIn: 'supersaw-lead', gain: -1.5, release: 0.05, velocity: { amp: 0.4, brightness: 0.3 },
    effects: [
      { type: 'amp', model: 'high-gain', drive: 5, tone: 5, bass: 5, mid: 5, treble: 5 },
      { type: 'filter', mode: 'highpass', freq: 80 },
      { type: 'eq', bands: [{ type: 'lowshelf', freq: 200, gain: -4.5 }] },
    ],
  }, {
    drive: knob('Drive', 5, { at: 'effects/0/drive' }),
    tone: knob('Tone', 5, { at: 'effects/0/tone' }),
    mid: knob('Middle', 5, { at: 'effects/0/mid' }),
  }),
  guitar('lead-guitar', `One singing electric guitar for solos and tunes: long notes with a player's vibrato, a little echo. One note at a time, E3 to C6; bends and slides make it speak ("E5:1:0.9:bend"). ${HOW}`, {
    vibrato: 0.8, standIn: 'mellow-saw-lead', gain: -0.5, release: 0.09, velocity: { amp: 0.45, brightness: 0.3 },
    effects: [
      { type: 'amp', model: 'high-gain', drive: 5.5, tone: 4.5, bass: 4, mid: 7.5, treble: 5, presence: 4 },
      { type: 'filter', mode: 'highpass', freq: 140 },
      { type: 'delay', time: '1/8d', feedback: 0.28, pingpong: true, lowCut: 350, highCut: 3800, mix: 0.14 },
    ],
  }, {
    drive: knob('Drive', 5.5, { at: 'effects/0/drive' }),
    tone: knob('Tone', 4.5, { at: 'effects/0/tone' }),
    echo: knob('Echo', 3, { at: 'effects/2/mix', by: 0.047 }),
  }),
];

/** Rock kits: the room and the punch are sliders. */
function rockKit(name: string, description: string, gain: number, pieces: Record<string, Hit>): Preset {
  const preset = kit(name, description, gain, pieces);
  return {
    ...preset,
    tags: [...(preset.tags ?? []), 'rock'],
    knobs: { punch: knob('Punch', 4, { at: 'effects/0/attack', by: 0.9 }), room: knob('Room', 4, { at: 'effects/2/mix', by: 0.04 }) },
    spec: {
      ...preset.spec,
      effects: [
        { type: 'transient', attack: 3.6, sustain: 0 },
        { type: 'compressor', threshold: -14, ratio: 2.5, attack: 0.022, release: 0.09, makeup: 1.5 },
        { type: 'reverb', preset: 'studio', decay: 0.75, preDelay: 0.012, damping: 0.55, lowCut: 220, highCut: 8000, mix: 0.16 },
      ],
    } as KitInstrument,
  };
}
const rockKits: Preset[] = [
  rockKit('rock-drum-kit', 'A big real rock kit with a hard beater, a fat snare and four toms: arena rock, metal, action. Every drum was hit many times from soft to hard, so accents (X) and ghosts (o) sound like a player. Fill down the toms: high, mid, low, floor.', -1, {
    kick: hit('rock-kit/kick', 36, 1, 'drum-kick'),
    snare: hit('rock-kit/snare', 38, 1, 'drum-snare'),
    'closed-hat': hit('rock-kit/closed-hat', 42, -12, 'drum-closed-hat', { choke: 'hat' }),
    'open-hat': hit('rock-kit/open-hat', 46, -11, 'drum-open-hat', { choke: 'hat' }),
    'tom-high': hit('rock-kit/tom-high', 50, -1, 'drum-tom-high'),
    'tom-mid': hit('rock-kit/tom-mid', 47, -1, 'drum-tom-mid'),
    'tom-low': hit('rock-kit/tom-low', 45, -1, 'drum-tom-low'),
    'tom-floor': hit('rock-kit/tom-floor', 41, 0, 'drum-tom-low'),
    ride: hit('rock-kit/ride', 51, -12, 'drum-open-hat'),
    'ride-bell': hit('rock-kit/ride-bell', 53, -13, 'drum-open-hat'),
    crash: hit('rock-kit/crash', 49, -7, 'drum-open-hat'),
    'crash-2': hit('rock-kit/crash-2', 57, -7, 'drum-open-hat'),
    china: hit('rock-kit/china', 52, -8, 'drum-open-hat'),
  }),
  rockKit('garage-drum-kit', 'A dry, close real rock kit with a cracking snare played on its rim: garage, punk, funk, surf, indie. Side stick, pedal hat and ride bell for grooves; ghosts (o) on the snare make it move.', -1, {
    kick: hit('garage-kit/kick', 36, 1, 'drum-kick'),
    snare: hit('garage-kit/snare', 38, 1, 'drum-snare'),
    rim: hit('garage-kit/rim', 37, -7, 'drum-rim'),
    'closed-hat': hit('garage-kit/closed-hat', 42, -12, 'drum-closed-hat', { pan: 0.25, choke: 'hat' }),
    'pedal-hat': hit('garage-kit/pedal-hat', 44, -15, 'drum-closed-hat', { pan: 0.25, choke: 'hat' }),
    'open-hat': hit('garage-kit/open-hat', 46, -11, 'drum-open-hat', { pan: 0.25, choke: 'hat' }),
    'tom-high': hit('garage-kit/tom-high', 50, -2, 'drum-tom-high', { pan: -0.2 }),
    'tom-mid': hit('garage-kit/tom-mid', 47, -2, 'drum-tom-mid', { pan: 0.1 }),
    'tom-low': hit('garage-kit/tom-low', 45, -1, 'drum-tom-low', { pan: 0.3 }),
    ride: hit('garage-kit/ride', 51, -12, 'drum-open-hat', { pan: -0.3 }),
    'ride-bell': hit('garage-kit/ride-bell', 53, -13, 'drum-open-hat', { pan: -0.3 }),
    crash: hit('garage-kit/crash', 49, -7, 'drum-open-hat', { pan: -0.2 }),
    china: hit('garage-kit/china', 52, -8, 'drum-open-hat', { pan: 0.25 }),
  }),
];

export const recordedInstruments: Preset[] = [...guitars, ...melodic, ...rockKits, ...kits];

/** Synthesized imitations a recorded instrument does better: they still play, but are not offered. */
export const replaced: ReadonlySet<string> = new Set([
  'felt-hybrid-piano', 'silken-harp', 'breathy-pan-flute', 'bronze-brass-section', 'upright-plucked-bass', 'chamber-pizzicato',
  'copper-timpani', 'motor-vibraphone', 'thumb-kalimba', 'string-ensemble-pad', 'studio-rock-kit', 'cinematic-percussion-kit',
]);
